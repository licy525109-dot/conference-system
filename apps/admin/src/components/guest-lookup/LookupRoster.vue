<template>
  <section class="lookup-roster" aria-label="名单明细">
    <div class="roster-head">
      <div class="roster-heading">
        <h3>名单明细</h3>
        <span>共 {{ draft.rows.length }} 人</span>
        <span v-if="search.trim() || selectedTable || duplicatesOnly" class="match-count" role="status">
          {{ query.table ? query.table.label + ' · ' : '' }}筛选出 {{ filtered.length }} 人
        </span>
        <span v-if="draft.nameColumn < 0">请先指定姓名列，再搜索或编辑</span>
        <el-checkbox v-if="repeated.size" v-model="duplicatesOnly">只看重名（{{ repeated.size }} 组）</el-checkbox>
      </div>
      <div class="roster-tools">
        <el-select v-if="tables.size" :model-value="selectedTable" class="table-filter" filterable clearable
          placeholder="全部桌号" aria-label="按桌号筛选" @change="selectTable">
          <el-option v-for="table in tableOptions" :key="table.key" :value="table.key" :label="table.label">
            {{ table.label }}（{{ table.indices.size }} 人）
          </el-option>
        </el-select>
        <el-input v-model="search" clearable :disabled="draft.nameColumn < 0" :prefix-icon="Search"
          :placeholder="searchLabel" :aria-label="searchLabel" />
        <el-button v-if="canWrite" :icon="Plus" :disabled="draft.nameColumn < 0 || draft.rows.length >= limits.rows" @click="edit(-1)">补录嘉宾</el-button>
      </div>
    </div>
    <el-table
      :data="visible" row-key="index" class="roster-table" size="small" max-height="490"
      :row-class-name="rowClass" empty-text="没有符合条件的嘉宾"
    >
      <el-table-column label="行号" width="62">
        <template #default="{ row }">{{ row.index + 2 }}</template>
      </el-table-column>
      <el-table-column
        v-for="(header, column) in draft.headers" :key="column" :label="header"
        :min-width="column === draft.nameColumn ? 142 : isAgenda(column) ? 240 : 120"
      >
        <template #default="{ row }">
          <div class="roster-cell">
            <span :title="row.cells[column]">{{ row.cells[column] || '—' }}</span>
            <el-tag v-if="column === draft.nameColumn && row.duplicate" size="small" type="warning">重名</el-tag>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="操作" :width="canWrite ? 154 : 80" fixed="right">
        <template #default="{ row }">
          <div class="roster-actions">
            <el-button type="primary" link @click="emit('select', row.index)">预览</el-button>
            <template v-if="canWrite">
              <el-button type="primary" link :disabled="draft.nameColumn < 0" @click="edit(row.index)">编辑</el-button>
              <el-button type="danger" link :disabled="draft.rows.length <= 1" @click="remove(row.index)">移除</el-button>
            </template>
          </div>
        </template>
      </el-table-column>
    </el-table>
    <div class="roster-foot">
      <span>已显示 {{ visible.length }} 人，共 {{ filtered.length }} 人 · 行号含表头</span>
      <el-pagination
        v-if="filtered.length > pageSize" v-model:current-page="page" size="small" :page-size="pageSize"
        :total="filtered.length" :pager-count="5" layout="prev, pager, next" />
    </div>

    <el-dialog
      v-model="open" :title="editing < 0 ? '补录嘉宾' : `编辑嘉宾 · 第 ${editing + 2} 行`"
      width="min(640px, calc(100vw - 24px))" top="6vh" destroy-on-close :close-on-click-modal="false"
    >
      <el-form class="roster-form" label-position="top" @submit.prevent>
        <el-form-item
          v-for="(header, column) in draft.headers" :key="column" :class="{ wide: isAgenda(column) }"
          :required="column === draft.nameColumn || (column === draft.codeColumn && requiresCode)"
        >
          <template #label>
            {{ header }}
            <small v-if="column === draft.nameColumn">查询姓名</small>
            <small v-else-if="column === draft.codeColumn">仅用于核验</small>
            <small v-else-if="isAgenda(column)">可换行填写多项议程</small>
          </template>
          <el-input
            v-if="column === draft.nameColumn || column === draft.codeColumn"
            v-model="values[column]" :aria-label="header" autocomplete="off"
          />
          <el-input
            v-else v-model="values[column]" type="textarea" :aria-label="header"
            :autosize="{ minRows: isAgenda(column) ? 3 : 1, maxRows: 8 }"
          />
        </el-form-item>
      </el-form>
      <el-alert v-if="sameName.length" type="warning" :closable="false" show-icon
        :title="draft.codeColumn < 0 ? '已有同名嘉宾，请在发布前选择核验列并补齐核验码。' : '已有同名嘉宾，请为每位嘉宾填写不同的核验码。'" />
      <el-alert v-if="error" type="error" :closable="false" show-icon :title="error" />
      <template #footer>
        <el-button @click="open = false">取消</el-button>
        <el-button type="primary" :disabled="!canWrite" @click="apply">{{ editing < 0 ? '确认补录' : '确认修改' }}</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { ElMessageBox } from "element-plus";
import { Plus, Search } from "@element-plus/icons-vue";
import { GUEST_LOOKUP_LIMITS as limits, guestLookupKey, type GuestLookupDraft } from "@conference/shared";
import { rosterSearch, rosterTables } from "../../utils/guest-lookup-search";

const props = defineProps<{ draft: GuestLookupDraft; canWrite: boolean; selected: number }>();
const emit = defineEmits<{
  (event: "select", index: number): void;
  (event: "change", rows: string[][], selected: number): void;
}>();
const search = ref(""), duplicatesOnly = ref(false), page = ref(1);
const pageSize = 10;
const selectedTable = ref("");
const tables = computed(() => rosterTables(props.draft));
const collator = new Intl.Collator("zh-CN", { numeric: true });
const tableOptions = computed(() => [...tables.value.values()].sort((a, b) => collator.compare(a.key, b.key)));
const searchLabel = computed(() => selectedTable.value ? "在本桌按姓名搜索" : tables.value.size ? "按姓名或桌号搜索" : "按姓名搜索");
const query = computed(() => rosterSearch(tables.value, selectedTable.value, search.value));
function selectTable(value?: string) {
  if (!selectedTable.value && query.value.table) search.value = "";
  selectedTable.value = value || "";
}
watch(tables, value => {
  if (!value.has(selectedTable.value)) selectedTable.value = "";
});
const names = computed(() => props.draft.rows.map(row => guestLookupKey(row[props.draft.nameColumn] ?? "")));
const repeated = computed(() => {
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const name of names.value) {
    if (name && seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  return duplicates;
});
const filtered = computed(() => {
  const { matches } = query.value;
  return names.value.flatMap((name, index) => {
    const duplicate = repeated.value.has(name);
    if ((duplicatesOnly.value && !duplicate) || !matches(name, index)) return [];
    return [{ index, cells: props.draft.rows[index], duplicate }];
  });
});
const start = computed(() => (page.value - 1) * pageSize);
const visible = computed(() => filtered.value.slice(start.value, start.value + pageSize));
watch([search, selectedTable, duplicatesOnly], () => { page.value = 1; });
watch([() => props.draft.headers, () => props.draft.nameColumn], () => {
  page.value = 1;
  search.value = "";
  selectedTable.value = "";
  duplicatesOnly.value = false;
});
watch(repeated, value => { if (!value.size) duplicatesOnly.value = false; });
watch(() => filtered.value.length, count => { page.value = Math.min(page.value, Math.max(1, Math.ceil(count / pageSize))); });
function rowClass({ row }: { row: { index: number } }) { return row.index === props.selected ? "current-row" : ""; }
function isAgenda(column: number) {
  return props.draft.fields.some(field => field.column === column && field.kind === "agenda");
}

const open = ref(false), editing = ref(-1), error = ref(""), values = ref<string[]>([]);
const sameName = computed(() => {
  const key = guestLookupKey(values.value[props.draft.nameColumn] || "");
  return key ? names.value.flatMap((name, i) => name === key && i !== editing.value ? [i] : []) : [];
});
const requiresCode = computed(() => props.draft.requireCode || sameName.value.length > 0);
watch(values, () => { error.value = ""; }, { deep: true });
watch(() => props.draft.rows, () => { open.value = false; });
function edit(index: number) {
  if (!props.canWrite || (index < 0 && props.draft.rows.length >= limits.rows)) return;
  editing.value = index;
  values.value = props.draft.headers.map((_, column) => props.draft.rows[index]?.[column] ?? "");
  open.value = true;
}
async function apply() {
  if (!props.canWrite || !open.value) return;
  const { nameColumn, codeColumn, headers } = props.draft;
  const cells = values.value.map(value => value.trim());
  const name = cells[nameColumn];
  if (!name || name.length > 80 || /[\r\n]/.test(name)) {
    error.value = "请填写 1–80 个字符的单行姓名";
    return;
  }
  const invalid = cells.findIndex(value => value.length > limits.cell || value.includes("\0"));
  if (invalid >= 0) {
    error.value = `“${headers[invalid]}”内含无效字符或超过 ${limits.cell} 字`;
    return;
  }
  if (codeColumn >= 0 && requiresCode.value) {
    const code = cells[codeColumn];
    if (!code || code.length > 64 || /[\r\n]/.test(code)) {
      error.value = `请在“${headers[codeColumn]}”填写 1–64 个字符的单行核验码`;
      return;
    }
    if (sameName.value.some(i => guestLookupKey(props.draft.rows[i][codeColumn]) === guestLookupKey(code))) {
      error.value = "该姓名与核验码组合已存在，请更换核验码或合并议程";
      return;
    }
  }
  const rows = props.draft.rows.slice();
  const index = editing.value < 0 ? rows.length : editing.value;
  rows[index] = cells;
  if (new TextEncoder().encode(JSON.stringify({ ...props.draft, rows, appearance: undefined })).length > limits.bytes) {
    error.value = "名单内容超过 4 MB，请精简字段后再试";
    return;
  }
  open.value = false;
  emit("change", rows, index);
  await nextTick();
  if (!filtered.value.some(row => row.index === index)) {
    search.value = "";
    selectedTable.value = "";
    duplicatesOnly.value = false;
    await nextTick();
  }
  page.value = Math.floor(Math.max(0, filtered.value.findIndex(row => row.index === index)) / pageSize) + 1;
}
async function remove(index: number) {
  const { rows, nameColumn } = props.draft;
  if (!props.canWrite || rows.length <= 1) return;
  try {
    await ElMessageBox.confirm(
      `确认从草稿中移除第 ${index + 2} 行“${rows[index][nameColumn] || "未填姓名"}”？重新发布后，嘉宾将无法再查到这条安排。`,
      "移除嘉宾", { type: "warning", confirmButtonText: "确认移除", cancelButtonText: "取消" }
    );
  } catch { return; }
  if (rows !== props.draft.rows || !props.canWrite) return;
  const next = rows.slice();
  next.splice(index, 1);
  const selected = props.selected > index ? props.selected - 1 : Math.min(props.selected, next.length - 1);
  emit("change", next, selected);
}
</script>

<style scoped>
.lookup-roster { min-width: 0; padding: 20px 0 10px; border-top: 1px solid var(--admin-color-border); }
.roster-head, .roster-heading, .roster-tools, .roster-foot, .roster-actions, .roster-cell { display: flex; align-items: center; gap: 10px; }
.roster-head, .roster-foot { justify-content: space-between; flex-wrap: wrap; }
.roster-heading { flex-wrap: wrap; gap: 4px 14px; }
.roster-heading h3 { margin: 0; font-size: 17px; color: var(--admin-color-text); }
.roster-heading span, .roster-foot span, .roster-form small { font-size: 13px; color: var(--admin-color-muted); }
.roster-heading .match-count { color: var(--el-color-primary); font-weight: 600; }
.roster-tools { min-width: 0; flex-wrap: wrap; }
.table-filter { width: 148px; }
.roster-tools .el-input { width: 220px; min-width: 0; }
.roster-table { width: 100%; margin: 14px 0; font-size: 14px; }
.roster-table :deep(.el-table__cell) { padding-block: 10px; }
.roster-actions { gap: 6px; }
.roster-actions .el-button { margin: 0; font-size: 13px; }
.roster-cell { gap: 6px; }
.roster-cell span:first-child { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.roster-cell .el-tag { flex: none; }
.roster-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 18px; max-height: 56vh; overflow-y: auto; padding: 3px; }
.roster-form .wide { grid-column: 1 / -1; }
.roster-form small { margin-left: 8px; font-weight: normal; }
.roster-form :deep(.el-form-item__label) { overflow-wrap: anywhere; }
.el-alert { margin-top: 10px; }
@media (max-width: 640px) {
  .roster-tools { width: 100%; }
  .roster-tools .el-input { flex: 1 1 165px; }
  .table-filter { flex: 1 1 115px; }
  .roster-form { grid-template-columns: minmax(0, 1fr); }
  .roster-table :deep(.el-table-fixed-column--right) { position: static !important; }
  .roster-table :deep(.el-table-fixed-column--right::before) { display: none; }
}
</style>
