import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  actionsFor, beijing, inProgress, receiptSummary, selectedGroups, simulationCsv, simulationInput,
  type Scope, type SimEntry, type SimInput, type SimJob
} from "./model";

const start = "2026-12-18T06:00:00.000Z";
const now = Date.parse(start);
const defaults: SimInput = { scope: "AB", mode: "ok", intervalMs: 1000 };

function completed(scope: Scope = "AB"): SimJob {
  const entries: SimEntry[] = [];
  for (let round = 1; round <= 32; round++) {
    const at = new Date(now + (round - 1) * 1000).toISOString();
    for (const group of selectedGroups(scope)) {
      const text = "【云端模拟 demo · " + group + " · " + String(round).padStart(2,"0") + "/32】模拟消息";
      entries.push({ round, group, text, code: "ok", at, receivedAt: at });
    }
  }
  return {
    ...defaults, scope, entries, id: "demo", round: 32, scheduledAt: start,
    nextAt: null, status: "FINISHED", createdAt: start, updatedAt: start, note: ""
  };
}

describe("嘉宾自动化云端模拟", () => {
  it("创建请求仅允许预设参数，省略即时启动的时间和额外字段", () => {
    const unsafe = { ...defaults, text: "其他消息", chatId: "not-used", conferenceId: "not-used" };
    assert.deepEqual(simulationInput(unsafe, "", now), defaults);
    assert.throws(() => simulationInput({ ...defaults, scope: "C" } as unknown as SimInput, "", now));
    assert.throws(() => simulationInput({ ...defaults, intervalMs: 10 } as unknown as SimInput, "", now));
  });

  it("独立于浏览器时区，按北京时间转换预约并检查跨月", () => {
    assert.equal(beijing(start), "2026-12-18 14:00:00");
    assert.equal(simulationInput(defaults, "2026-12-18 14:01:00", now).scheduledAt, "2026-12-18T06:01:00.000Z");
    assert.throws(() => simulationInput(defaults, "2026-12-18 14:00:00", now), /30 天/);
    assert.throws(() => simulationInput(defaults, "2027-01-20 10:00:00", now), /30 天/);
    assert.throws(() => simulationInput(defaults, "2026-12-31 23:59:29", now), /跨月/);
    assert.throws(() => simulationInput({ ...defaults, intervalMs: 60000 }, "2026-12-31 23:45:00", now), /跨月/);
    assert.equal(simulationInput(defaults, "2027-01-01 00:00:00", now).scheduledAt, "2026-12-31T16:00:00.000Z");
  });

  it("A、B 单独核验，双群均须 32 条，不将多角色重复计算", () => {
    for (const scope of ["A", "B", "AB"] as const) {
      const report = receiptSummary(completed(scope));
      assert.equal(report.passed, true);
      assert.equal(report.rows.length, scope === "AB" ? 64 : 32);
      assert.ok(report.stats.every(s => s.count === 32));
    }
  });

  it("漏号、重复、串群、错误批次和跨月回执均不通过", () => {
    for (const change of [
      (j: SimJob) => j.entries.pop(),
      (j: SimJob) => j.entries.push(j.entries[0]),
      (j: SimJob) => j.entries[0].text = j.entries[1].text,
      (j: SimJob) => j.entries[0].group = "B",
      (j: SimJob) => j.id = "another",
      (j: SimJob) => j.entries[0].receivedAt = "2026-12-31T16:00:01.000Z",
      (j: SimJob) => j.entries[0].receivedAt = null,
      (j: SimJob) => j.status = "RUNNING"
    ]) {
      const job = completed();
      change(job);
      assert.equal(receiptSummary(job).passed, false);
    }
  });

  it("四种模拟异常不计入回执，阻断后不能继续", () => {
    for (const [mode, round] of [["cap",32],["switch",9],["confirm",1],["unknown",17]] as const) {
      const job = completed();
      job.status = "BLOCKED";
      job.mode = mode;
      job.round = round;
      job.entries = job.entries.slice(0, round * 2 - 1);
      Object.assign(job.entries.at(-1)!, { code: mode, receivedAt: null });
      const report = receiptSummary(job);
      assert.equal(report.passed, false);
      assert.equal(report.errors.length, 1);
      assert.ok(report.stats.every(s => s.count === round - 1));
      assert.deepEqual(actionsFor(job), []);
    }
  });

  it("定时和运行可暂停，暂停可继续，终态不再控制", () => {
    const job = completed();
    for (const status of ["SCHEDULED", "RUNNING"] as const) {
      assert.deepEqual(actionsFor({ ...job, status }), ["pause","stop"]);
    }
    assert.deepEqual(actionsFor({ ...job, status:"PAUSED" }), ["resume","stop"]);
    assert.ok(inProgress({ ...job, status:"PAUSED" }));
    for (const status of ["BLOCKED", "FINISHED", "STOPPED"] as const) {
      assert.equal(inProgress({ ...job, status }), false);
      assert.deepEqual(actionsFor({ ...job, status }), []);
    }
  });

  it("CSV 明示模拟环境，保留编号和回执，转义逗号引号并防止公式执行", () => {
    const job = completed();
    job.note = '=2+2,"提示"';
    const csv = simulationCsv(job);
    assert.equal(csv.split("\r\n").filter(Boolean).length, 65);
    assert.ok(csv.startsWith("\uFEFF"));
    assert.match(csv, /云端模拟，无真实发送/);
    assert.ok(csv.includes('"\'=2+2,""提示"""'));
    assert.ok(csv.includes("B · 32/32"));
    assert.match(simulationCsv({ ...job, entries: [], status: "STOPPED" }), /暂无记录/);
  });
});
