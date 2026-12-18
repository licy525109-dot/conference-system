// Offline fixtures only. Neither routing nor receipt verification uses WeCom or a database.
export type SimConfig = {
  scope: "A" | "B" | "AB";
  mode: "ok" | "cap" | "confirm" | "switch" | "unknown";
  intervalMs: number;
};

export type SimEntry = {
  round: number;
  group: "A" | "B";
  text: string;
  code: SimConfig["mode"];
  at: string;
  receivedAt: string | null;
};

type StepResult = {
  entries: SimEntry[];
  round: number;
  status: "RUNNING" | "BLOCKED" | "FINISHED";
  note: string;
};

type Group = SimEntry["group"];
type Fault = Exclude<SimConfig["mode"], "ok">;
const limit = 32;
const subjects = {
  A: "甲老师 · 分享嘉宾兼主理人 · 请核对彩排和开场安排。",
  B: "乙老师 · 参会嘉宾 · 请核对报到时间和地点。"
};
const faults: Record<Fault, { round: number; note: string }> = {
  cap: { round: 32, note: "第 32 条触发模拟额度限制，未收到该条。" },
  confirm: { round: 1, note: "首条模拟消息要求人工确认，已停止。" },
  switch: { round: 9, note: "第 9 条目标变为对照群 C，已在模拟投递前拦截。" },
  unknown: { round: 17, note: "第 17 条缺少模拟回执，结果未知，不自动重试。" }
};

function codeFor(mode: SimConfig["mode"], round: number): SimEntry["code"] {
  return mode !== "ok" && faults[mode].round === round ? mode : "ok";
}

function beijingMonth(ms: number): string {
  const shifted = new Date(ms + 8 * 3600000);
  return Number.isFinite(shifted.getTime()) ? shifted.toISOString().slice(0, 7) : "";
}

function timestamp(value: unknown): number {
  if (typeof value !== "string") return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value ? ms : NaN;
}

// Each simulated inbox parses the actual envelope, independently of the producer.
// Validate before recording anything. Group C is deliberately absent.
function receiver(batchId: string, groups: Group[]) {
  const inboxes = new Map(groups.map((group) => [group, new Set<number>()]));
  function matches(entry: SimEntry): boolean {
    const match = /^【云端模拟 ([a-zA-Z0-9_-]+) · ([AB]) · (\d{2})\/32】(.+)$/.exec(entry.text);
    return !!match && match[1] === batchId && match[2] === entry.group && match[4] === subjects[entry.group] &&
      Number(match[3]) === entry.round && entry.round >= 1 && entry.round <= limit;
  }
  return {
    matches,
    accept(route: Group | "C", entry: SimEntry): boolean {
      if (route === "C" || route !== entry.group || !matches(entry)) return false;
      const inbox = inboxes.get(route);
      if (!inbox || inbox.has(entry.round)) return false;
      inbox.add(entry.round);
      return true;
    },
    complete: () => groups.every((group) => inboxes.get(group)?.size === limit)
  };
}

// The scheduler owns nextAt. A call advances at most one round and never mutates
// the prior snapshot, so a failed optimistic write can safely discard the result.
export function stepSimulation(config: SimConfig, entries: SimEntry[], now: Date, batchId: string): StepResult {
  let round = 0;
  const result = (status: StepResult["status"], note: string): StepResult => ({ entries, round, status, note });
  const invalid = () => result("BLOCKED", "模拟记录不完整或与当前批次不符，已停止，请新建模拟。");
  if (!Array.isArray(entries)) return { entries: [], round, status: "BLOCKED", note: "无法读取模拟记录，已停止。" };
  if (!config || !["A", "B", "AB"].includes(config.scope) || ![1000, 5000, 60000].includes(config.intervalMs) ||
      typeof config.mode !== "string" || (config.mode !== "ok" && !Object.hasOwn(faults, config.mode)) ||
      typeof batchId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(batchId) ||
      !(now instanceof Date) || !beijingMonth(now.getTime())) {
    return result("BLOCKED", "模拟配置、批次或时间无效，已停止。");
  }
  const groups: Group[] = config.scope === "AB" ? ["A", "B"] : [config.scope];
  const boxes = receiver(batchId, groups);
  const finished = () => boxes.complete()
    ? result("FINISHED", "同一北京时间自然月内，每个选中模拟群均已核对 01 至 32 号模拟回执。")
    : invalid();
  if (entries.length > groups.length * limit) return invalid();
  let last = -Infinity;
  let month = "";
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const expectedRound = Math.floor(i / groups.length) + 1;
    if (!entry || entry.round !== expectedRound || entry.group !== groups[i % groups.length] ||
        entry.code !== codeFor(config.mode, expectedRound) || typeof entry.text !== "string") return invalid();
    const at = timestamp(entry.at);
    if (!Number.isFinite(at) || at < last) return invalid();
    if (!i) month = beijingMonth(at);
    if (!month || beijingMonth(at) !== month) return invalid();
    last = at;
    if (entry.code !== "ok") {
      if (entry.receivedAt !== null || !boxes.matches(entry) || i !== entries.length - 1 || i % groups.length !== 0) return invalid();
      round = entry.round;
      return result("BLOCKED", faults[entry.code].note);
    }
    const receivedAt = timestamp(entry.receivedAt);
    if (!Number.isFinite(receivedAt) || receivedAt < at || beijingMonth(receivedAt) !== month ||
        !boxes.accept(entry.group, entry)) return invalid();
    if ((i + 1) % groups.length === 0) round = entry.round;
  }
  if (entries.length !== round * groups.length) return invalid();
  if (round === limit) return finished();
  if (month && month !== beijingMonth(now.getTime())) return result("BLOCKED", "模拟跨越北京时间自然月，已停止，请新建模拟。");
  if (now.getTime() < last) return result("BLOCKED", "模拟时间早于上次记录，已停止。");

  round++;
  const at = now.toISOString();
  const code = codeFor(config.mode, round);
  entries = [...entries];
  for (const group of groups) {
    const text = `【云端模拟 ${batchId} · ${group} · ${String(round).padStart(2, "0")}/32】${subjects[group]}`;
    const entry: SimEntry = { group, round, text, at, receivedAt: null, code };
    entries.push(entry);
    if (code !== "ok" && code !== "switch") return result("BLOCKED", faults[code].note);
    const route = code === "switch" ? "C" : group;
    if (!boxes.accept(route, entry)) return code === "switch" ? result("BLOCKED", faults.switch.note) : invalid();
    entry.receivedAt = at;
  }
  return round === limit ? finished() : result("RUNNING", "");
}
