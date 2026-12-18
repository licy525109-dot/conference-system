<template>
  <el-dialog :model-value="true" :title="initial.template ? (initial.id ? '编辑话术模板' : '新建话术模板') : preview ? '核对通知与接收群' : '新建通知'"
    width="870px" top="5vh" class="gs-dialog" :close-on-click-modal="false" :show-close="!pending"
    :close-on-press-escape="!pending" @close="emit('close')">
    <template v-if="!preview">
      <el-form label-position="top" :disabled="pending">
        <div class="editor-grid">
          <el-form-item :label="initial.template ? '模板名称' : '通知名称'" required>
            <el-input v-model="form.name" placeholder="如 · 报到日彩排提醒" maxlength="100" />
          </el-form-item>
          <el-form-item v-if="!initial.template" label="套用话术">
            <el-select v-model="templateId" filterable placeholder="选择常用话术或自建模板" @change="applyTemplate">
              <el-option-group label="常用话术">
                <el-option v-for="t in starterTemplates" :key="t.id" :label="t.name" :value="t.id" />
              </el-option-group>
              <el-option-group v-if="templates.length" label="自建模板">
              <el-option v-for="t in templates" :key="t.id" :label="t.name" :value="t.id" />
              </el-option-group>
            </el-select>
          </el-form-item>
        </div>
        <div v-if="initial.groupIds" class="range">
          已指定 {{ initial.groupIds.length }} 个专属群。套用模板时仅使用正文、链接与回执设置，保留所选群。
        </div>
        <div v-else>
          <div class="editor-grid">
            <el-form-item label="嘉宾角色">
              <el-select v-model="form.roles" multiple filterable clearable :allow-create="initial.template" default-first-option placeholder="全部角色，选中任一角色即匹配">
                <el-option v-for="role in roles" :key="role" :value="role" />
              </el-select>
            </el-form-item>
            <el-form-item label="分论坛">
              <el-select v-model="form.forum" clearable filterable :allow-create="initial.template" default-first-option placeholder="全部分论坛">
                <el-option v-for="forum in forums" :key="forum" :value="forum" />
              </el-select>
            </el-form-item>
          </div>
          <div class="gs-row" v-if="!initial.template">
            <el-select v-model="ownerUserId" filterable clearable placeholder="全部群主">
              <el-option v-for="[id,label] in owners" :key="id" :value="id" :label="label" />
            </el-select>
            <span class="gs-hint">匹配 <b>{{ matched.length }}</b> 个可通知群，同一群只通知一次。</span>
          </div>
        </div>
        <el-form-item label="通知正文" required>
          <el-input ref="textInput" v-model="form.text" type="textarea" :rows="5" placeholder="输入正文，点击下方变量插入每位嘉宾的专属信息" />
        </el-form-item>
        <div class="gs-row">
          <span class="gs-hint">插入变量</span>
          <el-button v-for="field in variables" :key="field" size="small" plain @click="insert(field)">{{ field }}</el-button>
        </div>
        <p class="gs-hint" v-if="hasSpeech">分享信息来自本人唯一一条已发布的演讲日程，请先在嘉宾会务中核对。</p>
        <div class="editor-grid">
          <el-form-item label="链接标题（选填）"><el-input v-model="form.linkTitle" placeholder="如 · 查看会场地图" /></el-form-item>
          <el-form-item label="链接地址（选填）"><el-input v-model="form.linkUrl" placeholder="https://" /></el-form-item>
        </div>
        <div class="gs-row">
          <el-switch v-model="form.requireReceipt" active-text="需要嘉宾回执" />
          <span class="gs-hint">请在正文中引导嘉宾到「我的会务安排」回复。</span>
        </div>
        <el-alert v-if="!initial.template && form.requireReceipt && blocked.length" type="warning" :closable="false"
          :title="blocked.length + ' 个群尚无可回执的报名人，包括「' + blocked[0].name + '」。请核对本人微信绑定，或关闭回执。'" />
      </el-form>
    </template>
    <template v-else>
      <h3>{{ form.name }}</h3>
      <div class="range">
        <b>{{ preview.targets.length }} 个专属群</b> · {{ preview.ownerCount }} 位群主 · {{ preview.batchCount }} 个企微任务 · {{ form.requireReceipt ? '需要回执' : '无需回执' }}
        <div class="gs-hint">群主和展开后的正文相同才会合并。提交后仍需群主在企微确认，发送受企业群发额度限制。</div>
      </div>
      <p v-if="form.linkUrl" class="gs-hint">附带链接　{{ form.linkTitle }} · {{ form.linkUrl }}</p>
      <el-table :data="preview.targets" max-height="330">
        <AdminTableIndex />
        <el-table-column label="服务群 / 群主" min-width="180">
          <template #default="{ row }">{{ row.groupName }}<div class="gs-hint">{{ owners.get(row.ownerUserId) || row.ownerUserId }}</div></template>
        </el-table-column>
        <el-table-column prop="guestName" label="嘉宾" width="105" />
        <el-table-column label="实际正文" min-width="290"><template #default="{ row }"><div class="gs-msg">{{ row.text }}</div></template></el-table-column>
      </el-table>
      <div class="gs-row choice">
        <el-radio-group v-model="mode" :disabled="pending">
          <el-radio-button value="DRAFT">仅存草稿</el-radio-button>
          <el-radio-button v-if="canSend" value="NOW">现在提交企微</el-radio-button>
          <el-radio-button v-if="canSend" value="SCHEDULED">定时提交企微</el-radio-button>
        </el-radio-group>
        <el-date-picker v-if="mode==='SCHEDULED'" type="datetime" v-model="scheduledAt" placeholder="本机时间" :disabled="pending" />
      </div>
      <div v-if="mode==='SCHEDULED'" class="gs-hint">按本机时区选择时间，届时系统创建企微任务。实际发送时间取决于群主确认。</div>
    </template>
    <template #footer>
      <div class="gs-footer">
        <el-button :disabled="pending" @click="preview ? preview = undefined : emit('close')">{{ preview ? '返回修改' : '取消' }}</el-button>
        <el-button v-if="!preview" :type="initial.template ? 'primary' : 'default'" :loading="pending" @click="saveTemplate">
          {{ initial.template ? '保存模板' : '另存为模板' }}
        </el-button>
        <el-button v-if="!initial.template && !preview" type="primary" :loading="pending" :disabled="!matched.length || (form.requireReceipt && !!blocked.length)" @click="review">预览 {{ matched.length }} 群</el-button>
        <el-button v-if="preview" type="primary" :loading="pending" @click="submit">{{ mode === 'DRAFT' ? '保存草稿' : mode === 'NOW' ? '确认提交企微' : '确认定时计划' }}</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import AdminTableIndex from "../../components/AdminTableIndex.vue";
import { computed, nextTick, reactive, ref } from "vue";
import { ElMessage, ElMessageBox, type InputInstance } from "element-plus";
import { useAdminSession } from "../../stores/admin-session";
import { localTime, post, useAction, type Attendee, type Content, type Preview, type ServiceGroup, type Workspace } from "./model";

const props = defineProps<{
  initial: { template: boolean; id?: string; content?: Content; groupIds?: string[] };
  roles: string[];
  conferenceId: string;
  groups: ServiceGroup[];
  attendees: Attendee[];
  templates: Workspace["templates"];
}>();
const emit = defineEmits<{ close: []; saved: [destination: string]; refresh: [] }>();
const { pending, run, canSend } = useAction();
const { hasPermission } = useAdminSession();
const speech = ["分享主题", "分享时间", "分享会场"];
const variables = ["会议名称", "嘉宾姓名", "负责人", "分论坛", "角色", ...(hasPermission("guest-schedule:view") ? speech : [])];
const textInput = ref<InputInstance>();
const ownerUserId = ref("");
const mode = ref<"DRAFT" | "NOW" | "SCHEDULED">("DRAFT");
const scheduledAt = ref<Date>();
const templateId = ref("");
const form = reactive<Content>(copy(props.initial.content));
const preview = ref<Preview>();
const forums = computed(() => [...new Set(props.groups.map(g => g.guestForum).filter((f): f is string => !!f))]);
const owners = computed(() => new Map(props.groups.map(g => [g.ownerUserId!, g.ownerName || g.ownerUserId!])));
const hasSpeech = computed(() => speech.some(field => form.text.includes("【" + field + "】")));
const selected = new Set(props.initial.groupIds);
const matched = computed(() => props.groups.filter(g => props.initial.groupIds ? selected.has(g.id) :
  (!ownerUserId.value || ownerUserId.value === g.ownerUserId) && (!form.forum || g.guestForum === form.forum)
  && (!form.roles.length || g.guestRoles.some(r => form.roles.includes(r)))));
const canReceive = computed(() => new Set(props.attendees.filter(a => a.canReceive).map(a => a.id)));
const blocked = computed(() => props.attendees.length ? matched.value.filter(g => !canReceive.value.has(g.guestAttendeeId || "")) : []);

function copy(value?: Content): Content {
  return {
    name: value?.name || "", text: value?.text || "", linkTitle: value?.linkTitle || "", linkUrl: value?.linkUrl || "",
    roles: props.initial.groupIds ? [] : [...(value?.roles || [])], forum: props.initial.groupIds ? "" : value?.forum || "",
    requireReceipt: !!value?.requireReceipt
  };
}
const starterTemplates = [
  {name:"专属群欢迎",roles:[],text:"您好，欢迎参加【会议名称】！这是您的专属服务群。报到、交通或会务安排有任何问题，都可以在群里告诉我们。"},
  {name:"分享资料收集",roles:["分享嘉宾"],text:"老师您好！为方便提前安排试播，请把最终版演示文稿发在本群。若有配套音视频或特殊设备需求，也请一并告知，谢谢！"},
  {name:"主理人流程核对",roles:["主理人"],text:"您好！请核对【会议名称】的开场、嘉宾衔接和提问环节。如需调整顺序或时长，请在本群告知会务组。"},
  {name:"分论坛提醒",roles:["分论坛嘉宾"],text:"您好，您参加的分论坛是【分论坛】。请提前到场，与现场工作人员核对座位和流程。如行程有变，请在本群联系我们。"},
  {name:"报到提醒",roles:["参会嘉宾"],text:"您好，欢迎参加【会议名称】！请提前打开小程序「我的参会」，核对报名信息。到场后如需协助，请在本群留言。"},
  {name:"会务安排回执",roles:[],text:"您好，请进入小程序「我的参会」，打开「我的会务安排」查看【会议名称】的通知并确认。如需我们协助，请选择「需要协助」。",requireReceipt:true}
].map((t,i)=>({requireReceipt:false,linkTitle:"",linkUrl:"",forum:"",...t,id:"starter-"+i}));
function applyTemplate(id: string) {
  Object.assign(form, copy([...props.templates, ...starterTemplates].find(t => t.id === id)));
}
async function insert(field: string) {
  const input = textInput.value?.textarea;
  if (!input) return;
  const start = input.selectionStart;
  const token = "【" + field + "】";
  form.text = form.text.slice(0, start) + token + form.text.slice(input.selectionEnd);
  await nextTick();
  input.focus();
  input.setSelectionRange(start + token.length, start + token.length);
}
function validate() {
  if (!form.name.trim() || !form.text.trim()) throw new Error("请填写名称和正文");
  if (hasSpeech.value && !hasPermission("guest-schedule:view")) throw new Error("使用分享变量需要嘉宾会务查看权限");
}
function saveTemplate() {
  run(async () => {
    validate();
    await post("/templates", { ...form, id: props.initial.id });
    ElMessage.success("已保存跨会议话术模板");
    if (props.initial.template) emit("saved", "templates");
    else emit("refresh");
  });
}
function payload() {
  return { ...form, conferenceId: props.conferenceId, ownerUserId: ownerUserId.value || undefined, groupIds: matched.value.map(g => g.id) };
}
function review() {
  run(async () => {
    validate();
    if (!matched.value.length || (props.initial.groupIds && selected.size !== matched.value.length)) throw new Error("接收群已变更，请重新选择");
    const request = payload();
    const expected = new Set(request.groupIds);
    const result = await post<Preview>("/preview", request);
    if (!result.targets.length || !result.previewKey) throw new Error("没有可提交的接收群，请重新预览");
    if (result.targets.length !== expected.size || result.targets.some(target => !expected.delete(target.groupId))) {
      throw new Error("实际接收群与选择不一致，请刷新后再预览");
    }
    preview.value = result;
    mode.value = "DRAFT";
  });
}
function submit() {
  run(async () => {
    const snapshot = preview.value;
    if (!snapshot?.previewKey) return;
    const key = snapshot.previewKey;
    const date = mode.value === "SCHEDULED" ? scheduledAt.value : undefined;
    if (mode.value === "SCHEDULED" && (!date || date.getTime() <= Date.now())) throw new Error("请选择未来的提交时间");
    if (mode.value !== "DRAFT") {
      const time = date ? "于 " + localTime(date.toISOString()) : "现在";
      await ElMessageBox.confirm(time + "为 " + snapshot.targets.length + " 个群创建企微任务，仍需各群主在企微确认发送。", "确认「" + form.name + "」", { confirmButtonText: "确认提交", cancelButtonText: "继续核对", type: "warning" });
    }
    try {
      const response = await post<{ result?: { status: string; message: string; created: boolean } }>("/tasks", {
        ...payload(), groupIds: snapshot.targets.map(target => target.groupId), mode: mode.value, scheduledAt: date?.toISOString(), previewKey: key
      });
      if (mode.value === "NOW") {
        if (response.result?.created && response.result.status === "WAITING_CONFIRM") ElMessage.success(response.result.message);
        else if (response.result && !response.result.created) ElMessage.error(response.result.message || "企微任务未创建，请查看计划详情");
        else ElMessage.warning(response.result?.message || "请在计划详情中核对企微处理结果，暂勿重复提交");
      } else ElMessage.success(mode.value === "DRAFT" ? "已保存草稿" : "已保存定时计划");
    } catch (error) {
      preview.value = undefined;
      emit("refresh");
      throw new Error((error instanceof Error ? error.message : "提交异常") + "。请先核对通知计划，避免重复提交。");
    }

    emit("saved", "tasks");
  });
}
</script>

<style scoped>
.editor-grid { display:grid; grid-template-columns:1fr 1fr; gap:0 18px; }
.range { padding:12px 16px; margin-bottom:14px; background:var(--admin-color-primary-soft); border-radius:6px; line-height:1.8; }
.choice { margin-top:18px; }
h3 { margin:0 0 10px; }
@media (max-width:620px) { .editor-grid { grid-template-columns:1fr; } }
</style>
