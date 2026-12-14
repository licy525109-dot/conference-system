let draft,
  chosen,
  editor,
  staleSettings = false,
  dirty = false,
  fileBusy = 0,
  currentTab = "agenda";
async function upload(file, kind) {
  if (!/^image\/(png|jpeg|webp)$/i.test(file.type) || file.size > 20e6)
    throw Error("请选择 20 MB 以内的 JPG、PNG 或 WebP。");
  fileBusy++;
  try {
    const src = URL.createObjectURL(file),
      im = new Image();
    try {
      im.src = src;
      await im.decode();
    } finally {
      URL.revokeObjectURL(src);
    }
    const canvas = document.createElement("canvas"),
      long = kind === "back" ? 1400 : kind === "logo" ? 560 : 440;
    let ratio = Math.min(1, long / Math.max(im.width, im.height));
    canvas.width = Math.max(1, Math.round(im.width * ratio));
    canvas.height = Math.max(1, Math.round(im.height * ratio));
    canvas.getContext("2d").drawImage(im, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.87);
  } finally {
    fileBusy--;
  }
}
function parseAlertMinutes(value) {
  return [...new Set(value.split(/[,，、\s]+/).filter(Boolean).map(Number))].sort((a, b) => b - a);
}
function validate(c) {
  const bad = (t) => {
      throw new Error(t);
    },
    okId = (i) => typeof i === "string" && /^[a-zA-Z0-9-]{1,100}$/.test(i) && !Object.hasOwn(Object.prototype, i);
  if (!c || !Array.isArray(c.sessions) || !c.sessions.length || c.sessions.length > 500) bad("至少需要一个场次。");
  if (c.assets) {
    const { cover, logo, heart, portraits } = c.assets;
    if (
      !portraits ||
      Array.isArray(portraits) ||
      typeof portraits !== "object" ||
      [cover, logo, heart, ...Object.values(portraits)].some((value) => value !== "" && !urlOk(value))
    )
      bad("配置中的图片无效。");
  }
  if (new Blob([JSON.stringify(c)]).size > 7500000) bad("配置超过 7.5 MB，请减少图片后重试。");
  if (
    !["name", "tag", "city", "brand", "accent", "due", "over", "early", "cue", "logo", "back"].every(
      (k) => typeof c[k] === "string",
    )
  )
    bad("会议配置字段不完整。");
  if (!["art", "photos", "dark"].every((k) => typeof c[k] === "boolean")) bad("主题选项有误。");
  if (!c.name?.trim()) bad("请在「视觉与内容」中填写会议名称。");
  // Older exports and existing boards have four positions. Keep their labels and switches.
  if (Array.isArray(c.roles) && c.roles.length === 4) c.roles.push("PPT 播放");
  if (!Array.isArray(c.roles) || c.roles.length !== 5 || c.roles.some((r) => typeof r !== "string" || !r.trim()))
    bad("请在「岗位显示」中补全五个岗位名称。");
  if (c.roleVisible === undefined) c.roleVisible = [true, true, true, true, true];
  if (Array.isArray(c.roleVisible) && c.roleVisible.length === 4) c.roleVisible.push(true);
  if (
    !Array.isArray(c.roleVisible) ||
    c.roleVisible.length !== 5 ||
    [...c.roleVisible].some((v) => typeof v !== "boolean")
  )
    bad("岗位显示设置无效。");
  if (c.frameRoles === undefined) c.frameRoles = [true, false, false, false, true];
  if (!Array.isArray(c.frameRoles) || c.frameRoles.length !== 5 ||
      [...c.frameRoles].some((v) => typeof v !== "boolean"))
    bad("PPT 画面权限设置无效。");
  if (
    [c.brand, c.accent].some((i) => !/^#[0-9a-f]{6}$/i.test(i)) ||
    c.scale < 85 ||
    c.scale > 130 ||
    c.artOpacity < 0 ||
    c.artOpacity > 100 ||
    ![c.scale, c.artOpacity, c.hold].every(Number.isFinite)
  )
    bad("检查主题颜色和字号。");
  if ((c.logo && c.logo !== "none" && !urlOk(c.logo)) || (c.back && !urlOk(c.back)))
    bad("请重新选择标志或背景图片。");
  if (
    !Array.isArray(c.alerts) ||
    c.alerts.some((i) => !Number.isInteger(i) || i < 1 || i > 720) ||
    c.hold < 1 ||
    c.hold > 60 ||
    !c.due.trim() ||
    !c.over.trim() ||
    !c.early.trim()
  )
    bad("提醒分钟须为 1 至 720 的整数，显示时长为 1 至 60 秒，提醒文案不能为空。");
  c.alerts = [...new Set(c.alerts)].sort((a, b) => b - a);
  let ids = new Set();
  for (const s of c.sessions) {
    if (
      !["date", "name", "venue"].every((k) => typeof s[k] === "string") ||
      !okId(s.id) ||
      ids.has(s.id) ||
      !s.name?.trim() ||
      !/^\d{4}-\d\d-\d\d$/.test(s.date) ||
      isNaN(Date.parse(s.date)) ||
      new Date(s.date).toISOString().slice(0, 10) !== s.date ||
      !Array.isArray(s.items) ||
      !s.items.length
    )
      bad("请检查场次名称、日期和环节。");
    ids.add(s.id);
    if (s.alerts !== undefined) {
      if (!Array.isArray(s.alerts) || !s.alerts.length || s.alerts.some((i) => !Number.isInteger(i) || i < 1 || i > 720))
        bad(s.name + " 的提前提醒须为 1 至 720 的整数，用逗号分隔，留空沿用全会设置。");
      s.alerts = [...new Set(s.alerts)].sort((a, b) => b - a);
    }
    let prev = "";
    s.items.forEach((i, k) => {
      const err = (t) => bad(s.name + " 第 " + (k + 1) + " 项" + t);
      if (
        !["title", "type", "start", "end"].every((k) => typeof i[k] === "string") ||
        !["ppt", "count"].every((k) => typeof i[k] === "boolean")
      )
        err("数据格式无效");
      if (i.remind == null) i.remind = i.count;
      if (typeof i.remind !== "boolean") err("计时弹窗设置无效");
      if (!okId(i.id) || ids.has(i.id)) err("编号重复或无效");
      ids.add(i.id);
      if (!i.title?.trim() || !i.type?.trim()) err("须填写标题和类型");
      if (![i.start, i.end].every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) || i.start >= i.end)
        err("起止时间有误");
      if (i.start < prev) err("与前一项时间冲突，请调整时间或顺延后续");
      prev = i.end;
      if (i.photo && i.photo !== "none" && !urlOk(i.photo)) err("照片无效");
      if (i.pages != null && (!Number.isInteger(i.pages) || i.pages < 0 || i.pages > 9999))
        err("请填写 0 至 9999 的整页数");
      for (const k of ["speaker", "bio", "note", "script", "src"]) if (typeof i[k] !== "string") i[k] = "";
    });
  }
}
function openSettings(tab, id) {
  if (!permissions.direct || db.mode !== "live") return;
  draft = clone(db.cfg);
  dirty = false;
  staleSettings = false;
  chosen = { sid: db.sid, iid: id || state().id };
  editor = null;
  $("config").showModal();
  displayPanel(tab);
}
async function dismiss(force = false) {
  if (!force && dirty && !(await ask("放弃尚未保存的修改？"))) return;
  $("config").close();
  $("cfgContent").replaceChildren();
  draft = null;
  theme(db.cfg);
}
function roleSettings(box) {
  const jobs = [
    ["grid", "导演台", "切换环节，核对候场和 PPT 进度"],
    ["mic", "主持人", "查看串词、嘉宾介绍和下一环节"],
    ["clock", "计时举牌", "控制发言计时，查看举牌提示"],
    ["quote", "金句编辑", "摘录发言、整理送审稿并确认定稿"],
    ["slide", "PPT 播放", "同步放映进度，校正当前页和总页数"],
  ];
  box.innerHTML = `<section class="roleSettings" aria-labelledby="rolesHeading">
  <div class="rs-heading"><h2 id="rolesHeading">岗位显示</h2>
   <span id="rolesCount"></span><button type="button" id="showAllRoles">全部显示</button>
  </div>
  <p class="rs-intro">勾选「画面」的岗位可查看当前幻灯片。关闭 PPT 播放岗的画面权限后，全场停止共享画面，页码仍可同步。<strong id="hostFrameScope">勾选主持人画面后，本场所有看板账号都能切到主持人查看。</strong></p>
  <div class="rs-list">
   <div class="rs-head" aria-hidden="true"><span>岗位与职责</span><span>显示名称</span><span>PPT 预览</span><span>看板入口</span></div>
   ${jobs
     .map(
       ([symbol, name, description], i) => `<div class="rs-row">
    <div class="rs-job"><span class="rs-icon">${icon(symbol, 20)}</span>
     <div><strong>${name}</strong><small>${description}</small></div></div>
    <label class="rs-name"><span>显示名称</span>
     <input data-role="${i}" aria-label="${name}显示名称" maxlength="12" value="${esc(draft.roles[i])}"></label>
    <label class="rs-frame">
     <input type="checkbox" aria-label="${name}查看 PPT 画面" data-frame-role="${i}" ${i === 1 ? 'aria-describedby="hostFrameScope"' : ""}>画面
    </label>
    <label class="rs-toggle">
     <span aria-hidden="true"></span>
     <input type="checkbox" role="switch" aria-label="显示${name}" data-role-visible="${i}" ${draft.roleVisible[i] ? "checked" : ""}>
    </label>
   </div>`,
     )
     .join("")}
  </div>
  <div class="rs-hint">${icon("screen", 18)}<span id="rolesHint" role="status"></span></div>
 </section>`;
  const switches = [...box.querySelectorAll("[data-role-visible]")];
  const frames = [...box.querySelectorAll("[data-frame-role]")];
  const all = $("showAllRoles");
  function update() {
    const count = draft.roleVisible.filter(Boolean).length;
    $("rolesCount").textContent = "已选 " + count + " / " + jobs.length;
    all.disabled = count === jobs.length;
    switches.forEach((el, i) => {
      el.checked = draft.roleVisible[i];
      el.previousElementSibling.textContent = el.checked ? "显示" : "隐藏";
      frames[i].disabled = !el.checked;
      frames[i].checked = el.checked && draft.frameRoles[i];
    });
    $("rolesHint").textContent =
      count === 0
        ? "保存后进入只读展示。可随时从看板顶部的「岗位显示」恢复入口。"
        : count === 1
          ? "保存后直接展示唯一开启的岗位，自动收起切换栏。"
          : "只保留一个岗位时，切换栏会自动收起。全部关闭后，看板进入只读展示。";
  }
  switches.forEach((el, i) => {
    frames[i].onchange = () => {
      draft.frameRoles[i] = frames[i].checked;
      dirty = true;
    };
    el.onchange = () => {
      draft.roleVisible[i] = el.checked;
      dirty = true;
      update();
    };
  });
  all.onclick = () => {
    draft.roleVisible.fill(true);
    dirty = true;
    update();
  };
  update();
}
function displayPanel(t) {
  if (fileBusy) {
    notify("图片正在处理，请稍候");
    return;
  }
  if (editor) chosen = editor.getSelection();
  editor = null;
  currentTab = t;
  const box = $("cfgContent");
  box.scrollTop = 0;
  $("cfgError").textContent = "";
  $("saveGo").hidden = t !== "agenda";
  $("cfgNav").innerHTML = [
    ["agenda", "议程配置"],
    ["look", "视觉与内容"],
    ["roles", "岗位显示"],
    ["rules", "举牌规则"],
    ["backup", "导入与备份"],
  ]
    .map(([k, label]) => btn("tab:" + k, label, "cfgTab", `aria-pressed="${t === k}"`))
    .join("");
  const tabs = $("cfgNav"),
    current = q("button[aria-pressed=true]", tabs);
  tabs.scrollLeft +=
    current.getBoundingClientRect().left -
    tabs.getBoundingClientRect().left -
    (tabs.clientWidth - current.offsetWidth) / 2;
  if (t === "roles") return roleSettings(box);
  if (t === "agenda") {
    editor = mountAgenda(box, draft, {
      ...chosen,
      esc,
      portrait,
      notify,
      upload,
      changed() {
        dirty = true;
      },
    });
    return;
  }
  const text = (k, label, type = "text", attr = "") =>
    `<label class="field">${label}<input data-opt="${k}" type="${type}" value="${esc(draft[k])}" ${attr}></label>`;
  const flag = (k, t) =>
    `<label class="fieldCheck"><input type="checkbox" data-opt="${k}" ${draft[k] ? "checked" : ""}>${t}</label>`;
  const file = (k, l) =>
    `<div class="row wrap"><label class="fileBtn">${l}<input type="file" data-file="${k}" accept="image/png,image/jpeg,image/webp"></label>${btn("original:" + k, "恢复默认", "link")}${k === "logo" ? btn("nologo", "不显示标志", "link") : ""}</div>`;
  if (t === "look") {
    box.innerHTML = `<div class="lookGrid"><div class="columns">
 <h3>会议标识</h3>${text("name", "会议名称", "text", 'maxlength="100"')}<div class="pair">${text("city", "地区") + text("tag", "副标题")}</div>${file("logo", "更换标志")}
 ${btn("tab:roles", icon("grid") + "岗位显示与名称" + icon("next", 15), "rs-entry")}
 <label class="field">通用主持提醒<textarea rows="2" data-opt="cue">${esc(draft.cue)}</textarea></label></div>
 <div class="columns"><div class="preview"><div class="previewName" id="previewName"></div><div class="stage miniStage"><div class="backArt"></div><div class="stageBody"><div id="previewTalk"></div><b>15:00</b></div></div></div>
 <div class="swatches">${presets.map(([t, b, a], k) => btn("theme:" + k, `<i style="background:${b};box-shadow:5px 0 0 ${a}"></i>${t}`)).join("")}</div>
 <div class="row wrap">${text("brand", "主色", "color") + text("accent", "强调色", "color") + flag("dark", "暗色界面")}</div>
 <div class="row wrap">${flag("art", "看板背景") + flag("photos", "人物照片")}</div>
 ${file("back", "更换看板背景")}
 <div class="pair">${text("artOpacity", "背景可见度", "range", 'min="0" max="100"') + text("scale", "看板字号", "range", 'min="85" max="130" step="5"')}</div>
 </div></div>`;
    preview();
  } else if (t === "rules") {
    box.innerHTML = `<div class="narrow columns"><h2>计时弹窗与举牌</h2><p>在「议程配置」中为每个环节勾选「计时弹窗」。可单独填写「本场提前提醒」，留空沿用全会设置。各岗位都能收到提醒，关闭弹窗不影响计时。</p>
 <label class="field">全会默认提前提醒（分钟，逗号分隔）<input data-opt="alerts" value="${esc(draft.alerts.join(", "))}"></label>
 <div class="pair">${text("hold", "弹窗显示秒数", "number", 'min="1" max="60" step="1"') + text("early", "提前提醒用语") + text("due", "到点用语") + text("over", "超时用语")}</div>
 <p>跳过超出发言时长的节点。时长刚好等于提醒分钟数时，开讲即提示。归零时弹出到点提醒，超时第 1 秒切换为超时弹窗，持续显示已超时长。每个节点只提醒一次，新提醒会替换前一条。</p>
 <h3>时间计算</h3><p>按实际开讲时间加上本次分配时长计算到点时间，暂停和转场单独统计。结束后下一位进入候场，早结束可提前，晚结束会顺延。保留原有议程空档。现场临时调时不改原议程，各场次独立估算。</p></div>`;
  } else {
    box.innerHTML = `<div class="narrow columns"><h2>会议配置</h2><p>导出包含议程、视觉、嘉宾资料与主持串词。请妥善保管。计时和金句按会议独立保存。</p>
 <div class="row wrap">${btn("json", "导出配置 JSON", "primary")}<label class="fileBtn">导入配置<input type="file" id="loadJSON" accept=".json,application/json"></label></div>
 <p>导入后可继续修改，点击保存才会替换本场会议配置。</p>
 <h3>现场记录</h3><div class="row wrap">${btn("quotes", "导出金句文本")}</div></div>`;
  }
}
function preview() {
  if (!draft || !$("previewName")) return;
  theme(draft);
  let el = $("previewName");
  el.innerHTML =
    (draft.logo === "none" || !(draft.logo || base.logo) ? "" : `<img alt="" src="${draft.logo || base.logo}">`) +
    `<b>${esc(draft.name)}</b>`;
  put("previewTalk", model().a.title);
}
async function commit(go) {
  if (staleSettings) return notify("其他导演已更新配置。请先导出草稿，关闭设置后重新打开。");
  if (fileBusy) return notify("请等图片处理完成");
  try {
    validate(draft);
  } catch (e) {
    return notify(e.message);
  }
  if (editor) chosen = editor.getSelection();
  const before = model();
  const slot = draft.sessions.find((s) => s.id === db.sid)?.items.find((i) => i.id === before.a.id);
  const sameSession = chosen.sid === db.sid,
    target = db[db.mode][chosen.sid];
  if (
    db.mode === "live" &&
    !before.waiting &&
    !before.v.done &&
    (!slot ||
      (go && sameSession && chosen.iid !== before.a.id) ||
      slot.start !== before.a.start ||
      slot.end !== before.a.end) &&
    !(await ask("正在计时。切换或移除该环节会结束并记录本次计时。只修改计划时间会保留当前分配时长。确认继续？"))
  )
    return;
  if (
    go &&
    !sameSession &&
    target?.started != null &&
    !target.done &&
    target.id !== chosen.iid &&
    !(await ask("目标场次也在计时。切换会结束并记录该场次的当前环节，确认继续？"))
  )
    return;
  const future = new Map(draft.sessions.flatMap((s) => s.items.map((i) => [i.id, i])));
  const displaced = db.cfg.sessions.flatMap((s) =>
    s.items
      .filter(
        (i) =>
          db.notes[i.id] &&
          (db.notes[i.id].draft || db.notes[i.id].original) &&
          future.get(i.id)?.speaker !== i.speaker,
      )
      .map((i) => ({ i, s })),
  );
  if (staleSettings) return notify("已收到新配置，请重新打开设置。");
  if (displaced.length) return notify("换人或删除前，请先导出并清空对应金句，以免记录错位。");
  if (!before.waiting && !before.v.done && !slot) finishTalk(model());
  const next = go ? chosen.sid : db.sid;
  const changed = db.sid !== next,
    prevCfg = db.cfg;
  db.cfg = draft;
  base = draft.assets || { portraits: {} };
  db.sid = draft.sessions.find((s) => s.id === next)?.id || draft.sessions[0].id;
  for (const s of draft.sessions) {
    const old = prevCfg.sessions.find((t) => t.id === s.id);
    if (!old) continue;
    for (const pool of [db.live, db.demo]) {
      const r = pool[s.id];
      if (!r) continue;
      if (!s.items.some((i) => i.id === r.id)) {
        const prior = old.items.find((i) => i.id === r.id);
        const first = s.items.find((i) => i.start === prior?.start && i.title === prior?.title);
        if (first) {
          r.id = first.id;
          resetClock(r);
        }
      }
      for (const i of s.items) {
        let prev = old.items.find((x) => x.id === i.id);
        if (!prev) continue;
        if (i.pages !== prev.pages || i.ppt !== prev.ppt || i.speaker !== prev.speaker) {
          delete r.ppt[i.id];
          delete r.prep[i.id];
        }
      }
    }
  }
  if (go && state().id !== chosen.iid) transition(chosen.iid);
  if (changed || go) quoteId = "";
  dismiss(true);
  saveArea("config", db.cfg);
  persist();
  render();
}
function download(data, type, file) {
  const u = URL.createObjectURL(new Blob([data], { type })),
    a = document.createElement("a");
  a.href = u;
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 30000);
}
function exportDraft() {
  try {
    validate(draft);
  } catch (e) {
    return notify(e.message);
  }
  download(JSON.stringify({ version: 1, cfg: draft }, null, 2), "application/json", draft.name + "-看板配置.json");
}
function loadDraft(c) {
  validate(c);
  draft = c;
  chosen = { sid: c.sessions[0].id, iid: c.sessions[0].items[0].id };
  editor = null;
  dirty = true;
  displayPanel("agenda");
  notify("已载入草稿，检查后保存");
}
$("config").oncancel = (e) => {
  e.preventDefault();
  dismiss();
};
$("cancelConfig").onclick = $("closeConfig").onclick = () => dismiss();
$("configForm").onsubmit = (e) => {
  e.preventDefault();
  commit(false);
};
$("saveGo").onclick = () => commit(true);
$("cfgContent").oninput = (e) => {
  const el = e.target,
    k = el.dataset.opt;
  if (k) {
    draft[k] =
      el.type === "checkbox"
        ? el.checked
        : k === "alerts"
          ? parseAlertMinutes(el.value)
          : ["range", "number"].includes(el.type)
            ? Number(el.value)
            : el.value;
    dirty = true;
    preview();
  }
  if (el.dataset.role) {
    draft.roles[+el.dataset.role] = el.value;
    dirty = true;
  }
};
$("cfgContent").onchange = async (e) => {
  const el = e.target,
    f = el.files?.[0];
  if (!f) return;
  const owner = draft;
  try {
    if (el.dataset.file) {
      const k = el.dataset.file,
        u = await upload(f, k);
      if (owner !== draft) return;
      draft[k] = u;
      if (k === "back") draft.art = true;
      dirty = true;
      displayPanel("look");
    }
    if (el.id === "loadJSON") {
      if (f.size > 8e6) throw Error("配置文件过大");
      const c = JSON.parse(await f.text());
      if (owner !== draft) return;
      c.cfg.assets ??= draft.assets;
      validate(c.cfg);
      if (await ask("用导入的配置替换当前草稿？")) loadDraft(c.cfg);
    }
  } catch (e) {
    notify("载入失败，" + e.message);
  } finally {
    el.value = "";
  }
};
