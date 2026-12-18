<template>
  <div v-if="canEdit" class="gs-row">
    <el-button :disabled="!conferenceId || pending" @click="open">沿用往届计划</el-button>
    <span class="gs-hint">按本届角色和分论坛重新匹配服务群，批量保存为草稿。</span>
  </div>
  <el-dialog v-if="visible" v-model="visible" title="沿用往届计划" width="930px" top="5vh" class="gs-dialog"
    :close-on-click-modal="false" :show-close="!pending" :close-on-press-escape="!pending">
    <div class="gs-row">
      <b>来源会议</b>
      <ConferenceSelect class="source" :model-value="source" placeholder="搜索并选择往届会议"
        :disabled="pending || reviewed" @update:model-value="selectSource" />
      <span class="gs-hint">本届可通知 {{ ready.length }} 群</span>
    </div>
    <el-alert type="warning" :closable="false" title="原指定群、群主和发送时间不沿用。角色及分论坛都为空时会匹配本届全部可通知群，请核实接收范围、正文中的人名日期和链接。" />
    <el-table v-if="source" v-loading="pending" :data="rows" row-key="id" max-height="400" class="plans"
      :empty-text="source === conferenceId ? '请选择其他会议' : '未找到可沿用的通知计划'">
      <AdminTableIndex />
      <el-table-column type="expand">
        <template #default="{ row }">
          <div class="details">
            <div class="gs-msg">{{ row.content.text }}</div>
            <p v-if="row.content.linkUrl" class="gs-hint">{{ row.content.linkTitle }} · {{ row.content.linkUrl }}</p>
            <el-table v-if="row.preview" :data="row.preview.targets" max-height="220" size="small">
              <AdminTableIndex />
              <el-table-column prop="groupName" label="本届服务群" min-width="160" />
              <el-table-column prop="guestName" label="嘉宾" width="110" />
              <el-table-column label="实际正文" min-width="220">
                <template #default="{ row: target }"><div class="gs-msg">{{ target.text }}</div></template>
              </el-table-column>
            </el-table>
          </div>
        </template>
      </el-table-column>
      <el-table-column width="50">
        <template #header>
          <el-checkbox aria-label="全选可用计划" :disabled="pending || !available.length"
            :model-value="!!available.length && selected.length === available.length"
            :indeterminate="!!selected.length && selected.length < available.length"
            @change="toggleAll" />
        </template>
        <template #default="{ row }">
          <el-checkbox v-model="row.checked" :aria-label="row.content.name" :disabled="pending || !selectable(row)" />
        </template>
      </el-table-column>
      <el-table-column label="通知名称 / 往届创建时间" min-width="205">
        <template #default="{ row }">
          <b>{{ row.content.name }}</b>
          <div class="gs-hint">{{ localTime(row.createdAt) }} · 原 {{ row.total }} 群</div>
          <div v-if="row.content.linkUrl || row.content.requireReceipt" class="gs-hint">
            {{ row.content.linkUrl ? '含链接' : '' }} {{ row.content.requireReceipt ? '需要回执' : '' }}
          </div>
        </template>
      </el-table-column>
      <el-table-column label="角色 / 分论坛" min-width="165">
        <template #default="{ row }">{{ row.content.roles.join('、') || '全部角色' }}<div class="gs-hint">{{ row.content.forum || '全部分论坛' }}</div></template>
      </el-table-column>
      <el-table-column label="本届接收范围" min-width="195">
        <template #default="{ row }">
          <el-tag v-if="row.saved" type="success">已保存草稿</el-tag>
          <span v-else-if="row.error" class="problem">{{ row.error }}</span>
          <span v-else-if="row.preview"><b>{{ row.preview.targets.length }} 群</b> · {{ row.preview.ownerCount }} 位群主</span>
          <span v-else class="gs-hint">待预览</span>
        </template>
      </el-table-column>
    </el-table>
    <p v-if="reviewed" class="gs-hint">展开通知可核对本届服务群与实际正文。未匹配的计划不会保存。</p>
    <template #footer>
      <div class="gs-footer">
        <el-button :disabled="pending" @click="visible = false">关闭</el-button>
        <el-button v-if="reviewed" :disabled="pending" @click="back">重新选择</el-button>
        <el-button v-if="!reviewed" type="primary" :loading="pending" :disabled="!selected.length" @click="review">
          预览 {{ selected.length }} 条计划
        </el-button>
        <el-button v-else type="primary" :loading="pending" :disabled="!selected.length" @click="save">
          保存 {{ selected.length }} 条草稿
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import AdminTableIndex from "../../components/AdminTableIndex.vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import ConferenceSelect from "../../components/selectors/ConferenceSelect.vue";
import { isReady, loadWorkspace, localTime, post, useAction, type Content, type Preview, type ServiceGroup, type ServiceTask } from "./model";

const props = defineProps<{ conferenceId: string; groups: ServiceGroup[] }>();
const emit = defineEmits<{ reload: [] }>();
const { pending, run, canEdit } = useAction();
type Row = Pick<ServiceTask, "id" | "createdAt" | "total" | "content"> & {
  checked: boolean; saved: boolean; preview?: Preview; error?: string;
};
const visible = ref(false);
const reviewed = ref(false);
const source = ref("");
const rows = ref<Row[]>([]);
const ready = computed(() => props.groups.filter(g => isReady(g, props.conferenceId)));
const selectable = (row: Row) => !row.saved && (!reviewed.value || !!row.preview);
const available = computed(() => rows.value.filter(selectable));
const selected = computed(() => available.value.filter(r => r.checked));
const copied = new Set<string>();
let revision = 0;
function invalidate() {
  revision++;
  visible.value = false;
  copied.clear();
}
watch(() => props.conferenceId, invalidate, { flush: "sync" });
onBeforeUnmount(invalidate);
function open() {
  source.value = "";
  rows.value = [];
  reviewed.value = false;
  visible.value = true;
}
function selectSource(id: string) {
  if (pending.value || reviewed.value) return;
  const version = ++revision;
  source.value = id;
  rows.value = [];
  if (!id || id === props.conferenceId) return;
  run(async () => {
    const data = await loadWorkspace(id);
    if (version !== revision) return;
    rows.value = data.tasks.filter(t => t.status !== "CANCELLED" && t.content).map(t => ({
      id: t.id, content: t.content, createdAt: t.createdAt, total: t.total, checked: false, saved: copied.has(t.id)
    }));
  });
}
function toggleAll(value: unknown) {
  for (const row of available.value) row.checked = !!value;
}
function back() {
  reviewed.value = false;
  for (const row of rows.value) {
    row.preview = undefined;
    row.error = "";
  }
}
function payload(content: Content, groupIds: string[]) {
  const { name, text, roles, forum, linkTitle, linkUrl, requireReceipt } = content;
  return { conferenceId: props.conferenceId, name, text, roles, forum, linkTitle, linkUrl, requireReceipt, groupIds };
}
function review() {
  run(async () => {
    const version = revision;
    if (!selected.value.length || !source.value || source.value === props.conferenceId) return;
    for (const row of selected.value) {
      if (version !== revision) return;
      const { roles, forum } = row.content;
      const ids = ready.value.filter(g => (!forum || g.guestForum === forum)
        && (!roles.length || g.guestRoles.some(role => roles.includes(role)))).map(g => g.id);
      try {
        if (!ids.length) throw new Error("本届没有匹配的可通知群");
        const result = await post<Preview>("/preview", payload(row.content, ids));
        const expected = new Set(ids);
        if (!result.previewKey || result.targets.length !== expected.size || result.targets.some(t => !expected.delete(t.groupId))) {
          throw new Error("接收范围有变，请刷新后重新核对");
        }
        row.preview = result;
      } catch (error) {
        row.checked = false;
        row.error = error instanceof Error ? error.message : "预览失败，请重试";
      }
    }
    if (version === revision) reviewed.value = true;
  });
}
function save() {
  run(async () => {
    const version = revision;
    const plans = selected.value;
    if (!reviewed.value || !plans.length || plans.some(row => !row.preview)) return;
    const count = new Set(plans.flatMap(row => row.preview!.targets.map(t => t.groupId))).size;
    await ElMessageBox.confirm("请确认已核对本届 " + count + " 个服务群、正文与链接。本次仅保存 " + plans.length + " 条草稿，不会定时或发送。",
      "确认沿用计划", { confirmButtonText: "确认保存草稿", cancelButtonText: "继续核对", type: "warning" });
    let saved = 0;
    for (const row of plans) {
      if (version !== revision) return;
      const { previewKey, targets } = row.preview!;
      try {
        await post("/tasks", { ...payload(row.content, targets.map(t => t.groupId)), previewKey, mode: "DRAFT" });
        if (version !== revision) return;
        copied.add(row.id);
        row.checked = false;
        row.saved = true;
        saved++;
      } catch (error) {
        row.error = error instanceof Error ? error.message : "保存失败，请核对通知记录";
      }
    }
    if (version !== revision) return;
    if (saved) emit("reload");
    if (saved === plans.length) {
      ElMessage.success("已保存 " + saved + " 条草稿");
      visible.value = false;
    } else {
      ElMessage.warning("已保存 " + saved + " 条，另有 " + (plans.length - saved) + " 条请核对失败原因和通知记录");
    }
  });
}
</script>

<style scoped>
.gs-row > .source { width: min(100%, 420px); }
.plans { margin-top: 14px; }
.details { padding: 8px 20px; }
.problem { color: var(--admin-color-danger); overflow-wrap: anywhere; }
</style>
