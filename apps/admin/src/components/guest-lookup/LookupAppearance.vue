<template>
  <section class="appearance" aria-label="页面外观">
    <header>
      <h2>页面外观</h2>
      <el-button v-if="canWrite && draft.appearance" link type="primary" :disabled="processing" @click="reset">重置外观</el-button>
    </header>

    <div class="presets">
      <el-radio-group :model-value="selectedTheme" aria-label="页面配色" :disabled="!canWrite" @change="setTheme">
        <el-radio v-for="item in themes" :key="item.id" :value="item.id">
          <i :style="{ background: item.palette.primary }" />{{ item.name }}
        </el-radio>
      </el-radio-group>
      <span v-if="!selectedTheme" class="hint">自定义配色</span>
    </div>
    <div class="colors">
      <div v-for="item in colors" :key="item.key" class="color">
        <input type="color" :aria-label="item.label + '选择器'" :value="style[item.key]" :disabled="!canWrite"
          @input="setColor(item.key, $event)" />
        <label>{{ item.label }}
          <input type="text" :aria-label="item.label + '色值'" :disabled="!canWrite" :value="style[item.key]"
            spellcheck="false" autocomplete="off" @change="setColor(item.key, $event)" @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" />
        </label>
      </div>
    </div>

    <div class="layout">
      <el-radio-group :model-value="style.layout" aria-label="页面布局" :disabled="!canWrite || processing" @change="setLayout">
        <el-radio-button value="classic">经典波纹</el-radio-button>
        <el-radio-button value="banner">横幅</el-radio-button>
        <el-radio-button value="artwork">整图海报</el-radio-button>
      </el-radio-group>
      <p v-if="style.layout === 'classic'" class="hint">保留波纹页头。{{ style.cover ? '已保留主视觉，切换至横幅或整图海报即可显示。' : '上传主视觉后自动切换为横幅。' }}</p>
      <p v-else-if="style.layout === 'banner'" class="hint">主视觉下方展示页面标题，适合不带标题的横图。</p>
      <p v-else class="hint" :class="{ warning: !style.cover }">请使用已含会议标题的主视觉。表单标题可在下方修改。{{ !style.cover ? '保存前请上传主视觉。' : '' }}</p>
    </div>
    <div class="images">
      <div v-for="item in images" :key="item.key" class="image">
        <label class="upload" :class="{ disabled: !canWrite || processing }">
          <img v-if="style[item.key]" :src="style[item.key]" :alt="item.label + '预览'" />
          <el-icon v-else :size="21" aria-hidden="true"><Picture /></el-icon>
          <span>{{ pending === item.key ? '正在处理…' : (canWrite ? (style[item.key] ? '替换' : '上传') : '') + item.label }}</span>
          <input type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" :aria-label="'上传' + item.label"
            :disabled="!canWrite || processing" @change="chooseImage(item.key, $event)" />
        </label>
        <el-button v-if="canWrite && style[item.key]" link type="danger" :aria-label="'移除' + item.label"
          :disabled="processing" @click="removeImage(item.key)">移除</el-button>
      </div>
    </div>
    <p class="hint">支持 JPG、PNG，原图不超过 20 MB。自动等比压缩，透明 Logo 请用 PNG。</p>
    <p v-if="error" role="alert" class="error">{{ error }}</p>

    <details ref="more">
      <summary>排版与文案</summary>
      <div class="options">
        <div class="pair">
          <div class="field">
            标题字体
            <el-radio-group :model-value="style.font" aria-label="标题字体" :disabled="!canWrite" @change="setFont">
              <el-radio-button value="song">宋体</el-radio-button>
              <el-radio-button value="sans">黑体</el-radio-button>
            </el-radio-group>
          </div>
          <div class="field">
            标题对齐
            <el-radio-group :model-value="style.align" aria-label="标题对齐" :disabled="!canWrite" @change="setAlign">
              <el-radio-button value="left">左对齐</el-radio-button>
              <el-radio-button value="center">居中</el-radio-button>
            </el-radio-group>
          </div>
        </div>
        <div class="radius">
          卡片圆角
          <el-slider :model-value="style.radius" :min="0" :max="32" :disabled="!canWrite"
            aria-label="卡片圆角" @update:model-value="setRadius" />
          <output>{{ style.radius }} px</output>
        </div>
        <div class="pair">
          <label class="field">{{ eyebrowLabel }}
            <el-input :model-value="style.eyebrow" :aria-label="eyebrowLabel" :disabled="!canWrite" maxlength="40"
              placeholder="留空隐藏" @update:model-value="patch({ eyebrow: $event })" />
          </label>
          <label class="field">查询按钮文案
            <el-input :model-value="style.buttonText" aria-label="查询按钮文案" :disabled="!canWrite" maxlength="20"
              placeholder="查询我的安排" @update:model-value="patch({ buttonText: $event })" />
            <span v-if="!style.buttonText.trim()" role="alert" class="error">请填写查询按钮文案</span>
          </label>
        </div>
        <label class="field">页脚说明
          <el-input :model-value="style.footer" aria-label="页脚说明" :disabled="!canWrite" maxlength="120" type="textarea"
            :autosize="{ minRows: 2, maxRows: 4 }" placeholder="例如会务服务台位置，可留空" @update:model-value="patch({ footer: $event })" />
        </label>
      </div>
    </details>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { ElMessage, ElMessageBox } from "element-plus";
import { Picture } from "@element-plus/icons-vue";
import {
  defaultGuestLookupAppearance, GUEST_LOOKUP_IMAGE_LIMITS,
  type GuestLookupAppearance, type GuestLookupDraft
} from "@conference/shared";

const draft = defineModel<GuestLookupDraft>({ required: true });
const props = defineProps<{ canWrite: boolean }>();
const themes = ([
  { id: "jade", name: "松绿" }, { id: "blue", name: "深蓝" }, { id: "wine", name: "酒红" }
] as const).map(theme => ({ ...theme, palette: defaultGuestLookupAppearance(theme.id) }));
const colors = [
  { key: "primary", label: "主题色" }, { key: "accent", label: "点缀色" },
  { key: "background", label: "背景色" }, { key: "ink", label: "文字色" }
] as const;
const images = [{ key: "cover", label: "主视觉" }, { key: "logo", label: "Logo" }] as const;
type Slot = keyof typeof GUEST_LOOKUP_IMAGE_LIMITS;

// Reading an older page should not create a custom style or mark its draft dirty.
const style = computed(() => draft.value.appearance ?? defaultGuestLookupAppearance(draft.value.theme));
const selectedTheme = computed(() => themes.find(theme =>
  colors.every(({ key }) => theme.palette[key] === style.value[key].toLowerCase()))?.id);
const eyebrowLabel = computed(() => style.value.layout === "artwork" ? "表单标题" : "页眉文字");
const more = ref<HTMLDetailsElement>();
const error = ref(""), pending = ref<Slot | null>(null);
const processing = computed(() => pending.value !== null);
defineExpose({ processing });

function patch(changes: Partial<GuestLookupAppearance>) {
  if (props.canWrite) draft.value.appearance = { ...style.value, ...changes };
}
function setTheme(value: unknown) {
  const theme = themes.find(item => item.id === value);
  if (!props.canWrite || !theme) return;
  draft.value.theme = theme.id;
  if (draft.value.appearance) {
    const { primary, accent, background, ink } = theme.palette;
    patch({ primary, accent, background, ink });
  }
}
function setColor(key: typeof colors[number]["key"], event: Event) {
  const input = event.target as HTMLInputElement;
  const value = "#" + input.value.trim().replace(/^#/, "").toLowerCase();
  if (!/^#[\da-f]{6}$/.test(value)) {
    input.value = style.value[key];
    ElMessage.warning("请输入六位色值，例如 #086357");
    return;
  }
  input.value = value;
  patch({ [key]: value });
}
function setLayout(layout: unknown) {
  if (layout === "classic" || layout === "banner" || layout === "artwork") patch({ layout });
}
function setFont(font: unknown) {
  if (font === "song" || font === "sans") patch({ font });
}
function setAlign(align: unknown) {
  if (align === "left" || align === "center") patch({ align });
}
function setRadius(radius: number | number[]) {
  if (typeof radius === "number" && radius !== style.value.radius) patch({ radius });
}

// A page switch or permission change invalidates outstanding file reads and confirmations.
let generation = 0;
function invalidate() {
  generation++;
  pending.value = null;
  error.value = "";
}
watch(draft, () => { invalidate(); if (more.value) more.value.open = false; }, { flush: "sync" });
watch(() => props.canWrite, invalidate, { flush: "sync" });
onBeforeUnmount(invalidate);

async function reset() {
  const token = generation;
  if (!props.canWrite || processing.value) return;
  try {
    await ElMessageBox.confirm("恢复当前配色预设的默认外观，清除主视觉、Logo 和自定义文案。页面标题、查询说明和名单不变。", "重置外观", {
      confirmButtonText: "重置外观", cancelButtonText: "取消", type: "warning"
    });
  } catch { return; }
  if (token !== generation || !props.canWrite) return;
  invalidate();
  delete draft.value.appearance;
}
function removeImage(slot: Slot) {
  if (processing.value || !props.canWrite) return;
  error.value = "";
  patch(slot === "cover" ? { cover: "", layout: "classic" } : { logo: "" });
}
async function chooseImage(slot: Slot, event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  input.value = "";
  if (!file || !props.canWrite || processing.value) return;
  const token = generation;
  pending.value = slot;
  error.value = "";
  try {
    const url = await prepareImage(file, slot, token);
    if (token !== generation || !props.canWrite) return;
    if (slot === "cover") patch({ cover: url, layout: style.value.layout === "classic" ? "banner" : style.value.layout });
    else patch({ logo: url });
  } catch (reason) {
    if (token === generation) error.value = reason instanceof Error ? reason.message : "图片处理失败，请更换图片";
  } finally {
    if (token === generation) pending.value = null;
  }
}

// Bound pixel count from the file header before the browser allocates a decoded image.
async function sourceType(file: File) {
  if (file.size > 20 * 1024 * 1024) throw new Error("原图超过 20 MB，请先减小文件");
  const bytes = new DataView(await file.arrayBuffer());
  let width = 0, height = 0;
  const png = bytes.byteLength >= 24 && bytes.getUint32(0) === 0x89504e47 && bytes.getUint32(4) === 0x0d0a1a0a;
  if (png) {
    width = bytes.getUint32(16);
    height = bytes.getUint32(20);
  } else if (bytes.byteLength > 2 && bytes.getUint16(0) === 0xffd8) {
    let offset = 2;
    while (offset + 9 <= bytes.byteLength && bytes.getUint8(offset) === 0xff) {
      const marker = bytes.getUint8(offset + 1);
      if (marker === 0xff) { offset++; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        height = bytes.getUint16(offset + 5);
        width = bytes.getUint16(offset + 7);
        break;
      }
      const size = bytes.getUint16(offset + 2);
      if (size < 2 || marker === 0xda || marker === 0xd9) break;
      offset += 2 + size;
    }
  }
  if (!width || !height) throw new Error("请选择有效的 JPG 或 PNG 图片");
  if (width * height > 48_000_000 || Math.max(width, height) > 16384) throw new Error("图片尺寸过大，请将原图缩小到 4800 万像素、单边 16384 像素以内");
  return png ? "image/png" : "image/jpeg";
}

function encode(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("图片编码失败，请更换图片")), type, quality);
  });
}
function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("图片读取失败，请重试"));
    reader.readAsDataURL(blob);
  });
}
async function prepareImage(file: File, slot: Slot, token: number) {
  const { bytes, side } = GUEST_LOOKUP_IMAGE_LIMITS[slot];
  const type = await sourceType(file);
  if (token !== generation) return "";
  const url = URL.createObjectURL(file.slice(0, file.size, type));
  const canvas = document.createElement("canvas"), image = new Image();
  try {
    image.src = url;
    await image.decode().catch(() => { throw new Error("无法解码图片，请检查文件是否损坏"); });
    const width = image.naturalWidth, height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context || !width || !height) throw new Error("当前浏览器无法处理该图片");
    // The guest page is at most 600 CSS pixels wide. Keep enough detail for high-DPI phones.
    let scale = Math.min(1, side / Math.max(width, height), (slot === "cover" ? 1280 : side) / width);
    let usePng = type === "image/png";
    for (let attempt = 0; attempt < 9; attempt++) {
      if (token !== generation) return "";
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      let size = 0;
      if (usePng) {
        const blob = await encode(canvas, "image/png");
        if (blob.size <= bytes) return dataUrl(blob);
        size = blob.size;
        // Retain alpha for transparent artwork and every PNG logo.
        if (attempt === 0 && slot === "cover") {
          const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
          usePng = false;
          for (let i = 3; i < pixels.length; i += 4) {
            if (pixels[i] < 255) { usePng = true; break; }
          }
        }
      }
      if (!usePng) {
        for (const quality of [0.88, 0.8, 0.74]) {
          const blob = await encode(canvas, "image/jpeg", quality);
          if (blob.size <= bytes) return dataUrl(blob);
          size = blob.size;
        }
      }
      scale *= Math.min(0.85, Math.max(0.65, Math.sqrt(bytes / size)));
    }
    throw new Error("压缩后仍过大，请换用细节更少的图片");
  } finally {
    URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}
</script>

<style scoped>
.appearance { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; min-width: 0; font-size: 14px; container-type: inline-size; }
header, .presets, .color, .image, .upload, .radius { display: flex; align-items: center; gap: 8px; }
header { justify-content: space-between; }
h2 { margin: 0; font-size: 17px; font-weight: 650; }
.hint, .error { font-size: 13px; line-height: 1.55; color: var(--admin-color-muted); margin: 0; }
.warning { color: var(--admin-color-warning); }
.error { color: var(--admin-color-danger); }
.presets { flex-wrap: wrap; }
.presets .el-radio { margin-right: 18px; }
.presets i { display: inline-block; width: 12px; height: 12px; margin-right: 6px; border-radius: 50%; vertical-align: -1px; }
.colors, .images, .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 195px), 1fr)); gap: 12px; }
.colors { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
@container (min-width: 490px) {
  .colors { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
.color { padding: 5px 8px; border: 1px solid var(--admin-color-border); border-radius: 6px; }
.color input[type=color] { flex: none; width: 28px; height: 30px; padding: 0; border: none; background: none; cursor: pointer; }
.color input[type=color]::-webkit-color-swatch-wrapper { padding: 0; }
.color input[type=color]::-webkit-color-swatch { border: 1px solid #0001; border-radius: 4px; }
.color label { color: var(--admin-color-muted); font-size: 12px; line-height: 1.3; }
.color input[type=text] { display: block; width: 60px; padding: 0; border: 0; color: var(--admin-color-text); font: 12px/1.5 ui-monospace, monospace; }
.layout p { margin-top: 8px; }
.image { padding: 8px 12px; border: 1px dashed var(--admin-color-border); border-radius: 7px; }
.upload { position: relative; flex: 1; font-size: 13px; color: var(--el-color-primary); cursor: pointer; }
.upload img, .upload .el-icon { width: 52px; height: 40px; object-fit: contain; background: var(--admin-color-panel-soft); border-radius: 4px; }
.upload input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: inherit; }
.upload:focus-within, .color input:focus-visible { outline: 2px solid var(--el-color-primary); outline-offset: 2px; }
.upload.disabled { cursor: default; color: var(--admin-color-muted); }
summary { cursor: pointer; color: var(--el-color-primary); width: fit-content; padding: 5px 0; }
.options, .field { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 7px; }
.options { gap: 14px; margin-top: 10px; }
.radius { gap: 18px; white-space: nowrap; }
.radius output { min-width: 42px; color: var(--admin-color-muted); font-variant-numeric: tabular-nums; }
@container (max-width: 380px) {
  .presets .el-radio { margin-right: 12px; }
  .layout :deep(.el-radio-button__inner) { padding-inline: 10px; }
}
</style>
