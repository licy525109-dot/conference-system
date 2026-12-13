// Export only the slide in the active show. Never open the source document or capture the desktop.
(function (root) {
  "use strict";
  var bridge = root.GCBoard;

  function readJpeg(slide, doc, nonce) {
    var host = bridge.api("FileSystem"), fs = host && host.FileSystem;
    if (!fs || !fs.readAsBinaryString || !(fs.unlinkSync || fs.Remove) || !slide.Export) throw Error();
    var env = bridge.api("Env");
    var dir = String((fs.tmpdir && fs.tmpdir()) || (env && env.Env.GetTempPath()) || "");
    if (!/^(?:\/|[a-z]:[\\/]|\\\\)/i.test(dir)) throw Error();
    var separator = dir.indexOf("\\") === -1 ? "/" : "\\";
    var path = dir.replace(/[\\/]+$/, "") + separator + "gc-slide-" + nonce + ".jpg";
    var setup = doc.PageSetup;
    var ratio = setup ? Number(setup.SlideWidth) / Number(setup.SlideHeight) : 16 / 9;
    if (!(ratio > 0 && isFinite(ratio))) throw Error();
    var w = Math.max(1, Math.round(1280 * Math.min(1, ratio)));
    var h = Math.max(1, Math.round(1280 * Math.min(1, 1 / ratio)));
    try {
      slide.Export(path, "JPG", w, h);
      var bytes = fs.readAsBinaryString(path);
      if (!bytes || bytes.length > 4800000) throw Error();
      // Accept raw bytes or an already encoded JPEG.
      return "data:image/jpeg;base64," + (bytes.slice(0, 3) === "/9j" ? bytes : root.btoa(bytes));
    } finally {
      if (fs.unlinkSync) {
        try { fs.unlinkSync(path); }
        catch (error) {
          if (!fs.Remove) throw error;
          fs.Remove(path);
        }
      } else fs.Remove(path);
    }
  }

  // Always re-encode pixels, dropping any file metadata before sending them.
  function compress(img) {
    var edge = Math.max(img.naturalWidth, img.naturalHeight);
    if (!edge || edge > 4096) throw Error();
    var canvas = document.createElement("canvas");
    var ctx = canvas.getContext("2d");
    var scale = Math.min(1, 1280 / edge);
    for (var n = 0; n < 4; n++) {
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      var image = canvas.toDataURL("image/jpeg", 0.86 - 0.07 * n);
      if (image.indexOf("data:image/jpeg;base64,/9j") === 0 && image.length <= 350000) return image;
      scale *= 0.8;
    }
    throw Error();
  }

  bridge.exportImage = function (slide, doc, nonce, done) {
    var img = new Image();
    img.onload = function () {
      var output = "";
      try { output = compress(img); } catch (_) { /* Fallback to page numbers. */ }
      done(output);
    };
    img.onerror = function () { done(""); };
    img.src = readJpeg(slide, doc, nonce);
  };
})(window);
