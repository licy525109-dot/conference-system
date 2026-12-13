<template>
  <template v-if="following">
    <span class="follow-state" :class="{ uncertain: !reading }" role="status">
      {{ reading ? 'WPS 跟随中 · ' + reading.page + ' / ' + reading.total : '暂未识别 · 保留上一页' }}
    </span>
    <button type="button" class="link-button" @click="stop()">停止跟随</button>
  </template>
  <button v-else type="button" class="link-button" @click="dialog?.showModal()">跟随 WPS</button>

  <dialog ref="dialog" aria-labelledby="wps-heading" @cancel.prevent="stop()">
    <header>
      <div><h2 id="wps-heading">跟随 WPS 放映</h2>
        <p>{{ target.speaker || '当前环节' }} · {{ target.title }}</p>
      </div>
      <button type="button" aria-label="关闭" @click="stop()">×</button>
    </header>
    <section v-if="!sharing">
      <p>在播放电脑上打开此看板，支持 Windows 和 Mac 的桌面版 Chrome、Edge。请选择一种识别方式。</p>
      <div class="choices">
        <button type="button" :aria-pressed="mode === 'counter'" @click="changeMode('counter')">
          <strong>识别页码</strong>演讲者视图显示 1 / 30
        </button>
        <button type="button" :aria-pressed="mode === 'slides'" @click="changeMode('slides')">
          <strong>匹配画面</strong>全屏放映，没有页码
        </button>
      </div>
      <p v-if="mode === 'counter'">开启 WPS 演讲者视图。选择带页码的窗口后，拖框选中「当前页 / 总页数」两组数字。</p>
      <template v-else>
        <p>在 WPS 中将全部幻灯片逐页导出为图片。选择连续编号的 JPG 或 PNG，再共享只显示幻灯片的放映窗口或投影屏幕。</p>
        <label class="picker">选择全部图片
          <input type="file" accept=".jpg,.jpeg,.png" multiple aria-label="选择全部图片" @change="loadImages" />
        </label>
        <span class="progress" role="status">{{ progress }}</span>
      </template>
      <p class="note">只在本机识别。画面和文稿不上传，确认后仅同步本环节页码和总页数。手动翻页或切换环节会停止跟随。</p>
    </section>
    <section v-show="sharing">
      <p v-if="mode === 'counter'">拖框圈住两组数字和斜线，左右留出多位数的空间，避开文字和图标。重新拖动可调整。</p>
      <p v-else>核对页面是否匹配。重复画面、动画和遮挡可能无法识别，可切换到页码识别或手动报页。</p>
      <div class="preview" :class="{ cross: mode === 'counter' }" @pointerdown="begin" @pointermove="move"
        @pointerup="finish" @pointercancel="cancelBox">
        <video ref="video" muted playsinline></video>
        <div v-if="box" class="box" :style="boxStyle"></div>
      </div>
      <div class="result" role="status">
        <strong v-if="reading">识别到第 {{ reading.page }} / {{ reading.total }} 页</strong>
        <span v-else>{{ mode === 'counter' ? '等待识别，请检查选框和数字清晰度' : '等待稳定画面，请检查放映窗口与图片' }}</span>
        <span v-if="reading && target.total && target.total !== reading.total">原共 {{ target.total }} 页，确认后将按 {{ reading.total }} 页同步。</span>
      </div>
    </section>
    <p v-if="error" role="alert">{{ error }}</p>
    <footer>
      <button type="button" @click="stop()">取消</button>
      <button v-if="!sharing" class="primary" type="button" :disabled="pending || (mode === 'slides' && !imagesReady)" @click="share">
        选择 WPS 窗口
      </button>
      <button v-else class="primary" type="button" :disabled="!reading" @click="start">确认并跟随</button>
    </footer>
  </dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef } from "vue";
import { ElMessage } from "element-plus";
import { readWpsCounter } from "../services/wps-counter";
import { createSlideMatcher, orderedPages, type PageReading, type Region, type SlideTarget } from "../services/wps-follow";

const props = defineProps<{ target: SlideTarget }>();
const emit = defineEmits<{ read: [value: PageReading] }>();
const dialog = ref<HTMLDialogElement>();
const video = ref<HTMLVideoElement>();
const sharing = ref(false);
const pending = ref(false);
const following = ref(false);
const mode = ref<"counter" | "slides">("counter");
const imagesReady = ref(false);
const error = ref("");
const progress = ref("");
const box = shallowRef<Region>();
const reading = shallowRef<PageReading>();
const boxStyle = computed(() => {
  const b = box.value;
  return b && { left: b.x * 100 + "%", top: b.y * 100 + "%", width: b.width * 100 + "%", height: b.height * 100 + "%" };
});
let matcher: ReturnType<typeof createSlideMatcher> | undefined;
let stream: MediaStream | undefined;
let epoch = 0, timer = 0, lastPage = 0, lockedTotal = 0;
let candidate: PageReading | null = null;
let origin: {x: number; y: number; id: number} | undefined;
const crop = document.createElement("canvas");
const ctx = crop.getContext("2d", { willReadFrequently: true })!;

function changeMode(value: "counter" | "slides") {
  if (pending.value || mode.value === value) return;
  reset();
  mode.value = value;
}

function reset() {
  epoch++;
  window.clearInterval(timer);
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  if (video.value) video.value.srcObject = null;
  matcher = box.value = origin = reading.value = undefined;
  lastPage = lockedTotal = crop.width = 0;
  candidate = null;
  sharing.value = pending.value = following.value = imagesReady.value = false;
  progress.value = error.value = "";
}

function stop(message?: string) {
  const active = following.value || dialog.value?.open;
  reset();
  dialog.value?.close();
  if (active && message) ElMessage.warning(message);
}
defineExpose({ stop });
onBeforeUnmount(reset);

async function loadImages(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files || []);
  input.value = "";
  if (!files.length || pending.value) return;
  reset();
  const run = epoch;
  const deck = createSlideMatcher();
  try {
    const ordered = orderedPages(files);
    for (const [index, file] of ordered.entries()) {
      progress.value = "读取 " + (index + 1) + " / " + ordered.length;
      await deck.add(file);
      if (epoch !== run) return;
    }
    matcher = deck;
    imagesReady.value = true;
    progress.value = "已按页码加载 " + ordered.length + " 页";
  } catch (err) {
    if (epoch !== run) return;
    progress.value = "";
    error.value = err instanceof Error ? err.message : "无法读取图片，请重新选择。";
  }
}

async function share() {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    error.value = "请在播放电脑上用桌面版 Chrome 或 Edge 通过 HTTPS 打开看板。";
    return;
  }
  const run = epoch;
  error.value = "";
  pending.value = true;
  try {
    const source = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    if (run !== epoch) {
      source.getTracks().forEach(track => track.stop());
      return;
    }
    stream = source;
    source.getVideoTracks()[0].onended = () => {
      if (run === epoch) stop("窗口共享已结束，可继续手动翻页。");
    };
    const player = video.value!;
    sharing.value = true;
    player.srcObject = source;
    await player.play();
    if (run !== epoch) return;
    timer = window.setInterval(check, 380);
  } catch {
    if (run !== epoch) return;
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    sharing.value = false;
    if (video.value) video.value.srcObject = null;
    error.value = "未能共享窗口。请允许浏览器共享 WPS 窗口，Mac 还需在系统设置中允许屏幕录制。";
  } finally {
    if (run === epoch) pending.value = false;
  }
}

function point(event: PointerEvent) {
  const bounds = video.value!.getBoundingClientRect();
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  return { x: clamp((event.clientX - bounds.left) / bounds.width),
    y: clamp((event.clientY - bounds.top) / bounds.height), id: event.pointerId };
}
function begin(event: PointerEvent) {
  if (mode.value !== "counter" || event.button !== 0 || !event.isPrimary) return;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  cancelBox();
  origin = point(event);
}
function move(event: PointerEvent) {
  if (origin?.id !== event.pointerId) return;
  const p = point(event);
  box.value = { x: Math.min(p.x, origin.x), y: Math.min(p.y, origin.y),
    width: Math.abs(origin.x - p.x), height: Math.abs(origin.y - p.y) };
}
function finish(event: PointerEvent) {
  if (origin?.id !== event.pointerId) return;
  move(event);
  origin = undefined;
}
function cancelBox() {
  origin = reading.value = box.value = undefined;
  candidate = null;
}

function sample(v: HTMLVideoElement) {
  if (v.readyState < 2 || !v.videoWidth || stream?.getVideoTracks()[0]?.muted) return null;
  if (mode.value === "slides") return matcher?.read(v) ?? null;
  const b = box.value;
  if (!b || origin) return null;
  const x = Math.round(b.x * v.videoWidth), y = Math.round(b.y * v.videoHeight);
  const w = Math.round(b.width * v.videoWidth), h = Math.round(b.height * v.videoHeight);
  if (w < 15 || h < 8 || w > 1200 || h > 240) return null;
  if (crop.width !== w || crop.height !== h) { crop.width = w; crop.height = h; }
  ctx.drawImage(v, x, y, w, h, 0, 0, w, h);
  return readWpsCounter(ctx.getImageData(0, 0, w, h));
}

function check() {
  let next: PageReading | null;
  try { next = sample(video.value!); }
  catch { stop("读取画面失败，已停止跟随。请重新选择窗口。"); return; }
  // Debounce a change across two samples, ignore any uncertain reading, never guess a page.
  const stable = next && next.total === candidate?.total && next.page === candidate.page;
  candidate = next;
  reading.value = stable && next ? next : undefined;
  if (!following.value || !reading.value) return;
  if (reading.value.total !== lockedTotal) {
    stop("检测到总页数变化，请核对演示文稿后重新跟随。");
    return;
  }
  publish(reading.value);
}

function start() {
  if (!reading.value || !sharing.value) return;
  lockedTotal = reading.value.total;
  lastPage = props.target.total === lockedTotal ? props.target.page : 0;
  following.value = true;
  dialog.value?.close();
  publish(reading.value);
}
function publish(value: PageReading) {
  if (lastPage === value.page) return;
  lastPage = value.page;
  emit("read", value);
}
</script>

<style scoped>
.link-button, dialog button, .picker {
  font: inherit; font-size: 14px; cursor: pointer; padding: 0 12px; min-height: 34px; border: 1px solid #c9d6d0;
  border-radius: 7px; background: #fff; color: #164c38; white-space: nowrap;
}
.link-button:hover, dialog button:hover, .picker:hover { background: #eff7f2; }
.follow-state { font-size: 14px; font-weight: 600; color: #12603e; font-variant-numeric: tabular-nums; }
.follow-state.uncertain { color: #98530a; }
dialog { padding: 22px; color: #16332a; border: none; border-radius: 16px; width: min(760px, 94vw); max-height: 94dvh; }
dialog::backdrop { background: #0a211c80; }
header, footer, .choices, .result { display: flex; align-items: center; gap: 12px; }
header { justify-content: space-between; }
header button { font-size: 22px; border-color: transparent; }
h2 { font-size: 21px; margin: 0; }
p, .result { font-size: 14px; line-height: 1.6; color: #435e54; margin: 12px 0; overflow-wrap: anywhere; }
header p { margin: 3px 0; }
.choices, .result { flex-wrap: wrap; }
.choices button { flex: 1; text-align: left; padding: 14px; color: #475e57; }
.choices strong { display: block; font-size: 16px; color: #173d30; margin-bottom: 5px; }
.choices [aria-pressed=true] { border-color: #146444; background: #f0f8f3; box-shadow: inset 0 0 0 1px #146444; }
.note { padding: 10px 14px; border-radius: 8px; background: #f1f5f4; font-size: 13px; }
.picker { position: relative; display: inline-flex; align-items: center; }
.picker input { opacity: 0; cursor: pointer; position: absolute; inset: 0; width: 100%; }
.picker:focus-within { outline: 2px solid currentColor; }
.progress { color: #34634f; font-size: 14px; margin-left: 10px; }
.preview { position: relative; width: fit-content; max-width: 100%; margin: auto; overflow: hidden; user-select: none; }
.cross { touch-action: none; cursor: crosshair; }
video { max-width: 100%; max-height: 51dvh; display: block; pointer-events: none; }
.box { position: absolute; outline: 2px solid #adff70; box-shadow: 0 0 0 2000px #061d1560; pointer-events: none; }
.result strong { color: #146444; font-size: 16px; }
.result span, [role=alert] { color: #954c0e; }
footer { justify-content: flex-end; padding-top: 14px; border-top: 1px solid #e4eae7; }
.primary { background: #155e43; color: white; border-color: #155e43; }
.primary:hover { background: #104c36; }
.primary:disabled { cursor: default; opacity: .45; }
</style>
