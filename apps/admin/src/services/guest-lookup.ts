import type { GuestLookupDraft } from "@conference/shared";
import { API_BASE_URL } from "../config";
import { apiRequest } from "./api";

export interface LookupSummary {
  id: string;
  title: string;
  enabled: boolean;
  revision: number;
  publishedRevision: number | null;
  liveTitle: string | null;
  rowCount: number;
  publishedCount: number;
  publicPath: string;
  updatedAt: string;
}

export interface LookupDetail extends LookupSummary {
  draft: GuestLookupDraft;
}

const base = "/admin/guest-lookups";

export const guestLookups = {
  list: () => apiRequest<{ items: LookupSummary[] }>(base),
  detail: (id: string) => apiRequest<LookupDetail>(`${base}/${id}`),
  save: (event: LookupSummary | null, draft: GuestLookupDraft, publish: boolean) =>
    apiRequest<LookupDetail>(event ? `${base}/${event.id}` : base, {
      method: event ? "PATCH" : "POST", body: JSON.stringify({ revision: event?.revision, draft, publish })
    }),
  pause: (event: LookupSummary) => apiRequest<LookupDetail>(`${base}/${event.id}/pause`, {
    method: "POST", body: JSON.stringify({ revision: event.revision })
  }),
  link: (event: LookupSummary) => new URL(event.publicPath, new URL(API_BASE_URL, window.location.href)).href
};
