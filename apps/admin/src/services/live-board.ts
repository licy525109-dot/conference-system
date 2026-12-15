import { API_BASE_URL } from "../config";
import { getAdminToken, toQuery } from "./api";

export interface BoardConference {
  id: string;
  title: string;
}

export const boardAreas = ["config", "timing", "notes", "slides"] as const;
export type BoardArea = typeof boardAreas[number];
export type BoardVersions = Record<`${BoardArea}Version`, number>;
export type BoardPermissions = Record<"direct" | "time" | "notes" | "ppt", boolean> & { host?: boolean };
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
async function request<T>(path: string, body?: object, method: "GET" | "PATCH" | "POST" = body ? "PATCH" : "GET",
  timeoutMs = body || !path.includes("?") ? 30000 : 10000): Promise<T> {
  const token = getAdminToken();
  if (!token) throw new BoardRequestError(401, "请重新登录");
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API_BASE_URL}/admin/live-board${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body && { "Content-Type": "application/json" })
      },
      cache: "no-store",
      keepalive: path.endsWith("/wps/close"),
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

export function requestHostDesk(id: string, action: string, body: object) {
  if (!["access", "read", "save", "deck", "page", "ai"].includes(action)) throw new BoardRequestError(400, "操作无效");
  return request<Record<string, unknown>>(`/${encodeURIComponent(id)}/host/${action}`, body, "POST",
    action === "ai" ? 65000 : action === "read" || action === "access" ? 9000 : 30000);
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

export function createExternalBoard(title: string, config?: object) {
  return request<BoardConference>("/external", { title, config }, "POST");
}

export interface WpsTarget {
  role: number;
  frameAllowed: boolean;
  frameAudience: string[];
  sid: string;
  itemId: string;
  title: string;
  speaker: string;
  ppt: boolean;
  basePages: number;
  page: number;
  total: number;
  revision: number;
}

export interface SlideFrame {
  frameId: string;
  image: string;
  page: number;
  total: number;
  sid: string;
  itemId: string;
}

export interface WpsStatus {
  frameId?: string;
  image?: string;
  status: "waiting" | "connected" | "stale";
  page: number;
  total: number;
  deck: string;
  seq: number;
}

export function createWpsPair(id: string) {
  return request<{ key: string; code: string; expiresIn: number }>(`/${encodeURIComponent(id)}/wps/create`, {}, "POST", 10000);
}

export function readWpsPair(id: string, key: string, known?: string) {
  return request<WpsStatus>(`/${encodeURIComponent(id)}/wps/read`, { key, known }, "POST", 4500);
}

export function shareWpsFrame(id: string, key: string, frameId: string, target: WpsTarget, version: number) {
  return request<{ shared: boolean }>(`/${encodeURIComponent(id)}/wps/share`, {
    key, frameId, sid: target.sid, itemId: target.itemId, version
  }, "POST", 4000);
}

export function viewWpsFrame(id: string, role: number, known: string) {
  return request<Partial<SlideFrame>>(`/${encodeURIComponent(id)}/wps/view`, { role, known }, "POST", 4000);
}

export function closeWpsPair(id: string, key: string) {
  return request<{ closed: true }>(`/${encodeURIComponent(id)}/wps/close`, { key }, "POST", 4500);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function describeBoardConfig(config: unknown) {
  if (!isObject(config) || typeof config.name !== "string" || !config.name.trim()) {
    throw new Error("配置缺少会议名称。");
  }
  if (!Array.isArray(config.sessions) || !config.sessions.length || config.sessions.length > 500) {
    throw new Error("请检查配置中的场次列表。");
  }
  const portraits = isObject(config.assets) ? config.assets.portraits : undefined;
  const pictures = new Set<string>();
  function addPhoto(value: unknown) {
    if (!value || value === "none") return;
    if (typeof value !== "string" || !value.startsWith("data:image/")) throw new Error("配置中的嘉宾照片无效。");
    pictures.add(value);
  }
  if (isObject(portraits)) Object.values(portraits).forEach(addPhoto);
  let count = 0;
  for (const session of config.sessions) {
    if (!isObject(session) || !Array.isArray(session.items) || !session.items.length) {
      throw new Error("每个场次都需要至少一个环节。");
    }
    for (const item of session.items) {
      if (!isObject(item) || typeof item.title !== "string" || !item.title.trim()) {
        throw new Error("请检查配置中的环节标题。");
      }
      addPhoto(item.photo);
      count++;
    }
  }
  const name = config.name.trim();
  const counts = `${config.sessions.length} 个场次 · ${count} 个环节 · ${pictures.size} 张照片`;
  return { name, counts, summary: name + " · " + counts, config };
}

export async function readBoardConfig(file: File) {
  if (!/\.json$/i.test(file.name)) throw new Error("请选择从看板导出的 JSON 文件。");
  if (file.size > 8_000_000) throw new Error("文件超过 8 MB，请减少图片后重试。");
  const input: unknown = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
  if (!isObject(input) || input.version !== 1 || !isObject(input.cfg)) {
    throw new Error("无法识别配置，请选择从看板导出的版本 1 JSON 文件。");
  }
  if (new Blob([JSON.stringify(input.cfg)]).size > 7_500_000) throw new Error("配置超过 7.5 MB，请减少图片后重试。");
  return describeBoardConfig(input.cfg);
}
