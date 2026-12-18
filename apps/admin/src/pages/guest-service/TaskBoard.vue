<template>
  <div class="gs-row">
    <el-input v-model="keyword" placeholder="搜索通知名称" clearable />
    <el-select v-model="filter" clearable placeholder="全部计划">
      <el-option label="草稿" value="DRAFT" />
      <el-option label="定时待提交" value="CREATED" />
      <el-option label="待核对发送" value="waiting" />
      <el-option label="有求助回执" value="help" />
      <el-option label="发送异常" value="error" />
    </el-select>
    <span class="gs-hint">企微已发送仅表示群内发出消息，回执以嘉宾本人操作为准。</span>
  </div>
  <el-table :data="filtered" row-key="id" empty-text="暂无符合条件的通知计划">
    <AdminTableIndex />
    <el-table-column label="通知 / 创建时间" min-width="190">
      <template #default="{ row }">
        <b>{{ row.name }}</b><div class="gs-hint">{{ localTime(row.createdAt) }}</div>
      </template>
    </el-table-column>
    <el-table-column label="计划状态" min-width="160">
      <template #default="{ row }">
        <el-tag :type="tone(row.status)">{{ label(row.status) }}</el-tag>
        <div v-if="row.scheduledAt" class="gs-hint">计划 {{ localTime(row.scheduledAt) }}</div>
        <div v-if="row.errorMessage" class="gs-hint error">{{ row.errorMessage }}</div>
      </template>
    </el-table-column>
    <el-table-column label="已发 / 目标群" min-width="124">
      <template #default="{ row }">
        <b>{{ row.sent }}</b> / {{ row.total }}
        <div v-if="row.failed" class="gs-hint error">{{ row.failed }} 群失败</div>
      </template>
    </el-table-column>
    <el-table-column label="嘉宾回执" min-width="132">
      <template #default="{ row }">
        <template v-if="row.requireReceipt">确认 {{ row.confirmed }} · <span :class="{error:row.help}">求助 {{ row.help }}</span></template>
        <span v-else class="gs-hint">无需回执</span>
      </template>
    </el-table-column>
    <el-table-column label="操作" width="204" fixed="right">
      <template #default="{ row }">
        <el-button type="primary" link :disabled="pending" @click="inspect(row.id)">详情</el-button>
        <el-button v-if="canSend && refreshable(row)" link :disabled="pending" @click="sync(row.id)">核对企微</el-button>
        <el-button v-if="canSend && ['CREATED','DRAFT'].includes(row.status)" type="danger" link :disabled="pending" @click="cancel(row)">取消</el-button>
        <el-button v-if="canEdit && row.content" link :disabled="pending" @click="reuse(row)">复用</el-button>
      </template>
    </el-table-column>
  </el-table>

  <el-dialog :model-value="!!detail" class="gs-dialog" title="通知详情与回执" top="5vh" width="1020px" @close="detailId=''">
    <template v-if="detail">
      <div class="gs-row">
        <b>{{ detail.name }}</b>
        <el-tag :type="tone(detail.status)">{{ label(detail.status) }}</el-tag>
        <span class="gs-hint">已发送 {{ detail.sent }} / {{ detail.total }} 群 · 失败 {{ detail.failed }} 群</span>
        <span v-if="detail.requireReceipt" class="gs-hint">确认 {{ detail.confirmed }} · 求助 {{ detail.help }}</span>
      </div>
      <p class="gs-hint" v-if="detail.content?.linkUrl">附带链接　{{ detail.content.linkTitle }} · {{ detail.content.linkUrl }}</p>
      <el-alert v-if="detail.errorMessage" type="warning" :title="detail.errorMessage" :closable="false" />
      <div class="gs-row">
        <el-input v-model="search" clearable placeholder="姓名、群名或群主" />
        <el-select v-model="focus" clearable placeholder="全部明细">
          <el-option value="unsent" label="未确认已发" />
          <el-option value="FAILED" label="发送失败" />
          <template v-if="detail.requireReceipt">
            <el-option value="missing" label="已发待回执" />
            <el-option value="HELP" label="需要协助" />
            <el-option value="ACK" label="已收到" />
            <el-option value="ATTEND" label="确认参加" />
          </template>
        </el-select>
        <span class="gs-hint">{{ displayed.length }} 群</span>
        <el-button class="gs-tail" :disabled="pending" @click="inspect(detail.id, true)">刷新回执</el-button>
        <el-button v-if="canSend && refreshable(detail)" type="primary" plain :loading="pending" @click="sync(detail.id)">核对企微发送结果</el-button>
      </div>
      <el-table :data="displayed" max-height="385">
        <AdminTableIndex />
        <el-table-column label="服务群 / 群主" min-width="170">
          <template #default="{ row }">{{ row.groupName }}<div class="gs-hint">{{ row.ownerUserId }}</div></template>
        </el-table-column>
        <el-table-column prop="guestName" label="嘉宾" width="110" />
        <el-table-column label="通知正文" min-width="215">
          <template #default="{ row }"><div class="gs-msg">{{ row.text }}</div></template>
        </el-table-column>
        <el-table-column label="发送进度" min-width="135">
          <template #default="{ row }">
            <el-tag :type="tone(row.status)" size="small">{{ label(row.status) }}</el-tag>
            <div v-if="row.errorReason" class="gs-hint">{{ row.errorReason }}</div>
          </template>
        </el-table-column>
        <el-table-column v-if="detail.requireReceipt" label="回执" min-width="145">
          <template #default="{ row }">
            <span :class="{error:row.response==='HELP'}">{{ replies[row.response] || (row.status==='SENT' ? '待回复' : '—') }}</span>
            <div v-if="row.respondedAt" class="gs-hint">{{ localTime(row.respondedAt) }}</div>
          </template>
        </el-table-column>
      </el-table>
    </template>
    <template #footer>
      <div class="gs-footer">
        <el-date-picker v-if="canSend && detail?.status==='DRAFT'" type="datetime" v-model="scheduledAt" placeholder="留空立即提交，或选择时间" :disabled="pending" />
        <span v-else class="gs-hint">没有发送记录的群请先在企微核实，避免重复通知。</span>
        <el-button @click="detailId=''">关闭</el-button>
        <el-button v-if="canSend && detail?.status==='DRAFT'" type="primary" :disabled="!items.length || items.length !== detail.total" :loading="pending" @click="submit(detail)">{{ scheduledAt ? "定时提交企微" : "提交草稿至企微" }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>
<script setup lang="ts">
import AdminTableIndex from "../../components/AdminTableIndex.vue";
import { computed, ref } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { createOfficialWecomGroupMessageTask, refreshWecomGroupMessageTaskResult } from "../../services/admin";
import { loadDeliveries, localTime, post, useAction, type Content, type Delivery, type ServiceTask } from "./model";

const props = defineProps<{ tasks: ServiceTask[] }>();
const emit = defineEmits<{ reload: []; reuse: [content: Content] }>();
const { pending, run, canSend, canEdit } = useAction();
const keyword = ref(""), filter = ref(""), search = ref(""), focus = ref("");
const items = ref<Delivery[]>([]);
const scheduledAt = ref<Date>();
const detailId = ref("");
const detail = computed(() => props.tasks.find(t => t.id === detailId.value));
const names: Record<string,string> = {
  DRAFT:"草稿", CREATED:"定时待提交", WAITING_CONFIRM:"待群主确认或核对", SENDING:"提交中", SENT:"已发送",
  PARTIAL_FAILED:"部分失败", FAILED:"失败", SKIPPED:"未提交", CANCELLED:"已取消", PENDING:"待提交", UNKNOWN:"待核对"
};
const replies: Record<string,string> = { HELP:"需要协助", ACK:"已收到", ATTEND:"确认参加" };
function label(status: string) { return names[status] || "待核对"; }
function tone(status: string) {
  if (status === "SENT") return "success";
  if (["FAILED","PARTIAL_FAILED","SKIPPED"].includes(status)) return "danger";
  if (["WAITING_CONFIRM","SENDING","CREATED"].includes(status)) return "warning";
  return "info";
}
function refreshable(t: ServiceTask) { return t.status === "WAITING_CONFIRM" || t.status === "PARTIAL_FAILED"; }
const filtered = computed(() => props.tasks.filter(t => {
  if (!t.name.includes(keyword.value.trim())) return false;
  if (filter.value === "help") return t.help > 0;
  if (filter.value === "error") return tone(t.status) === "danger";
  if (filter.value === "waiting") return refreshable(t);
  return !filter.value || filter.value === t.status;
}));
const displayed = computed(() => items.value.filter(row => {
  if (![row.guestName, row.groupName, row.ownerUserId].join(" ").includes(search.value.trim())) return false;
  if (focus.value === "unsent") return row.status !== "SENT";
  if (focus.value === "missing") return row.status === "SENT" && !row.response;
  return !focus.value || row.status === focus.value || row.response === focus.value;
}));
function inspect(id: string, refresh = false) {
  run(async () => {
    const response = await loadDeliveries(id);
    items.value = response.items;
    if (refresh) emit("reload");
    else {
      scheduledAt.value = undefined;
      detailId.value = id;
      search.value = focus.value = "";
    }
  });
}
function sync(id: string) {
  run(async () => {
    const response = await refreshWecomGroupMessageTaskResult(id);
    emit("reload");
    if (detailId.value === id) items.value = (await loadDeliveries(id)).items;
    ElMessage.info(String(response.message || "已核对企微记录"));
  });
}
function cancel(task: ServiceTask) {
  run(async () => {
    await ElMessageBox.confirm("取消后，这条通知将无法提交企微。", "取消「" + task.name + "」", {confirmButtonText:"确认取消",cancelButtonText:"保留"});
    await post("/tasks/" + encodeURIComponent(task.id) + "/cancel");
    emit("reload");
    ElMessage.success("已取消通知");
  });
}
function reuse(task: ServiceTask) {
  run(async () => {
    await ElMessageBox.confirm("仅复用话术、角色和分论坛。请重新选择群主或接收群并预览。", "复用通知", {confirmButtonText:"继续编辑",cancelButtonText:"取消"});
    emit("reuse",task.content);
  });
}
function submit(task: ServiceTask) {
  run(async () => {
    if (scheduledAt.value) {
      const date = scheduledAt.value;
      if (!(date.getTime() > Date.now())) throw new Error("请选择未来的提交时间");
      await ElMessageBox.confirm("将于 " + localTime(date.toISOString()) + " 向企微提交全部 " + task.total + " 个群的任务，群主仍需确认。", "确认定时提交", {type:"warning",confirmButtonText:"保存计划",cancelButtonText:"继续核对"});
      await post("/tasks/" + encodeURIComponent(task.id) + "/schedule", {scheduledAt:date.toISOString()});
      detailId.value = "";
      emit("reload");
      ElMessage.success("已保存定时计划");
      return;
    }
    await ElMessageBox.confirm("提交草稿中的全部 " + task.total + " 个群，群主仍需在企微确认。", "确认提交「" + task.name + "」", {type:"warning",confirmButtonText:"确认提交",cancelButtonText:"继续核对"});
    try {
      const response = await createOfficialWecomGroupMessageTask(task.id);
      const result = response.result as { created: boolean; message: string; status: string };
      if (result.created && result.status !== "PARTIAL_FAILED") ElMessage.success(result.message);
      else ElMessage.warning(result.message || "部分群未提交，请核对详情");
    } finally {
      detailId.value = "";
      emit("reload");
    }
  });
}
</script>

<style scoped>
.error { color:var(--admin-color-danger); }
.el-alert { margin:10px 0; }
</style>
