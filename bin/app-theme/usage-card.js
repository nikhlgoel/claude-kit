/* usage-card.js - the token usage card on the Claude Desktop home screen. It runs inside the app's own page (the theme layer loads it) and never makes a network
   call of its own except asking the page's own "who am I" endpoint, which the app itself uses. The numbers arrive from the theme layer (see claude-usage-card.js).
   It is a self-contained expression: running it again replaces the previous copy. */
(function () {
  var VERSION = 1, ID = 'kit-usage', STYLE_ID = 'kit-usage-style', KEY = 'kit-usage-collapsed';
  if (window.__kitUsage && window.__kitUsage.unmount) { try { window.__kitUsage.unmount() } catch (e) { } }

  var state = { data: undefined, who: null, whoAt: 0, collapsed: false, chosen: false, auto: false, pop: false, timer: 0, hostSig: '', busy: false }, spacer = null;
  try { var saved = localStorage.getItem(KEY); state.chosen = saved === '0' || saved === '1'; state.collapsed = saved === '1'; } catch (e) { }

  // ---------- formatting ----------
  function fmt(n) {
    if (n >= 1e9) return [(n / 1e9).toFixed(n >= 1e11 ? 0 : 2), 'B'];
    if (n >= 1e6) return [(n / 1e6).toFixed(n >= 1e8 ? 0 : 1), 'M'];
    if (n >= 1e3) return [(n / 1e3).toFixed(0), 'K'];
    return [String(Math.round(n)), ''];
  }
  function txt(n) { var f = fmt(n); return f[0] + f[1]; }
  function niceTop(max) { if (max <= 0) return 1; var p = Math.pow(10, Math.floor(Math.log10(max))), c = [1, 2, 2.5, 5, 10]; for (var i = 0; i < c.length; i++) if (c[i] * p >= max) return c[i] * p; return 10 * p; }
  function change(cur, prev, word) {   // none / a percentage / a multiple, never a five-digit percentage
    if (!prev) return cur ? 'none ' + word : ' ';
    var ratio = cur / prev; if (ratio >= 3) return '▲ ' + (ratio >= 10 ? Math.round(ratio) : ratio.toFixed(1)) + '× ' + word;
    var p = Math.round((ratio - 1) * 100); return (p >= 0 ? '▲ ' : '▼ ') + Math.abs(p) + '% vs ' + word;
  }
  function dayLabel(iso) { var a = iso.split('-'); return new Date(+a[0], +a[1] - 1, +a[2]).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
  function ago(ms) { var s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : Math.round(s / 3600) + ' h ago'; }

  // ---------- styles (every color is derived from the page's own colors, so the card follows whatever theme the window has) ----------
  var CSS = '' +
    '#kit-usage{--ink:var(--kit-u-ink,#f2f3ee);--surf:var(--kit-u-surf,rgba(20,24,20,.6));--acc:#d97757;box-sizing:border-box;width:100%;margin:8px 0 0;padding:12px 14px 10px;display:grid;gap:10px;font-family:inherit;color:var(--ink);' +
    'background:var(--surf);border:1px solid color-mix(in srgb,var(--ink) 18%,transparent);border-radius:var(--kit-u-radius,14px);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);text-align:left;line-height:1.4;font-size:14px}' +
    '#kit-usage *{box-sizing:border-box;font-family:inherit}' +
    '#kit-usage .h{display:flex;align-items:center;gap:10px;min-width:0}' +
    '#kit-usage .av{flex:none;width:24px;height:24px;border-radius:50%;background:color-mix(in srgb,var(--ink) 14%,transparent);display:grid;place-items:center;font-size:12px;font-weight:600}' +
    '#kit-usage .t{font-size:14px;font-weight:600}' +
    '#kit-usage .a{font-size:12.5px;color:color-mix(in srgb,var(--ink) 55%,transparent);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}' +
    '#kit-usage .sp{flex:1}' +
    '#kit-usage button.c{appearance:none;border:0;background:transparent;color:color-mix(in srgb,var(--ink) 70%,transparent);width:28px;height:28px;border-radius:8px;cursor:pointer;display:grid;place-items:center;padding:0}' +
    '#kit-usage button.c:hover{background:color-mix(in srgb,var(--ink) 10%,transparent)}' +
    '#kit-usage button.c:focus-visible,#kit-usage .bar:focus-visible{outline:2px solid #5b9dff;outline-offset:2px}' +
    '#kit-usage button.c svg{transition:transform .2s}' +
    '#kit-usage.cp button.c svg{transform:rotate(-90deg)}' +
    '#kit-usage .tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}' +
    '#kit-usage .tile{border-radius:10px;padding:7px 10px 6px;background:color-mix(in srgb,var(--ink) 6%,transparent);min-width:0}' +
    '#kit-usage .k{font-size:12px;color:color-mix(in srgb,var(--ink) 55%,transparent)}' +
    '#kit-usage .v{font-size:22px;font-weight:600;letter-spacing:-.02em;line-height:1.15;margin-top:2px;font-variant-numeric:tabular-nums}' +
    '#kit-usage .v small{font-size:13px;font-weight:500;color:color-mix(in srgb,var(--ink) 70%,transparent);margin-left:2px}' +
    '#kit-usage .d{font-size:11.5px;color:color-mix(in srgb,var(--ink) 70%,transparent);margin-top:2px;white-space:nowrap;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis}' +
    '#kit-usage .tile.hl .v{color:var(--acc)}' +
    '#kit-usage .chart{position:relative}' +
    '#kit-usage .plot{display:grid;grid-template-columns:34px minmax(0,1fr);gap:6px}' +
    '#kit-usage .y{display:grid;align-content:space-between;justify-items:end;font-size:11px;color:color-mix(in srgb,var(--ink) 45%,transparent);padding-bottom:18px;font-variant-numeric:tabular-nums}' +
    '#kit-usage .bars{position:relative;height:76px;display:flex;align-items:flex-end;gap:2px;border-bottom:1px solid color-mix(in srgb,var(--ink) 10%,transparent)}' +
    '#kit-usage .bars:before,#kit-usage .bars:after{content:"";position:absolute;left:0;right:0;height:1px;background:color-mix(in srgb,var(--ink) 9%,transparent)}' +
    '#kit-usage .bars:before{top:0}#kit-usage .bars:after{top:50%}' +
    '#kit-usage .bar{position:relative;flex:1 1 0;min-width:0;height:100%;display:flex;align-items:flex-end;background:transparent;border:0;padding:0;cursor:default}' +
    '#kit-usage .bar i{display:block;width:100%;background:color-mix(in srgb,var(--ink) 34%,transparent);border-radius:3px 3px 0 0;min-height:1px}' +
    '#kit-usage .bar:hover i,#kit-usage .bar:focus-visible i{background:color-mix(in srgb,var(--ink) 58%,transparent)}' +
    '#kit-usage .bar.now i{background:var(--acc)}' +
    '#kit-usage .x{grid-column:2;display:flex;justify-content:space-between;font-size:11px;color:color-mix(in srgb,var(--ink) 45%,transparent);padding-top:4px}' +
    '#kit-usage .tip{position:absolute;z-index:5;pointer-events:none;transform:translate(-50%,-100%);white-space:nowrap;border-radius:9px;padding:7px 10px;font-size:12px;background:color-mix(in srgb,var(--kit-u-bg,#101410) 94%,#000);color:var(--ink);border:1px solid color-mix(in srgb,var(--ink) 18%,transparent);box-shadow:0 6px 20px rgba(0,0,0,.28)}' +
    '#kit-usage .tip b{display:block;font-size:14px;font-variant-numeric:tabular-nums}' +
    '#kit-usage .f{font-size:11.5px;color:color-mix(in srgb,var(--ink) 45%,transparent)}' +
    '#kit-usage .mini{display:none;gap:14px;flex-wrap:wrap;font-size:13px;color:color-mix(in srgb,var(--ink) 70%,transparent);font-variant-numeric:tabular-nums}' +
    '#kit-usage .mini b{color:var(--ink);font-weight:600}' +
    '#kit-usage .note{display:none;font-size:13px;color:color-mix(in srgb,var(--ink) 70%,transparent);padding:4px 2px 2px}' +
    '#kit-usage.pop{position:fixed;z-index:80;margin:0;overflow:auto;box-shadow:0 14px 44px rgba(0,0,0,.45);background:color-mix(in srgb,var(--kit-u-bg,#101410) 90%,transparent)}' +
    '#kit-usage.cp .tiles,#kit-usage.cp .chart,#kit-usage.cp .f,#kit-usage.cp .note{display:none}' +
    '#kit-usage.cp{display:flex;align-items:center;gap:10px;padding-block:8px}#kit-usage.cp .h{display:contents}#kit-usage.cp .a,#kit-usage.cp .sp{display:none}' +
    '#kit-usage.cp .av{order:1}#kit-usage.cp .t{order:2}#kit-usage.cp .mini{display:flex;order:3;flex:1;min-width:0;flex-wrap:nowrap;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;gap:12px}#kit-usage.cp button.c{order:4;flex:none}' +
    '#kit-usage.em .tiles,#kit-usage.em .chart{display:none}#kit-usage.em .note{display:block}' +
    '#kit-usage.ld .v,#kit-usage.ld .d{opacity:.35}' +
    '@media (max-width:520px){#kit-usage .tiles{grid-template-columns:repeat(2,minmax(0,1fr))}#kit-usage .a{display:none}}' +
    '@media (prefers-reduced-motion:reduce){#kit-usage button.c svg{transition:none}}';

  // ---------- finding the place: under the shortcuts, in the column of the prompt box ----------
  function visible(el) { if (!el) return false; var r = el.getBoundingClientRect(); return r.width > 40 && r.height > 12 && r.bottom > 0 && getComputedStyle(el).visibility !== 'hidden'; }
  function candidates() {
    var els = document.querySelectorAll('textarea,[contenteditable="true"],[contenteditable="plaintext-only"],[role="textbox"],input[type="text"]'), out = [];
    for (var i = 0; i < els.length; i++) { var e = els[i]; if (visible(e)) out.push(e); }
    return out;
  }
  function labelOf(e) { return ((e.getAttribute('placeholder') || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('data-placeholder') || '') + ' ' + (e.getAttribute('aria-placeholder') || '') + ' ' + (e.textContent || '').slice(0, 80)).toLowerCase(); }
  function promptInput() {   // the composer: by its words when they match, else the widest visible text input (the home screen has just one)
    var c = candidates(), i;
    for (i = 0; i < c.length; i++) if (/describe a task|ask a question|prompt|reply|message|write|type/.test(labelOf(c[i]))) return c[i];
    var best = null, bw = 0; for (i = 0; i < c.length; i++) { var w = c[i].getBoundingClientRect().width; if (w > bw && w > 300) { bw = w; best = c[i]; } }
    return best;
  }
  function boxAround(el) {   // the rounded box that holds the input: the first ancestor with a visible radius and a border or fill
    for (var p = el, n = 0; p && p !== document.body && n < 8; p = p.parentElement, n++) {
      var cs = getComputedStyle(p), rad = parseFloat(cs.borderTopLeftRadius) || 0, hasB = parseFloat(cs.borderTopWidth) > 0 || (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent');
      if (rad >= 10 && hasB && p.getBoundingClientRect().width > 300) return p;
    }
    return null;
  }
  function chain() {   // structure only (tags, class names, sizes): where the prompt box sits and what follows it
    var input = promptInput(), out = [], p = input; if (!input) return out;
    for (var n = 0; p && p !== document.body && n < 12; p = p.parentElement, n++) {
      var r = p.getBoundingClientRect(), nx = p.nextElementSibling, nr = nx ? nx.getBoundingClientRect() : null;
      out.push(p.tagName.toLowerCase() + '.' + String(p.className).split(' ').slice(0, 3).join('.').slice(0, 40) + ' w' + Math.round(r.width) + ' h' + Math.round(r.height) + ' k' + p.children.length + (nx ? ' | next ' + nx.tagName.toLowerCase() + ' w' + Math.round(nr.width) + ' h' + Math.round(nr.height) + ' k' + nx.children.length : ''));
    }
    return out;
  }
  function kidsInfo(h) {   // the children of the container the card goes into: tag, classes, size, how they are positioned
    if (!h) return []; var out = [], ks = h.col.children;
    for (var i = 0; i < ks.length && i < 24; i++) { var k = ks[i], r = k.getBoundingClientRect(), cs = getComputedStyle(k); out.push(k.tagName.toLowerCase() + '.' + String(k.className).split(' ').slice(0, 2).join('.').slice(0, 30) + ' ' + cs.position + ' y' + Math.round(r.top) + ' h' + Math.round(r.height) + ' w' + Math.round(r.width) + ' k' + k.children.length + (k.id === 'kit-usage' ? ' <CARD>' : '')); }
    return out;
  }
  function belowInfo(h) {   // what sits under the prompt box (structure only): the rows between the dock and the bottom of the page, and the ancestors that hold them
    if (!h) return []; var out = [], dock = h.col, dr = dock.getBoundingClientRect(), all = document.body.querySelectorAll('*'), seen = [];
    for (var i = 0; i < all.length && out.length < 14; i++) {
      var e = all[i]; if (dock.contains(e) || e.contains(dock) || e.id === 'kit-usage') continue;
      var r = e.getBoundingClientRect(); if (r.width < 120 || r.height < 14 || r.height > 120 || r.top < dr.bottom - 4 || r.top > innerHeight + 400) continue;
      if (Math.abs((r.left + r.width / 2) - (dr.left + dr.width / 2)) > 200) continue;
      var kids = e.children.length; if (kids > 3) continue;
      var up = [], p = e; for (var n = 0; p && n < 6 && !p.contains(dock); p = p.parentElement, n++) up.push(p.tagName.toLowerCase() + '.' + String(p.className).split(' ').slice(0, 2).join('.').slice(0, 24) + ' ' + getComputedStyle(p).position);
      out.push(e.tagName.toLowerCase() + ' y' + Math.round(r.top) + ' h' + Math.round(r.height) + ' w' + Math.round(r.width) + ' <' + up.join(' < ') + '>');
    }
    return out;
  }
  function isHome() { var p = location.pathname; return /^\/(epitaxy|code)?\/?$/.test(p) || /\/new\/?$/.test(p); }
  function findHost() {
    if (!isHome()) return null;
    var input = promptInput(); if (!input) return null;
    var box = boxAround(input); if (!box) return null;
    var br = box.getBoundingClientRect(), col = box.parentElement;
    // climb to the stack that also holds the rows below the prompt box (project row, shortcuts), same width as the box
    for (var p = box.parentElement, n = 0; p && n < 5; p = p.parentElement, n++) {
      var r = p.getBoundingClientRect(); if (Math.abs(r.width - br.width) <= 60 && r.height >= br.height) col = p; else break;
    }
    // the shortcuts ("Continue uncommitted work" ...) are a separate block just below the dock: the card goes right after it, same width
    var dr = col.getBoundingClientRect(), after = null, all = document.body.querySelectorAll('div,section,ul'), i;
    for (i = 0; i < all.length; i++) {
      var e = all[i]; if (e === root || col.contains(e) || e.contains(col) || (root && root.contains(e))) continue;
      var r = e.getBoundingClientRect();
      if (r.height < 14 || r.height > 160 || Math.abs(r.width - dr.width) > 24 || r.top < dr.bottom - 6 || r.top > dr.bottom + 220) continue;
      if (Math.abs((r.left + r.width / 2) - (dr.left + dr.width / 2)) > 24) continue;
      if (e.children.length > 8 || !visible(e)) continue;
      if (!after || r.top < after.getBoundingClientRect().top - 1) after = e;
    }
    if (after) return { col: after.parentElement, after: after, box: box, width: br.width };
    return { col: col, after: null, box: box, width: br.width };
  }

  // ---------- drawing ----------
  var root = null, tipEl = null;
  function svgChevron() { return '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M3 5l4 4 4-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function build() {
    root = el('section'); root.id = ID; root.setAttribute('aria-label', 'Token usage');
    var h = el('div', 'h'), av = el('span', 'av'); av.setAttribute('aria-hidden', 'true');
    var t = el('span', 't', 'Usage'); t.title = 'Tokens Claude read and wrote, including cached context that was read again';
    var a = el('span', 'a'), sp = el('span', 'sp'), c = el('button', 'c'); c.type = 'button'; c.innerHTML = svgChevron();
    c.addEventListener('click', function () {
      // no room for the open card in this window: the arrow opens it as a floating panel (and closes it again)
      if (state.auto && !state.collapsed) { state.pop = !state.pop; draw(); mount(); return; }
      var shutNow = state.collapsed; state.collapsed = !shutNow; state.chosen = true;
      try { localStorage.setItem(KEY, state.collapsed ? '1' : '0') } catch (e) { }
      draw(); mount(); if (!state.collapsed && state.auto) { state.pop = true; draw(); mount(); }   // asked to open but it does not fit: show it floating
    });
    h.appendChild(av); h.appendChild(t); h.appendChild(a); h.appendChild(sp); h.appendChild(c);
    var mini = el('div', 'mini'), note = el('div', 'note'), tiles = el('div', 'tiles'), chart = el('div', 'chart'), f = el('div', 'f');
    root.appendChild(h); root.appendChild(mini); root.appendChild(note); root.appendChild(tiles); root.appendChild(chart); root.appendChild(f);
    root.__ = { av: av, a: a, c: c, mini: mini, note: note, tiles: tiles, chart: chart, f: f };
    tipEl = null;
  }
  function draw() {
    if (!root) return; var u = root.__, d = state.data, w = state.who || {};
    var shut = (state.collapsed || state.auto) && !state.pop; root.classList.toggle('cp', shut); u.c.setAttribute('aria-expanded', String(!shut)); u.c.setAttribute('aria-label', shut ? 'Expand usage' : 'Collapse usage');
    var name = w.name || '';
    u.av.textContent = (name || '?').trim().charAt(0).toLowerCase(); u.a.textContent = (name ? name + ' · ' : '') + 'counted on this PC';
    root.classList.toggle('ld', d === undefined); root.classList.toggle('em', !!(d && d.empty));
    var T = d ? [['Today', d.today, change(d.today, d.yesterday, 'yesterday'), true], ['7 days', d.d7, change(d.d7, d.prev7, 'last week')], ['30 days', d.d30, '≈ ' + txt(Math.round(d.d30 / 30)) + ' a day'], ['All time', d.all, d.since ? 'since ' + dayLabel(d.since) : ' ']]
                : [['Today', 0, ' ', true], ['7 days', 0, ' '], ['30 days', 0, ' '], ['All time', 0, ' ']];
    u.tiles.textContent = '';
    T.forEach(function (x) { var tile = el('div', 'tile' + (x[3] ? ' hl' : '')), k = el('div', 'k', x[0]), v = el('div', 'v'), dd = el('div', 'd', x[2]); var f = fmt(x[1]); v.appendChild(document.createTextNode(d ? f[0] : '—')); if (d && f[1]) v.appendChild(el('small', '', f[1])); tile.appendChild(k); tile.appendChild(v); tile.appendChild(dd); u.tiles.appendChild(tile); });
    u.mini.textContent = ''; if (d && !d.empty) { [['Today', d.today], ['7 days', d.d7], ['30 days', d.d30], ['All time', d.all]].forEach(function (x) { var s = el('span', '', x[0] + ' '); s.appendChild(el('b', '', txt(x[1]))); u.mini.appendChild(s); }); } else u.mini.textContent = d ? 'No usage yet' : 'Counting…';
    if (state.auto && state.hintAt && Date.now() - state.hintAt < 4200) u.mini.appendChild(el('span', '', 'Make the window taller to see the chart'));
    u.note.textContent = 'No usage on this account yet. Your numbers appear here after the first session.';
    drawChart(u, d);
    u.f.textContent = !d ? 'Counting your sessions…' : d.partial ? 'Still counting your older sessions… (' + d.pending + ' files left)' : 'This account’s sessions in all ' + (d.profiles > 1 ? d.profiles + ' profiles' : 'profiles') + ' on this PC · updated ' + ago(Date.parse(d.generated) || Date.now());
  }
  function drawChart(u, d) {
    u.chart.textContent = ''; if (!d || d.empty) return;
    var days = d.days || [], max = 0; days.forEach(function (x) { if (x.t > max) max = x.t; });
    var top = niceTop(max), plot = el('div', 'plot'), y = el('div', 'y'), bars = el('div', 'bars'), x = el('div', 'x');
    bars.setAttribute('role', 'group'); bars.setAttribute('aria-label', 'Tokens per day, last 30 days');
    [top, top / 2, 0].forEach(function (v) { y.appendChild(el('span', '', v ? txt(v) : '0')); });
    days.forEach(function (day, i) {
      var b = el('button', 'bar' + (i === days.length - 1 ? ' now' : '')), bi = el('i'); b.type = 'button'; b.tabIndex = 0;
      b.setAttribute('aria-label', dayLabel(day.d) + ': ' + txt(day.t) + ' tokens'); bi.style.height = Math.max(0, day.t / top * 100) + '%'; b.appendChild(bi);
      var show = function () { showTip(u, b, day, i === days.length - 1); }; b.addEventListener('mouseenter', show); b.addEventListener('focus', show); b.addEventListener('mouseleave', hideTip); b.addEventListener('blur', hideTip);
      bars.appendChild(b);
    });
    [0, 7, 14, 22].forEach(function (i) { if (days[i]) x.appendChild(el('span', '', dayLabel(days[i].d))); }); x.appendChild(el('span', '', 'Today'));
    plot.appendChild(y); plot.appendChild(bars); plot.appendChild(x); u.chart.appendChild(plot);
  }
  function showTip(u, b, day, isToday) {
    hideTip(); var chart = u.chart, tip = el('div', 'tip'), cr = chart.getBoundingClientRect(), br = b.getBoundingClientRect();
    tip.appendChild(el('b', '', txt(day.t) + ' tokens')); tip.appendChild(document.createTextNode(dayLabel(day.d) + (isToday ? ' (today)' : '')));
    chart.appendChild(tip); var half = tip.offsetWidth / 2;
    tip.style.left = Math.min(cr.width - half - 4, Math.max(half + 4, br.left - cr.left + br.width / 2)) + 'px'; tip.style.top = Math.max(tip.offsetHeight + 4, br.top - cr.top + 8) + 'px'; tipEl = tip;
  }
  function hideTip() { if (tipEl && tipEl.parentNode) tipEl.parentNode.removeChild(tipEl); tipEl = null; }

  // ---------- mounting: in the page's own flow, re-attached if the page re-renders ----------
  function ensureStyle() { var s = document.getElementById(STYLE_ID); if (!s) { s = document.createElement('style'); s.id = STYLE_ID; document.head.appendChild(s); } if (s.textContent !== CSS) s.textContent = CSS; }
  function theme(host) {   // follow the prompt box: its fill, its radius, the page's text color
    var cs = getComputedStyle(host.box), body = getComputedStyle(document.body), bg = cs.backgroundColor;
    var s = root.style; s.setProperty('--kit-u-ink', cs.color && cs.color !== 'rgba(0, 0, 0, 0)' ? cs.color : body.color);
    s.setProperty('--kit-u-surf', bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent' ? bg : 'color-mix(in srgb, ' + (body.backgroundColor === 'rgba(0, 0, 0, 0)' ? '#141814' : body.backgroundColor) + ' 60%, transparent)');
    s.setProperty('--kit-u-radius', cs.borderTopLeftRadius || '14px'); s.setProperty('--kit-u-bg', bg && bg !== 'rgba(0, 0, 0, 0)' ? bg : '#101410');
  }
  // The floating panel: when the open card does not fit the window, the arrow lifts it out of the page flow (a gap of its one-line height stays) and shows it over
  // the page, aligned with the prompt box. A click outside it, Escape, or the arrow puts it back.
  function openPop(host) {
    if (!spacer) { spacer = el('div'); spacer.id = 'kit-usage-sp'; }
    if (root.parentNode !== document.body) {
      spacer.style.height = (state.compactH || 78) + 'px'; spacer.style.marginTop = '8px';
      if (root.parentNode) root.parentNode.insertBefore(spacer, root);
      document.body.appendChild(root);
    }
    var br = host.box.getBoundingClientRect(), sr = spacer.getBoundingClientRect(), bottom = Math.max(32, innerHeight - (sr.bottom > 0 ? sr.bottom : innerHeight));
    root.classList.add('pop'); root.style.width = Math.round(host.width) + 'px'; root.style.left = Math.round(br.left) + 'px'; root.style.bottom = Math.round(bottom) + 'px';
    root.style.maxHeight = (innerHeight - bottom - 16) + 'px'; root.style.maxWidth = '100%'; root.style.marginLeft = ''; root.style.marginRight = ''; theme(host);
  }
  function closePop() {
    if (!root) return; root.classList.remove('pop'); ['left', 'bottom', 'top', 'right', 'width', 'maxHeight'].forEach(function (p) { root.style[p] = ''; });
    if (spacer && spacer.parentNode) spacer.parentNode.removeChild(spacer);
  }
  function outside(e) { if (state.pop && root && !root.contains(e.target)) { state.pop = false; draw(); mount(); } }
  function escKey(e) { if (e.key === 'Escape' && state.pop) { state.pop = false; draw(); mount(); } }
  function mount() {
    if (document.hidden) return;
    var host = findHost();
    // not on the home screen, or the account is not known (then there are no numbers to show, and never another account's): nothing is drawn
    if (!host || !state.who || !state.who.uuid) { if (state.pop) { state.pop = false; closePop(); } if (root && root.parentNode) root.parentNode.removeChild(root); return; }
    ensureStyle(); if (!root) { build(); draw(); }
    if (!state.pop && root.classList.contains('pop')) closePop();
    var sig = host.col && host.col.tagName + '|' + Math.round(host.width);
    if (state.pop) { openPop(host); return; }
    if (host.after) { if (root.parentNode !== host.col || root.previousElementSibling !== host.after) host.col.insertBefore(root, host.after.nextSibling); root.style.width = Math.round(host.width) + 'px'; root.style.marginLeft = 'auto'; root.style.marginRight = 'auto'; }
    else { if (root.parentNode !== host.col || host.col.lastElementChild !== root) host.col.appendChild(root); root.style.width = ''; root.style.marginLeft = ''; root.style.marginRight = ''; }
    root.style.maxWidth = '100%'; theme(host); state.hostSig = sig;
    if (!state.collapsed && !state.pop) {   // wanted open: it opens in place only when the whole card fits in the window (the home page does not scroll), otherwise it shows one line
      var was = state.auto; root.classList.remove('cp'); var rr = root.getBoundingClientRect(), need = rr.bottom + 48 > innerHeight;   // keeps about half an inch free under the card
      state.auto = need; if (need !== was) draw(); else root.classList.toggle('cp', need);
      if (need) state.compactH = Math.round(root.getBoundingClientRect().height);   // the gap to leave if the card is lifted out as a floating panel
    }
  }
  var lastFull = 0;
  function loop(force) {   // the search for the right place scans the page, so it runs every 2 s (at once after a resize, or when the card is not in the page)
    if (!force && root && root.parentNode && !state.pop && Date.now() - lastFull < 2000) return;
    lastFull = Date.now(); try { mount(); } catch (e) { }
  }

  window.__kitUsage = {
    v: VERSION,
    who: function () {   // which account is this window signed in to? asked of the page's own account endpoint (cached for the life of the page)
      var now = Date.now(), reply = function () { return { uuid: state.who && state.who.uuid || null, name: state.who && state.who.name || '', visible: !!(root && root.parentNode), home: isHome() }; };
      if (state.who && now - state.whoAt < 120000) return Promise.resolve(reply());
      if (state.busy && now - state.busyAt < 15000) return Promise.resolve(reply()); state.busy = true; state.busyAt = now;
      var ctl = typeof AbortController === 'function' ? new AbortController() : null, to = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) { } }, 10000) : 0;
      return fetch('/api/account', { credentials: 'same-origin', headers: { accept: 'application/json' }, signal: ctl ? ctl.signal : undefined }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        clearTimeout(to);
        var a = j && (j.account || j) || {}; var uuid = a.uuid || a.account_uuid || a.id || null, name = a.display_name || a.full_name || a.name || (j && (j.display_name || j.full_name)) || '';
        var before = state.who && state.who.uuid;
        state.who = { uuid: uuid, name: String(name || '').trim().split(/\s+/)[0] || '' }; state.whoAt = Date.now(); state.busy = false;
        if (before && before !== uuid) state.data = undefined;   // another account signed in without a page reload: its own numbers only, never the previous ones
        draw(); mount(); return reply();
      }).catch(function () { clearTimeout(to); state.busy = false; state.who = state.who || { uuid: null, name: '' }; state.whoAt = Date.now() - 90000; mount(); return reply(); });   // try again in 30 s; meanwhile an unknown account draws nothing
    },
    set: function (d) { state.data = d === null ? undefined : d; draw(); mount(); },
    reset: function () { state.data = undefined; state.who = null; state.whoAt = 0; draw(); },
    debug: function () { var h = findHost(); return { home: isHome(), path: location.pathname, input: !!promptInput(), cands: candidates().slice(0, 6).map(function (e) { var r = e.getBoundingClientRect(); return { tag: e.tagName, role: e.getAttribute('role') || '', ce: e.getAttribute('contenteditable') || '', ph: (e.getAttribute('placeholder') || e.getAttribute('data-placeholder') || e.getAttribute('aria-label') || '').slice(0, 40), w: Math.round(r.width), h: Math.round(r.height) }; }), host: h ? { tag: h.col.tagName, cls: String(h.col.className).slice(0, 60), w: Math.round(h.width), kids: h.col.children.length } : null, acct: String(state.who && state.who.uuid || '').slice(0, 8), fit: { raw: (function () { try { return localStorage.getItem(KEY) } catch (e) { return 'err' } })(), chosen: state.chosen, auto: state.auto, collapsed: state.collapsed, ih: innerHeight, bottom: root ? Math.round(root.getBoundingClientRect().bottom) : null, cls: root ? root.className : '' }, chain: chain(), mounted: !!(root && root.parentNode) }; },
    unmount: function () { clearInterval(state.timer); try { window.removeEventListener('resize', loop); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', escKey, true); } catch (e) { } if (root && root.parentNode) root.parentNode.removeChild(root); if (spacer && spacer.parentNode) spacer.parentNode.removeChild(spacer); var s = document.getElementById(STYLE_ID); if (s) s.remove(); root = null; }
  };
  state.timer = setInterval(loop, 700); window.addEventListener('resize', loop); document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', escKey, true); loop();
})();
