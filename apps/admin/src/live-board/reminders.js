// An alert belongs to one clock run. Each window acknowledges its own popups.
const newRunId = () => stamp().toString(36) + "-" + Math.random().toString(36).slice(2);
const alertMinutes = (m) => (m.s.alerts ?? db.cfg.alerts).filter((n) => n * 60 <= m.full);
const timeAlert = $("timeAlert");
let alertRun = null,
  visibleAlert = null,
  previewSeek = "";
function clearTimeAlert() {
  visibleAlert = null;
  timeAlert.hidden = true;
  timeAlert.replaceChildren();
}
timeAlert.addEventListener("click", (e) => {
  if (e.target.closest("[data-dismiss]")) clearTimeAlert();
});
document.addEventListener(
  "keydown",
  (e) => {
    if (e.key === "Escape" && visibleAlert) {
      e.preventDefault();
      e.stopImmediatePropagation();
      clearTimeAlert();
    }
  },
  true,
);
function alertHost() {
  const host = $("hostDesk").open ? $("hostDesk") : $("slideZoom").open ? $("slideZoom") : $("mini").open ? $("mini") : $("config").open ? $("config") : document.body;
  if (timeAlert.parentElement !== host) host.append(timeAlert);
}
function alertRunFor(m) {
  const slot = key + ":reminders:" + db.mode + ":" + m.s.id + ":" + m.a.id;
  const id = m.v.runId || "initial-" + m.v.started;
  if (alertRun?.slot === slot && alertRun.id === id) return alertRun;
  clearTimeAlert();
  const seen = seenAlerts.get(slot);
  alertRun = {
    slot,
    id,
    seen: seen?.id === id ? seen.points : new Set(),
    prev: null,
    running: false,
    pendingOver: 0,
  };
  return alertRun;
}
const seenAlerts = new Map();
function rememberAlerts(r) {
  seenAlerts.set(r.slot, { id: r.id, points: r.seen });
}
function showTimeAlert(m, point) {
  const c = db.cfg,
    person = m.a.speaker || m.a.type,
    minutes = point / 60;
  const label = point > 0 ? c.early : point === 0 ? c.due : c.over;
  const tone = point < 0 ? "over" : point === 0 ? "due" : point <= 180 ? "last" : point <= 300 ? "near" : "normal";
  const main =
    point > 0
      ? "<span>" + esc(label) + "</span> <b>" + minutes + "</b> <span>分钟</span>"
      : point === 0
        ? "<strong>" + esc(label) + "</strong>"
        : "<span>" + esc(label) + '</span> <b id="overBy">' + duration(m.left) + "</b>";
  const line = point > 0 ? label + " " + minutes + " 分钟" : label;
  alertHost();
  timeAlert.dataset.tone = tone;
  timeAlert.dataset.point = String(point);
  timeAlert.style.setProperty("--hold", c.hold + "s");
  timeAlert.innerHTML = `<div class="alertPanel">
  <div class="alertWho">${face(m.a)}<div class="grow"><h2>${esc(person)}</h2><p>${esc(m.a.title)}</p></div>
  <button type="button" data-dismiss aria-label="关闭计时提醒">知道了${icon("close", 16)}</button></div>
  <div class="alertMessage" aria-hidden="true">${main}</div>
  <div class="alertMeta"><span>${icon("clock", 17)}${m.demo ? "预演" : "现场"} · 计时提醒</span><span id="alertEnd"></span></div>
  <div class="alertLine"></div></div>
  <span class="alertReader" role="alert" aria-atomic="true"></span>`;
  visibleAlert = { point, person, title: m.a.title, expires: stamp() + c.hold * 1000 };
  timeAlert.hidden = false;
  q(".alertReader", timeAlert).textContent = person + "，" + line;
}
function refreshTimeAlert(m) {
  if (!visibleAlert) return;
  if (
    stamp() >= visibleAlert.expires ||
    visibleAlert.person !== (m.a.speaker || m.a.type) ||
    (visibleAlert.point > 0 && !alertMinutes(m).includes(visibleAlert.point / 60)) ||
    visibleAlert.title !== m.a.title
  ) {
    clearTimeAlert();
    return;
  }
  alertHost();
  if (visibleAlert.point < 0) put("overBy", duration(m.left));
  put("alertEnd", clock(m.deadline, true) + " 到点");
}
function updateTimeAlert(m) {
  const seek = previewSeek;
  previewSeek = "";
  if (!m.a.remind || m.waiting || m.v.done) {
    if (visibleAlert) clearTimeAlert();
    alertRun = null;
    return;
  }
  if (document.hidden && !seek) return;
  const r = alertRunFor(m),
    left = m.left,
    running = !!m.v.tick;
  const points = [...alertMinutes(m).map((n) => n * 60), 0, -1];
  const last = r.prev,
    wasRunning = r.running;
  r.prev = left;
  r.running = running;
  // Manual rehearsal jumps intentionally let a director replay the same cue.
  if (seek === "button" || seek === "scrub") {
    r.pendingOver = 0;
    for (const n of r.seen) if (n < left) r.seen.delete(n);
    const point = left < 0 ? -1 : left;
    if (points.includes(left) || (seek === "button" && point === -1)) {
      r.seen.add(point);
      showTimeAlert(m, point);
    } else if (visibleAlert) clearTimeAlert();
    rememberAlerts(r);
    refreshTimeAlert(m);
    return;
  }
  if (seek === "calibrate" || seek === "retime" || (last !== null && left > last)) {
    if (last !== null && left > last) {
      for (const n of r.seen) if (n < left) r.seen.delete(n);
      rememberAlerts(r);
    }
    r.pendingOver = 0;
    if (visibleAlert) clearTimeAlert();
  }
  // Compare with the last sample, since a throttled tab can skip an entire second.
  const changed = last !== null && last !== left;
  const armed = running || wasRunning || seek === "calibrate" || changed;
  if (armed) {
    const crossed = points.filter(
      (p) =>
        !r.seen.has(p) &&
        p >= left &&
        ((last !== null && last > p) ||
          (seek === "calibrate" && p === -1 && left < 0) ||
          (p === left && (seek === "calibrate" || changed || !wasRunning)) ||
          (last === null && p - left < db.cfg.hold)),
    );
    let point = crossed.at(-1);
    // Preserve a distinct zero alert if the clock jumps from positive to negative.
    if (point === -1 && crossed.includes(0) && last > 0 && left >= -2 && !seek) {
      point = 0;
      r.pendingOver = stamp() + 1000;
    }
    if (point !== undefined) {
      for (const p of crossed) if (p >= point) r.seen.add(p);
      rememberAlerts(r);
      if (point <= 0 || point - left < db.cfg.hold) showTimeAlert(m, point);
    }
  }
  if (r.pendingOver && stamp() >= r.pendingOver && left < 0) {
    r.pendingOver = 0;
    r.seen.add(-1);
    rememberAlerts(r);
    showTimeAlert(m, -1);
  }
  refreshTimeAlert(m);
}
