// Panel VizRS CG Playout. Wejście UI: start, stan mostu w pasku górnym, router.
// Dane: komendy ErsatzTV legacy przez most (POST /api/cmd/{Nazwa}); moduły:
//   core.js (DOM, API, komunikaty, router, PL) · form.js (formularz z metadanych)
//   parts.js („lista + edytor”, edytor pozycji, wybór treści, grupy, oś doby) · when.js (dni, miesiące, zakres dat)
//   · player.js + mux.js (podgląd strumienia kanału) · views/*.js (ekrany po grupach menu)

import { S, main, h, btn, head, api, cmd, ApiError, route, hms, dialog, operatorName, has, authState, toast, raw } from './core.js';
import { openMonitor } from './player.js';
import { startAlarms } from './alarms.js';
import { desktopBridge } from './desktop.js';
import './views/antena.js';
import './views/kanaly.js';
import './views/profile.js';
import './views/znaki.js';
import './views/media.js';
import './views/zrodla.js';
import './views/listy.js';
import './views/playlisty.js';
import './views/wypelniacze.js';
import './views/bloki.js';
import './views/deco.js';
import './views/playouty.js';
import './views/harmonogramy.js';
import './views/dzien.js';
import './views/grafika.js';
import './views/live.js';
import './views/system.js';
import './views/asrun.js';
import './views/uzytkownicy.js';

/** Pasek górny (PLAN-ui U3): jedna pigułka stanu zamiast kilku – pokazuje najważniejszy stan (most, CG Playout,
 *  studio na antenie, playouty z błędem), szczegóły w podpowiedzi, klik – ekran, którego stan dotyczy. */
const ST = { bridge: null, legacy: '', bridgeError: '', warn: 0, studio: null };

function renderState() {
  const el = document.getElementById('st-state');
  const lines = [];
  let text, cls, href = '';
  if (ST.bridge) lines.push(`most ${ST.bridge}: OK`, `legacy ${ST.legacy}`);
  else lines.push('most: brak połączenia', ST.bridgeError);
  const s = ST.studio;
  if (s) lines.push(s.down ? 'CG Playout: brak połączenia' : s.air.length ? `studio na antenie: ${s.air.join(', ')}` : s.held.length ? `studio wstrzymane: ${s.held.join(', ')}` : 'CG Playout: połączony');
  const n = ST.warn;
  if (n) lines.push(`playouty z błędem: ${n}`);
  if (!ST.bridge) { text = 'most: brak połączenia'; cls = 'bad'; }
  else if (s?.down) { text = 'CG Playout: brak połączenia'; cls = 'bad'; }
  else if (s?.air.length) { text = `studio na antenie: ${s.air.join(', ')}`; cls = 'on'; href = '#live'; }
  else if (n) { text = `playouty z błędem: ${n}`; cls = 'warn'; href = '#playouty'; }
  else if (s?.held.length) { text = `studio wstrzymane: ${s.held.join(', ')}`; cls = 'warn'; href = '#live'; }
  else { text = 'połączono'; cls = 'ok'; }
  el.textContent = text;
  el.className = 'pill ' + cls;
  el.title = lines.filter(Boolean).join('\n');
  el.dataset.bridge = ST.bridge ? 'ok' : 'bad';
  if (href) el.setAttribute('href', href); else el.removeAttribute('href');
}

async function refreshStatus() {
  const d = await api('/api/status');
  S.status = d.result;
  const b = S.status.bridge?.result;
  ST.bridge = b ? b.bridge : null;
  ST.legacy = b ? b.legacy : '';
  ST.bridgeError = S.status.bridgeError || '';
  renderState();
  document.getElementById('logout').hidden = !S.status.auth;
  refreshWarnings();
}

/** Licznik playoutów, których legacy nie zbudował (jak licznik ostrzeżeń w menu legacy). */
async function refreshWarnings() {
  if (!S.meta.has('GetPlayoutWarningsCount')) return;
  try { ST.warn = Number(await cmd('GetPlayoutWarningsCount')) || 0; } catch { ST.warn = 0; }
  renderState();
}

/** Studio na antenie (VizRS CG Playout) – w pigułce stanu, widoczne na każdym ekranie. */
async function refreshStudio() {
  if (!S.status?.cg) { ST.studio = null; renderState(); return; }
  try {
    const st = (await api('/api/cg/live/state')).result;
    ST.studio = { air: (st.channels || []).filter((c) => c.on_air).map((c) => c.number), held: (st.channels || []).filter((c) => c.hold).map((c) => c.number) };
  } catch { ST.studio = { down: true, air: [], held: [] }; }
  renderState();
}

// ---------- liczniki w menu (jak w makiecie UI: „Kanały 3”, „Kolekcje 14”) ----------
const len = (cmdName, args) => cmd(cmdName, args).then((r) => (Array.isArray(r) ? r.length : r?.TotalCount ?? r?.Page?.length ?? 0));
/** Widok → [komendy z białej listy, licznik]. Bez którejś komendy licznika nie ma. */
const COUNTS = {
  kanaly: [['GetAllChannels'], () => len('GetAllChannels', { ShowDisabled: true })],
  profile: [['GetAllFFmpegProfiles'], () => len('GetAllFFmpegProfiles')],
  znaki: [['GetAllWatermarks'], () => len('GetAllWatermarks')],
  media: [['GetAllLocalLibraries'], () => len('GetAllLocalLibraries')],
  kolekcje: [['GetAllCollections', 'GetAllSmartCollections', 'GetAllMultiCollections', 'GetPagedRerunCollections'], async () => (await Promise.all([
    len('GetAllCollections'), len('GetAllSmartCollections'), len('GetAllMultiCollections'),
    len('GetPagedRerunCollections', { Query: '', PageNum: 0, PageSize: 1000 })])).reduce((a, b) => a + b, 0)],
  playlisty: [['GetAllPlaylistGroups', 'GetPlaylistsByPlaylistGroupId'], async () => {
    const groups = await cmd('GetAllPlaylistGroups');
    return (await Promise.all(groups.map((g) => len('GetPlaylistsByPlaylistGroupId', { PlaylistGroupId: g.Id })))).reduce((a, b) => a + b, 0);
  }],
  wypelniacze: [['GetAllFillerPresets'], () => len('GetAllFillerPresets')],
  harmonogramy: [['GetAllProgramSchedules'], () => len('GetAllProgramSchedules')],
  bloki: [['GetAllBlocks'], () => len('GetAllBlocks')],
  playouty: [['GetPagedPlayouts'], () => len('GetPagedPlayouts', { Query: '', PageNum: 0, PageSize: 500 })],
};

/** Odświeża licznik jednego widoku w menu (po starcie wszystkie, potem po każdym przerysowaniu tego widoku). */
async function refreshCount(view) {
  const c = COUNTS[view];
  const a = document.querySelector(`.side a[href="#${view}"]`);
  if (!c || !a || !c[0].every(has)) return;
  let n;
  try { n = await c[1](); } catch { return; }
  let el = a.querySelector('.n');
  if (!el) a.append((el = h('span', { class: 'n' })));
  el.textContent = String(n);
  if (view === 'kanaly') refreshChannels();
}

// ---------- wybór kanału w pasku górnym ----------
const CH_KEY = 'vizrs-live-channel';
const store = {
  get: () => { try { return localStorage.getItem(CH_KEY) || ''; } catch { return ''; } },
  set: (v) => { try { localStorage.setItem(CH_KEY, v); } catch { /* bez pamięci w przeglądarce */ } },
};

/** Lista kanałów w wyborze (po starcie i po zmianach na ekranie Kanały); kanał, którego już nie ma = wszystkie. */
async function refreshChannels() {
  const sel = document.getElementById('st-channel');
  if (!has('GetAllChannels')) return;
  let list;
  try { list = await cmd('GetAllChannels', { ShowDisabled: true }); } catch { return; }
  list.sort((a, b) => (parseFloat(a.Number) || 0) - (parseFloat(b.Number) || 0));
  sel.replaceChildren(h('option', { value: '' }, `Wszystkie kanały (${list.length})`),
    ...list.map((c) => h('option', { value: String(c.Number) }, raw(`${c.Number} · ${c.Name}`))));
  const want = S.channel || store.get();
  S.channel = list.some((c) => String(c.Number) === want) ? want : '';
  sel.value = S.channel;
  sel.classList.toggle('on', !!S.channel);
  sel.hidden = false;
}

function channelSelect() {
  const sel = document.getElementById('st-channel');
  S.channel = store.get();
  sel.addEventListener('change', () => {
    S.channel = sel.value;
    store.set(S.channel);
    sel.classList.toggle('on', !!S.channel);
    route(true);
  });
}

/** Pasek górny: konto (gdy zalogowano kontem) albo nazwa stanowiska; klik – okno „Moje konto”. */
function operatorButton() {
  const b = document.getElementById('st-operator');
  const account = () => S.auth.user?.name || '';
  const show = () => {
    const st = operatorName();
    b.textContent = account() ? `konto: ${account()}${st ? ` · ${st}` : ''}` : `operator: ${st || '–'}`;
    b.title = account() ? 'Moje konto: hasło i nazwa stanowiska' : 'Nazwa stanowiska – trafia do dziennika zdarzeń CG Playout';
  };
  show();
  b.addEventListener('click', async () => {
    const input = h('input', { id: 'op-name', maxlength: 40, value: operatorName() });
    const old = h('input', { type: 'password', id: 'pw-old', autocomplete: 'current-password' });
    const p1 = h('input', { type: 'password', id: 'pw-new', autocomplete: 'new-password' });
    const p2 = h('input', { type: 'password', id: 'pw-new2', autocomplete: 'new-password' });
    const body = h('div', { class: 'form' },
      account() ? [h('span', { class: 'dim' }, 'Konto'), h('span', null, h('b', null, account()), ` (${S.auth.user.role === 'admin' ? 'administrator' : 'operator'})`)] : null,
      h('label', { for: 'op-name' }, 'Stanowisko'), input,
      h('span'), h('span', { class: 'dim' }, `Trafia do dziennika zdarzeń CG Playout (ZDEJMIJ, WPUŚĆ, audycje)${account() ? ' obok nazwy konta' : ''}. Pamiętane w tej przeglądarce.`),
      account() ? [
        h('label', { for: 'pw-old' }, 'Obecne hasło'), old,
        h('label', { for: 'pw-new' }, 'Nowe hasło'), p1,
        h('label', { for: 'pw-new2' }, 'Powtórz'), p2,
        h('span'), h('span', { class: 'dim' }, 'Puste pola = hasło bez zmian. Po zmianie inne przeglądarki tego konta zostaną wylogowane.'),
      ] : null);
    if (!(await dialog(account() ? 'Moje konto' : 'Nazwa stanowiska', body, [['Anuluj', false], ['Zapisz', true, 'acc']]))) return;
    operatorName(input.value.trim().slice(0, 40));
    show();
    if (account() && (old.value || p1.value)) {
      if (p1.value !== p2.value) return toast('Nowe hasła się różnią', 'bad');
      try {
        await api('/api/password', { method: 'POST', body: JSON.stringify({ old: old.value, new: p1.value }) });
        toast('Hasło zmienione');
      } catch (e) { toast(e.message, 'bad'); }
    }
  });
}

// ---------- menu: zwijanie do ikon (szeroki ekran, pamiętane) i szuflada (wąski ekran) ----------
const NAV_KEY = 'vizrs-live-nav-min';
function navToggle() {
  const app = document.querySelector('.app');
  const narrow = window.matchMedia('(max-width: 760px)');
  const b = document.getElementById('nav-toggle');
  // podpowiedź z nazwą ekranu – potrzebna, gdy menu pokazuje same ikony
  document.querySelectorAll('.side a').forEach((a) => { a.title ||= a.firstChild?.textContent.trim() || ''; });
  try { app.classList.toggle('nav-min', localStorage.getItem(NAV_KEY) === '1'); } catch { /* bez pamięci w przeglądarce */ }
  const sync = () => b.setAttribute('aria-expanded', String(narrow.matches ? app.classList.contains('nav-open') : !app.classList.contains('nav-min')));
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (narrow.matches) app.classList.toggle('nav-open');
    else {
      const min = app.classList.toggle('nav-min');
      try { localStorage.setItem(NAV_KEY, min ? '1' : '0'); } catch { /* bez pamięci w przeglądarce */ }
    }
    sync();
  });
  const close = () => { if (app.classList.contains('nav-open')) { app.classList.remove('nav-open'); sync(); } };
  window.addEventListener('hashchange', close);
  document.addEventListener('click', (e) => { if (!e.target.closest('.side')) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  narrow.addEventListener('change', () => { app.classList.remove('nav-open'); sync(); });
  sync();
}

function clock() {
  const c = document.getElementById('clock');
  const tick = () => (c.textContent = hms(new Date()));
  tick();
  setInterval(tick, 1000);
}

async function start() {
  clock();
  S.auth = await authState();
  document.getElementById('nav-users').hidden = !(S.auth.accounts && S.auth.user?.role === 'admin');
  navToggle();
  operatorButton();
  channelSelect();
  document.getElementById('st-monitor').addEventListener('click', () => openMonitor());
  document.getElementById('logout').addEventListener('click', async () => { await api('/api/logout', { method: 'POST', body: '' }); location.reload(); });
  try {
    await refreshStatus();
    if (S.status.bridge) {
      const c = await api('/api/commands');
      S.meta = new Map(c.result.map((x) => [x.name, x]));
      refreshWarnings();
    }
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
  }
  setInterval(() => refreshStatus().catch(() => {}), 15000);
  window.addEventListener('hashchange', () => route());
  if (!S.status?.bridge) {
    main.replaceChildren(head('Brak połączenia z mostem'), h('div', { class: 'note err' }, S.status?.bridgeError || 'Serwer panelu nie odpowiada.'),
      h('div', { class: 'note' }, 'Sprawdź, czy ErsatzTV legacy działa z mostem (obraz vizrs-live-legacy) i czy VIZRS_LIVE_BRIDGE_TOKEN = VIZRS_BRIDGE_TOKEN.'),
      btn('Spróbuj ponownie', () => location.reload()));
    return;
  }
  // ekran przerysowany (wejście, zapis, odświeżenie) → jego licznik w menu
  new MutationObserver(() => refreshCount(main.dataset.view)).observe(main, { attributes: true, attributeFilter: ['data-render'] });
  await refreshChannels();
  route();
  Object.keys(COUNTS).forEach(refreshCount);
  refreshStudio();
  setInterval(refreshStudio, 5000);
  startAlarms();
}

start();
desktopBridge();
