function rolePicker(c) {
  const ids = visibleRoles(),
    symbols = ["grid", "mic", "clock", "quote", "slide"];
  if (!ids.length) return `<div class="oneRole">${icon("screen")}只读展示</div>`;
  const label = (i) => icon(symbols[i], 17) + `<span>${esc(c.roles[i])}</span>`;
  if (ids.length === 1) return `<div class="oneRole">${label(ids[0])}</div>`;
  return `<nav class="rolesBar" aria-label="切换岗位">${ids.map((i) => btn("role:" + i, label(i), "role", `aria-pressed="${role === i}" title="${esc(c.roles[i])}"`)).join("")}</nav>`;
}
function head(m) {
  const c = db.cfg,
    { s, demo } = m;
  const logo =
    c.logo === "none" || !(c.logo || base.logo)
      ? ""
      : `<img class="logo" alt="会议标志" src="${c.logo || base.logo}">`;
  const dates = [...new Set(c.sessions.map((x) => x.date))].sort();
  const tool = (k, i, text) =>
    btn(k, icon(i, 17) + `<span>${text}</span>`, "tool", `aria-label="${text}" title="${text}"`);
  const choice = (id, aria, i, t, items) =>
    `<label class="control">${icon(i, 16)}<span>${esc(t)}</span>${icon("chev", 14)}<select id="${id}" aria-label="${aria}">${items}</select></label>`;
  const dayText = choice(
    "day",
    "选择日期",
    "calendar",
    day(s.date),
    dates.map((d) => opt(d, day(d), s.date === d)).join(""),
  );
  const sessionText = choice(
    "session",
    "选择场次",
    "agenda",
    s.name,
    c.sessions
      .filter((x) => x.date === s.date)
      .sort((a, b) => a.items[0].start.localeCompare(b.items[0].start))
      .map((x) => opt(x.id, x.name + "　" + x.items[0].start, s.id === x.id))
      .join(""),
  );
  return `<header class="mast"><div class="frame top">
 <div class="identity">${logo}<div class="nameline">${[c.tag, c.city].filter(Boolean).map((text) => `<span>${esc(text)}</span>`).join("")}</div></div>
 ${rolePicker(c)}
 <div class="tools">${permissions.direct && !demo ? tool("roles", "people", "岗位显示") + tool("look", "palette", "视觉与内容") + tool("agenda", "agenda", "议程配置") : ""}</div>
 </div>
 <div class="broadcastBar">
 <strong>场控后台导播中心</strong> <span aria-hidden="true">-</span> <h1 title="${esc(c.name)}">${esc(c.name)}</h1>
 </div></header>
 <section class="frame venueBar">
 <div class="row selectors">${!canDirect() ? `<strong>${day(s.date)}</strong><strong>${esc(s.name)}</strong>` : dayText + sessionText}</div>
 ${s.venue ? `<div class="place">${icon("pin", 16)}<span>${esc(s.venue)}</span></div>` : ""}
 <div class="timeZone"><span class="mode ${demo ? "" : "real"}">${demo ? "预演" : "现场"}</span><time id="clock"></time>${canDirect() ? btn("mode", icon("swap", 14) + `<span>${demo ? "切换现场" : "切换预演"}</span>`, "link") : ""}</div>
 </section>`;
}
// A corrupt upload should never leave a broken or stale portrait on stage.
document.addEventListener("error", (event) => {
  const img = event.target;
  if (img instanceof HTMLImageElement && img.classList.contains("stagePortrait")) {
    img.parentElement?.classList.remove("speakerScene");
    img.remove();
  }
}, true);
function stage(m) {
  const { a, v, idx, demo, waiting } = m,
    active = role === 0 || role === 2;
  const nextAlerts = alertMinutes(m);
  const alertHint = a.remind
    ? nextAlerts.length
      ? "提前 " + nextAlerts.join("、") + " 分钟提醒"
      : "到点及超时提醒"
    : "";
  const ppt = pptControls(m);
  const speaker = a.speaker || a.type,
    hasIntro = a.bio && a.bio.length <= 45;
  const picture = db.cfg.photos && a.speaker && portrait(a);
  return `<section class="stage" aria-label="当前环节">
 ${picture ? "" : '<div class="backArt"></div>'}
 <div class="stageBody">
 <div class="stageBanner"><span class="phaseMark"><span class="liveDot"></span><span id="phase"></span></span>
 <span>第 ${pad(idx + 1)} 项</span>${a.speaker ? `<span class="sep"></span><span>${esc(a.type)}</span>` : ""}
 ${!demo && (role === 0 || role === 1) && (permissions.direct || permissions.host)
    ? btn("hostDesk", icon("mic", 16) + "主持工作台", "hd-open") : ""}
 ${role === 0 && !demo ? btn("edit:" + a.id, icon("edit", 15) + "编辑", "ghost", `aria-label="编辑当前环节"`) : ""}</div>
 ${picture ? `<div class="speakerScene"><img class="stagePortrait" src="${picture}" alt="${esc(a.speaker)}">` : ""}
 <div class="heroTitle"><div>
 <h2 class="${speaker.length > 12 ? "many" : ""}">${esc(speaker)}</h2>
 ${hasIntro ? `<div class="intro">${esc(a.bio)}</div>` : ""}</div></div>
 <h3>${esc(a.title)}</h3>
 <div class="ticker"><div class="count" id="count"></div><div class="tickNote"><span id="status"></span><span id="elapsed"></span></div></div>
 ${picture ? "</div>" : ""}
 <div class="meter"><i id="fillBar"></i></div>
 <div class="when"><span class="original">原定 <b>${a.start}–${a.end}</b></span>${waiting ? (alertHint ? `<span class="cuePlan">${icon("bell", 15)}${esc(alertHint)}</span>` : "") : `<span id="actual"></span><span id="deadline"></span>`}</div>
 </div></section>
 <div class="sessionEstimate" id="sessionEstimate" aria-label="本场进度"><span id="sessionDrift"></span><span id="sessionEnd"></span></div>
 ${m.transfer ? handoffNote(m) : ""}
 ${active || ppt ? `<div class="commands row">${active ? `<div class="timingActions">${timingControls(m)}</div>` : ""}${ppt}</div>` : ""}`;
}
function timingControls(m) {
  const { v, a, next, waiting, full } = m;
  if (v.done) return "<b>本场已结束</b>" + btn("reset", "重新准备") + btn("records", "计时记录", "link");
  const speech = a.count || a.remind;
  const start = waiting ? (speech ? "现在开讲" : "现在开始") : v.tick ? "暂停计时" : "继续计时";
  let out = btn("start", icon(v.tick ? "pause" : "play", 18) + start, waiting || !v.tick ? "primary" : "plain");
  if (!waiting)
    out += btn(
      "endTalk",
      icon("save") + (next ? (speech ? "结束发言" : "结束环节") : "结束本场"),
      v.tick ? "primary" : "plain",
    );
  out += btn("calibrate", icon("resume", 16) + (waiting ? "补录开始" : "校时"), "plain");
  out += btn(
    "duration",
    icon("clock", 16) + "本次 " + minutesText(full),
    "budgetButton",
    'title="临时调整本次总时长"',
  );
  if (!waiting) out += ib("reset", "repeat", "重置本环节计时");
  else if (next && canDirect()) out += btn("advance", "跳过" + icon("skip", 15), "link");
  return out;
}
function handoffNote(m) {
  const last = m.v.records.at(-1);
  const canEdit = [0, 2].includes(role);
  return `<div class="handoff row"><span class="grow">${last ? esc(last.speaker || last.title) + " · 实讲 " + duration(last.elapsed) : "上一环节已结束"}</span><b id="gapClock"></b>
 ${canEdit && !m.demo && last ? btn("fixEnd", "修正结束", "link") : ""}${m.v.handoff && canEdit ? btn("undoEnd", "撤回结束", "link") : ""}</div>`;
}
function checkRow(item, v) {
  let p = v.prep[item.id] || {};
  return `<div class="checks">${[
    ...(item.ppt
      ? [
          ["got", "PPT 已收"],
          ["test", "已试播"],
        ]
      : []),
    ["ready", "已候场"],
  ]
    .map(
      ([k, t]) =>
        `<label><input type="checkbox" data-prep="${k}" data-id="${item.id}" ${p[k] ? "checked" : ""}>${t}</label>`,
    )
    .join("")}</div>`;
}
function nextSection(m) {
  const { next: b, v } = m;
  return `<section class="follow box"><div class="row nextHeading">
 <strong>${icon("forward", 17)}${b ? "下一环节" : "最后一个环节"}</strong><span id="forecast"></span><span class="stretch"></span>
 ${b && role === 0 && !m.demo ? btn("edit:" + b.id, icon("edit", 14) + "编辑", "link", 'aria-label="编辑下一环节"') : ""}</div>
 ${
   b
     ? `<div class="nextBody">${face(b)}<div class="grow"><div class="row nextName"><b>${esc(b.speaker || b.type)}</b><small>原定 ${b.start}–${b.end}</small></div>
 <div class="nextTitle">${esc(b.title)}</div></div></div>
 ${canDirect() ? checkRow(b, v) : role < 0 ? "" : `<p class="muted">状态　${v.prep[b.id]?.ready ? "已候场" : "待确认候场"}${b.ppt ? (v.prep[b.id]?.test ? "，PPT 已试播" : "，PPT 待试播") : ""}</p>`}`
     : '<p class="muted">本场无后续环节。</p>'
 }
 </section>`;
}
function rail(m) {
  const { s, v, idx, after } = m;
  return `<aside class="box rail">
 <div class="row railHead"><h2>${showPlan ? "原定议程" : m.demo ? "预演进度" : "现场进度"}</h2><span class="fraction">${idx + 1} / ${s.items.length}</span><span class="stretch"></span>
 ${role === -1 ? "" : btn("timeline", icon("swap", 14) + (showPlan ? "看进度" : "原议程"), "link", `aria-label="${showPlan ? "看进度" : "看原议程"}"`) + btn("records", icon("history", 15) + "计时记录", "link")}${ib("locate", "locate", "定位当前")}</div>
 <div class="summary"><div>${showPlan ? "原定收场" : v.done ? "实际收场" : "预计收场"} <b ${showPlan ? "" : 'id="finish"'}>${showPlan ? s.items.at(-1).end : ""}</b></div>${showPlan ? "" : '<span id="delay"></span>'}<div class="stretch"></div><span>余 <b>${after.filter((i) => i.count).length}</b> 项分享</span></div>
 <div class="list" id="list">${s.items
   .map((item, j) => {
     const label = item.speaker || item.type,
       act = j === idx,
       prev = j < idx,
       logged = prev && v.records.some((r) => r.id === item.id);
     const photo = face(item, "tiny");
     const badge = act
       ? `<span class="currBadge">${v.done ? "结束" : m.transfer ? "候场" : m.waiting ? "当前" : v.tick ? "进行中" : "已暂停"}</span>`
       : logged && !showPlan
         ? '<span class="actualBadge">已结束</span>'
         : "";
     return `<div class="agendaRow ${act ? "current" : prev ? "earlier" : ""}"><button type="button" class="pick" data-act="pick:${item.id}" title="${esc((canDirect() ? "切至环节　" : "查看环节　") + item.title)}" ${act ? 'aria-current="true"' : ""}>
 <span class="listTime"><span id="from${j}">${item.start}</span><small id="until${j}">${item.end}</small></span>
 <span class="railTrack"><i class="railDot"></i></span>
 ${db.cfg.photos ? photo || `<span class="noPhoto">${icon(item.count ? "mic" : "calendar", 17)}</span>` : ""}
 <span class="listBody"><span class="whoLine"><span class="who">${esc(label)}</span>${badge}</span><span class="listTitle">${esc(item.title)}</span></span></button>
 ${role === 0 && !m.demo ? ib("edit:" + item.id, "edit", "编辑 " + label) : ""}</div>`;
   })
   .join("")}</div></aside>`;
}
function extra(m) {
  const { a, demo, v } = m;
  if (role === 1)
    return `<section class="box brief"><strong>主持手卡</strong><h3 id="hostCue"></h3><p>${esc(a.script || db.cfg.cue)}</p>${a.bio ? `<small>${esc(a.bio)}</small>` : ""}</section>`;
  if (role === 2)
    return `<section class="box brief"><strong>举牌提示</strong><h3 class="bill" id="bill" role="status"></h3><p id="billNext"></p></section>`;
  return "";
}
function notes(m) {
  const all = db.cfg.sessions.flatMap((s) => s.items.map((i) => [s, i]));
  if (!all.find(([, i]) => i.id === quoteId)) quoteId = m.a.id;
  const [ss, ii] = all.find(([, i]) => i.id === quoteId);
  const note = db.notes[quoteId] || {};
  return `<section class="box notebook"><div class="row"><h2>金句工作台</h2><span class="stretch"></span>${btn("follow", "回到当前", "link")}</div>
 <label>金句归属<select id="quoteItem">${db.cfg.sessions.map((s) => `<optgroup label="${esc(dateText(s.date) + " " + s.name)}">${s.items.map((i) => opt(i.id, i.start + " " + (i.speaker || i.type) + "　" + i.title, i.id === quoteId)).join("")}</optgroup>`).join("")}</select></label>
 <label>现场摘录<textarea id="original" rows="5" placeholder="录入或粘贴现场原话，每行一条">${esc(note.original)}</textarea></label>
 <div class="row"><span class="muted">选择原话加入送审稿</span></div><div id="candidates"></div>
 <label>送审稿<textarea id="draft" rows="6" placeholder="可直接编辑，交由嘉宾确认">${esc(note.draft)}</textarea></label>
 <div class="row wrap"><span id="decision"></span><span class="stretch"></span>${btn("copy", "复制送审稿") + btn("approved", "标记已确认", "primary")}</div>
 <p class="muted">按环节同步至本场会议。修改定稿后需重新确认。</p></section>`;
}
function rehearsal(m) {
  if (!m.demo || ![0, 2].includes(role)) return "";
  return `<div class="rehearsal box"><div class="row"><b>预演时间轴</b><input id="scrub" aria-label="调整预演进度" type="range" min="0" max="${m.full + 600}" value="${m.elapsed}"><span id="played"></span></div>
 <div class="row wrap">${alertMinutes(m)
   .map((n) => btn("jump:" + (m.full - n * 60), "剩 " + n + " 分"))
   .join("")}${btn("jump:" + m.full, esc(db.cfg.due)) + btn("jump:" + (m.full + 120), esc(db.cfg.over))}</div>
 <p class="previewHint">${m.a.remind ? "点击上方时间节点可预览弹窗，预演计时会暂停。" : "本环节未开启计时弹窗，可在「议程配置」中勾选。"}</p></div>`;
}
function locate() {
  const target = q(".agendaRow.current");
  if (!target) return;
  let list = $("list");
  list.scrollTop = target.previousElementSibling?.offsetTop || 0;
}
function render(center = true) {
  resolveRole();
  if (role < 0) showPlan = false;
  const m = model(),
    p = $("list")?.scrollTop || 0;
  theme(db.cfg);
  document.title = db.cfg.name + "｜现场看板";
  const notesOn = role === 3;
  document.body.dataset.role = role;
  $("app").innerHTML =
    head(m) +
    `<main class="frame board"><div class="left"><div class="box mainBox">${role === 4 ? slideConsole(m) : stage(m)}</div>${extra(m)}
 ${role !== 3 ? nextSection(m) : ""}
 ${(m.a.note || m.a.bio.length > 45) && ![-1, 2, 4].includes(role) ? `<div class="brief box"><b>现场信息</b>${m.a.bio.length > 45 ? `<p>${esc(m.a.bio)}</p>` : ""}<p>${esc(m.a.note)}</p></div>` : ""}
 ${rehearsal(m)}</div>${notesOn ? notes(m) : rail(m)}</main>${
   role === -1
     ? ""
     : `<footer class="frame statusBar"><span class="saveState" id="saved">${m.demo ? "仅本窗口预演" : "平台北京时间"}</span>
 <span>${m.demo ? "现场计时保持原进度" : "现场计时与所有岗位同步"}</span><span class="stretch"></span>${permissions.direct && !m.demo ? btn("backup", "导入与备份", "link") : role === 3 ? btn("quotes", "导出金句", "link") : ""}</footer>`
 }`;
  const nav = q(".rolesBar"),
    selected = nav && q("[aria-pressed=true]", nav);
  if (selected && nav.scrollWidth > nav.clientWidth)
    nav.scrollLeft +=
      selected.getBoundingClientRect().left -
      nav.getBoundingClientRect().left -
      (nav.clientWidth - selected.offsetWidth) / 2;
  if (notesOn) refreshNotes(true);
  refreshSlides(m);
  tick();
  if ($("list")) center ? locate() : ($("list").scrollTop = p);
}
function put(id, str) {
  let t = $(id);
  if (t && t.textContent !== str) t.textContent = str;
}
function finishTime(seconds, full = false) {
  const day = Math.floor(seconds / 86400);
  return (day > 1 ? day + " 天后 " : day === 1 ? "次日 " : "") + clock(seconds, full);
}
function updateSessionEstimate(m, offDate, difference) {
  const bar = $("sessionEstimate");
  if (!bar) return;
  const { delta, end, v } = m;
  const minutes = Math.floor(Math.abs(delta) / 60);
  const amount = minutes ? minutes + " 分钟" : "不足 1 分钟";
  const phase = v.done ? "本场" : "目前";
  const pace = delta > 0 ? "总超时 " + amount : delta < 0 ? "提前 " + amount : "按计划";
  const late = !offDate && delta > 0;
  bar.classList.toggle("late", late);
  const detail = late ? "本场较原计划延后 " + difference : "";
  if (bar.title !== detail) bar.title = detail;
  put("sessionDrift", (offDate ? "非议程当日" : phase + pace) + "，");
  put("sessionEnd", (v.done ? "实际 " : "预计 ") + finishTime(end, end % 60 !== 0) + " 结束");
}
function updateTimeline(m) {
  if (!$("list") || showPlan) return;
  const history = new Map(m.v.records.map((r) => [r.id, r]));
  for (let i = 0; i < m.s.items.length; i++) {
    const it = m.s.items[i],
      record = history.get(it.id);
    if (i < m.idx && !record) continue;
    const start = i < m.idx ? record.start : i === m.idx ? m.start : m.flow[i - m.idx - 1];
    const end = i < m.idx ? record.end : i === m.idx ? m.finish : start + secs(it.end) - secs(it.start);
    put("from" + i, clock(start, start % 60 !== 0));
    put("until" + i, clock(end, end % 60 !== 0));
  }
}
function tick() {
  const m = model(),
    { v, full, left, elapsed, now, end, demo, start, delta, a, waiting } = m;
  if (!$("clock")) return;
  const mainValue = v.done ? elapsed : left;
  put("clock", clock(now, true));
  put("count", duration(mainValue));
  $("count").classList.toggle("hours", Math.abs(mainValue) >= 3600);
  const label = a.count || a.remind ? "开讲" : "开始";
  let state = v.done
    ? "已结束"
    : m.transfer
      ? "转场中"
      : waiting
        ? "待" + label
        : v.tick
          ? demo
            ? "预演计时中"
            : "计时中"
          : demo
            ? "预演暂停"
            : "计时暂停";
  put("phase", state);
  put(
    "status",
    v.done ? "实际用时" : waiting ? "本次时长" : left > 0 ? "剩余" : left === 0 ? db.cfg.due : db.cfg.over,
  );
  put("elapsed", waiting || v.done ? "" : (a.count ? "已讲 " : "已用 ") + duration(elapsed));
  if ($("slideZoom").open) put("zoomClock", $("status").textContent + " " + $("count").textContent);
  if (m.transfer) put("gapClock", "转场 " + duration(now - v.readyAt));
  const near = m.s.alerts ? alertMinutes(m).some((n) => n <= 5 && left <= n * 60) : left <= 300;
  q(".stage").dataset.danger = waiting || v.done ? "ok" : left <= 0 ? "over" : near ? "near" : "ok";
  $("fillBar").style.width = Math.min(100, (100 * elapsed) / full) + "%";
  put("actual", (demo ? "模拟" : "实际") + label + " " + (waiting ? "--:--:--" : clock(start, true)));
  put("deadline", v.done ? "实际结束 " + finishTime(m.finish, true) : "预计结束 " + finishTime(m.deadline, true));
  const drift = Math.abs(delta),
    mins = Math.floor(drift / 60),
    hours = Math.floor(mins / 60);
  const difference =
    (hours ? hours + "小时" : "") + (mins % 60 ? (mins % 60) + "分" : "") + (drift % 60 ? (drift % 60) + "秒" : "");
  const offDate =
    !demo && new Date(m.origin * 1000).toISOString().slice(0, 10) !== m.s.date && (!waiting || m.transfer);
  if ($("delay")) $("delay").dataset.pace = offDate ? "off" : delta > 0 ? "late" : delta < 0 ? "early" : "on";
  updateSessionEstimate(m, offDate, difference);
  put("finish", finishTime(end, end % 60 !== 0));
  put("delay", offDate ? "非议程当日" : delta ? (delta > 0 ? "延后 " : "提前 ") + difference : "按计划");
  put("forecast", m.next ? "预计 " + clock(m.flow[0], true) + " 开始" : "");
  updateTimeline(m);
  put(
    "hostCue",
    v.done
      ? "准备转场"
      : waiting
        ? "准备开场"
        : !v.tick
          ? "计时已暂停"
          : left <= 0
            ? "请留意导演的交接信号"
            : near && left <= 180
              ? "准备接话"
              : near
                ? "核对下一位串词"
                : "留意分享进度",
  );
  const [cue, next] = cueText(m);
  put("bill", cue);
  put("billNext", next);
  if ($("scrub")) {
    $("scrub").value = elapsed;
    put("played", duration(elapsed));
  }
  hostDesk.tick(m);
  updateTimeAlert(m);
}
function refreshNotes(lines) {
  const n = db.notes[quoteId] || {},
    can = !!n.draft?.trim();
  put("decision", n.ok ? "已确认" : "待确认");
  let copy = q('[data-act="copy"]');
  copy.disabled = !can;
  copy.textContent = n.ok ? "复制定稿" : "复制送审稿";
  q('[data-act="approved"]').disabled = !can || !!n.ok;
  if (lines)
    $("candidates").innerHTML = (n.original || "")
      .split("\n")
      .map((t, j) => (t.trim() ? btn("line:" + j, "＋ " + esc(t), "quoteLine") : ""))
      .join("");
}
