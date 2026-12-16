<template>
  <el-dialog :model-value="!!event" width="min(450px, 94vw)" title="分享查询页" align-center @closed="emit('close')">
    <div v-if="event" class="share">
      <strong>{{ event.liveTitle || event.title }}</strong>
      <img v-if="image" :src="image" alt="嘉宾现场查询二维码" width="230" height="230" />
      <p v-else>{{ qrError || "正在生成二维码…" }}</p>
      <p>嘉宾可扫码或打开链接。重新发布后，原二维码仍然有效。</p>
      <el-input :model-value="url" readonly aria-label="嘉宾查询链接" @focus="selectLink" />
      <div>
        <el-button @click="copy">复制链接</el-button>
        <a :href="url" target="_blank" rel="noopener noreferrer">打开页面 ↗</a>
        <a v-if="image" class="download" :href="image" :download="(event.liveTitle || event.title) + '-嘉宾查询.png'">下载二维码</a>
      </div>
    </div>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { guestLookups, type LookupSummary } from "../../services/guest-lookup";

const props = defineProps<{ event: LookupSummary | null }>();
const emit = defineEmits<{ (event: "close"): void }>();
const image = ref(""), qrError = ref("");
const url = computed(() => props.event ? guestLookups.link(props.event) : "");
watch(url, async value => {
  image.value = qrError.value = "";
  if (!value) return;
  try {
    const qr = await import("qrcode");
    const src = await qr.toDataURL(value, { width: 1024, margin: 4, errorCorrectionLevel: "M" });
    if (url.value === value) image.value = src;
  } catch { qrError.value = "二维码生成失败，请先复制链接"; }
}, { immediate: true });
function selectLink(event: FocusEvent) { (event.target as HTMLInputElement).select(); }
async function copy() {
  try {
    await navigator.clipboard.writeText(url.value);
    ElMessage.success("链接已复制");
  } catch {
    ElMessage.warning("浏览器未允许复制，请点击链接框后手动复制");
  }
}
</script>
<style scoped>
.share { display: grid; gap: 14px; justify-items: center; text-align: center; grid-template-columns: minmax(0, 1fr); }
.share strong { font-size: 17px; overflow-wrap: anywhere; }
.share p { margin: 0; line-height: 1.65; color: var(--admin-color-muted); }
.share > div { display: flex; gap: 14px; align-items: center; justify-content: center; flex-wrap: wrap; }
.share a { color: var(--el-color-primary); text-decoration: none; }
.share .download { color: white; background: var(--el-color-primary); border-radius: 5px; padding: 8px 14px; }
</style>
