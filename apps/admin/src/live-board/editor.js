function mountAgenda(container, cfg, opts) {
  const { esc, notify } = opts;
  const uid = (prefix) =>
    prefix +
    "-" +
    (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2));
  const pad = (n) => String(n).padStart(2, "0");
  const time = (n) => pad(Math.floor(n / 60)) + ":" + pad(n % 60);
  const minute = (t) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : NaN);
  const duration = (i) => minute(i.end) - minute(i.start);
  const newItem = (start = 540, length = 30) => ({
    id: uid("i"),
    start: time(start),
    end: time(start + length),
    title: "新环节",
    speaker: "",
    bio: "",
    type: "主题分享",
    ppt: true,
    count: true,
    remind: true,
    note: "",
    src: "",
    pages: 0,
    photo: "",
    script: "",
  });
  const sessions = cfg.sessions;
  const current = sessions.find((s) => s.id === opts.sid) || sessions[0];
  let session = current,
    item = current.items.find((i) => i.id === opts.iid) || current.items[0];
  let linked = false,
    anchorEnd = minute(item.end);
  const uploads = new WeakMap();
  const getSelection = () => ({ sid: session.id, iid: item.id });
  const dirty = () => opts.changed(session.id, item.id);
  const root = document.createElement("div");
  root.className = "ag-editor";
  container.replaceChildren(root);
  const find = (s) => root.querySelector(s);
  const node = (name) => find('[data-ag="' + name + '"]');
  const field = (name) => find('[data-ag-field="' + name + '"]');
  const button = (name, text, title = text, cls = "") =>
    `<button type="button" data-ag="${name}" class="ag-btn ${cls}" title="${esc(title)}">${text}</button>`;
  const on = (name, fn) => {
    node(name).onclick = fn;
  };
  const typesId = uid("ag-types");
  const types = new Set([
    "主题分享",
    "实战分享",
    "开场",
    "致辞",
    "圆桌",
    "颁奖",
    "签约",
    "培训",
    "赛课",
    "晚宴",
    "签到",
    "休息",
  ]);
  sessions.forEach((s) =>
    s.items.forEach((i) => {
      if (i.type) types.add(i.type);
    }),
  );
  root.innerHTML = `
    <datalist id="${typesId}">${[...types].map((t) => `<option value="${esc(t)}"></option>`).join("")}</datalist>
    <div class="ag-head">
      <div class="ag-pick">
        <select data-ag="sessions" aria-label="选择要编辑的场次"></select>
        ${button("addSession", "＋ 新增场次")}
        ${button("delSession", "删除场次", "删除当前场次及其环节", "ag-danger")}
      </div>
      <div class="ag-meta">
        <label>日期<input type="date" data-ag="date" required></label>
        <label>场次名称<input data-ag="name" required></label>
        <label>地点<input data-ag="venue" placeholder="会场或厅名"></label>
        <label>本场提前提醒（分钟）<input data-ag="alerts" title="用逗号分隔，留空沿用全会设置。时间到和已超时始终保留。"></label>
      </div>
    </div>
    <div class="ag-body">
      <div class="ag-sidebar">
        <div class="ag-listhead"><b data-ag="total"></b>${button("add", "＋ 插入环节", "在当前环节后插入，必要时顺延后续", "ag-main")}</div>
        <select class="ag-mobile" data-ag="quick" aria-label="选择要编辑的环节"></select>
        <div class="ag-list" data-ag="list" aria-label="本场环节"></div>
      </div>
      <div class="ag-edit" data-ag="edit"></div>
    </div>`;
  const sessionLabel = (s) => [s.date, s.name || "未命名场次", s.venue].filter(Boolean).join(" · ");
  function showSession() {
    const sel = node("sessions");
    sel.replaceChildren(...sessions.map((s) => new Option(sessionLabel(s), s.id)));
    sel.selectedIndex = sessions.indexOf(session);
    ["date", "name", "venue"].forEach((k) => {
      node(k).value = session[k] || "";
    });
    node("alerts").placeholder = "默认 " + (cfg.alerts.join("、") || "仅到点及超时");
    node("alerts").value = session.alerts?.join(", ") ?? "";
    node("delSession").disabled = sessions.length < 2;
    node("list").scrollTop = 0;
    showItem();
  }
  function errors() {
    const rows = session.items;
    const out = rows.map((i) => {
      if (!i.start || !i.end) return "请补全时间";
      if (!(duration(i) > 0)) return "结束需晚于开始";
      if (!i.title.trim()) return "请填写环节名称";
      return "";
    });
    rows.forEach((a, i) => {
      for (let j = i + 1; j < rows.length; j++) {
        const b = rows[j];
        if (!(duration(a) > 0 && duration(b) > 0)) continue;
        if (a.end > b.start) {
          const msg = a.start < b.end ? "时间重叠" : "顺序有误";
          out[i] ||= "与第 " + (j + 1) + " 项" + msg;
          out[j] ||= "与第 " + (i + 1) + " 项" + msg;
        }
      }
    });
    return out;
  }
  function list(reveal = false) {
    const rows = session.items,
      ix = rows.indexOf(item),
      warnings = errors();
    const count = warnings.filter(Boolean).length;
    node("total").textContent = "流程 · " + rows.length + " 项" + (count ? "，" + count + " 项待改" : "");
    node("total").classList.toggle("ag-warn", !!count);
    const box = node("list");
    box.innerHTML = rows
      .map(
        (i, k) => `
      <button type="button" class="ag-item" data-index="${k}" aria-current="${ix === k}">
        <span class="ag-num">${pad(k + 1)}</span>
        <span class="ag-title">
          <span class="ag-times">${esc(i.start || "--:--")}–${esc(i.end || "--:--")}
            ${warnings[k] ? '<strong class="ag-warn">' + warnings[k] + "</strong>" : "<span>" + duration(i) + " 分</span>"}
          </span>
          <b>${esc(i.title || "未命名环节")}</b>
          ${i.speaker ? "<small>" + esc(i.speaker) + "</small>" : ""}
        </span>
      </button>`,
      )
      .join("");
    const quick = node("quick");
    quick.replaceChildren(
      ...rows.map(
        (i, k) =>
          new Option(
            (warnings[k] ? "⚠ " : "") +
              pad(k + 1) +
              "　" +
              i.start +
              "　" +
              (i.title || "未命名环节") +
              (i.speaker ? " · " + i.speaker : ""),
            i.id,
          ),
      ),
    );
    quick.selectedIndex = ix;
    if (reveal) {
      const selected = box.children[ix];
      const a = selected.getBoundingClientRect(),
        b = box.getBoundingClientRect();
      if (a.top < b.top) box.scrollTop -= b.top - a.top;
      if (a.bottom > b.bottom) box.scrollTop += a.bottom - b.bottom;
    }
    node("issue").textContent = warnings[ix];
    node("issue").hidden = !warnings[ix];
    node("length").textContent = duration(item) > 0 ? duration(item) + " 分钟" : "待调整";
    node("length").classList.toggle("ag-warn", !!warnings[ix]);
  }
  function portrait() {
    const src = item.photo === "none" ? "" : opts.portrait(item);
    const pic = node("pic");
    pic.textContent = (item.speaker || "").trim().slice(0, 1) || "照";
    if (src) {
      const img = document.createElement("img");
      img.src = src;
      img.alt = "嘉宾照片";
      pic.replaceChildren(img);
    }
    node("upload").disabled = uploads.has(item);
    node("upload").textContent = uploads.has(item) ? "处理中…" : src ? "更换照片" : "上传照片";
    node("auto").disabled = !item.photo;
    node("none").disabled = item.photo === "none";
  }
  async function upload(file) {
    if (!file) return;
    const target = item,
      owner = session,
      token = {};
    uploads.set(target, token);
    portrait();
    try {
      const url = await opts.upload(file, "portrait");
      if (
        uploads.get(target) !== token ||
        !sessions.includes(owner) ||
        !owner.items.includes(target) ||
        !container.contains(root)
      )
        return;
      if (!url) throw Error("没有读取到照片");
      target.photo = url;
      dirty();
      notify("照片已加入草稿");
    } catch (e) {
      if (uploads.get(target) === token) notify(e.message || "照片读取失败，请重试");
    } finally {
      if (uploads.get(target) === token) {
        uploads.delete(target);
        if (target === item && container.contains(root)) portrait();
      }
    }
  }
  function setupSplit() {
    const box = node("split"),
      source = item;
    const names = (source.speaker || "")
      .split(/[、,，;；\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    box.hidden = names.length < 2;
    box.open = false;
    box.replaceChildren();
    if (box.hidden) return;
    box.innerHTML = `
      <summary>按嘉宾拆分计时 · ${names.length} 人共用 ${duration(source) || 0} 分钟</summary>
      <p>按上台顺序填写整分钟。主持人等无需单独计时的人员填 0 跳过。仅在确认拆分后替换原环节。</p>
      <div class="ag-split-grid">${names
        .map(
          (name) => `
        <label>${esc(name)}<input type="number" min="0" step="1" inputmode="numeric" placeholder="分钟"><small></small></label>`,
        )
        .join("")}
      </div>
      <div class="ag-split-footer"><span data-ag="allocation" role="status"></span>
        ${button("applySplit", "应用拆分", "将当前草稿拆成独立计时的环节", "ag-main")}
      </div>`;
    const inputs = [...box.querySelectorAll("input")],
      status = node("allocation");
    function preview() {
      const total = duration(source),
        parts = [];
      let cursor = minute(source.start),
        incomplete = false;
      inputs.forEach((input, k) => {
        const n = input.valueAsNumber,
          start = cursor;
        if (!Number.isInteger(n) || n < 0 || n > total) incomplete = true;
        else if (n) {
          cursor += n;
          parts.push({ speaker: names[k], start: time(start), end: time(cursor) });
        }
        input.nextElementSibling.textContent =
          n === 0 ? "跳过" : incomplete || cursor > minute(source.end) ? "" : time(start) + "–" + time(cursor);
      });
      const sum = cursor - minute(source.start);
      const error = !(total > 0)
        ? "请先调整起止时间"
        : incomplete
          ? "请为每人填写 0 至 " + total + " 的整数"
          : sum !== total
            ? (sum < total ? "还差 " : "超出 ") + Math.abs(total - sum) + " 分钟"
            : parts.length < 2
              ? "至少两位嘉宾需分配时间"
              : "";
      status.textContent =
        (total > 0 ? "合计 " + sum + " / " + total + " 分钟　" : "") + (error || "将拆成 " + parts.length + " 项");
      status.classList.toggle("ag-warn", !!error && !incomplete);
      node("applySplit").disabled = !!error;
      return error ? null : parts;
    }
    box.oninput = preview;
    on("applySplit", async () => {
      const parts = preview(),
        ix = session.items.indexOf(source);
      if (!parts || ix < 0 || item !== source) return;
      if (uploads.has(source)) return notify("请等待照片处理完成");
      if (errors()[ix]) return notify("请先检查该环节的标题和时间");
      const details = parts.map((p) => p.start + "–" + p.end + "  " + p.speaker).join("\n");
      if (
        !(await ask(
          "在草稿中拆分「" +
            source.title +
            "」？后续时间不变。\n" +
            details +
            "\n原串词、备注和集体介绍保留在第一项。照片按姓名重新匹配，个人 PPT 页数需另填。",
        ))
      )
        return;
      const bios = new Map();
      for (const m of (source.bio || "").matchAll(/([^、，。；（）]+)（([^（）]+)）/g)) {
        bios.set(m[1].trim().replace(/^(主持人|嘉宾)[：:]?\s*/, ""), m[2]);
      }
      const note = [source.note, source.bio && "原环节集体介绍　" + source.bio].filter(Boolean).join("\n");
      const rows = parts.map((part, k) => ({
        ...source,
        ...part,
        id: uid("i"),
        remind: source.remind ?? source.count,
        bio: bios.get(part.speaker) || "",
        photo: source.photo === "none" ? "none" : "",
        pages: 0,
        script: k ? "" : source.script || "",
        note: k ? "" : note,
      }));
      session.items.splice(ix, 1, ...rows);
      item = rows[0];
      showItem();
      dirty();
      notify("草稿已拆成 " + rows.length + " 个独立计时环节，后续时间不变");
    });
    preview();
  }
  function showItem() {
    const ix = session.items.indexOf(item);
    const editable = (k, label, hint = "", attrs = "") =>
      `<label>${label}<input data-ag-field="${k}" value="${esc(String(item[k] ?? ""))}" placeholder="${esc(hint)}" ${attrs}></label>`;
    const multi = (k, label, hint) =>
      `<label>${label}<textarea rows="2" data-ag-field="${k}" placeholder="${esc(hint)}">${esc(item[k] || "")}</textarea></label>`;
    const check = (k, label) =>
      `<label class="ag-check"><input type="checkbox" data-ag-field="${k}" ${item[k] ? "checked" : ""}>${label}</label>`;
    item.remind ??= item.count;
    const tail = session.items.length - ix - 1;
    anchorEnd = minute(item.end);
    node("edit").innerHTML = `
      <div class="ag-tools">
        <b>环节 ${pad(ix + 1)}${item.src ? " <small>· " + esc(item.src) + "</small>" : ""}</b>
        <div>${button("up", "上移", "与上一项交换，按各自时长重排时间")}${button("down", "下移", "与下一项交换，按各自时长重排时间")}${button("duplicate", "复制", "复制到当前环节后，必要时顺延后续")}${button("delete", "删除", "删除当前环节", "ag-danger")}</div>
      </div>
      <div class="ag-fields">
        <div class="ag-clock">
          ${editable("start", "开始", "", 'type="time" required')}
          ${editable("end", "结束", "", 'type="time" required')}
          <b data-ag="length"></b>
          <label class="ag-check" title="修改结束时间时，后续环节同步提前或延后，保留时长和空档">
            <input type="checkbox" data-ag="link" ${linked && tail ? "checked" : ""} ${tail ? "" : "disabled"}>同步调整后续 ${tail} 项
          </label>
        </div>
        <div class="ag-warn" role="status" data-ag="issue"></div>
        <div class="ag-pair">
          ${editable("title", "环节名称", "填写标题", "required")}
          ${editable("type", "类型", "选择或输入", 'list="' + typesId + '"')}
        </div>
        <div class="ag-switches">
          ${check("count", "计入后续分享")}${check("remind", "计时弹窗")}${check("ppt", "使用 PPT")}
          <label class="ag-pages">总页数<input data-ag-field="pages" type="number" min="0" step="1" value="${Number(item.pages) || 0}"><small>未知填 0</small></label>
        </div>
        <div class="ag-guest">
          ${editable("speaker", "嘉宾姓名", "非分享环节可留空")}
          <div class="ag-avatar">
            <div class="ag-pic" data-ag="pic"></div>
            <input hidden data-ag="file" type="file" accept="image/*">
            ${button("upload", "上传照片")}${button("auto", "自动匹配", "按嘉宾姓名匹配照片")}${button("none", "不使用", "不显示照片")}
          </div>
        </div>
        <details class="ag-split" data-ag="split" hidden></details>
        ${multi("bio", "嘉宾介绍", "机构、职务及介绍")}
        ${multi("script", "主持串词", "本环节的主持提示或串词")}
        ${multi("note", "备注", "其他现场注意事项")}
      </div>`;
    node("edit").scrollTop = 0;
    node("up").disabled = ix === 0;
    node("down").disabled = !tail;
    node("delete").disabled = session.items.length === 1;
    field("pages").disabled = !item.ppt;
    node("link").onchange = (e) => {
      linked = e.target.checked;
      anchorEnd = minute(item.end);
      if (linked) notify("修改结束时间时，后续环节将同步提前或延后");
    };
    on("upload", () => node("file").click());
    node("file").onchange = (e) => {
      const f = e.target.files[0];
      e.target.value = "";
      void upload(f);
    };
    for (const k of ["auto", "none"])
      on(k, () => {
        uploads.delete(item);
        item.photo = k === "none" ? "none" : "";
        portrait();
        dirty();
      });
    on("up", () => move(-1));
    on("down", () => move(1));
    on("duplicate", () => insert(true));
    on("delete", async () => {
      if (!(await ask("删除「" + item.title + "」？其余环节的时间保持不变。"))) return;
      session.items.splice(ix, 1);
      item = session.items[Math.min(ix, session.items.length - 1)];
      showItem();
      dirty();
    });
    node("edit").oninput = (e) => {
      const input = e.target,
        key = input.dataset.agField;
      if (!key) return;
      let value = input.type === "checkbox" ? input.checked : input.value;
      if (key === "pages") value = Math.max(0, Math.floor(Number(value) || 0));
      if (key === "end" && linked && tail && value && Number.isFinite(anchorEnd)) {
        const offset = minute(value) - anchorEnd;
        if (offset && !shift(session.items.slice(ix + 1), offset)) {
          input.value = time(anchorEnd);
          item.end = input.value;
          list();
          return;
        }
      }
      if (key === "end" && value) anchorEnd = minute(value);
      item[key] = value;
      if (key === "ppt") field("pages").disabled = !value;
      if (key === "speaker") portrait();
      if (["start", "end", "speaker"].includes(key)) setupSplit();
      if (["start", "end", "title", "speaker"].includes(key)) list();
      dirty();
    };
    field("pages").onblur = (e) => {
      e.target.value = item.pages || 0;
    };
    setupSplit();
    list(true);
    portrait();
  }
  function shift(rows, offset) {
    if (rows.some((i) => !(duration(i) > 0) || minute(i.start) + offset < 0 || minute(i.end) + offset >= 1440)) {
      notify("后续环节时间不完整或会跨日，请先调整时间");
      return false;
    }
    rows.forEach((i) => {
      i.start = time(minute(i.start) + offset);
      i.end = time(minute(i.end) + offset);
    });
    return true;
  }
  function insert(copy) {
    const rows = session.items,
      ix = rows.indexOf(item) + 1;
    const start = minute(item.end);
    if (!(duration(item) > 0)) return notify("请先调整当前环节的起止时间");
    const length = copy ? duration(item) : 30;
    if (start + length >= 1440) return notify("新环节会跨日，请调整时间或另建场次");
    const offset = ix === rows.length ? 0 : Math.max(0, start + length - minute(rows[ix].start));
    if (!Number.isFinite(offset)) return notify("请先填写下一项的开始时间");
    if (offset && !shift(rows.slice(ix), offset)) return;
    const added = newItem(start, length);
    item = copy
      ? { ...item, id: added.id, start: added.start, end: added.end, src: "", title: item.title + "（副本）" }
      : added;
    rows.splice(ix, 0, item);
    showItem();
    dirty();
    field("title").focus({ preventScroll: true });
    field("title").select();
    notify(
      (copy ? "已复制" : "已插入") +
        (offset ? "，后续 " + (rows.length - ix - 1) + " 项顺延 " + offset + " 分钟" : "，其余时间未变"),
    );
  }
  function move(step) {
    const rows = session.items,
      ix = rows.indexOf(item);
    const k = Math.min(ix, ix + step),
      a = rows[k],
      b = rows[k + 1];
    if (!a || !b) return;
    const start = minute(a.start),
      end = minute(b.end),
      da = duration(a),
      db = duration(b);
    if (!(da > 0 && db > 0) || a.end > b.start) return notify("请先解决这两个环节的时间冲突");
    b.start = time(start);
    b.end = time(start + db);
    a.start = time(end - da);
    a.end = time(end);
    rows.splice(k, 2, b, a);
    showItem();
    dirty();
    notify("已交换两个环节并重排时间，各自时长不变");
  }
  function selectSession(next) {
    session = next;
    item = session.items[0];
    linked = false;
    showSession();
  }
  node("sessions").onchange = (e) => selectSession(sessions[e.target.selectedIndex]);
  node("alerts").oninput = (e) => {
    const value = e.target.value.trim();
    if (value) session.alerts = parseAlertMinutes(value);
    else delete session.alerts;
    dirty();
  };
  for (const k of ["date", "name", "venue"])
    node(k).oninput = (e) => {
      session[k] = e.target.value;
      node("sessions").selectedOptions[0].textContent = sessionLabel(session);
      dirty();
    };
  on("addSession", () => {
    const s = { id: uid("s"), date: session.date, name: "新场次", venue: session.venue, items: [newItem()] };
    sessions.push(s);
    selectSession(s);
    node("name").focus({ preventScroll: true });
    node("name").select();
    dirty();
    notify("已新建场次，日期和地点沿用原场次");
  });
  on("delSession", async () => {
    if (!(await ask("删除「" + sessionLabel(session) + "」及其中全部 " + session.items.length + " 个环节？"))) return;
    const k = sessions.indexOf(session);
    sessions.splice(k, 1);
    selectSession(sessions[Math.min(k, sessions.length - 1)]);
    dirty();
  });
  on("add", () => insert(false));
  node("list").onclick = (e) => {
    const option = e.target.closest("[data-index]");
    if (option) {
      item = session.items[Number(option.dataset.index)];
      showItem();
    }
  };
  node("quick").onchange = (e) => {
    item = session.items[e.target.selectedIndex];
    showItem();
  };
  showSession();
  return { getSelection };
}
