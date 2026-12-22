// injector-quit.test.js - the theme layer inside the app quits the app when the kit writes <data dir>\theme\quit (a graceful close instead of a force-kill).
// Runs the real injector.js against a stand-in for Electron:   node tests/injector-quit.test.js
const Module = require('module'), fs = require('fs'), os = require('os'), path = require('path');
const injector = path.join(__dirname, '..', 'bin', 'app-theme', 'injector.js');
const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'inj-quit-'));
let quits = 0, fails = 0, n = 0;
const check = (name, ok, detail) => { n++; if (ok) console.log('  PASS  ' + name); else { fails++; console.log('  [FAIL] ' + name + ' :: ' + (detail || '')) } };
const electron = { app: { getPath: () => ud, on: () => {}, whenReady: () => Promise.resolve(), quit: () => { quits++ } }, nativeTheme: { themeSource: 'system' }, nativeImage: {} };
const orig = Module._load; Module._load = function (req, ...rest) { return req === 'electron' ? electron : orig.call(this, req, ...rest) };
const quitFile = path.join(ud, 'theme', 'quit');
fs.mkdirSync(path.join(ud, 'theme'), { recursive: true }); fs.writeFileSync(quitFile, 'left over from an earlier run');
require(injector);
const wait = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await wait(700);
  check('a leftover quit file is removed at start and does not quit the app', !fs.existsSync(quitFile) && quits === 0, 'exists=' + fs.existsSync(quitFile) + ' quits=' + quits);
  fs.writeFileSync(quitFile, 'quit'); await wait(700);
  check('writing the quit file makes the app quit (once) and consumes the file', quits === 1 && !fs.existsSync(quitFile), 'quits=' + quits + ' exists=' + fs.existsSync(quitFile));
  fs.writeFileSync(path.join(ud, 'theme', 'something-else'), 'x'); await wait(500);
  check('any other file in the folder does not quit the app', quits === 1, 'quits=' + quits);
  fs.writeFileSync(quitFile, 'quit'); await wait(700);
  check('a second request quits again', quits === 2, 'quits=' + quits);
  const log = fs.readFileSync(path.join(ud, 'theme', 'injector.log'), 'utf8');
  check('the request is logged without any personal data', /quit requested by the kit/.test(log) && !/\\Users\\|@/.test(log.split('quit requested')[1] || ''), log.slice(-200));
  console.log(n + ' checks, ' + fails + ' failed'); process.exit(fails ? 1 : 0);
})();
