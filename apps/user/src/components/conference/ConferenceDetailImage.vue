<template>
  <!-- #ifdef H5 -->
  <img
    class="detail-image"
    :src="imageUrl"
    :alt="alt"
    :style="imageStyle"
    loading="lazy"
    @load="emit('load')"
    @error="emit('error')"
    @click="openPreview"
  />
  <!-- #endif -->
  <!-- #ifndef H5 -->
  <image
    class="detail-image"
    :src="imageUrl"
    :aria-label="alt"
    :mode="mode"
    :style="imageStyle"
    show-menu-by-longpress
    lazy-load
    @load="emit('load')"
    @error="emit('error')"
    @click="openPreview"
  />
  <!-- #endif -->
</template>

<script setup lang="ts">
import { computed } from "vue";
import { detailImageUrl, previewDetailImage } from "@/services/conference-contact";

const props = withDefaults(defineProps<{
  src: string;
  alt: string;
  mode?: "widthFix" | "aspectFill" | "aspectFit";
  imageStyle?: string;
  preview?: boolean;
}>(), { mode: "widthFix", preview: true });

const emit = defineEmits<{ load: []; error: [] }>();
const imageUrl = computed(() => detailImageUrl(props.src));

function openPreview() {
  if (props.preview) previewDetailImage(imageUrl.value);
}
</script>

<style scoped>
.detail-image {
  display: block;
  width: 100%;
  max-width: 100%;
  height: auto;
  -webkit-touch-callout: default;
}
</style>
