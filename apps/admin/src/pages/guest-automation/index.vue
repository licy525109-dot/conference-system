<template>
  <section class="admin-page ga-page">
    <AdminPageHeader title="嘉宾自动化运营中心" subtitle="检查通知调度、分群和回执。所有时间均为北京时间。" />
    <el-alert v-if="!canRead" title="需要会议查看和企微查看权限，请联系管理员开通。" type="warning" :closable="false" />
    <el-tabs v-else v-model="tab">
      <el-tab-pane label="云端模拟" name="simulation">
        <SimulationPanel :visible="tab === 'simulation'" :can-edit="canEdit" />
      </el-tab-pane>
      <el-tab-pane label="会议概览" name="meetings">
        <MeetingOverview v-if="tab === 'meetings'" />
      </el-tab-pane>
    </el-tabs>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import AdminPageHeader from "../../components/AdminPageHeader.vue";
import { useAdminSession } from "../../stores/admin-session";
import MeetingOverview from "./MeetingOverview.vue";
import SimulationPanel from "./SimulationPanel.vue";

const tab = ref("simulation");
const { hasPermission } = useAdminSession();
const canRead = computed(() => hasPermission("wecom:view") && hasPermission("conference:view"));
const canEdit = computed(() => hasPermission("wecom:write"));
</script>

<style>
.ga-page { min-width:0; }
.ga-page .ga-line { display:flex; align-items:center; gap:10px; flex-wrap:wrap; min-width:0; }
.ga-page .ga-line .el-button + .el-button { margin-left:0; }
.ga-page .ga-space { justify-content:space-between; }
.ga-page h2 { font-size:16px; font-weight:650; line-height:1.5; margin:0; }
.ga-page .ga-tip { color:var(--admin-color-muted); font-size:13px; line-height:1.65; margin:0; overflow-wrap:anywhere; }
.ga-page .ga-stack { display:grid; grid-template-columns:minmax(0, 1fr); gap:18px; }
.ga-page .ga-rule { border-top:1px solid var(--admin-color-border); padding-top:20px; }
.ga-page .ga-tabular { font-variant-numeric:tabular-nums; }
.ga-page .el-tabs__content { overflow:visible; }
.ga-page .el-tab-pane { min-width:0; }
.ga-page .ga-pages { justify-content:flex-end; flex-wrap:wrap; }
@media (max-width:600px) {
  .ga-page .ga-stack { gap:14px; }
  .ga-page .ga-line { gap:8px; }
}
</style>
