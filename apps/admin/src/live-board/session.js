// This frame has an opaque origin and cannot access cookies or local storage.
const send = (message) => parent.postMessage(message, "*");
let clockTimer, lastTiming;
function saveArea(area, data) {
  send({ type: "save", area, data });
}

function persist() {
  if (db.mode !== "live" || !(permissions.direct || permissions.time)) return;
  sharedSession = db.sid;
  const data = { sid: db.sid, live: db.live };
  const encoded = JSON.stringify(data);
  if (encoded === lastTiming) return;
  lastTiming = encoded;
  saveArea("timing", data);
}

function persistNotes() {
  if (role === 3 && (permissions.direct || permissions.notes)) saveArea("notes", db.notes);
}

function defaultConfig() {
  const date = new Date(stamp() + 28800000).toISOString().slice(0, 10);
  const session = {
    id: "session-1",
    name: "上午场",
    date,
    venue: "",
    items: [
      {
        id: "item-1",
        start: "09:00",
        end: "09:30",
        title: "开场分享",
        speaker: "",
        bio: "",
        src: "",
        note: "",
        script: "",
        type: "分享",
        ppt: false,
        count: true,
        remind: true,
      },
    ],
  };
  return {
    name: conference.title,
    city: "",
    tag: "",
    brand: "#14583e",
    accent: "#c42d62",
    dark: false,
    art: false,
    photos: true,
    logo: "",
    back: "",
    scale: 100,
    artOpacity: 94,
    roles: ["导演台", "主持人", "计时举牌", "金句编辑", "PPT 播放"],
    roleVisible: [true, true, true, true, true],
    alerts: [15, 10, 5, 3],
    hold: 10,
    early: "剩余",
    due: "时间到",
    over: "已超时",
    cue: "请准备串场，等待导演示意。",
    sessions: [session],
  };
}

function showSetup() {
  const intro = permissions.direct
    ? "导入会议配置可一次载入议程、嘉宾照片和视觉设置。也可以新建看板，再逐项编辑。仅本场会议的授权账号可以访问。"
    : "本场会议还没有启用现场看板。请联系导演台配置议程，启用后本页会自动显示。";
  $("app").innerHTML = `<main class="setup"><section>
    <div class="setupTitle">${icon("screen", 22)} 现场看板</div>
    <h1>${esc(conference.title)}</h1><p>${intro}</p>
    ${
      permissions.direct
        ? `<div class="options"><label class="fileBtn">导入会议配置<input id="initialFile" type="file" accept=".json,application/json"></label>
    <button type="button" id="createBoard">新建看板</button></div><strong id="setupError" role="alert"></strong>`
        : ""
    }
    </section></main>`;
  if (!permissions.direct) return;
  async function start(cfg) {
    if (db) return;
    validate(cfg);
    if (
      !(await ask(
        "确认在「" + conference.title + "」启用「" + cfg.name + "」看板？共 " + cfg.sessions.length + " 个场次。",
      ))
    )
      return;
    if (db) return;
    initialize(cfg);
    saveArea("config", cfg);
  }
  $("createBoard").onclick = () => start(defaultConfig());
  $("initialFile").onchange = async (event) => {
    const input = event.target,
      file = input.files[0];
    if (!file) return;
    try {
      if (file.size > 8e6) throw Error("文件超过 8 MB，请减少图片后重试。");
      const json = JSON.parse(await file.text());
      await start(json.cfg);
    } catch (error) {
      put("setupError", "导入失败，请检查配置文件。" + error.message);
    } finally {
      input.value = "";
    }
  };
}

function initialize(cfg, timing, notes, slides) {
  validate(cfg);
  base = cfg.assets || { portraits: {} };
  sharedSession = cfg.sessions.find((s) => s.id === timing?.sid)?.id || cfg.sessions[0].id;
  db = { cfg, sid: sharedSession, live: timing?.live || {}, demo: {}, notes: notes || {}, slides: slides || {}, mode: "live" };
  render();
  lastTiming = JSON.stringify({ sid: db.sid, live: db.live });
  if (!clockTimer) clockTimer = setInterval(tick, 250);
}

function sync(snapshot) {
  const offset = snapshot.serverTime - Date.now();
  if (!db || Math.abs(offset - serverOffset) > 500) serverOffset = offset;
  permissions = snapshot.permissions;
  if (!db) {
    if (snapshot.config) initialize(snapshot.config, snapshot.timing, snapshot.notes, snapshot.slides);
    else if (!$("app").firstElementChild) showSetup();
    return;
  }
  // A page turn must not tear down a running stopwatch, dialog or text composition.
  if ("slides" in snapshot) db.slides = snapshot.slides || {};
  if (!snapshot.config && !snapshot.timing && !snapshot.notes) {
    if ("slides" in snapshot) refreshSlides(model());
    return;
  }
  const playing = role === 4 && !snapshot.config ? model() : null;
  const writer =
    role === 3 && ["draft", "original"].includes(document.activeElement?.id) ? document.activeElement : null;
  const selection = writer && [writer.id, writer.selectionStart, writer.selectionEnd];
  const previousQuote = quoteId;
  if (snapshot.config || snapshot.timing) q(".decision[open]")?.close();
  if (snapshot.config) {
    validate(snapshot.config);
    db.cfg = snapshot.config;
    base = db.cfg.assets || { portraits: {} };
    if ($("config").open) {
      staleSettings = true;
      notify("另一位导演修改了设置，请导出草稿后重新打开。");
    }
  }
  if (snapshot.timing) {
    db.live = snapshot.timing.live;
    sharedSession = snapshot.timing.sid;
    lastTiming = JSON.stringify(snapshot.timing);
  }
  if (snapshot.notes) db.notes = snapshot.notes;
  if (!db.cfg.sessions.some((s) => s.id === sharedSession)) sharedSession = db.cfg.sessions[0].id;
  if (db.mode === "live" || !db.cfg.sessions.some((s) => s.id === db.sid)) db.sid = sharedSession;
  if (playing && playing.s.id === db.sid && playing.a.id === state().id) {
    // Keep the operator's jump field and page dialog intact on unrelated clock writes.
    const m = model();
    refreshSlides(m);
    if (snapshot.timing) {
      q(".follow").outerHTML = nextSection(m);
      tick();
    }
    return;
  }
  if ($("mini").open && (snapshot.config || snapshot.timing)) {
    $("mini").close();
    notify("现场进度已更新，请重新打开操作框。");
  }
  // Receiving a cue during Chinese IME composition must not unmount the notes editor.
  if (writer && !snapshot.config && !snapshot.notes) {
    const left = q(".left");
    const m = model();
    left.innerHTML = '<div class="box mainBox">' + stage(m) + "</div>";
    const header = document.createElement("template");
    header.innerHTML = head(m);
    q(".venueBar").replaceWith(header.content.querySelector(".venueBar"));
    refreshSlides(m);
    tick();
    return;
  }
  render();
  if (draft) theme(draft);
  if (selection && previousQuote === quoteId && $(selection[0])) {
    const field = $(selection[0]);
    field.focus({ preventScroll: true });
    field.setSelectionRange(selection[1], selection[2]);
  }
}

window.addEventListener("message", (event) => {
  if (event.source !== parent || !event.data) return;
  const { type, snapshot } = event.data;
  if (type === "host-access" && db) {
    permissions.host = true;
    if (role === 1) render(false);
    return;
  }
  if (type === "ppt-auto") return followSlides(event.data);
  if (type === "ppt-frame") return receiveSlideFrame(event.data);
  if (type === "init" && !conference) conference = event.data.conference;
  else if (type !== "update" || !conference) return;
  try {
    sync(snapshot);
  } catch (error) {
    clearInterval(clockTimer);
    clearSlideFrame();
    $("app").textContent = "无法载入看板，请重新加载。" + error.message;
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && db) tick();
});
send({ type: "ready" });
