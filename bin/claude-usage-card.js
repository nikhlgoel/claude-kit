#!/usr/bin/env node
// claude-usage-card.js - token usage of ONE signed-in account, for the usage card on the Claude Desktop home screen.
//   node claude-usage-card.js --data-dir <profile data folder> --config-dirs "<dir1;dir2>" [--account <uuid>] [--budget-ms 25000] [--now 2026-12-22]
// Prints one line of JSON. Only counts are read from the transcripts (token numbers, model names, dates); no message text is kept or printed.
//
// Which sessions belong to an account: Claude Desktop stores every session under <data folder>\claude-code-sessions\<account>\<organization>\local_*.json
// and names the transcript in it (cliSessionId, plus priorCliSessionIds when a session was resumed). A transcript is <config>\projects\<project>\<id>.jsonl, and
// everything below a folder named <id> (sub-agents) belongs to the same session. So signing in with another account shows that account's sessions only.
// Counting rules are those of claude-usage.js (same cache file, so the two never scan the same transcript twice): tokens = input + output + cache writes +
// cache reads, one entry per message id, days in local time.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');

const argv = process.argv.slice(1);   // found by name, so it does not matter whether the runtime puts the script at index 1 (node) or not (utility process)
const opt = (name, dflt) => { const i = argv.indexOf('--' + name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt; };
const DATA = opt('data-dir', ''), ACCOUNT = opt('account', ''), BUDGET = Number(opt('budget-ms', 25000));
const CONFIGS = opt('config-dirs', '').split(/[;|]/).map(s => s.trim()).filter(Boolean);
const NOW = opt('now', '') ? new Date(opt('now') + 'T12:00:00') : new Date();
const CACHE_DIR = process.env.CLAUDE_USAGE_CACHE_DIR || path.join(os.homedir(), '.local', 'claude-usage');
const CACHE = path.join(CACHE_DIR, 'cache.json');
const t0 = Date.now();

const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')) } catch { return null } };
const lsDirs = d => { try { return fs.readdirSync(d, { withFileTypes: true }) } catch { return [] } };
const done = o => { process.stdout.write(JSON.stringify(o) + '\n', () => process.exit(0)); setTimeout(() => process.exit(0), 3000) };   // leave only after the line has been written

// ---- 1. the account's sessions
const sessRoot = path.join(DATA, 'claude-code-sessions');
const accounts = lsDirs(sessRoot).filter(e => e.isDirectory() && /^[0-9a-f-]{20,}$/i.test(e.name)).map(e => e.name);
function sessionFiles(dir, out) {   // local_*.json in the organization folder and in deleted_* folders below it
  for (const e of lsDirs(dir)) {
    const p = path.join(dir, e.name);
    if (e.isFile() && /^local_.*\.json$/.test(e.name)) out.push(p);
    else if (e.isDirectory() && /^deleted_/.test(e.name)) sessionFiles(p, out);
  }
  return out;
}
function newestActivity(acc) { let best = 0; for (const org of lsDirs(path.join(sessRoot, acc))) if (org.isDirectory()) for (const f of sessionFiles(path.join(sessRoot, acc, org.name), [])) { try { best = Math.max(best, fs.statSync(f).mtimeMs) } catch { } } return best }
const EMPTY = { ok: true, empty: true, days: [], today: 0, yesterday: 0, d7: 0, prev7: 0, d30: 0, all: 0 };
// an account id is a UUID: anything else (a path, a wildcard) is refused, so the value can never steer the reading anywhere else
if (ACCOUNT && !/^[0-9a-f-]{20,64}$/i.test(ACCOUNT)) { done(Object.assign({ account: '', reason: 'bad-account' }, EMPTY)); return }
let account = ACCOUNT;
if (!account) account = accounts.map(a => [a, newestActivity(a)]).sort((x, y) => y[1] - x[1]).map(x => x[0])[0] || '';
if (!account) { done({ ok: true, account: '', empty: true, reason: 'no-sessions-folder', days: [], today: 0, yesterday: 0, d7: 0, prev7: 0, d30: 0, all: 0 }); return }
// With --all-profiles the same account is counted in every profile registered on this PC (one account can be signed in in several of them): their data folders
// and config folders are added to the ones given. A folder reached twice (a shared folder, a link) is read once.
const dataDirs = [], seenData = new Set();
if (argv.includes('--all-profiles')) {
  const reg = readJson(path.join(os.homedir(), '.claude-profiles', 'registry.json')), home = os.homedir();
  for (const [name, e] of Object.entries((reg && reg.profiles) || {})) { if (e && e.desktop_dir) dataDirs.push(String(e.desktop_dir)); CONFIGS.push(e && e.config_dir ? String(e.config_dir) : path.join(home, '.claude-profiles', name)); }
  CONFIGS.push(path.join(home, '.claude'));
}
dataDirs.unshift(DATA);
const ids = new Set(); let profilesUsed = 0;
for (const dd of dataDirs) {
  let real; try { real = fs.realpathSync(dd).toLowerCase() } catch { continue } if (seenData.has(real)) continue; seenData.add(real);
  const root = path.join(dd, 'claude-code-sessions'); let any = false;
  for (const org of lsDirs(path.join(root, account))) {
    if (!org.isDirectory()) continue;
    for (const f of sessionFiles(path.join(root, account, org.name), [])) {
      const j = readJson(f); if (!j) continue;
      for (const id of [j.cliSessionId, ...(Array.isArray(j.priorCliSessionIds) ? j.priorCliSessionIds : [])]) if (typeof id === 'string' && /^[0-9a-zA-Z-]{8,}$/.test(id)) { ids.add(id); any = true; }
    }
  }
  if (any) profilesUsed++;
}

// ---- 2. their transcripts
const files = [];
function walkOwned(dir, owned, depth) {
  for (const e of lsDirs(dir)) {
    const p = path.join(dir, e.name);
    if (e.isFile() && e.name.endsWith('.jsonl')) { if (owned || ids.has(e.name.slice(0, -6))) files.push(p) }
    else if (e.isDirectory() && depth < 6) walkOwned(p, owned || ids.has(e.name), depth + 1);
  }
}
const seenDirs = new Set();
for (const cfg of CONFIGS) for (const sub of ['projects', 'projects-archive']) {
  let real; try { real = fs.realpathSync(path.join(cfg, sub)).toLowerCase() } catch { continue }
  if (seenDirs.has(real)) continue; seenDirs.add(real);
  for (const proj of lsDirs(path.join(cfg, sub))) if (proj.isDirectory()) walkOwned(path.join(cfg, sub, proj.name), false, 0);
}

// ---- 3. counts per file, cached by size and modification time (the file claude-usage.js also uses)
let cache = readJson(CACHE) || {};
let scanned = 0, reused = 0, pending = 0, dirty = false;
function scan(file) {
  const out = {}, seen = new Set(); const fd = fs.openSync(file, 'r'); const buf = Buffer.allocUnsafe(8 * 1024 * 1024); let rest = Buffer.alloc(0);
  const handle = line => {
    if (line.indexOf('"usage"') < 0) return;
    let j; try { j = JSON.parse(line) } catch { return }
    const m = j.message; if (!m || !m.usage || !m.model || m.model === '<synthetic>') return;
    const key = (m.id || '') + '|' + (j.requestId || ''); if (m.id && seen.has(key)) return; seen.add(key);
    const t = new Date(j.timestamp); if (isNaN(t)) return;
    const u = m.usage, a = ((out[iso(t)] ||= {})[m.model] ||= [0, 0, 0, 0, 0]);
    a[0] += u.input_tokens || 0; a[1] += u.output_tokens || 0; a[2] += u.cache_creation_input_tokens || 0; a[3] += u.cache_read_input_tokens || 0; a[4]++;
  };
  try {
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null); if (n === 0) break;
      const chunk = Buffer.concat([rest, buf.subarray(0, n)]); const cut = chunk.lastIndexOf(10);
      if (cut < 0) { rest = chunk; continue }
      for (const l of chunk.subarray(0, cut).toString('utf8').split('\n')) handle(l);
      rest = Buffer.from(chunk.subarray(cut + 1));
    }
    if (rest.length) handle(rest.toString('utf8'));
  } finally { fs.closeSync(fd) }
  return out;
}
function saveCache() {
  if (!dirty) return;
  try { fs.mkdirSync(CACHE_DIR, { recursive: true }); const tmp = CACHE + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(cache)); fs.renameSync(tmp, CACHE); dirty = false } catch { }
}
const perDay = {}, models = {};
let first = '', last = '';
for (const f of files) {
  let st; try { st = fs.statSync(f) } catch { continue }
  const k = f + '|' + st.size + '|' + Math.floor(st.mtimeMs);
  let r = cache[k];
  if (!r) {
    if (Date.now() - t0 > BUDGET) { pending++; continue }   // out of time: what is counted so far is returned, the rest is picked up next time
    try { r = scan(f); cache[k] = r; scanned++; dirty = true; if (scanned % 25 === 0) saveCache() } catch { continue }
  } else reused++;
  for (const [d, ms] of Object.entries(r)) for (const [mo, a] of Object.entries(ms)) {
    const tok = a[0] + a[1] + a[2] + a[3]; perDay[d] = (perDay[d] || 0) + tok; models[mo] = (models[mo] || 0) + tok;
    if (!first || d < first) first = d; if (!last || d > last) last = d;
  }
}
saveCache();

// ---- 4. the numbers the card shows
const ago = n => iso(new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate() - n));
const days = []; for (let i = 29; i >= 0; i--) { const d = ago(i); days.push({ d, t: perDay[d] || 0 }) }
const sumFrom = (from, to) => Object.entries(perDay).reduce((s, [d, v]) => s + (d >= from && (!to || d <= to) ? v : 0), 0);
const all = Object.values(perDay).reduce((s, v) => s + v, 0);
const topModels = Object.entries(models).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([model, tokens]) => ({ model, tokens }));
done({
  ok: true, account, empty: all === 0, profiles: profilesUsed, sessions: ids.size, files: files.length, scanned, reused, pending, partial: pending > 0, ms: Date.now() - t0,
  today: perDay[ago(0)] || 0, yesterday: perDay[ago(1)] || 0, d7: sumFrom(ago(6)), prev7: sumFrom(ago(13), ago(7)), d30: sumFrom(ago(29)), all,
  since: first, last, days, models: topModels, generated: new Date().toISOString()
});
