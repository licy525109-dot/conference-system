function mini(title, content, label, submit) {
  const form = $("miniForm");
  form.innerHTML = `<h2>${esc(title)}</h2>${content}<div id="miniErr" role="alert"></div><div class="row"><span class="stretch"></span>${btn("closeMini", submit ? "取消" : "关闭")}${submit ? `<button class="primary" type="submit">${esc(label)}</button>` : ""}</div>`;
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!submit) return;
    try {
      submit(new FormData(form));
      $("mini").close();
      persist();
      render();
      window.scrollTo(0, 0);
    } catch (err) {
      put("miniErr", err.message);
    }
  };
  $("mini").showModal();
}
function changeItem(id) {
  const m = model(),
    i = m.s.items.find((x) => x.id === id);
  if (!i) return;
  const detail = `<p>${i.start} – ${i.end}　${esc(i.type)}</p><h3>${esc(i.title)}</h3><p>${esc(i.speaker)}　${esc(i.bio)}</p><p>${esc(i.note)}</p>${role === 1 ? `<p>${esc(i.script)}</p>` : ""}`;
  if (!canDirect() || m.a.id === id) {
    mini(i.speaker || i.type, detail);
    return;
  }
  if (!m.demo && !m.waiting && !m.v.done) {
    mini(
      "切换当前环节",
      detail +
        '<p>确认时结束并记录当前发言。下一位可先候场，实际开讲时再点开始。</p><label class="fieldCheck"><input name="auto" type="checkbox">下一位正在开讲，立即计时</label>',
      "确认切换",
      (f) => transition(id, f.has("auto")),
    );
    return;
  }
  transition(id);
  persist();
  render();
  window.scrollTo(0, 0);
}
function jump(n, preview = false) {
  let m = model(),
    v = m.v;
  if (!m.demo) return;
  if (v.done) resetClock(v);
  v.started ??= m.start;
  v.spent = n;
  v.tick = 0;
  v.done = false;
  v.handoff = null;
  previewSeek = preview ? "button" : "scrub";
}
function calibrate() {
  const initial = model(),
    first = initial.waiting,
    dayOffset = Math.floor(initial.now / 86400);
  const value = first ? initial.now : initial.start;
  mini(
    first ? "补录开讲时间" : "校准开讲时间",
    `<p>${esc(initial.a.speaker || initial.a.type)}　分配 ${minutesText(initial.full)}</p>
 <label class="field">实际开始时间<input name="start" type="time" step="1" value="${clock(value, true)}" required></label>
 ${dayOffset > 0 ? '<label class="field">开讲日期<select name="day">' + [dayOffset - 1, dayOffset].map((n) => opt(n, n === dayOffset ? "今天" : "昨天", n === Math.floor(value / 86400))).join("") + "</select></label>" : ""}
 <p>${initial.demo ? "按预演时钟计算。" : "按平台北京时间计时。"}${first ? "保存后立即按已讲时长启动计时。" : "已暂停的时间会扣除，当前计时状态不变。"}原议程保持不变。</p>`,
    first ? "补录并开始" : "确认校时",
    (f) => {
      const m = model(),
        v = m.v,
        actual = secs(f.get("start")) + Number(f.get("day") || 0) * 86400;
      const d = m.now - actual - m.pause;
      if (actual > m.now) throw Error("开讲时间不能晚于当前时刻。");
      if (d < 0) throw Error("开讲时间过晚，无法保留已暂停的时长。");
      if (v.readyAt != null && actual < v.readyAt) throw Error("开讲时间早于上一位的实际结束时间。");
      if (first) v.runId = newRunId();
      Object.assign(v, {
        started: actual,
        origin: m.origin,
        target: m.full,
        spent: d,
        tick: first || v.tick ? m.t : 0,
        done: false,
        handoff: null,
      });
      previewSeek = "calibrate";
    },
  );
}
function pageEdit() {
  const m = model();
  mini(
    "PPT 手动报页",
    `<div class="pair"><label class="field">当前页<input type="number" min="1" max="9999" required step="1" name="page" value="${m.pg || 1}"></label><label class="field">总页数<input type="number" min="1" max="9999" required step="1" name="n" value="${m.n || ""}"></label></div><p>总页数保存到本环节配置。</p>`,
    "保存页码",
    (f) => {
      const p = +f.get("page"),
        n = +f.get("n");
      if (p > n) throw Error("当前页不能超过总页数。");
      if (n !== m.n)
        for (const other of [db.live[m.s.id], db.demo[m.s.id]])
          if (other) {
            delete other.ppt[m.a.id];
            if (other.prep[m.a.id]) other.prep[m.a.id].test = false;
          }
      if (n !== m.n) {
        m.a.pages = n;
        saveArea("config", db.cfg);
      }
      m.v.ppt[m.a.id] = p;
    },
  );
}
function getNote() {
  return (db.notes[quoteId] ??= { draft: "", original: "", ok: false });
}
function exportNotes() {
  const active = db.cfg.sessions
    .flatMap((s) =>
      s.items
        .filter((i) => db.notes[i.id]?.draft || db.notes[i.id]?.original)
        .map((i) => {
          const n = db.notes[i.id];
          return [
            s.date + " " + i.start + " " + s.name,
            i.speaker + " " + i.title,
            "原话",
            n.original,
            n.ok ? "已确认" : "待确认",
            n.draft,
          ].join("\n");
        }),
    )
    .join("\n\n");
  const text = active;
  if (!text) return notify("还没有金句记录");
  download(text, "text/plain;charset=utf-8", db.cfg.name + "-现场金句.txt");
}
document.addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-act]");
  if (!button || button.disabled) return;
  const [k, arg] = button.dataset.act.split(":"),
    m = model(),
    { v, demo, a, n, pg } = m;
  if (
    ["tab", "theme", "original", "nologo", "json", "roles", "look", "agenda", "backup", "edit", "pages"].includes(
      k,
    ) &&
    (!permissions.direct || demo)
  )
    return;
  if (
    [
      "start",
      "reset",
      "plus",
      "minus",
      "mode",
      "calibrate",
      "advance",
      "jump",
      "duration",
      "undoEnd",
      "fixEnd",
      "endTalk",
    ].includes(k) &&
    !canDirect()
  )
    return;
  if (["quotes", "line", "approved"].includes(k) && !(permissions.direct || permissions.notes)) return;
  switch (k) {
    case "tab":
      return displayPanel(arg);
    case "theme":
      [, draft.brand, draft.accent, draft.dark] = presets[+arg];
      dirty = true;
      return displayPanel("look");
    case "original":
      draft[arg] = "";
      if (arg === "back") draft.art = true;
      dirty = true;
      return displayPanel("look");
    case "nologo":
      draft.logo = "none";
      dirty = true;
      return displayPanel("look");
    case "json":
      return exportDraft();
    case "quotes":
      return exportNotes();
    case "roles":
    case "look":
    case "agenda":
    case "backup":
      return openSettings(k);
    case "edit":
      return openSettings("agenda", arg);
    case "closeMini":
      return $("mini").close();
    case "locate":
      return locate();
    case "timeline":
      showPlan = !showPlan;
      return render(false);
    case "duration":
      return editDuration(m);
    case "records":
      return openRecords();
    case "exportRecords":
      return downloadRecords();
    case "undoEnd":
      return undoEnd(m);
    case "fixEnd":
      return fixHandoff(m);
    case "endTalk":
      return endAndWait(m);
    case "role":
      if (demo && ![0, 2].includes(+arg)) {
        db.mode = "live";
        db.sid = sharedSession;
      }
      if (!visibleRoles().includes(+arg)) return;
      role = +arg;
      if (role === 3 && !quoteId) quoteId = a.id;
      render();
      return;
    case "mode":
      if (!demo) sharedSession = db.sid;
      db.mode = demo ? "live" : "demo";
      db.sid = sharedSession;
      quoteId = "";
      render();
      notify(demo ? "已返回现场" : "仅本窗口预演，不改变现场进度");
      return;
    case "start":
      if (v.done) return;
      if (m.waiting) beginTalk(m);
      else if (v.tick) {
        v.spent = m.elapsed;
        v.tick = 0;
        v.pausedAt = m.now;
      } else {
        v.tick = m.t;
        v.pausedAt = null;
      }
      break;
    case "reset":
      if (
        !demo &&
        !m.waiting &&
        !(await ask(v.done ? "重新准备本环节？已保存的记录将保留。" : "清空本次尚未结束的计时，重新等待开始？"))
      )
        return;
      resetClock(v);
      break;
    case "jump":
      jump(+arg, true);
      break;
    case "calibrate":
      return calibrate();
    case "advance":
      if (m.next) return changeItem(m.next.id);
      return;
    case "pick":
      return changeItem(arg);
    case "minus":
    case "plus":
      v.ppt[a.id] = Math.max(1, Math.min(n, pg + (k === "plus" ? 1 : -1)));
      break;
    case "pages":
      return pageEdit();
    case "follow":
      quoteId = a.id;
      return render();
    case "line": {
      const obj = getNote(),
        line = obj.original.split("\n")[+arg]?.trim();
      if (!line) return;
      obj.draft = [obj.draft, line].filter(Boolean).join("\n");
      obj.ok = false;
      $("draft").value = obj.draft;
      persistNotes();
      return refreshNotes(false);
    }
    case "approved":
      getNote().ok = true;
      persistNotes();
      return refreshNotes(false);
    case "copy":
      try {
        await navigator.clipboard.writeText($("draft").value);
        notify("文案已复制");
      } catch {
        $("draft").select();
        notify("请手动复制选中的内容");
      }
      return;
    default:
      return;
  }
  persist();
  render(false);
});
$("app").oninput = (e) => {
  const i = e.target;
  if (i.id === "scrub") {
    jump(+i.value);
    tick();
    return;
  }
  if (["original", "draft"].includes(i.id)) {
    let n = getNote();
    n[i.id] = i.value;
    if (i.id === "draft") n.ok = false;
    refreshNotes(i.id === "original");
    persistNotes();
  }
};
$("app").onchange = (e) => {
  const i = e.target;
  if (i.id === "day" || i.id === "session") {
    if (!canDirect()) return;
    db.sid =
      i.id === "day"
        ? db.cfg.sessions
            .filter((s) => s.date === i.value)
            .sort((a, b) => a.items[0].start.localeCompare(b.items[0].start))[0].id
        : i.value;
    quoteId = "";
    persist();
    render();
    return;
  }
  if (i.id === "quoteItem") {
    quoteId = i.value;
    return render();
  }
  if (i.dataset.prep && canDirect()) {
    let p = (state().prep[i.dataset.id] ??= {});
    p[i.dataset.prep] = i.checked;
    if (i.dataset.prep === "test" && p.test) p.got = true;
    if (!p.got) p.test = false;
  } else if (i.id !== "scrub") return;
  persist();
  render(false);
};
