<template>
  <section class="admin-page guest-center">
    <AdminPageHeader title="嘉宾服务中心" subtitle="按角色安排专属群通知。群主在企微确认发送，嘉宾在「我的会务安排」提交回执。">
      <template #actions>
        <el-button v-if="canSelect" @click="navigateTo('/wecom/guest-automation')">嘉宾自动化运营中心</el-button>
        <el-button :icon="Refresh" :loading="loading" :disabled="!conferenceId" @click="reload">刷新</el-button>
        <el-button v-if="canEdit && canSelect" type="primary" :disabled="!data || loading" :icon="Plus" @click="compose()">新建通知</el-button>
      </template>
    </AdminPageHeader>

    <el-alert v-if="!canSelect" type="warning" title="需要会议查看权限才能选择会议，请联系管理员开通。" :closable="false" />
    <div v-else class="meeting-bar">
      <strong>当前会议</strong>
      <ConferenceSelect v-model="conferenceId" placeholder="输入会议名称搜索" class="meeting-picker" />
      <span v-if="data" class="reading">可通知 <b>{{ ready.length }}</b> 群</span>
      <span v-if="data" class="reading">定时计划 <b>{{ data.tasks.filter(t => t.status === 'CREATED' && t.scheduledAt).length }}</b></span>
      <span v-if="data" class="reading">求助回执 <b :class="{ attention: help }">{{ help }}</b></span>
    </div>
    <el-alert v-if="error" type="error" :closable="false" :title="error" />
    <div v-if="canSelect && !conferenceId" class="intro">
      <h2>选择会议，开始整理专属群</h2>
      <ol>
        <li><b>关联嘉宾</b>勾选服务群，匹配报名名单或导入 Excel。</li>
        <li><b>按角色通知</b>核对每个群的实际内容，保存草稿或安排企微任务。</li>
        <li><b>跟进回执</b>分别核对企微发送结果和嘉宾主动回复。</li>
      </ol>
      <el-button text type="primary" @click="navigateTo('/wecom/groups')">前往客户群列表同步企微群 →</el-button>
    </div>

    <div v-else-if="canSelect" v-loading="loading" class="workspace">
      <template v-if="data">
        <el-tabs v-model="tab">
          <el-tab-pane label="嘉宾与服务群" name="groups">
            <GroupRoster :conference-id="conferenceId" :data="data" :roles="roles" @reload="reload" @notify="ids => compose(undefined, ids)" />
          </el-tab-pane>
          <el-tab-pane label="通知计划与回执" name="tasks">
            <CopyPlan v-if="canEdit" :conference-id="conferenceId" :groups="ready" @reload="reload" />
            <TaskBoard :key="boardVersion" :tasks="data.tasks" @reload="reload" @reuse="content => compose(content)" />
          </el-tab-pane>
          <el-tab-pane label="话术模板" name="templates">
            <div class="gs-row">
              <span class="gs-hint">模板可跨会议使用。请用变量填写嘉宾姓名、会场等信息。</span>
              <el-button v-if="canEdit" class="gs-tail" @click="editTemplate()">新建模板</el-button>
            </div>
            <el-table :data="data.templates" empty-text="暂未保存话术模板">
              <AdminTableIndex />
              <el-table-column prop="name" label="模板名称" min-width="155" />
              <el-table-column label="角色" min-width="125">
                <template #default="{ row }">{{ row.roles.join('、') || '不限' }}</template>
              </el-table-column>
              <el-table-column prop="text" label="通知内容" min-width="230" show-overflow-tooltip />
              <el-table-column v-if="canEdit" label="操作" width="190" fixed="right">
                <template #default="{ row }">
                  <el-button link type="primary" @click="compose(row)">使用模板</el-button>
                  <el-button link @click="editTemplate(row)">编辑</el-button>
                  <el-button link type="danger" :disabled="pending" @click="deleteTemplate(row)">删除</el-button>
                </template>
              </el-table-column>
            </el-table>
          </el-tab-pane>
        </el-tabs>
        <MessageEditor v-if="editor" :initial="editor" :roles="roles" :conference-id="conferenceId"
          :groups="ready" :attendees="data.attendees" :templates="data.templates"
          @close="editor = null" @saved="saved" @refresh="reload" />
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import AdminTableIndex from "../../components/AdminTableIndex.vue";
import { computed, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { Plus, Refresh } from "@element-plus/icons-vue";
import AdminPageHeader from "../../components/AdminPageHeader.vue";
import ConferenceSelect from "../../components/selectors/ConferenceSelect.vue";
import { useAdminSession } from "../../stores/admin-session";
import { navigateTo, routeQuery } from "../../router";
import { isReady, loadWorkspace, removeTemplate, useAction, type Workspace, type Content } from "./model";
import GroupRoster from "./GroupRoster.vue";
import MessageEditor from "./MessageEditor.vue";
import CopyPlan from "./CopyPlan.vue";
import TaskBoard from "./TaskBoard.vue";

const { canEdit, run, pending } = useAction();
const canSelect = useAdminSession().hasPermission("conference:view");
const conferenceId = ref(canSelect ? routeQuery.value.conferenceId || "" : "");
const tab = ref("groups");
const data = ref<Workspace>();
const loading = ref(false);
const error = ref("");
const editor = ref<{ template: boolean; id?: string; content?: Content; groupIds?: string[] } | null>(null);
const ready = computed(() => data.value?.groups.filter(g => isReady(g, conferenceId.value)) || []);
const boardVersion = ref(0);
const help = computed(() => data.value?.tasks.reduce((sum, t) => sum + t.help, 0) || 0);
const roles = computed(() => [...new Set([
  "分享嘉宾", "参会嘉宾", "主理人", "分论坛嘉宾",
  ...(data.value?.groups.flatMap(g => g.guestRoles) || []),
  ...(data.value?.attendees.flatMap(a => a.roles) || []),
  ...(data.value?.templates.flatMap(t => t.roles) || [])
])]);

let request = 0;
async function reload() {
  const id = ++request;
  loading.value = !!conferenceId.value;
  error.value = "";
  if (!conferenceId.value) return;
  try {
    const workspace = await loadWorkspace(conferenceId.value);
    if (id === request) data.value = workspace;
  } catch (e) {
    if (id === request) error.value = e instanceof Error ? e.message : "加载失败，请刷新重试";
  } finally {
    if (id === request) loading.value = false;
  }
}

watch(conferenceId, () => {
  data.value = undefined;
  editor.value = null;
  tab.value = "groups";
  void reload();
}, { immediate: true });

function compose(content?: Content, groupIds?: string[]) {
  editor.value = { template: false, content, groupIds };
}
function editTemplate(content?: Content & { id: string }) {
  editor.value = { template: true, id: content?.id, content };
}
function saved(destination: string) {
  editor.value = null;
  tab.value = destination;
  boardVersion.value++;
  void reload();
}
function deleteTemplate(template: Content & { id: string }) {
  run(async () => {
    await ElMessageBox.confirm("所有会议都将无法继续使用该模板，已有计划不受影响。", "删除「" + template.name + "」", { type: "warning", confirmButtonText: "删除", cancelButtonText: "取消" });
    await removeTemplate(template.id);
    ElMessage.success("已删除模板");
    await reload();
  });
}
</script>

<style scoped>
.meeting-bar { display:flex; align-items:center; flex-wrap:wrap; gap:12px 20px; padding:16px 18px; border-radius:8px; background:var(--admin-color-panel-soft); font-size:14px; }
.meeting-picker { min-width:min(210px,100%); flex:1 1 260px; max-width:500px; }
.reading { color:var(--admin-color-muted); font-size:13px; white-space:nowrap; }
.reading b { margin:0 3px; color:var(--admin-color-text); font-size:18px; font-variant-numeric:tabular-nums; }
.reading .attention { color:var(--admin-color-danger); }
.intro { padding:30px 0; text-align:center; }
.intro h2 { font-size:18px; }
.intro ol { display:flex; flex-wrap:wrap; gap:20px; padding:12px; justify-content:center; list-style:none; }
.intro li { color:var(--admin-color-muted); font-size:14px; line-height:1.7; width:220px; }
.intro b { display:block; color:var(--admin-color-primary-strong); margin-bottom:4px; }
.workspace { min-height:200px; }
</style>

<style>
.gs-row { display:flex; align-items:center; flex-wrap:wrap; gap:8px; margin:0 0 14px; }
.gs-row > .el-button + .el-button { margin-left:0; }
.gs-row .gs-tail { margin-left:auto; }
.gs-row > .el-select { width:145px; }
.gs-row > .el-input { width:210px; }
.gs-hint { font-size:13px; color:var(--admin-color-muted); line-height:1.65; overflow-wrap:anywhere; }
.gs-msg { white-space:pre-wrap; overflow-wrap:anywhere; font-size:14px; line-height:1.65; }
.gs-footer { display:flex; gap:10px; align-items:center; justify-content:flex-end; flex-wrap:wrap; }
.gs-footer .el-button + .el-button { margin-left:0; }
.gs-dialog { max-width:96vw; }
.gs-dialog .el-dialog__body { max-height:70vh; overflow:auto; }
.gs-pages { margin-top:14px; justify-content:flex-end; flex-wrap:wrap; }
</style>
