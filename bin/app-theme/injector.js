/*KIT-THEME-BEGIN*/
(function () {
  // Claude profile kit: whole-window theme. Reads the theme chosen with /backdrop (saved by the backdrop-themes mod) and paints it behind the
  // entire window, translucent sidebar and top bar included, in every session. Fails safe: any error leaves the app exactly as it was.
  try {
    var E = require("electron"), fs = require("fs"), path = require("path"), os = require("os");
    var A = E.app, NT = E.nativeTheme, ORIG_SOURCE = NT.themeSource;
    var ud = A.getPath("userData"), off = path.join(ud, "theme", "disable"), logf = path.join(ud, "theme", "injector.log");
    if (!fs.existsSync(off)) process.env.CLAUDE_KIT_APP_THEME = "1";   // sessions inherit this: the mod then skips its own (chat-area-only) backdrop. With the disable file present it is not set, so the in-chat backdrop is used instead.
    try { fs.mkdirSync(path.join(ud, "theme"), { recursive: true }); if (fs.statSync(logf).size > 100000) fs.unlinkSync(logf); } catch (e) {}
    function log(m) { try { fs.appendFileSync(logf, new Date().toISOString() + " " + m + "\n"); } catch (e) {} }
    function dirs() {
      var d = []; if (process.env.CLAUDE_CONFIG_DIR) d.push(process.env.CLAUDE_CONFIG_DIR);
      d.push(path.join(os.homedir(), ".claude-profiles", path.basename(ud))); d.push(path.join(os.homedir(), ".claude")); return d;
    }
    log("injector started; config dirs: " + dirs().join(" | "));
    function storeDir() { var ds = dirs(); for (var i = 0; i < ds.length; i++) { var s = path.join(ds[i], "plugins", "store"); try { if (fs.statSync(s).isDirectory()) return s; } catch (e) {} } return null; }
    function newest(sd) {
      var best = null, bt = 0; try { fs.readdirSync(sd).forEach(function (n) { if (!/^backdrop-themes_.*\.json$/.test(n)) return; var f = path.join(sd, n), t = fs.statSync(f).mtimeMs; if (t >= bt) { bt = t; best = f; } }); } catch (e) {}
      return best;
    }
    // A picture chosen in the panel. Only an absolute path to a real image file under 30 MB is read; a big png/jpg is resized once (max 2560 px wide) so the
    // window stays light, and the result is cached until the file changes. Nothing is sent anywhere: it becomes a local CSS background of the window.
    var imgCache = null;
    function imageData(p, keepSize) {
      try {
        if (typeof p !== "string" || !p || !path.isAbsolute(p) || !/[.](png|jpe?g|webp|avif|gif|bmp)$/i.test(p)) return null;
        var stt = fs.statSync(p); if (!stt.isFile() || stt.size > 31457280) return null;
        var key = p + "|" + stt.mtimeMs + "|" + stt.size + "|" + (keepSize ? "k" : "r"); if (imgCache && imgCache.key === key) return imgCache;
        var ext = path.extname(p).slice(1).toLowerCase(), buf = fs.readFileSync(p), url = null;
        if (ext === "png" || ext === "jpg" || ext === "jpeg") {
          try {
            var ni = E.nativeImage.createFromBuffer(buf);
            if (!ni.isEmpty()) { var sz = ni.getSize(); if (!keepSize && (sz.width > 2560 || buf.length > 3145728)) { if (sz.width > 2560) ni = ni.resize({ width: 2560, quality: "good" }); url = "data:image/jpeg;base64," + ni.toJPEG(88).toString("base64"); } }
          } catch (e) { url = null; }
        }
        if (!url) { if (buf.length > 12582912) return null; var mime = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", avif: "image/avif", gif: "image/gif", bmp: "image/bmp" }[ext]; url = "data:" + mime + ";base64," + buf.toString("base64"); }
        imgCache = { key: key, url: url }; return imgCache;
      } catch (e) { return null; }
    }
    var MOTIONS = ["still", "drift", "zoom", "sway"];
    function num(v, d, lo, hi) { v = Number(v); return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; }
    // base = everything that needs the page's CSS rebuilt; fx = brightness / contrast / saturation, which change live with one property.
    function readState() {
      try {
        if (fs.existsSync(off)) return null;
        var sd = storeDir(); if (!sd) return null; var f = newest(sd); if (!f) return null;
        var j = JSON.parse(fs.readFileSync(f, "utf8")), sp = j.spec, sc = j.scene; if (!sp || !/^#[0-9a-fA-F]{6}$/.test(sp.bg || "")) return null;
        var ok = function (c, d) { return /^#[0-9a-fA-F]{6}$/.test(c || "") ? c : d; };
        var fx = sc && sc.fx ? sc.fx : {};
        return { mode: sp.mode === "light" ? "light" : "dark", bg: ok(sc && sc.bg, sp.bg), accent: ok(sc && sc.accent, ok(sp.accent, "#888888")), accent2: ok(sc && sc.accent2, ok(sp.accent2, "#666666")),
          speed: ["slow", "calm", "lively"].indexOf(sp.motionSpeed) >= 0 ? sp.motionSpeed : "calm", fit: ["fill", "fit", "stretch", "tile", "center"].indexOf(sp.fit) >= 0 ? sp.fit : "fill", native: sp.native === true, motion: MOTIONS.indexOf(sp.motion) >= 0 && sp.native !== true ? sp.motion : "still", img: sp.native === true ? null : imageData(sp.image, sp.fit === "center" || sp.fit === "tile"), blur: num(sp.blur, 14, 0, 64), opacity: num(sp.opacity, 0.55, 0, 1), svg: sc && typeof sc.svg === "string" && sc.svg.length < 400000 ? sc.svg : null,
          fx: sc && sc.fx ? { b: num(fx.brightness, 1, 0.4, 1.8), c: num(fx.contrast, 1, 0.5, 1.8), s: num(fx.saturation, 1, 0, 2) } : null };
      } catch (e) { return null; }
    }
    var filterOf = function (fx) { return fx && (fx.s !== 1 || fx.c !== 1 || fx.b !== 1) ? "saturate(" + fx.s + ") contrast(" + fx.c + ") brightness(" + fx.b + ")" : "none"; };
    // Brightness also lifts (or sinks) the translucent panel tint, otherwise a dark theme would hardly change: the tint is theme color mixed with white / black.
    var tintOf = function (bg, fx) { var b = fx ? fx.b : 1; return b > 1 ? "color-mix(in srgb, " + bg + ", white " + Math.round((b - 1) / 0.8 * 38) + "%)" : b < 1 ? "color-mix(in srgb, " + bg + ", black " + Math.round((1 - b) / 0.6 * 70) + "%)" : bg; };

    // ---- runs inside the page -------------------------------------------------------------------------------------------------------------
    // Returns the CSS to insert, or "" when this page is not the app's own interface (then nothing at all is touched).
    function pageCompute(s) {
      var root = document.documentElement, W = window;
      if (!root.classList.contains("cds-root")) return "";
      // The app has several nested elements that each carry their own data-mode (the frame, inner roots, later popups). They are held at the theme's
      // mode, and each one's first value is remembered so removing the theme restores it exactly. If the page keeps undoing this (it should not),
      // the injector gives up after a few rounds instead of fighting it: no flicker, ever.
      if (!W.__kitOrig) W.__kitOrig = new WeakMap();
      if (W.__kitObs) { try { W.__kitObs.disconnect(); } catch (e) {} }
      var mode = W.__kitGaveUp ? "native" : s.mode; W.__kitMode = W.__kitGaveUp ? null : s.mode;
      var fix = function (reaction) {
        var els = document.querySelectorAll("[data-mode]"), n = 0;
        for (var i = 0; i < els.length; i++) { var e = els[i], v = e.getAttribute("data-mode"); if (v !== W.__kitMode) { if (!W.__kitOrig.has(e)) W.__kitOrig.set(e, v); e.setAttribute("data-mode", W.__kitMode); n++; } }
        if (reaction && n) { var t = Date.now(); (W.__kitCorr = W.__kitCorr || []).push(t); while (W.__kitCorr.length && t - W.__kitCorr[0] > 10000) W.__kitCorr.shift(); }
        return n;
      };
      W.__kitRestore = function () {
        try { if (W.__kitObs) W.__kitObs.disconnect(); } catch (e) {} W.__kitMode = null;
        var els = document.querySelectorAll("[data-mode]"); for (var i = 0; i < els.length; i++) { var e = els[i]; if (W.__kitOrig && W.__kitOrig.has(e)) e.setAttribute("data-mode", W.__kitOrig.get(e)); }
        root.style.removeProperty("--kit-filter"); root.style.removeProperty("--kit-tint"); if (W.__kitMotionTimer) { clearInterval(W.__kitMotionTimer); W.__kitMotionTimer = 0; } if (W.__kitAnim) { try { W.__kitAnim.cancel(); } catch (e) {} W.__kitAnim = null; } var kb = document.getElementById("kit-bg"); if (kb) kb.remove();
      };
      W.__kitMotion = function (m, speed) {
        if (W.__kitMotionTimer) { clearInterval(W.__kitMotionTimer); W.__kitMotionTimer = 0; }
        if (W.__kitAnim) { try { W.__kitAnim.cancel(); } catch (e) {} W.__kitAnim = null; }
        var el = document.getElementById("kit-bg"); if (!el) return;
        var calm = false; try { calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
        el.style.transform = "translateZ(0)";
        if ((m !== "drift" && m !== "zoom" && m !== "sway") || calm) { el.style.inset = "0"; return; }
        // Every picture the window composes costs real CPU, so the movement is a few small steps per second (never a 60 fps animation).
        var k = speed === "slow" ? 1.8 : speed === "lively" ? 0.55 : 1;   // period factor: calm is about 5 px/s, slow about 3, lively about 9
        var TAU = 6.2832, last = "";
        el.style.inset = m === "zoom" ? "0" : m === "drift" ? "-2.4% -3.8%" : "-3% -3.5%";   // only as much extra picture as the movement needs
        var tick = function () {
          if (document.hidden || W.__kitBlurred) return;
          var e2 = document.getElementById("kit-bg"); if (!e2) return;
          var t = Date.now() / 1000, v;
          if (m === "drift") v = "translate3d(" + (3.2 * Math.sin(t * TAU / (52 * k))).toFixed(2) + "%," + (1.9 * Math.sin(t * TAU / (74 * k) + 1)).toFixed(2) + "%,0)";
          else if (m === "zoom") v = "scale(" + (1.05 + 0.05 * Math.sin(t * TAU / (48 * k))).toFixed(4) + ")";
          else v = "translate3d(" + (2.2 * Math.sin(t * TAU / (44 * k))).toFixed(2) + "%," + (0.8 * Math.sin(t * TAU / (63 * k) + 2)).toFixed(2) + "%,0) rotate(" + (1 * Math.sin(t * TAU / (56 * k))).toFixed(3) + "deg)";
          if (v !== last) { last = v; e2.style.transform = v; }
        };
        tick(); W.__kitMotionTimer = setInterval(tick, 333);
        if (!W.__kitMotionBound) {
          W.__kitMotionBound = true;
          window.addEventListener("blur", function () { W.__kitBlurred = true; });
          window.addEventListener("focus", function () { W.__kitBlurred = false; });
        }
      };
      if (W.__kitMode) {
        fix(false);
        var pending = false;
        W.__kitObs = new MutationObserver(function (muts) {
          if (!W.__kitMode || pending) return; var need = false;
          for (var i = 0; i < muts.length && !need; i++) { if (muts[i].type === "attributes" || muts[i].addedNodes.length) need = true; }
          if (!need) return; pending = true;
          setTimeout(function () { pending = false; if (!W.__kitMode) return; fix(true); if ((W.__kitCorr || []).length > 8) { W.__kitGaveUp = true; W.__kitRestore(); } }, 150);
        });
        W.__kitObs.observe(root, { attributes: true, attributeFilter: ["data-mode"], subtree: true, childList: true });
      }
      if (s.native) { root.style.removeProperty("--kit-filter"); root.style.removeProperty("--kit-tint"); if (W.__kitMotionTimer) { clearInterval(W.__kitMotionTimer); W.__kitMotionTimer = 0; } if (W.__kitAnim) { try { W.__kitAnim.cancel(); } catch (e) {} W.__kitAnim = null; } var kb = document.getElementById("kit-bg"); if (kb) kb.remove(); return "html.cds-root{color-scheme:" + s.mode + " !important}"; }
      W.__kitHas = function (m) { return !!(W.__kitTok && W.__kitTok[m]); };
      // The app's own token values are captured ONCE per mode (the injector guarantees our CSS is not applied at that moment) and reused for every later
      // refresh, so a refresh never reads colors that are already themed and the window is never briefly unthemed.
      W.__kitTok = W.__kitTok || {};
      if (!W.__kitTok[mode]) {
        var cs0 = getComputedStyle(root), surf = [], txt = [];
        for (var i0 = 0; i0 < cs0.length; i0++) {
          var n0 = cs0[i0], v0;
          if (/^--(cds-surface|cds-page-bg|df-bg-page|df-sidebar-bg|df-web-sidebar-bg|clint-surface)/.test(n0)) { v0 = cs0.getPropertyValue(n0).trim(); if (v0 && !/var\(/.test(v0)) surf.push([n0, v0]); }
          else if (/^--(cds-(text|icon|border|alpha|fill-primary|fill-control|fill-secondary|fill-ghost|fill-card|fill-field|bg-neutral|bg-user-message)|df-(text|icon|border))/.test(n0)) { v0 = cs0.getPropertyValue(n0).trim(); if (v0 && !/var\(/.test(v0)) txt.push([n0, v0]); }
        }
        W.__kitTok[mode] = { surf: surf, txt: txt };
      }
      var tok = W.__kitTok[mode], rules = [];
      var Ap = Math.round((0.12 + 0.34 * s.opacity) * 100), As = Math.min(96, Ap + 12);   // the page surface lets more of the picture through; the sidebar a little less
      tok.surf.forEach(function (p) {
        var mixed = "color-mix(in srgb, " + p[1] + " 40%, var(--kit-tint))", out = "color-mix(in srgb, " + mixed + " " + (/sidebar/.test(p[0]) ? As : Ap) + "%, transparent)";
        try { if (!CSS.supports("color", out)) return; } catch (e) { return; }
        rules.push(p[0] + ":" + out + " !important");
      });
      // Text, icons and borders: every near-white (dark theme: near-black) color that would be unreadable is swapped for an ink tinted from the theme.
      var hx = function (h) { h = h.replace("#", ""); if (h.length < 6) h = h.split("").map(function (c) { return c + c; }).join(""); return [parseInt(h.substr(0, 2), 16), parseInt(h.substr(2, 2), 16), parseInt(h.substr(4, 2), 16)]; };
      var bgc = hx(s.bg), light = s.mode === "light", inkc = light ? bgc.map(function (c) { return Math.round(c * 0.12); }) : bgc.map(function (c) { return Math.round(c + (255 - c) * 0.92); });
      var ink = "#" + inkc.map(function (c) { return ("0" + c.toString(16)).slice(-2); }).join("");
      var lum = function (rgb) { return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255; };
      var wrongWay = function (rgb) { return light ? lum(rgb) > 0.72 : lum(rgb) < 0.28; };
      tok.txt.forEach(function (p) {
        var changed = false, nv = p[1].replace(/#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/g, function (all, h) {
          var base = h.length === 8 ? h.slice(0, 6) : h.length === 4 ? h.slice(0, 3) : h, alpha = h.length === 8 ? h.slice(6) : h.length === 4 ? h.slice(3) + h.slice(3) : "";
          if (!wrongWay(hx(base))) return all; changed = true; return ink + alpha;
        });
        if (!changed) return; try { if (!CSS.supports("color", nv) && !/^color-mix|^hsl\(from/.test(nv)) return; } catch (e) { return; }
        rules.push(p[0] + ":" + nv + " !important");
      });
      var layer = s.img ? 'url("' + s.img.url + '")' : s.svg ? 'url("data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(s.svg))) + '")'
        : "radial-gradient(ellipse 60% 55% at 15% 0%, " + s.accent + "8c, transparent 70%), radial-gradient(ellipse 60% 55% at 90% 100%, " + s.accent2 + "80, transparent 70%)";
      root.style.removeProperty("--kit-filter"); root.style.removeProperty("--kit-tint"); if (W.__kitMotionTimer) { clearInterval(W.__kitMotionTimer); W.__kitMotionTimer = 0; } if (W.__kitAnim) { try { W.__kitAnim.cancel(); } catch (e) {} W.__kitAnim = null; } var kb = document.getElementById("kit-bg"); if (kb) kb.remove();
      var bgMode = s.img ? ({ fill: "center/cover no-repeat", fit: "center/contain no-repeat", stretch: "0 0/100% 100% no-repeat", tile: "0 0/auto repeat", center: "center/auto no-repeat" }[s.fit] || "center/cover no-repeat") : "center/cover no-repeat";
      if (!document.getElementById("kit-bg")) { var bgEl = document.createElement("div"); bgEl.id = "kit-bg"; root.appendChild(bgEl); }
      W.__kitMotion(s.motion, s.speed);
      return ".cds-root{" + rules.join(";") + "}" +
        "html.cds-root{color-scheme:" + s.mode + " !important;background-color:" + s.bg + " !important;--kit-filter:" + s.filter + ";--kit-tint:" + s.tint + "}" +
        // the picture lives on its own fixed layer (rendered once, never repainted while scrolling), behind everything, with the live look filter
        "html.cds-root #kit-bg{position:fixed;left:0;top:0;right:0;bottom:0;z-index:-1;pointer-events:none;background:" + layer + " " + bgMode + ";filter:var(--kit-filter,none);transform:translateZ(0);will-change:transform}" +
        "html.cds-root body{background-color:transparent !important}" +
        ".dframe-sidebar,.dframe-chrome-bar{-webkit-backdrop-filter:blur(" + s.blur + "px);backdrop-filter:blur(" + s.blur + "px)}";
    }
    // ---- main process -----------------------------------------------------------------------------------------------------------------------
    var wcs = new Set();
    function where(wc) { try { return new URL(wc.getURL()).pathname.split("/")[1] || "/"; } catch (e) { return "?"; } }   // the area only, never ids or query strings
    function isApp(wc) { try { return !wc.isDestroyed() && /^https:\/\/claude\.ai\//.test(wc.getURL()); } catch (e) { return false; } }
    var baseSig = function (st) { return JSON.stringify({ m: st.mode, bg: st.bg, a: st.accent, a2: st.accent2, bl: st.blur, o: st.opacity, svg: st.svg, nat: st.native, fit: st.fit, img: st.img ? st.img.key : "" }); };
    function refresh(wc) {
      if (wc.__kitWaiting) return wc.__kitQ;   // one refresh already queued behind the running one: it will read the newest state
      var run = function () { wc.__kitWaiting = false; return doRefresh(wc); };
      wc.__kitWaiting = !!wc.__kitRunning; wc.__kitRunning = true;
      wc.__kitQ = (wc.__kitQ || Promise.resolve()).then(run).then(function () { if (!wc.__kitWaiting) wc.__kitRunning = false; }, function () { if (!wc.__kitWaiting) wc.__kitRunning = false; });
      return wc.__kitQ;
    }
    function doRefresh(wc) {
      if (!isApp(wc)) return Promise.resolve();
      var st = readState(), prev = wc.__kitKey;
      if (!st) {   // no theme: give the page its own look back
        wc.__kitKey = null; wc.__kitBase = null;
        return Promise.resolve(prev ? wc.removeInsertedCSS(prev).catch(function () {}) : 0).then(function () { return wc.executeJavaScript("window.__kitRestore && window.__kitRestore()").catch(function () {}); }).then(function () { log("cleared " + where(wc)); }).catch(function () {});
      }
      var bs = baseSig(st), filter = filterOf(st.fx);
      if (prev && wc.__kitBase === bs) {   // only the look (brightness / contrast / color strength) changed: one live property, nothing is rebuilt
        return wc.executeJavaScript("(function(r){r.style.setProperty('--kit-filter'," + JSON.stringify(filter) + ");r.style.setProperty('--kit-tint'," + JSON.stringify(tintOf(st.bg, st.fx)) + ");if(window.__kitMotion)window.__kitMotion(" + JSON.stringify(st.motion) + "," + JSON.stringify(st.speed) + ");})(document.documentElement)").catch(function () {});
      }
      st.filter = filter; st.tint = tintOf(st.bg, st.fx);
      return wc.executeJavaScript("!!(window.__kitHas && window.__kitHas(window.__kitGaveUp ? 'native' : " + JSON.stringify(st.mode) + "))").catch(function () { return false; }).then(function (have) {
        // our CSS must be absent while the app's own colors are read for the first time in a mode; afterwards the new CSS goes in BEFORE the old comes out
        return Promise.resolve(!have && prev ? wc.removeInsertedCSS(prev).catch(function () {}) : 0).then(function () {
          if (!have) prev = null;
          return wc.executeJavaScript("(" + pageCompute.toString() + ")(" + JSON.stringify(st) + ")");
        });
      }).then(function (css) {
        if (!css) { log("left alone (not the app interface): " + where(wc)); wc.__kitKey = null; return; }
        return wc.insertCSS(css).then(function (k) {
          wc.__kitKey = k; wc.__kitBase = bs;
          return prev ? wc.removeInsertedCSS(prev).catch(function () {}) : 0;
        }).then(function () { log("themed " + where(wc) + " mode=" + st.mode + (st.native ? " claude-default" : " svg=" + !!st.svg + " picture=" + !!st.img + " fit=" + st.fit + " motion=" + st.motion + "/" + st.speed)); });
      }).catch(function (e) { log("refresh error: " + (e && e.message)); });
    }
    var last = "";
    function applyAll() {
      var st = readState(), sig = st ? baseSig(st) + filterOf(st.fx) + st.motion + st.speed : "";
      if (sig === last) return; last = sig;
      try { NT.themeSource = st ? st.mode : ORIG_SOURCE; } catch (e) {}
      wcs.forEach(function (wc) { refresh(wc); });
    }
    A.on("web-contents-created", function (_e, wc) {
      wcs.add(wc); wc.on("destroyed", function () { wcs.delete(wc); });
      // a new document starts without our CSS: forget what was applied and rebuild once (dom-ready and did-finish-load are coalesced by the queue)
      var go = function () { if (isApp(wc)) { wc.__kitKey = null; wc.__kitBase = null; var st = readState(); if (st) { try { NT.themeSource = st.mode; } catch (e) {} } refresh(wc); } };
      wc.on("did-finish-load", go);
      wc.on("did-finish-load", function () { wc.__kitUsageKey = null; wc.__kitUsageAt = 0; wc.__kitUsageAcct = undefined; usageSoon(wc, 1500); });
      wc.on("did-navigate-in-page", function () { usageSoon(wc, 400); });
      wc.on("dom-ready", function () { if (isApp(wc) && !wc.__kitBase) go(); });
    });
    var timer = null, watching = null;
    function schedule() { clearTimeout(timer); timer = setTimeout(applyAll, 250); }
    function watch() {
      var sd = storeDir();
      if (sd && watching !== sd) { try { fs.watch(sd, { persistent: false }, schedule); watching = sd; } catch (e) {} }
      if (!watching) setTimeout(watch, 30000);   // the store folder does not exist yet: look again later
    }
    // The kit's tools (update, restart) must not force-kill a signed-in app: a kill during a token refresh can lose the new token. They write a file named
    // "quit" into this folder instead; the app then quits the normal way, saving its sign-in and session state first. A leftover file is removed at start.
    // ---- the usage card on the home screen. usage-card.js (drawn inside the page) and claude-usage-card.js (counts one account's tokens) are read from the kit folder,
    // so they can be updated without touching the app. Which account is signed in is asked of the page itself; the counting runs in a separate low-priority process.
    var kitBin = path.join(os.homedir(), ".local", "bin"), cardUi = path.join(kitBin, "app-theme", "usage-card.js"), cardProv = path.join(kitBin, "claude-usage-card.js");
    var cardOff = path.join(ud, "theme", "no-usage-card"), uiCache = { key: "", code: "" }, provCache = {};
    function cardUiCode() { try { var st = fs.statSync(cardUi), key = st.mtimeMs + ":" + st.size; if (uiCache.key !== key) uiCache = { key: key, code: fs.readFileSync(cardUi, "utf8") }; return uiCache; } catch (e) { return null; } }
    function runProvider(uuid) {
      return new Promise(function (resolve) {
        var hit = provCache[uuid || ""]; if (hit && Date.now() - hit.at < 120000) return resolve(hit.data);
        // Electron's own utility process (this app has run-as-node switched off, so the app's exe must never be started with a script). It runs the counter in
        // the background without a window and is ended after 90 seconds at the latest.
        var out = "", err = "", code = null, done = false, child;
        if (!E.utilityProcess || !E.utilityProcess.fork) { log("usage card: this Electron has no utilityProcess"); return resolve(null); }
        try { child = E.utilityProcess.fork(cardProv, ["--data-dir", ud, "--config-dirs", dirs().join(";"), "--account", uuid || "", "--all-profiles"], { stdio: "pipe", serviceName: "claude-kit-usage" }); } catch (e) { log("usage card: could not start the counter: " + (e && e.message)); return resolve(null); }
        log("usage card: counter started");
        var killer = setTimeout(function () { if (!done) { log("usage card: counter took over 90 s, ended"); try { child.kill(); } catch (e) {} } }, 90000);
        child.on("spawn", function () { try { os.setPriority(child.pid, 10); } catch (e) {} });
        if (child.stdout) { child.stdout.on("data", function (d) { out += d; if (out.length > 300000) { try { child.kill(); } catch (e) {} } }); child.stdout.on("end", function () { setTimeout(end, 150); }); }
        if (child.stderr) child.stderr.on("data", function (d) { if (err.length < 400) err += d; });
        var end = function () { if (done) return; done = true; clearTimeout(killer); var j = null; try { j = JSON.parse(out.trim().split("\n").pop()); } catch (e) {} if (!(j && j.ok)) log("usage card: no result from the counter (exit " + code + ", " + out.length + " bytes" + (err ? ", " + err.replace(/\s+/g, " ").slice(0, 160) : "") + ")"); if (j && j.ok) log("usage card: counted " + j.files + " transcripts of " + j.sessions + " sessions in " + j.ms + " ms" + (j.partial ? " (partial, " + j.pending + " left)" : "")); if (j && j.ok) provCache[uuid || ""] = { at: j.partial ? Date.now() - 105000 : Date.now(), data: j }; resolve(j && j.ok ? j : null); };
        child.on("exit", function (c) { code = c; setTimeout(end, 400); }); try { child.on("error", function (e) { log("usage card: counter error " + (e && e.message)); end(); }); } catch (e) {}
      });
    }
    function usageTick(wc, force) {
      if (!isApp(wc)) return Promise.resolve();
      if (wc.__kitUsageBusy && Date.now() - (wc.__kitUsageBusyAt || 0) < 60000) return Promise.resolve();   // one at a time; a tick stuck for a minute is given up
      wc.__kitUsageBusy = true; wc.__kitUsageBusyAt = Date.now(); var finish = function () { wc.__kitUsageBusy = false; };
      if (fs.existsSync(off) || fs.existsSync(cardOff)) return wc.executeJavaScript("window.__kitUsage&&window.__kitUsage.unmount&&window.__kitUsage.unmount();0").catch(function () {}).then(finish, finish);
      var ui = cardUiCode(); if (!ui) { finish(); return Promise.resolve(); }
      return Promise.resolve(wc.__kitUsageKey === ui.key ? 0 : wc.executeJavaScript(ui.code).then(function () { wc.__kitUsageKey = ui.key; wc.__kitUsageAt = 0; wc.__kitUsageAcct = undefined; }))
        .then(function () { return wc.executeJavaScript("window.__kitUsage ? window.__kitUsage.who() : null"); })
        .then(function (who) {
          if (!who) return;
          // support line in the log (structure only, no content): where the card looked and whether it found the prompt box
          if (wc.__kitUsageVis !== !!who.visible || wc.__kitUsageDbg !== ui.key) { wc.__kitUsageDbg = ui.key; wc.__kitUsageVis = !!who.visible; wc.executeJavaScript("JSON.stringify(window.__kitUsage.debug())").then(function (d) { log("usage card: " + d); }).catch(function () {}); }
          if (!who.uuid) return;   // the page could not say which account this is: show nothing rather than another account's numbers
          var acct = who.uuid, changed = wc.__kitUsageAcct !== acct;
          function load() { return runProvider(acct).then(function (data) { wc.__kitUsageAt = Date.now(); if (!data) return; return wc.executeJavaScript("window.__kitUsage.set(JSON.parse(" + JSON.stringify(JSON.stringify(data)) + "))"); }); }
          if (changed) { wc.__kitUsageAcct = acct; return wc.executeJavaScript("window.__kitUsage.set(null)").then(load); }   // another account: its own numbers, never the old ones
          if (!force && (!wc.__kitUsageAt ? false : (!who.visible || Date.now() - wc.__kitUsageAt < 120000))) return;
          return load();
        }).catch(function (e) { log("usage card: " + (e && e.message)); }).then(finish, finish);
    }
    function usageSoon(wc, ms) { clearTimeout(wc.__kitUsageT); wc.__kitUsageT = setTimeout(function () { usageTick(wc); }, ms); }
    var quitFile = path.join(ud, "theme", "quit");
    try { fs.unlinkSync(quitFile); } catch (e) {}
    function watchQuit() {
      try {
        fs.watch(path.join(ud, "theme"), { persistent: false }, function (_ev, name) {
          if (name === "disable") { schedule(); wcs.forEach(function (wc) { usageSoon(wc, 400); }); return; }
          if (name === "no-usage-card") { wcs.forEach(function (wc) { usageSoon(wc, 300); }); return; }
          if (name !== "quit") return;
          try { if (fs.existsSync(quitFile)) { fs.unlinkSync(quitFile); log("quit requested by the kit"); A.quit(); } } catch (e) {}
        });
      } catch (e) {}
    }
    A.whenReady().then(function () { watch(); watchQuit(); applyAll(); setInterval(function () { wcs.forEach(function (wc) { usageTick(wc); }); }, 20000); }).catch(function () {});
    A.on("before-quit", function () { try { NT.themeSource = ORIG_SOURCE; } catch (e) {} });
  } catch (e) {}
})();
/*KIT-THEME-END*/
