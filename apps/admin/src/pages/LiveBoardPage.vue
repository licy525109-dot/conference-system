<template>
  <section ref="panel" class="live-board" :class="{ expanded: isFull }" aria-label="现场看板">
    <div class="board-bar">
      <select
        aria-label="选择会议"
        :value="active?.id || ''"
        :disabled="!conferences.length || dirty"
        @change="selectConference(($event.target as HTMLSelectElement).value)"
      >
        <option value="" disabled>选择会议</option>
        <option v-for="item in conferences" :key="item.id" :value="item.id">{{ item.title }}</option>
      </select>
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
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { ElMessage } from "element-plus";
import boardDocument from "../live-board/document";
import { routeQuery } from "../router";
import { getAdminToken } from "../services/api";
import {
  BoardRequestError, boardAreas, getBoardSnapshot, listBoardConferences, saveBoardArea,
  type BoardArea, type BoardConference, type BoardPermissions, type BoardSnapshot, type BoardVersions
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
const dirty = ref(false);
const isFull = ref(false);
const status = computed(() => {
  if (accessLost.value) return "访问已停止";
  if (saveError.value) return "保存异常";
  if (dirty.value) return "待保存";
  if (offline.value) return "同步中断";
  if (ready.value) return "已同步";
  return loading.value || initial.value ? "正在连接" : "未连接";
});

const permissionFor = { config: "direct", timing: "time", notes: "notes" } as const;
const versions: BoardVersions = { configVersion: 0, timingVersion: 0, notesVersion: 0 };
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

function resetBoard() {
  generation.value++;
  window.clearTimeout(saveTimer);
  window.clearTimeout(readyTimer);
  initial.value = undefined;
  active.value = undefined;
  ready.value = offline.value = dirty.value = polling = false;
  sending = undefined;
  queued.clear();
  saveError.value = "";
}

function stopAccess() {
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
  const preferred = active.value?.id || routeQuery.value.conferenceId;
  resetBoard();
  const run = generation.value;
  conferences.value = [];
  loading.value = true;
  message.value = "正在获取会议列表…";
  try {
    const options = await listBoardConferences();
    if (run !== generation.value) return;
    conferences.value = options;
    const target = options.find(c => c.id === preferred) ?? (options.length === 1 ? options[0] : undefined);
    if (target) return selectConference(target.id);
    loading.value = false;
    message.value = options.length ? "请在上方选择本次会议" : "尚未分配可查看的会议，请联系管理员。";
  } catch (error) {
    if (run !== generation.value || isDenied(error)) return;
    loading.value = false;
    message.value = "会议列表加载失败，请检查网络连接。";
  }
}

async function selectConference(id: string) {
  const conference = conferences.value.find(item => item.id === id);
  if (!conference || dirty.value) return;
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
    receivedAt = performance.now();
    initial.value = snapshot;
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
  if (event.data?.type !== "save" || !ready.value || saveError.value) return;
  const { area, data }: { area: BoardArea; data: unknown } = event.data;
  if (!boardAreas.includes(area) || !snapshot.permissions[permissionFor[area]]) return;
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  const now = Date.now();
  const first = queued.get(area)?.first ?? now;
  // Keep only the latest full value per area. Sustained typing still flushes every 1.5s.
  const due = area === "notes" ? Math.min(now + 350, first + 1500) : now;
  queued.set(area, { data, due, first });
  dirty.value = true;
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
  } catch (error) {
    if (run !== generation.value || isDenied(error)) return;
    if (!queued.has(area)) queued.set(area, item);
    const status = error instanceof BoardRequestError ? error.status : 0;
    retryable.value = !status || status >= 500;
    saveError.value = status === 409
      ? "其他人已修改同一部分，本次修改未覆盖对方的数据。"
      : status === 413 ? "提交内容过大，未能保存。" : "未能确认保存结果。";
  } finally {
    if (run === generation.value) {
      sending = undefined;
      dirty.value = queued.size > 0;
      scheduleWrite();
    }
  }
}

function retrySave() {
  saveError.value = "";
  scheduleWrite();
}

function discardAndReload() {
  if (!window.confirm("放弃本机未保存的修改，载入最新现场进度？")) return;
  dirty.value = false;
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
      if (!dirty.value) void selectConference(active.value.id);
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
  else if (!document.hidden) void poll();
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
  ElMessage.warning("请等待现场看板保存完成后再退出。");
}

function beforeUnload(event: BeforeUnloadEvent) {
  if (!dirty.value) return;
  void writeNext();
  event.preventDefault();
  event.returnValue = true;
}

// The admin app uses a hash router, so a menu change does not fire beforeunload.
function beforeRouteChange(event: HashChangeEvent) {
  if (!dirty.value) return;
  if (saveError.value && window.confirm("放弃未保存的修改并离开现场看板？")) return;
  event.stopImmediatePropagation();
  history.replaceState(history.state, "", event.oldURL);
  void writeNext();
  if (!saveError.value) ElMessage.warning("请等待现场看板保存完成后再离开。");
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
  resetBoard();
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
  flex: 1;
  min-width: 0;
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
@media (max-width: 640px) {
  .board-bar, .board-error { padding: 5px; gap: 6px; }
  .board-bar select, .live-board button { height: 38px; padding: 0 6px; font-size: 13px; }
  .board-state { font-size: 12px; gap: 4px; }
}
</style>
