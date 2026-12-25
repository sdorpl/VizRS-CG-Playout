// Test e2e panelu VizRS CG Playout na działającym panelu + legacy z mostem (np. po tests/stack.sh up).
// Użycie: PLAYWRIGHT_DIR=<katalog z node_modules/playwright> node tests/e2e.cjs [http://127.0.0.1:18090]
// Zakłada kanał przez formularz, zmienia go, usuwa; przechodzi przez wszystkie widoki bez błędów JS.

const path = require('path');
const dir = process.env.PLAYWRIGHT_DIR;
if (!dir) {
  console.error('Ustaw PLAYWRIGHT_DIR (katalog z node_modules/playwright).');
  process.exit(2);
}
const { chromium } = require(path.join(dir, 'node_modules', 'playwright'));
const BASE = process.argv[2] || 'http://127.0.0.1:18090';

let failed = 0;
function check(cond, msg) {
  console.log((cond ? 'ok   ' : 'BŁĄD ') + msg);
  if (!cond) failed++;
}

(async () => {
  const browser = await chromium.launch();
  // testy sprawdzają polskie napisy: przeglądarka po polsku (i18n.js wybiera język z przeglądarki, a CI ma en-US)
  for (const k of ['newContext', 'newPage']) { const f = browser[k].bind(browser); browser[k] = (o = {}) => f({ locale: 'pl-PL', ...o }); }
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  let expectFail = false; // testy negatywne API z poziomu strony: zamierzone 4xx nie są błędami
  page.on('pageerror', (e) => errors.push(e.message));
  // 404 miniatury strony VizRS jest zamierzony: CG Playout nie ma jej jeszcze, panel pokazuje napis „VizRS n”
  const thumb404 = (status, url) => status === 404 && /\/api\/cg\/live\/thumbs\//.test(url || '');
  page.on('console', (m) => m.type() === 'error' && !((expectFail || thumb404(404, m.location()?.url)) && /Failed to load resource/.test(m.text())) && errors.push(m.text()));
  // K22: przebudowy kanału z panelu – BuildPlayout przez most (Refresh), nie Reset CG Playout (`/rebuild`)
  const builds = [];
  page.on('request', (r) => { if (/\/api\/cmd\/BuildPlayout$/.test(r.url())) builds.push(JSON.parse(r.postData() || '{}')); });
  page.on('response', (r) => r.status() >= 400 && !expectFail && !thumb404(r.status(), r.url()) && errors.push(`${r.status()} ${r.request().method()} ${r.url()}`));


  // ---------- R9: atrapa VizRS CG Playout (127.0.0.1:18700, panel uruchomiony z --cg-url przez tests/stack.sh) ----------
  // Stan jak w CG Playout: kanały z sygnałem studia, wstrzymanie, audycje LIVE; sprawdza token panelu CG i brak Origin.
  const CG_TOKEN = 'test-cg-token-0123456789';
  const cgSeen = [];
  const cgActions = []; // K13: TAKE / CONTINUE / OUT z treścią (cgSeen sprawdza token każdego żądania)
  const vizrsSeen = [];
  const T0 = Date.now(); // ramówka atrapy stała w czasie, jak EPG prawdziwego CG Playout
  const CG = {
    hold: false, anytime: true, library: null, operators: [], windows: [], windowPosts: [], marks: [],
    layers: [{ layer: 10, page: '1001', name: 'Belka tytułowa', scene: 'belka', since: T0 - 30000 }], asrun: [{ t: T0 - 60000, kind: 'item_start', title: 'Wiadomosci' }],
    graphics: { rules: { on_clip: 'TAKE 4001 headline={title}', on_ad: '', ad_match: { path: '/reklamy/', title: '' }, on_end: '', end_seconds: 60, shows: [], channels: { 24: { on_end: '', shows: [{ show_title: 'x', on_clip: 'TAKE 9' }] } },
      secondary: [{ name: 'E2E belki', target: { show_title: '^Wiadomo' }, events: [{ page: '1001', anchor: 'start', offset_s: 10, duration_s: 8 }], approved: null }] }, source: 'config', store: true },
    shows: [{ id: '24-poranek-na-zywo', channel: '24', title: 'Poranek na żywo', duration: '01:00:00', plot: '', collection: true, collection_name: 'LIVE · Poranek na żywo', next: null }],
  };
  const cgServer = require('http').createServer((q, r) => {
    let raw = '';
    q.on('data', (d) => (raw += d));
    q.on('end', () => {
      const send = (code, b) => { r.writeHead(code, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(b)); };
      // atrapa VizRS CG System na tym samym porcie (panel: --vizrs-url :18700): /output z tokenem wyjścia jak w VizRS
      const vu = new URL(q.url, 'http://x');
      if (vu.pathname === '/output' || vu.pathname === '/trio') {
        vizrsSeen.push(q.url);
        if (vu.pathname === '/trio' || vu.searchParams.get('token') !== 'e2e-vizrs-output') return send(401, { error: 'wymagany token' });
        r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return r.end(`<!doctype html><title>VizRS output</title><body data-bus="${vu.searchParams.get('bus') || 'program'}">VizRS</body>`);
      }
      if (q.headers['x-operator']) CG.operators.push(Buffer.from(q.headers['x-operator'], 'latin1').toString('utf8')); // jak CG Playout: nagłówek w UTF-8
      cgSeen.push(`${q.method} ${q.url} ${q.headers.authorization === 'Bearer ' + CG_TOKEN ? 'token' : 'BEZ TOKENU'}${q.headers.origin ? ' origin' : ''}`);
      if (q.headers.authorization !== 'Bearer ' + CG_TOKEN) return send(401, { error: 'zły token panelu' });
      const body = raw ? JSON.parse(raw) : {};
      const now = Date.now();
      const u = q.url;
      // miniatura strony VizRS (CG Playout GET /api/live/thumbs/<nr>.png): PNG 1×1 dla strony 1001, inne – 404
      if (u === '/api/live/thumbs/1001.png') {
        r.writeHead(200, { 'Content-Type': 'image/png' });
        return r.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYGBgAAAABQABDQottAAAAABJRU5ErkJggg==', 'base64'));
      }
      if (u.startsWith('/api/live/thumbs/')) return send(404, { error: 'brak miniatury tej strony' });
      if (u === '/health') return send(200, { sessions: 1, overlay: ['24'], ingest: { channels: ['24'] }, captures: [{ channel: '24', size: '1280x720', fps: 25, mode: 'frames', drawn_by: 'native', status: 'capturing' }] });
      if (u === '/etv/pages?channel=24') return send(200, { pages: [{ number: 1001, name: 'Belka tytułowa', playout: { at: -60, out: 5, ref: 'programme' } }, { number: 3001, name: 'Wracamy po reklamie' }, { number: 4001, name: 'Pasek' }] });
      if (u === '/api/live/state') return send(200, {
        ingest: true, now, features: ['layers', 'take', 'asrun', 'logs', 'on_live', 'input_on_live', 'live_watermark', 'input_select', 'youtube_cookies', 'events', 'approval', ...(CG.noWindows ? [] : ['windows']), ...(CG.keepFeature ? ['windows_keep'] : []), ...(CG.noPanelSteps ? [] : ['shows_panel_steps'])],
        channels: [{ number: '24', name: 'INFO24', source: { live: true, audio: true, video: 'h264', seconds: 75 }, on_air: !CG.hold && CG.anytime, hold: CG.hold, takeover: !CG.hold && CG.anytime, anytime: CG.anytime, layers: CG.layers,
          now: { title: 'Wiadomosci', start: T0 - 60000, stop: T0 + 60000, live: false }, next_live: { title: 'Poranek na żywo', start: T0 + 3600000, stop: T0 + 7200000, live: true },
          input: CG.input || null,
          // K23: okna nagłej emisji (jak CG Playout: bieżące albo najbliższe i wszystkie kanału)
          window: CG.windows[0] || null, windows: CG.windows,
          inputs: [{ kind: 'rtmp', host: 'tv.example.pl', port: 1936, app: '/live', key: 'studio-klucz', passphrase: '', streamid: '', id: '00000000000000a1', label: 'RTMP 1936', state: 'on' },
            { kind: 'srt', host: '', port: 9000, app: '', key: '', passphrase: 'tajne haslo', streamid: '', id: '00000000000000a2', label: 'SRT 9000', state: 'waiting' },
            { kind: 'youtube', url: 'https://youtu.be/abc123', youtube: 'video', id: '00000000000000a3', label: 'YouTube youtu.be/abc123', state: CG.input ? 'off' : '' },
            { kind: 'link', url: 'https://cdn.example.pl/live/index.m3u8?token=tajny-token', scheme: 'https', id: '00000000000000a4', label: 'Link HLS cdn.example.pl', state: CG.input ? 'off' : '' }] }],
        events: [{ at: T0 - 5000, channel: '24', text: 'nadawca połączony' }],
        version: '0.9.0-test', etv: { configured: true, ok: true, error: null }, settings: { library: null, store: true, graphics_off: !!CG.graphicsOff },
        guide: { 24: [{ title: 'Wiadomosci', start: T0 - 60000, stop: T0 + 60000, live: false }, { title: 'Poranek na żywo', start: T0 + 3600000, stop: T0 + 7200000, live: true }] },
      });
      // K28: znacznik panelu `etv_steps: "panel"` – CG zapisuje tylko plik, kroki w legacy robi panel przez most
      const viaPanel = body.etv_steps === 'panel';
      if ('etv_steps' in body) CG.marks.push(`${q.method} ${u} ${body.etv_steps}`);
      const q24 = (title) => (CG.library == null ? null : `type:remote_stream AND library_id:${CG.library} AND sort_title:"${title.toLowerCase()}"`);
      const etvOf = (show, extra = {}) => ({ library: CG.library, collection_name: 'LIVE · ' + show.title, collection_query: q24(show.title), collection_id: show.collection_id ?? null, shared: false, ...extra });
      if (u === '/api/live/shows' && q.method === 'GET') return send(200, { shows: CG.shows.map((x) => ({ ...x, collection_query: q24(x.title) })), error: null, channels: [{ number: '24', name: 'INFO24' }], guide_known: true, max: 50,
        etv: { configured: true, ok: true, error: null }, settings: { library: CG.library, store: true } });
      if (u === '/api/live/settings' && q.method === 'PUT') { CG.library = body.library; return send(200, { library: CG.library, store: true }); }
      // skan biblioteki audycji (po „Dodaj folder /config/vizrs-live”)
      if (u === '/api/live/shows/scan' && q.method === 'POST' && viaPanel) {
        // jak CG Playout: odczyt kolekcji z legacy (tu przez most panelu) i numery kolekcji zapamiętane przy audycjach
        return api('GetAllSmartCollections').then((res) => {
          const all = res.result || [];
          for (const x of CG.shows) { const c = all.find((y) => y.Name === x.collection_name); x.collection_id = c ? c.Id : null; x.collection = !!c; }
          send(200, { show: null, steps: CG.shows.map((x) => ({ step: 'collection', ok: x.collection, detail: x.collection_name })) });
        }, (e) => send(500, { error: e.message }));
      }
      if (u === '/api/live/shows/scan' && q.method === 'POST') { CG.scans = (CG.scans || 0) + 1; return send(200, { steps: [{ step: 'scan', ok: true, detail: 'skan biblioteki 7 zlecony' }] }); }
      if (u === '/api/live/shows' && q.method === 'POST') {
        if (!/[\p{L}\d]/u.test(body.title || '')) return send(400, { error: 'tytuł: 1–200 znaków, choć jedna litera albo cyfra' });
        const show = { id: `${body.channel}-${body.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, channel: body.channel, title: body.title, duration: body.duration, plot: body.plot, content_rating: body.content_rating ?? '', collection: !viaPanel, collection_id: null, collection_name: 'LIVE · ' + body.title, next: null, file_ok: true, airings: 0 };
        CG.shows.push(show);
        if (viaPanel) return send(200, { show, steps: [{ step: 'file', ok: true, detail: 'vizrs-live/x.yml' }], etv: etvOf(show) });
        return send(200, { show, steps: [{ step: 'file', ok: true, detail: 'vizrs-live/x.yml' }, { step: 'collection', ok: true, detail: '' }] });
      }
      let m;
      if ((m = u.match(/^\/api\/live\/shows\/([\w.-]+)$/)) && q.method === 'PUT') {
        const show = CG.shows.find((x) => x.id === m[1]);
        if (!show) return send(404, { error: 'nie ma takiej audycji' });
        Object.assign(show, { title: body.title, duration: body.duration, plot: body.plot, content_rating: body.content_rating ?? '', collection_name: 'LIVE · ' + body.title });
        if (viaPanel) return send(200, { show, steps: [{ step: 'file', ok: true, detail: `vizrs-live/${show.id}.yml` }], etv: etvOf(show) });
        return send(200, { show, steps: [{ step: 'file', ok: true, detail: `vizrs-live/${show.id}.yml` }, { step: 'collection', ok: true, detail: '' }] });
      }
      if ((m = u.match(/^\/api\/live\/shows\/([\w.-]+)$/)) && q.method === 'DELETE') {
        const gone = CG.shows.find((x) => x.id === m[1]);
        CG.shows = CG.shows.filter((x) => x.id !== m[1]);
        if (viaPanel && gone) return send(200, { show: null, steps: [{ step: 'file', ok: true, detail: `vizrs-live/${gone.id}.yml usunięty` }], etv: etvOf(gone) });
        return send(200, { ok: true });
      }
      // K23: okna nagłej emisji – walidacja jak w CG Playout (src/windows.rs) w skrócie
      if (u === '/api/live/channels/24/windows' && q.method === 'POST') {
        CG.windowPosts.push(body);
        const start = Date.parse(body.start), end = Date.parse(body.end);
        if (!/(Z|[+-]\d\d:\d\d)$/.test(body.start || '') || !(end > start)) return send(400, { error: 'koniec musi być po początku' });
        if (!String(body.title || '').trim()) return send(400, { error: 'tytuł: wpisz tytuł emisji' });
        if ((body.under === 'keep') !== !!body.keep) return send(400, { error: 'keep tylko z under: keep' });
        const w = { id: (Date.now().toString(16) + '0000').slice(-16).padStart(16, '0'), channel: '24', start, end, input: body.input || null, title: body.title.trim(), under: body.under || 'replace', created_by: 'Panel', keep: body.keep || null, over: false, active: start <= Date.now() && Date.now() < end, held: false };
        CG.windows.push(w);
        return send(201, { window: w });
      }
      if ((m = u.match(/^\/api\/live\/channels\/24\/windows\/([0-9a-f]{16})$/)) && q.method === 'DELETE') {
        const before = CG.windows.length;
        CG.windows = CG.windows.filter((w) => w.id !== m[1]);
        return CG.windows.length < before ? send(200, { ok: true }) : send(404, { error: 'nie ma takiego okna' });
      }
      if ((m = u.match(/^\/api\/live\/channels\/24\/(hold|release)$/))) { CG.hold = m[1] === 'hold'; return send(200, { ok: true }); }
      // K13: TAKE / CONTINUE / OUT; K14: dziennik emisji (kontrakt DOKUMENTACJA §11)
      if ((m = u.match(/^\/api\/live\/channels\/24\/(take|continue|out)$/)) && q.method === 'POST') {
        cgActions.push(`${m[1]} ${JSON.stringify(body)}`);
        if (m[1] === 'take') CG.layers.push({ layer: 30, page: String(body.page), name: 'ręcznie', manual: true, since: now });
        if (m[1] === 'out') CG.layers = CG.layers.filter((l) => l.layer !== body.layer);
        CG.asrun.push({ t: now, kind: m[1], page: body.page, layer: body.layer, operator: 'Panel' });
        return send(200, { ok: true });
      }
      if (/^\/api\/live\/asrun\?channel=24&day=\d{4}-\d{2}-\d{2}$/.test(u)) return send(200, { entries: CG.asrun });
      {
        const lg = /^\/api\/live\/logs\?source=(cg|ingest|takeover)&channel=24&day=\d{4}-\d{2}-\d{2}$/.exec(u);
        if (lg) return send(200, { tz: 'UTC', truncated: false, entries: {
          ingest: [{ t: T0 - 50000, level: 'info', text: 'channel 24: publisher on rtmp://0.0.0.0:1936/live/***' }, { t: T0 - 20000, level: 'warn', text: 'channel 24: publisher gone; listening on rtmp://0.0.0.0:1936/live/***' }],
          takeover: [{ t: T0 - 40000, level: 'warn', text: "channel 24: live leaves the channel's timeline 12.0 s behind the clock; the schedule makes it up" }],
          cg: [{ t: T0 - 45000, level: 'info', text: 'ingest: channel 24: live (h264, with audio)' }],
        }[lg[1]] });
      }
      if (u === '/api/live/channels/24' && q.method === 'PUT') { if ('input' in body) CG.input = body.input; else CG.anytime = body.anytime; return send(200, { ok: true }); }
      if (u === '/api/live/inputs' && q.method === 'GET') {
        return send(200, { listeners: CG.inputs || [{ channel: '24', url: 'rtmp://0.0.0.0:1936/live/studio-klucz' }], from: CG.inputs ? 'panel' : 'env', store: true, ingest: true, ports: { rtmp: [1936, 1943], srt: [9000, 9007] } });
      }
      if (u === '/api/live/inputs' && q.method === 'PUT') { CG.inputs = body.listeners; return send(200, { listeners: CG.inputs, from: 'panel' }); }
      // ciasteczka YouTube (CG Playout GET/PUT/DELETE /api/live/youtube-cookies): wartości nie wracają
      if (u === '/api/live/youtube-cookies') {
        if (q.method === 'PUT') {
          if (!/youtube\.com/.test(body.text || '')) return send(400, { error: 'ciasteczka YouTube: w pliku nie ma ciasteczek youtube.com' });
          CG.cookies = body.text;
        }
        if (q.method === 'DELETE') CG.cookies = null;
        return send(200, CG.cookies ? { store: true, present: true, saved_at: '2026-11-20T17:00:00.000Z', ended_at: CG.cookiesEnded || null, checked_at: CG.cookiesChecked || null, cookies: 3, youtube: 2, signed_in: true, expires: '2027-12-01T00:00:00.000Z' } : { store: true, present: false });
      }
      // koder nakładki (CG Playout GET/PUT /api/live/encoder): encoder.json wypełniony z .env = veryfast
      if (u === '/api/live/encoder') {
        const keys = ['preset', 'profile', 'x264_params', 'nvenc_preset', 'qsv_preset', 'bframes'];
        if (q.method === 'PUT') CG.encoder = Object.fromEntries(keys.map((k) => [k, String(body[k] ?? '')]));
        return send(200, { used: CG.encoder || { preset: 'veryfast', profile: '', x264_params: '', nvenc_preset: '', qsv_preset: '', bframes: '0' }, from: 'panel', store: true, nvenc_presets: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'], qsv_presets: ['veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'], max_bframes: 4,
          presets: ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow', 'placebo'], profiles: ['baseline', 'main', 'high'], x264_keys: ['bframes', 'subme'] });
      }
      if ((u === '/api/live/graphics/off' || u === '/api/live/graphics/on') && q.method === 'POST') {
        CG.graphicsOff = u.endsWith('/off');
        return send(200, { library: null, store: true, graphics_off: CG.graphicsOff });
      }
      if (u === '/api/live/graphics' && q.method === 'GET') return send(200, CG.graphics);
      if (u === '/api/live/graphics' && q.method === 'PUT') {
        // jak CG Playout: wyrażenie, które się nie kompiluje, = 400 i nic się nie zmienia
        for (const x of body.shows || []) { try { new RegExp(x.show_title); } catch { return send(400, { error: `reguły grafiki: shows show_title "${x.show_title}" is not a valid regular expression` }); } }
        CG.graphics = { rules: body, source: 'file', store: true };
        return send(200, CG.graphics);
      }
      send(404, { error: 'nie ma' });
    });
  });
  await new Promise((ok) => cgServer.listen(18700, '127.0.0.1', ok));

  const views = ['antena', 'epg', 'kanaly', 'profile', 'znaki', 'media', 'zrodla', 'przegladarka', 'kosz', 'kolekcje', 'playlisty', 'wypelniacze',
    'harmonogramy', 'bloki', 'deco', 'playouty', 'grafika', 'live', 'asrun', 'ustawienia', 'logi', 'diagnostyka'];
  for (const v of views) {
    await page.goto(`${BASE}/#${v}`);
    await page.waitForSelector(`main[data-view="${v}"]`);
    const title = await page.textContent('main .head h1');
    check(title && title !== 'Błąd', `widok #${v}: ${title}`);
  }


  // kanał: załóż, zmień, usuń – przez formularz
  const name = 'E2E ' + Date.now().toString(36);
  // czeka na kolejne przerysowanie widoku po akcji
  const rerender = async (action) => {
    const n = await page.getAttribute('main', 'data-render');
    await action();
    await page.waitForFunction((m) => document.querySelector('main').dataset.render !== m && document.querySelector('main').dataset.view, n);
  };
  // M1: liczniki w menu, wybór kanału w pasku górnym (filtr ekranów kanałowych)
  await page.waitForSelector('.side a[href="#kanaly"] .n');
  await page.waitForSelector('.side a[href="#playouty"] .n');
  const nCh = await page.textContent('.side a[href="#kanaly"] .n');
  const chOpts = await page.$$eval('#st-channel option', (os) => os.map((o) => o.value));
  check(+nCh === chOpts.length - 1 && chOpts[0] === '' && chOpts.includes('24'), `menu: licznik kanałów ${nCh} = lista wyboru kanału (${chOpts.join(',')})`);
  check(/^\d+$/.test(await page.textContent('.side a[href="#kolekcje"] .n') || ''), 'menu: licznik kolekcji');
  await page.goto(`${BASE}/#antena`);
  await page.waitForSelector('main[data-view="antena"]');
  const cardTitles = () => page.$$eval('main .panel header h2', (hs) => hs.map((x) => x.textContent).filter((t) => /^\d+ · /.test(t)));
  check((await cardTitles()).length >= 2, 'antena: wszystkie kanały bez wyboru');
  await rerender(() => page.selectOption('#st-channel', '24'));
  const only = await cardTitles();
  check(only.length === 1 && /^24 · /.test(only[0]) && await page.getAttribute('#st-channel', 'class') === 'on', `antena: tylko kanał 24 z paska (${only.join(' / ')})`);
  await page.goto(`${BASE}/#epg`);
  await page.waitForSelector('main[data-view="epg"]');
  await page.reload();
  await page.waitForSelector('main[data-view="epg"]');
  check(await page.inputValue('#st-channel') === '24', 'wybór kanału pamiętany w przeglądarce');
  await page.goto(`${BASE}/#antena`);
  await page.waitForSelector('main[data-view="antena"]');
  await rerender(() => page.selectOption('#st-channel', ''));
  check((await cardTitles()).length >= 2, 'antena: „Wszystkie kanały” przywraca listę');
  // M3: EPG – wszystkie kanały (też bez playoutu), okno po 4 h, krótkie pozycje w blokach
  await page.goto(`${BASE}/#epg`);
  await page.waitForSelector('main[data-view="epg"]');
  check(/brak playoutu/.test(await page.textContent('[data-epg-channel="1"]')) && await page.$('[data-epg-channel="24"] .p.grp') !== null,
    'epg: kanał bez playoutu w wierszu, krótkie pozycje sklejone w bloki');
  check(await page.isDisabled('main .head button:has-text("← 4 h")'), 'epg: wstecz od „teraz” niedostępne');
  const epgTitle = await page.textContent('main .panel header h2');
  await rerender(() => page.click('main .head button:has-text("4 h →")'));
  check(await page.textContent('main .panel header h2') !== epgTitle && await page.isEnabled('main .head button:has-text("← 4 h")'), 'epg: następne 4 h');
  await rerender(() => page.click('main .head button:has-text("teraz")'));

  await page.goto(`${BASE}/#kanaly`);
  await page.waitForSelector('main[data-view="kanaly"]');
  await rerender(() => page.click('text=+ Nowy kanał'));
  await page.fill('#f-Name', name);
  await page.fill('#f-Group', 'Test');
  await page.click('button:has-text("Załóż kanał")');
  await page.waitForSelector(`td:has-text("${name}")`);
  check(true, `kanał „${name}” założony`);

  await rerender(() => page.click(`td:has-text("${name}")`));
  await page.fill('#f-Name', name + ' zm');
  await page.selectOption('#f-IdleBehavior', 'KeepRunning');
  await page.click('button:has-text("Zapisz")');
  await page.waitForSelector(`td:has-text("${name} zm")`);
  const idle = await page.inputValue('#f-IdleBehavior');
  check(idle === 'KeepRunning', `zmiana zapisana w legacy (IdleBehavior=${idle})`);

  // K3: numeracja kanałów naraz – duplikat zatrzymany w przeglądarce, potem zapis jednym UpdateChannelNumbers
  await page.click('main .head button:has-text("Numeracja")');
  await page.waitForSelector('.renumber');
  const rnRows = await page.$$eval('.renumber tbody tr', (trs) => trs.map((tr) => tr.children[1].textContent));
  const rnIdx = rnRows.indexOf(name + ' zm');
  const rnOther = rnIdx === 0 ? 1 : 0;
  const otherNum = await page.inputValue(`#renumber-${rnOther}`);
  await page.fill(`#renumber-${rnIdx}`, otherNum);
  await page.click('#dlg-buttons button:has-text("Zapisz numerację")');
  await page.waitForSelector('#renumber-errors:not([hidden])');
  check(/numer .* mają/.test(await page.textContent('#renumber-errors')), 'K3: zdublowany numer zatrzymany przed wysłaniem');
  await page.fill(`#renumber-${rnIdx}`, '900');
  await page.click('#dlg-buttons button:has-text("Zapisz numerację")');
  await page.waitForSelector('td.num:has-text("900")');
  check(true, 'K3: numeracja zapisana w legacy (UpdateChannelNumbers)');

  await page.click('button:has-text("Usuń")');
  await page.click('#dlg-buttons button:has-text("Usuń")');
  await page.waitForSelector(`td:has-text("${name}")`, { state: 'detached' });
  check(true, 'kanał usunięty');

  // błąd legacy wraca do UI (zdublowany numer)
  await rerender(() => page.click('text=+ Nowy kanał'));
  const firstNumber = await page.evaluate(() => document.querySelector('tbody td.num')?.textContent);
  await page.fill('#f-Number', firstNumber || '1');
  await page.fill('#f-Name', 'Duplikat');
  await page.click('button:has-text("Załóż kanał")');
  await page.waitForSelector('#toast.bad');
  check(/odrzucił/.test(await page.textContent('#toast')), 'walidacja legacy pokazana operatorowi');

  // formularz z metadanych: pole warunkowe (kanał lustrzany tylko dla źródła „Mirror”)
  await page.goto(`${BASE}/#kanaly`);
  await page.waitForSelector('main[data-view="kanaly"]');
  await rerender(() => page.click('text=+ Nowy kanał'));
  const mirrorHidden = !(await page.isVisible('#f-MirrorSourceChannelId'));
  await page.selectOption('#f-PlayoutSource', 'Mirror');
  check(mirrorHidden && (await page.isVisible('#f-MirrorSourceChannelId')), 'formularz: pole „Kanał lustrzany” pokazuje się dla źródła Mirror');
  const opts = await page.$$eval('#f-StreamingMode option', (o) => o.map((x) => x.value));
  check(opts.includes('HttpLiveStreamingSegmenter'), `formularz: wartości wyliczenia z mostu (${opts.length})`);

  // wybór treści (Diagnostyka): wyszukiwanie w legacy i pola treści pozycji
  await page.goto(`${BASE}/#diagnostyka`);
  await page.waitForSelector('main[data-view="diagnostyka"]');
  await page.selectOption('#cp-kind', 'SmartCollection');
  await page.fill('#cp-q', 'INFO');
  await page.click('.picks button:has-text("Archiwum INFO24")');
  await page.waitForSelector('.picked b:has-text("Archiwum INFO24")');
  let out = JSON.parse(await page.textContent('#cp-out'));
  check(out.CollectionType === 'SmartCollection' && out.SmartCollectionId > 0, `wybór treści: kolekcja inteligentna → SmartCollectionId=${out.SmartCollectionId}`);
  await page.selectOption('#cp-kind', 'Collection');
  await page.fill('#cp-q', 'nie-ma-takiej-kolekcji');
  await page.waitForSelector('.picks:has-text("Nic nie znaleziono")');
  check(true, 'wybór treści: brak wyników opisany');
  await page.selectOption('#cp-kind', 'RerunFirstRun');
  await page.waitForSelector('#cp .picks:not(:has-text("Szukam"))');
  check(!(await page.$('.picker .missing')), 'wybór treści: powtórki wyszukiwane w legacy (SearchRerunCollections na białej liście od R4)');
  await page.selectOption('#cp-kind', 'SearchQuery');
  await page.fill('#cp-query', 'type:other_video');
  out = JSON.parse(await page.textContent('#cp-out'));
  check(out.CollectionType === 'SearchQuery' && out.SearchQuery === 'type:other_video', 'wybór treści: zapytanie wyszukiwania');

  // edytor listy pozycji (parts.js; pierwszy ekran z nim to R1) – zamontowany wprost w stronie
  await page.evaluate(async () => {
    const { itemsEditor } = await import('/parts.js');
    const { form } = await import('/form.js');
    const ed = itemsEditor({
      items: [{ Name: 'A', Minutes: 10 }, { Name: 'B', Minutes: 20 }, { Name: 'C', Minutes: 30 }],
      cols: [[(it) => it.Name, 'Nazwa'], [(it) => it.Minutes, 'Min']],
      newItem: () => ({ Name: 'Nowa', Minutes: 5 }),
      edit: (it) => form('', [{ key: 'Name', label: 'Nazwa', required: true }, { key: 'Minutes', label: 'Minuty', kind: 'number', optional: false }], it, { idPrefix: 'it-' }),
    });
    window.__items = ed;
    document.getElementById('main').replaceChildren(ed.el);
  });
  const names = () => page.evaluate(() => window.__items.value().map((x) => x.Name + x.Minutes).join(','));
  await page.click('button[aria-label="Pozycja 1 w dół"]');
  check((await names()) === 'B20,A10,C30', 'edytor pozycji: w dół');
  await page.click('button[aria-label="Pozycja 3 w górę"]');
  check((await names()) === 'B20,C30,A10', 'edytor pozycji: w górę');
  await page.click('.items tbody tr:nth-child(2) td:nth-child(2)');
  await page.fill('#it-Name', 'C2');
  await page.fill('#it-Minutes', '');
  await page.click('.items-side button:has-text("Zastosuj")');
  await page.waitForSelector('#toast.bad');
  check(/Minuty/.test(await page.textContent('#toast')), 'edytor pozycji: walidacja pola w panelu bocznym');
  await page.fill('#it-Minutes', '45');
  await page.click('.items-side button:has-text("Zastosuj")');
  check((await names()) === 'B20,C245,A10' && !(await page.$('.items-side')), 'edytor pozycji: edycja wiersza w panelu bocznym');
  await page.click('button[aria-label="Usuń pozycję 1"]');
  await page.click('.items button:has-text("+ Dodaj pozycję")');
  check((await names()) === 'C245,A10,Nowa5' && (await page.inputValue('#it-Name')) === 'Nowa', 'edytor pozycji: usuń i dodaj (nowa otwarta do edycji)');

  // harmonogram (R1): dwie pozycje, zmiana kolejności, zapis, ponowne otwarcie, walidacja legacy, usunięcie
  const sched = 'E2E harm ' + Date.now().toString(36);
  const itemRows = () => page.$$eval('.items tbody tr', (trs) => trs.map((tr) => [...tr.querySelectorAll('td')].slice(1, 4).map((td) => td.textContent).join(' | ')));
  await page.goto(`${BASE}/#harmonogramy`);
  await page.waitForSelector('main[data-view="harmonogramy"]');
  await rerender(() => page.click('text=+ Nowy harmonogram'));
  await page.fill('#f-Name', sched);
  await page.click('.items button:has-text("+ Dodaj pozycję")');
  await page.selectOption('#si-StartType', 'Fixed');
  await page.fill('#si-StartTime', '6:00');
  await page.selectOption('#si-cp-kind', 'SmartCollection');
  await page.fill('#si-cp-q', 'INFO');
  await page.click('.items-side .picks button:has-text("Archiwum INFO24")');
  await page.selectOption('#si-PlayoutMode', 'Flood');
  check(!(await page.isVisible('#si-MultipleCount')) && (await page.isVisible('#si-FixedStartTimeBehavior')), 'harmonogram: pola warunkowe pozycji (stała godzina, tryb)');
  await page.click('.items-side button:has-text("Zastosuj")');
  await page.click('.items button:has-text("+ Dodaj pozycję")');
  await page.selectOption('#si-cp-kind', 'SearchQuery');
  await page.fill('#si-cp-title', 'Wszystko');
  await page.fill('#si-cp-query', 'type:other_video');
  await page.selectOption('#si-PlayoutMode', 'Multiple');
  await page.fill('#si-MultipleCount', '2');
  await page.click('.items-side button:has-text("Zastosuj")');
  await page.click('button[aria-label="Pozycja 2 w górę"]');
  await rerender(() => page.click('button:has-text("Załóż harmonogram")'));
  await page.waitForSelector(`td:has-text("${sched}")`);
  let rows = await itemRows();
  check(rows.length === 2 && /po poprzedniej \| wyszukiwanie: Wszystko \| kilka \(2\)/.test(rows[0]) && /06:00 stała \| kolekcja inteligentna: Archiwum INFO24 \| wypełnij/.test(rows[1]),
    `harmonogram: założony z pozycjami w nowej kolejności (${rows.join(' / ')})`);
  const daySegs = await page.$$eval('.day-preview .daybar .seg', (xs) => xs.map((x) => x.textContent));
  check(daySegs.length >= 1 && daySegs.every((t) => t === 'Archiwum INFO24 +1'), `harmonogram: podgląd 24 h – stała 06:00 z pozycją „po poprzedniej” (${daySegs.join(' / ')})`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/r1-harmonogram.png`, fullPage: true });
  await page.click('.items tbody tr:nth-child(2) td:nth-child(3)');
  check((await page.inputValue('#si-StartTime')) === '06:00:00' && (await page.inputValue('#si-PlayoutMode')) === 'Flood'
    && /Archiwum INFO24/.test(await page.textContent('.items-side .picked')), 'harmonogram: ponowne otwarcie – te same wartości pozycji');
  await page.click('.items-side button:has-text("Anuluj")');
  await page.click('.items tbody tr:nth-child(1) td:nth-child(3)');
  check((await page.inputValue('#si-MultipleCount')) === '2', 'harmonogram: liczba trybu „kilka” wraca z legacy (podtyp pozycji)');

  // walidacja legacy: reszta czasu = wypełniacz bez wypełniacza ogona
  await page.selectOption('#si-PlayoutMode', 'Duration');
  await page.fill('#si-PlayoutDuration', '0:30');
  await page.selectOption('#si-TailMode', 'Filler');
  await page.click('main .panel header button:has-text("Zapisz")');
  await page.waitForSelector('#toast.bad');
  const terr = await page.textContent('#toast');
  check(/odrzucił pozycje/.test(terr) && /Tail Filler/.test(terr), `harmonogram: błąd legacy z polskim wstępem (${terr})`);
  await page.goto(`${BASE}/#antena`);
  await page.waitForSelector('main[data-view="antena"]');
  await page.goto(`${BASE}/#harmonogramy`);
  await page.waitForSelector('main[data-view="harmonogramy"]');
  await rerender(() => page.click(`td:has-text("${sched}")`));
  rows = await itemRows();
  check(/kilka \(2\)/.test(rows[0] || ''), 'harmonogram: odrzucone pozycje nie zmieniły harmonogramu');
  // wąski ekran (telefon): pozycje jako karty „etykieta: wartość”, nic nie wystaje poza szerokość listy
  const vp = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  const narrow = await page.evaluate(() => {
    const tw = document.querySelector('main .tw.stack');
    const box = tw.getBoundingClientRect();
    const tds = [...tw.querySelectorAll('tbody tr:first-child td')];
    return { fits: tw.scrollWidth <= tw.clientWidth + 1 && tds.every((td) => td.getBoundingClientRect().right <= box.right + 1),
      head: getComputedStyle(tw.querySelector('thead')).display, labels: tds.map((td) => td.dataset.label).filter(Boolean) };
  });
  await page.setViewportSize(vp);
  check(narrow.fits && narrow.head === 'none' && narrow.labels.includes('Kolejność') && narrow.labels.includes('Wypełniacze'),
    `harmonogram: na wąskim ekranie pozycje jako karty bez ucinania (${JSON.stringify(narrow)})`);

  // wybór wielokrotny z długiej listy (form.js): wyszukiwarka bez polskich znaków, Enter, etykieta z „×”, miniatury;
  // kontrolka budowana wprost w panelu – nie zależy od liczby znaków wodnych i elementów w stosie testowym
  const msel = await page.evaluate(async () => {
    const { form } = await import('/form.js');
    const opts = Array.from({ length: 12 }, (_, i) => [i + 1, (i === 4 ? 'Znak Łódź ' : 'Pasek ') + (i + 1), i % 2 ? { badge: 'VizRS ' + (100 + i) } : null]);
    const f = form('X', [{ key: 'G', label: 'Elementy', kind: 'multi', options: opts }, { key: 'S', label: 'Krótka', kind: 'multi', options: opts.slice(0, 3) }], { G: [2, 99] });
    f.el.id = 'msel-test';
    document.body.append(f.el);
    let changes = 0;
    f.el.addEventListener('change', () => changes++);
    const q = f.el.querySelector('.msel-q');
    q.focus();
    q.value = 'lodz';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    const shown = [...f.el.querySelectorAll('.msel-opt')].map((o) => o.textContent);
    q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const chips = [...f.el.querySelectorAll('.msel-chip')].map((c) => c.textContent);
    f.el.querySelector('.msel-chip .msel-x').click();  // usuwa pierwszą: Pasek 2
    const out = { shown, chips, read: f.read(), changes, plain: f.el.querySelectorAll('.multi input[type=checkbox]').length, badges: f.el.querySelectorAll('.multi .mini.badge').length };
    f.el.remove();
    return out;
  });
  // miniatury stron VizRS przez pośrednika panelu (obraz wprost, nie koperta JSON) i w opcjach wyboru elementów graficznych
  const thumbs = await page.evaluate(async () => {
    const get = async (n) => { const r = await fetch(`/api/cg/live/thumbs/${n}`); return [r.status, r.headers.get('content-type')]; };
    const { graphicsChoices } = await import('/views/grafika.js');
    return { ok: await get('1001.png'), none: await get('9.png'), bad: await get('x.png'),
      choices: graphicsChoices([{ Id: 1, Name: 'Belka (1001)', FileName: '/config/graphics-elements/script/page-1001.yml' }, { Id: 2, Name: 'Logo', FileName: '/config/graphics-elements/image/logo.yml' }]) };
  });
  check(thumbs.ok[0] === 200 && /^image\/png/.test(thumbs.ok[1]) && thumbs.none[0] === 404 && thumbs.bad[0] === 404
    && thumbs.choices[0][2].src === '/api/cg/live/thumbs/1001.png' && thumbs.choices[0][2].badge === 'VizRS 1001' && thumbs.choices[1][2].badge === 'obraz',
    `miniatury stron VizRS: pośrednik CG i opcje wyboru grafiki (${JSON.stringify(thumbs)})`);
  // powiększenie miniatury po najechaniu (form.js): okienko z tym samym obrazem, znika po zjechaniu
  await page.evaluate(() => new Promise((res) => {
    const img = Object.assign(document.createElement('img'), { className: 'mini', id: 'e2e-mini', src: '/api/cg/live/thumbs/1001.png' });
    img.onload = res; document.querySelector('main').prepend(img);
  }));
  // zdarzenia wprost na miniaturze: fizyczny kursor trafiałby w to, co akurat ją zasłania (okno, toast) – test bywał chwiejny
  const mini = (type) => page.evaluate((t) => document.getElementById('e2e-mini').dispatchEvent(new MouseEvent(t, { bubbles: true })), type);
  await mini('mouseover');
  const popOn = await page.evaluate(() => { const p = document.querySelector('.mini-pop'); const r = p?.getBoundingClientRect();
    return !!p && !p.hidden && r.width > 100 && r.left >= 0 && r.right <= innerWidth && p.querySelector('img').src.endsWith('/api/cg/live/thumbs/1001.png'); });
  await mini('mouseout');
  const popOff = await page.evaluate(() => document.querySelector('.mini-pop')?.hidden === true);
  await page.evaluate(() => document.getElementById('e2e-mini').remove());
  check(popOn && popOff, `miniatura: powiększenie po najechaniu i ukrycie po zjechaniu (${popOn}/${popOff})`);
  check(msel.shown.length === 1 && /Znak Łódź 5/.test(msel.shown[0]) && msel.chips.length === 3 && msel.chips.some((c) => /99 \(spoza listy\)/.test(c))
    && JSON.stringify(msel.read) === JSON.stringify({ G: [5, 99], S: [] }) && msel.changes === 2 && msel.plain === 3 && msel.badges === 1,
    `wybór wielokrotny: szukanie „lodz”, Enter, „×”, wartość spoza listy zostaje, krótka lista jako pola z miniaturą (${JSON.stringify(msel)})`);

  await rerender(() => page.click('main .panel header button:has-text("Kopiuj")').then(() => page.click('#dlg-buttons button:has-text("Kopiuj")')));
  await page.waitForSelector(`main .panel header h2:has-text("${sched} (kopia)")`);
  check((await itemRows()).length === 2, 'harmonogram: kopia z pozycjami');
  await page.click('main .panel header button:has-text("Usuń")');
  await page.click('#dlg-buttons button:has-text("Usuń")');
  await page.waitForSelector(`td:has-text("${sched} (kopia)")`, { state: 'detached' });
  await rerender(() => page.click(`td:has-text("${sched}")`));
  await page.click('main .panel header button:has-text("Usuń")');
  await page.click('#dlg-buttons button:has-text("Usuń")');
  await page.waitForSelector(`td:has-text("${sched}")`, { state: 'detached' });
  check(true, 'harmonogram usunięty');

  // playouty (R2): kanał i harmonogram przez API, playout przez panel
  const api = (name, args = {}) => page.evaluate(async ([n, a]) => {
    const r = await fetch('/api/cmd/' + n, { method: 'POST', headers: { 'X-VizRS-Live': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(a) });
    return r.json();
  }, [name, args]);
  const tag = Date.now().toString(36);
  const chans = (await api('GetAllChannels', { ShowDisabled: true })).result;
  const chNum = String(Math.max(...chans.map((c) => parseFloat(c.Number) || 0)) + 1);
  const chName = 'E2E playout ' + tag;
  const chId = (await api('CreateChannel', { Name: chName, Number: chNum, Group: 'Test', Categories: '', FFmpegProfileId: 1, Logo: { Path: '', ContentType: '' },
    StreamingEngine: 'Next', StreamingMode: 'HttpLiveStreamingSegmenter', PlayoutSource: 'Generated', PlayoutMode: 'Continuous', StreamSelectorMode: 'Default',
    IdleBehavior: 'StopOnDisconnect', SubtitleMode: 'None', IsEnabled: true, ShowInEpg: true })).result.ChannelId;
  const psName = 'E2E playout ' + tag;
  const psId = (await api('CreateProgramSchedule', { Name: psName, FixedStartTimeBehavior: 'Strict' })).result.ProgramScheduleId;
  const sc = (await api('SearchSmartCollections', { Query: 'INFO' })).result[0].Id;
  await api('ReplaceProgramScheduleItems', { ProgramScheduleId: psId, Items: [{ Index: 1, StartType: 'Dynamic', PlayoutMode: 'Flood', CollectionType: 'SmartCollection',
    SmartCollectionId: sc, PlaybackOrder: 'Chronological', MultipleCount: '1', SearchTitle: '', SearchQuery: '', CustomTitle: '', WatermarkIds: [], GraphicsElementIds: [] }] });
  check(chId > 0 && psId > 0, `playout: kanał ${chNum} i harmonogram przygotowane przez API`);

  // K25: kreator szablonu dnia – kontrola bloków (czysta funkcja), potem kreator → nowy harmonogram → zastąpienie pozycji w legacy
  const kw = await page.evaluate(async () => {
    const { blocksToItems, toReplace } = await import('/views/harmonogramy.js');
    const { checkBlocks } = await import('/views/kreator.js');
    const src = (id) => ({ CollectionType: 'SmartCollection', SmartCollectionId: id });
    const b = (start, dur, id = 1, order = 'Shuffle') => ({ start, dur, content: src(id), order, label: 'K' + id, tail: 7 });
    const H = 60;
    return {
      full: checkBlocks([b(6 * H, 12 * H), b(18 * H, 12 * H, 2)]),
      midnight: checkBlocks([b(18 * H, 8 * H), b(2 * H, 16 * H, 2)]),
      overlap: checkBlocks([b(6 * H, 12 * H), b(17 * H, 6 * H, 2)]),
      order: checkBlocks([b(10 * H, H), b(9 * H, H, 2), b(8 * H, H, 3)]),
      gaps: checkBlocks([b(6 * H, 6 * H), b(13 * H, 5 * H, 2)]),
      orders: checkBlocks([b(0, 12 * H, 1, 'Shuffle'), b(12 * H, 12 * H, 1, 'Chronological')]),
      missing: checkBlocks([{ start: null, dur: null, content: { CollectionType: 'SearchQuery', SearchQuery: '' }, order: 'Shuffle', label: '—' }]),
      day: toReplace(blocksToItems([b(0, 24 * H)])[0], 1),
      noTail: toReplace(blocksToItems([{ ...b(6 * H, 90), tail: null }])[0], 1),
    };
  });
  check(!kw.full.errors.length && !kw.full.warnings.length && kw.full.total === 1440 && !kw.midnight.errors.length && !kw.midnight.warnings.length,
    `K25: kontrola – pełna doba bez uwag, także z przejściem przez północ (${JSON.stringify([kw.full, kw.midnight])})`);
  check(kw.overlap.errors.some((e) => /Blok 2.*nakłada się na Blok 1/.test(e)) && kw.order.errors.some((e) => /nie jest po kolei/.test(e))
    && kw.orders.errors.some((e) => /jednej kolejności/.test(e)) && kw.missing.errors.length === 3,
    `K25: kontrola – nakładanie, kolejność godzin, dwie kolejności jednej treści i brak pól blokują (${JSON.stringify([kw.overlap.errors, kw.order.errors, kw.orders.errors])})`);
  check(!kw.gaps.errors.length && kw.gaps.warnings.some((w) => /Luka 12:00–13:00/.test(w)) && kw.gaps.warnings.some((w) => /Luka 18:00–06:00/.test(w))
    && kw.gaps.warnings.some((w) => /razem 11:00 z 24:00 – niepełna doba/.test(w)),
    `K25: kontrola – luki i niepełna doba tylko ostrzegają (${JSON.stringify(kw.gaps.warnings)})`);
  check(kw.day.StartType === 'Fixed' && kw.day.StartTime === '00:00:00' && kw.day.PlayoutMode === 'Duration' && kw.day.PlayoutDuration === '1.00:00:00'
    && kw.day.TailMode === 'Filler' && kw.day.TailFillerId === 7 && kw.day.FixedStartTimeBehavior === null && kw.day.SmartCollectionId === 1 && kw.day.Index === 1
    && kw.noTail.TailMode === 'Offline' && kw.noTail.TailFillerId === null && kw.noTail.PlayoutDuration === '01:30:00',
    `K25: bloki → pozycje (stała godzina, czas bloku, ogon z wypełniacza; doba jako 1.00:00:00) (${JSON.stringify([kw.day, kw.noTail])})`);
  // K26: kontrola bloków playoutu blokowego (siatka 5 min, blok przez północ, bez wymogu jednej kolejności) i bloki → szablon dnia
  const k26 = await page.evaluate(async () => {
    const { checkBlocks, blocksToTemplate } = await import('/views/kreator.js');
    const b = (start, dur, id = 1, order = 'Shuffle') => ({ start, dur, content: { CollectionType: 'SmartCollection', SmartCollectionId: id }, order, label: 'Inteligentna kolekcja: K' + id });
    const H = 60, opt = { mode: 'blocks' };
    return {
      full: checkBlocks([b(6 * H, 18 * H), b(0, 6 * H, 1, 'Chronological')], opt),
      midnight: checkBlocks([b(18 * H, 12 * H)], opt),
      grid: checkBlocks([b(6 * H + 3, 30), b(7 * H, 32)], opt),
      overlap: checkBlocks([b(6 * H, 2 * H), b(7 * H, H)], opt),
      gaps: checkBlocks([b(6 * H, 6 * H)], opt),
      tpl: blocksToTemplate([b(18 * H, 6 * H, 2), b(6 * H, 12 * H, 1, 'Chronological')], { stop: 'AfterDurationEnd', taken: ['18:00 K2'] }),
    };
  });
  check(!k26.full.errors.length && !k26.full.warnings.length && k26.midnight.errors.some((e) => /przechodzi przez północ/.test(e))
    && k26.grid.errors.some((e) => /co 5 minut/.test(e)) && k26.grid.errors.some((e) => /wielokrotność 5 minut/.test(e)) && k26.overlap.errors.some((e) => /nakłada się/.test(e))
    && !k26.gaps.errors.length && k26.gaps.warnings.some((w) => /martwe powietrze wg deco/.test(w)),
    `K26: kontrola bloków playoutu blokowego – siatka 5 min, północ i nakładanie blokują, luki ostrzegają, dwie kolejności jednej treści dozwolone (${JSON.stringify([k26.midnight.errors, k26.grid.errors])})`);
  check(k26.tpl.length === 2 && k26.tpl[0].StartTime === '06:00:00' && k26.tpl[0].Minutes === 720 && k26.tpl[0].Name === '06:00 K1' && k26.tpl[0].Items[0].PlaybackOrder === 'Chronological'
    && k26.tpl[1].Name === '18:00 K2 (2)' && k26.tpl[1].StopScheduling === 'AfterDurationEnd' && k26.tpl[1].Items.length === 1 && k26.tpl[1].Items[0].SmartCollectionId === 2,
    `K26: bloki → bloki legacy i pozycje szablonu (godziny w dobie, unikalne nazwy) (${JSON.stringify(k26.tpl.map((x) => [x.Name, x.StartTime, x.Minutes]))})`);

  const kwTail = 'E2E ogon ' + tag, kwName = 'E2E kreator ' + tag;
  await api('CreateFillerPreset', { Name: kwTail, FillerKind: 'Tail', FillerMode: 'None', Duration: null, Count: null, PadToNearestMinute: null, AllowWatermarks: false,
    CollectionType: 'SmartCollection', CollectionId: null, MediaItemId: null, MultiCollectionId: null, SmartCollectionId: sc, PlaylistId: null, Expression: '', UseChaptersAsMediaItems: false });
  const kwTailId = (await api('GetAllFillerPresets')).result.find((x) => x.Name === kwTail)?.Id;
  await page.goto(`${BASE}/#harmonogramy`);
  await page.waitForSelector('main[data-view="harmonogramy"]');
  await rerender(() => page.click('text=+ Nowy harmonogram'));
  await page.click('main .head button:has-text("Kreator dnia…")');
  await page.waitForSelector('.kw');
  check((await page.$$eval('#kw-target option', (o) => o.map((x) => x.value))).join() === 'new,blocks', 'K25: kreator przy „+ Nowy” – zapis do nowego harmonogramu albo (K26) do bloków i szablonu');
  await page.fill('#kw-name', kwName);
  const kwRow = (n) => `.kw-row:nth-child(${n})`;
  await page.fill(`${kwRow(1)} input[aria-label="Start bloku"]`, '6:00');
  await page.fill(`${kwRow(1)} input[aria-label="Czas bloku"]`, '12:00');
  await page.fill(`${kwRow(1)} input[aria-label="Szukaj treści"]`, 'INFO');
  await page.click(`${kwRow(1)} .picks button:has-text("Archiwum INFO24")`);
  await page.selectOption(`${kwRow(1)} select[aria-label="Kolejność"]`, 'Chronological');
  await page.selectOption(`${kwRow(1)} select[aria-label="Wypełniacz ogona"]`, String(kwTailId));
  await page.click('.kw button:has-text("+ Dodaj blok")');
  check((await page.inputValue(`${kwRow(2)} input[aria-label="Start bloku"]`)) === '18:00' && (await page.inputValue(`${kwRow(2)} select[aria-label="Wypełniacz ogona"]`)) === String(kwTailId),
    'K25: nowy blok zaczyna się po poprzednim, z tym samym wypełniaczem ogona');
  await page.fill(`${kwRow(2)} input[aria-label="Start bloku"]`, '17:00');
  await page.fill(`${kwRow(2)} input[aria-label="Czas bloku"]`, '6:00');
  await page.selectOption(`${kwRow(2)} select[aria-label="Rodzaj treści"]`, 'SearchQuery');
  await page.fill(`${kwRow(2)} input[aria-label="Tytuł wyszukiwania"]`, 'Wieczór');
  await page.fill(`${kwRow(2)} input[aria-label="Zapytanie wyszukiwania"]`, 'type:other_video');
  await page.click('#dlg-buttons button:has-text("Dalej")');
  await page.waitForFunction(() => /nakłada się/.test(document.querySelector('.kw-check')?.textContent || ''));
  check(await page.isVisible('.kw') && /Blok 2 \(start 17:00\) nakłada się na Blok 1 \(06:00–18:00\)/.test(await page.textContent('.kw-check .note.err')),
    'K25: nakładanie bloków blokuje zapis – okno zostaje z błędem');
  await page.fill(`${kwRow(2)} input[aria-label="Start bloku"]`, '19:00');
  await page.waitForFunction(() => !document.querySelector('.kw-check .note.err') && /niepełna doba/.test(document.querySelector('.kw-check').textContent));
  const kwWarn = await page.textContent('.kw-check .note');
  check(/Luka 18:00–19:00/.test(kwWarn) && /Luka 01:00–06:00/.test(kwWarn) && /razem 18:00 z 24:00 – niepełna doba/.test(kwWarn), `K25: luki i niepełna doba jako ostrzeżenie (${kwWarn})`);
  await page.click('#dlg-buttons button:has-text("Dalej")');
  await page.waitForSelector('.kw-prev');
  check(/niepełna doba/.test(await page.textContent('.kw-prev')) && (await page.$$('.kw-prev tbody tr')).length === 2, 'K25: podgląd z ostrzeżeniem i pozycjami przed zapisem');
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/k25-kreator.png`, fullPage: true });
  await rerender(() => page.click('#dlg-buttons button:has-text("Załóż harmonogram")'));
  await page.waitForSelector(`main .panel header h2:has-text("${kwName}")`);
  const kwId = (await api('GetAllProgramSchedules')).result.find((x) => x.Name === kwName)?.Id;
  const kwItems = async () => (await api('GetProgramScheduleItems', { Id: kwId })).result.sort((a, b) => a.Index - b.Index);
  let kwi = await kwItems();
  check(kwi.length === 2 && kwi.every((it) => it.StartType === 'Fixed' && it.PlayoutMode === 'Duration' && it.TailMode === 'Filler' && it.TailFiller?.Id === kwTailId && it.FixedStartTimeBehavior == null)
    && kwi[0].StartTime === '06:00:00' && kwi[0].PlayoutDuration === '12:00:00' && kwi[0].CollectionType === 'SmartCollection' && kwi[0].PlaybackOrder === 'Chronological'
    && kwi[1].StartTime === '19:00:00' && kwi[1].PlayoutDuration === '06:00:00' && kwi[1].CollectionType === 'SearchQuery' && kwi[1].SearchQuery === 'type:other_video' && kwi[1].PlaybackOrder === 'Shuffle',
    `K25: kreator → nowy harmonogram z pozycjami w legacy (${JSON.stringify(kwi.map((it) => [it.StartTime, it.PlayoutDuration, it.CollectionType, it.PlaybackOrder, it.TailMode, it.TailFiller?.Id]))})`);
  // zastąpienie pozycji wybranego harmonogramu: bloki wracają z pozycji, potwierdzenie z podglądem obecnych pozycji
  await page.click('main .head button:has-text("Kreator dnia…")');
  await page.waitForSelector('.kw');
  check((await page.$$('.kw-row')).length === 2 && (await page.inputValue(`${kwRow(2)} input[aria-label="Start bloku"]`)) === '19:00' && (await page.inputValue('#kw-target')) === 'cur',
    'K25: kreator przy wybranym harmonogramie – bloki z jego pozycji, zapis do niego');
  await page.fill(`${kwRow(2)} input[aria-label="Start bloku"]`, '18:00');
  await page.fill(`${kwRow(2)} input[aria-label="Czas bloku"]`, '12:00');
  await page.waitForFunction(() => /bez nakładania, pełna doba/.test(document.querySelector(".kw-check").textContent));
  await page.click('#dlg-buttons button:has-text("Dalej")');
  await page.waitForSelector('.kw-prev');
  check(/zostaną zastąpione/.test(await page.textContent('.kw-prev .note.err')), 'K25: zastąpienie pozycji dopiero po potwierdzeniu z listą obecnych pozycji');
  await rerender(() => page.click('#dlg-buttons button:has-text("Zastąp pozycje")'));
  kwi = await kwItems();
  check(kwi.length === 2 && kwi[1].StartTime === '18:00:00' && kwi[1].PlayoutDuration === '12:00:00', 'K25: pozycje wybranego harmonogramu zastąpione w legacy');
  await api('DeleteProgramSchedule', { ProgramScheduleId: kwId });
  await api('DeleteFillerPreset', { FillerPresetId: kwTailId });

  // K27: ramówka dnia – czyste funkcje (godziny, zapełnienie, zapętlenie, kontrola, nazwy, sprzątanie, wspólny zastępczy z K24)
  const k27 = await page.evaluate(async () => {
    const m = await import('/views/dzien.js');
    const o = await import('/oneday.js');
    const it = (ms) => ({ id: 1, type: 'OtherVideo', title: 'x', ms });
    const H = 3600e3;
    return {
      ts: [m.tsMs('01:02:03'), m.tsMs('1.00:00:00'), m.tsMs('00:25:00.5000000'), m.tsMs('zły')],
      times: m.dayTimes([it(23 * H), it(2 * H), it(1000)]).map((t) => [t.start, t.end, t.late, t.cross]),
      fill: m.dayFill([it(23 * H), it(2 * H)]),
      loop: m.loopToDay([it(5 * H), it(3 * H)]).map((x) => x.ms / H),
      short: m.dayCheck([it(H)], '2099-01-01', '2026-11-28'), past: m.dayCheck([it(13 * H)], '2026-11-01', '2026-11-28'),
      sched: m.scheduleArgs(42, 3, { tail: 5, fallback: 6 })[0],
      name: o.dayName('2026-11-29', '24'), parsed: o.parseDayName('VizRS dzień 2026-11-29 · k.24'), other: o.parseDayName('INFO24 dzień'),
      first: o.withDayFirst([{ Id: 7, ProgramScheduleId: 3, Index: 1, DaysOfWeek: ['Monday'], DaysOfMonth: [1], MonthsOfYear: [1] }, { Id: 8, ProgramScheduleId: 9, Index: 2, DaysOfWeek: [], DaysOfMonth: [], MonthsOfYear: [] }],
        { Id: 1, ProgramScheduleId: 1, Index: 3 }, 9, '2026-11-29').map((x) => [x.Id, x.ProgramScheduleId, x.Index, x.StartYear, x.StartMonth, x.StartDay, x.EndYear]),
      without: o.withoutSchedule([{ Id: 7, ProgramScheduleId: 3, Index: 1 }], { Id: 1, ProgramScheduleId: 1, Index: 2 }, 3).map((x) => [x.Id, x.Index]),
      day: [o.dayOf({ LimitToDateRange: true, StartYear: 2026, StartMonth: 11, StartDay: 29, EndYear: 2026, EndMonth: 11, EndDay: 29 }), o.dayOf({ LimitToDateRange: true, StartYear: null, StartMonth: 11, StartDay: 29, EndYear: null, EndMonth: 11, EndDay: 29 })],
      stale: m.staleDays([{ Id: 1, Name: 'VizRS dzień 2026-11-01 · k.24' }, { Id: 2, Name: 'VizRS dzień 2026-11-27 · k.24' }, { Id: 3, Name: 'VizRS dzień 2026-11-01 · k.25' }, { Id: 4, Name: 'INFO24 dzień' }], '24', '2026-11-28', 7).map((x) => x.Id),
    };
  });
  check(k27.ts.join() === '3723000,86400000,1500500,0' && JSON.stringify(k27.times) === JSON.stringify([[0, 82800000, false, false], [82800000, 90000000, false, true], [90000000, 90001000, true, false]])
    && k27.fill.over === 3600000 && k27.fill.free === 0 && k27.loop.join() === '5,3,5,3,5,3',
    `K27: godziny od północy, przejście przez północ i pozycje po końcu doby, zapętlenie do pełnej doby (${JSON.stringify([k27.times, k27.loop])})`);
  check(!k27.short.errors.length && k27.short.warnings.some((w) => /krócej niż 12 godzin/.test(w)) && k27.past.errors.some((e) => /minął/.test(e))
    && k27.sched.CollectionType === 'Playlist' && k27.sched.PlaylistId === 42 && k27.sched.StartType === 'Fixed' && k27.sched.StartTime === '00:00:00'
    && k27.sched.FixedStartTimeBehavior === 'Flexible' && k27.sched.PlayoutMode === 'Multiple' && k27.sched.MultipleMode === 'Count' && k27.sched.MultipleCount === '3'
    && k27.sched.TailFillerId === 5 && k27.sched.FallbackFillerId === 6,
    `K27: kontrola listy (krótka lista ostrzega, przeszłość blokuje) i pozycja harmonogramu dnia – playlista od 00:00 elastycznie, „kilka” = liczba plików (${JSON.stringify(k27.sched)})`);
  check(k27.name === 'VizRS dzień 2026-11-29 · k.24' && k27.parsed?.date === '2026-11-29' && k27.parsed?.channel === '24' && k27.other === null
    && JSON.stringify(k27.first) === JSON.stringify([[8, 9, 1, 2026, 11, 29, 2026], [7, 3, 2, null, 1, 1, null], [1, 1, 3, null, 1, 1, null]])
    && JSON.stringify(k27.without) === JSON.stringify([[1, 1]]) && k27.day.join() === '2026-11-29,' && k27.stale.join() === '1',
    `K27: nazwy dni, zastępczy na jedną datę na pierwszym miejscu (wspólny z K24), dni do sprzątania (${JSON.stringify([k27.first, k27.stale])})`);

  // K27: ramówka dnia w prawdziwym legacy – zapis (playlista + harmonogram + zastępczy z rokiem), ponowna edycja, sprzątanie, usunięcie
  {
    const pid = (await api('GetPlayoutIdByChannelNumber', { ChannelNumber: '24' })).result;
    const day3 = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 3); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    const dzName = `VizRS dzień ${day3} · k.24`;
    const altsBefore = (await api('GetPlayoutAlternateSchedules', { PlayoutId: pid })).result;
    await page.goto(`${BASE}/#dzien`);
    await page.waitForSelector('main[data-view="dzien"] #dz-channel');
    if (await page.inputValue('#dz-channel') !== String(pid)) await rerender(() => page.selectOption('#dz-channel', String(pid)));
    await rerender(() => page.fill('#dz-date', day3));
    check(await page.inputValue('#dz-date') === day3 && /niezapisany/.test(await page.textContent('main')), `K27: kanał 24, data ${day3} – dzień niezapisany`);
    await page.fill('#dz-q', 'Pogoda');
    await page.waitForSelector('#dz-results button:has-text("Pogoda")');
    await page.click('#dz-results button:has-text("Pogoda")');
    await page.waitForSelector('#dz-list tr[data-dz-row="0"]');
    await page.click('#dz-results button:has-text("Pogoda")');
    await page.waitForSelector('#dz-list tr[data-dz-row="1"]');
    const t2 = await page.$$eval('#dz-list tr[data-dz-row] td:nth-child(2)', (tds) => tds.map((x) => x.textContent));
    check(t2[0] === '00:00:00' && /^\d\d:\d\d:\d\d$/.test(t2[1]) && t2[1] !== '00:00:00', `K27: godziny pozycji z długości pliku (${t2.join(', ')})`);
    await rerender(() => page.click('button:has-text("Zapisz dzień w ErsatzTV")'));
    const toast1 = await page.textContent('#toast');
    const dzSc = (await api('GetAllProgramSchedules')).result.find((s) => s.Name === dzName);
    const dzItems = dzSc ? (await api('GetProgramScheduleItems', { Id: dzSc.Id })).result : [];
    const plId = dzItems[0]?.Playlist?.Id;
    const plItems = plId ? (await api('GetPlaylistItems', { PlaylistId: plId })).result : [];
    let alts = (await api('GetPlayoutAlternateSchedules', { PlayoutId: pid })).result.sort((a, b) => a.Index - b.Index);
    const [y3, m3, d3] = day3.split('-').map(Number);
    check(/zapisano 2 poz\./.test(toast1) && dzSc && dzItems.length === 1 && dzItems[0].CollectionType === 'Playlist' && dzItems[0].StartType === 'Fixed' && /^00:00:00/.test(dzItems[0].StartTime)
      && dzItems[0].FixedStartTimeBehavior === 'Flexible' && dzItems[0].PlayoutMode === 'Multiple' && String(dzItems[0].Count) === '2'
      && plItems.length === 2 && plItems.every((x) => x.MediaItem?.MediaItemId === plItems[0].MediaItem?.MediaItemId)
      && alts.length === altsBefore.length + 1 && alts[0].ProgramScheduleId === dzSc.Id && alts[0].LimitToDateRange && alts[0].StartYear === y3 && alts[0].EndYear === y3
      && alts[0].StartMonth === m3 && alts[0].StartDay === d3 && alts[0].EndDay === d3,
    `K27: dzień → playlista (2 pliki) i harmonogram „${dzName}” jako zastępczy na ${day3} z rokiem, pierwszy (${toast1})`);
    // ponowna edycja: dzień wczytany z legacy, jedna pozycja mniej; harmonogram dnia bez zmian – Refresh zleca panel
    check((await page.$$('#dz-list tr[data-dz-row]')).length === 2 && /zapisany: VizRS dzień/.test(await page.textContent('main')), 'K27: zapisany dzień wczytany z legacy do edycji');
    await page.click('#dz-list tr[data-dz-row="0"] button:has-text("✕")');
    const nb = builds.length;
    await rerender(() => page.click('button:has-text("Zapisz dzień w ErsatzTV")'));
    const toast2 = await page.textContent('#toast');
    const plAfter = (await api('GetPlaylistItems', { PlaylistId: plId })).result;
    const itAfter = (await api('GetProgramScheduleItems', { Id: dzSc.Id })).result;
    alts = (await api('GetPlayoutAlternateSchedules', { PlayoutId: pid })).result;
    check(/zapisano 1 poz\./.test(toast2) && /panel zlecił przebudowę/.test(toast2) && plAfter.length === 1 && itAfter.length === 1 && String(itAfter[0].Count) === '1' && itAfter[0].Playlist?.Id === plId
      && alts.length === altsBefore.length + 1 && (await api('GetAllProgramSchedules')).result.filter((s) => s.Name === dzName).length === 1
      && builds.length === nb + 1 && builds[nb].Mode === 'Refresh' && builds[nb].PlayoutId === pid,
    `K27: ponowny zapis zastępuje pozycje tego samego harmonogramu i playlisty, Refresh z panelu (${toast2})`);
    // sprzątanie: stary dzień kanału 24 (z wierszem zastępczym) znika, bieżący zostaje
    const oldId = (await api('CreateProgramSchedule', { Name: 'VizRS dzień 2020-01-01 · k.24', FixedStartTimeBehavior: 'Flexible', KeepMultiPartEpisodesTogether: false,
      TreatCollectionsAsShows: false, ShuffleScheduleItems: false, RandomStartPoint: false })).result.ProgramScheduleId;
    await page.evaluate(async ([pid, oldId]) => {
      const o = await import('/oneday.js');
      await o.putDayAlt(pid, oldId, '2020-01-01');
    }, [pid, oldId]);
    await page.click('button:has-text("Usuń stare dni…")');
    await page.fill('#dz-old', '7');
    await page.click('#dlg-buttons button:has-text("Dalej")');
    await page.waitForSelector('#dz-old-list');
    const oldList = await page.textContent('#dz-old-list');
    check(/2020-01-01/.test(oldList) && !oldList.includes(day3), `K27: sprzątanie – lista do potwierdzenia tylko ze starymi dniami (${oldList})`);
    await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
    alts = (await api('GetPlayoutAlternateSchedules', { PlayoutId: pid })).result;
    const left = (await api('GetAllProgramSchedules')).result;
    check(!left.some((s) => s.Id === oldId) && left.some((s) => s.Id === dzSc.Id) && !alts.some((a) => a.ProgramScheduleId === oldId) && alts.length === altsBefore.length + 1,
      'K27: „usuń dni starsze niż 7” – stary dzień i jego wiersz zastępczy usunięte, bieżący został');
    await page.click('button:has-text("Usuń ten dzień…")');
    await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
    alts = (await api('GetPlayoutAlternateSchedules', { PlayoutId: pid })).result;
    const groups = (await api('GetAllPlaylistGroups')).result;
    const gDays = groups.find((g) => g.Name === 'VizRS dni');
    const lists = gDays ? (await api('GetPlaylistsByPlaylistGroupId', { PlaylistGroupId: gDays.Id })).result : [];
    check(alts.length === altsBefore.length && !(await api('GetAllProgramSchedules')).result.some((s) => s.Id === dzSc.Id) && !lists.some((x) => x.Id === plId),
      'K27: usunięcie dnia zdejmuje zastępczy, harmonogram i playlistę dnia z legacy');
  }

  // router: wolny ekran skończony już po przejściu dalej nie nadpisuje nowego widoku (dawniej e2e sprzątania deco)
  const raced = await page.evaluate(async () => {
    const { VIEWS, h } = await import('/core.js');
    VIEWS.e2eslow = async () => { await new Promise((r) => setTimeout(r, 800)); return [h('div', { id: 'e2e-slow' }, 'stary ekran')]; };
    location.hash = '#e2eslow';
    await new Promise((r) => setTimeout(r, 50));
    location.hash = '#harmonogramy';
    await new Promise((r) => setTimeout(r, 1500));
    delete VIEWS.e2eslow;
    return { view: document.querySelector('main').dataset.view, slow: !!document.getElementById('e2e-slow') };
  });
  check(raced.view === 'harmonogramy' && !raced.slow, `router: spóźniony wolny ekran nie nadpisuje nowego (${JSON.stringify(raced)})`);

  await page.goto(`${BASE}/#playouty`);
  await page.waitForSelector('main[data-view="playouty"]');
  await rerender(() => page.click('text=+ Nowy playout'));
  const freeCh = await page.$$eval('#f-ChannelId option', (o) => o.map((x) => x.textContent));
  check(freeCh.includes(`${chNum} · ${chName}`) && !freeCh.some((t) => t.startsWith('24 ·')), 'playout: wybór tylko kanałów bez playoutu');
  await page.selectOption('#f-Kind', 'Sequential');
  const seqHint = await page.textContent('#f-ScheduleFile ~ .hint');
  check((await page.isVisible('#f-ScheduleFile')) && !(await page.isVisible('#f-ProgramScheduleId')) && /kontenerze legacy/.test(seqHint),
    'playout: sekwencyjny – ścieżka pliku z podpowiedzią, bez harmonogramu');
  await page.selectOption('#f-ChannelId', String(chId));
  await page.fill('#f-ScheduleFile', '/config/nie-ma/e2e.yml');
  await page.click('button:has-text("Załóż playout")');
  await page.waitForSelector('#toast.bad');
  check(/Sequential schedule does not exist/.test(await page.textContent('#toast')), 'playout: brak pliku YAML – błąd legacy pokazany');
  // walidator YAML legacy przez most (dawna LUKI #25): poprawny i z błędem
  const checkYaml = async (text) => {
    await page.click('button:has-text("Sprawdź plik YAML…")');
    await page.fill('#yaml-text', text);
    await page.click('#dlg-buttons button:text-is("Sprawdź")');
    await page.waitForSelector('#yaml-result');
    const out = await page.textContent('#yaml-result');
    await page.click('#dlg-buttons button:has-text("Zamknij")');
    return out;
  };
  const goodYaml = 'content:\n  - search:\n    key: FILMY\n    query: "type:movie"\n    order: shuffle\nplayout:\n  - count: 1\n    content: FILMY\n';
  const yamlOk = await checkYaml(goodYaml), yamlBad = await checkYaml(goodYaml.replace('order: shuffle', 'order: losowo'));
  check(/jest poprawny/.test(yamlOk) && /ma błędy/.test(yamlBad) && /content/.test(yamlBad), `playout: YAML sekwencyjny sprawdzony schematem legacy (${yamlOk} / ${yamlBad.slice(0, 120)})`);
  await page.selectOption('#f-Kind', 'Classic');
  await page.selectOption('#f-ProgramScheduleId', String(psId));
  await rerender(() => page.click('button:has-text("Załóż playout")'));
  await page.waitForSelector(`main .panel header h2:has-text("Playout ${chNum} · ${chName}")`);
  check(true, `playout klasyczny założony dla kanału ${chNum}`);

  await page.click('.maint button:has-text("Przebuduj")');
  await page.waitForSelector('#toast.ok');
  check(true, 'playout: przebudowa zlecona');
  let onAir = false;
  for (let i = 0; i < 30 && !onAir; i++) {
    await page.goto(`${BASE}/#antena`);
    await page.waitForSelector('main[data-view="antena"]');
    onAir = !!(await page.$(`.panel:has(h2:text-is("${chNum} · ${chName}")) .now`));
    if (!onAir) await page.waitForTimeout(2000);
  }
  check(onAir, 'playout: pozycje kanału widoczne w „Na antenie”');
  // Trio i podgląd VizRS na antenie kanału (panel z --vizrs-channels)
  check(await page.getAttribute(`.panel:has(h2:text-is("${chNum} · ${chName}")) a[data-trio]`, 'href') === `http://127.0.0.1:18700/trio?channel=${chNum}`,
    'antena: „Trio ↗” otwiera antenę kanału');
  // M2: przy antenach kanałów ramka VizRS w karcie kanału, „Odśwież” podmienia dane bez przebudowy kart
  const cardFrame = `.panel:has(h2:text-is("${chNum} · ${chName}")) iframe[data-vizrs-output]`;
  check(await page.getAttribute(cardFrame, 'src') === `http://127.0.0.1:18700/output?token=e2e-vizrs-output&bus=ch-${chNum}`,
    'antena: ramka VizRS w karcie kanału na jego antenie');
  check(!(await page.$('select[data-vizrs-channel]')), 'antena: przy antenach kanałów bez wspólnej ramki');
  await page.$eval(cardFrame, (f) => { f.dataset.mark = '1'; });
  await page.click('main .head button:has-text("Odśwież")');
  await page.waitForTimeout(1500);
  check(await page.$eval(cardFrame, (f) => f.dataset.mark) === '1', 'antena: odświeżenie nie przeładowuje ramki VizRS');
  check(/nie ma playoutu/.test(await page.textContent('[data-notes]')), 'antena: uwaga – kanał bez playoutu');
  // K9: kontrola ramówki na żądanie (24 h pozycji, koniec playoutu, kosz, nakładanie) – wynik w tostach i „Uwagach”
  await page.click('main .head button:has-text("Sprawdź ramówkę")');
  check(await page.waitForFunction(() => /Kontrola ramówki/.test(document.querySelector('#toast')?.textContent || ''), null, { timeout: 30000 }).then(() => true, () => false), 'K9: „Sprawdź ramówkę” – wynik kontroli');
  // kanał bez playoutu nie nadaje: na jego karcie nie ma „Podgląd ▶” (dałby 404)
  const noPlayoutCards = await page.$$eval('main .panel', (ps) => ps.filter((x) => /BRAK PLAYOUTU/.test(x.querySelector('.head, h2')?.parentElement?.innerText || ''))
    .map((x) => ({ name: x.querySelector('h2')?.textContent, preview: [...x.querySelectorAll('button')].some((b) => b.textContent.startsWith('Podgląd')) })));
  check(noPlayoutCards.every((x) => !x.preview), `antena: bez „Podgląd ▶” na kartach kanałów bez playoutu (${noPlayoutCards.map((x) => x.name).join(', ') || 'brak takich'})`);
  // K10: mozaika – kafle podglądu (najwyżej VIZRS_LIVE_MULTIVIEW_MAX), wyłączenie zatrzymuje podglądy.
  // Strumienie podmienione na pustą playlistę na czas testu: każdy kafel to sesja Next, która koduje – kilka naraz przekracza limit
  // pamięci legacy w stosie testowym (VIZRS_LIVE_TEST_MEM); sam podgląd sprawdza osobny test niżej.
  const noStream = (route) => route.fulfill({ status: 200, contentType: 'application/vnd.apple.mpegurl', body: '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n' });
  // kanał bez playoutu: kafel bez podglądu, bez żądania strumienia, poza limitem podglądów
  const mvStreams = new Set();
  const noStreamSeen = (route) => { mvStreams.add((route.request().url().match(/\/api\/stream\/([^/.]+)/) || [])[1]); return noStream(route); };
  await page.route('**/api/stream/**', noStreamSeen);
  await rerender(() => page.click('#mosaic-toggle'));
  await page.waitForSelector('[data-mosaic] .mv-tile');
  await page.waitForTimeout(1500);
  const mvN = await page.$$eval('[data-mosaic] .mv-tile:not([data-mv-idle])', (t) => t.length);
  check(mvN >= 1 && mvN <= 4, `K10: mozaika z ${mvN} kaflami podglądu (limit 4)`);
  const mvIdle = await page.$$eval('[data-mosaic] .mv-tile[data-mv-idle]', (t) => t.map((x) => ({ n: x.dataset.mv, video: !!x.querySelector('video') })));
  check(mvIdle.every((t) => !t.video && !mvStreams.has(t.n)), `K10: kanały bez playoutu bez podglądu w mozaice (${mvIdle.map((t) => t.n).join(', ') || 'brak takich'})`);
  await page.click('[data-mosaic] .mv-tile:not([data-mv-idle])');
  check(await page.$eval('[data-mosaic] .mv-tile:not([data-mv-idle]) video', (v) => !v.muted), 'K10: klik w kafel włącza jego dźwięk');
  await rerender(() => page.click('#mosaic-toggle'));
  check(!(await page.$('[data-mosaic]')), 'K10: mozaika wyłączona');
  await page.unroute('**/api/stream/**', noStreamSeen);
  check(/Poranek na żywo/.test(await page.textContent('main .panel:has(h2:text-is("Najbliższe zdarzenia"))')), 'antena: audycja LIVE z CG w najbliższych zdarzeniach');
  check(/LIVE \d\d:\d\d · Poranek na żywo/.test(await page.textContent('.panel:has(h2:text-is("24 · INFO24")) [data-cg-state]') || ''),
    'antena: stan studia z CG na karcie kanału (najbliższy slot LIVE)');
  check(/\d+\/\d+ kanał(ów)? w ramówce/.test(await page.textContent('main .head')), 'antena: licznik kanałów w ramówce w nagłówku');
  check(/^\d\d:\d\d:\d\d$/.test(await page.textContent('main .panel:has(h2:text-is("Najbliższe zdarzenia")) .ev .num')), 'antena: zdarzenia z sekundami');

  // harmonogram zastępczy na sobotę + codzienna przebudowa
  await page.goto(`${BASE}/#playouty`);
  await page.waitForSelector('main[data-view="playouty"]');
  await rerender(() => page.click(`td:text-is("${chName}")`));
  await page.click('.items button:has-text("+ Dodaj harmonogram zastępczy")');
  await page.selectOption('#alt-ProgramScheduleId', { label: 'INFO24 dzień' });
  await page.click('#alt-DaysOfWeek button:has-text("żaden")');
  await page.click('.items-side button:has-text("Zastosuj")');
  await page.waitForSelector('#toast.bad');
  check(/Dni tygodnia/.test(await page.textContent('#toast')), 'harmonogram zastępczy: bez dni – walidacja w panelu');
  await page.check('#alt-DaysOfWeek label:has-text("sob") input');
  await page.click('.items-side button:has-text("Zastosuj")');
  await page.fill('#f-DailyRebuildTime', '5:00');
  await rerender(() => page.click('main .panel header button:has-text("Zapisz")'));
  await page.waitForSelector(`main .panel header h2:has-text("Playout ${chNum} · ${chName}")`);
  // zapis przeładowuje ekran z legacy (pozycje, kontrola ramówki) – czekamy na dane, nie na sam render
  await page.waitForFunction(() => document.querySelector('#f-DailyRebuildTime')?.value === '05:00:00'
    && [...document.querySelectorAll('.items tbody tr')].some((tr) => /sob/.test(tr.textContent)), null, { timeout: 30000 })
    .catch(() => {});
  const altRows = await page.$$eval('.items tbody tr', (trs) => trs.map((tr) => tr.textContent));
  const pid = (await api('GetPlayoutIdByChannelNumber', { ChannelNumber: chNum })).result;
  const alts = (await api('GetPlayoutAlternateSchedules', { PlayoutId: pid })).result.sort((a, b) => a.Index - b.Index);
  check(altRows.length === 1 && /INFO24 dzień/.test(altRows[0]) && /sob/.test(altRows[0])
    && alts.length === 2 && alts[0].DaysOfWeek.join() === 'Saturday' && alts[1].ProgramScheduleId === psId,
  `harmonogram zastępczy: sobota zapisana w legacy, harmonogram główny bez zmian (${altRows.join(' / ')})`);
  check((await page.textContent(`tr:has(td:text-is("${chName}"))`)).includes('05:00') && (await page.inputValue('#f-DailyRebuildTime')) === '05:00:00',
    'playout: codzienna przebudowa 05:00 zapisana');

  await page.click('.maint button:has-text("Wyczyść pozycje i historię")');
  await page.click('#dlg-buttons button:has-text("Wyczyść pozycje i historię")');
  await page.waitForSelector('#toast.ok:has-text("wyczyszczono pozycje i historię")');
  check(true, 'playout: wyczyszczenie pozycji i historii');

  await page.click('main .head button:has-text("Resetuj wszystkie")');
  await page.click('#dlg-buttons button:has-text("Resetuj wszystkie")');
  await page.waitForSelector('#toast.ok:has-text("wszystkich playoutów")');
  check(true, 'playouty: „Resetuj wszystkie” zlecone');
  await page.waitForTimeout(2600);

  await page.click('main .panel header button:has-text("Usuń")');
  await page.click('#dlg-buttons button:has-text("Usuń")');
  await page.waitForSelector(`td:text-is("${chName}")`, { state: 'detached' });
  const left = (await api('GetPagedPlayouts', { Query: '', PageNum: 0, PageSize: 500 })).result.Page.filter((p) => p.ChannelNumber === chNum);
  check(left.length === 0, 'playout usunięty');
  await api('DeleteChannel', { ChannelId: chId });
  await api('DeleteProgramSchedule', { ProgramScheduleId: psId });
  check(!/playouty z błędem/.test(await page.getAttribute('#st-state', 'title') || ''), 'pasek górny: brak playoutów z błędem (pigułka stanu bez licznika)');

  // media (R3): biblioteka z seed, wyszukiwarka, karta pozycji, nowa biblioteka ze ścieżką
  await page.goto(`${BASE}/#media`);
  await page.waitForSelector('main[data-view="media"]');
  const libRow = page.locator('tbody tr', { hasText: 'Archiwum INFO24' }).first();
  check((await libRow.locator('td.num').textContent()).trim() === '3', 'biblioteka „Archiwum INFO24”: 3 pozycje');
  await rerender(() => libRow.click());
  check(await page.inputValue('#lib-paths input') === '/config/media/info24', 'biblioteka: ścieżka w kontenerze legacy');
  const libName = 'E2E bib ' + Date.now().toString(36);
  await rerender(() => page.click('text=+ Nowa biblioteka'));
  await page.fill('#lib-Name', libName);
  await page.click('button:has-text("Załóż bibliotekę")');
  await page.waitForSelector('#toast.bad');
  check(/ścieżk/.test(await page.textContent('#toast')), 'biblioteka bez ścieżki: komunikat');
  await page.click('text=+ Dodaj ścieżkę');
  await page.fill('#lib-paths input', '/config/media/e2e');
  await page.click('button:has-text("Załóż bibliotekę")');
  await page.waitForSelector(`td:text-is("${libName}")`);
  await rerender(() => page.click(`td:text-is("${libName}")`));
  check(await page.inputValue('#lib-paths input') === '/config/media/e2e', 'nowa biblioteka zapisana ze ścieżką');
  await page.click('main button:has-text("Usuń")');
  await page.click('#dlg-buttons button:has-text("Usuń")');
  await page.waitForSelector(`td:text-is("${libName}")`, { state: 'detached' });
  check(true, 'biblioteka usunięta');

  await page.goto(`${BASE}/#przegladarka`);
  await page.waitForSelector('main[data-view="przegladarka"]');
  await page.fill('#media-q', 'Pogoda');
  await rerender(() => page.press('#media-q', 'Enter'));
  const hits = await page.locator('main tbody tr').count();
  check(hits === 1 && /Pogoda/.test(await page.textContent('main tbody tr')), `wyszukiwanie „Pogoda”: ${hits} pozycja`);
  await page.click('main tbody tr');
  await page.waitForSelector('#item-card');
  check(/H\.264/.test(await page.textContent('#item-card')), 'karta pozycji: strumień H.264');
  // odtwarzanie pozycji w karcie: test odtwarzania legacy przez POST /api/play, HLS przez /api/stream/session/.troubleshooting/
  // plik, który przeglądarka zagra sama, startuje w odtwarzaczu wprost (sekcja legacy [data-clip] ukryta pod „Przez legacy”)
  check(await page.locator('#item-card button:has-text("Odtwórz")').first().isVisible(), 'karta pozycji: sekcja „Odtwarzanie”');
  expectFail = true;
  const play = await page.evaluate(async () => {
    const H = { 'X-VizRS-Live': '1', 'Content-Type': 'application/json' };
    const id = Number(document.querySelector('#item-card dl.kv dd:last-of-type')?.textContent);
    const prof = document.querySelector('#item-card [data-clip] select')?.value;
    const r = await (await fetch(`/api/play/${id}/${prof}/0`, { method: 'POST', headers: H, body: '' })).json();
    if (!r.ok) return { err: r.error };
    const pl = await (await fetch(r.result.playlist, { cache: 'no-store' })).text();
    const seg = pl.split('\n').find((l) => l && !l.startsWith('#'));
    const ts = seg ? (await fetch(new URL(seg, location.origin + r.result.playlist).href)).status : 0;
    const bad = (await fetch('/api/play/1/1/x', { method: 'POST', headers: H, body: '' })).status;
    const noCsrf = (await fetch(`/api/play/${id}/${prof}/0`, { method: 'POST', body: '' })).status;
    return { pl: pl.slice(0, 7), ts, bad, noCsrf };
  });
  const vod = await page.evaluate(async () => {
    const H = { 'X-VizRS-Live': '1', 'Content-Type': 'application/json' };
    const open = (b) => fetch('/api/vod/open', { method: 'POST', headers: H, body: JSON.stringify(b) }).then((r) => r.status);
    return [await open({ source: 'local', title: 'x', path: '/etc/passwd' }), await open({ source: 'local', title: 'x', path: '../../etc/passwd' }),
      await open({ source: 'kodi', path: 'x' }), (await fetch('/api/vod/zzz')).status];
  });
  await page.waitForTimeout(200); // ostatnie zdarzenia konsoli z testów negatywnych
  expectFail = false;
  check(JSON.stringify(vod) === '[404,404,400,404]', `odtwarzanie wprost: tylko pliki bibliotek, znane źródła i identyfikatory (${vod})`);
  check(play.pl === '#EXTM3U' && play.ts === 200 && play.bad === 400 && play.noCsrf === 403,
    `odtwarzanie pozycji: playlista i segment z testu odtwarzania legacy, zły adres 400, bez X-VizRS-Live 403 (${JSON.stringify(play)})`);
  await page.click('#dlg-buttons button:has-text("Zamknij")');
  // M4: kafle (pamiętane), karta z kafla, „Zapisz jako kolekcję inteligentną” z zapytania
  await rerender(() => page.click('main .panel header button:has-text("Kafle")'));
  check(await page.locator('[data-media-tiles] .mc').count() === 1 && /Pogoda/.test(await page.textContent('[data-media-tiles]')), 'przeglądarka: kafle z wynikiem wyszukiwania');
  await page.click('[data-media-tiles] .mc');
  await page.waitForSelector('#item-card');
  await page.click('#dlg-buttons button:has-text("Zamknij")');
  const smartName = 'E2E inteligentna ' + Date.now().toString(36);
  await page.click('button:has-text("Zapisz jako kolekcję inteligentną")');
  await page.fill('#smart-name', smartName);
  await page.click('#dlg-buttons button:has-text("Zapisz")');
  await page.waitForSelector('main[data-view="kolekcje"]');
  const smartOk = await page.evaluate(async (n) => {
    const call = (c, b) => fetch('/api/cmd/' + c, { method: 'POST', headers: { 'X-VizRS-Live': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then((r) => r.json());
    const s = ((await call('GetAllSmartCollections')).result || []).find((x) => x.Name === n);
    if (s) await call('DeleteSmartCollection', { SmartCollectionId: s.Id });
    return s?.Query;
  }, smartName);
  check(smartOk === 'Pogoda', `przeglądarka: zapytanie zapisane jako kolekcja inteligentna (${smartOk}), potem usunięta`);
  await page.goto(`${BASE}/#przegladarka`);
  await page.waitForSelector('[data-media-tiles]');
  await rerender(() => page.click('main .panel header button:has-text("Tabela")'));
  await page.fill('#media-q', 'Pogoda');
  await rerender(() => page.press('#media-q', 'Enter'));
  // M0: okno zamyka się przy zmianie ekranu (wcześniej zostawało nad kolejnymi ekranami)
  await page.click('main tbody tr');
  await page.waitForSelector('#item-card');
  await page.goto(`${BASE}/#kosz`);
  await page.waitForSelector('main[data-view="kosz"]');
  check(await page.isHidden('#overlay'), 'okno karty pozycji zamknięte po przejściu na inny ekran');

  await page.goto(`${BASE}/#kosz`);
  await page.waitForSelector('main[data-view="kosz"]');
  check(/Kosz jest pusty/.test(await page.textContent('main')), 'kosz pusty');

  // R5: profile kodowania – nowy 720p z loudnorm, kopia, usunięcie
  const profName = 'E2E 720p ' + tag;
  await page.goto(`${BASE}/#profile`);
  await page.waitForSelector('main[data-view="profile"]');
  // koder nakładki CG: preset, profil H.264 i zmierzone opcje x264 przez pośrednika
  check(await page.inputValue('#enc-preset') === 'veryfast' && await page.inputValue('#enc-profile') === '' && await page.inputValue('#enc-bframes') === '0', 'koder CG: wartości w użyciu w polach (też klatki B z .env)');
  // bez akceleracji sprzętowej (stos testowy: brak karty) – informacja o libx264, ustawienia sprzętowe zwinięte, ale do zmiany
  const softwareOnly = await page.isVisible('[data-enc-software]');
  if (softwareOnly) {
    check(!(await page.isVisible('#enc-nvenc')) && /x264: high\)$/.test(await page.textContent('#enc-profile option[value=""]')),
      'koder CG bez karty: presety NVENC/QSV zwinięte, profil domyślny opisany jako x264');
    await page.click('[data-enc-hw] summary');
  }
  await page.selectOption('#enc-nvenc', 'p6');
  await page.selectOption('#enc-qsv', 'slow');
  await page.selectOption('#enc-preset', 'ultrafast');
  await page.selectOption('#enc-profile', 'main');
  await page.selectOption('#enc-x264', 'bframes=0:subme=0');
  check(!(await page.isVisible('#enc-x264-custom')), 'koder CG: pole własnych opcji ukryte przy wariancie z listy');
  await rerender(() => page.click('button:has-text("Zapisz koder")'));
  check(CG.encoder && CG.encoder.preset === 'ultrafast' && CG.encoder.profile === 'main' && CG.encoder.x264_params === 'bframes=0:subme=0'
    && CG.encoder.nvenc_preset === 'p6' && CG.encoder.qsv_preset === 'slow' && CG.encoder.bframes === '0', `koder CG: PUT /api/live/encoder (${JSON.stringify(CG.encoder)})`);
  check(await page.inputValue('#enc-profile') === 'main' && await page.inputValue('#enc-x264') === 'bframes=0:subme=0', 'koder CG: po zapisie wartości z panelu');
  await page.selectOption('#enc-x264', 'custom');
  check(await page.isVisible('#enc-x264-custom'), 'koder CG: pole własnych opcji po wyborze „własne…”');
  await rerender(() => page.click('text=+ Nowy profil'));
  if (softwareOnly) {
    const vaapi = await page.textContent('#f-HardwareAcceleration option[value="Vaapi"]');
    check(await page.inputValue('#f-HardwareAcceleration') === 'None' && /brak na tej maszynie/.test(vaapi || ''),
      `profil bez karty: nowy profil programowo, akceleracje oznaczone jako brak (${vaapi})`);
  }
  await page.fill('#f-Name', profName);
  await page.selectOption('#f-ResolutionId', { label: '1280x720' });
  await page.selectOption('#f-NormalizeLoudnessMode', 'LoudNorm');
  check(/−23 LUFS/.test(await page.textContent('main .form')), 'profil: podpowiedź −23 LUFS');
  await page.fill('#f-TargetLoudness', '-23');
  await page.selectOption('#f-FrameRateChoice', '25');
  check(/Next dopasowuje/.test(await page.textContent('.row:has(#f-FrameRateChoice) .hint')), 'klatkaż: podpowiedź o ustawieniu mostu');
  await page.click('button:has-text("Załóż profil")');
  await page.waitForSelector(`td:text-is("${profName}")`);
  const prof = (await api('GetAllFFmpegProfiles')).result.find((x) => x.Name === profName);
  check(prof && prof.Resolution.Name === '1280x720' && prof.NormalizeLoudnessMode === 'LoudNorm' && prof.TargetLoudness === -23, 'profil 720p zapisany (rozdzielczość, −23 LUFS)');
  // klatkaż profilu: zapis w moście, NormalizeFramerate w legacy, filtr GetChannelFramerate na kanale z tym profilem
  const frameRates = () => page.evaluate(async () => (await (await fetch('/api/framerates')).json()).result);
  check((await frameRates()).rates[prof.Id] === '25' && prof.NormalizeFramerate === true, 'klatkaż 25 zapisany w moście, stała liczba klatek w legacy');
  {
    const all = (await api('GetAllChannels', { ShowDisabled: true })).result;
    const frCh = String(Math.max(...all.map((c) => parseFloat(c.Number) || 0)) + 1);
    const frChId = (await api('CreateChannel', { Name: 'E2E klatkaż ' + tag, Number: frCh, Group: 'Test', Categories: '', FFmpegProfileId: prof.Id, Logo: { Path: '', ContentType: '' },
      StreamingEngine: 'Next', StreamingMode: 'HttpLiveStreamingSegmenter', PlayoutSource: 'Generated', PlayoutMode: 'Continuous', StreamSelectorMode: 'Default',
      IdleBehavior: 'StopOnDisconnect', SubtitleMode: 'None', IsEnabled: true, ShowInEpg: true })).result.ChannelId;
    const fr = (await api('GetChannelFramerate', { ChannelNumber: frCh })).result;
    check(fr && fr.RFrameRate === '25', `filtr mostu: GetChannelFramerate kanału z profilem = 25 (${JSON.stringify(fr)})`);
    await api('DeleteChannel', { ChannelId: frChId });
  }
  check(/25/.test(await page.textContent(`tr:has(td:text-is("${profName}"))`)), 'klatkaż w kolumnie Klatki');
  await rerender(() => page.click(`td:text-is("${profName}")`));
  await page.click('main .panel header button:has-text("Kopiuj")');
  await page.click('#dlg-buttons button:has-text("Kopiuj")');
  await page.waitForSelector(`td:text-is("${profName} (kopia)")`);
  check(true, 'profil skopiowany');
  for (const n of [profName + ' (kopia)', profName]) {
    await rerender(() => page.click(`td:text-is("${n}")`));
    await page.click('main .panel header button:has-text("Usuń")');
    await page.click('#dlg-buttons button:has-text("Usuń")');
    await page.waitForSelector(`td:text-is("${n}")`, { state: 'detached' });
  }
  check(true, 'profil i kopia usunięte');
  check((await frameRates()).rates[prof.Id] === undefined, 'klatkaż usuniętego profilu usunięty z mostu');

  // K4: własna rozdzielczość – nieparzysta odrzucona w przeglądarce, dodanie i usunięcie
  await page.fill('#res-w', '1001');
  await page.fill('#res-h', '562');
  await page.click('button:has-text("+ Dodaj rozdzielczość")');
  await page.waitForSelector('#toast.bad');
  check(/parzyste/.test(await page.textContent('#toast')), 'K4: nieparzysta rozdzielczość zatrzymana przed wysłaniem');
  await page.fill('#res-w', '1000');
  await page.click('button:has-text("+ Dodaj rozdzielczość")');
  await page.waitForSelector('td:text-is("1000x562")');
  const customRes = (await api('GetAllResolutions')).result.find((r) => r.Name === '1000x562');
  check(customRes && customRes.IsCustom, 'K4: własna rozdzielczość zapisana w legacy (IsCustom)');
  await page.click('tr:has(td:text-is("1000x562")) button:has-text("Usuń")');
  await page.click('#dlg-buttons button:has-text("Usuń")');
  await page.waitForSelector('td:text-is("1000x562")', { state: 'detached' });
  check(true, 'K4: własna rozdzielczość usunięta');
  // K5: podpowiedź akceleracji wg silnika Next (legacy ≥ 26.12.0)
  {
    await rerender(() => page.click('text=+ Nowy profil'));
    await page.selectOption('#f-HardwareAcceleration', 'Vaapi');
    const hint = await page.textContent('.row:has(#f-HardwareAcceleration) .hint');
    check(/Next|programowo|sprzętowo/.test(hint || ''), `K5: stan akceleracji wg Next w edytorze profilu (${(hint || '').slice(0, 80)})`);
  }

  // R5: znak wodny z wgranym PNG, przypisany do kanału; logo kanału wgrane
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAYAAACinX6EAAAAXElEQVR4nO3QMREAIBDAsJeCdCTiAGRkoEP2XufsdX82OkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAK0BOkBrgA7QGqADtAboAO0BIgN5PBkUl+sAAAAASUVORK5CYII=', 'base64');
  const wmName = 'E2E znak ' + tag;
  await page.goto(`${BASE}/#znaki`);
  await page.waitForSelector('main[data-view="znaki"]');
  await rerender(() => page.click('text=+ Nowy znak'));
  await page.fill('#f-Name', wmName);
  // formularz może się jeszcze przerysować po „+ Nowy znak” – wgrywanie ponawiane, aż legacy potwierdzi
  for (let i = 0; i < 5 && !(await page.isVisible('#toast.ok:has-text("Obraz wgrany")')); i++) {
    if (!(await page.inputValue('#f-Name').catch(() => ''))) await page.fill('#f-Name', wmName);
    await page.setInputFiles('#f-image', { name: 'logo.png', mimeType: 'image/png', buffer: PNG }, { timeout: 5000 }).catch(() => {});
    await page.waitForSelector('#toast.ok:has-text("Obraz wgrany")', { timeout: 5000 }).catch(() => {});
  }
  await page.waitForSelector('#toast.ok:has-text("Obraz wgrany")');
  await page.click('button[aria-label="Położenie: lewy górny"]');
  await page.fill('#f-Width', '20');
  const mark = await page.evaluate(() => { const m = document.querySelector('.wm-mark'); return { left: m.style.left, top: m.style.top, w: m.style.width, img: m.querySelector('img').src.slice(0, 15) }; });
  check(mark.left === '5%' && mark.top === '5%' && mark.w === '20%' && mark.img === 'data:image/png;', `podgląd znaku na makiecie (${JSON.stringify(mark)})`);
  await page.click('button:has-text("Załóż znak")');
  await page.waitForSelector(`td:text-is("${wmName}")`);
  const wm = (await api('GetAllWatermarks')).result.find((x) => x.Name === wmName);
  check(wm && /^[0-9A-F]{32}$/.test(wm.Image.Path) && wm.Image.ContentType === 'image/png' && wm.Location === 'TopLeft' && wm.Width === 20, 'znak wodny zapisany z wgranym PNG');
  // most: wybrany znak wodny po ID w kadrze kanału – na przejęcie przez live ingest (vizrs-ffmpeg, live_watermark)
  const bridgeMarks = async (q) => {
    const r = await fetch(`http://127.0.0.1:18409/vizrs-bridge/watermarks/${q}`, { headers: { 'X-VizRS-Token': 'test-token-0123456789' } });
    return [r.status, await r.json().catch(() => null)];
  };
  const [bmStatus, bm] = await bridgeMarks(`24?ids=${wm.Id}`);
  const one = bm?.result?.watermarks?.[0];
  check(bmStatus === 200 && bm.result.width > 0 && one && one.image.startsWith('/') && one.width > 0 && one.height > 0 && one.x >= 0 && one.y >= 0 && one.opacity > 0,
    `most: znak wodny po ID z obrazem i położeniem w kadrze kanału (${bmStatus} ${JSON.stringify(bm).slice(0, 300)})`);
  check((await bridgeMarks('24?ids=999999'))[1]?.result?.watermarks?.length === 0, 'most: nieznany znak wodny pominięty');
  check((await bridgeMarks('nie-ma-kanalu?ids=1'))[0] === 404 && (await bridgeMarks('24?ids=x'))[0] === 400, 'most: nieznany kanał 404, złe ID 400');

  const wmCh = String(Math.max(...(await api('GetAllChannels', { ShowDisabled: true })).result.map((c) => parseFloat(c.Number) || 0)) + 1);
  const wmChName = 'E2E znak kanał ' + tag;
  const profiles = (await api('GetAllFFmpegProfiles')).result;
  await api('CreateChannel', { Name: wmChName, Number: wmCh, Group: 'Test', FFmpegProfileId: profiles[0].Id, Logo: { Path: '', ContentType: '' }, StreamingEngine: 'Next', StreamingMode: 'HttpLiveStreamingSegmenter', PlayoutSource: 'Generated', PlayoutMode: 'Continuous', IsEnabled: true, ShowInEpg: true });
  await page.goto(`${BASE}/#kanaly`);
  await page.waitForSelector('main[data-view="kanaly"]');
  await rerender(() => page.click(`td:text-is("${wmChName}")`));
  await page.selectOption('#f-WatermarkId', { label: wmName });
  await page.setInputFiles('#f-LogoFile', { name: 'logo.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForSelector('#toast.ok:has-text("Obraz wgrany")');
  await page.click('main .panel header button:has-text("Zapisz")');
  await page.waitForSelector('#toast.ok:has-text("zapisano")');
  const wmChan = (await api('GetAllChannels', { ShowDisabled: true })).result.find((c) => c.Name === wmChName);
  check(wmChan?.WatermarkId === wm.Id, 'znak wodny przypisany do kanału');
  check(/^iptv\/logos\/[0-9A-F]{32}$/.test(wmChan?.Logo?.Path || '') && wmChan.Logo.ContentType === 'image/png', `logo kanału wgrane (${wmChan?.Logo?.Path})`);
  await api('DeleteChannel', { ChannelId: wmChan.Id });
  await page.goto(`${BASE}/#znaki`);
  await page.waitForSelector('main[data-view="znaki"]');
  await rerender(() => page.click(`td:text-is("${wmName}")`));
  check(await page.isVisible('img.thumb.sm'), 'lista znaków: miniatura z legacy');
  await page.click('main .panel header button:has-text("Usuń")');
  await page.click('#dlg-buttons button:has-text("Usuń")');
  await page.waitForSelector(`td:text-is("${wmName}")`, { state: 'detached' });
  check(true, 'znak wodny usunięty');

  // R5: wgrywanie – zły typ i za duży plik odrzucone (poza przeglądarką, żeby 4xx nie liczyły się jako błąd strony)
  const up = (kind, type, body) => fetch(`${BASE}/api/upload/${kind}`, { method: 'POST', headers: { 'X-VizRS-Live': '1', 'Content-Type': type }, body }).then((r) => r.status);
  check(await up('Watermark', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"/>') === 415, 'wgrywanie: SVG odrzucony (415)');
  check(await up('Watermark', 'image/png', 'GIF89a nie png') === 415, 'wgrywanie: treść niezgodna z typem (415)');
  check(await up('Watermark', 'image/png', Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)])).catch(() => 413) === 413, 'wgrywanie: plik > 10 MB odrzucony (413)');
  check(await up('Poster', 'image/png', PNG) === 400, 'wgrywanie: zły rodzaj obrazu (400)');

  // R5: wypełniacz „dopełnij do 30 min”
  const fpName = 'E2E dopełnienie ' + tag;
  await page.goto(`${BASE}/#wypelniacze`);
  await page.waitForSelector('main[data-view="wypelniacze"]');
  await rerender(() => page.click('text=+ Nowy wypełniacz'));
  await page.fill('#f-Name', fpName);
  await page.selectOption('#f-FillerKind', 'PostRoll');
  await page.selectOption('#f-FillerMode', 'Pad');
  await page.selectOption('#f-PadToNearestMinute', '30');
  await page.click('#fp-cp .picks button:has-text("Archiwum INFO24")');
  await page.click('button:has-text("Załóż wypełniacz")');
  await page.waitForSelector(`td:text-is("${fpName}")`);
  const fp = (await api('GetAllFillerPresets')).result.find((x) => x.Name === fpName);
  check(fp && fp.FillerKind === 'PostRoll' && fp.FillerMode === 'Pad' && fp.PadToNearestMinute === 30 && fp.CollectionType === 'SmartCollection' && fp.SmartCollectionId > 0 && fp.Count == null, 'wypełniacz „dopełnij do 30 min” zapisany');
  await rerender(() => page.click(`td:text-is("${fpName}")`));
  check(await page.isDisabled('#f-FillerKind') && /Archiwum INFO24/.test(await page.textContent('#fp-cp .picked')), 'wypełniacz: miejsce zablokowane, treść z nazwą');
  await page.click('main .panel header button:has-text("Usuń")');
  await page.click('#dlg-buttons button:has-text("Usuń")');
  await page.waitForSelector(`td:text-is("${fpName}")`, { state: 'detached' });
  check(true, 'wypełniacz usunięty');

  // R4: kolekcja zwykła z 2 pozycjami dodanymi w przeglądarce
  const colName = 'E2E kolekcja ' + tag;
  await page.goto(`${BASE}/#kolekcje`);
  await page.waitForSelector('main[data-view="kolekcje"]');
  // M5: „Wszystkie” – jedna lista rodzajów, „+ Nowa kolekcja” przełącza na zwykłe
  check(/Wszystkie kolekcje/.test(await page.textContent('main')) && await page.isVisible('.page-tabs button.on:has-text("Wszystkie")'), 'kolekcje: domyślnie przegląd wszystkich rodzajów');
  await rerender(() => page.click('text=+ Nowa kolekcja'));
  await page.fill('#col-Name', colName);
  await page.click('button:has-text("Załóż kolekcję")');
  await page.waitForSelector(`td:text-is("${colName}")`);
  await page.goto(`${BASE}/#przegladarka`);
  await page.waitForSelector('main[data-view="przegladarka"]');
  await page.fill('#media-q', '');
  await rerender(() => page.press('#media-q', 'Enter'));
  await page.check('input[aria-label="Zaznacz Pogoda"]');
  await page.check('input[aria-label="Zaznacz Reportaz"]');
  check((await page.textContent('#media-sel')) === 'zaznaczono 2 poz.', 'przeglądarka: zaznaczono 2 pozycje (bez otwierania karty)');
  await page.click('button:has-text("Dodaj zaznaczone do…")');
  await page.selectOption('#add-target', { label: 'Kolekcja: ' + colName });
  await rerender(() => page.click('#dlg-buttons button:has-text("Dodaj")'));
  await page.goto(`${BASE}/#kolekcje`);
  await page.waitForSelector('main[data-view="kolekcje"]');
  await rerender(() => page.click(`td:text-is("${colName}")`));
  const colRows = await page.$$eval('#col-items tbody tr', (trs) => trs.map((t) => t.textContent));
  check(colRows.length === 2 && colRows.some((t) => /Pogoda/.test(t)) && colRows.some((t) => /Reportaz/.test(t)), `kolekcja zwykła: 2 pozycje z przeglądarki (${colRows.length})`);
  await page.check('#col-items input[aria-label="Zaznacz Reportaz"]');
  await page.click('button:has-text("Usuń zaznaczone z kolekcji")');
  await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
  check((await page.$$('#col-items tbody tr')).length === 1, 'kolekcja zwykła: pozycja usunięta z kolekcji');
  const colId = (await api('GetAllCollections')).result.find((c) => c.Name === colName)?.Id;
  check(!(await page.isVisible('#col-order')), 'kolekcja z innym wideo: bez własnej kolejności (legacy: tylko filmy)');

  // własna kolejność kolekcji z samych filmów i postęp skanu (dawne LUKI #17, #9, #5)
  const movieLib = (await api('CreateLocalLibrary', { Name: 'E2E filmy ' + tag, MediaKind: 'Movies', Paths: ['/config/media/filmy-e2e'] })).result.Id;
  const scansOf = (id) => page.evaluate(async (i) => (await (await fetch('/api/scans/' + i)).json()).result.libraries[i], id);
  await page.goto(`${BASE}/#media`);
  await page.waitForSelector('main[data-view="media"]');
  await rerender(() => page.click(`td:text-is("E2E filmy ${tag}")`));
  await page.click('button:has-text("Skanuj teraz")');
  await page.waitForFunction(() => /skan/.test(document.querySelector('#scan-state')?.textContent || ''), null, { timeout: 15000 });
  check((await scansOf(movieLib)).running === true, 'biblioteki: trwający skan widoczny na ekranie i w /api/scans');
  await page.waitForFunction(() => [...document.querySelectorAll('.kv dd')].some((d) => d.textContent === '3'), null, { timeout: 60000 });
  check((await scansOf(movieLib)).running === false && (await page.textContent('#scan-state')) === '', 'biblioteki: po skanie ekran sam pokazuje 3 pozycje');
  let movies = [];
  for (let i = 0; i < 20 && movies.length < 3; i++) { movies = (await api('QuerySearchIndexAllItems', { Query: 'type:movie' })).result.MovieIds; if (movies.length < 3) await page.waitForTimeout(500); }
  const movCol = (await api('CreateCollection', { Name: 'E2E kolejność ' + tag })).result.Id;
  await api('AddItemsToCollection', { CollectionId: movCol, MovieIds: movies, ShowIds: [], SeasonIds: [], EpisodeIds: [], ArtistIds: [], MusicVideoIds: [], OtherVideoIds: [], SongIds: [], ImageIds: [], RemoteStreamIds: [] });
  await page.goto(`${BASE}/#kolekcje`);
  await page.waitForSelector('main[data-view="kolekcje"]');
  await rerender(() => page.click('.page-tabs button:has-text("Zwykłe")'));
  await rerender(() => page.click(`td:text-is("E2E kolejność ${tag}")`));
  await rerender(() => page.click('button:has-text("Włącz własną kolejność")'));
  const orderRows = () => page.$$eval('#col-order tbody tr td:nth-child(2)', (t) => t.map((x) => x.textContent));
  const before = await orderRows();
  await page.click('#col-order button[aria-label="Pozycja 3 w górę"]');
  await page.click('#col-order button[aria-label="Pozycja 2 w górę"]');
  await rerender(() => page.click('button:has-text("Zapisz kolejność")'));
  const after = await orderRows();
  check(before.length === 3 && after.join() === [before[2], before[0], before[1]].join(), `kolekcja: własna kolejność zapisana (${before} → ${after})`);
  await rerender(() => page.click('button:has-text("Wróć do chronologicznej")'));
  check((await api('GetCollectionCards', { Id: movCol })).result.UseCustomPlaybackOrder === false, 'kolekcja: powrót do kolejności chronologicznej');
  await api('DeleteCollection', { CollectionId: movCol });
  await api('DeleteLocalLibrary', { LocalLibraryId: movieLib });

  // R4: kolekcja inteligentna z zapytaniem i liczbą wyników
  const scName = 'E2E inteligentna ' + tag;
  await rerender(() => page.click('.page-tabs button:has-text("Inteligentne")'));
  await rerender(() => page.click('text=+ Nowa inteligentna'));
  await page.fill('#sc-Name', scName);
  await page.fill('#sc-Query', 'title:Pogoda OR title:Wiadomosci');
  await page.click('button:has-text("Sprawdź zapytanie")');
  await page.waitForFunction(() => /pasuje/.test(document.querySelector('#sc-count').textContent));
  check(/^2 poz\./.test(await page.textContent('#sc-count')), `inteligentna: podgląd liczby wyników (${await page.textContent('#sc-count')})`);
  await page.click('button:has-text("Załóż kolekcję")');
  await page.waitForSelector(`td:text-is("${scName}")`);
  const scRow = await page.textContent(`tr:has(td:text-is("${scName}"))`);
  check(/title:Pogoda OR title:Wiadomosci/.test(scRow) && /2$/.test(scRow.trim()), 'inteligentna zapisana z zapytaniem i liczbą 2');
  const scId = (await api('GetAllSmartCollections')).result.find((c) => c.Name === scName)?.Id;

  // R4: wielokolekcja z dwoma składnikami
  const mcName = 'E2E wielokolekcja ' + tag;
  await rerender(() => page.click('.page-tabs button:has-text("Wielokolekcje")'));
  await rerender(() => page.click('text=+ Nowa wielokolekcja'));
  await page.fill('#mc-Name', mcName);
  await page.click('text=+ Dodaj składnik');
  await page.fill('#mc-cp-q', colName);
  await page.click(`#mc-cp .picks button:has-text("${colName}")`);
  await page.click('.items-side button:has-text("Zastosuj")');
  await page.click('text=+ Dodaj składnik');
  await page.selectOption('#mc-cp-kind', 'SmartCollection');
  await page.fill('#mc-cp-q', scName);
  await page.click(`#mc-cp .picks button:has-text("${scName}")`);
  await page.check('#mc-group');
  await page.click('.items-side button:has-text("Zastosuj")');
  await page.click('button:has-text("Załóż wielokolekcję")');
  await page.waitForSelector(`td:text-is("${mcName}")`);
  const mcId = (await api('GetAllMultiCollections')).result.find((m) => m.Name === mcName)?.Id;
  const mc = mcId && (await api('GetMultiCollectionById', { Id: mcId })).result;
  check(mc && mc.Items.length === 1 && mc.Items[0].Collection.Id === colId && mc.SmartItems.length === 1 && mc.SmartItems[0].SmartCollection.Id === scId && mc.SmartItems[0].ScheduleAsGroup,
    'wielokolekcja: kolekcja zwykła + inteligentna jako grupa');

  // R4: powtórki z kolekcji inteligentnej
  const rcName = 'E2E powtórki ' + tag;
  await rerender(() => page.click('.page-tabs button:has-text("Powtórki")'));
  await rerender(() => page.click('text=+ Nowe powtórki'));
  await page.fill('#rc-Name', rcName);
  await page.selectOption('#rc-cp-kind', 'SmartCollection');
  await page.click(`#rc-cp .picks button:has-text("${scName}")`);
  await page.selectOption('#rc-RerunPlaybackOrder', 'Random');
  await page.click('button:has-text("Załóż powtórki")');
  await page.waitForSelector(`td:text-is("${rcName}")`);
  const rc = (await api('GetPagedRerunCollections', { Query: '', PageNum: 0, PageSize: 100 })).result.Page.find((r) => r.Name === rcName);
  const rcFull = rc && (await api('GetRerunCollectionById', { Id: rc.Id })).result;
  check(rcFull && rcFull.CollectionType === 'SmartCollection' && rcFull.SmartCollection?.Id === scId && rcFull.RerunPlaybackOrder === 'Random', 'powtórki zapisane (inteligentna, powtórki losowo)');
  await rerender(() => page.click(`td:text-is("${rcName}")`));
  check(/Wybrano: E2E inteligentna/.test(await page.textContent('#rc-cp .picked')), 'powtórki: po ponownym otwarciu treść z nazwą');

  // R4: playlista z 3 pozycjami i podglądem
  const plgName = 'E2E grupa ' + tag, plName = 'E2E playlista ' + tag;
  await page.goto(`${BASE}/#playlisty`);
  await page.waitForSelector('main[data-view="playlisty"]');
  await page.click('button:has-text("+ Grupa")');
  await page.fill('#plg-name', plgName);
  await rerender(() => page.click('#dlg-buttons button:has-text("Załóż")'));
  await rerender(() => page.click('text=+ Nowa playlista'));
  await page.selectOption('#pls-PlaylistGroupId', { label: plgName });
  await page.fill('#pls-Name', plName);
  await page.click('button:has-text("Załóż playlistę")');
  await page.waitForSelector(`td:text-is("${plName}")`);
  await rerender(() => page.click(`td:text-is("${plName}")`));
  // pozycja 1: kolekcja zwykła, wszystkie; pozycje 2–3: pliki z przeglądarki
  await page.click('text=+ Dodaj pozycję');
  await page.fill('#pl-cp-q', colName);
  await page.click(`#pl-cp .picks button:has-text("${colName}")`);
  await page.check('#pl-PlayAll');
  await page.click('.items-side button:has-text("Zastosuj")');
  await rerender(() => page.click('main .panel header button:has-text("Zapisz")'));
  await page.goto(`${BASE}/#przegladarka`);
  await page.waitForSelector('main[data-view="przegladarka"]');
  await page.fill('#media-q', '');
  await rerender(() => page.press('#media-q', 'Enter'));
  await page.check('input[aria-label="Zaznacz Wiadomosci"]');
  await page.check('input[aria-label="Zaznacz Reportaz"]');
  await page.click('button:has-text("Dodaj zaznaczone do…")');
  await page.selectOption('#add-target', { label: `Playlista: ${plgName} / ${plName}` });
  await rerender(() => page.click('#dlg-buttons button:has-text("Dodaj")'));
  await page.goto(`${BASE}/#playlisty`);
  await page.waitForSelector('main[data-view="playlisty"]');
  await rerender(() => page.click(`td:text-is("${plName}")`));
  const plRows = await page.$$eval('.items tbody tr', (trs) => trs.map((t) => t.textContent));
  check(plRows.length === 3 && /kolekcja.*wszystkie/.test(plRows[0]), `playlista: 3 pozycje (${plRows.length})`);
  await page.click('button:has-text("Zapisz i pokaż podgląd")');
  await page.waitForSelector('#pl-preview table');
  const prev = await page.$$eval('#pl-preview tbody tr', (trs) => trs.map((t) => t.textContent));
  check(prev.length >= 3 && /Pogoda/.test(prev[0]) && /00:00:00/.test(prev[0]), `playlista: podgląd playoutu (${prev.length} poz.)`);
  // kolejność: ostatnia pozycja na górę, zapis, ponowne otwarcie
  await page.click('button[aria-label="Pozycja 3 w górę"]');
  await page.click('button[aria-label="Pozycja 2 w górę"]');
  await rerender(() => page.click('main .panel header button:has-text("Zapisz")'));
  const plId = (await api('GetPlaylistsByPlaylistGroupId', { PlaylistGroupId: (await api('GetAllPlaylistGroups')).result.find((g) => g.Name === plgName).Id })).result[0].Id;
  const items = (await api('GetPlaylistItems', { PlaylistId: plId })).result.sort((a, b) => a.Index - b.Index);
  check(items.length === 3 && items[0].CollectionType === 'OtherVideo' && items[1].CollectionType === 'Collection' && items[1].PlayAll, 'playlista: zmiana kolejności zapisana');

  // K11: import ramówki z pliku CSV – dopasowanie po tytule, nowa playlista z dopasowanych pozycji
  const impName = 'E2E import ' + tag;
  await page.click('button:has-text("Import ramówki z pliku")');
  await page.setInputFiles('#imp-file', { name: 'ramowka.csv', mimeType: 'text/csv', buffer: Buffer.from('Start;Tytuł;Długość\n06:00:00;Pogoda;00:05:00\n06:05:00;Nie ma takiej pozycji;00:10:00\n') });
  await page.fill('#imp-name', impName);
  await page.selectOption('#imp-group', { label: plgName });
  await page.click('#dlg-buttons button:has-text("Dalej")');
  await page.waitForSelector('.imp-prev', { timeout: 30000 });
  const impTxt = await page.textContent('.imp-prev');
  check(/(dopasowane 1|do wyboru 1)/.test(impTxt) && /brak 1/.test(impTxt), `K11: podgląd dopasowania (${impTxt.slice(0, 60)})`);
  await rerender(() => page.click('#dlg-buttons button:has-text("Utwórz playlistę")'));
  const impPl = (await api('GetPlaylistsByPlaylistGroupId', { PlaylistGroupId: (await api('GetAllPlaylistGroups')).result.find((g) => g.Name === plgName).Id })).result.find((x) => x.Name === impName);
  const impItems = impPl ? (await api('GetPlaylistItems', { PlaylistId: impPl.Id })).result : [];
  check(impItems.length === 1 && impItems[0].CollectionType === 'OtherVideo', `K11: playlista z importu (${impItems.length} poz.)`);
  if (impPl) await api('DeletePlaylist', { PlaylistId: impPl.Id });
  await rerender(() => page.click(`td:text-is("${plName}")`));

  // I5b: nazwy użytkownika równe napisom interfejsu („Harmonogramy”, „Kolekcja”) nie są tłumaczone w panelu po angielsku
  await api('CreatePlaylistGroup', { Name: 'Harmonogramy' });
  await api('CreateCollection', { Name: 'Kolekcja' });
  const enPage = await browser.newPage({ locale: 'en-US', viewport: { width: 1400, height: 900 } });
  enPage.on('pageerror', (e) => errors.push('EN: ' + e.message));
  await enPage.goto(`${BASE}/?lang=en#kolekcje`);
  await enPage.waitForSelector('main[data-view="kolekcje"] td:text-is("Kolekcja")');
  check(await enPage.isVisible('main th:text-is("Name")'), 'I5b: panel po angielsku – nagłówek „Name”');
  check((await enPage.getAttribute('main td:text-is("Kolekcja")', 'translate')) === 'no', 'I5b: nazwa kolekcji „Kolekcja” bez przekładu');
  await enPage.goto(`${BASE}/#playlisty`);
  await enPage.waitForSelector('main[data-view="playlisty"]');
  await enPage.click('main .head button.acc');
  await enPage.waitForSelector('#pls-PlaylistGroupId');
  const enOpts = await enPage.$$eval('#pls-PlaylistGroupId option', (o) => o.map((x) => x.textContent));
  check(enOpts.includes('Harmonogramy') && !enOpts.includes('Schedules'), `I5b: grupa „Harmonogramy” na liście wyboru bez przekładu (${enOpts.join(', ')})`);
  await enPage.close();
  await api('DeletePlaylistGroup', { PlaylistGroupId: (await api('GetAllPlaylistGroups')).result.find((g) => g.Name === 'Harmonogramy').Id });
  await api('DeleteCollection', { CollectionId: (await api('GetAllCollections')).result.find((c) => c.Name === 'Kolekcja').Id });

  // sprzątanie R4 (przez UI: playlista, grupa; reszta przez UI kolekcji)
  await page.click('main .panel header button:has-text("Usuń")');
  await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
  await page.click('button:has-text("Usuń grupę…")');
  await page.selectOption('#plg-del', { label: `${plgName} (0 playlist)` });
  await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
  check(!(await api('GetAllPlaylistGroups')).result.some((g) => g.Name === plgName), 'playlista i grupa usunięte');
  await page.goto(`${BASE}/#kolekcje`);
  await page.waitForSelector('main[data-view="kolekcje"]');
  await rerender(() => page.click('.page-tabs button:has-text("Wszystkie")'));
  const allRows = await page.$$eval('main tbody tr', (trs) => trs.map((t) => t.textContent));
  check([[colName, 'zwykła'], [scName, 'inteligentna'], [mcName, 'wielokolekcja'], [rcName, 'powtórki']].every(([n, k]) => allRows.some((t) => t.includes(n) && t.includes(k))),
    'kolekcje: przegląd – cztery rodzaje w jednej liście z pigułką rodzaju');
  await rerender(() => page.click(`td:text-is("${scName}")`));
  check(await page.isVisible('.page-tabs button.on:has-text("Inteligentne")') && /E2E/.test(await page.textContent('main .split .panel:nth-child(2) header h2')),
    'kolekcje: klik w przeglądzie otwiera edytor w zakładce rodzaju');
  for (const [tab, nm] of [['Powtórki', rcName], ['Wielokolekcje', mcName], ['Inteligentne', scName], ['Zwykłe', colName]]) {
    await rerender(() => page.click(`.page-tabs button:has-text("${tab}")`));
    await rerender(() => page.click(`td:text-is("${nm}")`));
    await page.click('main .panel header button:has-text("Usuń")');
    await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
    check(!(await page.$(`td:text-is("${nm}")`)), `${tab.toLowerCase()}: usunięto „${nm}”`);
  }

  // ---------- R6: bloki, szablony dnia, deco, playout blokowy z kalendarzem tygodnia ----------
  const r6 = 'E2E ' + tag;
  // zrzuty ekranu nowych widoków do obejrzenia: E2E_SHOTS=<katalog poza repo>
  const shot = (n, p = page) => (process.env.E2E_SHOTS ? p.screenshot({ path: `${process.env.E2E_SHOTS}/${n}.png`, fullPage: true }) : null);
  const bgName = r6 + ' bloki', blkA = r6 + ' blok A', blkB = r6 + ' blok B';
  await page.goto(`${BASE}/#bloki`);
  await page.waitForSelector('main[data-view="bloki"]');
  await page.click('button:has-text("+ Grupa")');
  await page.fill('#bg-name', bgName);
  await rerender(() => page.click('#dlg-buttons button:has-text("Załóż")'));
  await rerender(() => page.click('text=+ Nowy blok'));
  await page.selectOption('#blk-BlockGroupId', { label: bgName });
  await page.fill('#blk-Name', blkA);
  await page.fill('#blk-Minutes', '30');
  await page.click('button:has-text("Załóż blok")');
  await page.waitForSelector(`td:text-is("${blkA}")`);
  await rerender(() => page.click(`td:text-is("${blkA}")`));
  // 3 pozycje: inteligentna chronologicznie, wyszukiwanie, inteligentna losowo
  await page.click('text=+ Dodaj pozycję');
  await page.selectOption('#bi-cp-kind', 'SmartCollection');
  await page.click('#bi-cp .picks button:has-text("Archiwum INFO24")');
  await page.click('.items-side button:has-text("Zastosuj")');
  await page.click('text=+ Dodaj pozycję');
  await page.selectOption('#bi-cp-kind', 'SearchQuery');
  await page.fill('#bi-cp-title', 'Pogoda');
  await page.fill('#bi-cp-query', 'title:Pogoda');
  await page.click('.items-side button:has-text("Zastosuj")');
  await page.click('text=+ Dodaj pozycję');
  await page.selectOption('#bi-cp-kind', 'SmartCollection');
  await page.click('#bi-cp .picks button:has-text("Archiwum INFO24")');
  await page.selectOption('#bi-PlaybackOrder', 'Random');
  await page.click('.items-side button:has-text("Zastosuj")');
  await rerender(() => page.click('main .panel header button:has-text("Zapisz")'));
  const bA = (await api('GetAllBlocks')).result.find((b) => b.Name === blkA);
  const bItems = (await api('GetBlockItems', { BlockId: bA.Id })).result.sort((a, b) => a.Index - b.Index);
  check(bA.Minutes === 30 && bItems.length === 3 && bItems[1].CollectionType === 'SearchQuery' && bItems[2].PlaybackOrder === 'Random', `blok 30 min z 3 pozycjami (${bA.Minutes} min, ${bItems.length} poz.)`);
  await page.click('button:has-text("Pokaż podgląd")');
  await page.waitForSelector('#blk-preview table');
  check((await page.$$('#blk-preview tbody tr')).length >= 3 && await page.isVisible('#blk-preview .daybar .seg'), 'blok: podgląd wypełnienia');
  await page.click('main .panel header button:has-text("Kopiuj")');
  await page.fill('#copy-name', blkB);
  await rerender(() => page.click('#dlg-buttons button:has-text("Kopiuj")'));
  const bB = (await api('GetAllBlocks')).result.find((b) => b.Name === blkB);
  await shot('r6-blok');
  check(bB && bB.Minutes === 30 && (await api('GetBlockItems', { BlockId: bB.Id })).result.length === 3, 'blok skopiowany z pozycjami');

  // szablon dnia z dwoma blokami; godziny w czasie kontenera legacy (UTC – stack.sh nie ustawia TZ), tuż po teraz
  const nowUtc = new Date();
  let s0 = Math.ceil((nowUtc.getUTCHours() * 60 + nowUtc.getUTCMinutes() + 10) / 5) * 5;
  if (s0 > 1440 - 60) s0 = 0;
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const tgName = r6 + ' szablony', tplName = r6 + ' dzień';
  await rerender(() => page.click('.page-tabs button:has-text("Szablony dnia")'));
  await page.click('button:has-text("+ Grupa")');
  await page.fill('#tg-name', tgName);
  await rerender(() => page.click('#dlg-buttons button:has-text("Załóż")'));
  await rerender(() => page.click('text=+ Nowy szablon'));
  await page.selectOption('#tpl-TemplateGroupId', { label: tgName });
  await page.fill('#tpl-Name', tplName);
  await page.click('button:has-text("Załóż szablon")');
  await page.waitForSelector(`td:text-is("${tplName}")`);
  await rerender(() => page.click(`td:text-is("${tplName}")`));
  for (const [b, m] of [[blkA, s0], [blkB, s0 + 30]]) {
    await page.click('text=+ Dodaj blok');
    await page.selectOption('#ti-BlockId', { label: `${bgName} / ${b} (30 min)` });
    await page.fill('#ti-StartTime', hhmm(m));
    await page.click('.items-side button:has-text("Zastosuj")');
  }
  check((await page.$$('#tpl-bar .seg')).length === 2, 'szablon: dwa bloki na osi doby');
  await rerender(() => page.click('main .panel header button:has-text("Zapisz")'));
  const tpl = (await api('GetAllTemplates')).result.find((t) => t.Name === tplName);
  const tItems = (await api('GetTemplateItems', { TemplateId: tpl.Id })).result;
  check(tItems.length === 2 && tItems.some((i) => i.BlockId === bA.Id) && tItems.some((i) => i.BlockId === bB.Id), `szablon dnia z dwoma blokami (od ${hhmm(s0)} UTC)`);
  // nakładanie bloków – legacy odrzuca, panel pokazuje błąd
  await page.click('text=+ Dodaj blok');
  await page.fill('#ti-StartTime', hhmm(s0 + 10));
  await page.click('.items-side button:has-text("Zastosuj")');
  await shot('r6-szablon');
  check((await page.$$('#tpl-bar .seg.bad')).length >= 1, 'szablon: nakładanie zaznaczone na czerwono');
  await page.click('main .panel header button:has-text("Zapisz")');
  await page.waitForSelector('#toast.bad');
  check((await api('GetTemplateItems', { TemplateId: tpl.Id })).result.length === 2, 'szablon: nakładanie odrzucone przez legacy');

  // deco z przerwą (playlista na początku bloku) i bez znaku wodnego
  const brkGroup = r6 + ' przerwy', brkName = r6 + ' reklamy';
  await api('CreatePlaylistGroup', { Name: brkGroup });
  const brkGid = (await api('GetAllPlaylistGroups')).result.find((g) => g.Name === brkGroup).Id;
  const brkPl = (await api('CreatePlaylist', { PlaylistGroupId: brkGid, Name: brkName })).result;
  const dgName = r6 + ' deco', decoName = r6 + ' oprawa';
  await page.goto(`${BASE}/#deco`);
  await page.waitForSelector('main[data-view="deco"]');
  await rerender(() => page.click('.page-tabs button:has-text("Deco")'));
  await page.click('button:has-text("+ Grupa")');
  await page.fill('#dg-name', dgName);
  await rerender(() => page.click('#dlg-buttons button:has-text("Załóż")'));
  await rerender(() => page.click('text=+ Nowe deco'));
  await page.selectOption('#deco-DecoGroupId', { label: dgName });
  await page.fill('#deco-Name', decoName);
  await page.click('button:has-text("Załóż deco")');
  await page.waitForSelector(`td:text-is("${decoName}")`);
  await rerender(() => page.click(`td:text-is("${decoName}")`));
  await page.selectOption('#deco-WatermarkMode', 'Disable');
  check(!(await page.isVisible('#deco-breaks')), 'deco: treść przerw ukryta przy „dziedzicz”');
  await page.selectOption('#deco-BreakContentMode', 'Override');
  await page.click('#deco-breaks button:has-text("+ Dodaj treść przerwy")');
  await page.click(`#brk-cp .picks button:has-text("${brkName}")`);
  await page.click('#deco-breaks .items-side button:has-text("Zastosuj")');
  await page.selectOption('#deco-DeadAirFallbackMode', 'Override');
  await page.selectOption('#dair-cp-kind', 'SmartCollection');
  await page.click('#dair-cp .picks button:has-text("Archiwum INFO24")');
  await rerender(() => page.click('main .panel header button:has-text("Zapisz")'));
  const decoId = (await api('GetDecosByDecoGroupId', { DecoGroupId: (await api('GetAllDecoGroups')).result.find((g) => g.Name === dgName).Id })).result[0]?.Id;
  const decoRow = (await api('GetDecoById', { DecoId: decoId })).result;
  check(decoRow && decoRow.WatermarkMode === 'Disable' && decoRow.BreakContentMode === 'Override' && decoRow.BreakContent.length === 1 && decoRow.BreakContent[0].Playlist?.Id === brkPl.Id
    && decoRow.DeadAirFallbackMode === 'Override' && decoRow.DeadAirFallbackSmartCollection?.Name === 'Archiwum INFO24', 'deco z przerwą (playlista) i martwym powietrzem zapisane');
  await rerender(() => page.click(`td:text-is("${decoName}")`));
  check(/Archiwum INFO24/.test(await page.textContent('#dair-cp .picked')) && (await page.$$('#deco-breaks tbody tr')).length === 1, 'deco: po ponownym otwarciu treść z nazwą');
  await shot('r6-deco');
  await rerender(() => page.click('main .panel header button:has-text("Zapisz")'));
  const deco2 = (await api('GetDecoById', { DecoId: decoId })).result;
  check(deco2.BreakContent[0]?.Playlist?.Id === brkPl.Id && deco2.DeadAirFallbackSmartCollection?.Name === 'Archiwum INFO24', 'deco: ponowny zapis nie gubi treści przerw i martwego powietrza');

  // szablon deco: deco na całą dobę
  const dtgName = r6 + ' szablony deco', dtName = r6 + ' doba';
  await rerender(() => page.click('.page-tabs button:has-text("Szablony deco")'));
  await page.click('button:has-text("+ Grupa")');
  await page.fill('#dtg-name', dtgName);
  await rerender(() => page.click('#dlg-buttons button:has-text("Załóż")'));
  await rerender(() => page.click('text=+ Nowy szablon deco'));
  await page.selectOption('#dt-DecoTemplateGroupId', { label: dtgName });
  await page.fill('#dt-Name', dtName);
  await page.click('button:has-text("Załóż szablon")');
  await page.waitForSelector(`td:text-is("${dtName}")`);
  await rerender(() => page.click(`td:text-is("${dtName}")`));
  await page.click('text=+ Dodaj deco');
  await page.selectOption('#dti-DecoId', { label: `${dgName} / ${decoName}` });
  await page.fill('#dti-StartTime', '00:00');
  await page.fill('#dti-EndTime', '23:59');
  await page.click('.items-side button:has-text("Zastosuj")');
  await rerender(() => page.click('main .panel header button:has-text("Zapisz")'));
  const dt = (await api('GetDecoTemplatesByDecoTemplateGroupId', { DecoTemplateGroupId: (await api('GetAllDecoTemplateGroups')).result.find((g) => g.Name === dtgName).Id })).result[0];
  check(dt && (await api('GetDecoTemplateItems', { DecoTemplateId: dt.Id })).result.length === 1, 'szablon deco z jednym deco');

  // playout blokowy: szablon dnia na cały tydzień, szablon deco, deco domyślne; przebudowa i EPG
  const bCh = String(Math.max(...(await api('GetAllChannels', { ShowDisabled: true })).result.map((c) => parseFloat(c.Number) || 0)) + 1);
  const bChName = r6 + ' kanał blokowy';
  await api('CreateChannel', { Name: bChName, Number: bCh, Group: 'Test', FFmpegProfileId: profiles[0].Id, Logo: { Path: '', ContentType: '' }, StreamingEngine: 'Next', StreamingMode: 'HttpLiveStreamingSegmenter', PlayoutSource: 'Generated', PlayoutMode: 'Continuous', IsEnabled: true, ShowInEpg: true });
  await page.goto(`${BASE}/#playouty`);
  await page.waitForSelector('main[data-view="playouty"]');
  await rerender(() => page.click('text=+ Nowy playout'));
  await page.selectOption('#f-Kind', 'Block');
  await page.selectOption('#f-ChannelId', { label: `${bCh} · ${bChName}` });
  await page.click('button:has-text("Załóż playout")');
  await page.waitForSelector(`td:text-is("${bChName}")`);
  await rerender(() => page.click(`td:text-is("${bChName}")`));
  check(/brak szablonu/.test(await page.textContent('#cal-week')), 'kalendarz: pusty playout – dni bez szablonu');
  await page.click('text=+ Dodaj szablon dnia');
  await page.selectOption('#pt-TemplateId', { label: `${tgName} / ${tplName}` });
  await page.selectOption('#pt-DecoTemplateId', { label: `${dtgName} / ${dtName}` });
  await page.click('.items-side button:has-text("Zastosuj")');
  await page.selectOption('#cal-DecoId', { label: `${dgName} / ${decoName}` });
  const weekText = await page.textContent('#cal-week');
  check(weekText.split(tplName).length - 1 === 7 && (await page.$$('#cal-week .daybar:not(.thin) .seg')).length >= 14, 'kalendarz tygodnia: szablon dnia w każdym dniu, bloki na osi');
  // M7: siatka godziny × dni (domyślny widok) – bloki w każdym dniu, deco z prawej, pigułka szablonu „pon–nd”; przełącznik na paski
  check(await page.isVisible('#cal-grid') && (await page.$$('#cal-grid .gday')).length === 7 && (await page.$$('#cal-grid .gblk')).length >= 14
    && (await page.$$('#cal-grid .gdeco')).length >= 7 && (await page.textContent('#cal-tpl')).includes('pon–nd'), 'kalendarz: siatka tygodnia z blokami, deco i pigułką szablonu');
  check(/^tydzień \d+ \(/.test(await page.textContent('#cal-range')), 'kalendarz: tytuł z numerem tygodnia');
  await page.click('#cal-grid .gblk >> nth=0');
  await page.waitForFunction(() => { const t = document.querySelector('#cal-block')?.textContent || ''; return t.includes('Blok „') && !t.includes('wczytuję'); });
  check((await page.textContent('#cal-block')).includes('Pozycje'), 'kalendarz: klik w blok – szczegóły bloku z pozycjami');
  await page.click('main .panel header button:text-is("Paski")');
  check(await page.isVisible('#cal-week') && !(await page.isVisible('#cal-grid')), 'kalendarz: przełącznik Siatka → Paski');
  await page.click('main .panel header button:text-is("Siatka")');
  await rerender(() => page.click('main .panel header button:has-text("Zapisz")'));
  const bPo = (await api('GetPagedPlayouts', { Query: '', PageNum: 0, PageSize: 500 })).result.Page.find((p) => p.ChannelName === bChName);
  const pts = (await api('GetPlayoutTemplates', { PlayoutId: bPo.PlayoutId })).result;
  const defDeco = (await api('GetDecoByPlayoutId', { PlayoutId: bPo.PlayoutId })).result;
  check(pts.length === 1 && pts[0].Template.Id === tpl.Id && pts[0].DecoTemplate?.Id === dt.Id && pts[0].DaysOfWeek.length === 7 && defDeco?.Id === decoRow.Id,
    'playout blokowy: kalendarz i deco domyślne zapisane');
  await page.click('main button:has-text("Od nowa")');
  await page.click('#dlg-buttons button:has-text("Buduj od nowa")');
  let bFut = [];
  for (let i = 0; i < 30 && !bFut.length; i++) {
    await page.waitForTimeout(1000);
    bFut = (await api('GetFuturePlayoutItemsById', { PlayoutId: bPo.PlayoutId, ShowFiller: false, PageNum: 0, PageSize: 50 })).result?.Page || [];
  }
  check(bFut.length >= 2, `playout blokowy zbudowany (${bFut.length} poz.)`);
  await page.goto(`${BASE}/#epg`);
  await page.waitForSelector('main[data-view="epg"]');
  const epgRow = await page.evaluate((n) => {
    const ch = [...document.querySelectorAll('.epg .ch')].find((c) => c.textContent.includes(n));
    return ch ? ch.nextElementSibling.querySelectorAll('.p').length : -1;
  }, bChName);
  check(epgRow > 0, `pozycje playoutu blokowego w EPG (${epgRow})`);
  await page.goto(`${BASE}/#playouty`);
  await page.waitForSelector('main[data-view="playouty"]');
  await rerender(() => page.click(`td:text-is("${bChName}")`));
  // M6: „Zbudowany do” i „Przebuduj” w wierszu, kolumna „Blok” w najbliższych pozycjach
  const bRow = await page.evaluate((n) => {
    const tr = [...document.querySelectorAll('main tr')].find((r) => [...r.cells].some((c) => c.textContent === n));
    const ths = [...tr.closest('table').querySelectorAll('th')].map((t) => t.textContent);
    return { until: tr.cells[ths.indexOf('Zbudowany do')].textContent, btn: !!tr.querySelector('button') };
  }, bChName);
  check(/\d/.test(bRow.until) && bRow.btn, `playouty: „Zbudowany do” w wierszu (${bRow.until}) i przycisk przebudowy`);
  const blkCol = await page.evaluate(() => {
    const t = [...document.querySelectorAll('main .panel')].find((p) => /najbliższe pozycje/.test(p.querySelector('h2')?.textContent || ''))?.querySelector('table');
    const i = [...t.querySelectorAll('th')].map((x) => x.textContent).indexOf('Blok');
    return i < 0 ? [] : [...t.querySelectorAll('tbody tr')].map((r) => r.cells[i]?.textContent);
  });
  check(blkCol.some((b) => b === blkA || b === blkB), `playout blokowy: kolumna „Blok” z nazwą bloku (${[...new Set(blkCol)].join(', ')})`);
  await shot('r6-kalendarz');
  // K7: historia bloków playoutu blokowego (tylko odczyt): lista bloków z szablonów, tabela historii
  await page.waitForSelector('[data-history] #hist-block', { timeout: 15000 });
  const histBlocks = await page.$$eval('#hist-block option', (o) => o.map((x) => x.textContent));
  check(histBlocks.some((b) => b.includes(blkA) || b.includes(blkB)), `K7: bloki playoutu w historii (${histBlocks.join(', ')})`);
  await page.waitForSelector('[data-history] table, [data-history] .empty');
  const histBtn = await page.$('[data-history] button:text-is("Pokaż")');
  // K8: napisy osadzone z pozycji playoutu – przycisk i zadanie w tle; foldery obrazów – zapytanie przez most
  check(await page.isVisible('main .maint button:has-text("Wyodrębnij napisy")'), 'K8: „Wyodrębnij napisy” w konserwacji playoutu');
  const subQ = await api('ExtractEmbeddedSubtitles', { PlayoutId: bPo.PlayoutId });
  check(subQ.ok && subQ.queued, `K8: ExtractEmbeddedSubtitles zlecone w tle (${JSON.stringify(subQ).slice(0, 80)})`);
  const imgF = await api('GetImageFolders', { LibraryFolderId: null });
  check(imgF.ok && Array.isArray(imgF.result), 'K8: GetImageFolders przez most (foldery obrazów)');
  if (histBtn) {
    // zadanie zlecone wyżej (K8) potrafi po zakończeniu odświeżyć widok i schować szczegóły – wtedy drugie kliknięcie
    for (let i = 0; i < 3 && !(await page.isVisible('.hist-detail:not([hidden])')); i++) {
      await page.click('[data-history] button:text-is("Pokaż")');
      await page.waitForSelector('.hist-detail:not([hidden])', { timeout: 10000 }).catch(() => {});
    }
    check(/Kolejność/.test(await page.textContent('.hist-detail')), 'K7: wpis historii rozszyfrowany (DecodePlayoutHistory)');
  }

  // K26: kreator dnia w Bloki i szablony → nowe grupy, bloki legacy, szablon dnia i przypisanie w kalendarzu playoutu blokowego (sob, nd; bez przebudowy)
  const k26Name = r6 + ' K26';
  const k26Row = (n) => `.kw-row:nth-child(${n})`;
  await page.goto(`${BASE}/#bloki`);
  await page.waitForSelector('main[data-view="bloki"]');
  await rerender(() => page.click('.page-tabs button:has-text("Szablony dnia")'));
  await page.click('main .head button:has-text("Kreator dnia…")');
  await page.waitForSelector('.kw');
  check((await page.$$eval('#kw-target option', (o) => o.map((x) => x.value))).join() === 'blocks' && !(await page.isVisible('.kw-row .kw-tail')),
    'K26: kreator w Szablonach dnia – zapis do bloków i szablonu, bez wypełniacza ogona');
  await page.fill('#kw-name', k26Name);
  await page.fill(`${k26Row(1)} input[aria-label="Start bloku"]`, '6:00');
  await page.fill(`${k26Row(1)} input[aria-label="Czas bloku"]`, '12:00');
  await page.fill(`${k26Row(1)} input[aria-label="Szukaj treści"]`, 'INFO');
  await page.click(`${k26Row(1)} .picks button:has-text("Archiwum INFO24")`);
  await page.selectOption(`${k26Row(1)} select[aria-label="Kolejność"]`, 'Chronological');
  await page.click('.kw button:has-text("+ Dodaj blok")');
  await page.fill(`${k26Row(2)} input[aria-label="Czas bloku"]`, '12:00');
  await page.selectOption(`${k26Row(2)} select[aria-label="Rodzaj treści"]`, 'SearchQuery');
  await page.fill(`${k26Row(2)} input[aria-label="Tytuł wyszukiwania"]`, 'Wieczór');
  await page.fill(`${k26Row(2)} input[aria-label="Zapytanie wyszukiwania"]`, 'type:other_video');
  await page.click('#dlg-buttons button:has-text("Dalej")');
  await page.waitForFunction(() => /przechodzi przez północ/.test(document.querySelector('.kw-check')?.textContent || ''));
  check(await page.isVisible('.kw') && /Blok 2 \(18:00–06:00\) przechodzi przez północ/.test(await page.textContent('.kw-check .note.err')), 'K26: blok przez północ blokuje zapis – okno zostaje z błędem');
  await page.fill(`${k26Row(2)} input[aria-label="Czas bloku"]`, '6:00');
  await page.selectOption('#kw-playout', String(bPo.PlayoutId));
  for (const d of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) await page.uncheck(`#kw-days input[value="${d}"]`);
  await page.waitForFunction(() => !document.querySelector('.kw-check .note.err') && /Luka 00:00–06:00/.test(document.querySelector('.kw-check').textContent));
  await page.click('#dlg-buttons button:has-text("Dalej")');
  await page.waitForSelector('.kw-prev');
  const k26Prev = await page.textContent('.kw-prev');
  check((await page.$$('.kw-prev tbody tr')).length === 2 && /sob, nd jako pierwsza pozycja/.test(k26Prev) && /nie przebudowuje playoutu/.test(k26Prev),
    'K26: podgląd bloków, szablonu i przypisania w kalendarzu przed zapisem');
  await shot('k26-kreator');
  await rerender(() => page.click('#dlg-buttons button:has-text("Załóż i przypisz")'));
  await page.waitForSelector(`main .panel header h2:has-text("${k26Name}")`);
  const k26Tpl = (await api('GetAllTemplates')).result.find((t) => t.Name === k26Name);
  const k26Blocks = (await api('GetAllBlocks')).result.filter((b) => b.GroupName === k26Name).sort((a, b) => a.Name.localeCompare(b.Name));
  const k26Items = k26Tpl ? (await api('GetTemplateItems', { TemplateId: k26Tpl.Id })).result : [];
  const k26Bi = await Promise.all(k26Blocks.map(async (b) => (await api('GetBlockItems', { BlockId: b.Id })).result));
  check(k26Tpl?.GroupName === k26Name && k26Blocks.length === 2 && k26Blocks[0].Minutes === 720 && k26Blocks[1].Minutes === 360
    && k26Bi[0].length === 1 && k26Bi[0][0].CollectionType === 'SmartCollection' && k26Bi[0][0].PlaybackOrder === 'Chronological'
    && k26Bi[1][0].CollectionType === 'SearchQuery' && k26Bi[1][0].SearchQuery === 'type:other_video' && k26Bi[1][0].PlaybackOrder === 'Shuffle'
    && k26Items.length === 2 && k26Items.some((i) => i.BlockId === k26Blocks[0].Id && /06:00/.test(i.StartTime)) && k26Items.some((i) => i.BlockId === k26Blocks[1].Id && /18:00/.test(i.StartTime)),
    `K26: kreator → grupy, bloki legacy (długość, źródło, kolejność) i szablon dnia z godzinami (${JSON.stringify([k26Blocks.map((b) => [b.Name, b.Minutes]), k26Items.map((i) => [i.BlockName, i.StartTime])])})`);
  const k26Pts = (await api('GetPlayoutTemplates', { PlayoutId: bPo.PlayoutId })).result.sort((a, b) => a.Index - b.Index);
  check(k26Pts.length === 2 && k26Pts[0].Template.Id === k26Tpl?.Id && k26Pts[0].DaysOfWeek.join() === 'Saturday,Sunday' && k26Pts[1].Template.Id === tpl.Id && k26Pts[1].DecoTemplate?.Id === dt.Id,
    'K26: szablon przypisany w kalendarzu playoutu blokowego jako pierwsza pozycja (sob, nd), dotychczasowe przypisanie zostaje');
  await page.goto(`${BASE}/#playouty`);
  await page.waitForSelector('main[data-view="playouty"]');
  await rerender(() => page.click(`td:text-is("${bChName}")`));

  // sprzątanie R6 (UI: playout, szablony, deco, bloki; reszta przez API)
  await page.click('main .panel header button:has-text("Usuń")');
  await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
  await api('DeleteChannel', { ChannelId: bPo.ChannelId ?? (await api('GetAllChannels', { ShowDisabled: true })).result.find((c) => c.Name === bChName).Id });
  await page.goto(`${BASE}/#deco`);
  await page.waitForSelector('main[data-view="deco"]');
  await rerender(() => page.click(`td:text-is("${dtName}")`));
  await page.click('main .panel header button:has-text("Usuń")');
  await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
  await page.click('button:has-text("Usuń grupę…")');
  await page.selectOption('#dtg-del', { label: `${dtgName} (0 szabl.)` });
  await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
  await rerender(() => page.click('.page-tabs button:has-text("Deco")'));
  await rerender(() => page.click(`td:text-is("${decoName}")`));
  await page.click('main .panel header button:has-text("Usuń")');
  await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
  // lista może się przerysować drugi raz (odświeżenie po usunięciu) – czekamy, aż wiersz zniknie
  check(await page.waitForSelector(`td:text-is("${decoName}")`, { state: 'detached', timeout: 10000 }).then(() => true, () => false), 'deco usunięte');
  await page.click('button:has-text("Usuń grupę…")');
  await page.selectOption('#dg-del', { label: `${dgName} (0 deco)` });
  await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
  await page.goto(`${BASE}/#bloki`);
  await page.waitForSelector('main[data-view="bloki"]');
  await rerender(() => page.click(`td:text-is("${tplName}")`));
  await page.click('main .panel header button:has-text("Usuń")');
  await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
  await api('DeleteTemplateGroup', { TemplateGroupId: tpl.TemplateGroupId });
  await rerender(() => page.click('.page-tabs button:has-text("Bloki")'));
  for (const b of [blkB, blkA]) {
    await rerender(() => page.click(`td:text-is("${b}")`));
    await page.click('main .panel header button:has-text("Usuń")');
    await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
  }
  check(!(await page.$(`td:text-is("${blkA}")`)) && !(await page.$(`td:text-is("${blkB}")`)), 'bloki usunięte');
  await page.click('button:has-text("Usuń grupę…")');
  await page.selectOption('#bg-del', { label: bgName });
  await rerender(() => page.click('#dlg-buttons button:has-text("Usuń")'));
  await api('DeletePlaylistGroup', { PlaylistGroupId: brkGid });
  // sprzątanie K26 (playout z kalendarzem już usunięty): szablon, bloki, grupy
  if (k26Tpl) await api('DeleteTemplate', { TemplateId: k26Tpl.Id });
  for (const b of k26Blocks) await api('DeleteBlock', { BlockId: b.Id });
  for (const g of (await api('GetAllTemplateGroups')).result.filter((x) => x.Name === k26Name)) await api('DeleteTemplateGroup', { TemplateGroupId: g.Id });
  for (const g of (await api('GetAllBlockGroups')).result.filter((x) => x.Name === k26Name)) await api('DeleteBlockGroup', { BlockGroupId: g.Id });
  const r6left = [(await api('GetAllBlockGroups')).result, (await api('GetAllTemplateGroups')).result, (await api('GetAllDecoGroups')).result, (await api('GetAllDecoTemplateGroups')).result]
    .flat().filter((g) => g.Name.startsWith(r6));
  check(!r6left.length, 'R6: grupy posprzątane');

  // ---------- R7: ustawienia legacy, logi, konserwacja, test odtwarzania
  const tab = async (view, label) => {
    await page.goto(`${BASE}/#${view}`);
    await page.waitForSelector(`main[data-view="${view}"]`);
    if (label) await rerender(() => page.click(`.page-tabs button:has-text("${label}")`));
  };
  const saveSettings = (title) => rerender(() => page.click(`.panel:has(h2:text-is("${title}")) header button:has-text("Zapisz")`));
  await tab('ustawienia');
  // M9: sekcje ustawień jako panele obok siebie (bez zakładek)
  check((await page.$$('main [data-set]')).length >= 6 && !(await page.$('main .page-tabs')), 'ustawienia: sekcje legacy jako panele obok siebie');
  const xmlDays = Number(await page.inputValue('#s-xmltv-DaysToBuild'));
  await page.fill('#s-xmltv-DaysToBuild', '0');
  await page.click('.panel:has(h2:text-is("Przewodnik XMLTV")) header button:has-text("Zapisz")');
  await page.waitForSelector('#toast.bad');
  check(/co najmniej 1/.test(await page.textContent('#toast')), 'ustawienia: 0 dni XMLTV odrzucone przez panel (legacy tego nie sprawdza)');
  const poDays = (await api('GetPlayoutSettings')).result.DaysToBuild;
  await page.fill('#s-xmltv-DaysToBuild', String(poDays + 1));
  await page.click('.panel:has(h2:text-is("Przewodnik XMLTV")) header button:has-text("Zapisz")');
  await page.waitForFunction(() => /cannot be greater/.test(document.querySelector('#toast.bad')?.textContent || ''));
  check(true, 'ustawienia: walidacja legacy (XMLTV dłuższy niż playout) pokazana operatorowi');
  const xmlNew = xmlDays > 1 ? xmlDays - 1 : xmlDays + 1;
  await page.fill('#s-xmltv-DaysToBuild', String(xmlNew));
  await saveSettings('Przewodnik XMLTV');
  let xs = (await api('GetXmltvSettings')).result;
  check(xs.DaysToBuild === xmlNew && (await page.inputValue('#s-xmltv-DaysToBuild')) === String(xmlNew), `ustawienia: dni XMLTV ${xmlDays} → ${xs.DaysToBuild} zapisane w legacy`);
  await shot('r7-ustawienia');
  await page.fill('#s-xmltv-DaysToBuild', String(xmlDays));
  await saveSettings('Przewodnik XMLTV');
  xs = (await api('GetXmltvSettings')).result;
  check(xs.DaysToBuild === xmlDays && xs.TimeZone && xs.BlockBehavior, `ustawienia: dni XMLTV przywrócone (${xs.DaysToBuild})`);
  for (const [t, id] of [['FFmpeg i strumienie', '#s-ffmpeg-FFmpegPath'], ['Playouty', '#s-playout-DaysToBuild'], ['Skaner i HDHomeRun', '#s-skaner-TunerCount'], ['Web GUI legacy', '#s-gui-IsDarkMode']]) {
    check(!!(await page.inputValue(id)), `ustawienia: sekcja „${t}” wczytana z legacy`);
  }

  // logi: poziom Debug z panelu → „Zwolnij pamięć” (Diagnostyka) → wpis w Logach
  const logStart = Date.now() - 2000;
  await tab('ustawienia');
  await page.selectOption('#s-logi-DefaultMinimumLogLevel', 'Debug');
  await saveSettings('Poziomy logów');
  check((await api('GetLoggingSettings')).result.DefaultMinimumLogLevel === 'Debug', 'ustawienia: domyślny poziom logów = Debug');
  await tab('diagnostyka');
  check(/v\d+\./.test(await page.textContent('.panel:has(h2:text-is("Wersje i sprzęt"))')), 'diagnostyka: wersja legacy i sprzęt');
  const stack = await page.textContent('[data-stack]');
  check(/OK\s*legacy/.test(stack) && /most/.test(stack) && /kontrole legacy/.test(stack) && /CG Playout/.test(stack), `diagnostyka: „Stan” stosu na górze (${stack.slice(0, 120)})`);
  if (await page.isVisible('[data-next]')) {
    const nx = await page.textContent('[data-next]');
    check(/Wersja/.test(nx) && /(Sprzęt|sprawdzony)/.test(nx), `K5: karta „Silnik Next” (${nx.slice(0, 100)})`);
  } else check(false, 'K5: brak karty „Silnik Next” (legacy ≥ 26.12.0 w stosie testowym)');
  const hls = await page.getAttribute('#pt-hls', 'href');
  check(/\/iptv\/channel\/[^/]+\.m3u8$/.test(hls || ''), `test odtwarzania: odnośnik do strumienia (${hls})`);
  await page.click('#maint button:has-text("Zwolnij pamięć")');
  await page.click('#dlg-buttons button:has-text("Zwolnij pamięć")');
  // czeka na komunikat tej akcji (poprzedni zielony toast może jeszcze wisieć)
  check(await page.waitForFunction(() => /w tle/.test(document.querySelector('#toast.ok')?.textContent || '')).then(() => true, () => false), 'konserwacja: zadanie zlecone w tle legacy');
  // K6: po zleceniu panel czyta log legacy i pokazuje wynik w oknie (wpis albo opis braku wpisu)
  await page.waitForSelector('#dlg-title:has-text("Zwolnij pamięć – wynik")', { timeout: 30000 });
  check(await page.isVisible('.task-result'), 'K6: wynik zadania konserwacji w oknie (z logu legacy)');
  await page.click('#dlg-buttons button:has-text("Zamknij")');
  await shot('r7-diagnostyka');
  await tab('logi');
  await page.selectOption('#log-level', 'Debug');
  await page.waitForSelector('main[data-view="logi"] #log-level');
  let found = false;
  for (let i = 0; i < 10 && !found; i++) {
    await page.fill('#log-q', 'garbage collection');
    await rerender(() => page.click('.logbar button:has-text("Szukaj")'));
    const r = (await api('GetRecentLogEntries', { PageNum: 0, PageSize: 5, Filter: 'Completed garbage collection' })).result.Page;
    found = r.some((e) => Date.parse(e.Timestamp) >= logStart) && (await page.isVisible('td.log:has-text("garbage collection")'));
    if (!found) await page.waitForTimeout(1000);
  }
  check(found, 'logi: wpis po akcji z panelu (zwolnienie pamięci) widoczny w Logach');
  await shot('r7-logi');
  await tab('ustawienia');
  await page.selectOption('#s-logi-DefaultMinimumLogLevel', 'Information');
  await saveSettings('Poziomy logów');
  check((await api('GetLoggingSettings')).result.DefaultMinimumLogLevel === 'Information', 'ustawienia: poziom logów przywrócony');

  // ---------- R8: źródła zewnętrzne (Jellyfin przez atrapę serwera, Plex PIN przez podstawiony adres) ----------
  // Atrapa Jellyfin/Emby: kilka odpowiedzi API, których legacy potrzebuje do połączenia i listy bibliotek.
  const http = require('http');
  const fake = http.createServer((q, r) => {
    const u = q.url.split('?')[0];
    const b = u.endsWith('/System/Info') ? { ServerName: 'Atrapa E2E', OperatingSystem: 'Linux', Id: 'e2e' }
      : u.endsWith('/Users') ? [{ Id: 'u1', Name: 'admin', Policy: { IsAdministrator: true } }]
        : u.endsWith('/Library/VirtualFolders') ? [{ Name: 'Filmy E2E', CollectionType: 'movies', ItemId: 'lib1', Locations: ['/media/filmy'] }]
          : { Items: [], TotalRecordCount: 0 };
    r.writeHead(200, { 'Content-Type': 'application/json' });
    r.end(JSON.stringify(b));
  });
  await new Promise((ok) => fake.listen(18096, '0.0.0.0', ok));
  // legacy (w kontenerze) widzi gospodarza pod bramą sieci Dockera
  let gw = process.env.E2E_FAKE_HOST;
  if (!gw) {
    try { gw = require('child_process').execSync("docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}'").toString().trim(); } catch { gw = '172.17.0.1'; }
  }
  const FAKE = `http://${gw}:18096`;
  const KEY = 'e2e-tajny-klucz-' + Date.now().toString(36);
  for (const K of ['Jellyfin', 'Emby']) await api(`Disconnect${K}`);
  await tab('zrodla', 'Jellyfin');
  check(await page.isVisible('#src-Jellyfin-apikey[type="password"]'), 'źródła: klucz API w polu hasła');
  await page.fill('#src-Jellyfin-address', 'jellyfin:8096');
  await page.fill('#src-Jellyfin-apikey', KEY);
  await page.click('button:text-is("Połącz")');
  await page.waitForSelector('#toast.bad');
  check(/http:\/\//.test(await page.textContent('#toast')), 'źródła: adres bez http:// odrzucony przez panel');
  await page.fill('#src-Jellyfin-address', 'http://127.0.0.1:1');
  await page.click('button:text-is("Połącz")');
  await page.waitForFunction(() => /nie połączył/.test(document.querySelector('#toast.bad')?.textContent || ''));
  check(true, 'źródła: błąd połączenia z legacy pokazany operatorowi');
  check((await api('GetAllJellyfinMediaSources')).result.length === 0, 'źródła: nieudane połączenie nic nie zapisało');
  await page.fill('#src-Jellyfin-address', FAKE);
  await page.fill('#src-Jellyfin-apikey', KEY);
  await page.click('button:text-is("Połącz")');
  await page.waitForSelector('[data-source^="Jellyfin-"]', { timeout: 20000 });
  check(true, `źródła: połączono z atrapą Jellyfin (${FAKE})`);
  const sec = (await api('GetJellyfinSecrets')).result;
  check(sec.ApiKey === '********' && sec.Address === FAKE, 'źródła: klucz API zamaskowany przez serwer panelu (tylko zapis)');
  check(!(await page.content()).includes(KEY) && (await page.inputValue('#src-Jellyfin-apikey')) === '', 'źródła: klucz nie wraca do przeglądarki');
  const jsrc = (await api('GetAllJellyfinMediaSources')).result[0];
  for (let i = 0; i < 10 && !(await page.isVisible('label:has-text("Filmy E2E")')); i++) {
    await page.waitForTimeout(1000);
    await rerender(() => page.click('.page-tabs button:has-text("Jellyfin")'));
  }
  await page.check(`[data-source="Jellyfin-${jsrc.Id}"] input[aria-label="Synchronizuj Filmy E2E"]`);
  await rerender(() => page.click('button:has-text("Zapisz wybór bibliotek")'));
  const jl = (await api('GetJellyfinLibrariesBySourceId', { JellyfinMediaSourceId: jsrc.Id })).result;
  check(jl.length === 1 && jl[0].ShouldSyncItems === true, 'źródła: biblioteka Jellyfin włączona do synchronizacji');
  // głęboka synchronizacja (dawna LUKI #19) i blokada biblioteki: po skanie blokada schodzi
  const jscan = () => page.evaluate(async (i) => (await (await fetch('/api/scans/' + i)).json()).result.libraries[i].running, jl[0].Id);
  const scanIdle = async () => { for (let i = 0; i < 40 && (await jscan()); i++) await page.waitForTimeout(500); return !(await jscan()); };
  check(await scanIdle(), 'źródła: synchronizacja po włączeniu biblioteki skończona, blokada zdjęta');
  await rerender(() => page.click('.page-tabs button:has-text("Jellyfin")'));
  const deep = page.waitForRequest((r) => /ForceSynchronizeJellyfinLibraryById$/.test(r.url()));
  await page.click(`[data-source="Jellyfin-${jsrc.Id}"] button:has-text("Głęboko…")`);
  await page.click('#dlg-buttons button:has-text("Synchronizuj głęboko")');
  check(JSON.parse((await deep).postData()).DeepScan === true && await scanIdle(), 'źródła: głęboka synchronizacja biblioteki (DeepScan)');
  // widok może się jeszcze przerysować po zapisie bibliotek – klik ponawiany, aż wiersz się pojawi
  const addPath = `[data-source="Jellyfin-${jsrc.Id}"] button:has-text("+ Dodaj zamianę")`;
  for (let i = 0; i < 10 && !(await page.isVisible('input[aria-label="Ścieżka w Jellyfin 1"]')); i++) {
    await page.click(addPath, { timeout: 5000 }).catch(() => {});
    await page.waitForSelector('input[aria-label="Ścieżka w Jellyfin 1"]', { timeout: 2000 }).catch(() => {});
  }
  await page.fill('input[aria-label="Ścieżka w Jellyfin 1"]', '/media/filmy');
  await page.fill('input[aria-label="Ścieżka w legacy 1"]', '/config/media/filmy');
  await rerender(() => page.click('button:has-text("Zapisz zamiany ścieżek")'));
  const pr = (await api('GetJellyfinPathReplacementsBySourceId', { JellyfinMediaSourceId: jsrc.Id })).result;
  check(pr.length === 1 && pr[0].JellyfinPath === '/media/filmy' && pr[0].LocalPath === '/config/media/filmy', 'źródła: zamiana ścieżki zapisana');
  check(await page.inputValue('input[aria-label="Ścieżka w legacy 1"]') === '/config/media/filmy', 'źródła: zamiana ścieżki po ponownym otwarciu');
  await shot('r8-jellyfin');
  await page.click('button:has-text("Rozłącz Jellyfin")');
  await rerender(() => page.click('#dlg-buttons button:has-text("Rozłącz")'));
  check((await api('GetAllJellyfinMediaSources')).result.length === 0 && !(await page.isVisible('[data-source^="Jellyfin-"]')), 'źródła: Jellyfin rozłączony (z potwierdzeniem)');
  fake.close();

  // Plex: PIN – legacy daje adres app.plex.tv; w teście podstawiony, żeby nie zależeć od plex.tv
  await tab('zrodla', 'Plex');
  check(!(await page.isVisible('button:has-text("Wyloguj z Plex")')), 'Plex: bez serwerów nie ma „Wyloguj”');
  check(/niezalogowane/.test(await page.textContent('main .panel header')), 'Plex: stan konta z legacy (dawna LUKI #12)');
  const PIN = 'https://app.plex.tv/auth#?clientID=e2e&code=e2e-pin';
  await page.route('**/api/cmd/StartPlexPinFlow', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, result: PIN }) }));
  await page.evaluate(() => { window.open = (u) => { window.__opened = u; return null; }; });
  await rerender(() => page.click('button:has-text("Zaloguj do Plex")'));
  check(await page.evaluate(() => window.__opened) === PIN && await page.getAttribute('#plex-pin a', 'href') === PIN, 'Plex: logowanie PIN otwiera stronę Plex i pokazuje odnośnik');
  await shot('r8-plex');
  await page.unroute('**/api/cmd/StartPlexPinFlow');
  await tab('zrodla', 'Strumienie zdalne');
  check(/is_live/.test(await page.textContent('main pre')), 'strumienie zdalne: przykład pliku .yml');
  await shot('r8-strumienie');
  await tab('antena');


  // ---------- R9: grafika VizRS i sloty na żywo (atrapa CG Playout) ----------
  await page.goto(`${BASE}/#grafika`);
  await page.waitForSelector('main[data-view="grafika"] [data-cg-sessions]');
  check(await page.textContent('[data-cg-sessions]') === '1', 'grafika: stan CG Playout (sesje elementu VizRS)');
  await page.waitForSelector('[data-cg-pages] td:has-text("Belka tytułowa")');
  check(true, 'grafika: strony VizRS kanału 24 z /etv/pages');
  // kiedy strona wchodzi: czas z Trio, reguła CG z TAKE strony, element legacy (przypisania na żądanie)
  const when = (n) => page.textContent(`[data-cg-when] tr:has(td:text-is("${n}"))`);
  check(/wchodzi 60 s przed końcem audycji \(EPG\), schodzi 5 s przed końcem/.test(await when('1001')), 'grafika: czas strony z Trio (⏱ kanał) w tabeli „kiedy strona wchodzi”');
  check(/start pozycji · wszystkie kanały/.test(await when('4001')) && /reguła CG/.test(await when('4001')), 'grafika: reguła CG Playout z TAKE 4001 przy stronie 4001');
  check(/nie wchodzi sama/.test(await when('3001')), 'grafika: strona bez reguły i elementu – „nie wchodzi sama”');
  // przycisk odświeża tylko tabelę stron (nie cały widok) – czekamy na jej nową wersję
  await page.click('[data-cg-when] button:has-text("Sprawdź przypisania")');
  await page.waitForSelector('[data-cg-when] button:has-text("Sprawdź przypisania ponownie")', { timeout: 30000 }).catch(() => {});
  check(await page.isVisible('[data-cg-when] button:has-text("Sprawdź przypisania ponownie")'), 'grafika: przypisania elementów w ramówce sprawdzone (harmonogramy, bloki, deco)');
  // kolekcja audycji LIVE (nazwa z CG /api/live/shows) – prowadzi ją ekran Audycje LIVE, panel nie pozwala jej zmienić
  const liveSc = (await api('CreateSmartCollection', { Name: 'LIVE · Poranek na żywo', Query: 'type:remote_stream' })).result;
  const liveScId = liveSc?.Id ?? liveSc?.SmartCollectionId;
  await page.goto(`${BASE}/#kolekcje`);
  await page.waitForSelector('main[data-view="kolekcje"]');
  await rerender(() => page.click('.page-tabs button:has-text("Inteligentne")'));
  await rerender(() => page.click('main table tr:has-text("LIVE · Poranek na żywo")'));
  check(await page.isVisible('[data-cg-managed]') && !(await page.isVisible('main .panel header button:has-text("Usuń")'))
    && /audycja LIVE/.test(await page.textContent('main table tr:has-text("LIVE · Poranek na żywo")')),
    'kolekcje: kolekcja audycji LIVE oznaczona „audycja LIVE”, bez Zapisz/Usuń');
  await rerender(() => page.click('button:has-text("+ Nowa inteligentna")'));
  await page.fill('#sc-Name', 'LIVE · ręczna');
  await page.fill('#sc-Query', 'type:remote_stream');
  await page.click('button:has-text("Załóż kolekcję")');
  check(/zarezerwowane/.test(await page.textContent('#toast')), 'kolekcje: nazwa „LIVE · …” zarezerwowana dla audycji LIVE');
  if (liveScId) await api('DeleteSmartCollection', { SmartCollectionId: liveScId });
  await page.goto(`${BASE}/#grafika`);
  await page.waitForSelector('main[data-view="grafika"] [data-cg-sessions]');
  // VizRS CG System: podgląd /output z tokenem wyjścia i anteną kanału (bus=ch-N), Trio z ?channel=N
  const vizrsBus = async () => {
    const f = await (await page.waitForSelector('iframe[data-vizrs-output]')).contentFrame();
    return (await f.waitForSelector('body[data-bus]')).getAttribute('data-bus');
  };
  const vsrc = await page.getAttribute('iframe[data-vizrs-output]', 'src');
  check(vsrc === 'http://127.0.0.1:18700/output?token=e2e-vizrs-output&bus=ch-24' && await vizrsBus() === 'ch-24',
    `grafika: podgląd VizRS – host panelu, token wyjścia, antena kanału 24 (${vsrc})`);
  check(await page.getAttribute('main .panel a[data-trio]', 'href') === 'http://127.0.0.1:18700/trio?channel=24', 'grafika: odnośnik do Trio na antenę kanału');
  check(!vizrsSeen.some((u) => /\/trio/.test(u)) && !(await page.content()).includes(CG_TOKEN), 'grafika: Trio bez tokenu operatora, token CG nie trafia do strony');
  check(await page.isVisible('button:has-text("Wczytaj pliki elementów")'), 'grafika: przycisk RefreshGraphicsElements (komenda na liście mostu)');
  await rerender(() => page.click('button:has-text("Wczytaj pliki elementów")'));
  check(/wczytał/.test(await page.textContent('#toast')), 'grafika: RefreshGraphicsElements wykonane w legacy');
  // Na antenie: emisja kanału (sesje legacy przez most) i cała grafika (CG Playout /api/live/graphics/off|on)
  await page.goto(`${BASE}/#antena`);
  await page.waitForSelector('main[data-view="antena"] [data-graphics] button');
  check(/emisja/.test(await page.textContent('main .cols')), 'antena: stan emisji kanału (sesje legacy)');
  const ses = await page.evaluate(() => fetch('/api/sessions').then((r) => r.json()));
  check(ses.ok && Array.isArray(ses.result), `antena: GET /api/sessions przez most (${JSON.stringify(ses).slice(0, 120)})`);
  await page.click('[data-graphics] button:has-text("Zdejmij grafikę")');
  await page.click('#dlg-buttons button:has-text("Zdejmij grafikę")');
  await page.waitForSelector('[data-graphics] button:has-text("Przywróć grafikę")');
  check(CG.graphicsOff === true && /GRAFIKA ZDJĘTA/.test(await page.textContent('[data-graphics]')), 'antena: Zdejmij grafikę → CG Playout graphics/off');
  await page.click('[data-graphics] button:has-text("Przywróć grafikę")');
  await page.waitForSelector('[data-graphics] button:has-text("Zdejmij grafikę")');
  check(CG.graphicsOff === false, 'antena: Przywróć grafikę → CG Playout graphics/on');
  // K12: warstwy VizRS na antenie (layers z /api/live/state); K13: TAKE / OUT przez pośrednika
  const card24 = '.panel:has(h2:text-is("24 · INFO24"))';
  await page.waitForSelector(`${card24} [data-layers]`);
  check(/W10 · Belka tytułowa/.test(await page.textContent(`${card24} [data-layers]`)), 'K12: pigułka warstwy VizRS w karcie kanału');
  await page.click(`${card24} [data-layers] button:has-text("Wprowadź stronę")`);
  await page.selectOption('#qt-page', '3001');
  await page.click('#dlg-buttons button:has-text("TAKE")');
  await page.waitForFunction(() => /W30/.test(document.querySelector('.panel [data-layers]')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
  check(cgActions.some((x) => /^take \{"page":"3001"\}/.test(x)), 'K13: TAKE strony przez pośrednika CG');
  await page.click(`${card24} [data-layer="10"] button:has-text("Zdejmij")`);
  await page.waitForFunction(() => !document.querySelector('[data-layer="10"]'), null, { timeout: 15000 }).catch(() => {});
  check(cgActions.some((x) => /^out \{"layer":10\}/.test(x)) && !CG.layers.some((l) => l.layer === 10), 'K13: OUT warstwy 10');
  // K14: dziennik emisji – wpisy z CG Playout (także TAKE/OUT z panelu)
  await tab('asrun');
  await page.waitForSelector('[data-asrun] table');
  const asr = await page.textContent('[data-asrun]');
  check(/start pozycji/.test(asr) && /TAKE strony/.test(asr) && /OUT strony/.test(asr), 'K14: dziennik emisji z CG Playout');
  // logi emisji obok dziennika: live ingest osobno, potem wszystko na jednej osi czasu z kolumną Źródło
  await page.selectOption('#asrun-src', 'ingest');
  await page.waitForFunction(() => /publisher gone/.test(document.querySelector('[data-asrun]')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
  const ing = await page.textContent('[data-asrun]');
  check(/publisher gone/.test(ing) && /uwaga/.test(ing) && !/start pozycji/.test(ing), 'dziennik emisji: logi odbiorników live ingest');
  await page.selectOption('#asrun-level', 'warn');
  check(!/publisher on/.test(await page.textContent('[data-asrun]')), 'dziennik emisji: próg poziomu');
  await page.selectOption('#asrun-level', 'info');
  await page.selectOption('#asrun-src', 'all');
  await page.waitForFunction(() => /behind the clock/.test(document.querySelector('[data-asrun]')?.textContent || ''), null, { timeout: 15000 }).catch(() => {});
  const all = await page.textContent('[data-asrun]');
  check(/Źródło/.test(all) && /live ingest/.test(all) && /przejęcia/.test(all) && /VizRS CG/.test(all) && /antena/.test(all), 'dziennik emisji: wszystkie źródła na jednej osi czasu');
  await page.selectOption('#asrun-src', 'asrun');
  // K17: reguły alarmów (czysta funkcja w przeglądarce)
  const al = await page.evaluate(async () => {
    const { computeAlarms } = await import('/alarms.js');
    const now = Date.now(), iso = (t) => new Date(t).toISOString();
    const items = new Map([['24', [{ Title: 'A', Start: iso(now - 60e3), Finish: iso(now + 120e3) }, { Title: 'B', Start: iso(now + 300e3), Finish: iso(now + 3600e3) }]]]);
    return computeAlarms({ now, channels: [{ Number: '24', Name: 'INFO24' }], playouts: new Map([['24', { PlayoutId: 1 }]]), items, sessions: [],
      cg: { channels: [{ number: '24', name: 'INFO24', source: { live: false }, next_live: { start: now + 120e3, title: 'Studio' },
        window: { id: '0000000000000001', title: 'Pilne', start: now - 90e3, end: now + 600e3, active: true } }], settings: { graphics_off: true, graphics_off_since: now - 600e3 } } }).map((a) => a.key.split('-')[0]);
  });
  check(['gap', 'live', 'stopped', 'graphics', 'window'].every((k) => al.includes(k)), `K17: alarmy – dziura za 15 min, LIVE bez sygnału, emisja zatrzymana, grafika zdjęta, K23 okno nagłej emisji bez sygnału (${al.join(', ')})`);
  await tab('antena');
  // poza stroną (page.request – te same ciasteczka): odrzucone 404 nie trafia do konsoli przeglądarki
  const badSes = (await page.request.post(`${BASE}/api/session/24/kill`, { headers: { 'X-VizRS-Live': '1' } })).status();
  check(badSes === 404, 'antena: sesja – tylko start, stop, restart');

  // znak wodny legacy do wyboru na przejęcie przez live ingest (live_watermark) – usuwany po wejściach studia
  const liveMark = await api('CreateWatermark', { Name: 'E2E NA ŻYWO ' + tag, Image: { Path: '', ContentType: '' }, Mode: 'Permanent', ImageSource: 'ChannelLogo',
    Location: 'TopRight', Size: 'Scaled', Width: 15, HorizontalMargin: 5, VerticalMargin: 5, FrequencyMinutes: 15, DurationSeconds: 15, Opacity: 100,
    PlaceWithinSourceContent: false, OpacityExpression: '', ZIndex: 0 });
  const liveMarkId = liveMark.result?.WatermarkId;
  check(Number.isInteger(liveMarkId), `znak wodny do testu przejęcia założony (${JSON.stringify(liveMark).slice(0, 200)})`);
  // reguły grafiki (CG Playout GET/PUT /api/live/graphics) – z powrotem na ekranie Grafika kanału
  await page.goto(`${BASE}/#grafika`);
  await page.waitForSelector('[data-rules] #gr-on_clip');
  // edytor komend jako wybór grafik: TAKE 4001 headline={title} = krok „Wprowadź”, strona 4001 · Pasek z show, pole headline
  const ed = '[data-cmd-editor="gr-on_clip"]';
  check(await page.inputValue('#gr-on_clip') === 'cmd' && await page.inputValue(`${ed} .ce-act`) === 'TAKE' && /4001\s*Pasek/.test(await page.textContent(`${ed} .ce-page`))
    && await page.inputValue(`${ed} .ce-key`) === 'headline' && await page.inputValue(`${ed} .ce-val`) === '{title}' && await page.inputValue('#gr-c0-on_end') === 'off',
    'reguły grafiki: odczyt z CG Playout jako wybór grafik (strona z show, pole, „wyłączone”)');
  const rt = await page.evaluate(async () => {
    const m = await import('/cmdedit.js');
    return ['TAKE 1406 {"programs":"{next_title}\\n{next2_title}"}', 'OUT 1001,3001', '# komentarz', 'TAKE@2 7', 'UPDATE 1405 next=Teraz|x=a=b']
      .map((l) => [l, m.lineOf(m.parseLine(l)), m.parseLine(l).act]);
  });
  check(rt.every(([a, b]) => a === b) && rt[0][2] === 'TAKE' && rt[1][2] === 'OUT' && rt[2][2] === 'raw' && rt[3][2] === 'raw' && rt[4][2] === 'UPDATE',
    'edytor komend: odczyt i zapis bez zmian (pola JSON, kilka stron, komentarz, @N jako komenda tekstowa)');
  const se1 = await page.evaluate(async () => {
    const { shortError } = await import('/core.js');
    return [shortError("Legacy: System.ArgumentOutOfRangeException: out of range. (Parameter 'mediaItem') at ErsatzTV.Core.Extensions.MediaItemExtensions.GetHeadVersion(MediaItem mediaItem) in /source/x.cs:line 94"),
      shortError('need at least 5 items')];
  });
  check(se1[0] === "Legacy: System.ArgumentOutOfRangeException: out of range. (Parameter 'mediaItem')" && se1[1] === 'need at least 5 items', 'komunikaty: stos wywołań .NET legacy obcięty, zwykły tekst bez zmian');
  // M8: streszczenie „Kiedy / Co / Ile” – po polsku (akcja, strona, pola); klik w wiersz → edytor
  const sum = await page.textContent('[data-rules-summary]');
  check(/start pozycji/.test(sum) && /Wprowadź 4001 · Pasek/.test(sum) && sum.includes('headline = {title}') && /OUT – grafika schodzi/.test(sum) && /kanał 24/.test(sum) && /wyłączone/.test(sum),
    'reguły grafiki: tabela Kiedy / Co / Ile z regułą globalną, reklamą i regułą kanału');
  await page.click('[data-rules-summary] tr:has-text("Wprowadź 4001")');
  check(await page.evaluate(() => document.activeElement?.id) === 'gr-on_clip', 'reguły grafiki: klik w wiersz streszczenia przenosi do edytora');
  // on_end: strona 1001 z listy show, pole programs z symbolem {next_title} z listy symboli
  const ee = '[data-cmd-editor="gr-on_end"]';
  await page.selectOption('#gr-on_end', 'cmd');
  await page.selectOption(`${ee} .ce-pick`, '1001');
  await page.click(`${ee} .ce-addf`);
  await page.fill(`${ee} .ce-key`, 'programs');
  await page.selectOption(`${ee} .ce-sym`, '{next_title}');
  check(await page.textContent(`${ee} .ce-prev`) === 'TAKE 1001 programs={next_title}', 'reguły grafiki: komenda z wybranej strony i symbolu ramówki');
  await page.fill('#gr-end_seconds', '45');
  await page.click('button:has-text("+ Reguła audycji")');
  await page.fill('input[aria-label="Audycja (regex tytułu) 1"]', '(');
  await page.click('button:has-text("Zapisz reguły grafiki")');
  await page.waitForSelector('#toast.bad');
  check(/odrzucił reguły.*regular expression/.test(await page.textContent('#toast')) && CG.graphics.source === 'config', 'reguły grafiki: błąd walidacji CG Playout pokazany, nic nie zapisane');
  await page.fill('input[aria-label="Audycja (regex tytułu) 1"]', '^Wiadomo');
  // reguła audycji: krok bez strony zatrzymuje zapis; tryb „Tekst” ↔ lista grafik
  const se = '[data-cmd-editor="gr-s0-on_clip"]';
  await page.selectOption('#gr-s0-on_clip', 'cmd');
  await page.click('button:has-text("Zapisz reguły grafiki")');
  await page.waitForFunction(() => /nie ma wybranej strony/.test(document.getElementById('toast').textContent));
  check(CG.graphics.source === 'config', 'reguły grafiki: krok „Wprowadź” bez strony zatrzymuje zapis');
  await page.click(`${se} .ce-text`);
  await page.fill(`${se} textarea`, 'TAKE 1001 headline={title}');
  await page.click(`${se} .ce-text`);
  check(/1001\s*Belka tytułowa/.test(await page.textContent(`${se} .ce-page`)), 'reguły grafiki: komendy wpisane w trybie „Tekst” wracają jako lista grafik');
  // reguła kanału: grafika na przejęcie przez live ingest (on_live – tylko per kanał, CG Playout z „on_live” w features)
  const le = '[data-cmd-editor="gr-c0-on_live"]';
  check(await page.inputValue('#gr-c0-on_live') === 'off' && !(await page.$('#gr-on_live')), 'reguły grafiki: on_live tylko w regule kanału, domyślnie nic');
  await page.$eval('#gr-c0-on_live', (el) => { el.closest('details').open = true; }); // karta reguły kanału jest zwinięta
  await page.selectOption('#gr-c0-on_live', 'cmd');
  await page.click(`${le} .ce-text`);
  await page.fill(`${le} textarea`, 'TAKE 7510');
  await page.click(`${le} .ce-text`);
  // znak wodny ErsatzTV na przejęcie (CG Playout z „live_watermark”): wybór z znaków wodnych legacy
  const wmBox = '#gr-c0-live_watermark-ids';
  const wmChoice = await page.$eval(`${wmBox} input[type=checkbox]`, (c) => c.value).catch(() => null);
  check(wmChoice != null, 'reguły grafiki: znak wodny ErsatzTV na przejęcie w regule kanału (lista znaków legacy)');
  if (wmChoice != null) await page.check(`${wmBox} input[value="${wmChoice}"]`);
  await rerender(() => page.click('button:has-text("Zapisz reguły grafiki")'));
  const gr = CG.graphics.rules;
  check(gr.channels['24'].live_watermark === wmChoice && !('live_watermark' in gr), `reguły grafiki: znak wodny na przejęcie zapisany w regule kanału (${gr.channels['24'].live_watermark})`);
  check(gr.channels['24'].on_live === 'TAKE 7510' && !('on_live' in gr), 'reguły grafiki: logo na przejęcie live zapisane w regule kanału');
  check(/przejęcie przez live ingest/.test(await page.textContent('[data-rules-summary]')), 'reguły grafiki: przejęcie live w tabeli Kiedy / Co / Ile');
  check(gr.on_clip === 'TAKE 4001 headline={title}' && gr.on_end === 'TAKE 1001 programs={next_title}' && gr.end_seconds === 45 && gr.shows.length === 1 && gr.shows[0].show_title === '^Wiadomo'
    && gr.shows[0].on_clip === 'TAKE 1001 headline={title}' && !('on_end' in gr.shows[0]),
    'reguły grafiki: zapis globalnych i reguły audycji (jak globalnie = pole pominięte)');
  check(gr.channels['24'].on_end === '' && gr.channels['24'].shows?.[0]?.on_clip === 'TAKE 9', 'reguły grafiki: reguła kanału zachowana („-”, reguły audycji kanału bez zmian)');
  check(await page.isVisible('[data-rules] >> xpath=.. >> text=z panelu') || /z panelu/.test(await page.textContent('main')), 'reguły grafiki: źródło „z panelu” po zapisie');
  await shot('r9-grafika');

  await page.goto(`${BASE}/#live`);
  await page.waitForSelector('main[data-view="live"] [data-live-channel="24"]');
  await page.click('[data-live-channel="24"] details.how summary');
  // jak nadawać: serwer i klucz RTMP (klucz ukryty, „Pokaż”), SRT z hasłem; host z panelu, gdy CG go nie zna
  check(await page.inputValue('input[aria-label="Serwer RTMP 24-1"]') === 'rtmp://tv.example.pl:1936/live', 'sloty: serwer RTMP dla OBS');
  check(await page.getAttribute('input[aria-label="Klucz RTMP 24-1"]', 'type') === 'password' && await page.inputValue('input[aria-label="Klucz RTMP 24-1"]') === 'studio-klucz', 'sloty: klucz strumienia (ukryty)');
  await page.click('[data-inputs="24"] .input:first-child button:has-text("Pokaż")');
  check(await page.getAttribute('input[aria-label="Klucz RTMP 24-1"]', 'type') === 'text', 'sloty: „Pokaż” odsłania klucz');
  check(await page.inputValue('input[aria-label="Adres SRT 24-2"]') === 'srt://127.0.0.1:9000?mode=caller&passphrase=tajne%20haslo', 'sloty: adres SRT z hasłem (host z panelu)');
  check(await page.inputValue('input[aria-label="Adres YouTube 24-3"]') === 'https://youtu.be/abc123' && /znika z listy/.test(await page.textContent('[data-inputs="24"]')), 'sloty: wejście YouTube – adres i jeden film');
  check(await page.inputValue('input[aria-label="Link wejścia 24-4"]') === 'https://cdn.example.pl/live/index.m3u8?token=tajny-token'
    && await page.getAttribute('input[aria-label="Link wejścia 24-4"]', 'type') === 'password' && /pobiera go znowu/.test(await page.textContent('[data-inputs="24"]')), 'sloty: wejście z linku – adres ukryty (token), opis');
  check(/NA ANTENIE/.test(await page.textContent('main')), 'sloty: kanał 24 z sygnałem studia NA ANTENIE');
  check(/live – ramówka wstrzymana/.test(await page.textContent('[data-live-channel="24"] [data-live-graphics]')), 'sloty: przejęcie – grafika live zamiast ramówki');
  {
    const nb = builds.length;
    await page.click('[data-live-channel="24"] button:has-text("Przebuduj ramówkę")');
    await page.waitForFunction(() => /postęp serii zostaje/.test(document.getElementById('toast').textContent));
    check(builds.length === nb + 1 && builds[nb].Mode === 'Refresh' && Number.isInteger(builds[nb].PlayoutId),
      'K22: „Przebuduj ramówkę” na karcie kanału = Refresh przez most (Resetu CG Playout nie ma od K28)');
    await page.waitForSelector('main[data-view="live"] [data-live-channel="24"]');
  }
  // K23: nagła emisja – okno przejęcia kanału w CG Playout (dodanie, lista, usunięcie)
  {
    await page.click('[data-live-channel="24"] button:has-text("Nagła emisja…")');
    await page.waitForSelector('[data-window-form]');
    check(await page.isVisible('input[name="we-under"][value="replace"]') && !(await page.isVisible('input[name="we-under"][value="keep"]')),
      'K23: los pozycji – „zastąp”, bez „zachowaj odcinek” przy CG bez windows_keep');
    await page.waitForFunction(() => !/sprawdzam/.test(document.querySelector('[data-window-under]').textContent));
    await page.fill('#we-from', '22:00');
    await page.fill('#we-to', '23:30');
    await page.fill('#we-title', 'Konferencja E2E');
    await shot('k23-nagla-emisja');
    await page.click('#dlg-buttons button:has-text("Zaplanuj")');
    await page.waitForSelector('[data-windows="24"] [data-window]');
    const post = CG.windowPosts.at(-1) || {};
    check(CG.windows.length === 1 && post.title === 'Konferencja E2E' && post.under === 'replace' && /Z$/.test(post.start) && Date.parse(post.end) - Date.parse(post.start) === 90 * 60000,
      `K23: okno zaplanowane w CG Playout (ISO, 22:00–23:30) ${JSON.stringify(post)}`);
    check(/Konferencja E2E/.test(await page.textContent('[data-windows="24"]')) && /22:00–23:30|trwa.*do 23:30/.test(await page.textContent('[data-windows="24"]')), 'K23: okno na karcie kanału');
    await page.click('[data-windows="24"] [data-window] button:has-text("🗑")');
    await page.click('#dlg-buttons button:has-text("Usuń")');
    await page.waitForSelector('[data-windows="24"]', { state: 'detached' });
    check(CG.windows.length === 0, 'K23: okno usunięte');
    // K24: „zachowaj odcinek” – jednodniowy harmonogram zastępczy w prawdziwym legacy (droga W1)
    CG.keepFeature = true;
    const scheds = (await api('GetAllProgramSchedules')).result;
    const info = scheds.find((x) => x.Name === 'INFO24 dzień');
    const pid24 = (await api('GetPlayoutIdByChannelNumber', { ChannelNumber: '24' })).result;
    // pozycje harmonogramu przez funkcje panelu (fromLegacy / toReplace z Harmonogramów) – ten sam kształt co zapis z UI
    const scheduleIo = (id, extra) => page.evaluate(async ([id, extra]) => {
      const { fromLegacy, toReplace } = await import('/views/harmonogramy.js');
      const post = async (n, a) => (await (await fetch('/api/cmd/' + n, { method: 'POST', headers: { 'X-VizRS-Live': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(a) })).json());
      const items = ((await post('GetProgramScheduleItems', { Id: id })).result || []).sort((a, b) => a.Index - b.Index).map(fromLegacy);
      const list = Array.isArray(extra) ? extra : [...items, { ...items[0], StartType: 'Fixed', StartTime: '21:00:00', FixedStartTimeBehavior: 'Strict', PlayoutMode: 'One', CustomTitle: 'E2E stała 21:00' }];
      await post('ReplaceProgramScheduleItems', { ProgramScheduleId: id, Items: list.map((it, i) => toReplace(it, i + 1)) });
      return items;
    }, [id, extra]);
    // stała pozycja 21:00 (ta sama kolekcja) – w oknie 20:55–21:30 jutro będzie co zachować
    const itemsBefore = await scheduleIo(info.Id, 'add');
    const altsBefore = (await api('GetPlayoutAlternateSchedules', { PlayoutId: pid24 })).result;
    const tomorrow = await page.evaluate(() => { const d = new Date(Date.now() + 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
    // ten sam adres #live – goto nie przeładowuje strony; reload = świeży stan CG z windows_keep
    await page.reload();
    await page.waitForSelector('[data-live-channel="24"] button:has-text("Nagła emisja…")');
    await page.click('[data-live-channel="24"] button:has-text("Nagła emisja…")');
    await page.waitForSelector('[data-window-form]');
    await page.fill('#we-date', tomorrow);
    await page.fill('#we-from', '20:55');
    await page.fill('#we-to', '21:30');
    await page.dispatchEvent('#we-to', 'change');
    await page.waitForFunction(() => /kopia harmonogramu bez: 21:00 E2E stała 21:00/.test(document.querySelector('[data-window-keep]').textContent), null, { timeout: 15000 }).catch(() => {});
    check(/kopia harmonogramu bez: 21:00 E2E stała 21:00/.test(await page.textContent('[data-window-keep]')) && await page.isEnabled('input[name="we-under"][value="keep"]'),
      `K24: plan „zachowaj odcinek” – stała pozycja 21:00 do zdjęcia w kopii (${await page.textContent('[data-window-keep]')})`);
    await page.check('input[name="we-under"][value="keep"]');
    await page.fill('#we-title', 'E2E zachowaj');
    await shot('k24-zachowaj');
    await page.click('#dlg-buttons button:has-text("Zaplanuj")');
    await page.waitForSelector('[data-windows="24"] [data-window]');
    const kw = CG.windows.at(-1) || {};
    const altsKeep = (await api('GetPlayoutAlternateSchedules', { PlayoutId: pid24 })).result.sort((a, b) => a.Index - b.Index);
    const [ty, tm, td] = tomorrow.split('-').map(Number);
    const copyItems = kw.keep ? (await api('GetProgramScheduleItems', { Id: kw.keep.schedule })).result : [];
    check(kw.under === 'keep' && kw.keep?.playout === pid24 && kw.keep?.date === tomorrow && altsKeep.length === altsBefore.length + 1
      && altsKeep[0].ProgramScheduleId === kw.keep.schedule && altsKeep[0].LimitToDateRange && altsKeep[0].StartYear === ty && altsKeep[0].StartMonth === tm && altsKeep[0].StartDay === td && altsKeep[0].EndYear === ty
      && copyItems.length === itemsBefore.length && !copyItems.some((it) => it.StartType === 'Fixed'),
    `K24: kopia bez pozycji 21:00 jako harmonogram zastępczy na ${tomorrow} (z rokiem, pierwszy), odnośnik keep w CG ${JSON.stringify(kw.keep)}`);
    await page.click('[data-windows="24"] [data-window] button:has-text("🗑")');
    await page.click('#dlg-buttons button:has-text("Usuń")');
    await page.waitForSelector('[data-windows="24"]', { state: 'detached' });
    const altsAfter = (await api('GetPlayoutAlternateSchedules', { PlayoutId: pid24 })).result;
    check(CG.windows.length === 0 && altsAfter.length === altsBefore.length && !(await api('GetAllProgramSchedules')).result.some((x) => x.Id === kw.keep?.schedule),
      'K24: usunięcie okna zdejmuje harmonogram zastępczy i kopię z legacy');
    await scheduleIo(info.Id, itemsBefore);
    CG.keepFeature = false;
    CG.noWindows = true;
    await page.reload();
    await page.waitForSelector('main[data-view="live"] [data-live-channel="24"]');
    check(!(await page.isVisible('[data-live-channel="24"] button:has-text("Nagła emisja…")')), 'K23: starszy CG Playout bez windows – brak przycisku');
    CG.noWindows = false;
  }
  const inTab = await page.textContent('[data-inputs-table]');
  check(inTab.includes('rtmp://tv.example.pl:1936/live') && inTab.includes('YouTube') && inTab.includes('https://youtu.be/abc123') && /nadaje/.test(inTab) && /h264 · z dźwiękiem/.test(inTab) && !inTab.includes('studio-klucz') && !inTab.includes('tajne')
    && inTab.includes('Link') && inTab.includes('https://cdn.example.pl/live/index.m3u8?***') && !inTab.includes('tajny-token'),
    'sloty: tabela wejść – adres bez klucza i hasła, stan, obraz');
  // wejścia studia ustawiane z panelu (CG Playout GET/PUT /api/live/inputs)
  await page.click('button:has-text("Ustaw wejścia…")');
  await page.waitForSelector('[data-inputs-edit]');
  check(await page.inputValue('input[aria-label="Klucz wejścia 1"]') === 'studio-klucz', 'wejścia: bieżące z CG Playout (klucz RTMP)');
  await page.click('[data-inputs-edit] button:has-text("+ Wejście")');
  await page.selectOption('select[aria-label="Rodzaj wejścia 2"]', 'srt');
  await page.fill('input[aria-label="Hasło wejścia 2"]', 'haslo-studia-2');
  await page.click('[data-inputs-edit] button:has-text("+ Wejście")');
  await page.selectOption('select[aria-label="Rodzaj wejścia 3"]', 'youtube');
  await page.fill('input[aria-label="Adres YouTube wejścia 3"]', 'https://www.youtube.com/@kanal/live');
  check(/każda jego transmisja/.test(await page.textContent('[data-inputs-edit]')), 'wejścia: YouTube – strona live kanału rozpoznana');
  await page.click('[data-inputs-edit] button:has-text("+ Wejście")');
  await page.selectOption('select[aria-label="Rodzaj wejścia 4"]', 'link');
  await page.fill('input[aria-label="Link wejścia 4"]', 'rtmp://0.0.0.0:1937/live/x');
  check(/nie 0\.0\.0\.0 ani/.test(await page.textContent('[data-inputs-edit]')), 'wejścia: link na 0.0.0.0 odrzucony (to adres odbiornika)');
  await page.fill('input[aria-label="Link wejścia 4"]', 'rtmp://studio.example.pl/live/abc');
  check(!/nie 0\.0\.0\.0 ani/.test(await page.textContent('[data-inputs-edit]')), 'wejścia: link RTMP do zdalnego serwera przyjęty');
  // grafika wejścia (CG Playout z „input_on_live”): logo NA ŻYWO na czas przejęcia z tego wejścia
  check(await page.inputValue('#in-gr-0') === 'inherit', 'wejścia: grafika wejścia domyślnie jak grafika live kanału');
  await page.selectOption('#in-gr-2', 'cmd');
  await page.selectOption('select[aria-label="Grafika wejścia 3: strona 1"]', '1001');
  const inMark = await page.$eval('#in-wm-2-ids input[type=checkbox]', (c) => c.value).catch(() => null);
  check(inMark != null, 'wejścia: znak wodny ErsatzTV wejścia do wyboru');
  if (inMark != null) await page.check(`#in-wm-2-ids input[value="${inMark}"]`);
  await page.click('#dlg-buttons button:has-text("Zapisz")');
  await page.waitForSelector('#overlay', { state: 'hidden' });
  const saved = JSON.stringify(CG.inputs || []);
  check(saved.includes('rtmp://0.0.0.0:1936/live/studio-klucz') && saved.includes('srt://0.0.0.0:9000?passphrase=haslo-studia-2') && saved.includes('"url":"https://www.youtube.com/@kanal/live"')
    && saved.includes('"url":"rtmp://studio.example.pl/live/abc"'),
    'wejścia: zapis listy do CG Playout (RTMP 1936, SRT 9000 z hasłem, YouTube, link)');
  check(CG.inputs[2].on_live === 'TAKE 1001' && CG.inputs[0].on_live === null, `wejścia: grafika tylko przy wejściu YouTube (${saved})`);
  check(CG.inputs[2].live_watermark === inMark && CG.inputs[0].live_watermark === null, `wejścia: znak wodny tylko przy wejściu YouTube (${saved})`);
  await page.click('button:has-text("Ustaw wejścia…")');
  await page.waitForSelector('[data-inputs-edit]');
  check(await page.inputValue('#in-gr-2') === 'cmd' && /1001/.test(await page.textContent('[data-cmd-editor="in-gr-2"]')), 'wejścia: grafika wejścia wraca z CG Playout');
  check(inMark != null && await page.isChecked(`#in-wm-2-ids input[value="${inMark}"]`), 'wejścia: znak wodny wejścia wraca z CG Playout');
  if (Number.isInteger(liveMarkId)) await api('DeleteWatermark', { WatermarkId: liveMarkId });
  await page.click('#dlg-buttons button:has-text("Anuluj")');
  await page.waitForSelector('#overlay', { state: 'hidden' });
  // K15/K16: zdarzenia wtórne – zapis reguł grafiki ich nie kasuje; zatwierdzenie, walidacja przed wysłaniem
  check(CG.graphics.rules.secondary?.length === 1 && CG.graphics.rules.secondary[0].name === 'E2E belki', 'zdarzenia wtórne: zapis reguł grafiki zostawia listę secondary bez zmian');
  await page.goto(`${BASE}/#grafika`);
  await page.waitForSelector('[data-se-rule="0"]');
  check(/czeka na zatwierdzenie/.test(await page.textContent('[data-se-rule="0"] summary')) && /nie wchodzi/.test(await page.textContent('[data-se-rule="0"] summary')),
    'zdarzenia wtórne: reguła czekająca na zatwierdzenie oznaczona w nagłówku');
  await page.$eval('[data-se-rule="0"]', (el) => { el.open = true; });
  check(await page.locator('[data-se-rule="0"] [data-se-axis] .se-ev').count() === 1, 'zdarzenia wtórne: oś pozycji z jednym zdarzeniem');
  check(!!(await page.$('#se-0-path')) && !!(await page.$('#se-0-start')) && !!(await page.$('[data-se-rule="0"] button:has-text("Zatwierdź")')),
    'zdarzenia wtórne: cel po ścieżce pliku i jednej pozycji; administrator (token) zatwierdza');
  await page.selectOption('#se-filter', 'expiring');
  check(await page.locator('[data-se-rules] > details:not([hidden])').count() === 0, 'zdarzenia wtórne: filtr „wygasają” bez reguł z datą');
  await page.selectOption('#se-filter', '');
  await page.click('[data-se-rule="0"] button:has-text("Zatwierdź")');
  await page.click('button:has-text("+ Reguła zdarzeń")');
  await page.click('button:has-text("Zapisz zdarzenia wtórne")');
  await page.waitForFunction(() => /tytuł audycji albo pozycji/.test(document.getElementById('toast').textContent));
  check(CG.graphics.rules.secondary[0].approved === null, 'zdarzenia wtórne: reguła bez celu zatrzymuje zapis');
  await page.click('[data-se-rules] > details:last-child button:has-text("Usuń")');
  await page.click('button:has-text("Zapisz zdarzenia wtórne")');
  await page.waitForFunction(() => /Zdarzenia wtórne zapisane/.test(document.getElementById('toast').textContent));
  const secRules = CG.graphics.rules.secondary;
  check(secRules.length === 1 && secRules[0].approved?.by && secRules[0].events[0].page === '1001' && secRules[0].events[0].duration_s === 8 && CG.graphics.rules.on_clip !== undefined,
    'zdarzenia wtórne: zatwierdzenie zapisane w CG Playout (kto, kiedy), reszta reguł bez zmian');
  // z powrotem na Sloty na żywo – na nich dalsze testy (ciasteczka YouTube)
  await page.goto(`${BASE}/#live`);
  await page.waitForSelector('button:has-text("Ciasteczka YouTube…")');

  // ciasteczka YouTube dla yt-dlp (CG Playout z „youtube_cookies” w features)
  await page.click('button:has-text("Ciasteczka YouTube…")');
  await page.waitForSelector('[data-cookies] [data-cookies-state="none"]');
  check(!await page.$('#dlg-buttons button:has-text("Usuń ciasteczka")'), 'ciasteczka YouTube: bez pliku nie ma czego usuwać');
  await page.fill('[data-cookies] textarea', '.google.com\tTRUE\t/\tTRUE\t0\tSID\tg');
  await page.click('#dlg-buttons button:has-text("Zapisz")');
  await page.waitForSelector('#toast:has-text("youtube.com")');
  check(!CG.cookies, 'ciasteczka YouTube: plik bez youtube.com odrzucony, komunikat CG Playout');
  await page.click('button:has-text("Ciasteczka YouTube…")');
  await page.waitForSelector('[data-cookies]');
  await page.setInputFiles('[data-cookies] input[type=file]', { name: 'cookies.txt', mimeType: 'text/plain', buffer: Buffer.from('# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t1893456000\tSID\ttajne\n') });
  await page.waitForSelector('[data-cookies]:has-text("Wczytano cookies.txt")');
  await page.click('#dlg-buttons button:has-text("Zapisz")');
  await page.waitForSelector('#toast:has-text("konto zalogowane")');
  check(/\tSID\ttajne/.test(CG.cookies || ''), 'ciasteczka YouTube: plik wczytany i zapisany w CG Playout');
  await page.click('button:has-text("Ciasteczka YouTube…")');
  await page.waitForSelector('[data-cookies] [data-cookies-state="ok"]');
  check(/2 z youtube\.com/.test(await page.textContent('[data-cookies-state]')) && !/tajne/.test(await page.textContent('[data-cookies]')), 'ciasteczka YouTube: stan bez wartości');
  check(!await page.$('[data-cookies-checked]'), 'ciasteczka YouTube: bez podtrzymania (starszy CG Playout) – bez wiersza o sprawdzeniu');
  await page.click('#dlg-buttons button:has-text("Anuluj")');
  CG.cookiesChecked = '2026-11-21T13:30:00.000Z';
  await page.click('button:has-text("Ciasteczka YouTube…")');
  await page.waitForSelector('[data-cookies] [data-cookies-checked]');
  check(/Sesja sprawdzona i podtrzymana/.test(await page.textContent('[data-cookies-state]')), 'ciasteczka YouTube: czas ostatniego podtrzymania sesji');
  await page.click('#dlg-buttons button:has-text("Anuluj")');
  CG.cookiesEnded = '2026-11-21T00:00:00.000Z';
  await page.click('button:has-text("Ciasteczka YouTube…")');
  await page.waitForSelector('[data-cookies] [data-cookies-state="ended"]');
  check(/zakończył sesję/.test(await page.textContent('[data-cookies-state]')), 'ciasteczka YouTube: sesja zakończona przez YouTube pokazana');
  const ytAlarm = await page.evaluate(async () => {
    const { computeAlarms } = await import('/alarms.js');
    const base = { now: Date.now(), channels: [], playouts: new Map(), items: new Map(), cg: null, sessions: null };
    return [computeAlarms({ ...base, cookies: { present: true, ended_at: '2026-11-21T00:00:00.000Z' } }), computeAlarms({ ...base, cookies: { present: true, ended_at: null } })];
  });
  check(ytAlarm[0].length === 1 && ytAlarm[0][0].level === 'bad' && /wgraj nowe ciasteczka/.test(ytAlarm[0][0].text) && ytAlarm[1].length === 0,
    `alarm: zakończona sesja ciasteczek YouTube w banerze (${JSON.stringify(ytAlarm[0])})`);
  CG.cookiesEnded = null;
  CG.cookiesChecked = null;
  await page.click('#dlg-buttons button:has-text("Usuń ciasteczka")');
  await page.click('#dlg-buttons button:has-text("Usuń")');
  await page.waitForSelector('#toast:has-text("usunięte")');
  check(CG.cookies === null, 'ciasteczka YouTube: usunięte po potwierdzeniu');
  // M9: logi ze źródłem – zdarzenia VizRS CG Playout
  await page.goto(`${BASE}/#logi`);
  await page.waitForSelector('main[data-view="logi"] #log-src');
  await rerender(() => page.selectOption('#log-src', 'cg'));
  check(/nadawca połączony/.test(await page.textContent('main')) && /kanał 24/.test(await page.textContent('main')), 'logi: źródło VizRS CG Playout – zdarzenia z /api/live/state');
  await rerender(() => page.selectOption('#log-src', 'legacy'));
  await page.goto(`${BASE}/#live`);
  await page.waitForSelector('main[data-view="live"] [data-live-channel="24"]');
  check(/LIVE/.test(await page.textContent('[data-guide="24"]')) && /Poranek na żywo/.test(await page.textContent('[data-guide="24"]')), 'sloty: ramówka EPG z audycją LIVE');
  check(/odbiór sygnałów: 1/.test(await page.textContent('[data-live-status]')) && /CG Playout 0\.9\.0-test/.test(await page.textContent('[data-live-status]')), 'sloty: lampki CG, ErsatzTV, odbioru');
  const since1 = await page.textContent('[data-live-channel="24"] [data-since]');
  await page.waitForTimeout(1600);
  check(/^00:01:\d\d$/.test(since1) && since1 !== await page.textContent('[data-live-channel="24"] [data-since]'), `sloty: licznik sygnału studia tyka (${since1})`);
  await page.waitForSelector('#st-state:has-text("studio na antenie: 24")');
  check(await page.getAttribute('#st-state', 'href') === '#live', 'pasek górny: studio na antenie (pigułka stanu → Sloty)');
  // nazwa stanowiska w dzienniku CG (X-Operator, polskie litery)
  await page.click('#st-operator');
  await page.fill('#op-name', 'MCR Łódź');
  await page.click('#dlg-buttons button:has-text("Zapisz")');
  await page.click('button:has-text("■ ZDEJMIJ")');
  await page.waitForSelector('button:has-text("■ POTWIERDŹ ZDJĘCIE")');
  check(CG.hold === false, 'sloty: pierwsze kliknięcie ZDEJMIJ tylko uzbraja');
  await rerender(() => page.click('button:has-text("■ POTWIERDŹ ZDJĘCIE")'));
  await page.waitForSelector('button:has-text("▶ WPUŚĆ")');
  check(CG.hold === true && /WSTRZYMANY/.test(await page.textContent('main')), 'sloty: ZDEJMIJ (dwa kliknięcia) wstrzymuje studio w CG Playout');
  check(CG.operators.includes('Panel · MCR Łódź'), `sloty: nazwa stanowiska trafia do CG Playout (${CG.operators.slice(-1)})`);
  await rerender(() => page.click('button:has-text("▶ WPUŚĆ")'));
  check(CG.hold === false, 'sloty: WPUŚĆ');
  await rerender(() => page.click('input[aria-label="Studio poza audycjami 24"]'));
  check(CG.anytime === false, 'sloty: „poza audycjami” zapisane w CG Playout');
  await rerender(() => page.click('input[aria-label="Studio poza audycjami 24"]'));
  // wybór wejścia kanału (CG Playout z „input_select”): lista ze stanem wejść, zapis w CG Playout, tabela z „wybrane”
  const picks = await page.$$eval('select[aria-label="Wejście kanału 24"] option', (o) => o.map((x) => x.textContent));
  check(picks.length === 5 && /^automatycznie/.test(picks[0]) && /RTMP 1936.*nadaje/.test(picks[1]) && /SRT 9000.*sygnał czeka/.test(picks[2]) && !picks.join().includes('tajny-token'),
    `sloty: lista wejść kanału ze stanem, bez sekretów (${picks.join(' | ')})`);
  await rerender(() => page.selectOption('select[aria-label="Wejście kanału 24"]', '00000000000000a2'));
  check(CG.input === '00000000000000a2', 'sloty: wybór wejścia zapisany w CG Playout');
  check(await page.inputValue('select[aria-label="Wejście kanału 24"]') === '00000000000000a2' && /wybrane/.test(await page.textContent('[data-inputs-table]'))
    && /nie wybrane/.test(await page.textContent('[data-inputs-table]')), 'sloty: wybrane wejście na karcie i w tabeli, YouTube i link nie pobierają');
  await rerender(() => page.selectOption('select[aria-label="Wejście kanału 24"]', ''));
  check(CG.input === null, 'sloty: powrót do „automatycznie”');
  await shot('r12-sloty');
  // Audycje LIVE: nowa audycja – najpierw błąd walidacji CG wraca do operatora, potem poprawna z kreatorem
  await page.goto(`${BASE}/#audycje`);
  await page.waitForSelector('main[data-view="audycje"]');
  check(/Poranek na żywo/.test(await page.textContent('main')), 'audycje: audycja LIVE na liście');
  check(/nie ma w ramówce/.test(await page.textContent('main')), 'audycje: brak w ramówce z „jak dodać?”');
  await page.selectOption('select[aria-label="Biblioteka audycji LIVE"]', { label: 'Remote Streams (ID 7)' });
  await rerender(() => page.click('button:has-text("Zapisz bibliotekę")'));
  check(CG.library === 7, 'audycje: biblioteka Remote Streams z legacy zapisana w CG Playout');
  // biblioteka bez folderu /config/vizrs-live: legacy nie widzi plików audycji – ostrzeżenie i „Dodaj folder” (obecne ścieżki zostają)
  const libPaths7 = async () => (await api('GetLocalLibraryPaths', { LocalLibraryId: 7 })).result.map((x) => x.Path);
  const paths7 = await libPaths7();
  if (!paths7.some((x) => /\/vizrs-live\/?$/.test(x))) {
    await page.waitForSelector('[data-live-folder="missing"]');
    await page.click('[data-live-folder] button:has-text("Dodaj folder")');
    await rerender(() => page.click('#dlg-buttons button:has-text("Dodaj folder")'));
  }
  const after7 = await libPaths7();
  check(after7.includes('/config/vizrs-live') && paths7.every((x) => after7.includes(x)) && !(await page.$('[data-live-folder="missing"]')),
    `audycje: folder /config/vizrs-live w bibliotece audycji, inne ścieżki zostały (${after7.join(', ')})`);
  await page.click('button:has-text("+ Nowa audycja LIVE")');
  await page.fill('#ls-title', '***');
  await rerender(() => page.click('#dlg-buttons button:has-text("Utwórz")'));
  check(/tytuł/.test(await page.textContent('#toast')) && (await page.getAttribute('#toast', 'class')).includes('bad'), 'sloty: błąd walidacji CG Playout pokazany operatorowi');
  // okno audycji: EPG + emisje. K28: kolekcję audycji zakłada w legacy panel przez most (CG z `shows_panel_steps` zapisuje
  // tylko plik); harmonogram kanału 24 („INFO24 dzień” z seed, jedyny harmonogram playoutu) wraca do stanu sprzed testu
  let liveColl = null;
  const liveSmart = async () => (await api('GetAllSmartCollections')).result.filter((c) => c.Name === 'LIVE · Debata E2E');
  const etvCmds = [];
  page.on('request', (r) => { const m = /\/api\/cmd\/(QueueLibraryScanByLibraryId|CreateSmartCollection|UpdateSmartCollection|DeleteSmartCollection)$/.exec(r.url()); if (m) etvCmds.push(m[1]); });
  const ps24 = (await api('GetAllProgramSchedules')).result.find((x) => x.Name === 'INFO24 dzień')?.Id;
  const items24 = async () => (await api('GetProgramScheduleItems', { Id: ps24 })).result.sort((a, b) => a.Index - b.Index);
  const liveItems = async () => (await items24()).filter((it) => it.SmartCollection?.Id === liveColl).sort((a, b) => a.StartTime.localeCompare(b.StartTime));
  const before24 = (await items24()).length;
  await page.click('button:has-text("+ Nowa audycja LIVE")');
  await page.waitForSelector('[data-airings] button:has-text("+ Emisja")');
  await page.fill('#ls-title', 'Debata E2E');
  await page.fill('#ls-duration', '00:30:00');
  await page.fill('#ls-rating', '12');
  await page.click('[data-airings] button:has-text("+ Emisja")');
  await page.fill('input[aria-label="Godzina emisji 1"]', '20:00');
  check(/→ 20:30/.test(await page.textContent('[data-airings]')), 'audycje: koniec emisji z długości (20:00 → 20:30)');
  await page.click('[data-airings] button:has-text("+ Emisja")');
  await page.fill('input[aria-label="Godzina emisji 2"]', '7:15');
  await page.selectOption('select[aria-label="Start emisji 2"]', 'Flexible');
  await page.fill('input[aria-label="Tytuł emisji 2"]', 'Debata E2E – powtórka');
  // element graficzny emisji (jak w Harmonogramach) – pierwszy z legacy, gdy stos testowy jakiś ma
  const geOpts = await page.$$eval('select[aria-label="Element graficzny emisji 2"] option', (o) => o.map((x) => x.value).filter(Boolean));
  check(await page.isVisible('select[aria-label="Element graficzny emisji 1"]'), 'audycje: wybór elementu graficznego przy emisji');
  if (geOpts.length) await page.selectOption('select[aria-label="Element graficzny emisji 2"]', geOpts[0]);
  await shot('audycje-okno');
  const buildsBefore = builds.length;  // wcześniej w teście „Od nowa” w Playoutach (Reset) – liczą się tylko nowe
  await page.click('#dlg-buttons button:has-text("Utwórz")');
  await page.waitForSelector('#overlay:not([hidden]) [data-wizard]');
  const wiz = await page.textContent('[data-wizard]');
  const made = await liveSmart();
  liveColl = made[0]?.Id ?? null;
  check(made.length === 1 && made[0].Query === 'type:remote_stream AND library_id:7 AND sort_title:"debata e2e"' && CG.shows.find((x) => x.title === 'Debata E2E')?.collection_id === liveColl
    && CG.marks.includes('POST /api/live/shows panel') && CG.marks.includes('POST /api/live/shows/scan panel') && etvCmds.includes('QueueLibraryScanByLibraryId') && etvCmds.includes('CreateSmartCollection')
    && /Biblioteka „Na żywo” – skan.*skan biblioteki 7 zlecony/.test(wiz) && /Kolekcja w ErsatzTV.*LIVE · Debata E2E \(ID \d+\)/.test(wiz),
    `K28: kolekcja audycji założona przez most w legacy, skan biblioteki przez most, CG zna numer kolekcji (${made.map((c) => c.Query)} · ${CG.marks})`);
  check(/Audycja zapisana/.test(wiz) && /Godzina emisji w harmonogramie.*INFO24 dzień.*07:15, 20:00/.test(wiz) && /Ramówka kanału przebudowana.*legacy przebudował ramówkę sam/.test(wiz) && builds.length === buildsBefore,
    `audycje: dwie emisje zapisane przy zakładaniu, ramówkę przebudował legacy (Refresh) bez Resetu CG (${wiz})`);
  const builtAt = builds.length;
  check(CG.shows.some((x) => x.title === 'Debata E2E' && x.content_rating === '12'), 'audycje: kategoria wiekowa zapisana w CG Playout');
  let li = await liveItems();
  check(li.length === 2 && li.every((it) => it.StartType === 'Fixed' && it.PlayoutMode === 'One') && /^07:15/.test(li[0].StartTime) && li[0].FixedStartTimeBehavior === 'Flexible'
    && li[0].CustomTitle === 'Debata E2E – powtórka' && (!geOpts.length || (li[0].GraphicsElements || []).map((g) => String(g.Id)).join() === geOpts[0]) && !(li[1].GraphicsElements || []).length && /^20:00/.test(li[1].StartTime) && li[1].FixedStartTimeBehavior === 'Strict' && !li[1].CustomTitle
    && (await items24()).length === before24 + 2, `audycje: pozycje w legacy – kolekcja LIVE, godziny, ściśle / elastycznie, tytuł emisji, element graficzny (${geOpts.length ? 'wybrany' : 'brak w legacy'})`);
  await shot('r12-kreator');
  await page.click('#dlg-buttons button:has-text("Gotowe")');
  await page.waitForSelector('tr:has(td:has-text("Debata E2E")) [data-air-times]');
  check(/07:15, 20:00/.test(await page.textContent('tr:has(td:has-text("Debata E2E")) [data-air-times]')), 'audycje: godziny emisji z harmonogramu na liście');
  // edycja: wczytane emisje, przeniesienie 20:00 → 21:15, usunięcie powtórki, zmiana kategorii (PUT do CG Playout)
  await page.click('tr:has(td:has-text("Debata E2E")) button:has-text("Edytuj…")');
  await page.waitForSelector('input[aria-label="Godzina emisji 2"]');
  check((await page.inputValue('input[aria-label="Godzina emisji 1"]')) === '07:15' && (await page.inputValue('input[aria-label="Tytuł emisji 1"]')) === 'Debata E2E – powtórka'
    && (await page.inputValue('#ls-rating')) === '12', 'audycje: okno wczytuje emisje z harmonogramu i kategorię');
  await page.fill('input[aria-label="Godzina emisji 2"]', '21:15');
  await page.click('[data-airings] tbody tr:first-child button:has-text("✕")');
  await page.fill('#ls-rating', '16');
  await page.click('#dlg-buttons button:has-text("Zapisz")');
  await page.waitForSelector('#overlay:not([hidden]) [data-wizard]');
  li = await liveItems();
  check(li.length === 1 && /^21:15/.test(li[0].StartTime) && (await items24()).length === before24 + 1 && builds.length === builtAt + 1 && builds[builtAt].Mode === 'Refresh'
    && CG.shows.some((x) => x.title === 'Debata E2E' && x.content_rating === '16'), 'audycje: emisja przeniesiona, powtórka usunięta, kategoria zmieniona');
  await page.click('#dlg-buttons button:has-text("Gotowe")');
  // bez zmian = bez zapisu i bez przebudowy; potem usunięcie ostatniej emisji
  await page.click('tr:has(td:has-text("Debata E2E")) button:has-text("Edytuj…")');
  await page.waitForSelector('input[aria-label="Godzina emisji 1"]');
  await page.click('#dlg-buttons button:has-text("Zapisz")');
  await page.waitForFunction(() => /Bez zmian/.test(document.getElementById('toast').textContent));
  check(builds.length === builtAt + 1 && !etvCmds.includes('UpdateSmartCollection'), 'audycje: zapis bez zmian nie przebudowuje ramówki');
  await page.click('tr:has(td:has-text("Debata E2E")) button:has-text("Edytuj…")');
  await page.waitForSelector('input[aria-label="Godzina emisji 1"]');
  await page.click('[data-airings] tbody tr:first-child button:has-text("✕")');
  await page.click('#dlg-buttons button:has-text("Zapisz")');
  await page.waitForSelector('#overlay:not([hidden]) [data-wizard]');
  await page.click('#dlg-buttons button:has-text("Gotowe")');
  check((await liveItems()).length === 0 && (await items24()).length === before24, 'audycje: emisje usunięte – harmonogram jak przed testem');
  await page.waitForSelector('td:has-text("Debata E2E")');
  check(CG.shows.some((x) => x.title === 'Debata E2E' && x.duration === '00:30:00' && x.channel === '24'), 'sloty: audycja LIVE założona w CG Playout');
  await shot('r12-audycje');
  await page.click('tr:has(td:has-text("Debata E2E")) button:has-text("🗑")');
  await page.click('#dlg-buttons button:has-text("Usuń")');
  await page.waitForSelector('#overlay:not([hidden]) [data-wizard]');
  const delWiz = await page.textContent('[data-wizard]');
  await page.click('#dlg-buttons button:has-text("Gotowe")');
  check(!CG.shows.some((x) => x.title === 'Debata E2E'), 'sloty: audycja LIVE usunięta (z potwierdzeniem)');
  check(!(await liveSmart()).length && CG.marks.includes(`DELETE /api/live/shows/24-debata-e2e panel`) && etvCmds.includes('DeleteSmartCollection') && /Kolekcja w ErsatzTV.*usunięta/.test(delWiz),
    `K28: usunięcie audycji – kolekcja usunięta z legacy przez most (${delWiz})`);
  // K28: starszy CG Playout (bez `shows_panel_steps`) – „⟳ Odśwież z ErsatzTV” woła skan CG jak dotąd, bez znacznika i bez mostu
  CG.noPanelSteps = true;
  await page.reload();
  await page.waitForSelector('main[data-view="audycje"] button:has-text("⟳ Odśwież z ErsatzTV")');
  const scansBefore = CG.scans || 0, marksBefore = CG.marks.length, cmdsBefore = etvCmds.length;
  await rerender(() => page.click('button:has-text("⟳ Odśwież z ErsatzTV")'));
  check((CG.scans || 0) === scansBefore + 1 && CG.marks.length === marksBefore && etvCmds.length === cmdsBefore, 'K28: CG bez cechy – skan i kolekcje robi CG Playout (zgodność wsteczna)');
  CG.noPanelSteps = false;
  // kolekcja „LIVE · Poranek na żywo” mogła powstać przy „Dodaj folder” (Odśwież przez most) – sprzątanie stosu testowego
  for (const c of (await api('GetAllSmartCollections')).result.filter((x) => x.Name === 'LIVE · Poranek na żywo')) await api('DeleteSmartCollection', { SmartCollectionId: c.Id });
  check(cgSeen.length > 0 && cgSeen.every((x) => x.endsWith('token')), 'CG Playout: każde żądanie z tokenem z serwera panelu, bez Origin przeglądarki');
  check(!(await page.content()).includes(CG_TOKEN), 'CG Playout: token nie trafia do przeglądarki');
  const cgBad = (await fetch(`${BASE}/api/cg/live/settings`, { method: 'DELETE', headers: { 'X-VizRS-Live': '1' }, body: '{}' })).status;
  check(cgBad === 404, 'CG Playout: adres spoza białej listy odrzucony (404)');
  await tab('antena');

  // ---------- R10: web GUI legacy zamknięte (proxy na 18410 – tests/stack.sh), lista pokrycia ----------
  const st10 = (await (await fetch(`${BASE}/api/status`)).json()).result;
  const exp = (await (await fetch(`${BASE}/api/exposure`)).json()).result;
  const code = (p) => exp.probes.find((x) => x.path === p)?.status;
  check(/:18410$/.test(st10.streamUrl), `widzowie dostają adres proxy (${st10.streamUrl})`);
  check(code('/') === 403 && code('/channels') === 403 && code('/vizrs-bridge/health') === 403, `proxy: web GUI legacy i most zamknięte (${JSON.stringify(exp.probes)})`);
  check(code('/iptv/channels.m3u') === 200, 'proxy: M3U dostępne dla widzów');
  const viaProxy = await fetch(`${st10.streamUrl}/iptv/xmltv.xml`);
  check(viaProxy.status === 200 && /<tv/.test(await viaProxy.text()), 'proxy: XMLTV przez proxy');
  await tab('diagnostyka');
  await page.waitForSelector('#exp-verdict .pill');
  check(await page.$('#exp-verdict .pill.ok') !== null, 'diagnostyka: web GUI legacy oceniony jako zamknięty');
  const cov = await page.$$eval('.panel:has(h2:text-is("Pokrycie web GUI legacy")) tbody tr', (rows) => rows.map((r) => ({
    link: r.querySelector('td:nth-child(2) a')?.getAttribute('href') || null, note: r.querySelector('td:nth-child(3)')?.textContent.trim() || '' })));
  check(cov.length >= 20 && cov.every((r) => r.link || /pominięte/.test(r.note)), `pokrycie: każdy ekran legacy ma odpowiednik albo uzasadnione pominięcie (${cov.length})`);
  const navViews = await page.$$eval('nav a[href^="#"]', (as) => as.map((a) => a.getAttribute('href')));
  check(cov.every((r) => !r.link || navViews.includes(r.link)), 'pokrycie: odnośniki prowadzą do ekranów z menu panelu');
  await shot('r10-diagnostyka');
  await rerender(() => page.click('.panel:has(h2:text-is("Pokrycie web GUI legacy")) a[href="#harmonogramy"]'));
  check(await page.$('main[data-view="harmonogramy"]') !== null, 'pokrycie: przejście do ekranu panelu');


  // ---------- K18: mux.js – HEVC i AC-3 (próbka z ffmpeg hosta, gdy ma libx265; dekodowanie zależy od przeglądarki) ----------
  {
    const { execFileSync } = require('child_process');
    const tsFile = path.join(require('os').tmpdir(), `vizrs-e2e-hevc-${process.pid}.ts`);
    let ts = null;
    try {
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-f', 'lavfi', '-i', 'sine', '-t', '2', '-c:v', 'libx265', '-preset', 'ultrafast',
        '-x265-params', 'log-level=error', '-g', '25', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', '-ac', '2', '-f', 'mpegts', tsFile], { stdio: 'ignore', timeout: 60000 });
      ts = require('fs').readFileSync(tsFile).toString('base64');
      require('fs').unlinkSync(tsFile);
    } catch { /* bez ffmpeg z libx265 – test pominięty */ }
    if (ts) {
      const r = await page.evaluate(async (b64) => {
        const { Transmuxer } = await import('/mux.js');
        const buf = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const on = new Transmuxer({ hevc: true, ac3: true }).push(buf);
        const off = new Transmuxer().push(buf);
        return { v: on.video?.codec, a: on.audio?.codec, init: !!on.video?.init && !!on.audio?.init, off: off.error };
      }, ts);
      check(/^hvc1\.1\.6\.L\d+/.test(r.v || '') && r.a === 'ac-3' && r.init && r.off === 'HEVC', `K18: mux.js przepakowuje HEVC + AC-3 (${r.v}, ${r.a}); bez obsługi w przeglądarce – HEVC przez natywny HLS`);
    } else console.log('pominięte K18: brak ffmpeg z libx265 na hoście');
  }

  // ---------- Podgląd strumienia kanału (player.js + mux.js, pośrednik /api/stream/…) ----------
  // Prawdziwy strumień legacy (silnik Next) kanału 24 z seed: MSE w Chromium, obraz równany do zegara anteny.
  {
    const master = await fetch(`${BASE}/api/stream/24.m3u8`);
    const mtext = await master.text();
    check(master.ok && /^\/api\/stream\/session\/24\/[^\s]+\.m3u8$/m.test(mtext) && !/http:\/\//.test(mtext) && Number(master.headers.get('x-vizrs-now')) > 0,
      'podgląd: playlista kanału przez panel, adresy sesji przepisane na /api/stream, zegar serwera');
    check((await fetch(`${BASE}/api/stream/session/24/..%2F..%2Fetc.ts`)).status === 404 && (await fetch(`${BASE}/api/stream/24.ts`)).status === 404,
      'podgląd: pośrednik przepuszcza tylko HLS kanału (biała lista)');
    await tab('antena');
    await page.click('.panel:has(h2:text-is("24 · INFO24")) button:has-text("Podgląd")');
    await page.waitForSelector('#monitor:not([hidden])');
    const playing = await page.waitForFunction(() => {
      const v = document.querySelector('#mon-video');
      return v.currentTime > 0 && !v.paused && v.videoWidth > 0 && document.querySelector('#mon-state').textContent === 'NA ŻYWO';
    }, null, { timeout: 40000 }).then(() => true, () => false);
    check(playing, `podgląd: kanał 24 gra w panelu (${await page.textContent('#mon-state')} · ${await page.textContent('#mon-info')})`);
    check(await page.inputValue('#mon-ch') === '24', 'podgląd: wybrany kanał z karty Na antenie');
    const t1 = await page.evaluate(() => document.querySelector('#mon-video').currentTime);
    await tab('kanaly');
    // odtwarzacz wyrównuje się do zegara anteny także tempem (wolniej niż 1×), a runner CI bywa wolny: zamiast stałych 5 s
    // czekamy, aż obraz przejdzie ponad 4 s (granice segmentów), najdłużej 15 s
    await page.waitForFunction((t0) => document.querySelector('#mon-video').currentTime - t0 > 4, t1, { timeout: 15000 }).catch(() => {});
    const st = await page.evaluate(() => {
      const v = document.querySelector('#mon-video');
      return { t: v.currentTime, w: v.videoWidth, h: v.videoHeight, dropped: v.getVideoPlaybackQuality().droppedVideoFrames, info: document.querySelector('#mon-info').textContent };
    });
    check(st.t - t1 > 4 && st.w === 1920 && st.h === 1080, `podgląd: gra dalej po zmianie ekranu, przez granice segmentów (${(st.t - t1).toFixed(1)} s, ${st.w}×${st.h}, zgubione klatki: ${st.dropped})`);
    // po zmianie stałego opóźnienia (najgorsze spóźnienie segmentu + zapas) odtwarzacz wyrównuje się tempem albo skokiem
    const sync = /równo z zegarem anteny|(opóźnienie|wyprzedzenie) 0\.\d s/;
    await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#mon-info').textContent), sync.source, { timeout: 20000 }).catch(() => {});
    const info = await page.textContent('#mon-info');
    check(sync.test(info) && /H\.264 · AAC/.test(info), `podgląd: obraz równo z zegarem anteny, H.264 i AAC (${info})`);
    await shot('podglad');
    await page.click('#mon-close');
    check(await page.evaluate(() => document.querySelector('#monitor').hidden && !document.querySelector('#mon-video').getAttribute('src')), 'podgląd: zamknięcie odłącza strumień');
  }

  // ---------- R11: wydanie 1.0 – przegląd bezpieczeństwa (osobny panel z tokenem na 18091) ----------
  const ver = /^version = "([^"]+)"/m.exec(require('fs').readFileSync(path.join(__dirname, '..', 'server', 'Cargo.toml'), 'utf8'))[1];
  check(st10.panel === ver && st10.bridge?.result?.bridge === ver, `wersja ${ver}: panel ${st10.panel}, most ${st10.bridge?.result?.bridge}`);
  const SEC = 'http://127.0.0.1:18091', PTOK = 'e2e-panel-token-0123456789';
  const secProc = require('child_process').spawn(path.join(__dirname, '..', 'server', 'target', 'release', 'vizrs-live'),
    ['--port', '18091', '--bridge', 'http://127.0.0.1:18409', '--bridge-token', 'test-token-0123456789', '--token', PTOK], { stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(`${SEC}/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
    const root = await fetch(`${SEC}/`);
    const csp = root.headers.get('content-security-policy') || '';
    check(/script-src 'self'/.test(csp) && /frame-ancestors 'none'/.test(csp) && /object-src 'none'/.test(csp) && root.headers.get('x-frame-options') === 'DENY',
      'bezpieczeństwo: CSP bez inline, bez ramek i obiektów; X-Frame-Options');
    check(/frame-src 'none'/.test(csp) && !/ https?:[ ;]/.test(csp), 'K2: CSP bez ogólnych http:/https: – panel bez --stream-url/--vizrs-url nie dopuszcza obcych obrazów ani ramek');
    const apiCsp = (await fetch(`${SEC}/api/status`)).headers.get('content-security-policy');
    check(!!apiCsp, 'bezpieczeństwo: CSP także w odpowiedziach API');
    check((await fetch(`${SEC}/api/status`)).status === 401, 'bezpieczeństwo: API bez logowania = 401');
    check((await fetch(`${SEC}/api/stream/24.m3u8`)).status === 401, 'bezpieczeństwo: podgląd strumienia bez logowania = 401');
    check((await fetch(`${SEC}/api/login`, { method: 'POST', body: PTOK })).status === 403, 'bezpieczeństwo: POST bez X-VizRS-Live (CSRF) = 403');
    check((await fetch(`${SEC}/api/cmd/GetAllChannels`, { method: 'POST', headers: { 'X-VizRS-Live': '1', Origin: 'http://zla.strona' }, body: '{}' })).status === 401,
      'bezpieczeństwo: komenda bez sesji odrzucona');
    // logowanie w UI: zły token, potem dobry
    const sp = await browser.newPage();
    await sp.goto(`${SEC}/#antena`);
    await sp.waitForSelector('#login-token');
    await shot('r11-logowanie', sp);
    await sp.fill('#login-token', 'zly-token-0123456789');
    await sp.click('#dlg-buttons button:has-text("Zaloguj")');
    await sp.waitForSelector('#toast.bad');
    check(/zły token/.test(await sp.textContent('#toast')), 'logowanie: zły token – komunikat');
    await sp.waitForSelector('#login-token');
    await sp.fill('#login-token', PTOK);
    await sp.click('#dlg-buttons button:has-text("Zaloguj")');
    await sp.waitForSelector('main[data-view="antena"] .head h1');
    const ck = (await sp.context().cookies(SEC)).find((c) => c.name === 'vizrs_live');
    check(ck && ck.httpOnly && ck.sameSite === 'Strict', 'logowanie: ciasteczko HttpOnly, SameSite=Strict');
    check(ck && ck.value !== PTOK && /^[0-9a-f]{64}$/.test(ck.value), 'K1: ciasteczko niesie losowy identyfikator sesji, nie token panelu');
    const withTokCookie = await fetch(`${SEC}/api/status`, { headers: { Cookie: `vizrs_live=${PTOK}` } });
    check(withTokCookie.status === 401, 'K1: token panelu w ciasteczku nie wpuszcza');
    check((await fetch(`${SEC}/api/status`, { headers: { Authorization: `Bearer ${PTOK}` } })).status === 200, 'K1: token panelu w nagłówku (skrypty) działa');
    const sid = `vizrs_live=${ck.value}`;
    check((await fetch(`${SEC}/api/status`, { headers: { Cookie: sid } })).status === 200, 'K1: sesja działa');
    await sp.click('#logout');
    await sp.waitForSelector('#login-token');
    check((await fetch(`${SEC}/api/status`, { headers: { Cookie: sid } })).status === 401, 'K1: po „Wyloguj” sesja unieważniona');
    await sp.close();
    // limit nieudanych logowań (10 na minutę, wspólny)
    const tries = await Promise.all(Array.from({ length: 10 }, () => fetch(`${SEC}/api/login`, { method: 'POST', headers: { 'X-VizRS-Live': '1' }, body: 'zle' }).then((r) => r.status)));
    const after = (await fetch(`${SEC}/api/login`, { method: 'POST', headers: { 'X-VizRS-Live': '1' }, body: PTOK })).status;
    check(tries.filter((x) => x === 401).length >= 9 && after === 429, `logowanie: po 10 nieudanych próbach 429 nawet dla dobrego tokenu (${after})`);
  } finally { secProc.kill(); }

  // ---------- konta operatorów (logowanie loginem i hasłem, konfiguracja z panelu) – osobny panel z --data na 18093 ----------
  const ACC = 'http://127.0.0.1:18093';
  const accDir = require('fs').mkdtempSync(path.join(require('os').tmpdir(), 'vizrs-live-e2e-konta-'));
  let accLog = '';
  const accProc = require('child_process').spawn(path.join(__dirname, '..', 'server', 'target', 'release', 'vizrs-live'),
    ['--port', '18093', '--bridge', 'http://127.0.0.1:18409', '--bridge-token', 'test-token-0123456789', '--token', PTOK, '--data', accDir], { stdio: ['ignore', 'ignore', 'pipe'] });
  accProc.stderr.on('data', (d) => { accLog += d; });
  try {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(`${ACC}/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
    const code = /kod pierwszej konfiguracji: ([A-Z0-9-]{14})/.exec(accLog)?.[1];
    check(!!code, 'konta: kod pierwszej konfiguracji w logu panelu');
    const au = (await (await fetch(`${ACC}/api/auth`)).json()).result;
    check(au.setup && au.accounts && !JSON.stringify(au).includes(code), 'konta: /api/auth – pierwsze uruchomienie, bez kodu w odpowiedzi');
    const ap = await browser.newPage();
    await ap.goto(`${ACC}/#antena`);
    await ap.waitForSelector('#setup-code');
    await shot('konta-pierwsze', ap);
    await ap.fill('#setup-code', code.toLowerCase());
    await ap.fill('#setup-user', 'Szef');
    await ap.fill('#setup-pass', 'haslo-szefa-1'); await ap.fill('#setup-pass2', 'haslo-szefa-1');
    await ap.click('#dlg-buttons button.acc');
    await ap.waitForSelector('main[data-view="antena"] .head h1');
    check(/konto: szef/.test(await ap.textContent('#st-operator')), 'konta: pierwsze konto administratora i zalogowanie');
    check(await ap.isVisible('#nav-users'), 'konta: administrator widzi „Użytkownicy”');
    await ap.goto(`${ACC}/#uzytkownicy`);
    await ap.waitForSelector('main[data-view="uzytkownicy"] #nu-user');
    await ap.fill('#nu-user', 'ola'); await ap.fill('#nu-pass', 'haslo-oli-1');
    await ap.click('button:has-text("Dodaj konto")');
    await ap.waitForSelector('main[data-view="uzytkownicy"] td b:text-is("ola")');
    await shot('konta-uzytkownicy', ap);
    await ap.click('#logout');
    await ap.waitForSelector('#login-user');
    await ap.fill('#login-user', 'ola'); await ap.fill('#login-pass', 'zle-haslo-1'); await ap.press('#login-pass', 'Enter');
    await ap.waitForSelector('#toast.bad');
    check(/zły login albo hasło/.test(await ap.textContent('#toast')), 'konta: złe hasło – komunikat');
    await ap.waitForSelector('#login-user');
    await ap.fill('#login-user', 'Ola'); await ap.fill('#login-pass', 'haslo-oli-1'); await ap.press('#login-pass', 'Enter');
    await ap.waitForSelector('main[data-view] .head h1');
    check(await ap.isHidden('#nav-users'), 'konta: operator nie widzi „Użytkownicy”');
    const sid = (await ap.context().cookies(ACC)).find((c) => c.name === 'vizrs_live');
    check((await fetch(`${ACC}/api/users`, { headers: { Cookie: `vizrs_live=${sid.value}` } })).status === 403, 'konta: operator nie zarządza kontami (403)');
    check((await fetch(`${ACC}/api/status`, { headers: { Authorization: `Bearer ${PTOK}` } })).status === 200, 'konta: token awaryjny dalej działa (skrypty)');
    await ap.close();
    // sesja przetrwa restart panelu
    accProc.kill();
    await new Promise((r) => setTimeout(r, 300));
    const again = require('child_process').spawn(path.join(__dirname, '..', 'server', 'target', 'release', 'vizrs-live'),
      ['--port', '18093', '--bridge', 'http://127.0.0.1:18409', '--bridge-token', 'test-token-0123456789', '--data', accDir], { stdio: 'ignore' });
    try {
      for (let i = 0; i < 50; i++) { try { if ((await fetch(`${ACC}/health`)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
      check((await fetch(`${ACC}/api/status`, { headers: { Cookie: `vizrs_live=${sid.value}` } })).status === 200, 'konta: sesja przetrwała restart panelu');
    } finally { again.kill(); }
  } finally { accProc.kill(); require('fs').rmSync(accDir, { recursive: true, force: true }); }

  cgServer.close(); // dopiero na końcu: pasek górny co 5 s pyta CG Playout o studio na antenie
  check(errors.length === 0, 'brak błędów JS' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log(failed ? `\n${failed} błędów` : '\nwszystko zielone');
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
