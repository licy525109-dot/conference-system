import assert from "node:assert/strict";
import { it } from "node:test";
import { applyLookupSheet, blankLookup } from "./guest-lookup-config";
import { rosterSearch, rosterTables } from "./guest-lookup-search";

function roster() {
  return applyLookupSheet(blankLookup(), {
    headers: ["姓名", "角色", "所在桌号", "座位号", "核验码"],
    rows: [
      ["甲", "桌长", "A桌", "01", "100"],
      ["乙", "嘉宾", "ａ 桌", "02", "200"],
      ["Alex", "A桌联络人", "AA桌", "03", "300"],
      ["丙", "嘉宾", "第01桌", "04", "400"],
      ["丁", "嘉宾", "10号桌", "05", "500"],
      ["戊", "嘉宾", "A1", "06", "600"],
      ["己", "嘉宾", "", "07", "700"]
    ]
  });
}

it("matches exact table keys across the roster without including similar tables, roles or names", () => {
  const draft = roster();
  const tables = rosterTables(draft);
  function hits(search: string, selection = "") {
    const query = rosterSearch(tables, selection, search);
    return draft.rows.flatMap(([name], index) => query.matches(name, index) ? [index] : []);
  }
  assert.equal(tables.size, 5);
  for (const value of ["A", "a桌", " Ａ 桌 "]) assert.deepEqual(hits(value), [0, 1]);
  for (const value of ["1", "01", "１号桌", "第1桌"]) assert.deepEqual(hits(value), [3]);
  assert.deepEqual(hits("a1桌"), [5]);
  assert.deepEqual(hits("A桌联络人"), []);
  assert.deepEqual(hits("100"), []);
  assert.deepEqual(hits("LEX"), [2]);
  assert.deepEqual(hits("乙", "a"), [1]);
  assert.deepEqual(hits("丙", "a"), []);
  assert.deepEqual(hits(""), [0, 1, 2, 3, 4, 5, 6]);
});

it("uses original headers or configured table labels, ignoring names, verification codes and seat numbers", () => {
  const draft = roster();
  draft.fields = [];
  assert.equal(rosterTables(draft).get("a")?.indices.size, 2);
  draft.headers[2] = "分组";
  assert.equal(rosterTables(draft).size, 0);
  draft.fields = [{ column: 2, label: "晚宴桌号", kind: "normal" }];
  assert.equal(rosterTables(draft).size, 5);
  draft.codeColumn = 2;
  draft.headers[0] = "桌号";
  const tables = rosterTables(draft);
  assert.equal(tables.size, 0);
  assert.ok(rosterSearch(tables, "", "A").matches("Alex", 2));
});

it("recomputes table counts and retains source indices after edits or imports", () => {
  const draft = roster();
  draft.rows[0][2] = "B桌";
  assert.deepEqual([...rosterTables(draft).get("a")!.indices], [1]);
  const next = applyLookupSheet(draft, { headers: ["桌次", "姓名"], rows: [["B桌", "乙"]] });
  const tables = rosterTables(next);
  assert.equal(tables.has("a"), false);
  assert.deepEqual([...tables.get("b")!.indices], [0]);
});
