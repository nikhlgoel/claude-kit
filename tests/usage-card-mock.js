// usage-card-mock.js - a stand-in for the Claude home screen, to try bin/app-theme/usage-card.js in any browser.   node tests/usage-card-mock.js   then open http://127.0.0.1:5198/
//   /                 the home screen (greeting, tip, prompt box, project row, shortcuts); ?scene=paper for a light theme
//   /epitaxy/local_x  a conversation page (the card must not appear there)
// In the page's console (or the browser tool), load the card and give it numbers:
//   (0,eval)(await (await fetch('/usage-card.js')).text()); await __kitUsage.who(); __kitUsage.set(await (await fetch('/sample.json')).json())
// Things to check: the card sits under the shortcuts at the prompt box's width; one number per tile; a translucent border; the arrow collapses it; with too little
// room it shows one line and the arrow opens a floating panel (click outside or Escape closes it); __kitUsage.set(null) shows the loading state;
// /api/account?as={"uuid":"...","display_name":"other"} followed by __kitUsage.reset() switches the account.
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const CARD = path.join(__dirname, '..', 'bin', 'app-theme', 'usage-card.js');
let who = { uuid: '11111111-aaaa-4aaa-8aaa-111111111111', display_name: 'white Example' };
const iso = off => { const d = new Date(); d.setDate(d.getDate() - off); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') };
const days = Array.from({ length: 30 }, (_, i) => ({ d: iso(29 - i), t: Math.round(1e8 * (1.5 + Math.sin(i * 0.9) + (i % 7 === 3 ? 3 : 0))) }));
const sum = a => a.reduce((s, x) => s + x.t, 0);
const sample = { ok: true, account: who.uuid, empty: false, sessions: 12, files: 40, today: days[29].t, yesterday: days[28].t, d7: sum(days.slice(-7)), prev7: sum(days.slice(-14, -7)), d30: sum(days), all: sum(days) * 5, since: iso(120), days, generated: new Date().toISOString() };
const page = scene => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>mock</title><style>
body{margin:0;min-height:100vh;font-family:system-ui,Segoe UI,sans-serif;color:#f2f3ee;background:radial-gradient(800px 500px at 70% 20%,rgba(120,150,60,.3),transparent 60%),linear-gradient(160deg,#1c2a1f,#101a14)}
body.paper{color:#25221c;background:linear-gradient(160deg,#f7f3ea,#efe9dc)}main{display:grid;justify-items:center;padding:70px 20px 40px}
.col{width:654px;max-width:100%;display:flex;flex-direction:column;gap:14px}h2{font-weight:500;text-align:center;margin:0 0 8px}
.tip,.box{border:1px solid rgba(255,255,255,.12);background:rgba(14,20,16,.62);border-radius:14px}body.paper .tip,body.paper .box{border-color:rgba(37,34,28,.14);background:rgba(255,255,255,.66)}
.tip{padding:11px 16px;display:flex;justify-content:space-between}.box{padding:14px 16px}.box textarea{width:100%;border:0;background:transparent;color:inherit;font:inherit;resize:none;outline:0;height:44px}
.row{display:flex;justify-content:space-between;font-size:14px;opacity:.75}.short{display:grid;gap:8px;font-size:14px;opacity:.8}nav a{color:inherit;margin-right:12px}
</style></head><body class="${scene}"><nav><a href="/">home</a><a href="/epitaxy/local_x">conversation</a></nav><main><div class="col" id="col"><h2>white, you’ve got mail</h2>
<div class="tip"><span>Dream even bigger with Opus 5.6 and Sonnet 5.6.</span><span>Try it</span></div><div class="box"><textarea placeholder="Describe a task or ask a question"></textarea></div>
<div class="row"><span>project ▾ Local ▾</span><span>Sonnet Medium ▾</span></div><div class="short"><span>Waiting for input</span><span>Continue uncommitted work</span></div></div></main></body></html>`;
http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname === '/usage-card.js') { r.writeHead(200, { 'content-type': 'application/javascript' }); return r.end(fs.readFileSync(CARD, 'utf8')); }
  if (u.pathname === '/api/account') { if (u.searchParams.get('as')) who = JSON.parse(u.searchParams.get('as')); r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify(who)); }
  if (u.pathname === '/sample.json') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify(sample)); }
  r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(page(u.searchParams.get('scene') || ''));
}).listen(5198, '127.0.0.1', () => console.log('mock home screen on http://127.0.0.1:5198/'));
