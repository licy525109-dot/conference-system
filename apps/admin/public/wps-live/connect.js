(function () {
  "use strict";
  var bridge = window.GCBoard;
  var key = location.hash.slice(1);
  var msg = document.getElementById("message");
  var input = document.getElementById("code");
  var btn = document.getElementById("pair");
  var form = document.getElementById("form");
  var close = document.getElementById("close");
  var store, pending = false, timer = 0;
  function feedback(text, error) {
    msg.textContent = text;
    msg.className = error ? "error" : "success";
    btn.textContent = "连接看板";
    btn.disabled = input.disabled = pending = false;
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
    btn.disabled = input.disabled = pending = true;
    btn.textContent = "正在连接…";
    msg.textContent = "";
    store.set(key, "pair:" + code);
  };
  timer = window.setInterval(function () {
    var value = store.get(key) || "";
    if (value === "success") {
      input.value = "";
      finish("已配对。请回到「PPT 播放」核对当前环节，点击「开启同步」，然后正常使用 WPS 放映。", false);
    } else if (value.indexOf("error:") === 0) {
      feedback(value.slice(6), true);
      store.set(key, "ready");
    } else if (!value) finish("连接窗口已失效，请重新打开。", true);
  }, 250);
  window.addEventListener("pagehide", function () { store.set(key, "closed"); });
})();
