// Ramówka dnia (K27, wzorzec ffplayout – PLAN-mcr §7.3): lista plików na jedną datę kanału z playoutem klasycznym,
// godziny wyliczone z długości (GetMediaItemInfo), pasek zapełnienia doby, przekroczenie na czerwono.
// Zapis tylko komendami legacy (bez plików na /config – R2):
//   playlista „VizRS dzień RRRR-MM-DD · k.N” w grupie „VizRS dni” (CreatePlaylist + ReplacePlaylistItems, jak import K11) –
//     legacy nie przyjmuje pozycji harmonogramu z jednym plikiem (ProgramScheduleItemCommandBase.CollectionTypeMustBeValid:
//     Movie/Episode/OtherVideo… = „[CollectionType] is invalid”), więc pliki idą przez playlistę;
//   harmonogram o tej samej nazwie z jedną pozycją: playlista od 00:00 „elastycznie”, tryb „kilka pozycji” = liczba plików,
//     wypełniacz ogona i zapasu do północy (CreateProgramSchedule + ReplaceProgramScheduleItems);
//   ten harmonogram jako zastępczy playoutu na tę jedną datę z rokiem, na pierwszym miejscu (oneday.js, wspólne z K24).
// Godzina „elastycznie”, nie „ściśle”: gdy poprzedni dzień skończy się po północy, ściśle 00:00 przesunęłoby start
// na następną dobę i cały dzień by przepadł (PlayoutModeSchedulerBase.GetStartTimeAfter). Opis: DOKUMENTACJA §12.

import { VIEWS, S, h, head, panel, btn, pill, toast, cmd, dialog, confirmDlg, route, argsFor, cmdNote, missing, missingNote, pad2, raw } from '../core.js';
import { fromLegacy, toReplace } from './harmonogramy.js';
import { emptyContent, dayBar } from '../parts.js';
import { dateKey, parseDate, playoutAlts, putDayAlt, dropDayAlt, dayOf, dayName, parseDayName } from '../oneday.js';
import { parseCsv, parseXml, candidates, MAX_ROWS } from './import.js';

export const DAY = 86400000;
export const MAX_ITEMS = 500;
/** Godzina „elastycznie” legacy czeka na następną północ najwyżej 12 h (MaximumFlexibleWait). */
export const FLEX_WAIT = 12 * 3600000;
export const GROUP = 'VizRS dni';
/** Rodzaje pojedynczych pozycji: CollectionType, zapytanie wyszukiwarki, przedrostek type:, etykieta. */
const KINDS = [
  ['OtherVideo', 'QuerySearchIndexOtherVideos', 'other_video', 'inne wideo'], ['Movie', 'QuerySearchIndexMovies', 'movie', 'film'],
  ['Episode', 'QuerySearchIndexEpisodes', 'episode', 'odcinek'], ['MusicVideo', 'QuerySearchIndexMusicVideos', 'music_video', 'teledysk'],
  ['Song', 'QuerySearchIndexSongs', 'song', 'utwór'], ['Image', 'QuerySearchIndexImages', 'image', 'obraz'],
];
const KIND_PL = Object.fromEntries(KINDS.map((k) => [k[0], k[3]]));
const NEEDS = ['GetPagedPlayouts', 'GetAllProgramSchedules', 'GetProgramScheduleItems', 'CreateProgramSchedule', 'ReplaceProgramScheduleItems',
  'DeleteProgramSchedule', 'GetPlayoutAlternateSchedules', 'ReplacePlayoutAlternateScheduleItems', 'GetAllPlaylistGroups', 'CreatePlaylistGroup',
  'GetPlaylistsByPlaylistGroupId', 'GetPlaylistItems', 'CreatePlaylist', 'ReplacePlaylistItems', 'DeletePlaylist', 'GetMediaItemInfo',
  'GetAllFillerPresets', 'BuildPlayout'];

// ---------- czyste funkcje (testy e2e: page.evaluate(import('/views/dzien.js'))) ----------
/** TimeSpan legacy („01:02:03”, „1.00:00:00”, „00:25:00.1234567”) → ms; zły zapis – 0. */
export function tsMs(s) {
  const m = /^(?:(\d+)\.)?(\d+):(\d\d):(\d\d)(?:\.(\d+))?$/.exec(String(s ?? '').trim());
  if (!m) return 0;
  return (((+(m[1] || 0)) * 24 + +m[2]) * 60 + +m[3]) * 60000 + +m[4] * 1000 + Math.round(Number('0.' + (m[5] || '0')) * 1000);
}
/** ms od północy → „GG:MM:SS” (po końcu doby godziny rosną dalej: „24:05:00”). */
export const clock = (ms) => { const s = Math.floor(ms / 1000); return `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor(s / 60) % 60)}:${pad2(s % 60)}`; };
/** Godziny pozycji od północy: start, koniec; late – zaczyna się po końcu doby (nie poleci), cross – przechodzi przez północ. */
export function dayTimes(items) {
  let t = 0;
  return items.map((it) => {
    const start = t;
    t += Math.max(0, it.ms || 0);
    return { start, end: t, late: start >= DAY, cross: start < DAY && t > DAY };
  });
}
/** Zapełnienie doby: razem, wolne, przekroczenie, pozycje po końcu doby, pozycje bez długości. */
export function dayFill(items) {
  const t = dayTimes(items);
  const total = t.length ? t[t.length - 1].end : 0;
  return { total, free: Math.max(0, DAY - total), over: Math.max(0, total - DAY), late: t.filter((x) => x.late).length, unknown: items.filter((i) => !(i.ms > 0)).length };
}
/** „Zapętl do pełnej doby”: lista powtarzana od początku, dopóki cała następna pozycja mieści się w dobie. */
export function loopToDay(items) {
  const base = items.filter((i) => i.ms > 0);
  const out = items.map((i) => ({ ...i }));
  if (!base.length) return out;
  let total = dayFill(out).total;
  for (let i = 0; out.length < MAX_ITEMS; i = (i + 1) % base.length) {
    if (total + base[i].ms > DAY) break;
    out.push({ ...base[i] });
    total += base[i].ms;
  }
  return out;
}
/** Uwagi do listy przed zapisem: errors blokują zapis, warnings tylko ostrzegają. */
export function dayCheck(items, date, today) {
  const errors = [], warnings = [];
  const f = dayFill(items);
  if (!parseDate(date)) errors.push('Podaj datę dnia.');
  else if (date < today) errors.push(`Dzień ${date} już minął – legacy nie przebudowuje przeszłości.`);
  if (!items.length) errors.push('Lista dnia jest pusta – dodaj pozycje.');
  if (items.length > MAX_ITEMS) errors.push(`Najwyżej ${MAX_ITEMS} pozycji na dzień.`);
  if (f.unknown) errors.push(`${f.unknown} poz. bez długości (legacy nie podał czasu pliku) – usuń je albo poczekaj na skan.`);
  if (f.late) warnings.push(`${f.late} poz. zaczyna się po końcu doby – legacy ich nie zaplanuje (lista kończy się o północy).`);
  else if (f.over) warnings.push(`Ostatnia pozycja kończy się ${clock(f.total)} – zagra w całości i przesunie start następnego dnia o ${clock(f.over)}.`);
  if (items.length && f.total < FLEX_WAIT) warnings.push(`Lista trwa ${clock(f.total)}, krócej niż 12 godzin – legacy zacznie ją od nowa zaraz po końcu, zamiast czekać do północy. Wydłuż listę albo „zapętl do pełnej doby”.`);
  else if (f.free) warnings.push(`Wolne ${clock(f.free)} do północy – wypełni je wypełniacz ogona albo zapasu; bez nich kanał pokaże planszę offline.`);
  if (date === today) warnings.push('Dzień dzisiejszy: przebudowa zmienia ramówkę od teraz, wcześniejsze pozycje już poleciały.');
  return { errors, warnings };
}
/** Pozycje playlisty dnia (ReplacePlaylistItem): każda to jeden plik, w kolejności listy. */
export const playlistArgs = (items) => items.map((it, i) => ({ Index: i, CollectionType: it.type, CollectionId: null, MultiCollectionId: null,
  SmartCollectionId: null, MediaItemId: it.id, PlaybackOrder: 'None', Count: null, PlayAll: false, IncludeInProgramGuide: true }));
/** Pozycja harmonogramu dnia (ReplaceProgramScheduleItem): playlista od 00:00 elastycznie, „kilka pozycji” = n, wypełniacze do północy. */
export function scheduleArgs(playlistId, n, fill = {}) {
  return [toReplace({ ...fromLegacy({ StartType: 'Fixed', PlayoutMode: 'Multiple', PlaybackOrder: 'None', CollectionType: 'Playlist' }), ...emptyContent('Playlist'),
    PlaylistId: playlistId, StartTime: '00:00:00', FixedStartTimeBehavior: 'Flexible', MultipleMode: 'Count', MultipleCount: String(n),
    TailFillerId: fill.tail ?? null, FallbackFillerId: fill.fallback ?? null }, 1)];
}
/** Dni kanału starsze niż n dni przed `today` (RRRR-MM-DD) z listy harmonogramów. */
export function staleDays(schedules, channel, today, n) {
  const d = parseDate(today);
  d.setDate(d.getDate() - n);
  const cut = dateKey(d);
  return schedules.map((s) => ({ s, d: parseDayName(s.Name) })).filter((x) => x.d && x.d.channel === String(channel) && x.d.date < cut)
    .sort((a, b) => a.d.date.localeCompare(b.d.date)).map((x) => ({ ...x.s, date: x.d.date }));
}

// ---------- stan ekranu ----------
const D = { playout: null, date: '', items: [], tail: null, fallback: null, key: '', sched: null, playlist: null, dirty: false, kind: 'OtherVideo', q: '' };
const durs = new Map(); // MediaItemId → ms (GetMediaItemInfo)
const todayKey = () => dateKey(new Date());
const tomorrowKey = () => { const d = new Date(); d.setDate(d.getDate() + 1); return dateKey(d); };

async function duration(id) {
  if (!durs.has(id)) {
    try { durs.set(id, tsMs((await cmd('GetMediaItemInfo', { Id: id }))?.Duration)); } catch { durs.set(id, 0); }
  }
  return durs.get(id);
}
/** Długości po 4 naraz (jak dopasowanie importu K11). */
async function withDurations(items) {
  for (let i = 0; i < items.length; i += 4) await Promise.all(items.slice(i, i + 4).map(async (it) => { it.ms = await duration(it.id); }));
  return items;
}

/** Harmonogram dnia z legacy: pozycja z playlistą, wypełniacze i pliki playlisty. */
async function readDay(sc) {
  const raw = ((await cmd('GetProgramScheduleItems', { Id: sc.Id })) || []).sort((a, b) => a.Index - b.Index);
  const it = raw.find((x) => x.CollectionType === 'Playlist');
  if (!it) return { playlist: null, items: [], tail: null, fallback: null, odd: raw.length > 0 };
  const v = fromLegacy(it);
  const pls = ((await cmd('GetPlaylistItems', { PlaylistId: v.PlaylistId })) || []).sort((a, b) => a.Index - b.Index);
  const items = pls.filter((p) => p.MediaItem?.MediaItemId != null)
    .map((p) => ({ id: p.MediaItem.MediaItemId, type: p.CollectionType, title: p.MediaItem.Name || p.MediaItem.Title || `#${p.MediaItem.MediaItemId}`, ms: 0 }));
  return { playlist: v.PlaylistId, items: await withDurations(items), tail: v.TailFillerId, fallback: v.FallbackFillerId, odd: raw.length !== 1 || pls.length !== items.length };
}

async function load(p, schedules, keepItems) {
  const name = dayName(D.date, p.ChannelNumber);
  D.sched = schedules.find((s) => s.Name === name) || null;
  D.playlist = null;
  D.key = `${p.PlayoutId}|${D.date}`;
  if (!D.sched) { if (!keepItems) { D.items = []; D.tail = null; D.fallback = null; D.dirty = false; } return null; }
  const day = await readDay(D.sched);
  D.playlist = day.playlist;
  if (!keepItems) { D.items = day.items; D.tail = day.tail; D.fallback = day.fallback; D.dirty = false; }
  return day;
}

async function leave() {
  return !D.dirty || confirmDlg('Niezapisana lista dnia', 'Lista dnia ma niezapisane zmiany. Porzucić je?', 'Porzuć');
}

// ---------- zapis, usunięcie, sprzątanie ----------
async function dayGroup(create) {
  const g = ((await cmd('GetAllPlaylistGroups')) || []).find((x) => x.Name === GROUP);
  if (g || !create) return g?.Id ?? null;
  const r = await cmd('CreatePlaylistGroup', { Name: GROUP });
  const id = r?.Id ?? r?.PlaylistGroupId ?? ((await cmd('GetAllPlaylistGroups')) || []).find((x) => x.Name === GROUP)?.Id;
  if (!Number.isInteger(id)) throw new Error('legacy nie podał grupy playlist „VizRS dni”');
  return id;
}
const playlistByName = async (gid, name) => (gid == null ? null : ((await cmd('GetPlaylistsByPlaylistGroupId', { PlaylistGroupId: gid })) || []).find((x) => x.Name === name)?.Id ?? null);

async function save(p) {
  const chk = dayCheck(D.items, D.date, todayKey());
  if (chk.errors.length) return toast(chk.errors[0], 'bad');
  const name = dayName(D.date, p.ChannelNumber);
  const made = { sc: null, pl: null };
  let how;
  try {
    let sc = ((await cmd('GetAllProgramSchedules')) || []).find((s) => s.Name === name) || null;
    const gid = await dayGroup(true);
    let pl = sc && D.sched?.Id === sc.Id ? D.playlist : null;
    pl ??= await playlistByName(gid, name);
    if (pl == null) {
      const r = await cmd('CreatePlaylist', { PlaylistGroupId: gid, Name: name });
      pl = r?.Id ?? r?.PlaylistId;
      if (!Number.isInteger(pl)) throw new Error('legacy nie podał identyfikatora playlisty dnia');
      made.pl = pl;
    }
    await cmd('ReplacePlaylistItems', { PlaylistId: pl, Name: name, Items: playlistArgs(D.items) });
    if (!sc) {
      const r = await cmd('CreateProgramSchedule', argsFor('CreateProgramSchedule', { Name: name, FixedStartTimeBehavior: 'Flexible',
        KeepMultiPartEpisodesTogether: false, TreatCollectionsAsShows: false, ShuffleScheduleItems: false, RandomStartPoint: false }));
      if (!Number.isInteger(r?.ProgramScheduleId)) throw new Error('legacy nie podał id harmonogramu dnia');
      sc = { Id: r.ProgramScheduleId, Name: name };
      made.sc = sc.Id;
    }
    await cmd('ReplaceProgramScheduleItems', { ProgramScheduleId: sc.Id, Items: scheduleArgs(pl, D.items.length, D) });
    const alt = await putDayAlt(p.PlayoutId, sc.Id, D.date);
    if (alt.changed) how = 'legacy przebuduje playout sam (Refresh), jeśli ten dzień jest już zbudowany – inaczej zbuduje go z tą listą później';
    else {
      // harmonogram tej daty się nie zmienił – legacy sam nie przebuduje (Refresh robi tylko przy zmianie harmonogramu dnia
      // i przy zmianie pozycji harmonogramu głównego), więc przebudowę zleca panel
      await cmd('BuildPlayout', { PlayoutId: p.PlayoutId, Mode: 'Refresh' });
      how = 'panel zlecił przebudowę playoutu (Refresh – postęp serii zostaje), EPG odświeży się za chwilę';
    }
  } catch (e) {
    if (made.sc != null) await cmd('DeleteProgramSchedule', { ProgramScheduleId: made.sc }).catch(() => {});
    if (made.pl != null) await cmd('DeletePlaylist', { PlaylistId: made.pl }).catch(() => {});
    return toast('Legacy odrzucił zapis dnia: ' + e.message, 'bad');
  }
  toast(`${name}: zapisano ${D.items.length} poz. jako harmonogram zastępczy na ${D.date}; ${how}.`, 'ok');
  D.dirty = false;
  D.key = '';
  route(true);
}

/** Usunięcie dnia z legacy: wiersz zastępczy, harmonogram i playlista dnia. */
async function removeDay(p, sc, date) {
  await dropDayAlt(p.PlayoutId, sc.Id);
  const pl = (await readDay(sc).catch(() => null))?.playlist ?? await playlistByName(await dayGroup(false), sc.Name);
  await cmd('DeleteProgramSchedule', { ProgramScheduleId: sc.Id });
  if (pl != null) await cmd('DeletePlaylist', { PlaylistId: pl }).catch(() => {});
  return date;
}

async function deleteCurrent(p) {
  if (!D.sched) return toast('Ten dzień nie jest zapisany w ErsatzTV.', 'bad');
  if (!await confirmDlg('Usuń dzień', `Usunąć ramówkę dnia ${D.date} kanału ${p.ChannelNumber} z ErsatzTV (harmonogram zastępczy, harmonogram i playlistę „${D.sched.Name}”)? Kanał wróci tego dnia do zwykłego harmonogramu; legacy przebuduje playout sam, jeśli ten dzień jest już zbudowany.`, 'Usuń')) return;
  try { await removeDay(p, D.sched, D.date); } catch (e) { return toast('Legacy odrzucił usunięcie dnia: ' + e.message, 'bad'); }
  toast(`Usunięto ramówkę dnia ${D.date}.`, 'ok');
  D.dirty = false;
  D.key = '';
  route(true);
}

async function cleanup(p) {
  const input = h('input', { id: 'dz-old', type: 'number', min: 0, max: 3650, step: 1, value: '7', 'aria-label': 'Dni wstecz' });
  const ok = await dialog('Usuń stare dni', h('div', { class: 'form' },
    h('label', { for: 'dz-old' }, 'Starsze niż (dni)'), input,
    h('span'), h('span', { class: 'dim' }, `Kanał ${p.ChannelNumber}: harmonogramy „VizRS dzień …” z datą sprzed tylu dni (0 – wszystkie przed dzisiaj), z ich wierszami zastępczymi i playlistami.`)),
  [['Anuluj', false], ['Dalej', true, 'acc']]);
  if (!ok) return;
  const n = Number(input.value);
  if (!Number.isInteger(n) || n < 0 || n > 3650) return toast('Podaj liczbę dni od 0 do 3650.', 'bad');
  let old;
  try { old = staleDays((await cmd('GetAllProgramSchedules')) || [], p.ChannelNumber, todayKey(), n); } catch (e) { return toast('Legacy nie podał harmonogramów: ' + e.message, 'bad'); }
  if (!old.length) return toast(`Kanał ${p.ChannelNumber}: nie ma dni starszych niż ${n} dni.`);
  const sure = await dialog('Usuń stare dni', h('div', null, h('p', null, `Usunąć z ErsatzTV ${old.length} dni kanału ${p.ChannelNumber}? Tego nie da się cofnąć.`),
    h('ul', { id: 'dz-old-list' }, old.map((s) => h('li', null, raw(s.Name))))), [['Anuluj', false], ['Usuń', true, 'danger']]);
  if (!sure) return;
  let done = 0;
  for (const s of old) {
    try { await removeDay(p, s, s.date); done++; } catch (e) { toast(`${s.Name}: legacy odrzucił usunięcie – ${e.message}`, 'bad'); route(true); return; }
  }
  toast(`Usunięto ${done} dni kanału ${p.ChannelNumber}.`, 'ok');
  route(true);
}

// ---------- ekran ----------
VIEWS.dzien = async () => {
  const title = 'Ramówka dnia';
  const desc = 'Lista plików na jedną datę kanału z playoutem klasycznym – godziny z długości plików, jak w ffplayout. Zapis: harmonogram zastępczy legacy na tę datę.';
  const miss = missing(NEEDS);
  if (miss.length) return [head(title, desc), missingNote(miss)];
  const [pg, schedules, fillers] = await Promise.all([cmd('GetPagedPlayouts', { Query: '', PageNum: 0, PageSize: 500 }), cmd('GetAllProgramSchedules'), cmd('GetAllFillerPresets')]);
  const playouts = (pg?.Page || []).filter((x) => x.ScheduleKind === 'Classic')
    .sort((a, b) => String(a.ChannelNumber).localeCompare(String(b.ChannelNumber), 'pl', { numeric: true }));
  if (!playouts.length) return [head(title, desc), h('div', { class: 'note' }, 'Nie ma kanału z playoutem klasycznym (harmonogram) – ramówka dnia działa tylko z nim. Załóż playout w Playoutach.')];
  if (!playouts.some((x) => x.PlayoutId === D.playout)) {
    D.playout = (playouts.find((x) => S.channel && String(x.ChannelNumber) === S.channel) || playouts[0]).PlayoutId;
    D.key = '';
  }
  if (!parseDate(D.date)) { D.date = tomorrowKey(); D.key = ''; }
  const p = playouts.find((x) => x.PlayoutId === D.playout);
  let odd = false;
  if (D.key !== `${p.PlayoutId}|${D.date}`) odd = !!(await load(p, schedules, D.dirty))?.odd;
  let alts = null;
  try { alts = await playoutAlts(p.PlayoutId); } catch { /* bez listy zastępczych – bez ostrzeżeń */ }
  const schedName = (id) => schedules.find((s) => s.Id === id)?.Name || `#${id}`;
  const others = alts ? alts.alts.filter((a) => dayOf(a) === D.date && a.ProgramScheduleId !== D.sched?.Id) : [];
  const days = schedules.map((s) => ({ s, d: parseDayName(s.Name) })).filter((x) => x.d && x.d.channel === String(p.ChannelNumber))
    .sort((a, b) => a.d.date.localeCompare(b.d.date));

  // kanał, data, zapisane dni
  const chSel = h('select', { id: 'dz-channel', 'aria-label': 'Kanał' }, playouts.map((x) => h('option', { value: String(x.PlayoutId) }, raw(`${x.ChannelNumber} · ${x.ChannelName}`))));
  chSel.value = String(p.PlayoutId);
  const dateIn = h('input', { id: 'dz-date', type: 'date', value: D.date, 'aria-label': 'Data' });
  const go = async (playout, date, keep) => {
    if (!keep && !await leave()) { chSel.value = String(D.playout); dateIn.value = D.date; return; }
    D.playout = playout; D.date = date; D.key = ''; if (!keep) D.dirty = false;
    route(true);
  };
  chSel.addEventListener('change', () => go(Number(chSel.value), D.date));
  dateIn.addEventListener('change', () => { if (parseDate(dateIn.value)) go(D.playout, dateIn.value); });
  const pick = panel('Kanał i data', null, h('div', { class: 'form' },
    h('label', { for: 'dz-channel' }, 'Kanał'), chSel, h('label', { for: 'dz-date' }, 'Data'), dateIn,
    h('span', null, 'Zapisane dni'), h('div', { class: 'bar', id: 'dz-days' }, days.length
      ? days.map((x) => btn(x.d.date, () => go(p.PlayoutId, x.d.date), x.d.date === D.date ? 'acc' : (x.d.date < todayKey() ? 'dim' : null)))
      : h('span', { class: 'dim' }, 'brak – kanał ma tylko zwykły harmonogram'))),
  h('div', { class: 'pad' }, D.sched ? pill(`zapisany: ${D.sched.Name}`, 'ok') : pill('dzień niezapisany w ErsatzTV', 'warn'), ' ',
    D.dirty ? pill('niezapisane zmiany', 'warn') : null),
  others.length ? h('div', { class: 'note err', id: 'dz-other' }, `Na ${D.date} kanał ma już harmonogram zastępczy na tę jedną datę: `,
    others.map((a) => `„${schedName(a.ProgramScheduleId)}”`).join(', '),
    /^Nagła emisja/.test(schedName(others[0].ProgramScheduleId)) ? ' (nagła emisja „zachowaj odcinek”, Sloty na żywo)' : '',
    '. Zapis ramówki dnia postawi ją przed nim i tego dnia legacy weźmie listę dnia; nagła emisja z „zachowaj odcinek” na dzień z ramówką dnia nie zadziała.') : null,
  odd ? h('div', { class: 'note err' }, 'Harmonogram tego dnia zmieniono poza ramówką dnia (inne pozycje albo pliki) – ponowny zapis zastąpi go listą z tego ekranu.') : null);

  // lista dnia
  const listBox = h('div', { id: 'dz-list' });
  const barBox = h('div', { id: 'dz-bar' });
  const checkBox = h('div', { id: 'dz-check' });
  const changed = () => { D.dirty = true; render(); };
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= D.items.length) return; [D.items[i], D.items[j]] = [D.items[j], D.items[i]]; changed(); };
  function render() {
    const t = dayTimes(D.items);
    const f = dayFill(D.items);
    barBox.replaceChildren(dayBar(D.items.map((it, i) => ({ start: Math.floor(t[i].start / 60000), end: Math.min(1440, Math.ceil(t[i].end / 60000)), label: it.title, cls: t[i].late || t[i].cross ? 'bad' : null }))
      .filter((s) => s.start < 1440), { label: 'Zapełnienie doby', empty: 'pusta doba' }),
    h('div', { class: 'bar pad', id: 'dz-fill' }, pill(`zapełnienie ${clock(Math.min(f.total, DAY))} z 24:00:00`, f.total >= DAY ? 'ok' : 'warn'),
      f.free ? pill(`wolne ${clock(f.free)}`) : null, f.over ? pill(`przekroczenie ${clock(f.over)}`, 'bad') : null, pill(`${D.items.length} poz.`)));
    listBox.replaceChildren(D.items.length ? h('div', { class: 'tw' }, h('table', null,
      h('thead', null, h('tr', null, ['#', 'Start', 'Koniec', 'Tytuł', 'Rodzaj', 'Długość', ''].map((x) => h('th', null, x)))),
      h('tbody', null, D.items.map((it, i) => h('tr', { class: t[i].late || t[i].cross ? 'over' : null, 'data-dz-row': String(i) },
        h('td', { class: 'num dim' }, String(i + 1)), h('td', { class: 'num' }, clock(t[i].start)), h('td', { class: 'num' }, clock(t[i].end)),
        h('td', { class: 'w' }, raw(it.title), t[i].late ? h('span', { class: 'dim' }, ' – po końcu doby, nie poleci') : t[i].cross ? h('span', { class: 'dim' }, ' – przez północ') : null),
        h('td', null, KIND_PL[it.type] || it.type), h('td', { class: 'num' }, it.ms > 0 ? clock(it.ms) : pill('brak', 'bad')),
        h('td', { class: 'acts' }, btn('↑', () => move(i, -1)), btn('↓', () => move(i, 1)), btn('✕', () => { D.items.splice(i, 1); changed(); })))))))
      : h('div', { class: 'empty' }, 'Lista dnia jest pusta. Dodaj pozycje z wyszukiwarki niżej albo z pliku.'));
    const c = D.items.length ? dayCheck(D.items, D.date, todayKey()) : { errors: [], warnings: [] };  // pusta lista – komunikat w tabeli
    checkBox.replaceChildren(...c.errors.map((e) => h('div', { class: 'note err' }, e)), ...c.warnings.map((w) => h('div', { class: 'note' }, w)));
  }
  render();

  // wypełniacze do północy
  const fillSel = (id, label, kind, value, set) => {
    const s = h('select', { id, 'aria-label': label }, h('option', { value: '' }, '— brak —'),
      fillers.filter((x) => x.FillerKind === kind).map((x) => h('option', { value: String(x.Id) }, raw(x.Name))));
    s.value = value != null ? String(value) : '';
    s.addEventListener('change', () => { set(s.value ? Number(s.value) : null); D.dirty = true; });
    return s;
  };
  const fill = h('div', { class: 'form' },
    h('label', { for: 'dz-tail' }, 'Ogon'), fillSel('dz-tail', 'Wypełniacz ogona', 'Tail', D.tail, (v) => (D.tail = v)),
    h('label', { for: 'dz-fallback' }, 'Zapas'), fillSel('dz-fallback', 'Wypełniacz zapasowy', 'Fallback', D.fallback, (v) => (D.fallback = v)),
    h('span'), h('span', { class: 'dim' }, 'Po końcu listy do północy: najpierw ogon (pozycje, które się mieszczą), resztę zapas; bez nich – plansza offline.'));

  // wyszukiwarka
  const kindSel = h('select', { id: 'dz-kind', 'aria-label': 'Rodzaj pozycji' }, KINDS.map(([k, , , t]) => h('option', { value: k }, t)));
  kindSel.value = D.kind;
  const q = h('input', { id: 'dz-q', type: 'search', value: D.q, placeholder: 'szukaj, np. Pogoda albo tag:info', 'aria-label': 'Szukaj pozycji', autocomplete: 'off' });
  const results = h('div', { class: 'picks', id: 'dz-results', role: 'listbox', 'aria-label': 'Wyniki' });
  let seq = 0, timer = null;
  const add = async (card) => {
    if (D.items.length >= MAX_ITEMS) return toast(`Najwyżej ${MAX_ITEMS} pozycji na dzień.`, 'bad');
    const it = { id: card.MediaItemId, type: D.kind, title: card.Title || `#${card.MediaItemId}`, ms: await duration(card.MediaItemId) };
    D.items.push(it);
    changed();
    if (!(it.ms > 0)) toast(`${it.title}: legacy nie podał długości pliku.`, 'bad');
  };
  const search = async () => {
    clearTimeout(timer);
    const k = KINDS.find((x) => x[0] === D.kind);
    const my = ++seq;
    results.replaceChildren(h('span', { class: 'dim' }, 'Szukam…'));
    try {
      const qq = q.value.trim();
      const r = await cmd(k[1], { Query: qq ? `type:${k[2]} AND (${qq})` : `type:${k[2]}`, PageNumber: 1, PageSize: 30 });
      if (my !== seq) return;
      const cards = r?.Cards || [];
      results.replaceChildren(...(cards.length ? cards.map((c) => h('button', { type: 'button', role: 'option', title: c.Subtitle || '', onclick: () => add(c) },
        '+ ', raw(c.Title || `#${c.MediaItemId}`), c.Subtitle ? h('span', { class: 'dim' }, raw(' · ' + c.Subtitle)) : null)) : [h('span', { class: 'dim' }, 'Nic nie znaleziono.')]));
    } catch (e) { if (my === seq) results.replaceChildren(h('span', { class: 'err' }, e.message)); }
  };
  kindSel.addEventListener('change', () => { D.kind = kindSel.value; search(); });
  q.addEventListener('input', () => { D.q = q.value; clearTimeout(timer); timer = setTimeout(search, 250); });
  search();

  // narzędzia listy
  const loop = () => { const before = D.items.length; D.items = loopToDay(D.items); if (D.items.length === before) return toast('Nic nie dołożono – lista jest pusta albo doba już pełna.'); toast(`Dołożono ${D.items.length - before} poz. – lista powtórzona do pełnej doby.`, 'ok'); changed(); };
  const copyTo = async () => {
    if (!D.items.length) return toast('Lista dnia jest pusta – nie ma czego kopiować.', 'bad');
    const input = h('input', { id: 'dz-copy', type: 'date', value: '', 'aria-label': 'Data docelowa' });
    const ok = await dialog('Kopiuj dzień na datę', h('div', { class: 'form' }, h('label', { for: 'dz-copy' }, 'Na datę'), input,
      h('span'), h('span', { class: 'dim' }, 'Lista trafi do edytora na tę datę – sprawdź ją i zapisz. Jeśli tamten dzień jest zapisany, zapis zastąpi jego listę.')),
    [['Anuluj', false], ['Kopiuj', true, 'acc']]);
    if (!ok) return;
    if (!parseDate(input.value)) return toast('Podaj datę docelową.', 'bad');
    if (input.value < todayKey()) return toast('Data docelowa już minęła.', 'bad');
    D.dirty = true;
    await go(p.PlayoutId, input.value, true);
  };
  const fromFile = async () => {
    const file = h('input', { type: 'file', id: 'dz-file', accept: '.csv,.txt,.tsv,.xml,text/csv,text/plain,application/xml,text/xml', 'aria-label': 'Plik ramówki' });
    const ok = await dialog('Lista dnia z pliku', h('div', { class: 'form' }, h('label', { for: 'dz-file' }, 'Plik'), file,
      h('span'), h('span', { class: 'dim' }, 'CSV albo XML jak w imporcie ramówki (Playlisty). Pozycje dopasowane jednoznacznie po tytule albo nazwie pliku trafią na koniec listy; pozostałe są pomijane.')),
    [['Anuluj', false], ['Wczytaj', true, 'acc']]);
    const f = ok && file.files?.[0];
    if (!f) return;
    if (f.size > 2 * 1024 * 1024) return toast('Plik większy niż 2 MB – podziel ramówkę.', 'bad');
    let rows;
    try { const text = await f.text(); rows = /\.xml$/i.test(f.name) || /^\s*</.test(text) ? parseXml(text) : parseCsv(text); } catch (e) { return toast('Nie da się odczytać pliku: ' + e.message, 'bad'); }
    if (!rows.length || rows.length > MAX_ROWS) return toast(rows.length ? `Za dużo pozycji (${rows.length}) – najwyżej ${MAX_ROWS}.` : 'W pliku nie ma pozycji.', 'bad');
    toast(`Dopasowuję ${rows.length} pozycji…`);
    const cache = new Map();
    for (let i = 0; i < rows.length; i += 4) await Promise.all(rows.slice(i, i + 4).map(async (r) => { r.cands = await candidates(r, cache); }));
    const hit = rows.filter((r) => r.cands.length === 1 && !r.cands[0].loose).map((r) => ({ id: r.cands[0].id, type: r.cands[0].type, title: r.cands[0].title, ms: 0 }));
    if (D.items.length + hit.length > MAX_ITEMS) return toast(`Lista przekroczyłaby ${MAX_ITEMS} pozycji.`, 'bad');
    D.items.push(...await withDurations(hit));
    toast(`Z pliku: ${hit.length} z ${rows.length} pozycji (pominięte: niedopasowane albo niejednoznaczne – dodaj je z wyszukiwarki).`, hit.length ? 'ok' : 'bad');
    changed();
  };
  const epgBox = h('div', { id: 'dz-epg' });
  const epg = async () => {
    if (!missing(['GetFuturePlayoutItemsById']).length) {
      try {
        const page = (await cmd('GetFuturePlayoutItemsById', { PlayoutId: p.PlayoutId, ShowFiller: true, PageNum: 0, PageSize: 1000 }))?.Page || [];
        const rows = page.filter((it) => dateKey(new Date(it.Start)) === D.date);
        const hm = (s) => { const d = new Date(s); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; };
        epgBox.replaceChildren(rows.length ? h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Start', 'Tytuł'].map((x) => h('th', null, x)))),
          h('tbody', null, rows.map((it) => h('tr', null, h('td', { class: 'num' }, hm(it.Start)), h('td', null, it.Title || '—')))))) :
          h('div', { class: 'empty' }, 'Legacy nie zbudował jeszcze tego dnia (albo playout się nie zbudował) – EPG pokaże go po przebudowie.'));
      } catch (e) { epgBox.replaceChildren(h('div', { class: 'note err' }, 'Legacy nie podał EPG: ' + e.message)); }
    } else epgBox.replaceChildren(missingNote(['GetFuturePlayoutItemsById']));
  };

  return [
    head(title, desc, btn('Usuń stare dni…', () => cleanup(p))),
    pick,
    panel(`Lista dnia · ${D.date} · kanał ${p.ChannelNumber}`, h('span', { class: 'bar' },
      btn('Zapętl do pełnej doby', loop), btn('Kopiuj dzień na datę…', copyTo), btn('Z pliku…', fromFile),
      btn('Wyczyść', () => { if (D.items.length) { D.items = []; changed(); } })),
    barBox, checkBox, listBox, fill,
    h('div', { class: 'bar pad' }, btn('Zapisz dzień w ErsatzTV', () => save(p), 'acc'), D.sched ? btn('Usuń ten dzień…', () => deleteCurrent(p), 'danger') : null),
    cmdNote('CreatePlaylist', 'ReplacePlaylistItems', 'CreateProgramSchedule', 'ReplaceProgramScheduleItems', 'ReplacePlayoutAlternateScheduleItems', 'BuildPlayout')),
    panel('Dodaj pozycje', h('span', { class: 'dim' }, 'pojedyncze pliki z bibliotek – jak w Przeglądarce'),
      h('div', { class: 'form' }, h('label', { for: 'dz-kind' }, 'Rodzaj'), kindSel, h('label', { for: 'dz-q' }, 'Szukaj'), q), results,
      cmdNote('QuerySearchIndex…', 'GetMediaItemInfo')),
    panel('Co zbudował legacy (EPG)', btn('Pokaż', epg), epgBox),
  ];
};
