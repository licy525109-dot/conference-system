import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  defaultGuestLookupAppearance, guestLookupKey, guestLookupMeta, guestLookupResult,
  parseGuestLookupAppearance, parseGuestLookupDraft, reviewGuestLookup,
  type GuestLookupDraft
} from "./guest-lookup";

const row = (name: string, code = "") => ["09:00 开场\n14:30 对谈", code, name, "007", "仅供会务", ""];
const draft: GuestLookupDraft = {
  title: "嘉宾现场查询", description: "请输入报名时的姓名", theme: "jade", requireCode: false, codeLabel: "嘉宾编号",
  headers: ["议程", "编号", "姓名", "桌号", "内部信息", "角色"], nameColumn: 2, codeColumn: 1,
  fields: [
    { column: 3, kind: "highlight", label: "您的桌号" },
    { column: 5, kind: "normal", label: "现场角色" },
    { column: 0, kind: "agenda", label: "您的议程" }
  ],
  rows: [row("测试甲", "001"), row("测试乙")]
};

const review = (change: Partial<GuestLookupDraft>) => reviewGuestLookup(parseGuestLookupDraft({ ...draft, ...change }));

describe("guest lookup page appearance", () => {
  const defaults = defaultGuestLookupAppearance("jade");
  const custom = (changes: Record<string, unknown>) => parseGuestLookupAppearance({ ...defaults, ...changes });

  it("keeps legacy pages unchanged and provides independent classic defaults for each theme", () => {
    assert.ok(!("appearance" in parseGuestLookupDraft(draft)));
    assert.ok(!("appearance" in guestLookupMeta(draft, 1)));
    const colors = new Set<string>();
    for (const theme of ["jade", "blue", "wine"] as const) {
      const preset = defaultGuestLookupAppearance(theme);
      assert.equal(preset.layout, "classic");
      assert.equal(preset.eyebrow, "嘉宾现场查询");
      assert.equal(preset.buttonText, "查询我的安排");
      assert.equal(preset.footer, "");
      colors.add(preset.primary);
      assert.deepEqual(parseGuestLookupAppearance(preset), preset);
      preset.footer = "其他会场";
      assert.equal(defaultGuestLookupAppearance(theme).footer, "");
    }
    assert.equal(colors.size, 3);
  });

  it("keeps only presentation fields and snapshots the selected style", () => {
    const appearance = { ...defaults, primary: "#FF00A1", font: "sans", align: "center", layout: "banner",
      radius: 32, buttonText: "查".repeat(20), eyebrow: "页".repeat(40), footer: "注".repeat(120) };
    const parsed = parseGuestLookupDraft({ ...draft, appearance: { ...appearance, rows: draft.rows, css: "extra" } });
    const live = guestLookupMeta(parsed, 7);
    assert.deepEqual(live.appearance, appearance);
    parsed.appearance!.footer = "草稿内容";
    assert.deepEqual(live.appearance, appearance);
    assert.deepEqual(custom({ radius: 0, eyebrow: "" }), { ...defaults, radius: 0, eyebrow: "" });
  });

  it("rejects invalid colors, text, layout values and incomplete artwork", () => {
    for (const value of [null, [], false, {}, { ...defaults, cover: undefined }]) {
      assert.throws(() => parseGuestLookupDraft({ ...draft, appearance: value }));
    }
    for (const change of [
      { primary: "#abc" }, { accent: "red" }, { background: "url(x)" }, { ink: "#FFFFFF00" },
      { radius: -1 }, { radius: 33 }, { radius: 1.5 }, { radius: "8" }, { layout: "custom" },
      { font: "inherit" }, { align: "right" }, { buttonText: " " }, { buttonText: "查".repeat(21) },
      { eyebrow: "页".repeat(41) }, { footer: "注".repeat(121) }
    ]) assert.throws(() => custom(change));
    assert.throws(() => custom({ layout: "artwork" }), /封面/);
  });

  it("checks inline image syntax and decoded byte limits, including base64 padding", () => {
    const image = (bytes: number) => "data:image/png;base64," + Buffer.alloc(bytes).toString("base64");
    for (const cover of ["https://example.invalid/cover.png", "data:image/svg+xml;base64,AAAA", "data:image/png,AA==",
      "data:image/png;base64,", "data:image/png;base64,AAA", "data:image/jpeg;base64,!!!!", "data:image/png;base64,AA=A"]) {
      assert.throws(() => custom({ cover }));
    }
    const cover = image(400 * 1024), logo = image(80 * 1024);
    assert.equal(custom({ layout: "artwork", cover, logo }).cover.length, cover.length);
    assert.throws(() => custom({ cover: image(400 * 1024 + 1) }), /400/);
    assert.throws(() => custom({ logo: image(80 * 1024 + 1) }), /80/);
  });
});

describe("guest lookup publication", () => {
  it("normalizes width and surrounding whitespace without merging case, inner spaces or leading zeros", () => {
    assert.equal(guestLookupKey("　Ｌｉ ０１ "), "Li 01");
    for (const other of ["li 01", "Li01", "Li 1"]) assert.notEqual(guestLookupKey(other), "Li 01");
    const result = review({ rows: [row("Ｌｉ", "001"), row(" Li ", "1"), row("li")] });
    assert.deepEqual(result.repeated, new Set(["Li"]));
    assert.deepEqual(result.errors, []);
  });

  it("requires a code for each duplicate and locates colliding normalized pairs by spreadsheet line", () => {
    const rows = [row("甲", "001"), row("乙", "001"), row("甲", "　００１ "), row("甲", " ")];
    assert.match(review({ rows, codeColumn: -1 }).errors[0], /同名.*核验列/);
    const errors = review({ rows }).errors;
    assert.equal(errors.length, 2);
    assert.match(errors[0], /第 2、4 行.*核验码相同/);
    assert.match(errors[1], /第 5 行.*核验码/);
  });

  it("checks every code only when required, allowing a shared code for different names", () => {
    assert.deepEqual(review({ codeColumn: -1 }).errors, []);
    assert.match(review({ requireCode: true, codeColumn: -1 }).errors[0], /全员核验/);
    assert.match(review({ requireCode: true }).errors[0], /第 3 行.*核验码/);
    const code = "0".repeat(64);
    assert.deepEqual(review({ requireCode: true, rows: [row("甲", code), row("乙", code)] }).errors, []);
    assert.match(review({ requireCode: true, rows: [row("甲", code + "0")] }).errors[0], /核验码/);
  });

  it("permits incomplete drafts but blocks publication with missing names or empty visible content", () => {
    assert.deepEqual(review({ rows: [row("名".repeat(80))] }).errors, []);
    for (const name of ["　", "名".repeat(81), "嘉\n宾", "嘉\t宾"]) assert.match(review({ rows: [row(name)] }).errors[0], /第 2 行.*姓名/);
    assert.match(review({ fields: [] }).errors[0], /展示字段/);
    const empty = ["  ", "009", "仅有内部信息", "", "内部安排", "\n"];
    assert.match(review({ rows: [...draft.rows, empty] }).errors[0], /第 4 行没有可展示的信息/);
  });

  it("publishes only public metadata and nonempty selected values in display order", () => {
    const parsed = parseGuestLookupDraft({ ...draft, publicToken: "ignored", rows: [row(" 测试甲 ", " 001 ")] });
    assert.equal(parsed.rows[0][1], "001");
    assert.deepEqual(guestLookupMeta(parsed, 7), {
      title: draft.title, description: draft.description, theme: "jade", requireCode: false, codeLabel: "嘉宾编号", version: 7
    });
    const expected = { name: "测试甲", items: [
      { kind: "highlight", label: "您的桌号", value: "007" },
      { kind: "agenda", label: "您的议程", value: "09:00 开场\n14:30 对谈" }
    ] };
    assert.deepEqual(guestLookupResult(parsed, parsed.rows[0]), expected);
    const forbidden = [parsed.nameColumn, parsed.codeColumn].map(column => ({ ...draft.fields[0], column }));
    assert.deepEqual(guestLookupResult({ ...parsed, fields: [...forbidden, ...parsed.fields] }, parsed.rows[0]), expected);
  });

  it("rejects forged indices, reserved and repeated columns, invalid styles and malformed cells", () => {
    const field = draft.fields[0];
    for (const column of [1, 2, -1, 6, 1.5, "0", null, "__proto__"]) {
      assert.throws(() => parseGuestLookupDraft({ ...draft, fields: [{ ...field, column }] }), /列/);
    }
    for (const change of [
      { nameColumn: 1 }, { codeColumn: -2 }, { fields: [field, field] },
      { fields: [{ ...field, label: " " }] }, { fields: [{ ...field, kind: "html" }] },
      { headers: ["Ａ", "A", ...draft.headers.slice(2)] }, { requireCode: "false" }, { theme: ["jade"] },
      { rows: [["列数不对"]] }, { rows: [[123, ...draft.rows[0].slice(1)]] }, { rows: [row("含\0空字符")] }
    ]) assert.throws(() => parseGuestLookupDraft({ ...draft, ...change }));
  });

  it("accepts the exact row and column limits and never truncates oversized lists", () => {
    const rows = Array.from({ length: 5000 }, (_, i) => row(`嘉宾${i}`));
    assert.deepEqual(review({ rows }).errors, []);
    for (const invalid of [[], [...rows, row("超限")]]) {
      assert.throws(() => parseGuestLookupDraft({ ...draft, rows: invalid }), /5000/);
    }
    const headers = Array.from({ length: 40 }, (_, i) => `表头${i}`);
    assert.equal(parseGuestLookupDraft({ ...draft, headers, rows: [headers] }).headers.length, 40);
    assert.throws(() => parseGuestLookupDraft({ ...draft, headers: [...headers, "超限"] }), /40 列/);
  });

  it("bounds labels and cells separately, and counts UTF-8 bytes for the whole draft", () => {
    const label = "题".repeat(40), value = "中".repeat(2000);
    const headers = [label, ...draft.headers.slice(1)], longRow = [value, ...draft.rows[0].slice(1)];
    assert.equal(parseGuestLookupDraft({ ...draft, headers, rows: [longRow] }).rows[0][0], value);
    assert.throws(() => parseGuestLookupDraft({ ...draft, headers: [label + "题", ...headers.slice(1)] }), /表头/);
    assert.throws(() => parseGuestLookupDraft({ ...draft, rows: [[value + "中", ...longRow.slice(1)]] }), /2000/);
    assert.throws(() => parseGuestLookupDraft({ ...draft, rows: Array(700).fill(longRow) }), /4 MB/);
  });
});
