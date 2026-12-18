<template>
  <div class="ga-stack">
    <section class="ga-line ga-space notice">
      <div class="ga-line">
        <el-icon :size="23"><Lock /></el-icon>
        <div>
          <h2>安全云模拟 · 每群 32 条</h2>
          <p>仅使用虚构群和固定话术，不连接企微，不向真实嘉宾发送消息。关闭页面后服务端仍会继续运行。</p>
        </div>
      </div>
      <el-button :icon="Refresh" :loading="refreshing" :disabled="busy" @click="load(true)">刷新</el-button>
    </section>
    <el-alert v-if="disabled" type="warning" title="云端模拟调度已停用。可查看已有记录，暂停期间不会推进轮次。" :closable="false" />
    <el-alert v-if="error" type="error" :title="error" :closable="false" />
    <p v-if="!canEdit" class="ga-tip">当前为只读模式。启动和控制模拟需要企微编辑权限。</p>

    <section v-if="!active && canEdit" class="new-job">
      <el-form label-position="top" :disabled="!loaded || disabled || busy || !!error" class="form">
        <el-form-item label="模拟范围">
          <el-select v-model="settings.scope" aria-label="模拟范围">
            <el-option v-for="(name, key) in scopeLabels" :key="key" :label="name" :value="key" />
          </el-select>
        </el-form-item>
        <el-form-item label="预设场景">
          <el-select v-model="settings.mode" aria-label="预设场景">
            <el-option v-for="(name, key) in modeLabels" :key="key" :label="name" :value="key" />
          </el-select>
        </el-form-item>
        <el-form-item label="轮次间隔">
          <el-select v-model="settings.intervalMs" aria-label="轮次间隔">
            <el-option v-for="(name, key) in intervals" :key="key" :label="name" :value="Number(key)" />
          </el-select>
        </el-form-item>
        <el-form-item label="开始时间">
          <el-radio-group v-model="timed">
            <el-radio-button :value="false">立即</el-radio-button>
            <el-radio-button :value="true">定时</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="timed" label="北京时间（未来 30 天内）" class="date">
          <el-date-picker v-model="scheduled" type="datetime" placeholder="选择日期和时间"
            format="YYYY-MM-DD HH:mm:ss" value-format="YYYY-MM-DD HH:mm:ss" />
        </el-form-item>
        <el-button type="primary" :icon="VideoPlay" :loading="busy" @click="create">{{ timed ? '预约模拟' : '启动模拟' }}</el-button>
      </el-form>
      <p class="ga-tip">每轮向所选模拟群各生成一条编号消息，同一账号限一个进行中的任务。出现异常将自动阻断。</p>
    </section>
    <p v-if="!loaded && !error" class="ga-tip">正在获取云端模拟进度…</p>
    <template v-if="loaded">
      <section class="ga-stack ga-rule">
        <div class="ga-line ga-space">
          <div>
            <div class="ga-line">
              <h2>{{ active ? '当前模拟' : current ? '最近一次模拟' : '回执预览' }}</h2>
              <el-tag v-if="current" :type="statusTone(current)">{{ statusLabels[current.status] }}</el-tag>
              <b v-if="current" class="ga-tabular">{{ current.round }} / {{ target }} 轮</b>
            </div>
            <p v-if="current" class="ga-tip ga-tabular">
              {{ scopeLabels[current.scope] }} · {{ modeLabels[current.mode] }} · 每 {{ intervals[current.intervalMs] }} 一轮
              · 计划开始 {{ beijing(current.scheduledAt) }}
              <span v-if="current.nextAt && active && active.status !== 'PAUSED'"> · 下一轮 {{ beijing(current.nextAt) }}</span>
            </p>
          </div>
          <div v-if="active && canEdit" class="ga-line">
            <el-button v-for="action in actionsFor(active)" :key="action" :type="action === 'stop' ? 'danger' : 'primary'" plain
              :disabled="busy || !!error || (disabled && action === 'resume')" @click="control(action)">
              {{ actionLabels[action] }}
            </el-button>
          </div>
        </div>
        <SimulationReport :job="current" :scope="current?.scope || settings.scope" />
        <p class="ga-tip">模拟通过表示每个目标群在同一北京时间自然月内获得完整的 01–32 号模拟回执。真实送达和是否需要人工操作仍须用测试群单独验证。</p>
      </section>

      <section class="ga-stack ga-rule">
        <div class="ga-line ga-space">
          <h2>我的模拟记录</h2>
          <span class="ga-tip">最近 10 次 · {{ active ? '自动刷新中' : '已同步' }}</span>
        </div>
        <el-table :data="jobs" row-key="id" empty-text="尚无模拟记录">
          <AdminTableIndex />
          <el-table-column label="计划开始（北京）" min-width="175">
            <template #default="{ row }">{{ beijing(row.scheduledAt) }}</template>
          </el-table-column>
          <el-table-column label="范围 / 场景" min-width="175">
            <template #default="{ row }">
              {{ scopeLabels[row.scope as Scope] }}<div class="ga-tip">{{ modeLabels[row.mode as Mode] }}</div>
            </template>
          </el-table-column>
          <el-table-column label="模拟进度" width="110">
            <template #default="{ row }">{{ row.round }} / {{ target }} 轮</template>
          </el-table-column>
          <el-table-column label="状态" width="116">
            <template #default="{ row }">
              <el-tag :type="statusTone(row)" size="small">{{ statusLabels[row.status as SimJob['status']] }}</el-tag>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="148">
            <template #default="{ row }">
              <el-button link type="primary" @click="openHistory(row)">详情</el-button>
              <el-button link type="primary" @click="exportCsv(row)">导出 CSV</el-button>
            </template>
          </el-table-column>
        </el-table>
      </section>
    </template>

    <el-dialog v-model="historyOpen" class="history" width="min(960px, 95vw)" top="5vh" title="云端模拟详情" destroy-on-close>
      <template v-if="history">
        <p class="ga-tip">{{ beijing(history.scheduledAt) }} · {{ modeLabels[history.mode] }} · 每 {{ intervals[history.intervalMs] }} 一轮 · {{ statusLabels[history.status] }}</p>
        <SimulationReport :job="history" :scope="history.scope" />
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { Lock, Refresh, VideoPlay } from "@element-plus/icons-vue";
import AdminTableIndex from "../../components/AdminTableIndex.vue";
import { apiRequest } from "../../services/api";
import SimulationReport from "./SimulationReport.vue";
import {
  actionsFor, beijing, inProgress, intervals, modeLabels, scopeLabels, simulationInput, statusLabels,
  target, type JobAction, type Mode, type Scope, type SimInput, type SimJob
} from "./model";
import { exportCsv } from "./download";

const props = defineProps<{ visible: boolean; canEdit: boolean }>();
const endpoint = "/admin/wecom/guest-automation/simulations";
const actionLabels = { pause: "暂停", resume: "继续", stop: "终止" };
const settings = reactive<SimInput>({ scope: "AB", mode: "ok", intervalMs: 1000 });
const timed = ref(false);
const scheduled = ref("");
const jobs = ref<SimJob[]>([]);
const loaded = ref(false);
const disabled = ref(false);
const busy = ref(false);
const refreshing = ref(false);
const error = ref("");
const active = computed(() => jobs.value.find(inProgress));
const current = computed<SimJob | undefined>(() => active.value || jobs.value[0]);
const historyId = ref("");
const historyOpen = ref(false);
const history = computed(() => jobs.value.find(job => job.id === historyId.value));
function openHistory(job: SimJob) {
  historyId.value = job.id;
  historyOpen.value = true;
}
function statusTone(job: SimJob) {
  if (job.status === "BLOCKED") return "danger";
  if (job.status === "RUNNING" || job.status === "FINISHED") return "success";
  if (job.status === "PAUSED") return "warning";
  return "info";
}

let timer: number | undefined;
let reading: AbortController | undefined;
let destroyed = false;
function cancelRead() {
  window.clearTimeout(timer);
  reading?.abort();
  refreshing.value = false;
}
function poll() {
  window.clearTimeout(timer);
  if (destroyed || document.hidden || !props.visible || busy.value) return;
  const delay = error.value ? 5000 : active.value && !disabled.value ? active.value.status === "PAUSED" ? 4000 : 1000 : 30000;
  timer = window.setTimeout(() => void load(), delay);
}
async function load(manual = false) {
  if (destroyed || busy.value || !props.visible || document.hidden) return;
  cancelRead();
  reading = new AbortController();
  const { signal } = reading;
  refreshing.value = manual;
  try {
    const result = await apiRequest<{items: SimJob[]; disabled: boolean}>(endpoint, { signal });
    if (signal.aborted) return;
    jobs.value = result.items;
    disabled.value = result.disabled;
    loaded.value = true;
    error.value = "";
  } catch (e) {
    if (!signal.aborted) error.value = (e instanceof Error ? e.message : "进度读取失败") + "。显示的数据可能已过期，正在重试。";
  } finally {
    if (!signal.aborted) {
      refreshing.value = false;
      poll();
    }
  }
}
function onVisibility() {
  if (props.visible && !document.hidden) void load();
  else cancelRead();
}
watch(() => props.visible, onVisibility);
onMounted(() => {
  document.addEventListener("visibilitychange", onVisibility);
  onVisibility();
});
onBeforeUnmount(() => {
  destroyed = true;
  document.removeEventListener("visibilitychange", onVisibility);
  cancelRead();
});

async function mutate(url: string, body?: object) {
  if (!props.canEdit || busy.value || destroyed || error.value) return;
  busy.value = true;
  cancelRead();
  try {
    const updated = await apiRequest<SimJob>(url, { method: "POST", body: JSON.stringify(body) });
    if (destroyed) return;
    jobs.value = [updated, ...jobs.value.filter(other => other.id !== updated.id)].slice(0, 10);
    if (!body) ElMessage.success(statusLabels[updated.status]);
    else {
      timed.value = false;
      scheduled.value = "";
      ElMessage.success(updated.status === "SCHEDULED" ? "已预约云端模拟" : "已启动云端模拟");
    }
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : "操作未确认，请刷新核对");
  } finally {
    busy.value = false;
    void load();
  }
}
function create() {
  if (active.value || !loaded.value || disabled.value) return;
  try {
    if (timed.value && !scheduled.value) throw new Error("请选择开始时间");
    const input = simulationInput(settings, timed.value ? scheduled.value : "");
    void mutate(endpoint, input);
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : "请检查模拟参数");
  }
}
async function control(action: JobAction) {
  const job = active.value;
  if (!job || !actionsFor(job).includes(action) || (disabled.value && action === "resume")) return;
  if (action === "stop") {
    try {
      await ElMessageBox.confirm("已生成的模拟回执会保留，终止后无法继续本次模拟。", "终止云端模拟？", {
        confirmButtonText: "确认终止", cancelButtonText: "取消", type: "warning"
      });
    } catch { return; }
    if (job.id !== active.value?.id) return;
  }
  await mutate(endpoint + "/" + encodeURIComponent(job.id) + "/" + action);
}
</script>

<style scoped>
.notice { background:var(--admin-color-success-soft); color:#165d46; border-radius:8px; padding:16px 18px; }
.notice > .ga-line { flex:1 1 360px; }
.notice > .ga-line > div { flex:1; min-width:min(100%,195px); }
.notice p { font-size:13px; margin:3px 0 0; line-height:1.6; }
.new-job { display:grid; gap:10px; }
.form { display:flex; gap:12px; flex-wrap:wrap; align-items:flex-end; }
.form .el-form-item { flex:1 1 135px; min-width:0; margin:0; }
.form .el-form-item:nth-child(2) { flex:1.35 1 172px; }
.form .el-form-item:nth-child(4) { flex:0 0 132px; }
.form .date { flex:1 1 220px; }
.form .date :deep(.el-date-editor) { width:100%; }
.history .ga-tip { margin-bottom:16px; }
.history :deep(.el-dialog__body) { overflow:auto; max-height:76vh; }
@media(max-width:600px) {
  .form .el-form-item, .form .el-form-item:nth-child(2), .form .el-form-item:nth-child(4) { flex:1 1 100%; }
  .form > .el-button { flex:1 1 100%; }
}
</style>
