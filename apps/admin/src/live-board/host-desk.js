// The shared board owns the clock. This dialog owns a separate, pinned agenda selection.
const hostDesk = (() => {
  const box = $("hostDesk");
  const at = name => q('[data-h="' + name + '"]', box);
  const text = (name, value) => {
    const el = at(name);
    if (el && el.textContent !== value) el.textContent = value;
  };
  const pending = new Map();
  let seq = 0, cycle = 0, polling = 0, timer, disposeDeck, action;
  let current, next, session, item, version, draftDoc, saved, quote, conflict, saving, locked, localChanges;
  let aiEnabled = false, aiContext = "", readSize = 30, lastTab = "notes";
  const identity = (s, a) => ({ sid: s.id, itemId: a.id, speaker: a.speaker || "", title: a.title });
  const same = (a, b) => !!a && !!b && ["sid","itemId","speaker","title"].every(k => a[k] === b[k]);
  const keyOf = a => [a.speaker, a.title].filter(Boolean).join(" · ");
  function request(op, body) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(Error("未收到回复，请检查网络后重试"));
      }, op === "ai" ? 70000 : 34000);
      pending.set(id, { resolve, reject, timeout });
      send({ type: "host-request", seq: id, action: op, body });
    });
  }
  window.addEventListener("message", e => {
    if (e.source !== parent || e.data?.type !== "host-response") return;
    const x = e.data, task = pending.get(x.seq);
    if (!task) return;
    clearTimeout(task.timeout);
    pending.delete(x.seq);
    if (x.error) task.reject(Object.assign(Error(x.error), { status: x.status }));
    else task.resolve(x.data);
  });
  function tick(m) {
    if (!box.open) return;
    if (!permissions.direct && !db.cfg.roleVisible[1]) return revoke();
    text("onStage", m.a.speaker || m.a.title);
    text("timer", $("status").textContent + " " + $("count").textContent);
    const pct = Math.floor(100 * m.elapsed / Math.max(1, m.full));
    text("elapsed", m.waiting ? "待开始" : "已用 " + pct + "%");
    const report = db.slides[m.a.id];
    const reported = report && report.speaker === (m.a.speaker || "") && report.basePages === (m.a.pages || 0);
    text("livePage", !m.a.ppt ? "无 PPT" : !reported || !m.n ? "PPT 未报页" :
      "PPT " + m.pg + " / " + m.n + (m.pg === m.n ? " · 末页" : " · " + Math.round(m.pg / m.n * 100) + "%"));
    at("follow").disabled = saving || same(current, identity(m.s, m.a));
  }
  function notice(str) {
    text("notice", str);
    at("notice").hidden = !str;
  }
  const controls = () => ["save", "read", "history", "startDraft", "suggest", "summarize", "insert", "addRound"];
  function state(msg) {
    text("status", conflict ? "版本冲突 · 本机修改已保留" : msg || (saving ? "正在保存…" :
      localChanges ? "本机修改待保存" : version < 0 ? "正在读取…" : version ? "已同步 · 第 " + version + " 版" : "议程原稿"));
    at("status").dataset.warn = String(!!(conflict || localChanges));
    at("loadRemote").hidden = !conflict;
    for (const name of controls()) at(name).disabled = version < 0 || saving;
    at("save").disabled ||= !localChanges || conflict;
    at("suggest").hidden = at("summarize").hidden = !aiEnabled;
    for (const name of ["agenda","sessions","close"]) at(name).disabled = saving;
    for (const name of ["script","summary"]) at(name).readOnly = saving || version < 0;
    at("roundList").inert = saving;
    send({type:"host-dirty", value: !!(localChanges || saving)});
  }
  function inputs() {
    return { script: at("script").value, summary: at("summary").value,
      rounds: qa(".hd-round", box).map(row =>
        Object.fromEntries(qa("[data-field]", row).map(el => [el.dataset.field, el.value]))) };
  }
  function change() {
    localChanges = saved !== JSON.stringify(inputs());
    notice("");
    state();
  }
  function drawRounds(rounds) {
    at("roundList").innerHTML = rounds.map((r,i) =>
      `<section class="hd-round"><div class="hd-row"><b>第 ${i+1} 轮</b>
       <button data-move="-1" ${i ? "" : "disabled"}>上移</button><button data-move="1" ${i+1===rounds.length?"disabled":""}>下移</button>
       <button data-remove>删除</button></div>
       <label>轮次名称<input data-field="label" maxlength="100" placeholder="奖项或签约主题" value="${esc(r.label)}"></label>
       <label>颁授人 / 签约代表<input data-field="presenter" maxlength="500" value="${esc(r.presenter)}"></label>
       <label>上台名单<textarea rows="4" data-field="recipients" maxlength="5000" placeholder="人名、机构，每行一位">${esc(r.recipients)}</textarea></label>
       <label>现场提示<textarea rows="2" data-field="note" maxlength="1000" placeholder="顺序、站位、合影安排">${esc(r.note)}</textarea></label></section>`).join("");
    at("noRounds").hidden = !!rounds.length;
    text("rounds", "仪式名单" + (rounds.length ? " " + rounds.length : ""));
  }
  function showQuote(value) {
    quote = value || "";
    at("quoteBox").hidden = !quote;
    text("quote", quote);
  }
  function apply(result) {
    if (!result?.doc || !Number.isInteger(result.version)) throw Error("暂时无法读取主持稿");
    draftDoc = result.doc;
    version = result.version;
    if (at("script").value !== draftDoc.script) at("script").value = draftDoc.script;
    if (at("summary").value !== draftDoc.summary) at("summary").value = draftDoc.summary;
    if (JSON.stringify(inputs().rounds) !== JSON.stringify(draftDoc.rounds)) drawRounds(draftDoc.rounds);
    showQuote(result.quote);
    saved = JSON.stringify(inputs());
    localChanges = conflict = false;
    state();
  }
  async function load(force = false) {
    if (!box.open || locked || saving || polling || document.hidden && !force || !current) return;
    const turn = cycle, req = ++seq, baseVersion = version;
    const beforeReload = force && version >= 0 ? JSON.stringify(inputs()) : null;
    polling = req;
    try {
      const result = await request("read", { ...current, version: force ? -1 : version, deckVersion: -1 });
      if (cycle !== turn || locked || saving || baseVersion !== version || polling !== req) return;
      aiEnabled = result.aiEnabled === true;
      if (beforeReload !== null && beforeReload !== JSON.stringify(inputs())) {
        notice("读取期间本机稿件有修改，已保留。请再次核对。");
        return;
      }
      if (result.doc && (force || result.version > version)) {
        if (localChanges && !force) {
          conflict = true;
          state();
        } else if (!action || force) {
          apply(result);
          notice("");
        }
      } else if (version >= 0) {
        if (quote !== result.quote) showQuote(result.quote);
        if (!localChanges) state();
      } else throw Error("暂时无法读取主持稿");
    } catch (e) {
      if (cycle !== turn || locked || saving || polling !== req) return;
      if (e.status === 403) return revoke();
      state(e.status === 409 ? "议程有变，请重新选择环节" : "同步中断，正在重试");
      if (version < 0) notice(e.message);
    } finally {
      if (polling === req) polling = 0;
    }
  }
  async function save() {
    if (saving || version < 0 || conflict || !localChanges) return;
    const turn = cycle, values = inputs();
    saving = true;
    polling = 0;
    notice("");
    state();
    try {
      const result = await request("save", { ...current, ...values, version });
      if (turn !== cycle) return;
      apply(result);
    } catch (e) {
      if (turn !== cycle) return;
      if (e.status === 403) return revoke();
      conflict = e.status === 409;
      notice(conflict ? "其他人可能已改稿。请先复制本机内容，再载入共享版核对。" : e.message + "，本机草稿仍保留。");
    } finally {
      if (turn === cycle) {
        saving = false;
        state();
      }
    }
  }
  function selectTab(name) {
    if (name !== "edit") lastTab = name;
    if (name === "edit" && !matchMedia("(max-width: 759px)").matches) name = lastTab;
    box.dataset.tab = name;
    for (const el of qa("[data-tab]",box)) el.setAttribute("aria-pressed", String(el.dataset.tab === name));
    for (const el of qa("[data-pane]",box)) el.hidden = el.dataset.pane !== lastTab;
    if (lastTab === "deck" && !disposeDeck) {
      const turn = cycle;
      disposeDeck = mountHostDeck(at("deckPanel"), { current, next, request,
        notify: msg => { if (turn === cycle) notice(msg); },
        changed: () => { if (turn === cycle) notice("参考稿已更新，现场放映不受影响。"); } });
    }
  }
  function choose(s, a) {
    cycle++;
    disposeDeck?.();
    disposeDeck = null;
    session = s;
    item = a;
    current = identity(s, a);
    const after = s.items[s.items.indexOf(a) + 1];
    next = after ? identity(s,after) : null;
    aiEnabled = false;
    version = -1;
    polling = 0;
    saved = draftDoc = null;
    saving = localChanges = conflict = false;
    at("sessions").innerHTML = db.cfg.sessions.map(r=>opt(r.id, dateText(r.date)+" · "+r.name,r.id===s.id)).join("");
    at("agenda").innerHTML = s.items.map(i=>opt(i.id,i.start+"　"+keyOf(i),a.id===i.id)).join("");
    text("topic", keyOf(a));
    text("following", next ? keyOf(next) : "本场最后一项");
    text("memo", [a.bio,a.note].filter(Boolean).join("\n"));
    at("memo").hidden = !a.bio && !a.note;
    at("script").value = at("summary").value = "";
    drawRounds([]);
    showQuote("");
    notice("");
    lastTab = /授牌|颁奖|签约/.test(a.type+a.title) ? "rounds" : "notes";
    selectTab(matchMedia("(max-width: 759px)").matches ? "edit" : lastTab);
    state();
    tick(model());
    load(true);
  }
  function dismissPanel() {
    at("panel").hidden = true;
    at("panel").replaceChildren();
    at("body").inert = false;
    action = null;
  }
  function panel(title, html, label, fn) {
    const p = at("panel");
    action = fn || (()=>{});
    at("body").inert = true;
    p.innerHTML = `<section class="hd-sheet"><h2>${esc(title)}</h2><div class="hd-sheet-body">${html}</div>
      <div class="hd-row"><button data-h="cancel">取消</button>${label ? '<button class="primary" data-h="confirm">'+esc(label)+'</button>' : ""}</div></section>`;
    p.hidden = false;
    at("cancel").focus({preventScroll:true});
  }
  function confirmDiscard(fn) {
    if (saving) return;
    if (!localChanges) return fn();
    panel("本机有未保存的修改","<p>继续将放弃当前环节尚未保存的主持词、摘记和名单。</p>","放弃并继续",fn);
  }
  function insert(value) {
    const field = at("script");
    if (!value.trim()) return notice("请先填写内容，选中文字可以只插入选中部分。");
    if (field.value.length + value.length > 12000) return notice("主持词最多 12000 字。");
    selectTab("edit");
    field.focus();
    field.setRangeText(value,field.selectionStart,field.selectionEnd,"end");
    change();
  }
  function preview(value,label,target = "script") {
    const field = at(target);
    panel(label, `<textarea data-h="proposed" aria-label="候选内容" maxlength="${field.maxLength}">${esc(value)}</textarea>
      <p>采用后只替换本机${target==="script"?"主持词":"现场摘记"}，保存后才同步。</p>`, "采用这版", () => {
      const val = at("proposed").value;
      if (val.length > field.maxLength) return notice("内容过长，请缩短后采用。");
      field.value = val;
      selectTab(target === "script" ? "edit" : "notes");
      change();
    });
  }
  function historyPanel() {
    const options = [{script:item.script || "",label:"议程原稿"}, ...draftDoc.history.map(r=>({
      script:r.script, label: new Date(r.at).toLocaleString("zh-CN",{ hour12:false })+" 保存前"
    }))].filter(r=>r.script.trim());
    if (!options.length) return notice("还没有历史稿。修改并保存后，最多保留 8 份旧稿。");
    panel("查看历史稿", '<select data-h="old" aria-label="历史版本">'+options.map((o,i)=>opt(i,o.label,i===0)).join("")+
      '</select><p class="hd-lines" data-h="previous"></p>', "恢复到编辑区", () => {
      at("script").value = options[at("old").selectedIndex].script;
      selectTab("edit");
      change();
    });
    at("old").onchange = () => text("previous",options[at("old").selectedIndex].script);
    at("old").onchange();
  }
  function agendaDraft() {
    const parts = [];
    if (item.count && item.speaker) parts.push("感谢" + item.speaker + "的分享。");
    else if (!next) parts.push("感谢各位的参与。");
    if (next) {
      const following = session.items.find(i => i.id === next.itemId);
      if (next.speaker && following.count) {
        parts.push("接下来，有请" + next.speaker + "为我们带来" + next.title + "。掌声欢迎！");
      } else {
        parts.push("下面进入" + next.title + "。" + (next.speaker ? "有请" + next.speaker + "上台。" : ""));
      }
    } else parts.push("本场活动到这里就告一段落了，谢谢大家！");
    preview(parts.join("\n\n"),"按议程起稿 · 请核对称谓和环节");
  }
  function ai(type) {
    if (!aiEnabled) return;
    const summary = type === "summary";
    if (summary && !at("summary").value.trim()) return notice("先粘贴现场转写或记录关键词，才能整理演讲概要。");
    panel(summary?"整理现场概要":"生成主持词候选稿",`<label>会议背景与写作要求<textarea data-h="context" maxlength="4000" rows="4">${esc(aiContext)}</textarea></label>
      <p>确认后，会议名称、所选环节的嘉宾和主题、参考稿文字、现场摘记和上方要求${summary ? "" : "，以及当前主持稿和下一环节的嘉宾、主题及参考稿文字"}会发送至 DeepSeek，可能产生调用费用。请核对生成内容。</p>
      <p role="status" data-h="aiMsg"></p>`, "确认生成", async () => {
      const active = action;
      aiContext = at("context").value;
      at("confirm").disabled = true;
      text("aiMsg","正在生成，请稍候…");
      try {
        const result = await request("ai",{...current, type, confirmed:true, next:summary ? null : next, context:aiContext, summary:at("summary").value, script:summary ? "" : at("script").value});
        if (action === active) preview(result.text,"AI 候选稿 · 请核对后采用",type);
      } catch(e) {
        if (active !== action) return;
        at("confirm").disabled = false;
        text("aiMsg",e.message+"。可先按议程起稿或手写。");
      }
    });
  }
  function read() {
    const doc = inputs();
    if (!doc.script.trim() && !doc.rounds.length) return notice("请先输入主持词或添加分轮名单。");
    locked = true;
    polling = 0;
    const content = [doc.script.trim(), ...doc.rounds.map((r,i)=>
      ["第 "+(i+1)+" 轮　"+r.label,r.presenter,r.recipients,r.note].filter(Boolean).join("\n"))].filter(Boolean);
    text("copy", content.join("\n\n"));
    text("readTitle", (localChanges ? "本机草稿" : "已锁稿") + " · " + keyOf(item));
    at("body").hidden = true;
    $("hostRead").hidden = false;
    at("copy").style.fontSize = readSize + "px";
    at("copy").scrollTop = 0;
    at("copy").focus({preventScroll:true});
  }
  function exitRead() {
    locked = false;
    $("hostRead").hidden = true;
    at("body").hidden = false;
    load();
  }
  function close() {
    cycle++;
    clearInterval(timer);
    disposeDeck?.();
    disposeDeck = null;
    polling = 0;
    action = current = null;
    if (timeAlert.parentElement === box) document.body.append(timeAlert);
    box.close();
    box.replaceChildren();
    send({ type:"host-dirty", value:false });
  }
  function revoke() {
    close();
    notify("主持工作台权限已变更，请联系管理员。");
  }
  async function click(e) {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    if (b.dataset.tab) return selectTab(b.dataset.tab);
    if (b.hasAttribute("data-remove") || b.hasAttribute("data-move")) {
      const rounds = inputs().rounds, i = qa(".hd-round",box).indexOf(b.closest(".hd-round"));
      if (i < 0) return;
      const render = () => { drawRounds(rounds); change(); };
      if (b.hasAttribute("data-remove")) return panel("删除第 "+(i+1)+" 轮？","<p>保存后才会同步删除这一轮的名单及现场提示。</p>","删除这轮",()=>{
        rounds.splice(i,1);
        render();
      });
      const j = i + Number(b.dataset.move);
      if (rounds[j]) {
        [rounds[j],rounds[i]] = [rounds[i],rounds[j]];
        render();
      }
      return;
    }
    switch (b.dataset.h) {
      case "close": return confirmDiscard(close);
      case "cancel": return dismissPanel();
      case "confirm": {
        const cb = action;
        const result = cb?.();
        if (!result?.then && action === cb && box.open) dismissPanel();
        return;
      }
      case "save": return save();
      case "follow": return confirmDiscard(() => { const m = model(); choose(m.s,m.a); });
      case "loadRemote": return panel("载入共享版？",
        '<p>若载入成功，本机编辑将被替换。请先复制下方内容留存。</p><textarea readonly data-h="backup" aria-label="本机草稿备份">'+
        esc([at("script").value,at("summary").value,...inputs().rounds.map(r=>Object.values(r).join("\n"))].join("\n\n"))+'</textarea>',
        "载入共享版", () => { polling = 0; load(true); });
      case "insert": {
        const t = at("summary");
        return insert(t.value.substring(t.selectionStart,t.selectionEnd)||t.value);
      }
      case "insertQuote": return insert(quote);
      case "history": return historyPanel();
      case "startDraft": return agendaDraft();
      case "suggest": return ai("script");
      case "summarize": return ai("summary");
      case "addRound": {
        const rounds = inputs().rounds;
        if (rounds.length >= 40) return notice("一个环节最多 40 轮。");
        rounds.push({ label:"", presenter:"", recipients:"", note:"" });
        drawRounds(rounds);
        change();
        qa("[data-field=label]",box).at(-1).focus();
        return;
      }
      case "read": return read();
      case "exitRead": return exitRead();
      case "larger":
      case "smaller":
        readSize = Math.max(20,Math.min(60,readSize+(b.dataset.h === "larger"?2:-2)));
        at("copy").style.fontSize = readSize+"px";
        return;
    }
  }
  function open() {
    if (box.open || db.mode !== "live" || !(permissions.direct || permissions.host) || ![0,1].includes(role)) return;
    locked = false;
    aiContext ||= [db.cfg.tag, db.cfg.city].filter(Boolean).join(" · ");
    box.innerHTML = `
      <section data-h="body" class="hd-body">
        <header class="hd-head hd-row">
          <h2>${icon("mic",21)} 主持工作台</h2>
          <div class="hd-live"><span>现场</span><b data-h="onStage"></b><strong data-h="timer"></strong>
            <span data-h="elapsed"></span><span data-h="livePage"></span></div>
          <button data-h="close" aria-label="关闭工作台">${icon("close",20)}</button>
        </header>
        <div class="hd-choices"><select data-h="sessions" aria-label="备稿场次"></select>
          <select data-h="agenda" aria-label="备稿环节"></select><button data-h="follow">回到现场</button></div>
        <div class="hd-main">
          <div class="hd-reference">
            <nav class="hd-tabs" aria-label="备稿资料">
              <button data-tab="edit">主持词</button><button data-tab="notes">现场摘记</button>
              <button data-tab="deck">参考 PPT</button><button data-tab="rounds" data-h="rounds">仪式名单</button>
            </nav>
            <section data-pane="notes" class="hd-notes">
              <h3>收束本段</h3><strong data-h="topic"></strong>
              <p class="hd-lines" data-h="memo"></p>
              <label>演讲概要与关键词<textarea data-h="summary" maxlength="8000" rows="6" placeholder="边听边记，或粘贴现场转写。选中一句就可插入主持词。"></textarea></label>
              <div class="hd-row"><button data-h="insert">插入主持词</button><button data-h="summarize">AI 整理概要</button></div>
              <div data-h="quoteBox" hidden><h3>已确认金句</h3><p class="hd-lines" data-h="quote"></p><button data-h="insertQuote">引用金句</button></div>
            </section>
            <section data-pane="deck" data-h="deckPanel" hidden></section>
            <section data-pane="rounds" hidden>
              <div class="hd-row"><h3>签约、颁奖与授牌</h3><button data-h="addRound">＋ 加一轮</button></div>
              <p data-h="noRounds">按上台顺序添加名单。保存后与本环节的主持词一起同步，读稿时按轮次显示。</p><div data-h="roundList"></div>
            </section>
          </div>
          <section class="hd-edit">
            <div class="hd-next"><span>衔接下一项</span><b data-h="following"></b></div>
            <div class="hd-row hd-tools"><h3>共享主持词</h3><button data-h="startDraft">按议程起稿</button>
              <button data-h="suggest">AI 拟稿</button><button data-h="history">历史稿</button></div>
            <textarea data-h="script" aria-label="共享主持词" maxlength="12000" placeholder="写下本环节的串词，或从议程起稿。&#10;&#10;感谢上位嘉宾，回应刚才的亮点，再引出下一位。"></textarea>
            <small>保存后同步到其他设备。上台读稿时，本机文字和位置固定。</small>
          </section>
        </div>
        <button data-h="notice" hidden></button>
        <footer class="hd-row hd-foot"><span role="status" data-h="status"></span><button hidden data-h="loadRemote">载入共享版</button>
          <button data-h="save">保存同步</button><button class="primary" data-h="read">${icon("mic",17)} 上台读稿</button></footer>
      </section>
      <section id="hostRead" hidden>
        <header class="hd-row"><button data-h="exitRead">退出读稿</button><b data-h="readTitle"></b>
          <button aria-label="缩小字号" data-h="smaller">A−</button><button aria-label="放大字号" data-h="larger">A＋</button></header>
        <div data-h="copy" tabindex="0"></div>
      </section>
      <div class="hd-panel" data-h="panel" hidden></div>`;
    box.onclick = click;
    at("notice").onclick = () => notice("");
    box.oninput = e => {
      if (e.target.matches('[data-h="script"],[data-h="summary"],[data-field]')) change();
    };
    box.oncancel = e => {
      e.preventDefault();
      if (action) dismissPanel();
      else if (locked) exitRead();
      else confirmDiscard(close);
    };
    at("sessions").onchange = e => {
      const s = db.cfg.sessions.find(t=>t.id===e.target.value);
      e.target.value = session.id;
      if (s) confirmDiscard(()=>choose(s,s.items[0]));
    };
    at("agenda").onchange = e => {
      const s = db.cfg.sessions.find(t=>t.id===session.id), i=s?.items.find(t=>t.id===e.target.value);
      e.target.value = item.id;
      if (i) confirmDiscard(()=>choose(s,i));
      else notice("议程已变更，请回到现场重新选择。");
    };
    box.showModal();
    const m = model();
    choose(m.s,m.a);
    timer = setInterval(()=>load(),2000);
  }
  return { open, tick };
})();
