// claude-usage.js - token usage across all Claude profiles, from the session transcripts (projects/**/*.jsonl).
// Usage: node claude-usage.js [--html] [--open] [--json]   (default: text summary)
// Incremental: per-file results are cached in ~/.local/claude-usage/cache.json (keyed by size+mtime).
// Streaming duplicates are removed by message id. "tokens" = input + output + cache-write + cache-read.
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const H = os.homedir();
// Accounts come from the profile registry (~/.claude-profiles/registry.json): one row per profile, named as its desktop shortcut.
// Optional ~/.claude-profiles/display-names.json ({ "<shortcut name>": "<registry name>" }) renames rows. Profiles that share a
// transcripts folder (symlinks) are counted once, under the first profile that owns it.
const stripBom = s => (s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s);
function loadAccounts() {
  const out = [], seen = new Set(), disp = {};
  try { for (const [shortcut, reg] of Object.entries(JSON.parse(stripBom(fs.readFileSync(path.join(H, '.claude-profiles', 'display-names.json'), 'utf8'))))) disp[reg] = shortcut; } catch {}
  let reg = null; try { reg = JSON.parse(stripBom(fs.readFileSync(path.join(H, '.claude-profiles', 'registry.json'), 'utf8'))); } catch {}
  const profiles = reg && reg.profiles ? Object.entries(reg.profiles) : [];
  for (const [name, e] of profiles) {
    const cfg = e.config_dir || path.join(H, '.claude-profiles', name);
    const proj = path.join(cfg, 'projects'); let real; try { real = fs.realpathSync(proj).toLowerCase(); } catch { continue; }
    if (seen.has(real)) continue; seen.add(real);
    const plan = [path.join(cfg, 'plan-usage-history.json'), e.desktop_dir ? path.join(e.desktop_dir, 'plan-usage-history.json') : ''].find(p => p && fs.existsSync(p)) || path.join(cfg, 'plan-usage-history.json');
    out.push({ name: disp[name] || name, email: '', dir: fs.realpathSync(proj), plan });
  }
  if (!out.length) out.push({ name: 'default', email: '', dir: path.join(H, '.claude', 'projects'), plan: path.join(H, '.claude', 'plan-usage-history.json') });
  return out;
}
const ACCOUNTS = loadAccounts();
const OUT = path.join(H, '.local', 'claude-usage'); fs.mkdirSync(OUT, { recursive: true });
const CACHE = path.join(OUT, 'cache.json');
let cache = {}; try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}
const args = new Set(process.argv.slice(2));

function* walk(d) {
  let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of ents) { const p = path.join(d, e.name); if (e.isDirectory()) yield* walk(p); else if (e.name.endsWith('.jsonl')) yield p; }
}
// per file: { 'YYYY-MM-DD': { model: [in,out,cw,cr,msgs] } } (local date)
function scan(file) {
  const out = {}, seen = new Set();
  const lines = function* () {
    const fd = fs.openSync(file, 'r'); const buf = Buffer.allocUnsafe(8 * 1024 * 1024); let rest = Buffer.alloc(0);
    try {
      for (;;) {
        const n = fs.readSync(fd, buf, 0, buf.length, null); if (n === 0) break;
        const chunk = Buffer.concat([rest, buf.subarray(0, n)]); const cut = chunk.lastIndexOf(10);
        if (cut < 0) { rest = chunk; continue; }
        for (const l of chunk.subarray(0, cut).toString('utf8').split('\n')) yield l;
        rest = Buffer.from(chunk.subarray(cut + 1));
      }
      if (rest.length) yield rest.toString('utf8');
    } finally { fs.closeSync(fd); }
  };
  for (const line of lines()) {
    if (line.indexOf('"usage"') < 0) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    const m = j.message; if (!m || !m.usage || !m.model || m.model === '<synthetic>') continue;
    const key = (m.id || '') + '|' + (j.requestId || ''); if (m.id && seen.has(key)) continue; seen.add(key);
    const t = new Date(j.timestamp); if (isNaN(t)) continue;
    const day = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
    const u = m.usage, a = ((out[day] ||= {})[m.model] ||= [0, 0, 0, 0, 0]);
    a[0] += u.input_tokens || 0; a[1] += u.output_tokens || 0; a[2] += u.cache_creation_input_tokens || 0; a[3] += u.cache_read_input_tokens || 0; a[4]++;
  }
  return out;
}
const data = {}; let scanned = 0, reused = 0;
for (const acc of ACCOUNTS) {
  const days = (data[acc.name] = {});
  for (const f of [...walk(acc.dir), ...walk(acc.dir + '-archive')]) {
    let st; try { st = fs.statSync(f); } catch { continue; }
    const k = f + '|' + st.size + '|' + Math.floor(st.mtimeMs);
    let r = cache[k];
    if (!r) { try { r = scan(f); cache[k] = r; scanned++; } catch { r = {}; } } else reused++;   // a file that cannot be read now is skipped, not remembered as empty
    for (const [d, models] of Object.entries(r)) for (const [mo, a] of Object.entries(models)) {
      const t = ((days[d] ||= {})[mo] ||= [0, 0, 0, 0, 0]); for (let i = 0; i < 5; i++) t[i] += a[i];
    }
  }
}
// drop cache entries for files that no longer exist/changed
const live = new Set(); for (const acc of ACCOUNTS) for (const f of [...walk(acc.dir), ...walk(acc.dir + '-archive')]) { try { const s = fs.statSync(f); live.add(f + '|' + s.size + '|' + Math.floor(s.mtimeMs)); } catch {} }
for (const k of Object.keys(cache)) if (!live.has(k)) delete cache[k];
fs.writeFileSync(CACHE, JSON.stringify(cache));

const sum = (days, from) => { const s = { tok: 0, out: 0, msgs: 0, in: 0, cw: 0, cr: 0 }; for (const [d, ms] of Object.entries(days)) { if (from && d < from) continue; for (const a of Object.values(ms)) { s.in += a[0]; s.out += a[1]; s.cw += a[2]; s.cr += a[3]; s.msgs += a[4]; } } s.tok = s.in + s.out + s.cw + s.cr; return s; };
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const today = new Date(), ago = n => iso(new Date(today.getFullYear(), today.getMonth(), today.getDate() - n));
const PERIODS = [['Today', iso(today)], ['7 days', ago(6)], ['30 days', ago(29)], ['All time', null]];
const fmt = n => n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n);
// reference works for the "you've used Nx more tokens than ..." line (approx. tokens, ~1.3 tokens/word)
const BOOKS = [['The Hobbit', 125e3], ['Harry Potter 1', 130e3], ['Les Misérables', 750e3], ['War and Peace', 780e3], ['the whole Harry Potter series', 1.4e6], ['the English Wikipedia (text)', 4.5e9]];
const book = n => { let b = BOOKS[0]; for (const x of BOOKS) if (n >= x[1]) b = x; return `${fmt(Math.round(n / b[1]))}x ${b[0]}`; };

const total = {}; for (const a of ACCOUNTS) for (const [d, ms] of Object.entries(data[a.name])) for (const [mo, v] of Object.entries(ms)) { const t = ((total[d] ||= {})[mo] ||= [0, 0, 0, 0, 0]); for (let i = 0; i < 5; i++) t[i] += v[i]; }
const rows = [...ACCOUNTS.map(a => [a.name, data[a.name]]), ['ALL ACCOUNTS', total]];
const table = rows.map(([n, d]) => ({ name: n, periods: PERIODS.map(([l, f]) => ({ label: l, ...sum(d, f) })) }));

// plan limits: latest sample per profile (fh = 5h window %, sd = 7-day %)
const plans = ACCOUNTS.map(a => { try { const s = JSON.parse(fs.readFileSync(a.plan, 'utf8')).samples; const l = s[s.length - 1]; return { name: a.name, fh: l.u.fh, sd: l.u.sd, at: new Date(l.t).toLocaleString() }; } catch { return { name: a.name, fh: null, sd: null, at: '-' }; } });
const daily = []; for (let i = 29; i >= 0; i--) { const d = ago(i); daily.push({ d, perAcc: ACCOUNTS.map(a => sum({ [d]: data[a.name][d] || {} }).tok) }); }
const models = {}; for (const ms of Object.values(total)) for (const [mo, v] of Object.entries(ms)) models[mo] = (models[mo] || 0) + v[0] + v[1] + v[2] + v[3];
const allTok = sum(total).tok;
const fresh = sum(total); const freshTok = fresh.in + fresh.out + fresh.cw; // cache reads re-count the same context, so not used for the comparison
const result = { generated: new Date().toISOString(), table, plans, daily, models, scanned, reused, compare: book(freshTok), freshTok };

if (args.has('--summary')) {
  const all = table[table.length - 1].periods, per = n => fmt(all[n].tok);
  const line = `Usage  today ${per(0)}  ·  7d ${per(1)}  ·  30d ${per(2)}  ·  all time ${per(3)} (${fmt(result.freshTok)} new, ~${result.compare})  ·  ` +
    table.slice(0, -1).map(t => `${t.name.split(' ')[0]} ${fmt(t.periods[0].tok)}/${fmt(t.periods[3].tok)}`).join('  ');
  fs.writeFileSync(path.join(OUT, 'usage.json'), JSON.stringify(result));
  fs.writeFileSync(path.join(OUT, 'summary.txt'), line); console.log(line); process.exit(0);
}
if (args.has('--json')) { console.log(JSON.stringify(result)); process.exit(0); }
if (args.has('--html')) {
  const max = Math.max(1, ...daily.map(x => x.perAcc.reduce((a, b) => a + b, 0)));
  const colors = ['#d97757', '#6a9bcc', '#788c5d', '#a78bfa', '#f472b6', '#38bdf8', '#fbbf24', '#34d399'];
  const bars = daily.map(x => { const tot = x.perAcc.reduce((a, b) => a + b, 0); const segs = x.perAcc.map((v, i) => `<div style="height:${(v / max * 100).toFixed(2)}%;background:${colors[i % colors.length]}"></div>`).join(''); return `<div class="b" title="${x.d}: ${fmt(tot)} tokens"><div class="stack">${segs}</div><span>${x.d.slice(8)}</span></div>`; }).join('');
  const tbl = table.map(t => `<tr><th>${t.name}</th>${t.periods.map(p => `<td>${fmt(p.tok)}<small>${fmt(p.out)} out · ${p.msgs} msgs</small></td>`).join('')}</tr>`).join('');
  const pl = plans.map(p => `<tr><th>${p.name}</th><td>${p.fh ?? '-'}%</td><td>${p.sd ?? '-'}%</td><td>${p.at}</td></tr>`).join('');
  const md = Object.entries(models).sort((a, b) => b[1] - a[1]).map(([m, v]) => `<tr><th>${m}</th><td>${fmt(v)}</td></tr>`).join('');
  const html = `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Claude usage</title><style>:root{color-scheme:light dark;--bg:#faf9f5;--fg:#141413;--mut:#6b6a63;--card:#fff;--ln:#e8e6dc}@media(prefers-color-scheme:dark){:root{--bg:#1c1b19;--fg:#f0eee6;--mut:#9c9a90;--card:#262522;--ln:#3a3935}}body{background:var(--bg);color:var(--fg);font:15px system-ui,sans-serif;margin:0;padding:24px 16px}main{max-width:900px;margin:auto}h1{font-size:22px}h2{font-size:15px;color:var(--mut);margin:28px 0 8px;font-weight:600}.card{background:var(--card);border:1px solid var(--ln);border-radius:12px;padding:14px;overflow-x:auto}table{border-collapse:collapse;width:100%}th,td{text-align:right;padding:8px;border-bottom:1px solid var(--ln)}th{text-align:left;font-weight:600}tr:last-child>*{border:0}small{display:block;color:var(--mut);font-size:11px}.big{font-size:30px;font-weight:700}.chart{display:flex;gap:3px;align-items:flex-end;height:140px}.b{flex:1;display:flex;flex-direction:column;justify-content:flex-end;height:100%;font-size:9px;color:var(--mut);text-align:center}.stack{display:flex;flex-direction:column-reverse;flex:1;justify-content:flex-start}.leg span{display:inline-block;margin-right:14px}.leg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px}</style><main><h1>Claude usage</h1><p class=mut>Updated ${new Date().toLocaleString()} · from session transcripts on this PC</p><div class=card><div class=big>${fmt(allTok)} tokens all time</div><div>${fmt(result.freshTok)} of those are new tokens (not cache re-reads), about ${result.compare} in text volume.</div></div><h2>Tokens by account and period (input + output + cache)</h2><div class=card><table><tr><th></th>${PERIODS.map(p => `<td><b>${p[0]}</b></td>`).join('')}</tr>${tbl}</table></div><h2>Last 30 days</h2><div class=card><div class=chart>${bars}</div><p class=leg>${ACCOUNTS.map((a, i) => `<span><i style="background:${colors[i % colors.length]}"></i>${a.name}</span>`).join('')}</p></div><h2>Plan limits (latest sample)</h2><div class=card><table><tr><th></th><td>5-hour</td><td>7-day</td><td>sampled</td></tr>${pl}</table></div><h2>By model (all accounts)</h2><div class=card><table>${md}</table></div></main>`;
  fs.writeFileSync(path.join(OUT, 'usage.html'), html);
  if (args.has('--open')) cp.exec('start "" "' + path.join(OUT, 'usage.html') + '"');
  console.log('wrote ' + path.join(OUT, 'usage.html'));
  process.exit(0);
}
console.log(`Claude usage (tokens = input+output+cache)  [scanned ${scanned} new/changed files, ${reused} cached]\n`);
console.log('Account'.padEnd(34) + PERIODS.map(p => p[0].padStart(10)).join(''));
for (const t of table) console.log(t.name.slice(0, 33).padEnd(34) + t.periods.map(p => fmt(p.tok).padStart(10)).join(''));
console.log(`\nAll time: ${fmt(result.freshTok)} new tokens (excl. cache re-reads) ~ ${result.compare}`);
console.log('\nPlan limits (latest sample): ' + plans.map(p => `${p.name} 5h ${p.fh ?? '-'}% / 7d ${p.sd ?? '-'}%`).join('  |  '));
