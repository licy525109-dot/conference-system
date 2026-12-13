const $ = (id) => document.getElementById(id),
  q = (sel, e = document) => e.querySelector(sel),
  qa = (sel, e = document) => [...e.querySelectorAll(sel)];
const clone = (o) => JSON.parse(JSON.stringify(o)),
  esc = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
// Only the parent has credentials. This sandbox holds one authorized conference in memory.
let base = { portraits: {} },
  serverOffset = 0,
  conference,
  permissions,
  db,
  role,
  sharedSession;
const key = "live-board",
  stamp = () => Date.now() + serverOffset,
  pad = (n) => ("0" + Math.floor(n)).slice(-2);
const secs = (s) => s.split(":").reduce((v, n, i) => v + Number(n) * [3600, 60, 1][i], 0);
const clock = (t, full = false) =>
  pad((((t % 86400) + 86400) % 86400) / 3600) +
  ":" +
  pad((((t % 3600) + 3600) % 3600) / 60) +
  (full ? ":" + pad(((t % 60) + 60) % 60) : "");
const duration = (x) => {
  x = Math.abs(x);
  return (x >= 3600 ? pad(x / 3600) + ":" : "") + pad((x % 3600) / 60) + ":" + pad(x % 60);
};
const dateText = (s) => Number(s.slice(5, 7)) + "月" + Number(s.slice(-2)) + "日";
const day = (s) => dateText(s) + " 周" + "日一二三四五六"[new Date(s + "T12:00:00").getDay()];
const todaySeconds = () => Math.floor((stamp() / 1000 + 28800) % 86400);
const urlOk = (s) => typeof s === "string" && /^data:image\/(?:jpeg|png|webp|gif);base64,[a-z\d+/=]+$/i.test(s);
const portrait = (i) =>
  i.photo === "none" ? "" : i.photo || (Object.hasOwn(base.portraits, i.speaker) ? base.portraits[i.speaker] : "");
const presets = [
  ["年会绿", "#14583e", "#c42d62", false],
  ["山茶红", "#872846", "#aa2350", false],
  ["靛青蓝", "#243f75", "#305bc6", false],
  ["暗场", "#193e40", "#88e2cd", true],
];
let toastTimer,
  quoteId = "";
function visibleRoles() {
  const permitted = [
    permissions.direct,
    true,
    permissions.time || permissions.direct,
    permissions.notes || permissions.direct,
    permissions.ppt || permissions.direct,
  ];
  return [0, 1, 2, 3, 4].filter((i) => permitted[i] && db.cfg.roleVisible[i]);
}
function resolveRole() {
  const ids = visibleRoles();
  if (!ids.includes(role)) role = ids.find((i) => i !== 1) ?? ids[0] ?? -1;
}
const canDirect = () => role === 0 || role === 2;

function notify(msg) {
  let el = $("config").open ? $("cfgError") : $("notice");
  el.hidden = false;
  el.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (el === $("notice")) el.hidden = true;
    else if (el.textContent === msg) el.textContent = "";
  }, 3800);
}
const sess = () => db.cfg.sessions.find((s) => s.id === db.sid) || db.cfg.sessions[0];
function cueText(m) {
  const c = db.cfg,
    alerts = alertMinutes(m).map((x) => x * 60);
  if (m.v.done) return ["本环节已结束", "请等待导演切换"];
  if (m.waiting) return ["等待开讲", alerts.length ? "首次提醒　剩 " + alerts[0] / 60 + " 分钟" : "到点举牌"];
  const next = alerts.find((n) => n < m.left) ?? 0;
  const hit = alerts.find((n) => n >= m.left && n - m.left < c.hold);
  if (m.left <= 0) return ["举牌「" + (m.left === 0 ? c.due : c.over) + "」", "等待导演确认后再切换"];
  return [
    hit ? "举牌「" + c.early + " " + hit / 60 + " 分钟」" : "暂不举牌",
    "下一次　" + (next ? c.early + " " + next / 60 + " 分钟" : c.due) + "　" + clock(m.deadline - next, true),
  ];
}
function theme(c) {
  const r = document.documentElement;
  r.classList.toggle("night", c.dark);
  r.classList.toggle("largeType", c.scale > 110);
  let st = r.style;
  st.setProperty("--base", c.brand);
  st.setProperty("--accentRaw", c.accent);
  st.setProperty("--size", c.scale / 100);
  st.setProperty("--opacity", c.artOpacity / 100);
  st.setProperty("--artURL", 'url("' + (c.back || base.cover || "") + '")');
  st.setProperty("--heart", 'url("' + (base.heart || "") + '")');
  r.classList.toggle("own-art", !!c.back);
  r.classList.toggle("no-art", !c.art || !(c.back || base.cover));
}
const directions = {
  grid: "M3 4h7v6H3zM14 4h7v6h-7zM3 14h7v6H3zM14 14h7v6h-7z",
  mic: "M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 11v1a7 7 0 0 0 14 0v-1 M12 19v3 M9 22h6",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2",
  quote: "M4 5h6v8l-4 5H4l3-6H4zM14 5h6v8l-4 5h-2l3-6h-3z",
  edit: "M14 5l5 5 M5 14L16 3a2 2 0 0 1 3 0l2 2a2 2 0 0 1 0 3L10 19l-7 2z",
  palette: "M12 3a9 9 0 1 0 0 18c2 0 3-1 2-3s0-3 2-3h2c5 0 5-12-6-12z M7 12h.8M9 8h.8M13 7h.8M17 10h.8",
  agenda: "M4 5h1m4 0h11M4 12h1m4 0h11M4 19h1m4 0h11",
  fullscreen: "M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6",
  pin: "M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  next: "M5 12h14m-6-6 6 6-6 6",
  chev: "M6 9l6 6 6-6",
  prev: "M15 5l-7 7 7 7",
  forward: "M9 5l7 7-7 7",
  play: "M7 4l13 8-13 8z",
  pause: "M8 5v14M16 5v14",
  repeat: "M3 11a9 9 0 1 1 2 7M3 4v7h7",
  calendar: "M4 5h16v16H4zM4 10h16M8 3v4m8-4v4",
  screen: "M3 4h18v13H3zM12 17v4m-4 0h8",
  save: "M20 6L9 17l-5-5",
  back: "M5 12h14M11 6l-6 6 6 6",
  menu: "M5 12h.1m6.9 0h.1m7 0h.1",
  close: "M6 6l12 12M18 6 6 18",
};
Object.assign(directions, {
  people:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8M22 21v-2a4 4 0 0 0-3-3.9M16 3.2a4 4 0 0 1 0 7.6",
  locate: "M12 2v4M12 18v4M2 12h4m12 0h4M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  history: "M3 5v5h5M3.5 10A9 9 0 1 1 5 18M12 7v5l3 2",
  skip: "M5 5l10 7-10 7zM19 5v14",
  bell: "M18 9a6 6 0 0 0-12 0c0 7-3 7-3 8h18c0-1-3-1-3-8M10 20a2.5 2.5 0 0 0 4 0",
  swap: "M3 7h17l-4-4M21 17H4l4 4",
  slide: "M3 3h18v13H3zM12 16v5m-4 0h8M7 12v-2m5 2V6m5 6V8",
  resume: "M4 12a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 8v4l-3 2M15 2H9",
  note: "M4 4h16v16H4zM8 8h8m-8 4h8m-8 4h4",
});
const icon = (i, n = 17) =>
  `<svg aria-hidden="true" height="${n}" width="${n}" stroke="currentColor" fill="none" stroke-linecap="round" stroke-width="1.8" stroke-linejoin="round" viewBox="0 0 24 24"><path d="${directions[i]}"></path></svg>`;
const btn = (id, t, cl = "", extra = "") =>
  `<button type="button" data-act="${id}" class="${cl}" ${extra}>${t}</button>`;
const ib = (id, i, title) => btn(id, icon(i), "square", `title="${esc(title)}" aria-label="${esc(title)}"`);
const opt = (v, t, sel) => `<option value="${esc(v)}" ${sel ? "selected" : ""}>${esc(t)}</option>`;
function face(i, cl = "") {
  let pic = portrait(i);
  return db.cfg.photos && pic ? `<img class="portrait ${cl}" src="${pic}" alt="${esc(i.speaker)}">` : "";
}

// Browser confirm() is unavailable to isolated frames. Keep confirmations modal here.
function ask(text) {
  return new Promise((resolve) => {
    const el = document.createElement("dialog");
    el.className = "decision";
    el.innerHTML =
      '<div class="decisionBody"><h2>确认操作</h2><p></p><div class="row"><span class="stretch"></span><button value="cancel">取消</button><button value="accept" class="primary">确认</button></div></div>';
    el.querySelector("p").textContent = text;
    el.onclick = (e) => {
      if (e.target.matches("button")) el.close(e.target.value);
    };
    el.onclose = () => {
      resolve(el.returnValue === "accept");
      el.remove();
    };
    document.body.append(el);
    el.showModal();
  });
}
