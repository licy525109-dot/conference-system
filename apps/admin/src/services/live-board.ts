import { API_BASE_URL } from "../config";
import { getAdminToken, toQuery } from "./api";

export interface BoardConference {
  id: string;
  title: string;
}

export const boardAreas = ["config", "timing", "notes"] as const;
export type BoardArea = typeof boardAreas[number];
export type BoardVersions = Record<`${BoardArea}Version`, number>;
export type BoardPermissions = Record<"direct" | "time" | "notes", boolean>;
export type BoardSnapshot = BoardVersions & Partial<Record<BoardArea, object | null>> & {
  serverTime: number;
  permissions: BoardPermissions;
};

export class BoardRequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

// Keep the HTTP status so loss of access, version conflicts and timeouts have different recovery paths.
async function request<T>(path: string, body?: object): Promise<T> {
  const token = getAdminToken();
  if (!token) throw new BoardRequestError(401, "请重新登录");
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), body || !path.includes("?") ? 30000 : 10000);
  try {
    const response = await fetch(`${API_BASE_URL}/admin/live-board${path}`, {
      method: body ? "PATCH" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body && { "Content-Type": "application/json" })
      },
      cache: "no-store",
      signal: controller.signal,
      body: body ? JSON.stringify(body) : undefined
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.code !== "OK" || result.data == null) {
      throw new BoardRequestError(response.status, result?.message || "未能同步现场看板");
    }
    return result.data;
  } finally {
    window.clearTimeout(timeout);
  }
}

export function listBoardConferences() {
  return request<BoardConference[]>("");
}

export function getBoardSnapshot(id: string, versions?: BoardVersions) {
  return request<BoardSnapshot>(`/${encodeURIComponent(id)}${versions ? toQuery(versions) : ""}`);
}

export function saveBoardArea(id: string, area: BoardArea, version: number, data: object) {
  return request<{ version: number; serverTime: number }>(`/${encodeURIComponent(id)}`, { area, version, data });
}
