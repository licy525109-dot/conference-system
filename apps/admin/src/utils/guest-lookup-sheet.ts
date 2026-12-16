import { GUEST_LOOKUP_LIMITS } from "@conference/shared";
import { readExternalCheckinWorkbook } from "./external-checkin-sheet";

export interface LookupImportData {
  headers: string[];
  rows: string[][];
}

export const lookupTemplate = ["姓名", "核验码", "晚宴地点", "桌号", "角色", "议程", "温馨提示"];
export const lookupExample = [
  lookupTemplate,
  ["林知夏", "0318", "二层 · 云水厅", "08 桌", "分享嘉宾", "09:30  主题分享 · 一层主会场\n14:00  圆桌对谈 · 三层竹厅", "请在分享前 15 分钟到主会场试麦。"],
  ["陈思远", "0526", "二层 · 云水厅", "12 桌", "主持人", "14:00  圆桌对谈 · 三层竹厅", "主持稿请在会务台领取。"],
  ["苏晴", "0907", "二层 · 云水厅", "16 桌", "参会嘉宾", "09:00  开幕式 · 一层主会场", "晚宴 18:30 开始。"]
];

const { rows: maxRows, columns: maxColumns, header: maxHeader, cell: maxCell } = GUEST_LOOKUP_LIMITS;
const maxBytes = 10 * 1024 * 1024;

// A spreadsheet clipboard uses tab separators, but may wrap multiline fields
// in CSV-style quotes. Reject an unclosed field instead of swallowing later guests.
export function readLookupText(text: string, delimiter?: "," | "\t"): string[][] {
  if (text.length > maxBytes || new Blob([text]).size > maxBytes) throw new Error("粘贴内容不能超过 10 MB");
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const separator = delimiter ?? (source.trimStart().split("\n", 1)[0].includes("\t") ? "\t" : ",");
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false, closed = false;
  for (let i = 0; i <= source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === undefined) throw new Error(`第 ${rows.length + 1} 行有未闭合的引号，请检查跨行内容`);
      if (char !== '"') field += char;
      else if (source[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === separator || char === "\n" || char === undefined) {
      row.push(field);
      if (row.length > maxColumns) throw new Error(`第 ${rows.length + 1} 行超过 ${maxColumns} 列`);
      field = ""; closed = false;
      if (char !== separator) {
        // Ignore a final line break after the last record.
        if (char === undefined && row.length === 1 && !row[0]) break;
        rows.push(row);
        if (rows.length > maxRows + 1) throw new Error(`含表头最多 ${maxRows + 1} 行`);
        row = [];
      }
    } else if (closed) {
      if (char.trim()) throw new Error(`第 ${rows.length + 1} 行引号后的分隔符有误`);
    } else if (char === '"' && field === "") quoted = true;
    else field += char;
    if (field.length > maxCell) throw new Error(`第 ${rows.length + 1} 行第 ${row.length + 1} 列超过 ${maxCell} 字`);
  }
  return rows;
}

export async function readLookupWorkbook(file: File) {
  if (file.size > maxBytes) throw new Error("名单文件不能超过 10 MB");
  if (/\.xlsx?$/i.test(file.name)) return readExternalCheckinWorkbook(file);
  if (!/\.(csv|tsv)$/i.test(file.name)) throw new Error("请选择 Excel、CSV 或 TSV 文件");
  const bytes = await file.arrayBuffer();
  let text: string;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { text = new TextDecoder("gb18030", { fatal: true }).decode(bytes); }
  return [{ name: file.name, rows: readLookupText(text, /\.tsv$/i.test(file.name) ? "\t" : ",") }];
}

export function prepareLookupSheet(sheet: string[][]): LookupImportData {
  const rows: string[][] = [], headers: string[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of sheet.entries()) {
    const cells = raw.map(value => value.replace(/\r\n?/g, "\n").trim());
    while (cells.length && !cells.at(-1)) cells.pop();
    if (!cells.length) continue;
    if (cells.length > maxColumns) throw new Error(`第 ${index + 1} 行超过 ${maxColumns} 列`);
    if (cells.some(value => value.includes("\0"))) throw new Error(`第 ${index + 1} 行包含无效字符，请另存为 Excel 或 UTF-8 文件`);
    if (!headers.length) {
      if (cells.length < 2) throw new Error("首行至少需有姓名和一项会务信息的列名，请连同表头一起复制");
      for (const [column, label] of cells.entries()) {
        if (!label) throw new Error(`第 ${column + 1} 列缺少表头，请补上列名`);
        if (label.length > maxHeader) throw new Error(`第 ${column + 1} 列的表头超过 ${maxHeader} 字`);
        const key = label.normalize("NFKC").toLowerCase();
        if (seen.has(key)) throw new Error(`“${label}”列名重复，请为每列设置不同的名称`);
        seen.add(key);
        headers.push(label);
      }
      continue;
    }
    if (cells.length > headers.length) throw new Error(`第 ${index + 1} 行的列数多于表头，请检查列名或分隔符`);
    if (rows.length >= maxRows) throw new Error(`每份名单最多 ${maxRows} 人`);
    const long = cells.findIndex(value => value.length > maxCell);
    if (long >= 0) throw new Error(`第 ${index + 1} 行“${headers[long]}”超过 ${maxCell} 字`);
    rows.push(headers.map((_, i) => cells[i] ?? ""));
  }
  if (!rows.length) throw new Error("请提供包含表头和至少一位嘉宾的名单");
  const data = { headers, rows };
  if (new Blob([JSON.stringify(data)]).size > GUEST_LOOKUP_LIMITS.bytes) throw new Error("名单内容已超过草稿的 4 MB 上限，请精简字段或减少人数");
  return data;
}
