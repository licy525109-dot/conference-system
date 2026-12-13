// New page reports are independent of the timing record. A changed deck must
// start from its own first page, never a previous speaker's legacy page.
function slidePosition(item, clockState, demo) {
  if (!item.ppt) return { pg: 0, n: 0 };
  const pages = item.pages || 0;
  const report = !demo && db.slides[item.id];
  const matches = report && report.basePages === pages && report.speaker === (item.speaker || "");
  const n = matches ? report.total : pages;
  const page = matches ? report.page : report ? 1 : clockState.ppt?.[item.id] || 1;
  return { n, pg: n ? Math.max(1, Math.min(n, page)) : 0 };
}

function mayTurnSlides(m) {
  if (m.demo || !m.a.ppt) return false;
  if (role === 0) return permissions.direct;
  if (db.cfg.roleVisible[4] === false) return false;
  if (role === 4) return permissions.ppt || permissions.direct;
  return role === 2 && (permissions.time || permissions.direct);
}

function pptControls(m) {
  if (!m.a.ppt) return "";
  const manual = mayTurnSlides(m);
  const edit = role === 0 && manual;
  const arrow = (act, glyph, label) =>
    manual ? btn(act, icon(glyph, 15), "square", `aria-label="${label}"`) : "";
  return `<div class="ppt" id="pptInline">${icon("screen", 16)}<span>PPT</span>
    ${arrow("minus", "prev", "上一页")}
    ${edit ? btn("pages", "", "link", 'id="pptValue" title="修改当前页和总页数"') : '<b id="pptValue"></b>'}
    ${arrow("plus", "forward", "下一页")}<small id="pptRemaining"></small></div>`;
}

function slideConsole(m) {
  const a = m.a;
  const speaker = a.speaker || a.type;
  return `<section class="slideDesk" aria-label="PPT 播放台">
   <div class="stage slideStage">
    <div class="slideHeader">
     <span class="phaseMark"><i class="liveDot"></i><span id="phase"></span></span>
     <span>第 ${pad(m.idx + 1)} 项</span>
     <span class="slideClock"><span id="status"></span><b id="count"></b></span>
    </div>
    <div class="slideSpeaker">${face(a)}<div><h2>${esc(speaker)}</h2><p>${esc(a.title)}</p></div></div>
    <div class="meter"><i id="fillBar"></i></div>
   </div>
   ${a.ppt
      ? `<div class="slideWork">
        <div class="slideHeading">${icon("slide", 21)}<h3>放映进度</h3>
          ${btn("pages", icon("edit", 15) + "设置页码", "link")}</div>
        <div class="slideValues" aria-live="polite" aria-atomic="true">
          <div><span>当前页</span><b id="slidePage"></b></div>
          <div><span>总页数</span><b id="slideTotal"></b></div>
          <div><span>剩余页数</span><b id="slideLeft"></b></div>
        </div>
        <div class="slideProgress"><i id="slideFill"></i></div>
        <p id="unknownSlides">请先设置总页数，或连接 WPS 读取放映页码。</p>
        <div class="slideTurn">
          ${btn("minus", icon("prev", 22) + "上一页")}
          ${btn("plus", "下一页" + icon("forward", 22), "primary")}
        </div>
        <div class="slideOptions">
          <form id="slideJump">
            <label for="jumpPage">跳至页码</label>
            <input id="jumpPage" type="number" min="1" step="1" required inputmode="numeric">
            <button type="submit">跳页</button>
          </form>
          <small>方向键或 Page Up / Page Down 翻页</small>
        </div>
      </div>`
      : `<div class="slideIdle">${icon("screen", 34)}<h3>本环节不使用 PPT</h3>
        <p>导演切换到使用 PPT 的环节后，此处将显示放映进度。</p></div>`}
   ${a.ppt ? `<div class="slideHelp">${icon("note", 17)}<span>在上方连接 WPS 并开启同步。手动报页会暂停同步，不会控制 WPS 翻页。</span></div>` : ""}
  </section>`;
}

let lastSlideContext, slideRevision = 0;
function refreshSlides(m) {
  const { a, s, pg, n, demo } = m;
  const context = {
    type: "ppt-context", sid: s.id, itemId: a.id, speaker: a.speaker || "", title: a.title,
    ppt: !!a.ppt, basePages: a.pages || 0, page: pg, total: n, role, demo,
  };
  const encoded = JSON.stringify(context);
  if (encoded !== lastSlideContext) {
    lastSlideContext = encoded;
    send({ ...context, revision: ++slideRevision });
  }
  if (!a.ppt) return;
  if ($("pptInline")) {
    const editing = !!$("pptInline").querySelector('[data-act="pages"]');
    put("pptValue", n ? pg + " / " + n : editing ? "设置 PPT 页数" : "总页数待确认");
    put("pptRemaining", n ? "余 " + (n - pg) + " 页" : "");
  }
  if ($("slidePage")) {
    put("slidePage", n ? String(pg) : "—");
    put("slideTotal", n ? String(n) : "—");
    put("slideLeft", n ? String(n - pg) : "—");
    $("slideFill").style.width = (n ? (100 * pg) / n : 0) + "%";
    $("unknownSlides").hidden = !!n;
    $("jumpPage").max = String(n || 9999);
    $("jumpPage").disabled = q("#slideJump button").disabled = !n;
  }
  const previous = q('[data-act="minus"]'), next = q('[data-act="plus"]');
  if (previous) previous.disabled = !n || pg <= 1;
  if (next) next.disabled = !n || pg >= n;
}

function reportSlide(m, page, total, source = "manual") {
  if (!mayTurnSlides(m) || (role === 2 && total !== m.n)) return;
  if (!Number.isInteger(total) || !Number.isInteger(page) || page < 1 || page > total || total > 9999) return;
  if (source === "wps" && page === m.pg && total === m.n) return;
  if (source !== "wps") {
    // Invalidate an in-flight WPS reading even if we reconfirm the same number.
    lastSlideContext = undefined;
    send({ type: "ppt-manual" });
  }
  if (source === "settings" && role === 0 && total !== (m.a.pages || 0)) {
    m.a.pages = total;
    saveArea("config", db.cfg);
  }
  const itemId = m.a.id;
  db.slides[itemId] = { page, total, basePages: m.a.pages || 0, speaker: m.a.speaker || "" };
  const data = { sid: m.s.id, itemId, page, total };
  if (source === "wps") send({ type: "save", area: "slides", data, autoRevision: slideRevision });
  else saveArea("slides", data);
  refreshSlides(model());
}

function followSlides(message) {
  if (!db || db.mode !== "live" || role !== 4 || !permissions.ppt || db.cfg.roleVisible[4] === false) return;
  const m = model();
  if (message.revision !== slideRevision || !m.a.ppt || m.s.id !== message.sid || m.a.id !== message.itemId) return;
  reportSlide(m, message.page, message.total, "wps");
}

function moveSlide(m, step) {
  if (!mayTurnSlides(m) || !m.n) return;
  reportSlide(m, m.pg + step, m.n);
}

function pageEdit() {
  const m = model();
  if (!mayTurnSlides(m) || ![0, 4].includes(role)) return;
  mini(
    "PPT 手动报页",
    `<div class="pair">
      <label class="field">当前页<input type="number" min="1" max="9999" required step="1" name="page" value="${m.pg || 1}"></label>
      <label class="field">总页数<input type="number" min="1" max="9999" required step="1" name="n" value="${m.n || ""}"></label>
    </div><p>${role === 0 ? "总页数保存到本环节配置。" : "仅更新现场页码和总页数，保留原议程配置。"}</p>`,
    "保存页码",
    (form) => {
      const page = Number(form.get("page")), total = Number(form.get("n"));
      if (page > total) throw Error("当前页不能超过总页数。");
      const current = model();
      if (current.s.id !== m.s.id || current.a.id !== m.a.id || !mayTurnSlides(current))
        throw Error("当前环节已变更，请重新打开页码设置。");
      reportSlide(current, page, total, "settings");
    },
    false,
  );
}

$("app").addEventListener("submit", (event) => {
  if (event.target.id !== "slideJump") return;
  event.preventDefault();
  if (role !== 4) return;
  const m = model(), field = $("jumpPage");
  reportSlide(m, field.valueAsNumber, m.n);
  field.value = "";
  field.blur();
});

document.addEventListener("keydown", (event) => {
  if (role !== 4 || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey ||
      event.metaKey || event.shiftKey || q("dialog[open]")) return;
  const target = event.target;
  if (target instanceof Element && (target.isContentEditable ||
      target.closest('input, textarea, select, [role="textbox"], [role="combobox"], [contenteditable]'))) return;
  const back = ["ArrowLeft", "ArrowUp", "PageUp"].includes(event.key);
  if (!back && !["ArrowRight", "ArrowDown", "PageDown"].includes(event.key)) return;
  const m = model();
  if (!mayTurnSlides(m) || !m.n) return;
  event.preventDefault();
  if (!event.repeat) moveSlide(m, back ? -1 : 1);
});
