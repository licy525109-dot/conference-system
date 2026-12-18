<template>
  <div class="gs-row">
    <el-radio-group v-model="scope">
      <el-radio-button value="current">本会服务群 {{ current.length }}</el-radio-button>
      <el-radio-button value="free">未关联会议 {{ available.length }}</el-radio-button>
    </el-radio-group>
    <el-input v-model="query" placeholder="搜索群名、嘉宾或群主" clearable />
    <el-button v-if="data.canViewAttendees" @click="missingOpen=true">未关联报名嘉宾 {{ missing.length }}</el-button>
    <el-select v-if="scope === 'current'" v-model="role" placeholder="全部角色" clearable filterable>
      <el-option v-for="r in roles" :key="r" :value="r" />
    </el-select>
    <el-select v-if="scope === 'current'" v-model="forum" placeholder="全部分论坛" clearable filterable>
      <el-option v-for="f in forums" :key="f" :value="f" />
    </el-select>
    <el-select v-if="scope === 'current'" v-model="state" placeholder="全部关联状态" clearable>
      <el-option label="可通知" value="ready" />
      <el-option label="待补充资料" value="incomplete" />
      <el-option v-if="data.canViewAttendees" label="未关联报名" value="manual" />
    </el-select>
  </div>
  <div class="gs-row">
    <span class="gs-hint">共 {{ filtered.length }} 群 · 已选 {{ selected.length }}</span>
    <template v-if="canEdit">
      <el-button link type="primary" @click="toggleAll">{{ all ? '取消全选' : '选择全部筛选结果' }}</el-button>
      <el-button :disabled="!selected.length" @click="openBatch">批量匹配</el-button>
      <el-button v-if="scope === 'current'" :disabled="!allReady" type="primary" plain @click="emit('notify', selected.map(g => g.id))">通知所选群</el-button>
      <el-button class="gs-tail" :loading="pending" @click="download">下载导入模板</el-button>
      <el-button :disabled="pending" @click="input?.click()">导入 Excel</el-button>
      <input ref="input" hidden type="file" accept=".xlsx,.xls,.csv" @change="importFile" />
    </template>
    <el-button link type="primary" @click="navigateTo('/wecom/groups')">同步群列表 →</el-button>
  </div>
  <el-alert v-if="scope === 'free'" title="以下群尚未关联任何会议。请只选择本次会议的群，核对嘉宾和角色后保存。" :closable="false" />
  <el-table :data="filtered.slice((page-1)*size,page*size)" row-key="id">
    <AdminTableIndex :page="page" :page-size="size" />
    <el-table-column v-if="canEdit" width="48" fixed="left">
      <template #header><el-checkbox :model-value="all" :indeterminate="selected.length > 0 && !all" aria-label="选择全部筛选结果" @change="toggleAll" /></template>
      <template #default="{ row }"><el-checkbox :model-value="checked.has(row.id)" :aria-label="row.name" @change="toggle(row.id)" /></template>
    </el-table-column>
    <el-table-column label="专属服务群" min-width="205">
      <template #default="{ row }"><b>{{ row.name }}</b><div class="gs-hint">{{ row.ownerName || row.ownerUserId || '缺少群主' }}</div></template>
    </el-table-column>
    <el-table-column label="嘉宾" min-width="120">
      <template #default="{ row }">
        {{ row.guestName || '—' }}
        <div v-if="row.guestName && data.canViewAttendees" class="gs-hint">{{ receiptHint(row) }}</div>
      </template>
    </el-table-column>
    <el-table-column label="角色" min-width="160">
      <template #default="{ row }"><el-tag v-for="item in row.guestRoles" :key="item" size="small" class="role">{{ item }}</el-tag></template>
    </el-table-column>
    <el-table-column label="分论坛" prop="guestForum" min-width="105" />
    <el-table-column label="状态" width="110">
      <template #default="{ row }"><el-tag :type="isReady(row,conferenceId) ? 'success' : 'info'" size="small">{{ status(row) }}</el-tag></template>
    </el-table-column>
    <el-table-column v-if="canEdit" label="操作" fixed="right" width="126">
      <template #default="{ row }">
        <el-button link type="primary" @click="edit([draftFor(row)])">{{ row.conferenceId ? '编辑' : '关联' }}</el-button>
        <el-button v-if="row.conferenceId" link type="danger" :disabled="pending || (!data.canViewAttendees && !!row.guestAttendeeId)" @click="unbind(row)">解绑</el-button>
      </template>
    </el-table-column>
    <template #empty>
      <span v-if="scope==='current' && !current.length">还没有本会服务群 <el-button link type="primary" @click="scope='free'">选择未关联的群 →</el-button></span>
      <span v-else>没有符合条件的群</span>
    </template>
  </el-table>
  <el-pagination v-model:current-page="page" :page-size="size" :total="filtered.length" hide-on-single-page layout="prev,pager,next" class="gs-pages" />

  <el-dialog v-if="data.canViewAttendees" v-model="missingOpen" class="gs-dialog" width="710px" top="7vh" title="未关联报名嘉宾">
    <p class="gs-hint">共 {{ missing.length }} 位有效报名嘉宾未关联本会专属群。仅手填同名嘉宾不算已关联。</p>
    <div class="gs-row">
      <el-input v-model="personSearch" clearable placeholder="按姓名、报名编号搜索" />
      <el-button :disabled="!missingRows.length" @click="downloadMissing">下载筛选名单</el-button>
    </div>
    <el-table :data="missingRows" max-height="350" empty-text="当前没有符合条件的嘉宾">
      <AdminTableIndex />
      <el-table-column prop="name" label="嘉宾" min-width="105" />
      <el-table-column label="报名编号" prop="registrationNo" min-width="170" />
      <el-table-column label="角色" min-width="130">
        <template #default="{ row }">{{ row.roles.join('、') || '—' }}</template>
      </el-table-column>
      <el-table-column label="本人微信" width="105">
        <template #default="{ row }">{{ row.canReceive ? '已绑定' : '未绑定' }}</template>
      </el-table-column>
    </el-table>
    <template #footer>
      <el-button @click="missingOpen=false">关闭</el-button>
      <el-button v-if="canEdit" type="primary" @click="scope='free'; missingOpen=false">选择未关联的群</el-button>
    </template>
  </el-dialog>
  <el-dialog v-model="editing" title="核对嘉宾与专属群" class="gs-dialog" width="1060px" top="5vh" :show-close="!pending" :close-on-press-escape="!pending" :close-on-click-modal="false">
    <div v-loading="pending">
    <div v-if="rows.length>1" class="gs-row">
      <el-select v-model="bulk" multiple filterable allow-create default-first-option placeholder="添加角色，可自定义" style="width:230px">
        <el-option v-for="r in roles" :key="r" :value="r" />
      </el-select>
      <el-input v-model="bulkForum" placeholder="统一设置分论坛（可选）" />
      <el-button :disabled="!bulk.length && !bulkForum.trim()" @click="applyBulk">应用到这 {{ rows.length }} 群</el-button>
    </div>
    <p class="gs-hint">可选择报名人或直接填写姓名。只有已绑定微信的报名人能提交回执。{{ suggested ? '已按姓名建议匹配 ' + suggested + ' 人，请逐一核对报名编号。' : '' }}</p>
    <el-table :data="rows.slice((editPage-1)*10,editPage*10)" row-key="groupId">
      <AdminTableIndex :page="editPage" :page-size="10" />
      <el-table-column prop="groupName" label="目标群" min-width="160" />
      <el-table-column v-if="data.canViewAttendees" label="关联报名人" min-width="220">
        <template #default="{ row }">
          <el-select-v2 v-model="row.attendeeId" :options="people" filterable clearable placeholder="姓名或报名编号" @change="choosePerson(row)" />
          <span v-if="row.suggested" class="gs-hint">建议匹配，请核对</span>
        </template>
      </el-table-column>
      <el-table-column label="嘉宾姓名" min-width="120"><template #default="{ row }"><el-input v-model="row.guestName" :disabled="!!row.attendeeId" /></template></el-table-column>
      <el-table-column label="角色 · 可自定义" min-width="185">
        <template #default="{ row }">
          <el-select v-model="row.roles" multiple clearable filterable allow-create default-first-option placeholder="输入后回车">
            <el-option v-for="r in roles" :key="r" :value="r" />
          </el-select>
        </template>
      </el-table-column>
      <el-table-column label="分论坛" min-width="130"><template #default="{ row }"><el-input v-model="row.forum" /></template></el-table-column>
      <el-table-column width="60" fixed="right"><template #default="{ $index }"><el-button link @click="rows.splice((editPage-1)*10+$index, 1)">移除</el-button></template></el-table-column>
    </el-table>
    <el-pagination v-model:current-page="editPage" :page-size="10" :total="rows.length" hide-on-single-page layout="prev,pager,next" class="gs-pages" />
    </div>
    <template #footer>
      <div class="gs-footer">
        <span class="gs-hint">保存后将关联到当前会议，不会发送消息。</span>
        <el-button :disabled="pending" @click="editing=false">取消</el-button>
        <el-button type="primary" :loading="pending" :disabled="!rows.length" @click="save">确认关联 {{ rows.length }} 群</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import AdminTableIndex from "../../components/AdminTableIndex.vue";
import { computed, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { navigateTo } from "../../router";
import { readExternalCheckinWorkbook, downloadExternalCheckinSheet } from "../../utils/external-checkin-sheet";
import { isReady, post, useAction, type Workspace, type ServiceGroup } from "./model";
import { assign, columns, draftFor, parseBindings, suggest, type Binding } from "./binding";

const props = defineProps<{ conferenceId: string; data: Workspace; roles: string[] }>();
const emit = defineEmits<{ reload: []; notify: [ids: string[]] }>();
const { pending, run, canEdit } = useAction();
const current = computed(() => props.data.groups.filter(g => g.conferenceId === props.conferenceId));
const available = computed(() => props.data.groups.filter(g => !g.conferenceId));
const forums = computed(() => [...new Set(current.value.map(g => g.guestForum).filter((f): f is string => !!f))]);
const attendees = computed(() => new Map(props.data.attendees.map(a => [a.id, a])));
const people = computed(() => props.data.attendees.map(a => ({ label: a.name + " · " + a.registrationNo, value: a.id })));
const missingOpen = ref(false), personSearch = ref("");
const missing = computed(() => {
  const bound = new Set(current.value.map(g => g.guestAttendeeId));
  return props.data.attendees.filter(a => !bound.has(a.id));
});
const missingRows = computed(() => missing.value.filter(a => [a.name, a.registrationNo].join(" ").includes(personSearch.value.trim())));
function downloadMissing() {
  run(() => downloadExternalCheckinSheet("待关联嘉宾名单", [columns, ...missingRows.value.map(a => [
    "", "", a.name, a.registrationNo, a.roles.join("、"), ""
  ])]));
}
const scope = ref(current.value.length ? "current" : "free");
const role = ref(""), forum = ref(""), state = ref(""), query = ref("");
const checked = ref(new Set<string>());
const size = 30, page = ref(1);
const filtered = computed(() => (scope.value === "current" ? current.value : available.value).filter(g => {
  if (role.value && !g.guestRoles.includes(role.value)) return false;
  if (forum.value && g.guestForum !== forum.value) return false;
  if (state.value === "manual" && g.guestAttendeeId) return false;
  if (state.value === "ready" && !isReady(g, props.conferenceId)) return false;
  if (state.value === "incomplete" && isReady(g, props.conferenceId)) return false;
  return [g.name, g.chatId, g.guestName, g.ownerName, g.ownerUserId].join(" ").toLowerCase().includes(query.value.trim().toLowerCase());
}));
const selected = computed(() => filtered.value.filter(g => checked.value.has(g.id)));
const all = computed(() => !!filtered.value.length && filtered.value.length === selected.value.length);
const allReady = computed(() => selected.value.length > 0 && selected.value.every(g => isReady(g, props.conferenceId)));
watch(scope, () => { role.value = forum.value = state.value = query.value = ""; });
watch(filtered, () => { page.value = 1; checked.value.clear(); });
function toggle(id: string) {
  if (checked.value.has(id)) checked.value.delete(id);
  else checked.value.add(id);
}
function toggleAll() { checked.value = new Set(all.value ? [] : filtered.value.map(g => g.id)); }
function receiptHint(g: ServiceGroup) {
  return g.guestAttendeeId ? (attendees.value.get(g.guestAttendeeId)?.canReceive ? "可回执" : "未绑定微信") : "未关联报名";
}
function status(g: ServiceGroup) {
  if (!g.enabled || g.status === "DISMISSED") return "已停用";
  if (g.status !== "ACTIVE" || !g.chatId || !g.ownerUserId) return "待同步";
  if (!g.conferenceId) return "未关联";
  return !g.guestName ? "待填姓名" : g.guestRoles.length ? "可通知" : "待设角色";
}

const input = ref<HTMLInputElement>();
const rows = ref<Binding[]>([]), editing = ref(false), editPage = ref(1);
const bulk = ref<string[]>([]), bulkForum = ref("");
const suggested = computed(() => rows.value.filter(r => r.suggested).length);
function choosePerson(row: Binding) { assign(row, attendees.value.get(row.attendeeId || "")); }
function applyBulk() {
  for (const row of rows.value) {
    row.roles = [...new Set([...row.roles, ...bulk.value])];
    if (bulkForum.value.trim()) row.forum = bulkForum.value.trim();
  }
}
function edit(drafts: Binding[]) {
  if (drafts.length > 1000) return ElMessage.warning("每批最多关联 1000 个群，请分批操作");
  if (!props.data.canViewAttendees && drafts.some(r => r.attendeeId)) return ElMessage.warning("请由有报名查看权限的同事编辑已关联报名的群");
  rows.value = drafts;
  editPage.value = 1;
  bulk.value = [];
  bulkForum.value = "";
  editing.value = true;
}
function openBatch() {
  if (selected.value.length > 1000) return ElMessage.warning("每批最多关联 1000 个群，请分批操作");
  const drafts = selected.value.map(draftFor);
  drafts.forEach(row => suggest(row, props.data.attendees));
  edit(drafts);
}
function download() {
  run(() => downloadExternalCheckinSheet("服务群关联模板", [columns, ...selected.value.map(g => [
    g.chatId || "", g.name, g.guestName || "", attendees.value.get(g.guestAttendeeId || "")?.registrationNo || "", g.guestRoles.join("、"), g.guestForum || ""
  ])]));
}
function importFile(event: Event) {
  const target = event.target as HTMLInputElement;
  const file = target.files?.[0];
  target.value = "";
  if (!file) return;
  run(async () => {
    const sheets = await readExternalCheckinWorkbook(file);
    if (sheets.length !== 1) throw new Error("请保留一个工作表后再导入");
    edit(parseBindings(sheets[0].rows, [...current.value, ...available.value], props.data.attendees));
  });
}
function validateAttendees() {
  const editingIds = new Set(rows.value.map(row => row.groupId));
  const bound = new Map(current.value.filter(g => g.guestAttendeeId && !editingIds.has(g.id)).map(g => [g.guestAttendeeId, g.name]));
  rows.value.forEach((row, index) => {
    if (!row.attendeeId) return;
    if (bound.has(row.attendeeId)) {
      editPage.value = Math.floor(index / 10) + 1;
      throw new Error(row.guestName + "已关联「" + bound.get(row.attendeeId) + "」，请核对「" + row.groupName + "」");
    }
    bound.set(row.attendeeId, row.groupName);
  });
}

function save() {
  run(async () => {
    const invalid = rows.value.findIndex(row => !row.guestName.trim() || !row.roles.length || row.roles.some(role => !role.trim()));
    if (invalid >= 0) {
      editPage.value = Math.floor(invalid/10)+1;
      throw new Error("请补充「" + rows.value[invalid].groupName + "」的嘉宾姓名与角色");
    }
    validateAttendees();
    const items = rows.value.map(({groupId, attendeeId, guestName, roles, forum, updatedAt}) => ({groupId, attendeeId, guestName, roles, forum, updatedAt}));
    await post("/bindings", { conferenceId: props.conferenceId, items });
    editing.value = false;
    scope.value = "current";
    ElMessage.success("已关联 " + items.length + " 个服务群");
    emit("reload");
  });
}
function unbind(g: ServiceGroup) {
  run(async () => {
    await ElMessageBox.confirm("解除「" + g.name + "」与当前会议及嘉宾的关联？", "解除关联", { type: "warning", confirmButtonText: "确认解绑", cancelButtonText: "取消" });
    await post("/bindings", { conferenceId: props.conferenceId, items: [{ groupId: g.id, updatedAt: g.updatedAt, unbind: true }] });
    ElMessage.success("已解绑");
    emit("reload");
  });
}
</script>

<style scoped>
.role { margin:2px 4px 2px 0; }
</style>
