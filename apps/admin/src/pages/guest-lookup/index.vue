<template>
  <div v-loading="busy" class="admin-page lookup-admin">
    <header class="page-header">
      <div>
        <h1 class="page-title">嘉宾现场查询</h1>
        <p v-if="!editing" class="page-subtitle">每场会议使用独立链接。更改安排后重新发布，现场二维码保持不变。</p>
        <div v-else class="state">
          <el-button v-if="events.length" link type="primary" :icon="ArrowLeft" @click="leave">全部查询页</el-button>
          <el-tag :type="current?.enabled ? 'success' : 'info'">{{ current ? status(current) : "新建查询页" }}</el-tag>
          <span v-if="dirty">有未保存的修改</span>
          <span v-else-if="current?.enabled">当前开放 {{ current.publishedCount }} 人</span>
        </div>
      </div>
      <div class="actions">
        <template v-if="editing">
          <el-button v-if="current?.enabled" @click="share = current">链接与二维码</el-button>
          <template v-if="canWrite">
            <el-button v-if="current?.enabled" type="danger" plain @click="pause(current)">暂停查询</el-button>
            <el-button :disabled="!ready || !dirty" @click="save(false)">保存草稿</el-button>
            <el-button type="primary" :disabled="!ready" @click="save(true)">{{ current?.enabled ? '更新发布' : '发布查询页' }}</el-button>
          </template>
        </template>
        <el-button v-else-if="canWrite" :icon="Plus" type="primary" @click="edit(null)">新建查询页</el-button>
      </div>
    </header>
    <el-alert v-if="problem" type="error" :title="problem" @close="problem = ''" />
    <section v-if="!editing">
      <div class="list-tools">
        <el-input v-model="keyword" aria-label="搜索查询页" placeholder="搜索查询页" :prefix-icon="Search" clearable />
        <el-button :icon="Refresh" @click="load">刷新</el-button>
      </div>
      <div v-for="event in filtered" :key="event.id" class="list-row">
        <div>
          <strong>{{ event.title }}</strong>
          <el-tag :type="event.enabled ? 'success' : 'info'">{{ status(event) }}</el-tag>
          <p class="hint">名单 {{ event.rowCount }} 人 <template v-if="event.enabled"> · 当前开放 {{ event.publishedCount }} 人</template> · {{ date(event.updatedAt) }} 更新</p>
        </div>
        <div class="actions">
          <el-button type="primary" link @click="open(event)">{{ canWrite ? '编辑' : '查看' }}</el-button>
          <el-button v-if="event.enabled" @click="share = event">链接与二维码</el-button>
          <el-button v-if="canWrite && event.enabled" link type="danger" @click="pause(event)">暂停查询</el-button>
        </div>
      </div>
      <el-empty v-if="!filtered.length && !busy" description="暂无查询页" />
    </section>

    <template v-else>
      <div class="studio">
        <el-form class="settings" :disabled="!canWrite || busy" label-position="top" @submit.prevent>
          <section class="section basics">
            <h2>页面信息</h2>
            <el-form-item label="页面标题" required>
              <el-input v-model="draft.title" aria-label="页面标题" placeholder="如 2026 年度大会 · 嘉宾安排" maxlength="120" />
            </el-form-item>
            <el-form-item label="查询说明">
              <el-input v-model="draft.description" aria-label="查询说明" type="textarea" :autosize="{ minRows: 2, maxRows: 4 }" maxlength="500" />
            </el-form-item>
            <el-radio-group v-model="draft.theme" aria-label="页面配色">
              <el-radio v-for="theme in themes" :key="theme.id" :value="theme.id">
                <i class="swatch" :style="{ background: theme.color }"></i>{{ theme.title }}
              </el-radio>
            </el-radio-group>
          </section>
          <section class="section">
            <div class="section-head">
              <h2>嘉宾名单</h2>
              <el-button v-if="ready && canWrite" link type="primary" @click="importing = true">重新导入</el-button>
            </div>
            <button v-if="!ready" type="button" class="import-zone" @click="importing = true">
              <el-icon :size="30"><UploadFilled /></el-icon>
              <strong>粘贴表格或上传名单</strong>
              <span>从 Excel、WPS 复制，或选择 XLSX、XLS、CSV、TSV 文件</span>
            </button>
            <p v-if="!ready" class="hint">首行填列名，每位嘉宾占一行。导入时可下载模板或试用示例。</p>
            <div v-else class="numbers">
              <span><b>{{ draft.rows.length }}</b> 人</span><span><b>{{ draft.headers.length }}</b> 列</span>
              <span><b>{{ review.repeated.size }}</b> 组重名</span>
              <el-button link type="primary" @click="roster?.scrollIntoView({ block: 'start' })">查看明细 ↓</el-button>
            </div>
            <div v-if="ready && warnings.length" class="issues" role="alert">
              <strong>发布前还需处理 {{ warnings.length }} 项</strong>
              <p v-for="(warning,i) in warnings.slice(0,4)" :key="i">{{ warning }}</p>
              <p v-if="warnings.length > 4">请先处理以上问题，行号对应下方名单明细。</p>
            </div>
          </section>
          <LookupFields v-if="ready" v-model="draft" :can-write="canWrite" class="section" />
        </el-form>
        <aside ref="preview" class="preview">
          <div class="section-head">
            <h2>手机预览</h2>
            <el-radio-group v-if="ready" v-model="showResult" size="small" aria-label="预览模式">
              <el-radio-button :value="false">查询页</el-radio-button>
              <el-radio-button :value="true">个人结果</el-radio-button>
            </el-radio-group>
          </div>
          <div v-if="ready && showResult" class="person">
            <el-button :icon="ArrowLeft" size="small" aria-label="上一人" :disabled="selected === 0" @click="selected--" />
            <span>第 {{ selected + 2 }} 行 · {{ result?.name || '未指定姓名' }}</span>
            <el-button :icon="ArrowRight" size="small" aria-label="下一人" :disabled="selected === draft.rows.length - 1" @click="selected++" />
          </div>
          <div class="phone" :key="showResult ? selected : -1">
            <LookupExperience :meta="meta" :result="result" :need-code="!showResult && needsCode" preview />
          </div>
        </aside>
      </div>
      <div v-if="ready" ref="roster" class="roster">
        <LookupRoster :key="sheetId" :draft="draft" :can-write="canWrite" :selected="selected" @select="previewRow" @change="changeRows" />
      </div>
      <div v-if="ready && canWrite" class="actions bottom">
        <span class="hint">保存草稿不会改变嘉宾正在查看的安排。</span>
        <el-button :disabled="!dirty" @click="save(false)">保存草稿</el-button>
        <el-button type="primary" @click="save(true)">{{ current?.enabled ? '更新发布' : '发布查询页' }}</el-button>
      </div>
      <LookupImport v-if="canWrite" v-model="importing" :has-rows="ready" @imported="importSheet" />
    </template>
    <LookupShare :event="share" @close="share = null" />
  </div>
</template>

<script setup lang="ts">
import { computed, markRaw, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { ArrowLeft, ArrowRight, Plus, Refresh, Search, UploadFilled } from "@element-plus/icons-vue";
import { guestLookupMeta, guestLookupKey, guestLookupResult, parseGuestLookupDraft, reviewGuestLookup } from "@conference/shared";
import { useAdminSession } from "../../stores/admin-session";
import { guestLookups, type LookupSummary, type LookupDetail } from "../../services/guest-lookup";
import { applyLookupSheet, blankLookup } from "../../utils/guest-lookup-config";
import type { LookupImportData } from "../../utils/guest-lookup-sheet";
import LookupExperience from "../../components/guest-lookup/LookupExperience.vue";
import LookupFields from "../../components/guest-lookup/LookupFields.vue";
import LookupImport from "../../components/guest-lookup/LookupImport.vue";
import LookupRoster from "../../components/guest-lookup/LookupRoster.vue";
import LookupShare from "../../components/guest-lookup/LookupShare.vue";

const { hasPermission } = useAdminSession();
const canWrite = computed(() => hasPermission("guest-lookup:write"));
const themes = [{ id: "jade", color: "#146357", title: "松绿" }, { id: "blue", color: "#24578b", title: "深蓝" }, { id: "wine", color: "#853149", title: "酒红" }];
const events = shallowRef<LookupSummary[]>([]), current = shallowRef<LookupSummary | null>(null);
const busy = ref(false), editing = ref(false), importing = ref(false), problem = ref(""), keyword = ref("");
const share = shallowRef<LookupSummary | null>(null);
const draft = ref(blankLookup()), selected = ref(0), sheetId = ref(0), showResult = ref(false);
const preview = ref<HTMLElement>(), roster = ref<HTMLElement>();
const ready = computed(() => !!draft.value.rows.length);
const filtered = computed(() => events.value.filter(item => item.title.toLowerCase().includes(keyword.value.trim().toLowerCase())));
const meta = computed(() => guestLookupMeta(draft.value, 0));
const row = computed(() => draft.value.rows[selected.value]);
const result = computed(() => showResult.value && row.value ? guestLookupResult(draft.value, row.value) : null);
const review = computed(() => reviewGuestLookup(draft.value));
const needsCode = computed(() => review.value.repeated.has(guestLookupKey(row.value?.[draft.value.nameColumn] || "")));
const warnings = computed(() => draft.value.nameColumn < 0 ? ["请指定姓名列"] : review.value.errors);
// Roster changes always replace the array. Keep thousands of cells out of deep dirty-state tracking.
const settings = computed(() => JSON.stringify({ ...draft.value, rows: undefined }));
const savedSettings = ref(settings.value), savedRows = shallowRef(draft.value.rows);
const dirty = computed(() => draft.value.rows !== savedRows.value || settings.value !== savedSettings.value);

function status(event: LookupSummary) {
  if (!event.enabled) return event.publishedRevision ? "已暂停" : "草稿";
  return event.revision === event.publishedRevision ? "已发布" : "已发布 · 有新草稿";
}
function date(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", { hour12: false, month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
function resetDraft(event: LookupDetail | null) {
  const source = event?.draft || blankLookup();
  draft.value = { ...source, rows: markRaw(source.rows) };
  savedSettings.value = settings.value;
  savedRows.value = draft.value.rows;
  current.value = event;
}
function edit(event: LookupDetail | null) {
  resetDraft(event);
  selected.value = 0;
  showResult.value = ready.value;
  editing.value = true;
  problem.value = "";
  sheetId.value++;
}
function importSheet(sheet: LookupImportData) {
  draft.value = applyLookupSheet(draft.value, { ...sheet, rows: markRaw(sheet.rows) });
  sheetId.value++;
  selected.value = 0;
  showResult.value = true;
  problem.value = "";
}
function changeRows(rows: string[][], index: number) {
  draft.value.rows = markRaw(rows);
  selected.value = index;
  showResult.value = true;
}
function previewRow(index: number) {
  selected.value = index;
  showResult.value = true;
  preview.value?.scrollIntoView({ block: "start" });
}
async function run(task: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true;
  problem.value = "";
  try { await task(); }
  catch (error) {
    if (error === "cancel" || error === "close") return;
    problem.value = error instanceof Error ? error.message : "请求失败，请重试";
    ElMessage.error(problem.value);
  } finally { busy.value = false; }
}
function load() {
  return run(async () => {
    events.value = (await guestLookups.list()).items;
    if (!events.value.length && canWrite.value) edit(null);
  });
}
function open(event: LookupSummary) {
  return run(async () => edit(await guestLookups.detail(event.id)));
}
function leave() {
  return run(async () => {
    if (dirty.value) await ElMessageBox.confirm("当前修改尚未保存，离开会丢失这些修改。", "返回全部查询页", { confirmButtonText: "放弃修改" });
    editing.value = false;
    keyword.value = "";
    resetDraft(null);
    events.value = (await guestLookups.list()).items;
  });
}
function update(event: LookupDetail) {
  const { draft: _draft, ...summary } = event;
  events.value = [summary, ...events.value.filter(item => item.id !== event.id)];
}
function save(publish: boolean) {
  return run(async () => {
    if (!canWrite.value) return;
    if (!draft.value.title.trim()) throw new Error("请填写页面标题");
    if (draft.value.nameColumn < 0) throw new Error("请指定姓名列");
    const content = parseGuestLookupDraft(draft.value);
    if (publish) {
      if (warnings.value.length) throw new Error(warnings.value[0]);
      const check = content.requireCode ? "所有人都需核验。" : "知道完整姓名的人可以查看非重名嘉宾的安排。";
      const summary = `本次发布 ${content.rows.length} 人，展示「${content.fields.map(field => field.label).join("、")}」。${check}`;
      await ElMessageBox.confirm(summary + (current.value?.enabled ? "原链接和二维码将立即更新。" : ""), "确认发布查询页", {
        confirmButtonText: "确认发布", cancelButtonText: "返回检查", type: "warning", closeOnClickModal: false
      });
    }
    const event = await guestLookups.save(current.value, content, publish);
    resetDraft(event);
    update(event);
    ElMessage.success(publish ? "已发布，嘉宾现在可以查询" : "草稿已保存");
    if (publish) share.value = event;
  });
}
function pause(event: LookupSummary) {
  return run(async () => {
    await ElMessageBox.confirm("暂停后原二维码和链接将暂时无法查询。重新发布即可恢复。", "暂停查询", { confirmButtonText: "确认暂停", type: "warning" });
    const paused = await guestLookups.pause(event);
    if (current.value?.id === paused.id) current.value = paused;
    update(paused);
    ElMessage.success("查询已暂停");
  });
}
function preventLoss(event: BeforeUnloadEvent) {
  if (!dirty.value) return;
  event.preventDefault();
  event.returnValue = true;
}
onMounted(() => {
  window.addEventListener("beforeunload", preventLoss);
  void load();
});
onBeforeUnmount(() => window.removeEventListener("beforeunload", preventLoss));
</script>

<style scoped>
.lookup-admin { --line: var(--admin-color-border); min-height: 250px; color: var(--admin-color-text); }
.lookup-admin .page-header { align-items: center; }
.actions, .state, .list-tools, .section-head, .list-row, .numbers, .person { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.actions .el-button, .state .el-button { margin: 0; }
.state, .hint { color: var(--admin-color-muted); font-size: 13px; line-height: 1.65; margin: 7px 0 0; }
.list-tools { margin-bottom: 20px; }
.list-tools .el-input { width: min(300px, 68%); }
.list-row { padding: 20px 0; border-top: 1px solid var(--line); justify-content: space-between; }
.list-row strong { margin-right: 10px; font-size: 16px; overflow-wrap: anywhere; }
.studio { display: grid; grid-template-columns: minmax(0, 1fr) clamp(370px, 34%, 465px); align-items: start; gap: clamp(20px, 3vw, 60px); }
.settings { min-width: 0; }
.section { border-top: 1px solid var(--line); padding-block: 20px; }
.section-head, .person { justify-content: space-between; }
.section h2, .preview h2 { font-size: 17px; font-weight: 650; margin: 0; }
.basics h2 { margin-bottom: 12px; }
.basics .el-form-item { margin-bottom: 12px; }
.swatch { display: inline-block; width: 12px; height: 12px; border-radius: 50%; margin-right: 6px; vertical-align: -1px; }
.import-zone {
  display: grid; place-items: center; gap: 8px; width: 100%; padding: 28px 12px; margin: 14px 0;
  color: var(--el-color-primary); background: var(--el-color-primary-light-9);
  border: 1px dashed var(--el-color-primary-light-5); border-radius: 10px; cursor: pointer; font: inherit;
}
.import-zone:hover { border-color: currentColor; }
.import-zone span { color: var(--admin-color-muted); font-size: 13px; line-height: 1.5; }
.numbers { gap: 20px; margin-top: 12px; font-size: 13px; }
.numbers b { font-size: 18px; }
.issues { margin-top: 15px; background: #fff6e8; color: #8a4808; padding: 12px 16px; border-radius: 6px; font-size: 13px; }
.issues p { margin: 5px 0 0; }
.preview { position: sticky; top: 0; background: var(--admin-color-panel-muted); border-radius: 12px; padding: 18px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
.person { font-size: 13px; flex-wrap: nowrap; }
.person span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.phone { max-height: max(350px, calc(100dvh - 310px)); overflow: auto; border-radius: 14px; border: 1px solid var(--line); }
.roster, .bottom { border-top: 1px solid var(--line); padding-top: 20px; min-width: 0; }
.bottom { justify-content: flex-end; padding-bottom: 20px; }
.bottom span { margin: 0 auto 0 0; }
@media(max-width: 970px) {
  .studio { grid-template-columns: minmax(0, 1fr); }
  .preview { position: static; width: 100%; max-width: 465px; margin: auto; }
  .phone { max-height: 650px; }
}
@media(max-width: 600px) {
  .preview { padding: 10px; }
  .numbers { gap: 10px; }
  .basics .el-radio { margin-right: 16px; }
}
</style>
