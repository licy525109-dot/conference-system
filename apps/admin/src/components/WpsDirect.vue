<template>
  <div class="wps-direct">
    <template v-if="!key || code">
      <button type="button" class="primary" :disabled="!online || creating" @click="open">
        {{ code ? "查看配对码" : "连接 WPS" }}
      </button>
      <small v-if="notice && !dialogOpen" role="status">{{ notice }}</small>
    </template>
    <template v-else-if="!dialogOpen">
      <span class="signal" :class="{ live: running }" role="status" :title="status">{{ status }}</span>
      <button v-if="running" type="button" @click="pause('已暂停')">暂停同步</button>
      <button v-else-if="target.ppt" class="primary" type="button" :disabled="!canStart" @click="start">
        {{ action }}
      </button>
      <button type="button" @click="disconnect">断开</button>
    </template>

    <dialog ref="dialog" aria-labelledby="wps-title" @close="dialogOpen = false">
      <header>
        <h2 id="wps-title">连接 WPS</h2>
        <button type="button" class="close" aria-label="关闭 WPS 窗口" @click="dialog?.close()">×</button>
      </header>
      <p v-if="creating" role="status">正在获取配对码…</p>
      <template v-else-if="code">
        <p>在播放电脑上完成以下两步，只需配对一次。</p>
        <ol>
          <li>首次使用，请打开<a href="/wps-live/setup.html" target="_blank" rel="noopener noreferrer">安装说明</a>，
            选择 Windows 或 Mac，按提示安装「观潮会集」加载项并重新打开 WPS 演示。</li>
          <li>在 WPS 演示中打开「观潮会集」→「连接看板」，粘贴下方配对码。</li>
        </ol>
        <div class="code-box">
          <input ref="codeInput" readonly spellcheck="false" aria-label="一次性配对码" :value="code" @click="codeInput?.select()" />
          <button type="button" class="primary" @click="copy">复制配对码</button>
        </div>
        <p class="hint" role="status">{{ copyHint || '一次性配对码' }} · {{ remaining }} 秒后过期</p>
        <p v-if="notice" class="warn" role="status">{{ notice }}</p>
        <p v-if="!target.ppt">本环节不使用 PPT，可以先配对，换到演讲环节再开启同步。</p>
      </template>
      <template v-else-if="key">
        <p class="paired" role="status">{{ status }}</p>
        <p v-if="target.ppt">将同步到<strong>「{{ target.title }}」</strong>{{ target.speaker ? ' · ' + target.speaker : '' }}</p>
        <p v-else>当前环节不使用 PPT。可关闭此窗口，切到演讲环节后再开启同步。</p>
        <p>开启同步前可在 WPS 试翻页，只有本机能看到预览。连接最长有效 8 小时。手动报页或更换文稿、环节会暂停同步。</p>
      </template>
      <p v-else class="warn" role="alert">{{ notice }}</p>
      <footer v-if="!creating">
        <button v-if="key" type="button" @click="disconnect">{{ code ? "取消配对" : "断开" }}</button>
        <button v-if="!key" type="button" class="primary" :disabled="!online" @click="open">重新获取配对码</button>
        <button v-else-if="!code && target.ppt" type="button" class="primary" :disabled="!canStart" @click="start">{{ action }}</button>
        <button v-else type="button" @click="dialog?.close()">{{ code ? "稍后配对" : "保留连接" }}</button>
      </footer>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import {
  BoardRequestError, closeWpsPair, createWpsPair, readWpsPair, type WpsStatus, type WpsTarget
} from "../services/live-board";

const props = defineProps<{ conferenceId: string; target: WpsTarget; online: boolean }>();
const emit = defineEmits<{ (event: "read", value: Pick<WpsStatus, "page" | "total">): void }>();
const dialog = ref<HTMLDialogElement>();
const dialogOpen = ref(false);
const codeInput = ref<HTMLInputElement>();
const key = ref("");
const code = ref("");
const copyHint = ref("");
const remaining = ref(0);
const notice = ref("");
const creating = ref(false);
const running = ref(false);
const current = shallowRef<WpsStatus>();
const paused = ref("");
const action = computed(() => paused.value ? "继续同步" : "开启同步");
const canStart = computed(() => props.online && props.target.ppt && current.value?.status === "connected");
const status = computed(() => {
  if (!props.online) return "看板离线";
  if (notice.value) return notice.value;
  const frame = current.value;
  const pages = frame?.page ? `${frame.page} / ${frame.total}` : "等待放映";
  if (!props.target.ppt) return `WPS 预览 · ${pages} · 不报页`;
  const state = running.value ? "同步中" : paused.value || "仅预览";
  return `WPS ${state} · ${pages}`;
});

let epoch = 0;
let expiresAt = 0;
let timer: number;
let reading = false;
let bound: WpsStatus | undefined;

function pause(reason: string) {
  if (!running.value) return;
  running.value = false;
  paused.value = reason;
  bound = undefined;
}

defineExpose({ pause, isRunning: () => running.value });
watch(() => props.online, online => {
  if (!online) pause("看板曾离线");
}, { flush: "sync" });
// Page and total are deliberately excluded. Reporting a page echoes the new numbers back to us.
watch(() => {
  const t = props.target;
  return JSON.stringify([t.sid, t.itemId, t.ppt, t.speaker, t.title, t.basePages]);
}, () => pause("环节已变更"), { flush: "sync" });

function clearPair() {
  ++epoch;
  key.value = code.value = copyHint.value = paused.value = notice.value = "";
  creating.value = running.value = reading = false;
  current.value = bound = undefined;
}

function disconnect() {
  const pair = key.value;
  clearPair();
  dialog.value?.close();
  if (pair) void closeWpsPair(props.conferenceId, pair).catch(() => {});
}

async function open() {
  if (!dialog.value?.open) dialog.value?.showModal();
  dialogOpen.value = true;
  if (key.value || creating.value || !props.online) return;
  clearPair();
  const run = epoch;
  const id = props.conferenceId;
  creating.value = true;
  try {
    const result = await createWpsPair(id);
    if (run !== epoch) {
      void closeWpsPair(id, result.key).catch(() => {});
      return;
    }
    key.value = result.key;
    code.value = result.code;
    remaining.value = result.expiresIn;
    expiresAt = Date.now() + result.expiresIn * 1000;
    void poll();
  } catch {
    if (run === epoch) notice.value = "获取配对码失败，请检查网络和播放权限。";
  } finally {
    if (run === epoch) creating.value = false;
  }
}

async function copy() {
  try {
    await navigator.clipboard.writeText(code.value);
    copyHint.value = "已复制配对码";
  } catch {
    codeInput.value?.select();
    copyHint.value = "已选中，请手动复制";
  }
}

function start() {
  if (!canStart.value) return;
  // Recheck the deck on the next read before sending even the first number.
  bound = current.value?.page ? current.value : undefined;
  running.value = true;
  paused.value = "";
  dialog.value?.close();
  void poll();
}

function accept(frame: WpsStatus) {
  if (!frame.page) {
    if (bound) pause("放映已结束");
    return;
  }
  if (bound && (frame.deck !== bound.deck || frame.total !== bound.total)) {
    pause("文稿已变更");
    return;
  }
  if (bound && frame.seq < bound.seq) {
    pause("连接已重置");
    return;
  }
  bound = frame;
  if (props.target.page !== frame.page || props.target.total !== frame.total) {
    emit("read", { page: frame.page, total: frame.total });
  }
}

async function poll() {
  if (!key.value || reading) return;
  const run = epoch;
  reading = true;
  if (code.value) remaining.value = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
  try {
    const frame = await readWpsPair(props.conferenceId, key.value);
    if (run !== epoch) return;
    notice.value = "";
    if (frame.status === "waiting" && code.value) return;
    code.value = "";
    const idle = frame.page === 0 && frame.total === 0 && frame.deck === "";
    const valid = Number.isInteger(frame.page) && Number.isInteger(frame.total) &&
      frame.page > 0 && frame.page <= frame.total && frame.total <= 9999 && !!frame.deck;
    if (frame.status !== "connected" || (!idle && !valid)) {
      pause("连接曾中断");
      current.value = undefined;
      notice.value = "WPS 信号中断";
      return;
    }
    current.value = frame;
    if (running.value && canStart.value) accept(frame);
  } catch (error) {
    if (run !== epoch) return;
    if (error instanceof BoardRequestError && [401, 403, 404].includes(error.status)) {
      clearPair();
      notice.value = "配对已失效，请重新连接。";
      return;
    }
    current.value = undefined;
    pause("连接曾中断");
    notice.value = "WPS 连接中断，正在重试";
  } finally {
    if (run === epoch) reading = false;
  }
}

onMounted(() => {
  timer = window.setInterval(poll, 1000);
  window.addEventListener("pagehide", disconnect);
});
onBeforeUnmount(() => {
  window.clearInterval(timer);
  window.removeEventListener("pagehide", disconnect);
  disconnect();
});
</script>

<style scoped>
.wps-direct, .code-box, footer, header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.wps-direct { min-width: 0; font-size: 13px; color: #263a34; }
button {
  background: white;
  color: inherit;
  border: 1px solid #cdd6df;
  padding: 0 10px;
  border-radius: 6px;
  height: 34px;
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
}
button:hover { background: #eef3f8; }
button.primary { color: white; background: #14583e; border-color: #14583e; }
button.primary:hover { background: #0c402c; }
button:disabled { opacity: .55; cursor: not-allowed; }
.signal { font-weight: 600; }
.signal, .warn, small { color: #975100; }
.signal.live, .paired { color: #116848; }
dialog {
  width: min(454px, calc(100% - 24px));
  border: 0;
  border-radius: 14px;
  box-sizing: border-box;
  padding: 22px;
  color: #1b3028;
  white-space: normal;
  overflow-wrap: anywhere;
  font-size: 14px;
  max-height: 90dvh;
  box-shadow: 0 14px 50px #14263826;
}
dialog::backdrop { background: #15212e66; }
header { justify-content: space-between; }
h2 { margin: 0; font-size: 20px; }
button.close { background: none; border: 0; font-size: 24px; }
ol { padding-left: 1.4em; }
li, p { line-height: 1.65; color: #465952; margin: 8px 0; }
a { color: #14583e; font-weight: 600; margin: 0 3px; }
.code-box { margin-top: 18px; background: #edf6f2; padding: 10px 12px; border-radius: 8px; }
input {
  flex: 1 1 205px;
  min-width: 0;
  width: 100%;
  padding: 0;
  letter-spacing: .14em;
  border: 0;
  background: transparent;
  font: 700 clamp(18px, 5vw, 26px) ui-monospace, monospace;
  color: #14583e;
}
.hint { font-size: 12px; }
.paired { background: #edf6f2; font-weight: 600; padding: 12px; border-radius: 8px; }
footer { justify-content: flex-end; margin-top: 20px; }
@media (max-width: 640px) {
  .wps-direct { gap: 5px; font-size: 12px; }
  button { height: 38px; padding: 0 7px; }
  .signal { flex-basis: 100%; }
  dialog { padding: 16px; }
}
</style>
