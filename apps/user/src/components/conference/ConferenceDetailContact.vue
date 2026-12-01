<template>
  <view class="contact-card" aria-label="报名咨询">
    <view class="contact-heading">
      <text class="contact-title">报名咨询</text>
      <text v-if="contact.name" class="contact-name">{{ contact.name }}</text>
    </view>
    <view v-for="row in rows" :key="row.kind" class="contact-row">
      <view class="contact-detail">
        <text class="contact-label">{{ row.kind === 'phone' ? '电话' : '微信号' }}</text>
        <text class="contact-value" selectable user-select @click="performContactAction(row)">{{ row.value }}</text>
      </view>
      <button v-if="!isTimelinePreview" class="contact-button" @click="performContactAction(row)">
        {{ row.kind === 'phone' ? '拨打电话' : '复制微信号' }}
      </button>
    </view>
    <view v-if="contact.qrImageUrl" class="qr-row">
      <view class="qr-image">
        <ConferenceDetailImage
          v-if="!qrFailed"
          :src="contact.qrImageUrl"
          alt="咨询微信二维码"
          @error="qrFailed = true"
        />
        <button v-else class="contact-button" @click="qrFailed = false">重新加载二维码</button>
      </view>
      <view class="contact-detail">
        <text class="qr-title">扫码加微信</text>
        <text class="contact-label">{{ hint }}</text>
      </view>
    </view>
  </view>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { ConferenceDetailContact } from "@conference/shared";
import ConferenceDetailImage from "./ConferenceDetailImage.vue";
import { performContactAction, wechatQrHint } from "@/services/conference-contact";
import { isTimelinePreview } from "@/services/wechat-share";
import type { DetailContactAction } from "@/utils/conferenceDetailActions";

const props = defineProps<{ contact: ConferenceDetailContact }>();
const rows = computed(() => {
  const actions: DetailContactAction[] = [];
  if (props.contact.phone) actions.push({ kind: "phone", value: props.contact.phone });
  if (props.contact.wechatId) actions.push({ kind: "wechat", value: props.contact.wechatId });
  return actions;
});
const hint = wechatQrHint();
const qrFailed = ref(false);
watch(() => props.contact.qrImageUrl, () => { qrFailed.value = false; });
</script>

<style scoped>
.contact-card {
  margin: 0 30rpx 32rpx;
  padding: 28rpx 32rpx;
  border-radius: 26rpx;
  background: var(--cms-surface, #fff);
  color: var(--cms-text-primary, #172133);
}
.contact-heading, .contact-row, .qr-row {
  display: flex;
  align-items: center;
  gap: 20rpx;
}
.contact-heading { flex-wrap: wrap; padding-bottom: 8rpx; }
.contact-title { font-size: 34rpx; font-weight: 800; }
.contact-name, .qr-title { font-size: 28rpx; font-weight: 600; }
.contact-row, .qr-row { padding: 22rpx 0; border-bottom: 1px solid var(--cms-divider, #eceeec); }
.contact-row:last-child, .qr-row:last-child { padding-bottom: 0; border-bottom: 0; }
.contact-detail { display: flex; flex: 1; min-width: 0; flex-direction: column; gap: 6rpx; }
.contact-label { color: var(--cms-text-secondary, #626e7b); font-size: 24rpx; line-height: 1.5; }
.contact-value { font-size: 30rpx; font-weight: 600; overflow-wrap: anywhere; user-select: text; }
.contact-button {
  flex-shrink: 0;
  margin: 0;
  padding: 0 22rpx;
  border-radius: 12rpx;
  background: var(--cms-primary-soft, #f4f0e6);
  color: var(--cms-primary-strong, #755820);
  font-size: 26rpx;
  font-weight: 600;
  line-height: 76rpx;
}
.contact-button::after { border: 0; }
.qr-image { width: 198rpx; max-width: 45%; }
.qr-image .contact-button { padding: 0 8rpx; font-size: 22rpx; }
</style>
