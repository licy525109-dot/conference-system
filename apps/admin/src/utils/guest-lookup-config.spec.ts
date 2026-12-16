import assert from "node:assert/strict";
import { it } from "node:test";
import { applyLookupSheet, blankLookup } from "./guest-lookup-config";

it("recognizes common columns while keeping contact details, internal notes and custom fields private", () => {
  const d = applyLookupSheet(blankLookup(), {
    headers: ["嘉宾姓名", "晚宴桌号", "议程一", "参与议程", "核验码", "电话", "晚宴地点", "内部备注", "微信", "未知列"],
    rows: []
  });
  assert.equal(d.nameColumn, 0);
  assert.equal(d.codeColumn, 4);
  assert.deepEqual(d.fields.map(f => [f.column, f.kind]), [[1, "highlight"], [2, "agenda"], [3, "agenda"], [6, "normal"]]);
});

it("preserves renamed and reordered fields by exact header on replacement and never guesses deleted mappings", () => {
  const d = applyLookupSheet(blankLookup(), { headers: ["姓名", "桌号", "核验码", "议程"], rows: [] });
  d.fields[0].label = "晚宴席位";
  d.fields.reverse();
  const next = applyLookupSheet(d, { headers: ["角色", "核验码", "议程", "桌号", "姓名"], rows: [] });
  assert.equal(next.nameColumn, 4);
  assert.equal(next.codeColumn, 1);
  assert.deepEqual(next.fields.map(f => [f.column, f.label]), [[2, "议程"], [3, "晚宴席位"]]);
  const missing = applyLookupSheet(next, { headers: ["嘉宾姓名", "嘉宾编号", "新议程"], rows: [] });
  assert.equal(missing.nameColumn, -1);
  assert.equal(missing.codeColumn, -1);
  assert.deepEqual(missing.fields, []);
});
