export const target = 32;
export const modeLabels = {
  ok: "正常接收",
  cap: "第 32 条受限",
  confirm: "首条要求人工确认",
  switch: "第 9 条群不匹配",
  unknown: "第 17 条结果未知"
};
export const resultLabels = {
  ok: "模拟已收", cap: "额度限制", confirm: "要求确认", switch: "群不匹配", unknown: "结果未知"
};
export const scopeLabels = { AB: "A、B 两群", A: "仅 A 群", B: "仅 B 群" };
export const groupLabels = { A: "分享嘉宾兼主理人", B: "参会嘉宾" };
export const statusLabels = {
  SCHEDULED: "等待开始", RUNNING: "模拟中", PAUSED: "已暂停",
  BLOCKED: "异常阻断", FINISHED: "已完成", STOPPED: "已终止"
};
export const intervals = { 1000: "1 秒", 5000: "5 秒", 60000: "1 分钟" } as const;
export type Mode = keyof typeof modeLabels;
export type Scope = keyof typeof scopeLabels;
export type Group = keyof typeof groupLabels;
export type JobAction = "pause" | "resume" | "stop";

export interface SimEntry {
  round: number;
  group: Group;
  text: string;
  code: Mode;
  at: string;
  receivedAt: string | null;
}

export interface SimInput {
  scope: Scope;
  mode: Mode;
  intervalMs: keyof typeof intervals;
}

export interface SimJob extends SimInput {
  id: string;
  status: keyof typeof statusLabels;
  scheduledAt: string;
  note: string;
  round: number;
  nextAt: string | null;
  createdAt: string;
  updatedAt: string;
  entries: SimEntry[];
}

export interface ConferenceSummary {
  id: string;
  title: string;
  groups: number;
  plans: number;
}

export function inProgress(job: SimJob) {
  return job.status === "SCHEDULED" || job.status === "RUNNING" || job.status === "PAUSED";
}

export function actionsFor(job: SimJob): JobAction[] {
  if (!inProgress(job)) return [];
  return [job.status === "PAUSED" ? "resume" : "pause", "stop"];
}

// Fixed UTC+08:00 for the conference clock, independent of the operator's browser zone.
export function beijing(value: string | null) {
  const timestamp = Date.parse(value || "");
  if (!Number.isFinite(timestamp)) return "—";
  return new Date(timestamp + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ");
}

export function simulationInput(settings: SimInput, scheduled = "", now = Date.now()) {
  const { scope, mode, intervalMs } = settings;
  if (!Object.hasOwn(scopeLabels, scope) || !Object.hasOwn(modeLabels, mode) ||
      ![1000, 5000, 60000].includes(intervalMs)) throw new Error("请选择有效的模拟参数");
  const first = scheduled ? Date.parse(scheduled.replace(" ", "T") + "+08:00") : now;
  if (scheduled && (!Number.isFinite(first) || beijing(new Date(first).toISOString()) !== scheduled ||
      first <= now || first > now + 30 * 86400000)) {
    throw new Error("请选择未来 30 天内的北京时间");
  }
  const iso = new Date(first).toISOString();
  const last = new Date(first + intervalMs * (target - 1)).toISOString();
  if (beijing(iso).slice(0, 7) !== beijing(last).slice(0, 7)) {
    throw new Error("预计最后一轮将跨月，请缩短间隔或选择下个月开始");
  }
  return { scope, mode, intervalMs, ...(scheduled ? { scheduledAt: iso } : {}) };
}

export function selectedGroups(scope: Scope): Group[] {
  return scope === "AB" ? ["A", "B"] : [scope];
}

export function receiptSummary(job: SimJob) {
  const groups = selectedGroups(job.scope);
  const seen = new Set<string>();
  const month = beijing(job.scheduledAt).slice(0, 7);
  const errors: string[] = [];
  const rows = job.entries.map(entry => {
    const key = entry.group + entry.round;
    const sent = beijing(entry.at);
    const received = beijing(entry.receivedAt);
    let issue = "";
    if (!groups.includes(entry.group)) issue = "非目标群";
    else if (!Number.isInteger(entry.round) || entry.round < 1 || entry.round > target) issue = "编号异常";
    else if (seen.has(key)) issue = "重复编号";
    else if (entry.code !== "ok") issue = resultLabels[entry.code] || "结果异常";
    else if (!entry.text.startsWith("【云端模拟 " + job.id + " · " + entry.group + " · " + String(entry.round).padStart(2, "0") + "/32】")) issue = "批次、群或编号不匹配";
    else if (sent === "—" || received === "—") issue = "缺少有效回执";
    else if (sent.slice(0, 7) !== month || received.slice(0, 7) !== month) issue = "跨北京自然月";
    else if (Date.parse(entry.receivedAt!) < Date.parse(entry.at)) issue = "回执时间异常";
    seen.add(key);
    if (issue) errors.push(entry.group + " 群第 " + entry.round + " 条" + issue);
    return { ...entry, issue };
  });
  const stats = groups.map(group => {
    const list = rows.filter(r => r.group === group);
    const cells = Array.from({length: target}, (_, i) => {
      const hits = list.filter(r => r.round === i + 1);
      return hits.find(r => r.issue) || hits[0] || null;
    });
    return { group, cells, count: cells.filter(r => r && !r.issue).length };
  });
  const passed = job.status === "FINISHED" && job.round === target && job.mode === "ok" &&
    errors.length === 0 && stats.every(row => row.count === target);
  return { rows, stats, passed, errors };
}

function csvCell(raw: string | number) {
  const text = String(raw);
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function simulationCsv(job: SimJob) {
  const summary = receiptSummary(job);
  const headings = ["环境", "模拟编号", "场景", "范围", "间隔毫秒", "任务状态", "核验", "计划开始（北京时间）",
    "模拟群", "轮次", "模拟正文", "生成时间（北京时间）", "模拟接收时间（北京时间）", "模拟回执", "说明"];
  const metadata = ["云端模拟，无真实发送", job.id, modeLabels[job.mode], scopeLabels[job.scope], job.intervalMs,
    statusLabels[job.status], summary.passed ? "模拟通过" : "未通过或未完成", beijing(job.scheduledAt)];
  const data = summary.rows.map(row => [...metadata, row.group, row.round, row.text, beijing(row.at),
    beijing(row.receivedAt), row.issue || resultLabels.ok, job.note]);
  if (!data.length) data.push([...metadata, "", "", "", "", "", "暂无记录", job.note]);
  return "\uFEFF" + [headings, ...data].map(line => line.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
