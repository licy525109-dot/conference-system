import { API_BASE_URL, PAYMENT_MODE } from "@/config/app";
import { stringifyQuery } from "@/utils/query";
import { ApiRequestError, request } from "./request";

export function usesWebRegistrationHandoff(): boolean {
  // #ifdef H5
  return PAYMENT_MODE === "real";
  // #endif
  return false;
}

// #ifdef H5
export async function openWebRegistration(id: string, skuId: string, couponCode: string): Promise<string | undefined> {
  const base = `/conferences/${encodeURIComponent(id)}`;
  const params = { skuId, couponCode };
  const codeUrl = `${API_BASE_URL}${base}/registration-code?${stringifyQuery(params)}`;
  if (!/Android|iPhone|iPad|iPod|Mobile|MicroMessenger/i.test(navigator.userAgent) && navigator.maxTouchPoints < 2) return codeUrl;
  try {
    const result = await request<{ url: string }>(base + "/registration-link", { method: "POST", data: params, auth: false });
    const url = new URL(result.url);
    if (url.protocol !== "https:" || !["wxaurl.cn", "wxmpurl.cn"].includes(url.hostname) || url.username || url.password) return codeUrl;
    window.location.assign(url.href);
  } catch (error) {
    if (error instanceof ApiRequestError && (error.statusCode === 400 || error.statusCode === 404)) throw error;
    return codeUrl;
  }
}
// #endif
