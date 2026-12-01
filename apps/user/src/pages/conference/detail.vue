<template>
  <view class="page ui-page" :class="{ 'timeline-preview': isTimelinePreview }" :style="pageStyle">
    <view class="page-content">
      <ErrorState v-if="offline && !conference" v-bind="networkFeedback" :secondary-text="isTimelinePreview ? '' : '返回首页'" @retry="retryDetail" @secondary="goHome" />
      <LoadingState v-else-if="loading && !conference" title="加载会议详情中" description="正在读取会议和报名信息。" />
      <ErrorState
        v-else-if="error && !conference"
        v-bind="networkFeedback"
        :secondary-text="isTimelinePreview ? '' : '返回首页'"
        @retry="retryDetail"
        @secondary="goHome"
      />

      <view v-else-if="conference" class="content">
        <NetworkNotice v-if="offline" />
        <ErrorState v-else-if="error" v-bind="networkFeedback" @retry="retryDetail" />
        <ConferenceDetailOverview
          :conference="conference"
          :status-label="registrationStatus.label"
          :status-tone="registrationStatus.tone"
          :registration-deadline="registrationDeadline"
          :price-range-text="priceRangeText"
          :skus="registrationSkus"
          @open-tickets="openTicketSelector"
        />

        <ConferenceDetailContact v-if="hasDetailContact" :contact="detailContact" />

        <view v-if="detailSections.length && (!hasDetailContact || hasSectionContent)" class="detail-section" aria-label="会议详情栏目">
          <scroll-view v-if="detailSections.length > 1" class="detail-section-nav" scroll-x :show-scrollbar="false">
            <view class="detail-section-nav__inner">
              <button
                v-for="section in detailSections"
                :key="section.id"
                :class="['detail-section-nav__item', { 'is-active': section.id === activeDetailSectionId }]"
                @click="activeDetailSectionId = section.id"
              >
                {{ section.title }}
              </button>
            </view>
          </scroll-view>
          <view v-if="detailSections.length === 1" class="detail-section__header">
            <view>
              <text class="detail-section__title">{{ activeDetailSection?.title }}</text>
              <text class="detail-section__subtitle">主办方发布的图文内容</text>
            </view>
          </view>
          <ConferenceDetailRichText v-if="activeDetailSectionRenderable" :content="activeDetailSectionContent" :configured-contact="detailContact" />
          <ConferenceDetailLongImage v-if="showLongImageInActiveSection" :segments="detailLongImageSegments" />
          <view v-if="!activeDetailSectionRenderable && !showLongImageInActiveSection" class="detail-section__empty">
            <wd-icon name="info-circle" size="24px" />
            <text>本栏目暂未发布内容</text>
          </view>
        </view>

        <view v-else-if="!detailSections.length && (!hasDetailContact || detailHasContent)" class="detail-section" aria-label="活动详情">
          <view class="detail-section__header">
            <view>
              <text class="detail-section__title">活动详情</text>
              <text class="detail-section__subtitle">主办方发布的图文内容</text>
            </view>
          </view>
          <ConferenceDetailRichText v-if="detailRichTextRenderable" :content="detailRichText" :configured-contact="detailContact" />
          <ConferenceDetailContent
            v-else-if="!hasDetailRichText && detailContentBlocks.length"
            :blocks="detailContentBlocks"
            :configured-contact="detailContact"
            @action="handleDetailAction"
          />
          <ConferenceDetailLongImage v-if="detailLongImage" :segments="detailLongImage.segments" />
          <view v-if="!detailHasContent" class="detail-section__empty">
            <wd-icon name="info-circle" size="24px" />
            <text>主办方暂未上传活动详情</text>
          </view>
        </view>
      </view>
      <WechatProfilePrompt v-if="!isTimelinePreview" />
    </view>

    <CustomTabbar v-if="!isTimelinePreview" active-page-key="conference-detail" />
    <ConferenceTicketSelector
      v-if="!isTimelinePreview"
      :visible="ticketSheetVisible"
      :skus="ticketSelectorSkus"
      :selected-sku-id="selectedSkuId"
      :confirm-text="webRegistration ? (registrationLoginLoading ? '正在打开…' : '去小程序报名') : undefined"
      :busy="registrationLoginLoading"
      @close="ticketSheetVisible = false"
      @select="selectSku"
      @confirm="confirmTicketSelection"
    />
    <FixedBottomActionBar
      v-if="conference && !isTimelinePreview"
      amount-label="报名费用"
      :amount-value="priceRangeText"
      :primary-text="offline ? '连接网络后报名' : registrationPrimaryText"
      :loading="registrationLoginLoading"
      :loading-text="webRegistration ? '正在打开…' : '正在登录...'"
      :primary-disabled="offline || loading || Boolean(error) || registrationLoginLoading || registrationSkus.length === 0 || registrationAvailability === 'ENDED'"
      tabbar-offset
      @primary="goRegisterFirst"
    />
    <!-- #ifdef H5 -->
    <view v-if="registrationCodeUrl" class="registration-code-mask" @click="registrationCodeUrl = ''">
      <view class="registration-code-panel" role="dialog" aria-label="报名小程序码" @click.stop>
        <text class="registration-code-title">用微信继续报名</text>
        <text>{{ conference?.title }}</text>
        <img v-if="!registrationCodeFailed" :src="registrationCodeUrl" alt="此活动的报名小程序码" @error="registrationCodeFailed = true" />
        <text>{{ registrationCodeFailed ? "报名码暂时无法加载，请返回重试。" : "手机微信内长按识别，电脑上请用微信扫一扫。" }}</text>
        <button @click="registrationCodeUrl = ''">返回</button>
      </view>
    </view>
    <!-- #endif -->
  </view>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { onLoad, onShareAppMessage, onShareTimeline } from "@dcloudio/uni-app";
import { buildTimelineShare, isTimelinePreview } from "@/services/wechat-share";
import { usesWebRegistrationHandoff } from "@/services/h5-registration";
// #ifdef H5
import { openWebRegistration } from "@/services/h5-registration";
import { ApiRequestError } from "@/services/request";
// #endif
import ConferenceDetailContact from "@/components/conference/ConferenceDetailContact.vue";
import ConferenceDetailContent from "@/components/conference/ConferenceDetailContent.vue";
import ConferenceDetailLongImage from "@/components/conference/ConferenceDetailLongImage.vue";
import ConferenceDetailOverview from "@/components/conference/ConferenceDetailOverview.vue";
import ConferenceDetailRichText from "@/components/conference/ConferenceDetailRichText.vue";
import ConferenceTicketSelector from "@/components/conference/ConferenceTicketSelector.vue";
import CustomTabbar from "@/components/CustomTabbar.vue";
import ErrorState from "@/components/ui/ErrorState.vue";
import FixedBottomActionBar from "@/components/ui/FixedBottomActionBar.vue";
import LoadingState from "@/components/ui/LoadingState.vue";
import NetworkNotice from "@/components/ui/NetworkNotice.vue";
import { usePageNetwork } from "@/composables/usePageNetwork";
import WechatProfilePrompt from "@/components/WechatProfilePrompt.vue";
import { DEFAULT_THEME, getAppTheme, type ThemeConfig } from "@/services/cms";
import { getConferenceDetail, reserveConferenceAppointment, type ConferenceDetail, type RegistrationSku } from "@/services/conference";
import { ensureAuthenticatedUser } from "@/services/auth";
import { createCmsThemeVars } from "@/theme/cmsTheme";
import { normalizeConferenceDetailLongImage } from "@/utils/conferenceDetail";
import {
  hasConferenceDetailSectionsContract,
  hasConferenceDetailRichTextContract,
  isConferenceDetailBlockRenderable,
  isConferenceDetailRichTextRenderable,
  normalizeConferenceDetailContact,
  normalizeConferenceDetailContent,
  normalizeConferenceDetailRichText,
  normalizeConferenceDetailSections,
  type ConferenceDetailSection,
  type ConferenceDetailContentBlock
} from "@conference/shared";
import { formatDateTime } from "@/utils/date";
import { formatCent } from "@/utils/money";
import { goHome } from "@/utils/navigation";
import { remainingRegistrationStock } from "@/utils/registration-stock";
import { ticketPriceLabel, ticketSelectorDisplaySku } from "@/utils/group-ticket-ui";

const conferenceId = ref("");
const couponCode = ref("");
const conference = ref<ConferenceDetail | null>(null);
const theme = ref<ThemeConfig>({ ...DEFAULT_THEME });
const loading = ref(false);
const { offline, feedback: networkFeedback, reportFailure, clearFailure, refreshNetwork } = usePageNetwork(loadDetail, loading);
const error = ref("");
const ticketSheetVisible = ref(false);
const selectedSkuId = ref("");
const activeDetailSectionId = ref("");
const registrationLoginLoading = ref(false);
const webRegistration = usesWebRegistrationHandoff();
// #ifdef H5
const registrationCodeUrl = ref("");
const registrationCodeFailed = ref(false);
async function continueInMiniProgram(skuId = "") {
  if (registrationLoginLoading.value) return;
  registrationLoginLoading.value = true;
  try {
    registrationCodeFailed.value = false;
    registrationCodeUrl.value = await openWebRegistration(conferenceId.value, skuId, couponCode.value) || "";
  } catch (error) {
    const message = error instanceof ApiRequestError ? error.responseMessage : "";
    const invalidCoupon = Boolean(couponCode.value && message?.includes("优惠码不存在"));
    uni.showModal({
      title: invalidCoupon ? "优惠码不可用" : "无法打开报名入口",
      content: message || "请返回活动详情刷新后重试。",
      showCancel: invalidCoupon,
      confirmText: invalidCoupon ? "不使用优惠" : "知道了",
      success: result => {
        if (invalidCoupon && result.confirm) {
          couponCode.value = "";
          void continueInMiniProgram(skuId);
        }
      }
    });
  } finally {
    registrationLoginLoading.value = false;
  }
}
// #endif

const pageStyle = computed(() => createCmsThemeVars(theme.value));
const detailContact = computed(() => normalizeConferenceDetailContact(conference.value?.contentJson));
const hasDetailContact = computed(() => Boolean(detailContact.value.phone || detailContact.value.wechatId || detailContact.value.qrImageUrl));
const detailLongImage = computed(() => normalizeConferenceDetailLongImage(conference.value?.contentJson));
const configuredSections = computed(() => hasConferenceDetailSectionsContract(conference.value?.contentJson)
  ? normalizeConferenceDetailSections(conference.value?.contentJson).items : []);
// The legacy mirror may contain the first disabled section when all sections have been hidden.
const detailRichText = computed(() => normalizeConferenceDetailRichText(configuredSections.value.length ? null : conference.value?.contentJson));
const hasDetailRichText = computed(() => hasConferenceDetailRichTextContract(conference.value?.contentJson));
const detailRichTextRenderable = computed(() => isConferenceDetailRichTextRenderable(detailRichText.value));
const detailSections = computed(() => configuredSections.value.filter(section => section.enabled));
const activeDetailSection = computed<ConferenceDetailSection | null>(() =>
  detailSections.value.find((section) => section.id === activeDetailSectionId.value) ?? detailSections.value[0] ?? null
);
const activeDetailSectionContent = computed(() => activeDetailSection.value?.content ?? normalizeConferenceDetailRichText(null));
const activeDetailSectionRenderable = computed(() => activeDetailSection.value
  ? isConferenceDetailRichTextRenderable(activeDetailSection.value.content)
  : false
);
const detailLongImageSegments = computed(() => detailLongImage.value?.segments ?? []);
const hasSectionContent = computed(() => detailLongImageSegments.value.length > 0 ||
  detailSections.value.some(section => isConferenceDetailRichTextRenderable(section.content)));
const showLongImageInActiveSection = computed(() => Boolean(
  detailLongImage.value?.segments.length
  && activeDetailSection.value?.id === detailSections.value[0]?.id
));
const detailContentBlocks = computed(() => configuredSections.value.length ? [] :
  normalizeConferenceDetailContent(conference.value?.contentJson).blocks.filter(isConferenceDetailBlockRenderable));
const detailHasContent = computed(() => detailRichTextRenderable.value || (!hasDetailRichText.value && detailContentBlocks.value.length > 0) || Boolean(detailLongImage.value?.segments.length));
const registrationSkus = computed(() => {
  const skus = conference.value?.skus;
  return Array.isArray(skus) ? skus : [];
});
const ticketSelectorSkus = computed(() => registrationSkus.value.map(sku => ticketSelectorDisplaySku(sku, conference.value?.maxTicketsPerOrder)));
const priceRangeText = computed(() => {
  const packages = registrationSkus.value.filter(sku => sku.groupPricingJson?.mode === "PACKAGE");
  if (packages.length) {
    if (registrationSkus.value.length === 1) return `${ticketPriceLabel(packages[0])}${(packages[0].groupPricingJson?.packages?.length ?? 0) > 1 ? ' 起' : ''}`;
    return packages.length === registrationSkus.value.length ? "固定人数套餐，按团计价" : "人均票 / 固定人数套餐";
  }
  const prices = registrationSkus.value.map((sku) => sku.priceCent).filter(Number.isFinite);
  if (prices.length === 0) return "暂无票种";
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const unit = registrationSkus.value.some(sku => sku.groupPricingJson) ? "元每人" : "";
  return min === max ? `${unit ? '' : '¥'}${formatCent(min)}${unit}` : `${unit ? '' : '¥'}${formatCent(min)}${unit} 起`;
});
const registrationAvailability = computed<"OPEN" | "NOT_STARTED" | "ENDED">(() => getRegistrationAvailability(conference.value));
const registrationStatus = computed<{ label: string; tone: "success" | "warning" | "neutral" }>(() => {
  if (registrationAvailability.value === "NOT_STARTED") return { label: "即将报名", tone: "warning" };
  if (registrationAvailability.value === "ENDED") return { label: "报名截止", tone: "neutral" };
  return { label: "报名中", tone: "success" };
});
const registrationPrimaryText = computed(() => {
  if (registrationAvailability.value === "NOT_STARTED") return "预约报名";
  if (registrationAvailability.value === "ENDED") return "报名已截止";
  return "我要报名";
});
const registrationDeadline = computed(() => {
  return conference.value?.registrationEndsAt ? formatDateTime(conference.value.registrationEndsAt) : "以主办方通知为准";
});

onLoad((query) => {
  conferenceId.value = String(query?.id || query?.conferenceId || "");
  couponCode.value = typeof query?.couponCode === "string" ? query.couponCode : "";
  void loadDetail();
});

function conferenceShare() {
  return {
    title: conference.value?.title || "会议详情",
    path: `/pages/conference/detail?id=${encodeURIComponent(conferenceId.value)}`,
    imageUrl: conference.value?.coverImageUrl || undefined
  };
}

onShareAppMessage(conferenceShare);
// #ifdef MP-WEIXIN
onShareTimeline(() => buildTimelineShare(conferenceShare(), { id: conferenceId.value }));
// #endif

async function loadDetail() {
  if (loading.value) return;
  if (!conferenceId.value) {
    error.value = "页面信息不完整，请返回首页重新进入";
    reportFailure(null, error.value);
    return;
  }

  loading.value = true;
  clearFailure();
  error.value = "";
  try {
    const [detail, themeConfig] = await Promise.all([
      getConferenceDetail(conferenceId.value),
      getAppTheme("conference-detail").catch(() => ({ ...DEFAULT_THEME }))
    ]);
    conference.value = detail;
    theme.value = themeConfig;
    activeDetailSectionId.value = normalizeConferenceDetailSections(detail.contentJson).items.find((section) => section.enabled)?.id ?? "";
    selectedSkuId.value = firstAvailableSku(detail.skus)?.id ?? detail.skus[0]?.id ?? "";
    if (!isTimelinePreview.value) uni.setNavigationBarTitle({ title: detail.title || "会议详情" });
  } catch (err) {
    console.error("[CONFERENCE_DETAIL_LOAD_ERROR]", err);
    error.value = "会议详情加载失败，请稍后重试";
    reportFailure(err, error.value);
  } finally {
    loading.value = false;
  }
}

function retryDetail() {
  refreshNetwork();
  void loadDetail();
}

async function goRegisterFirst() {
  if (registrationAvailability.value === "ENDED") {
    uni.showToast({ title: "报名已截止", icon: "none" });
    return;
  }
  if (registrationAvailability.value === "NOT_STARTED") {
    await reserveAppointment();
    return;
  }
  if (!webRegistration && !await requireRegistrationLogin(() => void goRegisterFirst())) return;
  openTicketSelector();
}

function openTicketSelector() {
  if (offline.value || loading.value || error.value) {
    uni.showToast({ title: offline.value ? "请先连接网络" : "请先刷新会议信息", icon: "none" });
    return;
  }
  if (registrationAvailability.value === "ENDED") {
    uni.showToast({ title: "报名已截止", icon: "none" });
    return;
  }
  if (registrationAvailability.value === "NOT_STARTED") {
    void reserveAppointment();
    return;
  }
  const skus = registrationSkus.value;
  const selectedSku = skus.find((sku) => sku.id === selectedSkuId.value && remainingStock(sku) > 0);
  if (!selectedSku) selectedSkuId.value = firstAvailableSku(skus)?.id ?? "";
  if (!selectedSkuId.value) {
    uni.showToast({ title: "暂无可报名规格", icon: "none" });
    return;
  }
  ticketSheetVisible.value = true;
}

function selectSku(skuId: string) {
  selectedSkuId.value = skuId;
}

async function confirmTicketSelection() {
  if (offline.value) {
    uni.showToast({ title: "请先连接网络", icon: "none" });
    return;
  }
  const sku = registrationSkus.value.find((item) => item.id === selectedSkuId.value && remainingStock(item) > 0);
  if (!sku) {
    uni.showToast({ title: "暂无可报名规格", icon: "none" });
    return;
  }
  // #ifdef H5
  if (webRegistration) return continueInMiniProgram(sku.id);
  // #endif
  if (!await requireRegistrationLogin(() => void confirmTicketSelection())) return;
  ticketSheetVisible.value = false;
  const couponQuery = couponCode.value ? `&couponCode=${encodeURIComponent(couponCode.value)}` : "";
  uni.navigateTo({
    url: `/pages/registration/form?conferenceId=${encodeURIComponent(conferenceId.value)}&skuId=${encodeURIComponent(sku.id)}${couponQuery}`
  });
}

async function reserveAppointment() {
  if (!conferenceId.value) return;
  // #ifdef H5
  if (webRegistration) return continueInMiniProgram();
  // #endif
  try {
    if (!await requireRegistrationLogin(() => void reserveAppointment())) return;
    const result = await reserveConferenceAppointment(conferenceId.value);
    uni.showToast({ title: result.message || "预约成功", icon: "none" });
  } catch (err) {
    console.error("[CONFERENCE_APPOINTMENT_ERROR]", err);
    uni.showToast({ title: "预约失败，请稍后重试", icon: "none" });
  }
}

async function requireRegistrationLogin(retry: () => void): Promise<boolean> {
  if (registrationLoginLoading.value) return false;
  registrationLoginLoading.value = true;
  try {
    await ensureAuthenticatedUser();
    return true;
  } catch (error) {
    console.error("[REGISTRATION_LOGIN_ERROR]", error);
    uni.showModal({
      title: "需要微信登录",
      content: "登录后才能填写并提交报名信息。",
      confirmText: "重新登录",
      cancelText: "暂不报名",
      success: (result) => {
        if (result.confirm) retry();
      }
    });
    return false;
  } finally {
    registrationLoginLoading.value = false;
  }
}

async function handleDetailAction(block: ConferenceDetailContentBlock) {
  if (block.actionTargetType === "registration") {
    await goRegisterFirst();
    return;
  }
  if (block.actionTargetType === "phone") {
    if (!block.phone) return showMissingAction("联系电话未配置");
    uni.makePhoneCall({ phoneNumber: block.phone, fail: () => undefined });
    return;
  }
  if (block.actionTargetType === "copy") {
    if (!block.copyText) return showMissingAction("复制内容未配置");
    uni.setClipboardData({
      data: block.copyText,
      success: () => uni.showToast({ title: "内容已复制", icon: "none" }),
      fail: () => uni.showToast({ title: "复制失败", icon: "none" })
    });
    return;
  }
  if (block.actionTargetType === "external-h5") {
    if (!block.externalUrl) return showMissingAction("外部链接未配置");
    // #ifdef H5
    window.open(block.externalUrl, "_blank", "noopener,noreferrer");
    // #endif
    // #ifndef H5
    uni.setClipboardData({
      data: block.externalUrl,
      success: () => uni.showToast({ title: "链接已复制", icon: "none" })
    });
    // #endif
  }
}

function showMissingAction(title: string) {
  uni.showToast({ title, icon: "none" });
}

function remainingStock(sku: RegistrationSku): number {
  return remainingRegistrationStock(sku);
}

function firstAvailableSku(skus: RegistrationSku[]): RegistrationSku | null {
  return skus.find((item) => remainingStock(item) > 0) ?? null;
}

function getRegistrationAvailability(detail: ConferenceDetail | null): "OPEN" | "NOT_STARTED" | "ENDED" {
  if (!detail) return "OPEN";
  const now = Date.now();
  const registrationStart = parseDateTime(detail.registrationStartsAt || detail.startsAt);
  const registrationEnd = parseDateTime(detail.registrationEndsAt || detail.endsAt);
  if (Number.isFinite(registrationEnd) && now > registrationEnd) return "ENDED";
  if (Number.isFinite(registrationStart) && now < registrationStart) return "NOT_STARTED";
  return "OPEN";
}

function parseDateTime(value: string | null | undefined): number {
  const timestamp = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(timestamp) ? timestamp : Number.NaN;
}
</script>

<style scoped>
.page {
  position: relative;
  min-height: 100vh;
  padding: 0 0 calc(360rpx + env(safe-area-inset-bottom));
  overflow: visible;
  background: #f3f5f3;
  box-sizing: border-box;
}

.page.timeline-preview {
  padding-bottom: env(safe-area-inset-bottom);
}

/* #ifdef H5 */
.registration-code-mask {
  position: fixed; inset: 0; z-index: 100;
  display: grid; place-items: center; padding: 20px; background: rgba(13,22,35,.5);
}
.registration-code-panel {
  display: grid; justify-items: center; gap: 12px; width: min(100%, 340px);
  padding: 24px; box-sizing: border-box; text-align: center; background: white; border-radius: 16px;
  color: var(--cms-text, #17202f); font-size: 14px;
}
.registration-code-title { font-size: 19px; font-weight: 700; }
.registration-code-panel img { display: block; width: min(200px, 100%); height: auto; }
.registration-code-panel button { width: 100%; }
/* #endif */

.page-content {
  position: relative;
  z-index: 1;
}

.content {
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
}

.detail-section {
  margin: 0 30rpx 32rpx;
  overflow: hidden;
  border-radius: 26rpx;
  background: #fbfcfa;
  box-shadow: 0 12rpx 34rpx rgba(24, 39, 57, 0.07);
}

.detail-section-nav {
  width: 100%;
  border-bottom: 1px solid #e3e8e5;
  background: #f5f7f5;
  white-space: nowrap;
}

.detail-section-nav__inner {
  display: inline-flex;
  min-width: 100%;
  align-items: center;
  gap: 12rpx;
  padding: 18rpx 22rpx;
  box-sizing: border-box;
}

.detail-section-nav__item {
  width: auto;
  min-width: 150rpx;
  height: 62rpx;
  margin: 0;
  padding: 0 24rpx;
  border: 1px solid transparent;
  border-radius: 8rpx;
  background: transparent;
  color: #667085;
  font-size: 25rpx;
  font-weight: 800;
  line-height: 60rpx;
  white-space: nowrap;
}

.detail-section-nav__item::after {
  border: 0;
}

.detail-section-nav__item.is-active {
  border-color: #cad6db;
  background: #fbfcfa;
  color: #17324a;
}

.detail-section__header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  padding: 34rpx 32rpx 16rpx;
  box-sizing: border-box;
}

.detail-section__title,
.detail-section__subtitle {
  display: block;
}

.detail-section__title {
  color: #121d2f;
  font-size: 36rpx;
  font-weight: 900;
  line-height: 1.25;
}

.detail-section__title::after {
  display: block;
  width: 58rpx;
  height: 7rpx;
  margin-top: 14rpx;
  border-radius: 999px;
  background: #1d6fe8;
  content: "";
}

.detail-section__subtitle {
  margin-top: 10rpx;
  color: #8a93a2;
  font-size: 23rpx;
  line-height: 1.4;
}

.detail-section__empty {
  display: flex;
  min-height: 220rpx;
  align-items: center;
  justify-content: center;
  gap: 10rpx;
  color: #6f7a88;
  font-size: 26rpx;
}

@media (min-width: 760px) {
  .content {
    box-shadow: 0 20px 60px rgba(24, 39, 57, 0.1);
  }
}
</style>
