import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";

type Obj = Record<string, unknown>;
type Grants = { direct: boolean; time: boolean; notes: boolean; ppt: boolean };
export type SlideInput = { sid: string; itemId: string; page: number; total: number };
type Config = Prisma.InputJsonObject & { roleVisible: boolean[] };
type Payload = { version: number } & (
  { area: "config"; data: Config } |
  { area: "slides"; data: SlideInput } |
  { area: "timing" | "notes"; data: Prisma.InputJsonObject }
);

function check(value: unknown, message = "看板数据格式无效"): asserts value {
  if (!value) throw new BadRequestException(message);
}
function object(x: unknown): asserts x is Obj {
  check(x !== null && typeof x === "object" && !Array.isArray(x)
    && [Object.prototype, null].includes(Object.getPrototypeOf(x)));
}
function cleanTree(value: unknown, depth = 0) {
  check(depth <= 14, "看板数据层级过多");
  if (typeof value === "string") check(!value.includes("\0"));
  if (Array.isArray(value)) {
    value.forEach(v => cleanTree(v, depth + 1));
  } else if (typeof value === "object" && value) {
    object(value);
    for (const [k, v] of Object.entries(value)) {
      check(!Object.hasOwn(Object.prototype, k) && k !== "prototype" && !k.includes("\0"), "字段名无效");
      cleanTree(v, depth + 1);
    }
  }
}
const integer = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi;
const validDate = (v: unknown) => typeof v === "string" && /^\d{4}-\d\d-\d\d$/.test(v)
  && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const text = (v: unknown) => typeof v === "string" && !!v.trim();
function id(v: unknown): asserts v is string {
  check(typeof v === "string" && /^[a-zA-Z0-9-]{1,100}$/.test(v)
    && v !== "prototype" && !Object.hasOwn(Object.prototype, v), "看板编号无效");
}
function image(v: unknown) {
  check(typeof v === "string", "图片格式无效");
  if (!v) return;
  const parts = /^data:image\/(jpeg|png|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(v);
  check(parts && parts[2].length % 4 === 0, "只支持内嵌的 JPG、PNG、WebP 或 GIF 图片");
  const b = Buffer.from(parts[2].slice(0, 16), "base64");
  check(parts[1] === "jpeg" ? b[0] === 255 && b[1] === 216 && b[2] === 255 :
    parts[1] === "png" ? b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" :
    parts[1] === "webp" ? b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" :
    ["GIF87a", "GIF89a"].includes(b.toString("latin1", 0, 6)), "图片与声明的格式不符");
}

function validateConfig(c: Obj) {
  check(Buffer.byteLength(JSON.stringify(c)) <= 7_500_000, "看板配置超过 7.5 MB，请减少图片后重试");
  check(text(c.name) && ["name", "tag", "city", "early", "due", "over", "cue"].every(k => typeof c[k] === "string")
    && ["early", "due", "over"].every(k => text(c[k])), "请补全会议名称和提示语");
  check(["brand", "accent"].every(k => typeof c[k] === "string" && /^#[0-9a-f]{6}$/i.test(c[k] as string))
    && ["dark", "art", "photos"].every(k => typeof c[k] === "boolean")
    && integer(c.scale, 85, 130) && integer(c.artOpacity, 0, 100), "看板样式无效");
  check(Array.isArray(c.roles) && [4, 5].includes(c.roles.length) && c.roles.every(text)
    && Array.isArray(c.roleVisible) && c.roleVisible.length === c.roles.length && c.roleVisible.every(x => typeof x === "boolean"), "岗位设置无效");
  if (c.frameRoles !== undefined) check(Array.isArray(c.frameRoles) && c.frameRoles.length === 5
    && c.frameRoles.every(x => typeof x === "boolean"), "PPT 画面岗位设置无效");
  check(Array.isArray(c.alerts) && c.alerts.every(x => integer(x, 1, 720)) && integer(c.hold, 1, 60), "计时提醒无效");
  if (c.logo !== "none") image(c.logo);
  image(c.back);
  if (c.assets !== undefined) {
    object(c.assets);
    const assets = c.assets;
    for (const k of ["logo", "cover", "heart"]) image(assets[k]);
    object(assets.portraits);
    Object.values(assets.portraits).forEach(image);
  }
  check(Array.isArray(c.sessions) && c.sessions.length > 0 && c.sessions.length <= 500, "场次列表无效");
  const ids = new Set<string>();
  function unique(v: unknown) {
    id(v);
    check(!ids.has(v), "场次或环节编号重复");
    ids.add(v);
  }
  for (const s of c.sessions) {
    object(s);
    unique(s.id);
    if (s.alerts !== undefined) {
      check(Array.isArray(s.alerts) && s.alerts.length > 0 && s.alerts.every(x => integer(x, 1, 720)), "场次计时提醒无效");
    }
    check(text(s.name) && validDate(s.date) && typeof s.venue === "string" && Array.isArray(s.items) && s.items.length, "场次信息无效");
    let lastEnd = "";
    for (const item of s.items) {
      object(item);
      unique(item.id);
      check(text(item.title) && text(item.type) && typeof item.ppt === "boolean" && typeof item.count === "boolean"
        && (item.remind === undefined || typeof item.remind === "boolean")
        && ["speaker", "bio", "note", "src", "script"].every(k => item[k] === undefined || typeof item[k] === "string"), "环节信息无效");
      const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
      check(typeof item.start === "string" && typeof item.end === "string" && hhmm.test(item.start) && hhmm.test(item.end)
        && item.start < item.end && item.start >= lastEnd, "同一场次的时间有误或重叠");
      lastEnd = item.end;
      if (item.photo !== undefined && item.photo !== "none") image(item.photo);
      if (item.pages !== undefined) check(integer(item.pages, 0, 9999), "PPT 页数无效");
    }
  }
}

function validateClock(v: Obj) {
  id(v.id);
  check(typeof v.tick === "number" && Number.isFinite(v.tick) && v.tick >= 0 && v.tick <= 8640000000000000
    && integer(v.spent, 0, 2147483647) && (v.started === null || integer(v.started, 0, 2147483647))
    && (v.target == null || integer(v.target, 1, 86400)), "计时状态无效");
  if (v.runId != null) check(typeof v.runId === "string" && v.runId.length <= 120);
  if (v.origin != null) check(integer(v.origin, 0, 8640000000000));
  for (const k of ["finishedAt", "pausedAt", "readyAt", "breakSec"]) {
    if (v[k] != null) check(integer(v[k], 0, 2147483647));
  }
}
function validateTiming(data: Obj) {
  check(Object.keys(data).every(k => k === "sid" || k === "live"), "计时仅允许保存现场进度");
  id(data.sid);
  object(data.live);
  for (const [key, v] of Object.entries(data.live)) {
    id(key);
    object(v);
    validateClock(v);
    check(integer(v.extra, -86400, 86400) && typeof v.done === "boolean");
    if (v.handoff != null) {
      object(v.handoff);
      validateClock(v.handoff);
    }
    object(v.ppt);
    object(v.prep);
    for (const [k, page] of Object.entries(v.ppt)) {
      id(k);
      check(integer(page, 1, 9999));
    }
    for (const [k, p] of Object.entries(v.prep)) {
      id(k);
      object(p);
      check(Object.values(p).every(x => typeof x === "boolean"));
    }
    if (v.records !== undefined) {
      check(Array.isArray(v.records));
      for (const rec of v.records) {
        object(rec);
        id(rec.id);
        check(validDate(rec.date) && typeof rec.speaker === "string" && typeof rec.title === "string"
          && ["planned", "length", "target", "start", "end", "elapsed"].every(k => integer(rec[k], 0, 2147483647)), "计时记录无效");
      }
    }
  }
}

export function validatePatch(body: unknown, grant: Grants): Payload {
  object(body);
  const { area, version, data } = body;
  check(area === "config" || area === "timing" || area === "notes" || area === "slides", "未知看板区域");
  const allowed = { config: grant.direct, timing: grant.time, notes: grant.notes, slides: grant.ppt || grant.time };
  if (!allowed[area]) {
    throw new ForbiddenException("当前账号无权修改该看板内容");
  }
  check(integer(version, 0, 2147483646), "看板版本号无效");
  object(data);
  cleanTree(data);
  if (area === "slides") {
    check(Object.keys(body).length === 3 && Object.keys(data).length === 4, "PPT 仅允许提交当前环节和页码");
    id(data.sid);
    id(data.itemId);
    check(integer(data.total, 1, 9999) && integer(data.page, 1, data.total as number), "页码需满足 1 ≤ 当前页 ≤ 总页数 ≤ 9999");
  } else if (area === "config") validateConfig(data);
  else if (area === "timing") validateTiming(data);
  else {
    for (const [k, v] of Object.entries(data)) {
      id(k);
      object(v);
      check(typeof v.draft === "string" && typeof v.original === "string" && typeof v.ok === "boolean", "金句草稿无效");
    }
  }
  return { area, version, data } as Payload;
}
