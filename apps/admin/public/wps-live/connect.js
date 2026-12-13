(function () {
  "use strict";
  var bridge = window.GCBoard;
  var key = location.hash.slice(1);
  var msg = document.getElementById("message");
  var input = document.getElementById("code");
  var images = document.getElementById("images");
  images.checked = false;
  // A WPS session opened before this release may still be running the page-only add-in.
  var supportsImages = location.search === "?images=1";
  document.getElementById("imageOptions").hidden = !supportsImages;
  if (!supportsImages) msg.textContent = "当前只报页码。需要静态预览时，请保存文稿，完全退出并重开 WPS。";
  var btn = document.getElementById("pair");
  var form = document.getElementById("form");
  var close = document.getElementById("close");
  var store, pending = false, timer = 0;
  function feedback(text, error) {
    msg.textContent = text;
    msg.className = error ? "error" : "success";
    btn.textContent = "连接看板";
    btn.disabled = input.disabled = images.disabled = pending = false;
  }
  function finish(text, error) {
    form.hidden = true;
    close.hidden = false;
    feedback(text, error);
    window.clearInterval(timer);
  }
  close.onclick = function () { window.close(); };
  try {
    if (!/^gc-board-[0-9a-f]{16}$/.test(key)) throw Error();
    store = bridge.storage();
    if (!store || store.get(key) !== "ready") throw Error();
  } catch (_) {
    finish("请从 WPS 演示的「观潮会集」选项卡打开本窗口。若仍无法连接，请更新 WPS 或改用手动报页。", true);
    return;
  }
  form.onsubmit = function (e) {
    e.preventDefault();
    if (pending) return;
    var code = bridge.cleanCode(input.value);
    if (!/^[A-Z0-9]{10}$/.test(code)) {
      feedback("请输入完整的 10 位配对码。", true);
      return;
    }
    btn.disabled = input.disabled = images.disabled = pending = true;
    btn.textContent = "正在连接…";
    msg.textContent = "";
    store.set(key, (supportsImages && images.checked ? "images:" : "pair:") + code);
  };
  timer = window.setInterval(function () {
    var value = store.get(key) || "";
    if (value === "success" || value === "pagesOnly") {
      input.value = "";
      var hint = value === "pagesOnly" ? "未能确认当前文稿，已保留页码同步。请在目标文稿上点「开启画面」。"
        : images.checked ? "放映后可在播放岗预览静态画面。请确认后再发布。" : "目前仅发送页码。";
      finish("已配对。" + hint + " 请回到「PPT 播放」核对当前环节，正式报页时点击「开启同步」。", false);
    } else if (value.indexOf("error:") === 0) {
      feedback(value.slice(6), true);
      store.set(key, "ready");
    } else if (!value) finish("连接窗口已失效，请重新打开。", true);
  }, 250);
  window.addEventListener("pagehide", function () { store.set(key, "closed"); });
})();
