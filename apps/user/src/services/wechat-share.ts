import { ref } from "vue";
import { stringifyQuery } from "../utils/query";
import { detailImageUrl } from "./conference-contact";

// WeChat scene 1154 opens the shared page in its isolated, read-only viewer.
export const isTimelinePreview = ref(false);

export function buildTimelineShare(card: { title: string; imageUrl?: string }, publicParams: Record<string, unknown>) {
  const share = { title: card.title, query: stringifyQuery(publicParams) };
  const image = card.imageUrl?.trim();
  // WeChat supports PNG and JPEG thumbnails. Keep its default logo for other known formats.
  if (!image || /\.(?:webp|gif|svg|avif|bmp|heic)$/i.test(image.split(/[?#]/, 1)[0])) return share;
  return { ...share, imageUrl: detailImageUrl(image) };
}
