<template>
  <el-dialog
    :model-value="modelValue" title="导入嘉宾名单" width="min(860px, calc(100vw - 24px))" top="5vh"
    :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy" destroy-on-close
    @update:model-value="emit('update:modelValue', $event)" @opened="pasteInput?.focus()" @closed="clear"
  >
    <div class="lookup-import" @dragover.prevent @drop.prevent="onDrop">
      <div class="import-tools">
        <input ref="picker" type="file" accept=".xlsx,.xls,.csv,.tsv" hidden @change="onFile" />
        <el-button :icon="Upload" :loading="busy" @click="picker?.click()">选择文件</el-button>
        <el-button :icon="Download" type="primary" link :disabled="busy" @click="download">下载模板</el-button>
        <el-button type="primary" link :disabled="busy || mode === 'sample'" @click="mode = 'sample'">试用示例</el-button>
      </div>
      <template v-if="mode === 'paste'">
        <p>从 Excel 或 WPS 连同表头一起复制，每位嘉宾占一行。也可直接拖入文件。</p>
        <el-input
          ref="pasteInput" v-model="paste" type="textarea" :rows="4" :disabled="busy" :spellcheck="false"
          aria-label="粘贴含表头的嘉宾名单" placeholder="在这里粘贴表格或 CSV 内容&#10;姓名&#9;核验码&#9;晚宴地点&#9;桌号&#9;角色&#9;议程"
          @input="fileError = ''"
        />
      </template>
      <div v-else class="import-source">
        <strong>{{ mode === 'sample' ? '示例名单 · 虚构资料' : fileName }}</strong>
        <el-select v-if="mode === 'file' && sheets.length > 1" v-model="selected" aria-label="选择工作表" :disabled="busy">
          <el-option v-for="(sheet, i) in sheets" :key="i" :value="i" :label="sheet.name" />
        </el-select>
        <el-button :disabled="busy" link type="primary" @click="backToPaste">返回粘贴</el-button>
      </div>
      <p class="import-help">
        支持 XLSX、XLS、CSV、TSV，文件最大 10 MB，最多 5,000 人、40 列。核验码请设为文本，以保留开头的 0。
      </p>
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
      <section v-if="data" aria-label="导入预览">
        <div class="preview-title" aria-live="polite">
          <strong>识别到 {{ data.rows.length }} 行 · {{ data.headers.length }} 列</strong>
          <span>预览前 {{ Math.min(data.rows.length, 3) }} 行，空白行已跳过</span>
        </div>
        <div class="preview-table" tabindex="0">
          <table>
            <thead><tr><th v-for="label in data.headers" :key="label" scope="col">{{ label }}</th></tr></thead>
            <tbody>
              <tr v-for="(row, i) in data.rows.slice(0, 3)" :key="i">
                <td v-for="(cell, j) in row" :key="j"><div :title="cell">{{ cell || '—' }}</div></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>重名嘉宾请填写不同的核验码。导入后可以指定姓名、核验码和嘉宾能看到的列。</p>
      </section>
      <el-alert v-if="hasRows" title="将替换整份草稿名单。仅同名表头沿用展示设置，新表缺少的列（含统一信息）将移除。重新发布后才会更新嘉宾页面。" type="warning" show-icon :closable="false" />
    </div>
    <template #footer>
      <el-button :disabled="busy" @click="emit('update:modelValue', false)">取消</el-button>
      <el-button type="primary" :disabled="busy || !data" @click="confirm">
        {{ hasRows ? '替换草稿名单' : mode === 'sample' ? '使用示例名单' : '确认导入' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from "vue";
import { Download, Upload } from "@element-plus/icons-vue";
import { ElMessage, type InputInstance } from "element-plus";
import { downloadExternalCheckinSheet } from "../../utils/external-checkin-sheet";
import { lookupExample, lookupTemplate, prepareLookupSheet, readLookupText, readLookupWorkbook, type LookupImportData } from "../../utils/guest-lookup-sheet";

defineProps<{ modelValue: boolean; hasRows: boolean }>();
const emit = defineEmits<{
  (event: "update:modelValue", value: boolean): void;
  (event: "imported", data: LookupImportData): void;
}>();
const mode = ref<"paste" | "sample" | "file">("paste");
const picker = ref<HTMLInputElement>(), pasteInput = ref<InputInstance>();
const paste = ref(""), fileName = ref(""), fileError = ref(""), busy = ref(false);
const sheets = shallowRef<Awaited<ReturnType<typeof readLookupWorkbook>>>([]);
const selected = ref(0);
const preview = computed(() => {
  if (busy.value) return {};
  if (mode.value === "file" && fileError.value) return { error: fileError.value };
  if (mode.value === "paste" && !paste.value.trim()) return {};
  try {
    const rows = mode.value === "file" ? sheets.value[selected.value]?.rows : mode.value === "sample" ? lookupExample : readLookupText(paste.value);
    return { data: prepareLookupSheet(rows ?? []) };
  } catch (reason) {
    return { error: reason instanceof Error ? reason.message : "无法识别名单，请检查表头和分隔符" };
  }
});
const data = computed(() => preview.value.data);
const error = computed(() => preview.value.error);

function clear() {
  mode.value = "paste";
  paste.value = fileName.value = fileError.value = "";
  sheets.value = [];
  selected.value = 0;
}
async function backToPaste() {
  mode.value = "paste";
  await nextTick();
  pasteInput.value?.focus();
}
function onFile(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.files?.length) void loadFiles(input.files);
  input.value = "";
}
function onDrop(event: DragEvent) {
  if (event.dataTransfer?.files.length) void loadFiles(event.dataTransfer.files);
}
async function loadFiles(files: FileList) {
  if (busy.value) return;
  busy.value = true;
  mode.value = "file";
  fileName.value = files[0].name;
  selected.value = 0;
  sheets.value = [];
  fileError.value = "";
  try {
    if (files.length !== 1) throw new Error("请每次只选择一份名单文件");
    sheets.value = await readLookupWorkbook(files[0]);
  } catch (reason) {
    fileError.value = reason instanceof Error && /[\u4e00-\u9fff]/.test(reason.message)
      ? reason.message : "文件无法读取，请确认文件未加密，或在表格软件中另存为 XLSX 后重试";
  } finally { busy.value = false; }
}
async function download() {
  try { await downloadExternalCheckinSheet("嘉宾现场查询名单模板", [lookupTemplate]); }
  catch { ElMessage.error("下载失败，请重试"); }
}
function confirm() {
  if (busy.value || !data.value) return;
  emit("imported", data.value);
  emit("update:modelValue", false);
}
</script>

<style scoped>
.lookup-import { display: grid; gap: 12px; grid-template-columns: minmax(0, 1fr); max-height: 68vh; overflow-y: auto; }
.lookup-import p, .preview-title span { margin: 0; font-size: 13px; line-height: 1.6; color: var(--admin-color-muted); }
.lookup-import strong { color: var(--admin-color-text); overflow-wrap: anywhere; }
.import-tools, .import-source, .preview-title { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 18px; }
.import-tools .el-button { margin-left: 0; }
.import-tools, .import-source { padding: 3px; }
.import-source { padding: 12px; background: var(--admin-color-panel-soft); border-radius: var(--admin-radius); }
.import-source strong { flex: 1 1 140px; }
.import-source .el-select { width: min(100%, 220px); }
.lookup-import :deep(textarea) { padding: 12px 14px; tab-size: 8; white-space: pre; font-size: 13px; line-height: 1.7; }
.preview-title { justify-content: space-between; gap: 4px; }
.preview-table { overflow: auto; max-height: 205px; margin: 10px 0; border: 1px solid var(--admin-color-border); border-radius: var(--admin-radius); }
.preview-table table { width: 100%; border-spacing: 0; font-size: 13px; line-height: 1.5; color: var(--admin-color-text); }
.preview-table th, .preview-table td { padding: 8px 12px; min-width: 85px; max-width: 260px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
.preview-table th { position: sticky; top: 0; font-weight: 500; background: var(--admin-color-panel-soft); }
.preview-table td { border-top: 1px solid var(--admin-color-border); font-variant-numeric: tabular-nums; }
.preview-table td div { white-space: pre-line; max-height: 4.5em; overflow: auto; }
@media (max-width: 540px) {
  .import-tools { gap: 8px 12px; }
  .import-source .el-select { order: 3; width: 100%; }
}
</style>
