// injector-usage.test.js - the usage-card hook inside the theme layer, run against stand-ins for Electron and for a window.   node tests/injector-usage.test.js
// Checks: the card code is loaded, the account is asked, the counter is started with the account and --all-profiles (and never without an account), the numbers go in as
// a string to parse (never as code), an account change clears the old numbers first, a stuck page does not block the card for good, and the two switch files work.
'use strict';
const Module = require('module'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), { EventEmitter } = require('events');
const injector = path.join(__dirname, '..', 'bin', 'app-theme', 'injector.js');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'inj-usage-')), ud = path.join(T, 'userdata'), home = path.join(T, 'home');
fs.mkdirSync(path.join(ud, 'theme'), { recursive: true }); fs.mkdirSync(path.join(home, '.local', 'bin', 'app-theme'), { recursive: true });
fs.writeFileSync(path.join(home, '.local', 'bin', 'app-theme', 'usage-card.js'), '/* CARDCODE */ window.__kitUsage = window.__kitUsage || {};');
fs.writeFileSync(path.join(home, '.local', 'bin', 'claude-usage-card.js'), '// counter');
process.env.USERPROFILE = home; process.env.HOME = home;
// a saved theme, as the mod writes it, so the layer has something to paint
const cfg = path.join(T, 'cfg'); fs.mkdirSync(path.join(cfg, 'plugins', 'store'), { recursive: true }); process.env.CLAUDE_CONFIG_DIR = cfg;
fs.writeFileSync(path.join(cfg, 'plugins', 'store', 'backdrop-themes_test.json'), JSON.stringify({ spec: { mode: 'dark', bg: '#101820', accent: '#ff6b6b', accent2: '#ffd166', blur: 14, opacity: 0.55, motion: 'still' }, scene: { svg: '<svg xmlns="http://www.w3.org/2000/svg"/>', fx: { brightness: 1, contrast: 1, saturation: 1 } } }));
let fails = 0, n = 0; const check = (name, ok, detail) => { n++; if (ok) console.log('  PASS  ' + name); else { fails++; console.log('  [FAIL] ' + name + ' :: ' + JSON.stringify(detail)) } };
const realNow = Date.now; let skew = 0; Date.now = () => realNow() + skew;
const wait = ms => new Promise(r => setTimeout(r, ms));

const handlers = {}, forks = []; let counterReply = { ok: true, empty: false, today: 5, yesterday: 4, d7: 50, prev7: 40, d30: 300, all: 9000, days: [], models: [{ model: 'x";globalThis.PWNED=1;//\u2028</script>' }], generated: new Date().toISOString() };
const electron = {
  app: { getPath: () => ud, on: (e, f) => { handlers[e] = f }, whenReady: () => Promise.resolve(), quit() { } },
  nativeTheme: { themeSource: 'system' }, nativeImage: {},
  utilityProcess: { fork(script, args, opts) { forks.push({ script, args, opts }); const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.pid = 4242; c.kill = () => { }; setTimeout(() => { c.emit('spawn'); c.stdout.emit('data', JSON.stringify(counterReply) + '\n'); c.stdout.emit('end'); c.emit('exit', 0) }, 15); return c } }
};
const orig = Module._load; Module._load = function (req, ...rest) { return req === 'electron' ? electron : orig.call(this, req, ...rest) };
require(injector);

let whoReply = { uuid: '11111111-aaaa-4aaa-8aaa-111111111111', name: 'x', visible: true, home: true };
function makeWc(url) {
  const wc = { calls: [], hs: {}, whoHangs: false, getURL: () => url, isDestroyed: () => false, on(ev, f) { (this.hs[ev] = this.hs[ev] || []).push(f) }, removeInsertedCSS: () => Promise.resolve(),
    css: 0, restores: 0, insertCSS() { this.css++; return Promise.resolve('k' + this.css) },
    executeJavaScript(code) { this.calls.push(code); if (/__kitRestore\(\)/.test(code)) this.restores++; if (/^\(function pageCompute/.test(code)) return Promise.resolve('html.cds-root{}'); if (/__kitUsage \? window\.__kitUsage\.who\(\)/.test(code)) return this.whoHangs ? new Promise(() => { }) : Promise.resolve(whoReply); if (/debug\(\)/.test(code)) return Promise.resolve('{}'); return Promise.resolve(0) } };
  return wc;
}
const fire = (wc, ev) => (wc.hs[ev] || []).forEach(f => f());
const has = (wc, re) => wc.calls.some(c => re.test(c));
const log = () => { try { return fs.readFileSync(path.join(ud, 'theme', 'injector.log'), 'utf8') } catch { return '' } };

(async () => {
  await wait(150);
  const wc = makeWc('https://claude.ai/epitaxy'); handlers['web-contents-created'](null, wc);
  fire(wc, 'did-finish-load'); await wait(2300);
  check('the card code is loaded into the page', has(wc, /CARDCODE/), wc.calls.length);
  check('the account is asked of the page', has(wc, /who\(\)/), '');
  check('the counter starts once, as a utility process, with the account and --all-profiles', forks.length === 1 && forks[0].args.includes('--all-profiles') && forks[0].args[forks[0].args.indexOf('--account') + 1] === whoReply.uuid && /claude-usage-card\.js$/.test(forks[0].script) && forks[0].opts.stdio === 'pipe', forks[0]);
  const setCall = wc.calls.find(c => /__kitUsage\.set\(JSON\.parse\(/.test(c));
  check('the numbers go in as a string to parse, not as code', !!setCall && !/__kitUsage\.set\(\{/.test(setCall), setCall && setCall.slice(0, 60));
  let got; const sandbox = { window: { __kitUsage: { set: d => { got = d } } }, globalThis: {} }; vm.createContext(sandbox); vm.runInContext(setCall, sandbox);
  check('even a hostile model name arrives as plain text and runs nothing', got && got.models[0].model === counterReply.models[0].model && sandbox.globalThis.PWNED === undefined && sandbox.PWNED === undefined, got && got.models);

  // another account: the old numbers are cleared first, then the new account's are loaded
  whoReply = Object.assign({}, whoReply, { uuid: '22222222-bbbb-4bbb-8bbb-222222222222' }); const before = wc.calls.length;
  fire(wc, 'did-navigate-in-page'); await wait(900);
  const after = wc.calls.slice(before);
  check('an account change clears the old numbers first', after.findIndex(c => /set\(null\)/.test(c)) >= 0 && after.findIndex(c => /JSON\.parse/.test(c)) > after.findIndex(c => /set\(null\)/.test(c)), after.map(c => c.slice(0, 40)));
  check('...and the counter runs for the NEW account', forks.length === 2 && forks[1].args[forks[1].args.indexOf('--account') + 1] === '22222222-bbbb-4bbb-8bbb-222222222222', forks.map(f => f.args[f.args.indexOf('--account') + 1]));

  // the page cannot say who it is: no numbers at all, never a guess
  const wc2 = makeWc('https://claude.ai/epitaxy'); handlers['web-contents-created'](null, wc2); whoReply = Object.assign({}, whoReply, { uuid: null }); const f0 = forks.length;
  fire(wc2, 'did-finish-load'); await wait(2300);
  check('an unknown account starts no counter and sends no numbers', forks.length === f0 && !has(wc2, /JSON\.parse/), forks.length - f0);

  // a page that never answers must not block the card for good
  const wc3 = makeWc('https://claude.ai/epitaxy'); handlers['web-contents-created'](null, wc3); wc3.whoHangs = true; whoReply = Object.assign({}, whoReply, { uuid: '33333333-cccc-4ccc-8ccc-333333333333' });
  fire(wc3, 'did-finish-load'); await wait(2300); const whoCalls1 = wc3.calls.filter(c => /who\(\)/.test(c)).length;
  skew = 61000; wc3.whoHangs = false; fire(wc3, 'did-navigate-in-page'); await wait(900);
  check('a stuck tick is given up after a minute and the card works again', whoCalls1 === 1 && wc3.calls.filter(c => /who\(\)/.test(c)).length >= 2 && has(wc3, /JSON\.parse/), whoCalls1);
  skew = 0;

  // the off switch for the card, live
  fs.writeFileSync(path.join(ud, 'theme', 'no-usage-card'), ''); const b4 = wc.calls.length; await wait(1200);
  check('creating the file "no-usage-card" removes the card at once', wc.calls.slice(b4).some(c => /unmount/.test(c)), wc.calls.slice(b4).map(c => c.slice(0, 30)));
  fs.unlinkSync(path.join(ud, 'theme', 'no-usage-card'));

  // the theme layer's own off switch, live: the file "disable" in the theme folder
  const painted = wc.css; check('the saved theme was painted into the page', painted >= 1, painted);
  const r0 = wc.restores; fs.writeFileSync(path.join(ud, 'theme', 'disable'), ''); await wait(1400);
  check('creating the file "disable" gives the page its own look back within a moment', wc.restores > r0, [wc.restores, r0]);
  const c0 = wc.css; fs.unlinkSync(path.join(ud, 'theme', 'disable')); await wait(1400);
  check('deleting it paints the theme again', wc.css > c0, [wc.css, c0]);

  // pages that are not the app interface are left alone
  const other = makeWc('https://example.com/'); handlers['web-contents-created'](null, other); fire(other, 'did-finish-load'); await wait(2000);
  check('a page that is not claude.ai gets no card code at all', other.calls.length === 0 || !has(other, /CARDCODE/), other.calls.length);

  check('the log never holds an account id or message text', !/[0-9a-f]{8}-[0-9a-f]{4}-4/.test(log().replace(/usage card: \{[^\n]*/g, '')), log().slice(-200));
  Date.now = realNow; fs.rmSync(T, { recursive: true, force: true });
  console.log(n + ' checks, ' + fails + ' failed'); process.exit(fails ? 1 : 0);
})();
