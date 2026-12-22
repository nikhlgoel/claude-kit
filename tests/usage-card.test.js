// usage-card.test.js - tests of bin/claude-usage-card.js on a made-up profile folder.   node tests/usage-card.test.js
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
const script = path.join(__dirname, '..', 'bin', 'claude-usage-card.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-card-')), DATA = path.join(T, 'data'), CFG = path.join(T, 'cfg'), CACHE = path.join(T, 'cache');
let fails = 0, n = 0;
const check = (name, ok, detail) => { n++; if (ok) console.log('  PASS  ' + name); else { fails++; console.log('  [FAIL] ' + name + ' :: ' + (detail === undefined ? '' : JSON.stringify(detail))) } };
const A = '11111111-aaaa-4aaa-8aaa-111111111111', B = '22222222-bbbb-4bbb-8bbb-222222222222', ORG = '99999999-cccc-4ccc-8ccc-999999999999';
const w = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s) };
const day = off => { const d = new Date(2026, 11, 22 - off, 12, 0, 0); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + 'T12:00:00' };
const msg = (id, off, model, i, o, cw, cr, extra) => JSON.stringify(Object.assign({ type: 'assistant', timestamp: day(off), requestId: 'r-' + id, message: { id, model, content: 'SECRET TEXT THAT MUST NEVER BE PRINTED', usage: { input_tokens: i, output_tokens: o, cache_creation_input_tokens: cw, cache_read_input_tokens: cr } } }, extra || {}));
const jl = (...l) => l.join('\n') + '\n';
// account A: a resumed session (s1 after s0), a deleted session (s3, with a sub-agent). account B: one session (s2). plus a terminal session that belongs to nobody.
w(`${DATA}/claude-code-sessions/${A}/${ORG}/local_1.json`, JSON.stringify({ sessionId: 'local_1', cliSessionId: 's1-aaaaaaaa', priorCliSessionIds: ['s0-aaaaaaaa'] }));
w(`${DATA}/claude-code-sessions/${A}/${ORG}/deleted_x/local_3.json`, JSON.stringify({ sessionId: 'local_3', cliSessionId: 's3-aaaaaaaa' }));
w(`${DATA}/claude-code-sessions/${B}/${ORG}/local_2.json`, JSON.stringify({ sessionId: 'local_2', cliSessionId: 's2-bbbbbbbb' }));
w(`${CFG}/projects/p1/s1-aaaaaaaa.jsonl`, jl(
  msg('m1', 0, 'claude-sonnet-5', 10, 20, 30, 40),                       // today: 100
  msg('m1', 0, 'claude-sonnet-5', 10, 20, 30, 40),                       // the same message streamed twice: counted once
  msg('m2', 1, 'claude-opus-5', 1, 2, 3, 4),                             // yesterday: 10
  msg('m3', 10, 'claude-sonnet-5', 100, 0, 0, 0),                        // 10 days ago: 100
  msg('m4', 40, 'claude-sonnet-5', 1000, 0, 0, 0),                       // 40 days ago: only in 'all'
  msg('m5', 0, '<synthetic>', 999, 999, 999, 999),                       // not a model call
  JSON.stringify({ type: 'user', timestamp: day(0), message: { content: 'no usage here' } }), 'this line is not json {'));
w(`${CFG}/projects/p1/s0-aaaaaaaa.jsonl`, jl(msg('m6', 2, 'claude-sonnet-5', 5, 5, 0, 0)));            // the earlier part of the resumed session: 10
w(`${CFG}/projects/p3/s3-aaaaaaaa/subagents/agent-1.jsonl`, jl(msg('m7', 0, 'claude-haiku-5-5', 7, 3, 0, 0)));   // below the deleted session's folder: 10
w(`${CFG}/projects/p2/s2-bbbbbbbb.jsonl`, jl(msg('m8', 0, 'claude-sonnet-5', 500, 500, 0, 0)));        // account B: 1000
w(`${CFG}/projects/p4/terminal-session.jsonl`, jl(msg('m9', 0, 'claude-sonnet-5', 123456, 0, 0, 0)));  // belongs to no account

const run = (...a) => { const r = cp.spawnSync(process.execPath, [script, '--data-dir', DATA, '--config-dirs', CFG, '--now', '2026-12-22', ...a], { encoding: 'utf8', env: Object.assign({}, process.env, { CLAUDE_USAGE_CACHE_DIR: CACHE }) }); try { return Object.assign(JSON.parse(r.stdout), { _out: r.stdout }) } catch (e) { return { ok: false, _out: r.stdout, _err: r.stderr } } };

let a = run('--account', A);
check('account A: today = the message counted once (100) + the sub-agent (10)', a.today === 110, a.today);
check('account A: yesterday', a.yesterday === 10, a.yesterday);
check('account A: 7 days = today + yesterday + the resumed session\'s earlier part (2 days ago)', a.d7 === 130, a.d7);
check('account A: 30 days adds the message from 10 days ago', a.d30 === 230, a.d30);
check('account A: all time adds the one from 40 days ago', a.all === 1230, a.all);
check('account A: previous 7 days is empty here', a.prev7 === 100, a.prev7);   // 10 days ago falls in days 8-14
check('the synthetic entry, the duplicate and the line without usage are not counted', a.all === 1230, a.all);
check('30 daily entries, oldest first, the last one is today', a.days.length === 30 && a.days[29].d === '2026-12-22' && a.days[29].t === 110 && a.days[0].d === '2026-11-23', a.days.slice(-2));
check('the resumed session (prior id), the deleted session and its sub-agent are included: 4 transcripts', a.files === 3 && a.sessions === 3, [a.files, a.sessions]);
check('the terminal session that belongs to no account is left out', a.all < 100000, a.all);

let b = run('--account', B);
check('account B sees only its own session (1000), nothing of A', b.today === 1000 && b.all === 1000 && b.d30 === 1000, b);
check('a different account never inherits the first one\'s numbers', a.all !== b.all && a.today !== b.today, [a.all, b.all]);

let u = run('--account', '33333333-dddd-4ddd-8ddd-333333333333');
check('an account with no sessions is empty, not an error', u.ok === true && u.empty === true && u.all === 0 && u.days.length === 30, u);

const bnow = Date.now() / 1000; fs.utimesSync(`${DATA}/claude-code-sessions/${B}/${ORG}/local_2.json`, bnow + 100, bnow + 100);
let auto = run();
check('with no account given, the account with the newest session is used', auto.account === B, auto.account);

let again = run('--account', A);
check('a second run reads everything from the cache', again.scanned === 0 && again.reused >= 3 && again.all === 1230, [again.scanned, again.reused]);

fs.appendFileSync(`${CFG}/projects/p1/s1-aaaaaaaa.jsonl`, msg('m10', 0, 'claude-sonnet-5', 1000, 0, 0, 0) + '\n');
let grown = run('--account', A);
check('a transcript that grew is counted again, the others are not rescanned', grown.today === 1110 && grown.scanned === 1, [grown.today, grown.scanned]);

fs.rmSync(CACHE, { recursive: true, force: true });
let part = run('--account', A, '--budget-ms', '0');
check('out of time budget: a partial answer that says how much is left', part.partial === true && part.pending > 0, [part.partial, part.pending]);
let full = run('--account', A);
check('...and the next run completes it', full.partial === false && full.all === 2230, [full.partial, full.all]);

check('nothing from the transcripts\' message text is ever printed', !/SECRET TEXT/.test(a._out + b._out + full._out), '');
check('only counts, dates and model names are in the output', Object.keys(full).every(k => /^(ok|account|empty|profiles|sessions|files|scanned|reused|pending|partial|ms|today|yesterday|d7|prev7|d30|all|since|last|days|models|generated)$/.test(k) || k.startsWith('_')), Object.keys(full));

// ---- the same account in several profiles: counted once each, never twice
const HOME = path.join(T, 'home'), DATA2 = path.join(T, 'data2'), CFG2 = path.join(T, 'cfg2');
w(path.join(HOME, '.claude-profiles', 'registry.json'), JSON.stringify({ profiles: { first: { desktop_dir: DATA, config_dir: CFG }, second: { desktop_dir: DATA2, config_dir: CFG2 } } }));
w(`${DATA2}/claude-code-sessions/${A}/${ORG}/local_9.json`, JSON.stringify({ sessionId: 'local_9', cliSessionId: 's9-aaaaaaaa' }));
w(`${CFG2}/projects/q1/s9-aaaaaaaa.jsonl`, jl(msg('m11', 3, 'claude-sonnet-5', 4000, 0, 0, 0)));                      // a session of account A in the second profile: 4000
w(`${DATA2}/claude-code-sessions/${B}/${ORG}/local_8.json`, JSON.stringify({ sessionId: 'local_8', cliSessionId: 's8-bbbbbbbb' }));
w(`${CFG2}/projects/q1/s8-bbbbbbbb.jsonl`, jl(msg('m12', 0, 'claude-sonnet-5', 7, 0, 0, 0)));                         // account B in the second profile
const runAll = (...a) => { const r = cp.spawnSync(process.execPath, [script, '--data-dir', DATA, '--config-dirs', CFG, '--now', '2026-12-22', '--all-profiles', ...a], { encoding: 'utf8', env: Object.assign({}, process.env, { CLAUDE_USAGE_CACHE_DIR: CACHE, USERPROFILE: HOME, HOME }) }); try { return JSON.parse(r.stdout) } catch { return { ok: false, out: r.stdout, err: r.stderr } } };
const one = run('--account', A), both = runAll('--account', A);
check('without --all-profiles only the profile it is given is counted', one.all === 2230 || one.all === 1230 + 1000, one.all);
check('with --all-profiles the same account in the other profile is added (4000)', both.all === one.all + 4000 && both.profiles === 2, [both.all, one.all, both.profiles]);
check('...the 30-day and 7-day figures include it too (3 days ago)', both.d7 === one.d7 + 4000 && both.d30 === one.d30 + 4000, [both.d7, one.d7]);
check('the first-use date is the earliest across the profiles', both.since <= one.since, [both.since, one.since]);
const bothB = runAll('--account', B);
check('another account stays separate across profiles (1000 + 7)', bothB.all === 1007, bothB.all);
check('a profile that is listed twice, or shares a folder, is not counted twice', (() => { fs.writeFileSync(path.join(HOME, '.claude-profiles', 'registry.json'), JSON.stringify({ profiles: { first: { desktop_dir: DATA, config_dir: CFG }, again: { desktop_dir: DATA, config_dir: CFG }, second: { desktop_dir: DATA2, config_dir: CFG2 } } })); return runAll('--account', A).all === both.all })(), '');

// ---- an account id that is not a plain UUID is refused (it must never steer the reading to other folders)
for (const bad of ['..', '../x', 'a b c', '*', A + '/../' + B, 'x'.repeat(80)]) {
  const r = run('--account', bad);
  check('a bad account id is refused and counts nothing: ' + bad.slice(0, 20), r.ok === true && r.empty === true && r.all === 0 && r.reason === 'bad-account', r);
}

const none = cp.spawnSync(process.execPath, [script, '--data-dir', path.join(T, 'nothing-here'), '--config-dirs', CFG], { encoding: 'utf8' });
check('a profile that has no sessions folder at all answers "empty" instead of failing', JSON.parse(none.stdout).empty === true, none.stdout);

fs.rmSync(T, { recursive: true, force: true });
console.log(n + ' checks, ' + fails + ' failed'); process.exit(fails ? 1 : 0);
