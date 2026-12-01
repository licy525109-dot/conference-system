<template>
  <view v-if="!isTimelinePreview && buttons.length" class="contact-actions">
    <button
      v-for="button in buttons"
      :key="button.kind + button.value"
      class="contact-action"
      :aria-label="button.label + ' ' + button.value"
      @click.stop="performContactAction(button)"
    >
      {{ button.text }}
    </button>
  </view>
</template>

<script setup lang="ts">
import { computed } from "vue";
import type { ConferenceDetailContact } from "@conference/shared";
import { performContactAction } from "@/services/conference-contact";
import { isTimelinePreview } from "@/services/wechat-share";
import { additionalDetailContactActions, type DetailContactAction } from "@/utils/conferenceDetailActions";
const props = defineProps<{ actions: DetailContactAction[]; configuredContact?: ConferenceDetailContact }>();
const buttons = computed(() => additionalDetailContactActions(props.actions, props.configuredContact).map(action => {
  const label = action.kind === "phone" ? "拨打电话" : "复制微信号";
  const multiple = props.actions.some(other => other.kind === action.kind && other.value !== action.value);
  return { ...action, label, text: multiple ? label + " " + action.value : label };
}));
</script>

<style scoped>
.contact-actions { display: flex; flex-wrap: wrap; gap: 16rpx; margin: 4rpx 0 28rpx; }
.contact-action {
  display: inline-flex;
  align-items: center;
  min-height: 72rpx;
  margin: 0;
  padding: 0 26rpx;
  border-radius: 12rpx;
  background: var(--cms-primary-soft, #f4f0e6);
  color: var(--cms-primary-strong, #755820);
  font-size: 26rpx;
  font-weight: 600;
  line-height: 1.45;
}
.contact-action::after { border: 0; }
</style>
