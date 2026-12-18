import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stepSimulation, type SimConfig, type SimEntry } from "./services/guest-simulation";

const id = "batch-test_202612";
const start = Date.parse("2026-12-10T00:00:00Z");
const time = (n: number) => new Date(start + n * 1000);
const defaults: SimConfig = { scope: "AB", mode: "ok", intervalMs: 1000 };

function run(config: SimConfig, rounds: number) {
  let state = stepSimulation(config, [], time(0), id);
  for (let i = 1; i < rounds; i++) {
    assert.equal(state.status, "RUNNING");
    state = stepSimulation(config, state.entries, new Date(start + i * config.intervalMs), id);
  }
  return state;
}

describe("隔离的嘉宾群模拟器", () => {
  for (const scope of ["A", "B", "AB"] as const) {
    for (const intervalMs of [1000, 5000, 60000]) {
      it(`${scope} 群间隔 ${intervalMs} 毫秒，每个选中群独立核对 01 至 32，不产生第 33 轮`, () => {
        const config = { ...defaults, scope, intervalMs };
        const state = run(config, 32);
        assert.equal(state.round, 32);
        assert.equal(state.status, "FINISHED");
        assert.equal(state.entries.length, 32 * scope.length);
        for (const group of scope) {
          const rows = state.entries.filter((e) => e.group === group);
          assert.equal(rows.length, 32);
          rows.forEach((e, i) => {
            assert.equal(e.round, i + 1);
            assert.equal(e.at, new Date(start + i * intervalMs).toISOString());
            assert.equal(e.code, "ok");
            assert.equal(e.receivedAt, e.at);
            assert.ok(e.text.includes(`${id} · ${group} · ${String(i + 1).padStart(2, "0")}/32`));
            assert.match(e.text, group === "A" ? /分享嘉宾兼主理人/ : /参会嘉宾/);
          });
        }
        assert.deepEqual(stepSimulation(config, state.entries, new Date("2027-01-01T00:00:00Z"), id), state);
      });
    }

    for (const [mode, round, reason] of [
      ["cap", 32, /额度/], ["confirm", 1, /人工确认/],
      ["switch", 9, /对照群 C/], ["unknown", 17, /未知/]
    ] as const) {
      it(`${scope} 群 ${mode} 在第 ${round} 轮首个目标阻断，未收到且绝不补发`, () => {
        const config = { ...defaults, scope, mode };
        const state = run(config, round);
        assert.equal(state.status, "BLOCKED");
        assert.match(state.note, reason);
        assert.equal(state.round, round);
        assert.equal(state.entries.length, (round - 1) * scope.length + 1);
        assert.ok(state.entries.slice(0, -1).every((e) => e.code === "ok" && e.receivedAt && scope.includes(e.group)));
        const last = state.entries.at(-1)!;
        assert.equal(last.group, scope[0]);
        assert.equal(last.round, round);
        assert.equal(last.code, mode);
        assert.equal(last.receivedAt, null);
        assert.deepEqual(stepSimulation(config, state.entries, time(120), id), state);
      });
    }
  }

  it("纯函数不改前一版记录；相同版本重复计算返回完全相同的下一轮", () => {
    const { entries } = run(defaults, 3);
    entries.forEach((e) => Object.freeze(e));
    Object.freeze(entries);
    const next = stepSimulation(defaults, entries, time(300), id);
    assert.equal(next.status, "RUNNING");
    assert.equal(next.round, 4);
    assert.equal(entries.length, 6);
    assert.equal(next.entries.length, 8);
    assert.deepEqual(next.entries.slice(0, 6), entries);
    assert.deepEqual(stepSimulation(defaults, entries, time(300), id), next);
  });

  it("按北京时间限制自然月，同一 UTC 日期也不能跨月", () => {
    for (const boundary of ["2026-12-31T16:00:00Z", "2028-02-29T16:00:00Z"]) {
      const end = Date.parse(boundary);
      const prior = stepSimulation(defaults, [], new Date(end - 1000), id);
      const blocked = stepSimulation(defaults, prior.entries, new Date(end), id);
      assert.equal(blocked.status, "BLOCKED");
      assert.equal(blocked.round, 1);
      assert.match(blocked.note, /自然月/);
      assert.deepEqual(blocked.entries, prior.entries);
      const nextMonth = stepSimulation(defaults, [], new Date(end), id);
      const sameMonth = stepSimulation(defaults, nextMonth.entries, new Date(end + 8 * 3600000), id);
      assert.equal(sameMonth.status, "RUNNING");
      assert.equal(sameMonth.round, 2);
    }
  });

  it("拒绝时钟倒退、无效时间及批次，不能跨批次沿用记录", () => {
    const { entries } = run(defaults, 2);
    for (const [at, batch] of [[time(0), id], [new Date(NaN), id], [time(3), ""], [time(3), "another"]] as const) {
      const state = stepSimulation(defaults, entries, at, batch);
      assert.equal(state.status, "BLOCKED");
      assert.deepEqual(state.entries, entries);
    }
  });

  it("不接受真实目标、对照群、重复范围、编造模式或非预设间隔", () => {
    for (const invalid of [
      { scope: "C" }, { scope: "" }, { scope: "AA" }, { scope: "real-id" },
      { mode: "send" }, { mode: "constructor" }, { intervalMs: 0 }, { intervalMs: 500 }
    ]) {
      const state = stepSimulation({ ...defaults, ...invalid } as SimConfig, [], time(0), id);
      assert.equal(state.status, "BLOCKED");
      assert.equal(state.round, 0);
      assert.deepEqual(state.entries, []);
    }
  });

  const corruptions: [string, (history: SimEntry[]) => void][] = [
    ["重复记录", (rows) => { rows[2] = rows[0]; }],
    ["缺一条收件记录", (rows) => { rows[1].receivedAt = null; }],
    ["只有单群的半轮", (rows) => { rows.pop(); }],
    ["替换发送组", (rows) => { rows[0].group = "B"; }],
    ["改为对照群", (rows) => { rows[0].group = "C" as SimEntry["group"]; }],
    ["同轮正文串群", (rows) => { rows[0].text = rows[1].text; }],
    ["编号篡改", (rows) => { rows[0].text = rows[0].text.replace("01/32", "02/32"); }],
    ["正文篡改", (rows) => { rows[0].text += "额外文字"; }],
    ["轮次错乱", (rows) => { rows[0].round = 32; }],
    ["时间格式错误", (rows) => { rows[0].at = "invalid"; }],
    ["先收后发", (rows) => { rows[0].receivedAt = time(-1).toISOString(); }],
    ["跨月回执", (rows) => { rows[0].receivedAt = "2026-12-31T16:00:00.000Z"; }],
    ["伪造成功状态", (rows) => { rows[1].code = "unknown"; }],
    ["插入未知记录", (rows) => { rows[1] = null as unknown as SimEntry; }]
  ];
  for (const [label, corrupt] of corruptions) {
    it(`${label}不可继续运行或误判通过`, () => {
      for (const n of [3, 32]) {
        const { entries } = run(defaults, n);
        corrupt(entries);
        const snapshot = structuredClone(entries);
        const state = stepSimulation(defaults, entries, time(60), id);
        assert.equal(state.status, "BLOCKED");
        assert.deepEqual(state.entries, snapshot);
      }
    });
  }

  it("被限额、未确认、错群或未知的记录即使伪造回执也不能通过", () => {
    for (const [mode, round] of [["cap", 32], ["confirm", 1], ["switch", 9], ["unknown", 17]] as const) {
      const config = { ...defaults, scope: "A" as const, mode };
      const { entries } = run(config, round);
      const last = entries.at(-1)!;
      last.receivedAt = last.at;
      const state = stepSimulation(config, entries, time(60), id);
      assert.equal(state.status, "BLOCKED");
      assert.equal(state.entries.length, round);
    }
  });
});
