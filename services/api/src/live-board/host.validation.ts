import { BadRequestException } from "@nestjs/common";

type Obj = Record<string, unknown>;
export type Target = { sid: string; itemId: string; speaker: string; title: string };
export type Round = { label: string; presenter: string; recipients: string; note: string };
export type Script = { script: string; summary: string; rounds: Round[] };
export type HostDoc = Script & { history: { at: number; script: string }[] };
export type Page = { image: string; text: string };
export type Draft = { type: "summary" | "script"; script: string; summary: string; context: string; next?: Target };
type Request = Target & (
  { action: "read"; version: number; deckVersion: number } |
  { action: "save"; version: number; doc: Script } |
  { action: "deck"; deckVersion: number; name: string; pages: Page[] } |
  { action: "page"; deckVersion: number; page: number } |
  { action: "ai"; draft: Draft }
);

function check(v: unknown, message = "主持区参数无效"): asserts v {
  if (!v) throw new BadRequestException(message);
}
function object(v: unknown): asserts v is Obj {
  check(v && typeof v === "object" && !Array.isArray(v));
}
function str(v: unknown, limit: number, field: string) {
  check(typeof v === "string" && v.length <= limit && !/[\u0000\uD800-\uDFFF]/u.test(v),
    field + "格式错误或超过 " + limit + " 字");
  return v;
}
function target(body: unknown): Target {
  object(body);
  const { sid, itemId } = body;
  const id = (x: unknown): x is string => typeof x === "string" && /^[a-zA-Z0-9-]{1,100}$/.test(x);
  check(id(sid) && id(itemId), "请选择有效环节");
  return { sid, itemId, title: str(body.title, 4000, "标题"), speaker: str(body.speaker, 2000, "嘉宾") };
}
function version(v: unknown, optional = false) {
  if (optional && v === undefined) return -1;
  check(typeof v === "number" && Number.isInteger(v) && v >= (optional ? -1 : 0) && v < 2147483647, "版本无效，请重新读取");
  return v;
}
function round(v: unknown): Round {
  object(v);
  return {
    label: str(v.label, 100, "轮次"), presenter: str(v.presenter, 500, "颁授人"),
    recipients: str(v.recipients, 5000, "上台名单"), note: str(v.note, 1000, "提示")
  };
}
function page(v: unknown): Page {
  object(v);
  const text = str(v.text, 3000, "页面文字");
  const image = str(v.image, 180000, "缩略图");
  if (image) {
    const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
    check(match && match[1].length % 4 === 0 && match[1].startsWith("/9j/"), "仅支持 JPEG 缩略图");
  } else check(text.trim(), "每页需要图片或文字");
  return { text, image };
}

export function hostRequest(action: string, body: unknown): Request {
  object(body);
  const t = target(body);
  if (action === "read") return {
    ...t, action, version: version(body.version, true), deckVersion: version(body.deckVersion, true)
  };
  if (action === "save") {
    check(Array.isArray(body.rounds) && body.rounds.length <= 40, "最多可编排 40 轮");
    return { ...t, action, version: version(body.version), doc: {
      script: str(body.script, 12000, "主持词"), summary: str(body.summary, 8000, "概要"), rounds: body.rounds.map(round)
    } };
  }
  if (action === "deck") {
    const name = str(body.name, 160, "参考文件名").trim();
    check(Array.isArray(body.pages) && body.pages.length <= 300 && !!body.pages.length === !!name,
      "请检查参考文件名及页数，最多 300 页");
    check(Buffer.byteLength(JSON.stringify(body)) <= 7000000, "参考稿超过 7 MB，请压缩后重试");
    return { ...t, action, deckVersion: version(body.deckVersion), name, pages: body.pages.map(page) };
  }
  if (action === "page") {
    const p = body.page;
    check(typeof p === "number" && Number.isInteger(p) && p >= 1 && p <= 300, "页码无效");
    return { ...t, action, deckVersion: version(body.deckVersion), page: p };
  }
  if (action === "ai") {
    check(body.confirmed === true, "生成前请确认发送材料");
    check(body.type === "script" || body.type === "summary", "请选择生成内容");
    return { ...t, action, draft: {
      type: body.type, next: body.next == null ? undefined : target(body.next),
      script: str(body.script ?? "", 12000, "主持词"), summary: str(body.summary ?? "", 8000, "概要"),
      context: str(body.context ?? "", 4000, "会议背景")
    } };
  }
  throw new BadRequestException("未知主持区操作");
}
