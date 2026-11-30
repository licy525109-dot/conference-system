import { API_BASE_URL } from "@/config/app";
import type { DetailContactAction } from "@/utils/conferenceDetailActions";

export function performContactAction(action: DetailContactAction) {
  if (action.kind === "phone") {
    uni.makePhoneCall({
      phoneNumber: action.value.replace(/[\s()-]/g, ""),
      fail: (error) => {
        if (!/cancel/i.test(error.errMsg || "")) uni.showToast({ title: "无法打开拨号，请检查设备", icon: "none" });
      }
    });
    return;
  }
  uni.setClipboardData({
    data: action.value,
    showToast: false,
    success: () => uni.showToast({ title: "微信号已复制，可到微信添加朋友", icon: "none" }),
    fail: () => uni.showToast({ title: "复制失败，请长按微信号复制", icon: "none" })
  });
}

export function detailImageUrl(src: string) {
  if (src.startsWith("//")) return "https:" + src;
  if (src.startsWith("/") && !src.startsWith("/static/")) return API_BASE_URL.replace(/\/api\/?$/, "") + src;
  return src;
}

export function previewDetailImage(src: string) {
  const url = detailImageUrl(src);
  uni.previewImage({
    urls: [url],
    current: url,
    fail: () => uni.showToast({ title: "图片预览失败，请稍后重试", icon: "none" })
  });
}

export function wechatQrHint() {
  // #ifdef H5
  if (!/MicroMessenger/i.test(navigator.userAgent)) return "点击放大，用微信扫一扫";
  // #endif
  return "长按二维码，查看微信识别选项";
}
