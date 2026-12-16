export const GUEST_LOOKUP_LIMITS = { rows: 5000, columns: 40, header: 40, cell: 2000, bytes: 4 * 1024 * 1024 } as const;

export const GUEST_LOOKUP_IMAGE_LIMITS = {
  cover: { bytes: 400 * 1024, side: 2048 },
  logo: { bytes: 80 * 1024, side: 1024 }
} as const;

export type GuestLookupAppearance = {
  cover: string;
  logo: string;
  primary: string;
  accent: string;
  background: string;
  ink: string;
  buttonText: string;
  eyebrow: string;
  footer: string;
  layout: "artwork" | "banner" | "classic";
  font: "song" | "sans";
  align: "left" | "center";
  radius: number;
};

export interface GuestLookupMeta {
  title: string;
  description: string;
  theme: "jade" | "blue" | "wine";
  requireCode: boolean;
  codeLabel: string;
  version: number;
  appearance?: GuestLookupAppearance;
}

export function defaultGuestLookupAppearance(theme: GuestLookupMeta["theme"]): GuestLookupAppearance {
  const palette = {
    jade: { primary: "#086357", ink: "#112c3c" },
    blue: { primary: "#24578b", ink: "#112948" },
    wine: { primary: "#853149", ink: "#3e1c2a" }
  };
  return {
    ...palette[theme], accent: "#efdbaf", background: "#f8f7f2", cover: "", logo: "",
    buttonText: "查询我的安排", eyebrow: "嘉宾现场查询", footer: "",
    layout: "classic", font: "song", align: "left", radius: 18
  };
}

export interface GuestLookupField {
  column: number;
  label: string;
  kind: "normal" | "highlight" | "agenda";
}

export interface GuestLookupDraft extends Omit<GuestLookupMeta, "version"> {
  headers: string[];
  nameColumn: number;
  codeColumn: number;
  fields: GuestLookupField[];
  rows: string[][];
}

export interface GuestLookupResult {
  name: string;
  items: (Omit<GuestLookupField, "column"> & { value: string })[];
}

export function guestLookupMeta(draft: GuestLookupDraft, version: number): GuestLookupMeta {
  const { title, description, theme, requireCode, codeLabel, appearance } = draft;
  return { title, description, theme, requireCode, codeLabel, version, ...(appearance && { appearance: { ...appearance } }) };
}

export function guestLookupResult(draft: GuestLookupDraft, row: string[]): GuestLookupResult {
  return {
    name: row[draft.nameColumn]?.trim() || "",
    items: draft.fields.flatMap(({ column, label, kind }) => {
      const value = row[column]?.trim();
      if (!value || column === draft.nameColumn || column === draft.codeColumn) return [];
      return [{ label, kind, value }];
    })
  };
}

export function guestLookupKey(value: string) {
  return value.normalize("NFKC").trim();
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("查询页配置无效");
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number, label: string, optional = false): string {
  if (typeof value !== "string" || (!optional && !value.trim()) || value.length > max || value.includes("\0")) {
    throw new Error(`${label}需为${optional ? "0" : "1"}–${max} 个字符`);
  }
  return value.trim();
}

function lookupImage(value: unknown, slot: keyof typeof GUEST_LOOKUP_IMAGE_LIMITS) {
  if (value === "") return "";
  const label = slot === "cover" ? "封面" : "Logo";
  const max = GUEST_LOOKUP_IMAGE_LIMITS[slot].bytes;
  const match = typeof value === "string" && /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[1].length % 4 !== 0) throw new Error(`${label}仅支持 JPG 或 PNG 图片`);
  const body = match[1];
  const bytes = body.length / 4 * 3 - (body.endsWith("==") ? 2 : body.endsWith("=") ? 1 : 0);
  if (bytes > max) throw new Error(`${label}请压缩至 ${max / 1024} KB 以内`);
  return match[0];
}

export function parseGuestLookupAppearance(input: unknown): GuestLookupAppearance {
  const data = object(input);
  const { layout, font, align, radius } = data;
  if (layout !== "artwork" && layout !== "banner" && layout !== "classic") throw new Error("请选择有效的页面布局");
  if (font !== "song" && font !== "sans") throw new Error("请选择有效的字体");
  if (align !== "left" && align !== "center") throw new Error("请选择有效的对齐方式");
  if (typeof radius !== "number" || !Number.isInteger(radius) || radius < 0 || radius > 32) throw new Error("圆角需为 0–32 的整数");
  function color(value: unknown) {
    if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error("颜色需使用 # 开头的六位色值");
    return value;
  }
  const cover = lookupImage(data.cover, "cover");
  if (layout === "artwork" && !cover) throw new Error("请为海报布局上传封面图片");
  return {
    cover, logo: lookupImage(data.logo, "logo"), layout, font, align, radius,
    primary: color(data.primary), accent: color(data.accent), background: color(data.background), ink: color(data.ink),
    buttonText: text(data.buttonText, 20, "查询按钮文案"), eyebrow: text(data.eyebrow, 40, "页眉", true),
    footer: text(data.footer, 120, "页脚", true)
  };
}

export function parseGuestLookupDraft(input: unknown): GuestLookupDraft {
  const data = object(input);
  const { rows: maxRows, columns, cell, header, bytes } = GUEST_LOOKUP_LIMITS;
  if (typeof data.theme !== "string" || !["jade", "blue", "wine"].includes(data.theme) || typeof data.requireCode !== "boolean") {
    throw new Error("请选择页面主题和核验方式");
  }
  if (!Array.isArray(data.headers) || !data.headers.length || data.headers.length > columns) throw new Error("请先导入 1–40 列的名单");
  const headers = data.headers.map((item, index) => text(item, header, `第 ${index + 1} 列表头`));
  if (new Set(headers.map(guestLookupKey)).size !== headers.length) throw new Error("表头重复，请调整列名");
  function index(value: unknown) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value >= headers.length) throw new Error("请选择有效的名单列");
    return value;
  }
  const nameColumn = index(data.nameColumn);
  const codeColumn = data.codeColumn === -1 ? -1 : index(data.codeColumn);
  if (nameColumn === codeColumn) throw new Error("姓名和核验码需要使用不同列");
  if (!Array.isArray(data.fields) || data.fields.length > headers.length) throw new Error("展示列配置无效");
  const selected = new Set([nameColumn, codeColumn]);
  const fields = data.fields.map((item): GuestLookupField => {
    const field = object(item), column = index(field.column);
    if (selected.has(column)) throw new Error("展示列不能重复或包含姓名、核验码");
    selected.add(column);
    if (field.kind !== "normal" && field.kind !== "highlight" && field.kind !== "agenda") throw new Error("展示样式无效");
    return { column, label: text(field.label, header, "展示标题"), kind: field.kind };
  });
  if (!Array.isArray(data.rows) || !data.rows.length || data.rows.length > maxRows) throw new Error("请导入 1–5000 行名单");
  const rows = data.rows.map((row, i) => {
    if (!Array.isArray(row) || row.length !== headers.length) throw new Error(`第 ${i + 2} 行与表头列数不一致`);
    return row.map((v, j) => text(v, cell, `第 ${i + 2} 行第 ${j + 1} 列`, true));
  });
  const draft: GuestLookupDraft = {
    title: text(data.title, 120, "页面标题"), description: text(data.description, 500, "查询说明", true),
    theme: data.theme as GuestLookupMeta["theme"], requireCode: data.requireCode, codeLabel: text(data.codeLabel, 40, "核验提示"),
    headers, nameColumn, codeColumn, rows, fields
  };
  if (new TextEncoder().encode(JSON.stringify(draft)).length > bytes) throw new Error("名单内容超过 4 MB，请移除不需要的列");
  // The roster and each image have separate limits within the admin endpoint's 5 MiB envelope.
  if (data.appearance !== undefined) draft.appearance = parseGuestLookupAppearance(data.appearance);
  return draft;
}

// Errors are reported using spreadsheet row numbers. Incomplete data can still be saved as a draft.
export function reviewGuestLookup(draft: GuestLookupDraft) {
  const counts = new Map<string, number>();
  const names = draft.rows.map(row => guestLookupKey(row[draft.nameColumn] || ""));
  names.forEach(name => counts.set(name, (counts.get(name) || 0) + 1));
  const repeated = new Set([...counts].filter(([name, count]) => name && count > 1).map(([name]) => name));
  const errors: string[] = [];
  if (!draft.fields.length) errors.push("请至少选择一个展示字段");
  if ((draft.requireCode || repeated.size) && draft.codeColumn < 0) {
    errors.push(draft.requireCode ? "全员核验需要选择核验列" : "存在同名嘉宾，请选择核验列区分");
  }
  const identities = new Map<string, number>();
  draft.rows.forEach((row, i) => {
    const name = names[i], line = i + 2;
    if (!name || row[draft.nameColumn].length > 80 || /[\r\n\t]/.test(name)) errors.push(`第 ${line} 行的姓名需为 1–80 个字符`);
    if (name && (draft.requireCode || repeated.has(name)) && draft.codeColumn >= 0) {
      const raw = row[draft.codeColumn], code = guestLookupKey(raw);
      const key = JSON.stringify([name, code]);
      const first = identities.get(key);
      if (!code || raw.length > 64 || /[\r\n\t]/.test(code)) errors.push(`第 ${line} 行的核验码需为 1–64 个字符`);
      else if (first) errors.push(`第 ${first}、${line} 行姓名与核验码相同，请区分或合并议程`);
      else identities.set(key, line);
    }
    if (draft.fields.length && !draft.fields.some(field => row[field.column]?.trim())) errors.push(`第 ${line} 行没有可展示的信息`);
  });
  return { errors, repeated };
}
