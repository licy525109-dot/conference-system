<template>
  <section class="admin-page">
    <AdminPageHeader title="账号管理" eyebrow="系统管理">
      <template #actions>
        <el-tooltip content="刷新账号" placement="top"><el-button :icon="Refresh" aria-label="刷新账号" :disabled="loading || saving" @click="load" /></el-tooltip>
        <el-button v-if="canManageRoles" type="primary" :icon="Plus" :disabled="loading || saving || Boolean(loadError)" @click="openCreate">新增账号</el-button>
      </template>
    </AdminPageHeader>
    <el-alert v-if="loadError" :title="loadError" type="error" :closable="false" show-icon />
    <section v-loading="loading" class="table-panel">
      <el-table :data="accounts" empty-text="暂无账号">
        <AdminTableIndex />
        <el-table-column prop="username" label="用户名" min-width="160" />
        <el-table-column prop="displayName" label="显示名" min-width="160" />
        <el-table-column label="角色" min-width="220"><template #default="{ row }">{{ rolesText(row) }}</template></el-table-column>
        <el-table-column label="报名会议范围" min-width="240"><template #default="{ row }"><span class="conference-scope-text">{{ conferenceScopeText(row) }}</span></template></el-table-column>
        <el-table-column label="外部会议看板" min-width="220"><template #default="{ row }"><span class="conference-scope-text">{{ externalScopeText(row) }}</span></template></el-table-column>
        <el-table-column label="邀请函范围" min-width="220"><template #default="{ row }"><span class="conference-scope-text">{{ invitationScopeText(row) }}</span></template></el-table-column>
        <el-table-column label="状态" width="100"><template #default="{ row }"><AdminStatusBadge :status="row.enabled" /></template></el-table-column>
        <el-table-column label="操作" width="100" fixed="right"><template #default="{ row }"><el-button size="small" :disabled="loading || saving || Boolean(loadError)" @click="openEdit(row)">编辑</el-button></template></el-table-column>
      </el-table>
    </section>
    <el-dialog v-model="dialogVisible" :title="form.id ? '编辑账号' : '新增账号'" width="min(640px, calc(100vw - 32px))" destroy-on-close :close-on-click-modal="false" @close="form.password = ''">
      <el-alert v-if="saveError" :title="saveError" type="error" :closable="false" show-icon class="account-alert" />
      <el-form ref="formRef" :model="form" :rules="rules" label-position="top" :disabled="saving" @submit.prevent="save">
        <template v-if="canManageRoles">
        <el-form-item label="用户名" prop="username"><el-input v-model="form.username" :disabled="Boolean(form.id)" autocomplete="off" /></el-form-item>
        <el-form-item label="显示名"><el-input v-model="form.displayName" /></el-form-item>
        <el-form-item label="密码" prop="password"><el-input v-model="form.password" type="password" autocomplete="new-password" :placeholder="form.id ? '留空则不修改' : '请输入密码'" /></el-form-item>
        <el-form-item label="角色">
          <el-select v-model="form.roleIds" multiple style="width: 100%">
            <el-option v-for="role in roles" :key="role.id" :label="role.enabled ? role.name : `${role.name}（已停用）`" :value="role.id" :disabled="!role.enabled" />
          </el-select>
          <div v-if="offerBoardPresets" class="board-presets">
            <span>仅使用现场看板时，点选下方岗位即可替换默认的会议运营角色。</span>
            <div>
              <el-button v-for="role in boardPresets" :key="role.id" size="small"
                @click="form.roleIds = [role.id]">{{ role.name.replace('现场看板 · ', '') }}</el-button>
            </div>
          </div>
          <div v-if="form.roleIds.length > 1 && pptPresetSelected" class="board-help">
            多个角色的权限会合并。如只负责 PPT 播放，请移除其他角色。
          </div>
          <el-button v-if="invitationEditor && !form.roleIds.includes(invitationEditor.id)" link type="primary" @click="form.roleIds.push(invitationEditor.id)">添加邀请函编辑人员角色</el-button>
        </el-form-item>
        <el-alert v-if="hasBoardAccess" class="account-alert" :closable="false" show-icon
          :type="noBoardGrant ? 'warning' : 'info'"
          :title="noBoardGrant
            ? '请至少选择一场报名会议或外部会议看板，否则该账号将看不到任何现场看板。'
            : '岗位权限适用于该账号可访问的所有现场看板。多个角色的权限会合并。'" />
        <el-form-item label="会议范围">
          <el-radio-group v-model="form.conferenceScopeMode" :disabled="!scopeAvailable">
            <el-radio-button value="ASSIGNED" :disabled="form.id === admin?.id">指定会议</el-radio-button>
            <el-radio-button value="ALL">全部会议</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-alert v-if="!scopeAvailable" title="未返回该账号的会议范围，本次保存将保留原有授权。" type="warning" :closable="false" show-icon class="account-alert" />
        <template v-else-if="form.conferenceScopeMode === 'ASSIGNED'">
          <el-form-item label="报名会议">
            <el-select v-model="form.conferenceIds" multiple filterable collapse-tags collapse-tags-tooltip :max-collapse-tags="3" :loading="choicesLoading" :loading-text="`正在加载会议（已读取 ${choicesLoadedCount} 项）`" :disabled="!choicesReady" placeholder="选择报名会议" style="width: 100%" no-data-text="暂无可授权会议">
              <el-option v-for="item in conferenceOptions" :key="item.id" :label="item.title" :value="item.id" :disabled="item.unavailable" />
            </el-select>
          </el-form-item>
          <div v-if="choicesError" class="choice-error">
            <el-alert :title="choicesError" type="error" :closable="false" show-icon />
            <el-button :icon="Refresh" :disabled="choicesLoading || saving" @click="loadConferenceChoices">重试</el-button>
          </div>
          <p v-else-if="choicesReady" class="muted-text">可授权报名会议 {{ conferences.length }} 场，已选 {{ form.conferenceIds.length }} 场。</p>
          <el-alert v-if="!form.conferenceIds.length" title="未选择报名会议。外部会议看板和邀请函可在下方分别授权。" type="info" :closable="false" show-icon class="account-alert" />
        </template>
        </template>
        <p v-else class="muted-text">正在编辑 {{ form.username }} 的外部会议看板范围。角色和其他账号设置保持不变。</p>
        <el-alert v-if="scopeAvailable && form.conferenceScopeMode === 'ALL'" title="全部会议包含当前及未来新增的报名会议和外部会议看板。可执行的操作由角色权限决定。" type="warning" :closable="false" show-icon class="account-alert" />
        <el-alert v-else-if="!scopeAvailable || !externalAvailable" title="未读取到外部会议看板范围，本次保存将保留原授权。请刷新后重试。" type="warning" :closable="false" show-icon class="account-alert" />
        <template v-else>
          <el-form-item label="外部会议看板">
            <el-select v-model="form.externalBoardIds" multiple filterable clearable collapse-tags collapse-tags-tooltip :max-collapse-tags="3"
              aria-label="外部会议看板" placeholder="搜索并选择外部会议看板" style="width: 100%" :loading="externalLoading" :disabled="!externalReady" no-data-text="暂无外部会议看板">
              <el-option v-for="item in externalOptions" :key="item.id" :label="item.title" :value="item.id">
                {{ item.title }} <small>{{ item.id.slice(-6) }}</small>
              </el-option>
            </el-select>
            <div class="board-help">仅授权所选会议的现场看板，不开放报名、签到或邀请函。取消选择并保存即可撤销。</div>
          </el-form-item>
          <div v-if="externalError" class="choice-error">
            <el-alert :title="externalError" type="error" :closable="false" show-icon />
            <el-button :icon="Refresh" :disabled="externalLoading || saving" @click="loadExternalBoards">重试</el-button>
          </div>
          <el-alert v-if="canManageRoles && form.externalBoardIds.length && !hasBoardAccess" title="当前角色没有现场看板查看权限。请在上方选择看板岗位。" type="warning" :closable="false" show-icon class="account-alert" />
        </template>
        <AccountInvitationGrants v-if="canManageRoles" :key="form.id || 'new'" v-model="form.invitationCampaignIds" :existing="existingInvitations" :available="invitationScopeAvailable" :unrestricted="allInvitations" :can-view="selectedPermissions.has('invitation:view')" @ready="invitationChoicesReady = $event" />
        <el-form-item v-if="canManageRoles" label="启用"><el-switch v-model="form.enabled" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="dialogVisible = false">取消</el-button><el-button type="primary" :loading="saving" :disabled="!canSave" @click="save">保存</el-button></template>
    </el-dialog>
  </section>
</template>

<script setup lang="ts">
import AdminTableIndex from "../../components/AdminTableIndex.vue";
import AccountInvitationGrants from "../../components/AccountInvitationGrants.vue";
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { ElMessage, ElMessageBox, type FormInstance, type FormRules } from "element-plus";
import { Plus, Refresh } from "@element-plus/icons-vue";
import AdminPageHeader from "../../components/AdminPageHeader.vue";
import AdminStatusBadge from "../../components/AdminStatusBadge.vue";
import { createAccount, listAccounts, listAccountExternalBoardOptions, listConferences, listRoles, updateAccount } from "../../services/admin";
import type { AdminAccount, Conference, Role, InvitationGrantOption, ExternalBoardOption } from "../../services/types";
import { useAdminSession } from "../../stores/admin-session";

const { admin, hasPermission } = useAdminSession();
const canManageRoles = computed(() => hasPermission("system:role"));
const accounts = ref<AdminAccount[]>([]);
const roles = ref<Role[]>([]);
const conferences = ref<Conference[]>([]);
const existingGrants = ref<NonNullable<AdminAccount['conferenceGrants']>>([]);
const dialogVisible = ref(false);
const loading = ref(false);
const saving = ref(false);
const loadError = ref("");
const saveError = ref("");
const choicesLoading = ref(false);
const choicesReady = ref(false);
const choicesError = ref("");
const choicesLoadedCount = ref(0);
const scopeAvailable = ref(true);
const initialScope = ref("");
const externalAvailable = ref(true);
const externalReady = ref(false);
const externalLoading = ref(false);
const externalError = ref("");
const externalOptions = ref<ExternalBoardOption[]>([]);
const initialExternal = ref("");
const invitationScopeAvailable = ref(true);
const invitationChoicesReady = ref(false);
const existingInvitations = ref<InvitationGrantOption[]>([]);
const initialInvitations = ref("");
const invitationEditor = computed(() => roles.value.find(role => role.code === 'INVITATION_EDITOR' && role.enabled));
const boardPresets = computed(() => roles.value.filter(role =>
  role.system && role.enabled && ["LIVE_BOARD_HOST", "LIVE_BOARD_DIRECT", "LIVE_BOARD_TIME", "LIVE_BOARD_NOTES", "LIVE_BOARD_PPT"].includes(role.code)
));
const pptPresetSelected = computed(() => boardPresets.value.some(role => role.code === "LIVE_BOARD_PPT" && form.roleIds.includes(role.id)));
const offerBoardPresets = computed(() => !form.id && boardPresets.value.length > 0 &&
  (!form.roleIds.length || (form.roleIds.length === 1 && roles.value.some(r => r.code === 'CONFERENCE_OPERATOR' && r.id === form.roleIds[0]))));
const selectedPermissions = computed(() => new Set(roles.value.filter(role => role.enabled && form.roleIds.includes(role.id)).flatMap(role => role.permissions.map(permission => permission.code))));
const allInvitations = computed(() => form.conferenceScopeMode === 'ALL' && (selectedPermissions.value.has('invitation:access') || roles.value.some(role => form.roleIds.includes(role.id) && role.code === 'SUPER_ADMIN')));
const invitationScopeChanged = computed(() => invitationScopeAvailable.value && (!form.id || initialInvitations.value !== invitationKey()));
const formRef = ref<FormInstance>();
const form = reactive({ id: "", username: "", displayName: "", password: "", roleIds: [] as string[], enabled: true, conferenceScopeMode: "ASSIGNED" as "ALL" | "ASSIGNED", conferenceIds: [] as string[], externalBoardIds: [] as string[], invitationCampaignIds: [] as string[] });
let choicesRequest = 0;
let externalRequest = 0;
let disposed = false;
const rules: FormRules = {
  username: [{ required: true, whitespace: true, message: "请输入用户名", trigger: "blur" }],
  password: [{ validator: (_rule, value: string, callback) => callback(form.id || value.trim() ? undefined : new Error("请输入新账号密码")), trigger: "blur" }]
};
const scopeChanged = computed(() => scopeAvailable.value && (!form.id || initialScope.value !== scopeKey()));
const hasBoardAccess = computed(() => selectedPermissions.value.has("live-board:view") || selectedPermissions.value.has("*"));
const noBoardGrant = computed(() => scopeAvailable.value && externalAvailable.value && form.conferenceScopeMode === "ASSIGNED" &&
  !form.conferenceIds.length && !form.externalBoardIds.length);
const externalChanged = computed(() => scopeAvailable.value && externalAvailable.value && form.conferenceScopeMode === "ASSIGNED" &&
  initialExternal.value !== externalKey());
const canSave = computed(() => {
  if (saving.value || (externalChanged.value && !externalReady.value)) return false;
  if (!canManageRoles.value) return Boolean(form.id) && externalChanged.value;
  return (!scopeChanged.value || form.conferenceScopeMode === "ALL" || !form.conferenceIds.length || choicesReady.value)
    && (!invitationScopeChanged.value || !form.invitationCampaignIds.length || invitationChoicesReady.value);
});
const conferenceOptions = computed(() => {
  const items = conferences.value.map(item => ({ id: item.id, title: item.title, unavailable: false }));
  const ids = new Set(items.map(item => item.id));
  for (const id of form.conferenceIds) {
    if (!ids.has(id)) items.push({ id, title: `${existingGrants.value.find(grant => grant.conferenceId === id)?.conference.title ?? id}（当前不可选）`, unavailable: true });
  }
  return items;
});

onMounted(() => void load());
onBeforeUnmount(() => { disposed = true; choicesRequest++; externalRequest++; form.password = ""; });

async function load() {
  loading.value = true;
  loadError.value = "";
  try {
    roles.value = canManageRoles.value ? (await listRoles()).items : [];
    accounts.value = (await listAccounts()).items;
  } catch (cause) { loadError.value = cause instanceof Error ? cause.message : "账号加载失败，请重试"; }
  finally { loading.value = false; }
}

async function loadConferenceChoices() {
  const request = ++choicesRequest;
  choicesReady.value = false;
  choicesError.value = "";
  choicesLoadedCount.value = 0;
  conferences.value = [];
  if (!hasPermission("conference:view")) {
    choicesError.value = "当前账号无权读取报名会议列表，无法新增报名会议授权";
    choicesLoading.value = false;
    return;
  }
  choicesLoading.value = true;
  try {
    const items = new Map<string, Conference>();
    for (let page = 1; ; page++) {
      const result = await listConferences({ page, pageSize: 100 });
      if (request !== choicesRequest) return;
      const previousSize = items.size;
      for (const item of result.items) items.set(item.id, item);
      choicesLoadedCount.value = items.size;
      if (items.size >= result.total) break;
      // Reject incomplete or repeated pages instead of presenting a silently truncated grant list.
      if (!result.items.length || items.size === previousSize || result.page !== page) throw new Error("会议列表未完整加载，请重试后再授权");
    }
    conferences.value = [...items.values()];
    choicesReady.value = true;
  } catch (cause) {
    if (request === choicesRequest) choicesError.value = cause instanceof Error ? cause.message : "会议列表加载失败，请重试";
  } finally {
    if (request === choicesRequest) choicesLoading.value = false;
  }
}

function externalKey() { return JSON.stringify([...new Set(form.externalBoardIds)].sort()); }

function prepareExternalBoards(row?: AdminAccount) {
  externalRequest++;
  externalAvailable.value = !row || Array.isArray(row.externalBoardIds);
  form.externalBoardIds = [...(row?.externalBoardIds ?? [])];
  initialExternal.value = externalKey();
  externalOptions.value = row?.externalBoards ?? [];
  externalReady.value = false;
  externalError.value = "";
  if (scopeAvailable.value && externalAvailable.value && (canManageRoles.value || form.conferenceScopeMode === "ASSIGNED")) void loadExternalBoards();
}

async function loadExternalBoards() {
  const request = ++externalRequest;
  externalReady.value = false;
  externalLoading.value = true;
  externalError.value = "";
  try {
    const result = await listAccountExternalBoardOptions();
    if (request !== externalRequest) return;
    externalOptions.value = result.items;
    externalReady.value = true;
  } catch (cause) {
    if (request === externalRequest) externalError.value = cause instanceof Error ? cause.message : "外部会议看板加载失败，请重试";
  } finally {
    if (request === externalRequest) externalLoading.value = false;
  }
}

function openCreate() {
  const operator = roles.value.find(role => role.code === "CONFERENCE_OPERATOR" && role.enabled);
  Object.assign(form, { id: "", username: "", displayName: "", password: "", roleIds: operator ? [operator.id] : [], enabled: true, conferenceScopeMode: "ASSIGNED", conferenceIds: [], invitationCampaignIds: [] });
  invitationScopeAvailable.value = true;
  invitationChoicesReady.value = false;
  existingInvitations.value = [];
  scopeAvailable.value = true;
  existingGrants.value = [];
  prepareExternalBoards();
  saveError.value = "";
  dialogVisible.value = true;
  void loadConferenceChoices();
}

function openEdit(row: AdminAccount) {
  Object.assign(form, {
    id: row.id,
    username: row.username,
    displayName: row.displayName ?? "",
    password: "",
    roleIds: row.roles.map((role) => role.id),
    enabled: row.enabled,
    conferenceScopeMode: row.conferenceScopeMode ?? "ASSIGNED",
    conferenceIds: [...(row.conferenceIds ?? row.conferenceGrants?.map(grant => grant.conferenceId) ?? [])],
    invitationCampaignIds: [...(row.invitationCampaignIds ?? row.invitationCampaigns?.map(item => item.id) ?? [])]
  });
  invitationScopeAvailable.value = row.invitationCampaignIds !== undefined;
  invitationChoicesReady.value = false;
  existingInvitations.value = row.invitationCampaigns ?? [];
  initialInvitations.value = invitationKey();
  existingGrants.value = row.conferenceGrants ?? [];
  scopeAvailable.value = row.conferenceScopeMode !== undefined;
  initialScope.value = scopeKey();
  prepareExternalBoards(row);
  saveError.value = "";
  dialogVisible.value = true;
  if (canManageRoles.value) void loadConferenceChoices();
}

async function save() {
  if (!canSave.value || !await formRef.value?.validate().catch(() => false)) return;
  if (saving.value || !dialogVisible.value) return;
  saving.value = true;
  saveError.value = "";
  try {
    if (scopeChanged.value && form.conferenceScopeMode === "ALL") {
      const confirmed = await ElMessageBox.confirm("确认将当前及未来新增的报名会议和外部会议看板全部纳入该账号的权限范围？", "全部会议授权", {
        type: "warning", confirmButtonText: "确认授权", cancelButtonText: "取消"
      }).then(() => true, () => false);
      if (!confirmed || disposed || !dialogVisible.value) return;
    }
    const externalGrant = externalChanged.value ? { externalBoardIds: [...form.externalBoardIds] } : {};
    const payload = canManageRoles.value ? {
      ...externalGrant,
      username: form.username.trim(), displayName: form.displayName.trim() || null, password: form.password,
      roleIds: [...form.roleIds], enabled: form.enabled,
      ...(invitationScopeChanged.value ? { invitationCampaignIds: [...form.invitationCampaignIds] } : {}),
      ...(scopeChanged.value ? { conferenceScopeMode: form.conferenceScopeMode, conferenceIds: form.conferenceScopeMode === "ALL" ? [] : [...form.conferenceIds] } : {})
    } : externalGrant;
    const request = form.id ? updateAccount(form.id, payload) : createAccount(payload);
    form.password = "";
    await request;
    dialogVisible.value = false;
    ElMessage.success("账号已保存");
    await load();
  } catch (cause) { saveError.value = cause instanceof Error ? cause.message : "账号保存失败"; }
  finally { saving.value = false; form.password = ""; }
}

function rolesText(row: AdminAccount) {
  return row.roles.map((role) => role.name).join("、") || "-";
}

function scopeKey() { return JSON.stringify([form.conferenceScopeMode, form.conferenceScopeMode === "ALL" ? [] : [...new Set(form.conferenceIds)].sort()]); }
function invitationKey() { return JSON.stringify([...new Set(form.invitationCampaignIds)].sort()); }
function invitationScopeText(row: AdminAccount) {
  const assignedRoles = roles.value.filter(role => role.enabled && row.roles.some(item => item.id === role.id));
  if (row.conferenceScopeMode === 'ALL' && assignedRoles.some(role => role.code === 'SUPER_ADMIN' || role.permissions.some(permission => permission.code === 'invitation:access'))) return '全部邀请函（角色授权）';
  if (row.invitationCampaignIds === undefined) return '邀请函范围待同步';
  return row.invitationCampaigns?.map(item => `${item.title}${item.conferenceId ? '' : '（外部）'}`).join('、') || (row.invitationCampaignIds.length ? `已授权 ${row.invitationCampaignIds.length} 场` : '未授权邀请函');
}
function externalScopeText(row: AdminAccount) {
  if (!row.conferenceScopeMode || !row.externalBoardIds) return "外部看板范围待同步";
  if (row.conferenceScopeMode === "ALL") return "全部外部会议看板";
  return row.externalBoardIds.map(id => row.externalBoards?.find(item => item.id === id)?.title ?? id).join("、") || "未授权外部看板";
}
function conferenceScopeText(row: AdminAccount) {
  if (!row.conferenceScopeMode) return "会议范围待同步";
  if (row.conferenceScopeMode === "ALL") return "全部报名会议";
  const ids = row.conferenceIds ?? row.conferenceGrants?.map(grant => grant.conferenceId) ?? [];
  if (!ids.length) return "未授权报名会议";
  return ids.map(id => row.conferenceGrants?.find(grant => grant.conferenceId === id)?.conference.title ?? id).join("、");
}
</script>

<style scoped>
.board-help { line-height: 1.6; margin-top: 6px; font-size: 13px; color: var(--el-text-color-secondary); }
.board-presets { color: var(--el-text-color-secondary); font-size: 13px; margin-block: 6px; }
.board-presets > div { display: flex; gap: 6px; flex-wrap: wrap; }
.board-presets :deep(.el-button) { margin-left: 0; }
.account-alert { margin-bottom: 18px; }
.choice-error { display: flex; align-items: flex-start; gap: 12px; margin-bottom: 18px; }
.choice-error .el-alert { min-width: 0; }
.conference-scope-text { overflow-wrap: anywhere; }
</style>
