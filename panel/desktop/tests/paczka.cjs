// Test dymny okna panelu z paczki (instalator Windows, .dmg macOS, AppImage/budowa Linux) na prawdziwym systemie:
//   node desktop/tests/paczka.cjs <vizrs-cg-playout>
// Bez serwera panelu (vizrs-live jest tylko na Linuksie) – atrapa panelu w Node: /api/status z tokenem i strona.
// Sprawdza: okno wstaje i wykonuje skrypt w WebView (WebKitGTK / WebView2 / WKWebView), bez zapisanego panelu = okno
// „Połącz z panelem”, z --connect panel idzie przez pośrednika okna (adres 127.0.0.1, token dokleja program, strona go
// nie zna), lista połączeń w VIZRS_CONFIG. Pełny test (vizrs-live, konta, okno połączenia): okno.cjs (Linux).
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
// okna w teście po polsku (lang.rs: VIZRS_LANG wygrywa z językiem systemu, a CI ma en-US); dziedziczą je procesy potomne
process.env.VIZRS_LANG = 'pl';

const APP = path.resolve(process.argv[2] || '');
const TOKEN = 'paczka-panel-0123456789';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vizrs-cg-playout-paczka-'));
const ENV = { ...process.env, VIZRS_CONFIG: path.join(tmp, 'cfg'), XDG_STATE_HOME: path.join(tmp, 'state') };
for (const k of ['VIZRS_LIVE_CONNECT', 'VIZRS_LIVE_TOKEN']) delete ENV[k];

let failed = 0;
const ok = (c, name, info) => { if (c) console.log('PASS ' + name); else { failed++; console.log('FAIL ' + name + ' → ' + JSON.stringify(info)); } };

const PROBE = path.join(tmp, 'probe.js');
fs.writeFileSync(PROBE, `(async () => {
  const post = (r) => window.__vizrsPost('probe:' + JSON.stringify(r));
  if (document.getElementById('go') && document.getElementById('url')) return post({ where: 'connect' });
  const status = await fetch('/api/status').then((r) => r.status).catch(() => 0);
  post({ where: document.getElementById('atrapa') ? 'panel' : 'inne', href: location.href, status,
    html: document.documentElement.outerHTML.includes(${JSON.stringify(TOKEN)}), cookie: document.cookie });
})();`);

// okno asynchronicznie: atrapa panelu odpowiada w tej samej pętli zdarzeń (spawnSync by ją wstrzymał)
const run = (args) => new Promise((resolve) => {
  const out = path.join(tmp, `out-${Math.random().toString(36).slice(2)}.json`);
  // wyjście do pliku, nie do potoku (Windows: potomek z uchwytem potoku wstrzymałby zakończenie)
  const logPath = path.join(tmp, 'okno.log'), log = fs.openSync(logPath, 'w');
  const child = spawn(APP, ['--probe', PROBE, '--probe-out', out, ...args], { env: ENV, stdio: ['ignore', log, log] });
  const timer = setTimeout(() => child.kill(), 90000);
  const done = (status) => {
    clearTimeout(timer);
    fs.closeSync(log);
    let res = null;
    try { res = JSON.parse(fs.readFileSync(out, 'utf8')); } catch { /* brak wyniku */ }
    resolve({ res, status, log: fs.readFileSync(logPath, 'utf8').slice(-600) });
  };
  child.on('exit', done);
  child.on('error', (e) => { fs.writeSync(log, String(e)); done(null); });
});

(async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    const auth = req.headers.authorization === `Bearer ${TOKEN}`;
    seen.push({ url: req.url, auth });
    if (!auth) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end('{"error":"token"}'); }
    if (req.url.startsWith('/api/status')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"ok":true}'); }
    if (req.url.startsWith('/api/auth')) { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{"accounts":false}'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><title>Atrapa panelu</title></head><body><main id="atrapa">panel</main></body></html>');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const PANEL = `http://127.0.0.1:${srv.address().port}`;
  try {
    ok(fs.existsSync(APP), 'program istnieje', APP);
    const a = await run([]);
    ok(a.res?.where === 'connect', 'start bez zapisanego panelu: okno „Połącz z panelem” w WebView', a.res || a);
    const b = await run(['--connect', PANEL, '--token', TOKEN]);
    ok(b.res?.where === 'panel' && b.res.status === 200, 'panel przez pośrednika okna: strona i API z tokenem', b.res || b);
    ok(!!b.res && b.res.href.startsWith('http://127.0.0.1:') && !b.res.href.startsWith(PANEL + '/'), 'strona spod adresu pośrednika, nie panelu', b.res?.href);
    ok(!!b.res && !b.res.html && !b.res.cookie.includes(TOKEN), 'token panelu nie trafia do strony', b.res && { html: b.res.html, cookie: b.res.cookie });
    ok(seen.some((s) => s.url.startsWith('/api/status') && s.auth), 'pośrednik dokleja token w żądaniach do panelu', seen.slice(0, 5));
  } catch (e) {
    console.error(e);
    failed++;
  } finally {
    srv.close();
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  console.log(failed ? `\n${failed} NIEUDANYCH` : '\nTest dymny okna panelu z paczki zaliczony');
  process.exit(failed ? 1 : 0);
})();
