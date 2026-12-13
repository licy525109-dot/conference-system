// Calendar times remain in the agenda. Run times are seconds from a Beijing midnight.
const wallSeconds = (t) => Math.floor(t / 1000) + 28800;
const midnight = (t) => Math.floor(wallSeconds(t) / 86400) * 86400;
const passed = (from, to) => Math.max(0, Math.floor(to / 1000) - Math.floor(from / 1000));
const gapAfter = (a, b) => Math.max(0, secs(b.start) - secs(a.end));
const minutesText = (n) => (n % 60 ? duration(n) : n / 60 + " 分钟");
let showPlan = false;
function state() {
  const s = sess(),
    pool = db[db.mode],
    demo = db.mode === "demo";
  if (!pool[s.id]) {
    const a = (demo ? s.items.find((i) => i.id === db.live[s.id]?.id) : null) || s.items[0];
    pool[s.id] = {
      id: a.id,
      spent: 0,
      started: null,
      tick: 0,
      extra: 0,
      done: false,
      prep: {},
      ppt: {},
      records: [],
    };
  }
  const v = pool[s.id];
  if (!s.items.some((i) => i.id === v.id)) {
    v.id = s.items[0].id;
    resetClock(v);
  }
  if (!Array.isArray(v.records)) v.records = [];
  if (!demo && v.started !== null && !Number.isFinite(v.origin)) v.origin = midnight(v.tick || stamp());
  return v;
}
function resetClock(v) {
  Object.assign(v, {
    started: null,
    tick: 0,
    spent: 0,
    extra: 0,
    done: false,
    runId: newRunId(),
    target: null,
    finishedAt: null,
    readyAt: null,
    breakSec: 0,
    handoff: null,
    pausedAt: null,
    origin: null,
  });
}
function model(t = stamp()) {
  const s = sess(),
    v = state(),
    idx = s.items.findIndex((i) => i.id === v.id),
    a = s.items[idx],
    after = s.items.slice(idx + 1),
    next = after[0];
  const demo = db.mode === "demo",
    planned = secs(a.start),
    length = secs(a.end) - planned,
    full = v.target ?? length + v.extra;
  const elapsed = v.spent + (v.tick ? passed(v.tick, t) : 0),
    left = full - elapsed;
  const waiting = v.started === null,
    transfer = waiting && v.readyAt != null;
  const origin = v.origin ?? midnight(t);
  const now = demo ? (waiting ? (v.readyAt ?? planned) : v.started + elapsed) : wallSeconds(t) - origin;
  const sameDay = !demo && new Date(origin * 1000).toISOString().slice(0, 10) === s.date;
  // Before a session use its printed times. Once a speaker finishes, wait only
  // for the real handover and any scheduled gap, without cutting the next budget.
  const estimate = transfer ? Math.max(now, v.readyAt + v.breakSec) : sameDay ? Math.max(planned, now) : planned;
  const start = waiting ? estimate : v.started;
  const deadline = waiting ? start + full : now + left;
  const finish = v.done ? (v.finishedAt ?? start + elapsed) : waiting ? deadline : Math.max(now, deadline);
  let end = finish,
    prior = a;
  const flow = [];
  for (const b of after) {
    const begin = end + gapAfter(prior, b);
    flow.push(begin);
    end = begin + (secs(b.end) - secs(b.start));
    prior = b;
  }
  const delta = end - secs(s.items.at(-1).end),
    pg = v.ppt[a.id] || 1,
    n = a.pages || 0;
  const pause = waiting || demo ? 0 : Math.max(0, (v.done ? finish : now) - start - elapsed);
  return {
    s,
    v,
    idx,
    a,
    after,
    next,
    demo,
    planned,
    length,
    full,
    elapsed,
    start,
    left,
    now,
    waiting,
    end,
    flow,
    delta,
    n,
    pg: n ? Math.max(1, Math.min(n, pg)) : 0,
    t,
    origin,
    transfer,
    deadline,
    finish,
    pause,
  };
}
function beginTalk(m) {
  const { v, now, full, origin, t } = m;
  if (!m.waiting || v.done) return;
  Object.assign(v, { started: now, origin, target: full, spent: 0, tick: t, runId: newRunId(), handoff: null });
}
function finishTalk(m) {
  const { v, a, now, elapsed, start, planned, length, full, origin, demo } = m;
  if (m.waiting || v.done) return;
  const rec = {
    id: a.id,
    runId: v.runId || newRunId(),
    speaker: a.speaker,
    title: a.title,
    planned,
    length,
    target: full,
    start,
    end: now,
    elapsed,
    date: demo ? m.s.date : new Date(origin * 1000).toISOString().slice(0, 10),
  };
  v.records.push(rec);
  Object.assign(v, { tick: 0, spent: elapsed, finishedAt: now, done: true });
  return rec;
}
function transition(id, immediate = false, m = model()) {
  const { v, a, s } = m;
  const next = s.items.find((i) => i.id === id);
  if (!next || next === a) return;
  const closing = !m.waiting && !v.done;
  const prevRun = closing
    ? {
        id: a.id,
        started: v.started,
        tick: v.tick,
        spent: v.spent,
        runId: v.runId,
        target: m.full,
        pausedAt: v.pausedAt ?? null,
        origin: m.origin,
      }
    : null;
  const last = finishTalk(m);
  const readyAt = last?.end ?? (v.done ? v.finishedAt : v.readyAt);
  resetClock(v);
  v.id = next.id;
  quoteId = "";
  if (readyAt != null) {
    v.readyAt = readyAt;
    v.origin = m.origin;
    v.breakSec = next === m.next ? gapAfter(a, next) : 0;
    if (last) v.handoff = prevRun;
  }
  if (immediate) beginTalk(model(m.t));
}
function endAndWait(m) {
  if (m.waiting || m.v.done) return;
  if (m.next) transition(m.next.id, false, m);
  else finishTalk(m);
  quoteId = "";
  persist();
  render();
  window.scrollTo(0, 0);
}
function undoEnd(m) {
  const { v, s } = m,
    prev = v.handoff;
  if (!m.transfer || !prev || prev.id !== v.records.at(-1)?.id || !s.items.some((i) => i.id === prev.id)) return;
  resetClock(v);
  Object.assign(v, prev);
  v.records.pop();
  quoteId = "";
  persist();
  render();
  notify("已撤回结束，恢复上一环节的计时");
}
function fixHandoff(m) {
  const r = m.v.records.at(-1);
  if (!m.transfer || !r || m.demo) return;
  const paused = r.end - r.start - r.elapsed,
    day = Math.floor(r.end / 86400);
  mini(
    "修正上一位结束时间",
    `<p>${esc(r.speaker || r.title)}　实际开始 ${clock(r.start, true)}</p>
 <label class="field">实际结束时间<input type="time" step="1" name="end" required value="${clock(r.end, true)}"></label>
 <p>保留已暂停的 ${duration(paused)}，重算实讲和转场时长。下一位仍在候场。</p>`,
    "保存结束时间",
    (f) => {
      const current = model(),
        end = day * 86400 + secs(f.get("end"));
      if (end > current.now) throw Error("结束时间不能晚于当前时刻。");
      if (end < r.start + paused) throw Error("请检查开讲、暂停和结束时间。");
      r.end = end;
      r.elapsed = end - r.start - paused;
      current.v.readyAt = end;
    },
  );
}
function editDuration(m) {
  const initial = m.full / 60;
  mini(
    "调整本次时长",
    `<p>${esc(m.a.speaker || m.a.type)}　原定 ${minutesText(m.length)}　已用 ${duration(m.elapsed)}</p>
 <label class="field">本次总时长（分钟）<input id="talkBudget" name="minutes" type="number" value="${initial}" min="1" max="1439" step="1" required></label>
 <div class="budgetSteps">${[-5, -1, 1, 5].map((n) => '<button type="button" data-step="' + n + '">' + (n > 0 ? "+" : "−") + Math.abs(n) + " 分</button>").join("")}<button type="button" data-back>按计划</button></div>
 <p id="budgetHint"></p><small>只调整本次计时、提醒和后续预计时间。原议程保持不变。</small>`,
    "应用时长",
    (f) => {
      const minutes = Number(f.get("minutes"));
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1439)
        throw Error("请填写 1 至 1439 之间的整分钟数。");
      const current = model();
      if (current.full === minutes * 60) return;
      current.v.target = minutes * 60;
      previewSeek = "retime";
    },
  );
  const input = $("talkBudget"),
    update = () => {
      const cur = model(),
        remaining = input.valueAsNumber * 60 - cur.elapsed;
      put(
        "budgetHint",
        !input.validity.valid
          ? "请填写有效时长"
          : cur.waiting
            ? "从实际开始时刻起计时。"
            : remaining > 0
              ? "调整后剩余 " + duration(remaining) + "，预计 " + clock(cur.now + remaining, true) + " 到点。"
              : remaining === 0
                ? "调整后将立即到点。"
                : "调整后已超时 " + duration(remaining) + "。",
      );
    };
  input.oninput = update;
  for (const b of qa(".budgetSteps button"))
    b.onclick = () => {
      input.value = b.hasAttribute("data-back")
        ? m.length / 60
        : Math.min(1439, Math.max(1, (input.valueAsNumber || initial) + Number(b.dataset.step)));
      update();
    };
  update();
}
