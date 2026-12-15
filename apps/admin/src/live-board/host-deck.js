// Reference material is private to this workspace. Page navigation never sends a WPS action.
function mountHostDeck(container, { current, next, request, changed, notify }) {
  const root = document.createElement("section");
  root.className = "hostDeck";
  container.replaceChildren(root);
  const get = (key) => root.querySelector('[data-deck="' + key + '"]');
  const button = (key, label, extra = "") => '<button type="button" data-deck="' + key + '" ' + extra + ">" + label + "</button>";
  const trim = (s, length) => s.slice(0, length).replace(/[\uD800-\uDBFF]$/, "");
  const caption = (item) => esc(item.speaker || item.title);
  root.innerHTML = `
    <div class="hdSwitch">
      ${button("current", "本环节 · " + caption(current))}
      ${next ? button("next", "下一位 · " + caption(next)) : ""}
    </div>
    <strong data-deck="title"></strong>
    <small>仅供备稿，翻页不会影响现场放映。</small>
    <div data-deck="meta" class="hdMeta"></div>
    <div data-deck="viewer" hidden>
      <div class="hdScreen">
        <button data-deck="zoom" type="button" aria-label="放大参考页">
          <img data-deck="image" alt="参考页" hidden>
          <span data-deck="card"></span><b data-deck="zoomText">放大</b>
        </button>
        <div class="hdTurn">
          ${button("prev", "上一页")}
          <label><input data-deck="jump" inputmode="numeric" type="number" min="1" aria-label="参考页码"><span data-deck="count"></span></label>
          ${button("forward", "下一页")}
        </div>
        <div data-deck="text" class="hdText"></div>
      </div>
    </div>
    <span data-deck="status" role="status"></span>
    <div data-deck="actions" class="hdRow">
      <input type="file" data-deck="files" accept=".pptx,.png,.jpg,.jpeg,.webp" multiple hidden>
      ${button("choose", "导入参考稿", 'class="primary"')}
      ${button("reload", "刷新")}${button("remove", "移除", "hidden")}
    </div>
    <div data-deck="review" hidden>
      <p data-deck="prompt"></p>
      <div class="hdRow">${button("submit", "确认共享", 'class="primary"')}${button("cancel", "取消")}</div>
    </div>
    <small data-deck="hint">选一份 PPTX 提取每页文字和代表图，或按页序多选整页图片（JPG、PNG、WebP）。最多 300 页。</small>`;

  let selected = current, version = 0, pages = 0, page = 1, pending = null, token = 0, disposed = false;
  const active = (id) => !disposed && id === token;
  function status(message, error = false) {
    get("status").textContent = message;
    get("status").classList.toggle("hdWarning", error);
  }
  function controls(mode) {
    for (const k of ["current", "next"]) if (get(k)) get(k).disabled = mode !== "ready" && mode !== "load";
    get("actions").hidden = !["ready", "load", "error"].includes(mode);
    get("reload").disabled = mode === "load";
    get("choose").disabled = mode !== "ready";
    get("remove").hidden = !pages || mode !== "ready";
    get("review").hidden = !["review", "prepare", "saving"].includes(mode);
    get("submit").hidden = mode === "prepare";
    get("cancel").disabled = get("submit").disabled = mode === "saving";
    get("hint").hidden = mode !== "ready";
  }
  function zoom(expand) {
    get("viewer").classList.toggle("hdExpanded", expand);
    get("zoom").setAttribute("aria-label", expand ? "收起参考页" : "放大参考页");
    get("zoomText").textContent = expand ? "收起" : "放大";
  }
  async function show(n, message = "") {
    const total = pending ? pending.pages.length : pages;
    const id = ++token;
    page = Number.isInteger(n) && n >= 1 && n <= total ? n : 1;
    get("prev").disabled = page === 1;
    get("forward").disabled = page === total;
    get("count").textContent = " / " + total;
    get("jump").max = total;
    get("jump").value = page;
    get("image").hidden = true;
    get("image").removeAttribute("src");
    get("card").textContent = "读取中…";
    get("text").textContent = "";
    get("viewer").hidden = false;
    status(message, Boolean(message));
    try {
      const item = pending ? pending.pages[page - 1]
        : await request("page", { ...selected, deckVersion: version, page });
      if (!active(id)) return;
      const picture = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(item.image);
      if (picture) {
        get("image").src = item.image;
        get("image").hidden = false;
      }
      get("card").textContent = picture ? "" : (item.text?.split("\n")[0] || "此页无预览");
      get("text").textContent = item.text || "";
      get("text").scrollTop = 0;
    } catch (e) {
      if (active(id)) get("card").textContent = (e.message || "读取失败") + "，请刷新参考稿。";
    }
  }
  function describe(name, n) {
    get("meta").textContent = n ? name + " · " + n + " 页" : "尚未导入参考稿";
  }
  async function load(item, initialPage = 1) {
    const id = ++token;
    selected = item;
    pending = null;
    pages = 0;
    zoom(false);
    get("viewer").hidden = true;
    get("current").setAttribute("aria-pressed", String(item === current));
    if (next) get("next").setAttribute("aria-pressed", String(item === next));
    get("title").textContent = item.title;
    get("meta").textContent = "";
    controls("load");
    status("正在读取参考稿…");
    try {
      const result = await request("read", { ...item, version: -1, deckVersion: -1 });
      if (!active(id)) return;
      version = result.deckVersion;
      pages = result.deck.pages;
      describe(result.deck.name, pages);
      status("");
      controls("ready");
      if (pages) show(initialPage);
    } catch (e) {
      if (active(id)) {
        status(e.message || "读取失败，请刷新。", true);
        controls("error");
      }
    }
  }

  get("current").onclick = () => load(current);
  if (next) get("next").onclick = () => load(next);
  get("prev").onclick = () => show(page - 1);
  get("forward").onclick = () => show(page + 1);
  get("jump").onchange = (e) => {
    const n = Number(e.target.value);
    if (Number.isInteger(n) && n > 0 && n <= Number(e.target.max)) show(n);
    else e.target.value = page;
  };
  get("jump").onkeydown = (e) => {
    if (e.key === "Enter") { e.preventDefault(); e.target.blur(); }
  };
  get("zoom").onclick = () => zoom(!get("viewer").classList.contains("hdExpanded"));
  root.onkeydown = (e) => {
    if (e.key === "Escape" && get("viewer").classList.contains("hdExpanded")) {
      e.preventDefault(); e.stopPropagation(); zoom(false);
    }
  };
  get("reload").onclick = () => load(selected, page);
  get("choose").onclick = () => get("files").click();
  get("cancel").onclick = () => load(selected);
  function review(name, items) {
    pending = { name, pages: items };
    controls("review");
    describe(name, items.length);
    get("submit").textContent = items.length ? (pages ? "确认替换" : "确认共享") : "确认移除";
    get("prompt").textContent = items.length
      ? "检查页序后，" + (pages ? "替换原稿并" : "") + "共享给本场主持人和导演。只提交压缩图片和提取的文字。"
      : "确定移除此环节的共享参考稿？";
    if (items.length) show(1);
    else get("viewer").hidden = true;
  }
  get("remove").onclick = () => { ++token; status(""); review("", []); };
  get("submit").onclick = async () => {
    const id = ++token;
    controls("saving");
    get("viewer").hidden = true;
    status("正在保存…");
    try {
      await request("deck", { ...selected, deckVersion: version, ...pending });
      if (!active(id)) return;
      notify(pending.pages.length ? "参考稿已保存" : "参考稿已移除");
      load(selected);
      changed();
    } catch (e) {
      if (!active(id)) return;
      if (e.status === 409) {
        controls("error");
        status("参考稿已变更，请刷新后核对。", true);
      } else {
        controls("review");
        const error = e.message || "保存失败，请重试。";
        if (pending.pages.length) show(page, error);
        else status(error, true);
      }
    }
  };

  get("files").onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    if (!files.length) return;
    const id = ++token;
    get("viewer").hidden = true;
    controls("prepare");
    get("prompt").textContent = "";
    status("本机处理参考稿…");
    try {
      const ppt = files.length === 1 && /\.pptx$/i.test(files[0].name);
      if (!ppt && files.some(f => !/\.(jpe?g|png|webp)$/i.test(f.name))) throw Error("请选择一份 PPTX，或多张整页图片。");
      if (files.length > 300 || files.reduce((s, f) => s + f.size, 0) > 400e6) throw Error("请控制在 300 页、400 MB 以内。");
      const slides = ppt ? await presentation(files[0]) : files;
      const name = ppt ? "简版 · " + trim(files[0].name, 90) : "整页图片";
      const result = [];
      // Reserve space for UTF-8 text and the API envelope. Adapt resolution to the deck length.
      const limit = Math.min(177000, Math.floor(5700000 / slides.length));
      let size = 0;
      for (const slide of slides) {
        if (!active(id)) return;
        status("本机处理 " + (result.length + 1) + " / " + slides.length + " 页…");
        const item = ppt ? await slide(limit) : { image: await thumbnail(slide, limit), text: "" };
        size += new Blob([JSON.stringify(item)]).size + 1;
        if (size > 6650000) throw Error("压缩后仍过大，请减少页数或图片尺寸。");
        result.push(item);
      }
      if (active(id)) review(name, result);
    } catch (err) {
      if (active(id)) {
        controls("ready");
        const error = err.message || "导入失败，请换用整页图片。";
        if (pages) show(page, error);
        else status(error, true);
      }
    }
  };

  async function thumbnail(blob, limit) {
    if (!blob.size || blob.size > 32e6) throw Error("每张图片须在 32 MB 以内。");
    const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    const magic = String.fromCharCode(...bytes);
    if (!(bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
        && !magic.startsWith("\x89PNG\r\n\x1a\n")
        && !(magic.startsWith("RIFF") && magic.endsWith("WEBP"))) throw Error("图片格式无效。");
    const image = await createImageBitmap(blob);
    try {
      if (image.width * image.height > 50000000) throw Error("图片分辨率太高，请先压缩。");
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      let scale = Math.min(1, 1024 / Math.max(image.width, image.height));
      for (let i = 0; i < 6; i++, scale *= .75) {
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const url = canvas.toDataURL("image/jpeg", i ? .66 : .78);
        if (url.length <= limit && url.startsWith("data:image/jpeg;base64,")) return url;
      }
      throw Error("图片压缩失败，请换用较小图片。");
    } finally {
      image.close();
    }
  }

  // Read only the XML and pictures used by slides. Do not unpack attachments or follow URLs.
  async function presentation(file) {
    const invalid = () => { throw Error("无法解析这份 PPTX。请另存为标准 PPTX 或导出整页图片。"); };
    const view = async (start, length) => new DataView(await file.slice(start, start + length).arrayBuffer());
    const offset = Math.max(0, file.size - 65557);
    const tail = await view(offset, file.size - offset);
    let end = tail.byteLength - 22;
    while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) invalid();
    const count = tail.getUint16(end + 10, true);
    const bytes = tail.getUint32(end + 12, true);
    const start = tail.getUint32(end + 16, true);
    if (count > 12000 || bytes > 4000000 || start + bytes > offset + end) invalid();
    const directory = await view(start, bytes);
    const entries = new Map(), decoder = new TextDecoder();
    for (let i = 0, at = 0; i < count; i++) {
      if (at + 46 > bytes || directory.getUint32(at, true) !== 0x02014b50) invalid();
      const u16 = n => directory.getUint16(at + n, true), u32 = n => directory.getUint32(at + n, true);
      const length = u16(28);
      if (at + 46 + length > bytes) invalid();
      const path = decoder.decode(new Uint8Array(directory.buffer, at + 46, length));
      if (path.startsWith("ppt/")) {
        if (entries.has(path) || (u16(8) & 1)) invalid();
        entries.set(path, { method: u16(10), compressed: u32(20), size: u32(24), local: u32(42) });
      }
      at += 46 + length + u16(30) + u16(32);
    }
    let budget = 450e6;
    async function read(path, max) {
      const e = entries.get(path);
      if (!e || e.size > max || e.compressed > max + 65536 || e.local + 30 > start ||
          (budget -= e.size) < 0 || ![0, 8].includes(e.method)) invalid();
      const header = await view(e.local, 30);
      const pos = e.local + 30 + header.getUint16(26, true) + header.getUint16(28, true);
      if (header.getUint32(0, true) !== 0x04034b50 || pos + e.compressed > start) invalid();
      const block = file.slice(pos, pos + e.compressed);
      if (e.method === 0 && e.compressed === e.size) return block;
      if (e.method !== 8 || typeof DecompressionStream !== "function") invalid();
      const reader = block.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      const chunks = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > e.size) { await reader.cancel(); invalid(); }
        chunks.push(value);
      }
      if (size !== e.size) invalid();
      return new Blob(chunks);
    }
    const tags = (node, name) => [...node.getElementsByTagNameNS("*", name)];
    const attr = (node, key) => [...node.attributes].find(a => a.localName === key && a.namespaceURI)?.value;
    async function xml(path) {
      const input = await (await read(path, 3e6)).text();
      if (/<!DOCTYPE|<!ENTITY/i.test(input)) invalid();
      const doc = new DOMParser().parseFromString(input, "application/xml");
      if (doc.getElementsByTagName("parsererror").length) invalid();
      return doc;
    }
    async function rels(path) {
      const split = path.lastIndexOf("/") + 1;
      const name = path.slice(0, split) + "_rels/" + path.slice(split) + ".rels";
      const result = new Map();
      if (entries.has(name)) for (const link of tags(await xml(name), "Relationship")) {
        const dest = link.getAttribute("Target");
        if (!dest || link.getAttribute("TargetMode") === "External" || /:|^\/\//.test(dest)) continue;
        const parts = dest.startsWith("/") ? [] : path.split("/").slice(0, -1);
        for (const part of dest.split("/")) {
          if (part === "..") parts.pop();
          else if (part && part !== ".") parts.push(part);
        }
        result.set(link.getAttribute("Id"), parts.join("/"));
      }
      return result;
    }
    const index = "ppt/presentation.xml";
    const order = tags(await xml(index), "sldIdLst")[0];
    if (!order) invalid();
    const slides = tags(order, "sldId");
    if (!slides.length || slides.length > 300) throw Error("请导入 1 到 300 页的 PPTX。");
    const paths = await rels(index);
    return slides.map(item => async (limit) => {
      const path = paths.get(attr(item, "id"));
      if (!/^ppt\/slides\/[^/]+\.xml$/i.test(path)) invalid();
      const doc = await xml(path);
      let lines = "", last;
      for (const run of tags(doc, "t")) {
        const parent = run.parentNode.parentNode;
        lines += (last && parent !== last ? "\n" : "") + run.textContent;
        last = parent;
        if (lines.length > 3000) break;
      }
      const text = lines.length > 3000 ? trim(lines, 2999) + "…" : lines.trim();
      const links = await rels(path);
      // Prefer a full-slide picture over a small logo.
      const pictures = tags(doc, "pic").map(pic => {
        const size = tags(pic, "ext").find(t => t.hasAttribute("cx"));
        const blip = tags(pic, "blip")[0];
        return {
          path: blip && links.get(attr(blip, "embed")),
          area: size ? Number(size.getAttribute("cx")) * Number(size.getAttribute("cy")) : 0,
        };
      }).sort((a,b) => b.area - a.area);
      let image = "";
      const main = pictures.find(pic => /^ppt\/media\/[^/]+\.(jpe?g|png|webp)$/i.test(pic.path) && entries.has(pic.path));
      if (main && entries.get(main.path).size <= 32e6) {
        const picture = await read(main.path, 32e6);
        try {
          image = await thumbnail(picture, limit);
        } catch {
          // A picture may be unsupported. Preserve the slide's place and its text.
        }
      }
      return { image, text: text || (image ? "" : "本页无可提取的图文，请查看原稿。") };
    });
  }

  load(current);
  return () => { disposed = true; token++; root.remove(); };
}
