// Loaded by WPS Presentation (wpp). This page can only report a reading to a paired
// session. All writes to the meeting still require the operator's authenticated board.
(function (root) {
  "use strict";
  var bridge = root.GCBoard;
  var base = "https://guanchaohuiji.com/api/live-board-wps/";
  var connection = null, pairing = false, channel = "", dialogTimer = 0;
  var subscribed = false;

  function randomId() {
    var raw = new Uint8Array(8);
    root.crypto.getRandomValues(raw);
    return Array.prototype.map.call(raw, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }

  function post(path, body, token, done) {
    var xhr = new XMLHttpRequest();
    var complete = false;
    function finish(status, data) {
      if (complete) return;
      complete = true;
      done(status, data);
    }
    xhr.open("POST", base + path, true);
    xhr.timeout = 5500;
    xhr.setRequestHeader("Content-Type", "application/json");
    if (token) xhr.setRequestHeader("Authorization", "Bearer " + token);
    xhr.onload = function () {
      var response;
      try { response = JSON.parse(xhr.responseText); } catch (_) {}
      finish(xhr.status, response && response.code === "OK" ? response.data : null);
    };
    xhr.onerror = xhr.ontimeout = function () { finish(0); };
    xhr.send(JSON.stringify(body));
  }

  // A grant belongs to one locally identified document and a single slideshow.
  // The name is never stored in PluginStorage or sent over the network.
  function selectedFile() {
    try {
      var windows = bridge.api("SlideShowWindows").SlideShowWindows;
      if (Number(windows.Count) > 1) return "";
      var show = Number(windows.Count) === 1 && windows.Item(1);
      var doc = show ? show.Presentation || show.View.Slide.Parent : bridge.api("ActivePresentation").ActivePresentation;
      return String(doc.FullName || "");
    } catch (_) { return ""; }
  }

  function stopImages(c, reason) {
    if (!c.images) return;
    c.images = null;
    c.imageStatus = reason || "已停止画面，仍在发送页码。";
    // Renew the page sequence so any image already in flight becomes stale.
    c.clearImage = true;
    c.stamp = "";
  }

  function imagePacket(page, image) {
    return { page: page.page, total: page.total, seq: page.seq, deck: page.deck, image: image };
  }

  function sendImage(c, packet) {
    if (!packet.page) return;
    if (c.clearImage) {
      c.clearImage = false;
      post("frame", imagePacket(packet, ""), c.token, function (_, data) {
        if (c === connection && !c.images && (!data || !data.accepted)) c.clearImage = true;
      });
      return;
    }
    var grant = c.images;
    if (!grant || grant.deck !== packet.deck || (grant.page === packet.page && Date.now() - grant.sent < 20000)) return;
    function currentSlide() {
      if (connection !== c || grant !== c.images || packet !== c.last || c.seq !== packet.seq) return;
      var windows = bridge.api("SlideShowWindows").SlideShowWindows;
      if (Number(windows.Count) !== 1) return;
      var show = windows.Item(1), slide = show.View.Slide, doc = show.Presentation || slide.Parent;
      if (String(doc.FullName) !== grant.file || Number(slide.SlideIndex) !== packet.page ||
          Number(doc.Slides.Count) !== packet.total) return;
      return { doc: doc, slide: slide };
    }
    function fail() {
      if (connection === c && c.images === grant && c.last === packet) {
        stopImages(c, "当前 WPS 无法导出静态图。请检查版本和文稿，仍在发送页码。");
      }
    }
    function upload(image) {
      try {
        if (!currentSlide()) return;
        if (!image) return fail();
        grant.image = image;
        grant.page = packet.page;
        grant.sent = 0;
        post("frame", imagePacket(packet, image), c.token, function (status, data) {
          if (connection !== c || grant !== c.images || packet !== c.last) return;
          if (data && data.accepted) {
            grant.sent = Date.now();
            c.imageStatus = "已向播放岗发送当前页静态图。";
          } else if (status === 403 && c.seq === packet.seq) {
            stopImages(c, "未获画面权限或配对失效，请确认播放岗权限后重新开启画面。");
          } else c.imageStatus = "图片未送达，正在重试。页码仍单独同步。";
        });
      } catch (_) { fail(); }
    }
    try {
      var view = currentSlide();
      if (!view) return;
      c.imageStatus = "正在发送当前页静态图。";
      if (grant.page === packet.page && grant.image) upload(grant.image);
      else bridge.exportImage(view.slide, view.doc, randomId(), upload);
    } catch (_) { fail(); }
  }

  // Read the actual document index, not the number of Next events. Builds, backwards
  // navigation, hyperlinks and skipped slides must not accumulate a page offset.
  function read(c) {
    var app = bridge.api("SlideShowWindows");
    if (!app) throw Error("该 WPS 版本未提供放映窗口接口。");
    var windows = app.SlideShowWindows;
    var count = Number(windows.Count);
    if (count === 0) {
      if (c.images && (c.images.deck || c.images.file !== selectedFile())) stopImages(c);
      c.file = null;
      c.deck = "";
      return { page: 0, total: 0, deck: "" };
    }
    if (count !== 1) {
      stopImages(c);
      throw Error("请只保留一个正在放映的窗口。");
    }
    var show = windows.Item(1);
    var slide = show.View.Slide;
    var doc = show.Presentation || slide.Parent;
    var page = Number(slide.SlideIndex), total = Number(doc.Slides.Count);
    if (!Number.isInteger(page) || !Number.isInteger(total) || page < 1 || page > total || total > 9999) {
      throw Error("当前无法读取放映页码。");
    }
    // Compare locally only. A random ID, never a path, identifies a change of deck.
    var file = String(doc.FullName || doc.Name || "");
    if (!file) throw Error("无法判断当前文稿，请先保存文稿再放映。");
    if (file !== c.file || c.total !== total || !c.deck) c.deck = randomId();
    if (c.images) {
      if (c.images.file !== file || (c.images.deck && c.images.deck !== c.deck)) stopImages(c);
      else c.images.deck = c.deck;
    }
    c.file = file;
    c.total = total;
    return { page: page, total: total, deck: c.deck };
  }

  function release(c) {
    if (c !== connection) return;
    connection = null;
    root.clearInterval(c.timer);
    c.file = null;
    c.images = null;
  }
  function tick() {
    var c = connection;
    if (!c || c.busy || Date.now() < c.retryAt) return;
    var now = Date.now(), value;
    try { value = read(c); c.problem = ""; }
    catch (err) {
      c.problem = "无法读取放映页码，请检查是否只放映了一份文稿，或改用手动报页。";
      // Do not send guesses while WPS is transitioning.
      if (now - c.lastRead < 1800) return;
      stopImages(c);
      value = { page: 0, total: 0, deck: "" };
      c.file = null;
    }
    if (!c.problem) c.lastRead = now;
    // Start with a neutral handshake. A delayed first packet can never publish a previous deck.
    if (!c.sent) value = { page: 0, total: 0, deck: "" };
    var stamp = JSON.stringify(value);
    if (!c.pending && c.stamp === stamp && now - c.sent < 4000) return;
    // Retry the handshake idempotently. After it succeeds a higher sequence may skip stale frames.
    if (!c.pending) c.pending = { page: value.page, total: value.total, deck: value.deck, seq: ++c.seq };
    var packet = c.pending;
    c.busy = true;
    post("page", packet, c.token, function (status, data) {
      if (c !== connection) return;
      c.busy = false;
      if (status === 401 || status === 403 || status === 404 || status === 409 || status === 400) {
        release(c);
        return;
      }
      if (!data || !data.accepted) {
        c.retryAt = Date.now() + (status === 429 ? 4000 : 1200);
        if (c.sent) {
          c.pending = null;
          c.stamp = "";
        }
        c.network = true;
        return;
      }
      c.network = false;
      c.sent = Date.now();
      c.stamp = JSON.stringify({ page: packet.page, total: packet.total, deck: packet.deck });
      c.pending = null;
      c.last = packet;
      sendImage(c, packet);
    });
  }

  function subscribe() {
    if (subscribed) return;
    var host = bridge.api("ApiEvent");
    if (!host) return;
    subscribed = true;
    ["SlideShowBegin", "SlideShowNextSlide", "SlideShowEnd"].forEach(function (name) {
      try {
        host.ApiEvent.AddApiEventListener(name, function () {
          if (name === "SlideShowEnd" && connection) stopImages(connection);
          // Some versions emit NextSlide just before the displayed slide changes.
          root.setTimeout(tick, 110);
        });
      } catch (_) { /* polling remains active on older clients */ }
    });
  }

  function pair(raw, done, file) {
    var code = bridge.cleanCode(raw);
    if (pairing || connection) return done("请先停止现有连接。");
    if (!/^[A-Z0-9]{10}$/.test(code)) return done("请填写看板上的 10 位配对码。");
    pairing = true;
    post("pair", { code: code }, "", function (status, data) {
      pairing = false;
      if (!data || !/^[A-Za-z0-9_-]{43}$/.test(data.token)) {
        return done(status === 429 ? "操作频繁，请稍后再试。" : status === 403 || status === 400
          ? "配对码无效或已过期，请在看板重新获取。" : "连接失败，请检查网络，必要时重新生成配对码。");
      }
      connection = { token: data.token, file: null, deck: "", total: 0, sent: 0, lastRead: 0,
        seq: 0, retryAt: 0, busy: false, timer: root.setInterval(tick, 400) };
      if (file && selectedFile() === file) connection.images = { file: file };
      subscribe();
      tick();
      done("", !!connection.images);
    });
  }

  function currentState() {
    var c = connection;
    if (!c) return pairing ? "正在配对，请稍候。" : "尚未连接或配对已失效，请点击「连接看板」。";
    if (c.network) return "网络中断，正在重试。请检查播放台，必要时手动报页。";
    if (c.problem) return c.problem;
    if (!c.last) return "已配对，正在确认连接。";
    return (c.last.page ? "已发送第 " + c.last.page + " / " + c.last.total + " 页。" : "已配对，等待开始放映。") +
      "\n" + (c.imageStatus || (c.images ? "当前文稿已开启静态画面。" : "仅发送页码。")) +
      "\n是否同步到现场以播放岗看板显示为准。";
  }

  function promptPair() {
    var input = root.prompt("粘贴「PPT 播放 → 连接 WPS」中的 10 位配对码。仅发送放映页码和总页数。");
    if (!input) return;
    pair(input, function (error) { root.alert(error || "已配对，请回播放台开启同步。"); });
  }

  root.OnAddInLoad = function () { return true; };
  root.OnBoardState = function () { root.alert(currentState()); return true; };
  root.OnImagesStart = function () {
    var c = connection;
    if (!c) return root.OnBoardState();
    var file = selectedFile();
    if (!file) {
      root.alert("请先保存并选中要放映的演示文稿，只保留一个放映窗口。");
      return true;
    }
    if (!root.confirm("将本次放映的静态图片发送给配对的播放岗？播放岗另行发布后，获授权的岗位可见。换文稿或结束放映时自动关闭。")) return true;
    if (connection !== c || selectedFile() !== file) return true;
    c.images = { file: file };
    c.imageStatus = "当前文稿已开启静态画面。";
    c.clearImage = false;
    c.stamp = "";
    tick();
    return true;
  };
  root.OnImagesStop = function () {
    if (!connection) return root.OnBoardState();
    stopImages(connection);
    tick();
    return root.OnBoardState();
  };
  root.OnBoardConnect = function () {
    if (connection || pairing) return root.OnBoardState();
    if (!bridge.api("SlideShowWindows") || !root.crypto || !root.crypto.getRandomValues) {
      root.alert("该 WPS 客户端暂不支持放映页码直连，请更新 WPS 或使用看板手动报页。");
      return true;
    }
    var host = bridge.api("ShowDialog");
    try {
      var store = bridge.storage();
      if (!host || !store) { promptPair(); return true; }
      root.clearInterval(dialogTimer);
      var key = channel = "gc-board-" + randomId();
      var file = selectedFile();
      var started = Date.now();
      store.set(key, "ready");
      dialogTimer = root.setInterval(function () {
        var msg = store.get(key);
        if (msg === "closed" || Date.now() - started > 200000) {
          root.clearInterval(dialogTimer);
          store.set(key, "");
        } else if (typeof msg === "string" && /^(pair|images):/.test(msg)) {
          var images = msg.indexOf("images:") === 0;
          store.set(key, "pending");
          pair(msg.split(":")[1], function (error, enabled) {
            if (key === channel) store.set(key, error ? "error:" + error : images && !enabled ? "pagesOnly" : "success");
          }, images ? file : "");
        }
      }, 250);
      host.ShowDialog("https://admin.guanchaohuiji.com/wps-live/connect.html?images=1#" + key, "观潮会集 · 连接看板", 460, 455, false);
    } catch (_) {
      root.clearInterval(dialogTimer);
      promptPair();
    }
    return true;
  };
  root.OnBoardStop = function () {
    if (!connection) return root.OnBoardState();
    var c = connection;
    release(c);
    // End reporting immediately even if an earlier send is still in flight.
    post("page", { page: 0, total: 0, deck: "", seq: c.seq + 1 }, c.token, function () {});
    root.alert("已停止发送。看板保留最后页码，可继续手动翻页。");
    return true;
  };
})(window);
