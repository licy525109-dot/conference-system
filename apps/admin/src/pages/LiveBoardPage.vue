<template>
  <section ref="panel" class="live-board" :class="{ expanded: isFull }" aria-label="现场看板">
    <div class="board-bar">
      <select
        aria-label="选择会议"
        :value="active?.id || ''"
        :title="configSummary || active?.title"
        :disabled="!conferences.length || dirty || creating"
        @change="selectConference(($event.target as HTMLSelectElement).value)"
      >
        <option value="" disabled>选择会议</option>
        <optgroup v-if="external.length" label="外部会议">
          <option v-for="item in external" :key="item.id" :value="item.id">{{ item.title }}</option>
        </optgroup>
        <optgroup v-if="registrations.length" label="报名会议">
          <option v-for="item in registrations" :key="item.id" :value="item.id">{{ item.title }}</option>
        </optgroup>
      </select>
      <button v-if="canCreate" type="button" :disabled="loading || dirty || creating" @click="createDialog?.showModal()">新建外部会议</button>
      <button v-if="active && ready" type="button" @click="copyLink">复制链接</button>
      <WpsDirect v-if="active && pptTarget" ref="direct" :key="generation"
        :conference-id="active.id" :target="pptTarget" :online="!offline && !saveError" :saved-version="savedSlideVersion"
        @read="reportPage" @preview="onPreview" />
      <span class="board-state" role="status" :class="{ warn: offline || dirty, failed: saveError || accessLost }">
        {{ status }}
      </span>
      <button type="button" @click="toggleFull">{{ isFull ? "退出全屏" : "全屏" }}</button>
    </div>

    <div v-if="saveError" class="board-error" role="alert">
      <span>{{ saveError }} 已暂停编辑，重新载入会放弃未保存的修改。</span>
      <button v-if="retryable" type="button" @click="retrySave">重试保存</button>
      <button type="button" @click="discardAndReload">重新载入</button>
      <details v-if="pendingNotes">
        <summary>查看并复制待保存的金句</summary>
        <textarea readonly aria-label="待保存的金句" :value="pendingNotes" @focus="($event.target as HTMLTextAreaElement).select()"></textarea>
      </details>
    </div>
    <div v-else-if="offline" class="board-error" role="alert">暂时无法同步，当前画面可能已过时，正在自动重连。</div>

    <dialog v-if="canCreate" ref="createDialog" class="board-create" aria-labelledby="create-title" @cancel.prevent="closeCreate">
      <form @submit.prevent="submitCreate">
        <h2 id="create-title">新建外部会议</h2>
        <p>仅创建现场看板，不会新增报名会议。可先导入配置，或创建后再编辑议程。</p>
        <label for="board-title">外部会议名称</label>
        <input id="board-title" v-model="externalTitle" type="text" maxlength="160" required autofocus
          placeholder="输入会议名称或导入配置自动填写" :disabled="creating || reading" />
        <div class="board-import">
          <input ref="configPicker" type="file" hidden accept=".json,application/json" @change="pickConfig" />
          <button type="button" :disabled="creating || reading" @click="configPicker?.click()">导入本地配置</button>
          <button v-if="imported || fileError" type="button" :disabled="creating || reading" @click="clearImport">移除配置</button>
          <span v-else>JSON 文件，最大 8 MB</span>
        </div>
        <p v-if="reading" role="status">正在读取本地配置…</p>
        <p v-else-if="imported" class="board-preview" role="status"><strong>{{ imported.name }}</strong><br />{{ imported.counts }}</p>
        <p v-if="fileError || createError" class="create-error" role="alert">{{ fileError || createError }}</p>
        <footer>
          <button type="button" :disabled="creating" @click="closeCreate">取消</button>
          <button type="submit" class="create-submit"
            :disabled="creating || reading || dirty || !!fileError || !externalTitle.trim()">
            {{ creating ? "正在创建…" : "创建并打开" }}
          </button>
        </footer>
      </form>
    </dialog>

    <iframe
      v-if="initial"
      ref="frame"
      :key="generation"
      :inert="!!saveError"
      title="会议现场看板"
      sandbox="allow-scripts allow-downloads allow-forms"
      referrerpolicy="no-referrer"
      :srcdoc="boardDocument"
    ></iframe>
    <div v-else class="board-empty" role="status">
      <span>{{ message }}</span>
      <button v-if="accessLost" type="button" @click="refreshAccount">刷新账号权限</button>
      <button v-else-if="!loading && (active || !conferences.length)" type="button" @click="loadConferences">重新加载</button>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { ElMessage } from "element-plus";
import WpsDirect from "../components/WpsDirect.vue";
import boardDocument from "../live-board/document";
import { useAdminSession } from "../stores/admin-session";
import { getAdminToken } from "../services/api";
import {
  BoardRequestError, boardAreas, getBoardSnapshot, listBoardConferences, saveBoardArea,
  createExternalBoard, describeBoardConfig, readBoardConfig, requestHostDesk,
  viewWpsFrame, type SlideFrame, type WpsTarget, type BoardArea, type BoardConference, type BoardPermissions, type BoardSnapshot, type BoardVersions
} from "../services/live-board";

const panel = ref<HTMLElement>();
const frame = ref<HTMLIFrameElement>();
const conferences = shallowRef<BoardConference[]>([]);
const active = shallowRef<BoardConference>();
const initial = shallowRef<BoardSnapshot>();
const generation = ref(0);
const loading = ref(true);
const message = ref("正在获取会议列表…");
const ready = ref(false);
const offline = ref(false);
const accessLost = ref(false);
const saveError = ref("");
const retryable = ref(false);
const hostDirty = ref(false);
const boardDirty = ref(false);
const dirty = computed(() => boardDirty.value || hostDirty.value);
const isFull = ref(false);
const status = computed(() => {
  if (accessLost.value) return "访问已停止";
  if (saveError.value) return "保存异常";
  if (hostDirty.value) return "主持稿待保存";
  if (dirty.value) return "待保存";
  if (offline.value) return "同步中断";
  if (ready.value) return "已同步";
  return loading.value || initial.value ? "正在连接" : "未连接";
});

const { admin, hasPermission } = useAdminSession();
const canCreate = computed(() => !accessLost.value && admin.value?.conferenceScopeMode === "ALL" && hasPermission("live-board:direct"));
const external = computed(() => conferences.value.filter(item => item.id.startsWith("external:")));
const registrations = computed(() => conferences.value.filter(item => !item.id.startsWith("external:")));
const configSummary = ref("");
const createDialog = ref<HTMLDialogElement>();
const configPicker = ref<HTMLInputElement>();
const externalTitle = ref("");
const imported = shallowRef<Awaited<ReturnType<typeof readBoardConfig>>>();
const fileError = ref("");
const createError = ref("");
const creating = ref(false);
const reading = ref(false);
let fileRevision = 0;

function clearImport() {
  fileRevision++;
  reading.value = false;
  imported.value = undefined;
  createError.value = fileError.value = "";
}

function closeCreate() {
  if (creating.value) return;
  createDialog.value?.close();
  clearImport();
  externalTitle.value = "";
}

async function pickConfig(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || creating.value) return;
  clearImport();
  const revision = fileRevision;
  reading.value = true;
  try {
    const result = await readBoardConfig(file);
    if (fileRevision !== revision) return;
    imported.value = result;
    externalTitle.value = result.name;
  } catch (error) {
    if (fileRevision !== revision) return;
    fileError.value = error instanceof SyntaxError ? "JSON 文件格式错误，请重新导出。" :
      error instanceof Error ? error.message : "未能读取会议配置。";
  } finally {
    if (fileRevision === revision) reading.value = false;
  }
}

async function submitCreate() {
  if (!canCreate.value || creating.value || reading.value || dirty.value || fileError.value) return;
  const title = externalTitle.value.trim();
  if (!title || title.length > 160) {
    createError.value = "请输入 1 至 160 字的外部会议名称。";
    return;
  }
  const run = generation.value;
  creating.value = true;
  createError.value = "";
  try {
    const meeting = await createExternalBoard(title, imported.value?.config);
    if (run !== generation.value) return;
    conferences.value = [meeting, ...conferences.value];
    creating.value = false;
    closeCreate();
    void selectConference(meeting.id);
  } catch (error) {
    if (run !== generation.value || isDenied(error)) return;
    createError.value = error instanceof BoardRequestError && error.status < 500
      ? error.message : "未能确认创建结果，请先刷新会议列表，核对是否已创建。";
  } finally {
    creating.value = false;
  }
}

function showSummary(config: unknown) {
  configSummary.value = config ? describeBoardConfig(config).summary : "";
}

function boardHash(id: string) {
  return "#/live-board?" + new URLSearchParams({ conferenceId: id });
}

async function copyLink() {
  if (!active.value) return;
  const versionTag = new URLSearchParams(location.search).get("v");
  const versionQuery = versionTag && /^[a-zA-Z0-9_.-]{1,64}$/.test(versionTag) ? "?v=" + versionTag : "";
  const link = location.origin + location.pathname + versionQuery + boardHash(active.value.id);
  try {
    await navigator.clipboard.writeText(link);
    ElMessage.success("会议链接已复制，仅授权账号可打开");
  } catch {
    window.prompt("复制本场看板链接，仅授权账号可打开", link);
  }
}

const permissionFor = { config: "direct", timing: "time", notes: "notes", slides: "ppt" } as const;
const versions: BoardVersions = { configVersion: 0, timingVersion: 0, slidesVersion: 0, notesVersion: 0 };
const savedSlideVersion = ref(-1);
const pptTarget = shallowRef<WpsTarget>();
const direct = ref<InstanceType<typeof WpsDirect>>();
function reportPage(value: Pick<WpsTarget, "page" | "total">) {
  const target = pptTarget.value;
  if (!target?.ppt || !initial.value?.permissions.ppt || offline.value || saveError.value) return;
  frame.value?.contentWindow?.postMessage({
    type: "ppt-auto", sid: target.sid, itemId: target.itemId, revision: target.revision,
    page: value.page, total: value.total
  }, "*");
}

const accountToken = getAdminToken();
const queued = new Map<BoardArea, { data: object; due: number; first: number }>();
let sending: BoardArea | undefined;
let polling = false;
let pollTimer: number;
let saveTimer: number;
let readyTimer: number;
let receivedAt = 0;

const pendingNotes = computed(() => {
  if (!saveError.value) return "";
  return Object.values(queued.get("notes")?.data ?? {})
    .map(note => [note?.original, note?.draft].filter(Boolean).join("\n"))
    .filter(Boolean).join("\n\n");
});

// Keep images out of the agenda, offline exports, and the general snapshot poll.
let watching: WpsTarget | undefined;
let preview: SlideFrame | undefined;
let publicFrame: SlideFrame | undefined;
let frameQuery = 0, frameTimer: number;
let readingFrame = false;

function displayFrame(value?: SlideFrame, privateOnly = false, pending = false) {
  const target = watching;
  const valid = !offline.value && !saveError.value && target?.frameAllowed && value &&
    value.sid === target.sid && value.itemId === target.itemId && (privateOnly
      ? target.role === 4
      : value.page === target.page && value.total === target.total && target.ppt);
  frame.value?.contentWindow?.postMessage(valid
    ? { type: "ppt-frame", ...value, role: target.role, private: privateOnly }
    : { type: "ppt-frame", frameId: "", pending }, "*");
}

function onPreview(value: SlideFrame | undefined, published: boolean, pending: boolean) {
  if (watching?.role !== 4) return;
  preview = value;
  publicFrame = undefined;
  ++frameQuery;
  readingFrame = false;
  displayFrame(value, !published, pending);
}

function clearFrames() {
  ++frameQuery;
  preview = publicFrame = undefined;
  readingFrame = false;
  displayFrame();
}

function setWatchTarget(info?: WpsTarget) {
  const previous = watching;
  watching = info;
  if (!info || !previous || previous.sid !== info.sid || previous.itemId !== info.itemId ||
      previous.role !== info.role || previous.speaker !== info.speaker || previous.title !== info.title ||
      previous.basePages !== info.basePages || !info.frameAllowed || previous.ppt !== info.ppt) {
    clearFrames();
  } else if (info.page !== previous.page || info.total !== previous.total) {
    ++frameQuery;
    readingFrame = false;
    if (publicFrame) displayFrame(undefined, false, true);
    publicFrame = undefined;
  }
  void readPublished();
}

async function readPublished() {
  const target = watching, id = active.value?.id;
  if (preview || !target?.frameAllowed || !target.ppt || !id || readingFrame ||
      offline.value || saveError.value || document.hidden) return;
  const query = frameQuery;
  readingFrame = true;
  try {
    const result = await viewWpsFrame(id, target.role, publicFrame?.frameId || "");
    if (query !== frameQuery) return;
    const { frameId, sid, itemId, page, total, image } = result;
    if (frameId && publicFrame?.frameId === frameId) return;
    if (frameId && sid === target.sid && itemId === target.itemId && page === target.page
        && total === target.total && image?.startsWith("data:image/jpeg;base64,")) {
      publicFrame = { frameId, sid, itemId, page, total, image };
      displayFrame(publicFrame);
    } else if (publicFrame) {
      publicFrame = undefined;
      displayFrame(undefined, false, true);
    }
  } catch {
    if (query === frameQuery) {
      publicFrame = undefined;
      displayFrame();
    }
  } finally {
    if (query === frameQuery) readingFrame = false;
  }
}

watch([offline, saveError], () => {
  if (offline.value || saveError.value) clearFrames();
}, { flush: "sync" });

function resetBoard() {
  generation.value++;
  setWatchTarget();
  savedSlideVersion.value = -1;
  pptTarget.value = undefined;
  window.clearTimeout(saveTimer);
  window.clearTimeout(readyTimer);
  initial.value = undefined;
  configSummary.value = "";
  active.value = undefined;
  ready.value = offline.value = boardDirty.value = hostDirty.value = polling = false;
  sending = undefined;
  queued.clear();
  saveError.value = "";
}

function stopAccess() {
  creating.value = false;
  closeCreate();
  resetBoard();
  conferences.value = [];
  accessLost.value = true;
  loading.value = false;
  message.value = "账号或会议权限已变更，请刷新后重新进入。";
}

function isDenied(error: unknown) {
  if (error instanceof BoardRequestError && [401, 403, 404].includes(error.status)) {
    stopAccess();
    return true;
  }
  return false;
}

function refreshAccount() {
  window.location.reload();
}

async function loadConferences() {
  const preferred = new URLSearchParams(location.hash.split("?")[1]).get("conferenceId");
  resetBoard();
  const run = generation.value;
  conferences.value = [];
  loading.value = true;
  message.value = "正在获取会议列表…";
  try {
    const options = await listBoardConferences();
    if (run !== generation.value) return;
    conferences.value = options;
    const target = preferred !== null ? options.find(c => c.id === preferred)
      : options.length === 1 ? options[0] : undefined;
    if (target) return selectConference(target.id);
    loading.value = false;
    message.value = preferred !== null ? "链接中的会议不存在或当前账号未获授权。"
      : options.length ? "请在上方选择本次会议"
      : canCreate.value ? "还没有会议，可在上方新建外部会议。" : "尚未分配可查看的会议，请联系管理员。";
  } catch (error) {
    if (run !== generation.value || isDenied(error)) return;
    loading.value = false;
    message.value = "会议列表加载失败，请检查网络连接。";
  }
}

async function selectConference(id: string) {
  const conference = conferences.value.find(item => item.id === id);
  if (!conference || dirty.value || creating.value) return;
  history.replaceState(history.state, "", boardHash(id));
  resetBoard();
  const run = generation.value;
  active.value = conference;
  loading.value = true;
  message.value = "正在读取现场进度…";
  try {
    const snapshot = await getBoardSnapshot(id);
    if (run !== generation.value) return;
    if (!validPermissions(snapshot.permissions)) return stopAccess();
    for (const area of boardAreas) versions[`${area}Version`] = snapshot[`${area}Version`];
    savedSlideVersion.value = versions.slidesVersion;
    receivedAt = performance.now();
    showSummary(snapshot.config);
    initial.value = snapshot;
    if (!snapshot.permissions.direct && snapshot.permissions.host === undefined) {
      void requestHostDesk(id, "access", {}).then(result => {
        if (run !== generation.value || initial.value !== snapshot || result.allowed !== true) return;
        snapshot.permissions.host = true;
        if (ready.value) frame.value?.contentWindow?.postMessage({ type: "host-access" }, "*");
      }).catch(() => { /* The live board remains available if the separate workspace is unavailable. */ });
    }
    readyTimer = window.setTimeout(() => {
      if (run !== generation.value || ready.value) return;
      initial.value = undefined;
      message.value = "看板未能启动，请重新加载。";
    }, 15000);
  } catch (error) {
    if (run !== generation.value || isDenied(error)) return;
    message.value = "现场进度加载失败，请检查网络连接。";
  } finally {
    if (run === generation.value) loading.value = false;
  }
}

function validPermissions(p: BoardPermissions | undefined) {
  return boardAreas.every(area => typeof p?.[permissionFor[area]] === "boolean");
}

// The sandboxed document has an opaque origin. Only the current frame can initiate a write.
function onMessage(event: MessageEvent) {
  const child = frame.value?.contentWindow;
  const snapshot = initial.value;
  if (!child || event.source !== child || event.origin !== "null" || !snapshot || !active.value) return;
  if (event.data?.type === "ready" && !ready.value) {
    window.clearTimeout(readyTimer);
    ready.value = true;
    snapshot.serverTime += Math.round(performance.now() - receivedAt);
    child.postMessage({ type: "init", snapshot, conference: active.value }, "*");
    return;
  }
  if (!ready.value || saveError.value) return;
  if (event.data?.type === "host-dirty") {
    hostDirty.value = event.data.value === true;
    return;
  }
  if (event.data?.type === "host-request") {
    const { seq, action, body } = event.data;
    if (!Number.isSafeInteger(seq) || !body || typeof body !== "object" || Array.isArray(body) ||
        !["read", "save", "deck", "page", "ai"].includes(action) ||
        !(snapshot.permissions.direct || snapshot.permissions.host) || accountToken !== getAdminToken()) return;
    const run = generation.value;
    const reply = (result: object) => {
      if (run === generation.value && accountToken === getAdminToken() && frame.value?.contentWindow === child) {
        child.postMessage({ type: "host-response", seq, ...result }, "*");
      }
    };
    void requestHostDesk(active.value.id, action, body).then(data => reply({ data })).catch(error => {
      if (run !== generation.value) return;
      if (error instanceof BoardRequestError && error.status === 401) return stopAccess();
      reply(error instanceof BoardRequestError
        ? { error: error.message, status: error.status }
        : { error: "网络异常，请检查连接后重试", status: 0 });
    });
    return;
  }
  if (event.data?.type === "ppt-context") {
    const info = event.data;
    const valid = info.demo === false && Number.isInteger(info.role) && info.role >= 0 && info.role <= 4 &&
      typeof info.ppt === "boolean" && Number.isInteger(info.revision) && typeof info.sid === "string" && typeof info.itemId === "string";
    setWatchTarget(valid && info.frameAllowed === true ? info : undefined);
    pptTarget.value = valid && snapshot.permissions.ppt && info.role === 4 ? info : undefined;
    return;
  }
  if (event.data?.type === "ppt-manual") {
    direct.value?.pause("已手动报页");
    return;
  }
  if (event.data?.type !== "save") return;
  const { area, data }: { area: BoardArea; data: unknown } = event.data;
  if (!boardAreas.includes(area)) return;
  // A peer's update or a manual action can arrive between ppt-auto and the frame's reply.
  if (area === "slides" && event.data.autoRevision !== undefined &&
    (event.data.autoRevision !== pptTarget.value?.revision || !direct.value?.isRunning() || offline.value)) return;
  if (!snapshot.permissions[permissionFor[area]] && !(area === "slides" && snapshot.permissions.time)) return;
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  const now = Date.now();
  const first = queued.get(area)?.first ?? now;
  // Keep only the latest full value per area. Sustained typing still flushes every 1.5s.
  const due = area === "notes" ? Math.min(now + 350, first + 1500) : now;
  if (area === "slides") savedSlideVersion.value = -1;
  queued.set(area, { data, due, first });
  boardDirty.value = true;
  scheduleWrite();
}

function scheduleWrite() {
  window.clearTimeout(saveTimer);
  if (sending || saveError.value || !queued.size) return;
  const due = Math.min(...Array.from(queued.values(), item => item.due));
  saveTimer = window.setTimeout(writeNext, Math.max(0, due - Date.now()));
}

async function writeNext() {
  const id = active.value?.id;
  if (sending || !id || saveError.value || !queued.size) return;
  const run = generation.value;
  const [area, item] = [...queued].sort((a, b) => a[1].due - b[1].due)[0];
  queued.delete(area);
  sending = area;
  const key = `${area}Version` as const;
  try {
    const result = await saveBoardArea(id, area, versions[key], item.data);
    if (run !== generation.value) return;
    if (!Number.isInteger(result.version) || result.version <= versions[key]) throw new Error();
    versions[key] = result.version;
    if (area === "config") showSummary(item.data);
    if (area === "slides" && !queued.has("slides")) savedSlideVersion.value = result.version;
  } catch (error) {
    if (run !== generation.value) return;
    const status = error instanceof BoardRequestError ? error.status : 0;
    if (area === "slides" && status !== 401 && status !== 404) {
      // Never suspend the clock or discard another role's queued changes on a page conflict.
      direct.value?.pause("页码保存失败");
      queued.delete("slides");
      versions.slidesVersion = -1;
      ElMessage.warning("页码未能同步，已暂停自动同步。请核对当前环节与最新页码。");
      return;
    }
    if (isDenied(error)) return;
    if (!queued.has(area)) queued.set(area, item);
    retryable.value = !status || status >= 500;
    saveError.value = status === 409
      ? "其他人已修改同一部分，本次修改未覆盖对方的数据。"
      : status === 413 ? "提交内容过大，未能保存。" : "未能确认保存结果。";
  } finally {
    if (run === generation.value) {
      sending = undefined;
      boardDirty.value = queued.size > 0;
      scheduleWrite();
      if (versions.slidesVersion === -1) void poll();
    }
  }
}

function retrySave() {
  saveError.value = "";
  scheduleWrite();
}

function discardAndReload() {
  if (!window.confirm("放弃本机未保存的修改，载入最新现场进度？")) return;
  boardDirty.value = hostDirty.value = false;
  void loadConferences();
}

async function poll() {
  const permissions = initial.value?.permissions;
  if (!ready.value || polling || !active.value || !permissions) return;
  const run = generation.value;
  const requested = { ...versions };
  polling = true;
  try {
    const result = await getBoardSnapshot(active.value.id, requested);
    if (run !== generation.value) return;
    if (!validPermissions(result.permissions)) return stopAccess();
    const rights = boardAreas.map(area => permissionFor[area]);
    if (rights.some(key => permissions[key] && !result.permissions[key])) return stopAccess();
    // Enabling a board can grant a waiting operator access. Reload every area before showing it.
    if (rights.some(key => !permissions[key] && result.permissions[key])) {
      if (!dirty.value && !creating.value) void selectConference(active.value.id);
      return;
    }
    offline.value = false;
    if (saveError.value) return;
    // A poll may finish after a local PATCH. Never advance a dirty area's version from a read.
    for (const area of boardAreas) {
      const key = `${area}Version` as const;
      if (sending === area || queued.has(area) || requested[key] !== versions[key] || result[key] <= versions[key]) {
        delete result[area];
        result[key] = versions[key];
      } else if (area in result) {
        versions[key] = result[key];
      }
    }
    if ("config" in result) showSummary(result.config);
    if ("slides" in result) {
      direct.value?.pause("其他设备已报页");
      savedSlideVersion.value = versions.slidesVersion;
    }
    result.permissions.host = permissions.host;
    frame.value?.contentWindow?.postMessage({ type: "update", snapshot: result }, "*");
  } catch (error) {
    if (run === generation.value && !isDenied(error)) offline.value = true;
  } finally {
    if (run === generation.value) polling = false;
  }
}

function onStorage() {
  if (getAdminToken() !== accountToken) stopAccess();
}

function onVisibilityChange() {
  if (document.hidden && dirty.value) void writeNext();
  else if (!document.hidden) { void poll(); void readPublished(); }
}

// Logout clears the token before the app's hash changes. Keep pending edits in this tab.
function beforeLogout(event: MouseEvent) {
  if (!dirty.value || !(event.target instanceof Element) || panel.value?.contains(event.target)) return;
  const control = event.target.closest("button, [role=menuitem]");
  if (!/^退出(登录)?$/.test(control?.textContent?.trim() || "")) return;
  if (saveError.value && window.confirm("放弃未保存的修改并退出登录？")) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  void writeNext();
  ElMessage.warning(hostDirty.value ? "请先保存或放弃主持稿修改。" : "请等待现场看板保存完成后再退出。");
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (!dirty.value && !creating.value) return;
  void writeNext();
  event.preventDefault();
  event.returnValue = true;
}

// The admin app uses a hash router, so a menu change does not fire beforeunload.
function beforeRouteChange(event: HashChangeEvent) {
  if ((!dirty.value && !creating.value) || (saveError.value && window.confirm("放弃未保存的修改并离开现场看板？"))) {
    if (location.hash.split("?")[0] === "#/live-board") {
      closeCreate();
      void loadConferences();
    }
    return;
  }
  event.stopImmediatePropagation();
  history.replaceState(history.state, "", event.oldURL);
  void writeNext();
  if (!saveError.value) ElMessage.warning(hostDirty.value ? "请先保存或放弃主持稿修改。" : "请等待现场看板保存完成后再离开。");
}

async function toggleFull() {
  if (document.fullscreenElement) return document.exitFullscreen();
  if (isFull.value) {
    isFull.value = false;
  } else if (panel.value?.requestFullscreen) {
    try { await panel.value.requestFullscreen(); }
    catch { isFull.value = true; }
  } else {
    isFull.value = true;
  }
}

function onFullChange() {
  isFull.value = document.fullscreenElement === panel.value;
}

onMounted(() => {
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("click", beforeLogout, true);
  window.addEventListener("message", onMessage);
  window.addEventListener("storage", onStorage);
  window.addEventListener("beforeunload", beforeUnload);
  window.addEventListener("hashchange", beforeRouteChange, true);
  document.addEventListener("fullscreenchange", onFullChange);
  pollTimer = window.setInterval(poll, 1500);
  frameTimer = window.setInterval(readPublished, 1500);
  void loadConferences();
});

onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", onVisibilityChange);
  window.removeEventListener("click", beforeLogout, true);
  window.removeEventListener("message", onMessage);
  window.removeEventListener("storage", onStorage);
  window.removeEventListener("beforeunload", beforeUnload);
  window.removeEventListener("hashchange", beforeRouteChange, true);
  document.removeEventListener("fullscreenchange", onFullChange);
  window.clearInterval(pollTimer);
  window.clearInterval(frameTimer);
  resetBoard();
  clearImport();
});
</script>

<style scoped>
.live-board {
  display: flex;
  flex: 1;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: #fff;
  color: #203040;
}
.live-board.expanded {
  position: fixed;
  inset: 0;
  z-index: 3000;
  height: 100vh;
  height: 100dvh;
}
.board-bar, .board-error {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 10px;
  border-bottom: 1px solid #e1e6ec;
}
.board-bar { flex-wrap: wrap; }
.board-bar select, .live-board button {
  font: inherit;
  font-size: 14px;
  height: 34px;
  border: 1px solid #cdd6df;
  border-radius: 6px;
  background: #fff;
  color: #203040;
  padding: 0 10px;
}
.board-bar select {
  flex: 1 1 185px;
  min-width: min(160px, 100%);
  max-width: 540px;
  text-overflow: ellipsis;
}
.live-board button { cursor: pointer; white-space: nowrap; }
.live-board button:hover { background: #eef3f8; }
.board-state {
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
  gap: 6px;
  margin-left: auto;
  font-size: 13px;
  color: #157455;
}
.board-state::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.board-state.warn { color: #955500; }
.board-state.failed { color: #ac2937; }
.board-error { flex-wrap: wrap; background: #fff3df; color: #803e04; font-size: 14px; }
.board-error span { flex: 1 1 260px; }
.board-error details { width: 100%; }
.board-error summary { cursor: pointer; }
.board-error textarea { margin-top: 6px; width: 100%; height: 96px; }
.board-empty { flex: 1; display: grid; place-content: center; justify-items: center; gap: 16px; padding: 24px; }
.live-board iframe { display: block; width: 100%; min-height: 0; flex: 1; border: 0; }
.live-board iframe[inert] { pointer-events: none; opacity: .74; }
.live-board button:disabled { opacity: .55; cursor: not-allowed; }
.board-create {
  width: min(460px, calc(100% - 24px));
  max-height: 90dvh;
  padding: 24px;
  color: inherit;
  border: 0;
  border-radius: 12px;
  box-shadow: 0 14px 50px #14263826;
}
.board-create::backdrop { background: #15212e66; }
.board-create h2 { font-size: 20px; margin: 0; }
.board-create p, .board-import span { color: #526071; font-size: 14px; line-height: 1.6; }
.board-create label { display: block; margin: 18px 0 6px; font-size: 14px; font-weight: 600; }
.board-create input[type="text"] {
  width: 100%;
  padding: 9px;
  border: 1px solid #bac6d2;
  border-radius: 6px;
  font: inherit;
}
.board-create footer, .board-import { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
.board-create footer { justify-content: flex-end; margin-top: 24px; }
.board-create .create-submit { color: white; background: #14583e; border-color: #14583e; }
.board-create .create-submit:hover { background: #104331; }
.board-create .board-preview { background: #ecf7f1; color: #14583e; padding: 12px; border-radius: 6px; overflow-wrap: anywhere; }
.board-create .create-error { color: #ac2937; }
@media (max-width: 640px) {
  .board-bar { flex-wrap: wrap; }
  .board-bar select { min-width: 100px; flex: 1 1 100px; }
  .board-bar .wps-direct { order: 1; flex: 1 0 100%; }
  .board-bar, .board-error { padding: 5px; gap: 6px; }
  .board-bar select, .live-board button { height: 38px; padding: 0 6px; font-size: 13px; }
  .board-state { font-size: 12px; gap: 4px; }
}
</style>
