// WPS versions expose the common add-in APIs on either Application or wps.
(function (root) {
  "use strict";
  function api(name) {
    try { if (root.Application && root.Application[name]) return root.Application; } catch (_) {}
    try { if (root.wps && root.wps[name]) return root.wps; } catch (_) {}
    try {
      var app = root.wps && root.wps.WppApplication && root.wps.WppApplication();
      if (app && app[name]) return app;
    } catch (_) {}
    return null;
  }

  // The dialog sends a short-lived pairing code to the invisible add-in page.
  // No bearer credentials or document names are passed between pages.
  function storage() {
    var host = api("PluginStorage");
    if (!host) return null;
    var ps = host.PluginStorage;
    if (!(ps.getItem || ps.GetItem) || !(ps.setItem || ps.SetItem)) return null;
    return {
      get: function (key) { return ps.getItem ? ps.getItem(key) : ps.GetItem(key); },
      set: function (key, val) {
        if (ps.setItem) ps.setItem(key, val);
        else ps.SetItem(key, val);
      }
    };
  }
  function cleanCode(raw) { return String(raw || "").trim().toUpperCase().replace(/[\s-]+/g, ""); }
  root.GCBoard = { api: api, storage: storage, cleanCode: cleanCode };
})(window);
