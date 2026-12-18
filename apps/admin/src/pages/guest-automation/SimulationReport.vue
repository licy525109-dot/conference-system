<template>
  <div class="ga-stack">
    <div class="panels">
      <article v-for="stat in stats" :key="stat.group" class="panel">
        <div class="ga-line ga-space">
          <div>
            <h3>模拟群 {{ stat.group }}</h3>
            <span class="ga-tip">{{ groupLabels[stat.group] }}</span>
          </div>
          <div class="score ga-tabular"><b>{{ stat.count }}</b> / {{ target }} 条</div>
        </div>
        <div class="slots ga-tabular" :aria-label="stat.group + ' 群编号回执'">
          <span v-for="(entry, i) in stat.cells" :key="i" :class="entry ? entry.issue ? 'fault' : 'hit' : ''"
            :title="entry ? entry.issue || beijing(entry.receivedAt) : '暂无模拟回执'">
            {{ String(i + 1).padStart(2, '0') }}
          </span>
        </div>
      </article>
    </div>
    <div class="ga-line ga-space">
      <p class="ga-tip">对照群 C · 分论坛嘉宾 · 不在模拟接收范围内</p>
      <div class="ga-line legend ga-tip">
        <span>待核对</span><span class="hit">已收</span><span class="fault">异常</span>
      </div>
    </div>
    <el-alert v-if="job && result && banner" :type="banner.type" :title="banner.title" :description="banner.detail"
      :closable="false" show-icon />
    <template v-if="job && result">
      <div class="ga-line ga-space">
        <div class="ga-line">
          <h2>模拟回执明细</h2>
          <el-select v-model="filter" aria-label="筛选模拟回执" style="width:130px">
            <el-option value="all" label="全部模拟群" />
            <el-option v-for="stat in stats" :key="stat.group" :value="stat.group" :label="'仅 ' + stat.group + ' 群'" />
            <el-option value="errors" label="仅异常" />
          </el-select>
        </div>
        <el-button :icon="Download" @click="exportCsv(job)">导出全部 CSV</el-button>
      </div>
      <el-table :data="visibleRows" max-height="345" :empty-text="filter==='errors' ? '没有异常记录' : '暂无模拟回执'">
        <AdminTableIndex />
        <el-table-column label="模拟群" width="84" align="center" prop="group" />
        <el-table-column label="编号" width="76" align="center">
          <template #default="{ row }">{{ String(row.round).padStart(2,'0') }}</template>
        </el-table-column>
        <el-table-column label="模拟结果" width="130">
          <template #default="{ row }"><el-tag :type="row.issue ? 'danger' : 'success'" size="small">{{ row.issue || resultLabels.ok }}</el-tag></template>
        </el-table-column>
        <el-table-column label="预置消息" min-width="235">
          <template #default="{ row }"><span class="message">{{ row.text }}</span></template>
        </el-table-column>
        <el-table-column label="生成 / 接收（北京）" min-width="176">
          <template #default="{ row }">
            <div class="ga-tabular">{{ beijing(row.at) }}</div>
            <span class="ga-tip ga-tabular">{{ beijing(row.receivedAt) }}</span>
          </template>
        </el-table-column>
      </el-table>
    </template>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Download } from "@element-plus/icons-vue";
import AdminTableIndex from "../../components/AdminTableIndex.vue";
import { exportCsv } from "./download";
import {
  beijing, groupLabels, receiptSummary, resultLabels, selectedGroups, target, type Group, type Scope, type SimJob
} from "./model";

const props = defineProps<{ job?: SimJob; scope: Scope }>();
const filter = ref<Group | "all" | "errors">("all");
watch(() => props.job?.id, () => { filter.value = "all"; });
const result = computed(() => props.job ? receiptSummary(props.job) : null);
const stats = computed(() => result.value?.stats ?? selectedGroups(props.scope).map(group => ({
  group, count: 0, cells: Array<null>(target).fill(null)
})));
const visibleRows = computed(() => (result.value?.rows ?? []).filter(row => filter.value === "all" ||
  (filter.value === "errors" ? !!row.issue : row.group === filter.value)).reverse());
const banner = computed(() => {
  const job = props.job;
  const summary = result.value;
  if (!job || !summary) return null;
  const issue = summary.errors[0];
  if (job.status === "BLOCKED" || issue || (job.status === "FINISHED" && !summary.passed)) {
    return {
      type: "error" as const, title: issue || "本次模拟未通过核验",
      detail: job.note || "模拟回执不完整，请查看明细。"
    };
  }
  if (summary.passed) return { type: "success" as const, title: "模拟通过 · 每个目标群均收到 32 条", detail: job.note };
  return job.note ? { type: "info" as const, title: job.note, detail: "" } : null;
});
</script>

<style scoped>
.panels { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,340px),1fr)); gap:16px; }
.panel { min-width:0; padding:16px; border:1px solid var(--admin-color-border); border-radius:8px; }
.panel h3 { font-size:15px; margin:0; line-height:1.6; }
.score { font-size:14px; color:var(--admin-color-muted); white-space:nowrap; }
.score b { font-size:28px; color:var(--admin-color-text); font-weight:600; }
.slots { display:grid; grid-template-columns:repeat(16,minmax(0,1fr)); gap:4px; margin-top:12px; }
.slots span, .legend span { background:#f0f2f4; border-radius:4px; font-size:12px; color:#636872; text-align:center; }
.slots span { line-height:28px; }
.legend span { padding:2px 10px; }
.slots .hit, .legend .hit { background:var(--admin-color-success-soft); color:#196c50; font-weight:600; }
.slots .fault, .legend .fault { background:var(--admin-color-danger-soft); color:var(--admin-color-danger); font-weight:600; }
.message { word-break:break-word; }
@media(max-width:960px) { .slots { grid-template-columns:repeat(8, minmax(0,1fr)); } }
@media(max-width:600px) { .panel { padding:12px; } }
</style>
