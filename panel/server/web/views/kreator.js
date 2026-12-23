// Kreator szablonu dnia (K25, K26): bloki godzinowe (start, czas, źródło, kolejność) jak w szablonie generatora ffplayout.
// Wspólne dla obu rodzajów zapisu (PLAN-mcr §5):
//   – harmonogram klasyczny (K25) – pozycje o stałej godzinie w trybie „przez określony czas”; zapis dostarcza
//     harmonogramy.js (adapter `classic`), bo zna pozycje ReplaceProgramScheduleItem;
//   – bloki i szablon dnia playoutu blokowego (K26) – blok legacy o długości bloku kreatora z jedną pozycją (źródło),
//     szablon dnia z godzinami bloków, opcjonalnie przypisanie szablonu w kalendarzu playoutu blokowego.
// Ograniczenia bloków legacy (TemplateEditor.razor, ReplaceBlockItemsHandler): długość – wielokrotność 5 min (5–1440),
// start – co 5 min, blok w szablonie kończy się najpóźniej o 24:00; nazwy do 50 znaków, unikalne w grupie.

import { h, btn, cmd, dialog, toast, has, raw } from '../core.js';
import { parseTimeSpan } from '../form.js';
import { cards, countQuery } from './listy.js';
import { contentPicker, emptyContent, dayBar, minutesOf, hhmm, span } from '../parts.js';
import { calItemFromVm } from './kalendarz.js';
import { newWhen, DAYS } from '../when.js';

export const WIZ_KINDS = ['Collection', 'SmartCollection', 'SearchQuery'];
const WIZ_ORDERS = [['Shuffle', 'losowo (tasuj)'], ['Chronological', 'po kolei']];
const ORDER_TEXT = Object.fromEntries(WIZ_ORDERS);
const NAME_MAX = 50; // nazwy bloków, szablonów i grup w legacy
export const BLOCK_CMDS = ['GetAllBlockGroups', 'CreateBlockGroup', 'DeleteBlockGroup', 'GetAllBlocks', 'CreateBlock', 'DeleteBlock', 'ReplaceBlockItems',
  'GetAllTemplateGroups', 'CreateTemplateGroup', 'DeleteTemplateGroup', 'GetAllTemplates', 'CreateTemplate', 'DeleteTemplate', 'ReplaceTemplateItems'];
const CAL_CMDS = ['GetPagedPlayouts', 'GetPlayoutTemplates', 'ReplacePlayoutTemplateItems'];

/** „gg:mm” (godzina 0–23) → minuty od północy albo null. */
export const parseStart = (s) => { const t = parseTimeSpan(String(s || '').trim()); return t && !t.includes('.') ? minutesOf(t) : null; };
/** Czas bloku „gg:mm” (do 24:00) albo TimeSpan legacy („1.00:00:00”) → minuty albo null. */
export function parseDur(s) {
  const v = String(s || '').trim();
  const m = /^(?:(\d+)\.)?(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(v);
  if (!m || +m[3] > 59 || (m[4] && +m[4] > 0)) return null;
  const min = (+(m[1] || 0) * 24 + +m[2]) * 60 + +m[3];
  return min >= 1 && min <= 1440 ? min : null;
}
const hasSource = (c) => (c?.CollectionType === 'SearchQuery' ? !!c.SearchQuery : c?.CollectionId != null || c?.SmartCollectionId != null);
/** Klucz treści jak CollectionKey w legacy. */
const sourceKey = (c) => [c.CollectionType, c.CollectionId, c.SmartCollectionId, c.CollectionType === 'SearchQuery' ? c.SearchQuery : ''].join('|');
const shortLabel = (b) => String(b.label || '').replace(/^[^:]*: /, '');

/**
 * Kontrola bloków przed zapisem: blocks = [{ start, dur (minuty albo null), content (pola treści), order, label }] w kolejności wierszy.
 * mode 'classic' (K25) albo 'blocks' (K26). Błędy blokują zapis (brak pól, źródła, nakładanie, kolejność godzin – najwyżej jedno
 * przejście przez północ; klasyczny: dwie kolejności jednej treści; blokowy: siatka 5 min i blok przez północ); ostrzeżenia nie
 * (luki, niepełna doba). Zwraca { errors, warnings, total (minuty), abs (starty bezwzględne) }.
 */
export function checkBlocks(blocks, { mode = 'classic' } = {}) {
  const errors = [], warnings = [];
  const n = (i) => `Blok ${i + 1}`;
  const blk = mode === 'blocks';
  if (!blocks.length) errors.push('Dodaj co najmniej jeden blok.');
  blocks.forEach((b, i) => {
    if (b.start == null) errors.push(`${n(i)}: podaj godzinę startu gg:mm (00:00–23:59).`);
    else if (blk && b.start % 5) errors.push(`${n(i)}: w playoucie blokowym godzina startu co 5 minut (jak w legacy) – np. ${hhmm(b.start - (b.start % 5))}.`);
    if (b.dur == null) errors.push(`${n(i)}: podaj czas bloku gg:mm (od 00:01 do 24:00).`);
    else if (blk && b.dur % 5) errors.push(`${n(i)}: blok legacy trwa wielokrotność 5 minut (od 00:05 do 24:00).`);
    if (!hasSource(b.content)) errors.push(`${n(i)}: wybierz źródło (kolekcję, inteligentną kolekcję albo zapytanie wyszukiwania).`);
  });
  if (errors.length) return { errors, warnings, total: 0, abs: [] };
  if (!blk) {
    // harmonogram klasyczny: ta sama treść w kilku pozycjach musi mieć jedną kolejność (w blokach legacy historia jest per kolejność)
    const orders = new Map();
    for (const [i, b] of blocks.entries()) {
      const k = sourceKey(b.content);
      if (orders.has(k) && orders.get(k).order !== b.order) {
        errors.push(`${n(orders.get(k).i)} i ${n(i)}: to samo źródło (${b.label}) raz losowo, raz po kolei – legacy wymaga jednej kolejności dla tej samej treści.`);
      } else if (!orders.has(k)) orders.set(k, { order: b.order, i });
    }
  }
  // starty bezwzględne: przejście przez północ dokłada dobę; więcej niż doba od pierwszego bloku = bloki nie po kolei
  const abs = [];
  let off = 0;
  blocks.forEach((b, i) => { if (i && b.start + off < abs[i - 1]) off += 1440; abs.push(b.start + off); });
  const span24 = (a, b) => `${hhmm(a)}–${hhmm(b)}`;
  for (let i = 1; i < blocks.length; i++) {
    const end = abs[i - 1] + blocks[i - 1].dur;
    if (abs[i] - abs[0] >= 1440) {
      errors.push(`${n(i)} (${hhmm(abs[i])}) nie jest po kolei – ułóż bloki w kolejności godzin (najwyżej jedno przejście przez północ).`);
      return { errors, warnings, total: 0, abs };
    }
    if (abs[i] < end) errors.push(`${n(i)} (start ${hhmm(abs[i])}) nakłada się na ${n(i - 1)} (${span24(abs[i - 1], end)}).`);
    else if (abs[i] > end) warnings.push(`Luka ${span24(end, abs[i])} między blokiem ${i} a ${i + 1}.`);
  }
  const last = blocks.length - 1;
  const endLast = abs[last] + blocks[last].dur;
  if (endLast > abs[0] + 1440) errors.push(`${n(last)} (${span24(abs[last], endLast)}) nakłada się na ${n(0)} następnego dnia (start ${hhmm(abs[0])}).`);
  else if (endLast < abs[0] + 1440) warnings.push(`Luka ${span24(endLast, abs[0])} ${blocks.length > 1 ? `między blokiem ${last + 1} a 1 (następnego dnia)` : 'do startu bloku następnego dnia'}.`);
  if (blk) {
    blocks.forEach((b, i) => {
      if ((b.start % 1440) + b.dur > 1440) {
        errors.push(`${n(i)} (${span24(b.start, b.start + b.dur)}) przechodzi przez północ – w szablonie dnia legacy blok kończy się najpóźniej o 24:00. Podziel go na dwa (do 24:00 i od 00:00).`);
      }
    });
  }
  const total = blocks.reduce((t, b) => t + b.dur, 0);
  if (!errors.length && total < 1440) {
    warnings.push(`Bloki dają razem ${span(total).slice(0, 5)} z 24:00 – niepełna doba. ${blk
      ? 'W lukach legacy pokaże martwe powietrze wg deco (wypełniacz deco albo plansza offline).'
      : 'W lukach legacy pokaże wypełniacz zapasowy albo planszę offline.'}`);
  }
  return { errors, warnings, total, abs };
}

/**
 * K26: bloki kreatora → bloki legacy i pozycje szablonu dnia (czysta funkcja). taken = nazwy bloków zajęte w grupie.
 * Zwraca [{ Name, Minutes, StartTime, StopScheduling, Items: [ReplaceBlockItem] }] wg godziny startu w dobie.
 */
export function blocksToTemplate(blocks, { stop = 'BeforeDurationEnd', taken = [] } = {}) {
  const used = new Set(taken);
  const uniq = (base) => {
    let name = base.slice(0, NAME_MAX).trim();
    for (let k = 2; used.has(name); k++) name = `${base.slice(0, NAME_MAX - 3 - String(k).length).trim()} (${k})`;
    used.add(name);
    return name;
  };
  return blocks.map((b) => ({ b, start: b.start % 1440 })).sort((x, y) => x.start - y.start).map(({ b, start }) => ({
    Name: uniq(`${hhmm(start)} ${shortLabel(b)}`), Minutes: b.dur, StartTime: span(start), StopScheduling: stop,
    Items: [{
      Index: 0, CollectionType: b.content.CollectionType, CollectionId: b.content.CollectionId ?? null, MultiCollectionId: null,
      SmartCollectionId: b.content.SmartCollectionId ?? null, MediaItemId: null, SearchTitle: b.content.SearchTitle || '', SearchQuery: b.content.SearchQuery || '',
      PlaybackOrder: b.order, IncludeInProgramGuide: true, DisableWatermarks: false, WatermarkIds: [], GraphicsElementIds: [],
    }],
    _label: b.label, _order: b.order,
  }));
}

/** Czy źródła bloków mają pozycje (pusta kolekcja zatrzymuje budowę playoutu). Zwraca { errors, warnings }. */
async function sourceSizes(blocks) {
  const errors = [], warnings = [];
  const seen = new Set();
  let smart = null;
  for (const b of blocks) {
    const c = b.content;
    const k = sourceKey(c);
    if (seen.has(k)) continue;
    seen.add(k);
    try {
      let count = null;
      if (c.CollectionType === 'Collection' && has('GetCollectionCards')) count = cards(await cmd('GetCollectionCards', { Id: c.CollectionId })).length;
      else if (c.CollectionType === 'SmartCollection' && has('GetAllSmartCollections') && has('QuerySearchIndexAllItems')) {
        smart ??= await cmd('GetAllSmartCollections');
        const q = smart.find((x) => x.Id === c.SmartCollectionId)?.Query;
        if (q == null) { errors.push(`Źródło „${b.label}”: nie ma takiej inteligentnej kolekcji w legacy.`); continue; }
        count = await countQuery(q);
      } else if (c.CollectionType === 'SearchQuery' && has('QuerySearchIndexAllItems')) count = await countQuery(c.SearchQuery);
      if (count === 0) errors.push(`Źródło „${b.label}” jest puste – pusta treść zatrzymuje budowę playoutu.`);
      else if (count == null) warnings.push(`Źródło „${b.label}”: nie sprawdzono, czy ma pozycje.`);
    } catch (e) { warnings.push(`Źródło „${b.label}”: nie sprawdzono, czy ma pozycje (${e.message}).`); }
  }
  return { errors, warnings };
}

/** Jeden wiersz kreatora: start · czas · źródło · kolejność · wypełniacz ogona (tylko harmonogram klasyczny). */
let wizSeq = 0;
function wizardRow(b, tails, onRemove) {
  const k = ++wizSeq;
  const start = h('input', { id: `kw${k}-start`, class: 'num', value: b?.start != null ? hhmm(b.start) : '', placeholder: 'gg:mm', inputmode: 'numeric', 'aria-label': 'Start bloku' });
  const dur = h('input', { id: `kw${k}-dur`, class: 'num', value: b?.dur != null ? span(b.dur).slice(0, 5) : '', placeholder: 'gg:mm', inputmode: 'numeric', 'aria-label': 'Czas bloku' });
  const cp = contentPicker(b?.content || emptyContent('SmartCollection'), { kinds: WIZ_KINDS, idPrefix: `kw${k}-cp-`, label: b?.label?.replace(/^[^:]*: /, '') });
  const order = h('select', { id: `kw${k}-order`, 'aria-label': 'Kolejność' }, WIZ_ORDERS.map(([v, t]) => h('option', { value: v }, t)));
  order.value = b?.order || 'Shuffle';
  const tail = h('select', { id: `kw${k}-tail`, class: 'kw-tail', 'aria-label': 'Wypełniacz ogona' }, h('option', { value: '' }, 'brak – plansza offline'),
    tails.map((x) => h('option', { value: String(x.Id) }, raw(x.Name))));
  tail.value = b?.tail != null && tails.some((x) => x.Id === b.tail) ? String(b.tail) : (b ? '' : tails[0] ? String(tails[0].Id) : '');
  const del = h('button', { type: 'button', class: 'danger', title: 'Usuń blok', 'aria-label': 'Usuń blok', onclick: () => onRemove(row) }, '✕');
  const el = h('div', { class: 'kw-row' }, h('span', { class: 'kw-n dim' }), start, dur, cp.el, order, tail, del);
  const row = {
    el,
    read: () => ({ start: parseStart(start.value), dur: parseDur(dur.value), content: cp.peek(), label: cp.label(), order: order.value, tail: tail.value ? Number(tail.value) : null }),
  };
  return row;
}

const note = (cls, title, list) => (list.length ? h('div', { class: cls }, h('b', null, title), h('ul', null, list.map((t) => h('li', null, t)))) : '');
const byName = (a, b) => a.Name.localeCompare(b.Name, 'pl');

/** Dane bloków, szablonów i playoutów blokowych do zapisu K26 (null, gdy most nie ma komend bloków). */
async function loadBlockData() {
  if (!BLOCK_CMDS.every(has)) return null;
  const cal = CAL_CMDS.every(has);
  const [bgroups, blocks, tgroups, templates, playouts] = await Promise.all([cmd('GetAllBlockGroups'), cmd('GetAllBlocks'), cmd('GetAllTemplateGroups'), cmd('GetAllTemplates'),
    cal ? cmd('GetPagedPlayouts', { Query: '', PageNum: 0, PageSize: 500 }).then((r) => (r?.Page || []).filter((p) => p.ScheduleKind === 'Block')) : []]);
  return { bgroups: bgroups.sort(byName), blocks, tgroups: tgroups.sort(byName), templates, playouts, cal };
}

/** Pola zapisu K26: grupy, koniec bloku, przypisanie w kalendarzu. */
function blockFields(bd) {
  const groupSel = (id, groups) => h('select', { id }, h('option', { value: '' }, 'nowa grupa o nazwie szablonu'), groups.map((g) => h('option', { value: String(g.Id) }, raw(g.Name))));
  const bgroup = groupSel('kw-bgroup', bd.bgroups), tgroup = groupSel('kw-tgroup', bd.tgroups);
  const stop = h('select', { id: 'kw-stop' }, [['BeforeDurationEnd', 'nie przekraczaj długości (pozycja, która się nie zmieści, nie wchodzi)'], ['AfterDurationEnd', 'ostatnia pozycja może wyjść poza koniec']]
    .map(([v, t]) => h('option', { value: v }, t)));
  const playout = h('select', { id: 'kw-playout' }, h('option', { value: '' }, bd.cal ? 'nie przypisuj (szablon tylko w Bloki i szablony)' : 'niedostępne w tej wersji mostu'),
    bd.playouts.map((p) => h('option', { value: String(p.PlayoutId) }, raw(`${p.ChannelNumber} · ${p.ChannelName}`))));
  const days = h('div', { class: 'multi', id: 'kw-days', role: 'group', 'aria-label': 'Dni tygodnia' }, DAYS.map(([d, t]) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', value: d, checked: true }), t)));
  const build = h('label', { class: 'chk' }, h('input', { type: 'checkbox', id: 'kw-build' }), 'przebuduj playout po zapisie (Refresh – postęp seriali zostaje)');
  const calOnly = [h('label', { for: 'kw-days' }, 'Dni tygodnia'), days, h('span'), build];
  const sync = () => calOnly.forEach((x) => { x.hidden = !playout.value; });
  playout.addEventListener('change', sync);
  sync();
  const els = [h('label', { for: 'kw-bgroup' }, 'Grupa bloków'), bgroup, h('label', { for: 'kw-tgroup' }, 'Grupa szablonów'), tgroup,
    h('label', { for: 'kw-stop' }, 'Koniec bloku'), stop, h('label', { for: 'kw-playout' }, 'Kalendarz playoutu'), playout, ...calOnly];
  return {
    els,
    read: () => ({
      bgroup: bgroup.value ? Number(bgroup.value) : null, tgroup: tgroup.value ? Number(tgroup.value) : null, stop: stop.value,
      playout: playout.value ? Number(playout.value) : null, days: [...days.querySelectorAll('input:checked')].map((x) => x.value),
      build: build.querySelector('input').checked,
    }),
    hide: (v) => { els.forEach((x) => { x.hidden = v; }); if (!v) sync(); },
  };
}

/** Kontrola nazw i grup K26 przed podglądem; zwraca { errors, taken (nazwy bloków zajęte w grupie) }. */
function checkBlockTarget(bd, name, o) {
  const errors = [];
  if (!name) errors.push('Podaj nazwę szablonu dnia.');
  else if (name.length > NAME_MAX) errors.push(`Nazwa szablonu dnia: najwyżej ${NAME_MAX} znaków (jak w legacy).`);
  if (o.bgroup == null && name && bd.bgroups.some((g) => g.Name === name)) errors.push(`Grupa bloków „${name}” już jest – wybierz ją z listy (nazwy grup w legacy są unikalne).`);
  if (o.tgroup == null && name && bd.tgroups.some((g) => g.Name === name)) errors.push(`Grupa szablonów „${name}” już jest – wybierz ją z listy (nazwy grup w legacy są unikalne).`);
  if (o.tgroup != null && bd.templates.some((t) => t.TemplateGroupId === o.tgroup && t.Name === name)) errors.push(`Szablon „${name}” już jest w tej grupie – podaj inną nazwę.`);
  if (o.playout != null && !o.days.length) errors.push('Kalendarz: zaznacz co najmniej jeden dzień tygodnia.');
  const taken = o.bgroup == null ? [] : bd.blocks.filter((b) => b.GroupId === o.bgroup).map((b) => b.Name);
  return { errors, taken };
}

/** Zapis K26: grupy, bloki, szablon, kalendarz; przy błędzie przed szablonem sprząta to, co założył. Zwraca id szablonu albo null. */
async function saveBlocks(bd, name, o, made) {
  const created = [];
  const undo = async () => {
    for (const [c, a] of created.reverse()) { try { await cmd(c, a); } catch { /* sprzątanie najlepszą próbą */ } }
  };
  let step = 'grupy bloków';
  try {
    const bgId = o.bgroup ?? (await cmd('CreateBlockGroup', { Name: name }))?.Id;
    if (bgId == null) throw new Error('legacy nie podał id grupy bloków');
    if (o.bgroup == null) created.push(['DeleteBlockGroup', { BlockGroupId: bgId }]);
    step = 'grupy szablonów';
    const tgId = o.tgroup ?? (await cmd('CreateTemplateGroup', { Name: name }))?.Id;
    if (tgId == null) throw new Error('legacy nie podał id grupy szablonów');
    if (o.tgroup == null) created.push(['DeleteTemplateGroup', { TemplateGroupId: tgId }]);
    const ids = [];
    for (const b of made) {
      step = `bloku „${b.Name}”`;
      const id = (await cmd('CreateBlock', { BlockGroupId: bgId, Name: b.Name }))?.Id;
      if (id == null) throw new Error('legacy nie podał id bloku');
      created.push(['DeleteBlock', { BlockId: id }]);
      await cmd('ReplaceBlockItems', { BlockGroupId: bgId, BlockId: id, Name: b.Name, Minutes: b.Minutes, StopScheduling: b.StopScheduling, Items: b.Items });
      ids.push(id);
    }
    step = 'szablonu dnia';
    const tId = (await cmd('CreateTemplate', { TemplateGroupId: tgId, Name: name }))?.Id;
    if (tId == null) throw new Error('legacy nie podał id szablonu');
    created.push(['DeleteTemplate', { TemplateId: tId }]);
    await cmd('ReplaceTemplateItems', { TemplateGroupId: tgId, TemplateId: tId, Name: name, Items: made.map((b, i) => ({ BlockId: ids[i], StartTime: b.StartTime })) });
    return tId;
  } catch (e) {
    await undo();
    toast(`Legacy odrzucił zapis ${step}: ${e.message}. Kreator wycofał to, co zdążył założyć.`, 'bad');
    return null;
  }
}

/** Przypisanie szablonu w kalendarzu playoutu blokowego: nowa pozycja na początku listy (pierwsza pasująca wygrywa). */
async function assignCalendar(o, tId) {
  const cur = (await cmd('GetPlayoutTemplates', { PlayoutId: o.playout })).sort((a, b) => a.Index - b.Index).map(calItemFromVm);
  const items = [{ Id: 0, TemplateId: tId, DecoTemplateId: null, ...newWhen(o.days) }, ...cur].map((t, i) => ({ ...t, Index: i }));
  await cmd('ReplacePlayoutTemplateItems', { PlayoutId: o.playout, Items: items });
}

/**
 * Okno „Kreator dnia…”. opts.classic – adapter harmonogramu klasycznego z harmonogramy.js (null = tylko bloki i szablon):
 * { cur, count, rows, initial (bloki z pozycji), tails, validate(replace, name) → błędy, preview(blocks, replace) → tabela, replaceNote(replace) → węzeł,
 * save(blocks, { replace, name, behavior }) }. opts.onTemplate(id) – po zapisie bloków i szablonu (przejście do szablonu).
 */
export async function dayWizard({ classic = null, onTemplate = null } = {}) {
  let bd = null;
  try { bd = await loadBlockData(); } catch (e) { toast('Nie wczytano bloków i szablonów z legacy: ' + e.message, 'bad'); }
  if (!classic && !bd) return toast('Most nie udostępnia komend bloków i szablonów – zapis bloków niedostępny w tej wersji.', 'bad');
  const cur = classic?.cur || null;
  const tails = classic?.tails || [];
  const target = h('select', { id: 'kw-target', 'aria-label': 'Zapis do' },
    cur ? h('option', { value: 'cur' }, `wybrany harmonogram „${cur.Name}” – zastąp pozycje (${classic.count})`) : null,
    classic ? h('option', { value: 'new' }, 'nowy harmonogram klasyczny') : null,
    bd ? h('option', { value: 'blocks' }, 'nowe bloki i szablon dnia (playout blokowy)') : null);
  const mode = () => (target.value === 'blocks' ? 'blocks' : 'classic');
  const name = h('input', { id: 'kw-name' });
  const behavior = h('select', { id: 'kw-behavior', 'aria-label': 'Godziny stałe' }, [['Strict', 'ściśle – zawsze czekaj na godzinę'], ['Flexible', 'elastycznie – jak najszybciej po godzinie']]
    .map(([v, t]) => h('option', { value: v }, t)));
  const nameEls = [h('label', { for: 'kw-name' }, 'Nazwa'), name];
  const classicNew = [h('label', { for: 'kw-behavior' }, 'Godziny stałe'), behavior];
  const bf = bd ? blockFields(bd) : null;
  const hintClassic = h('div', { class: 'hint' }, 'Każdy blok to pozycja o stałej godzinie w trybie „przez określony czas”; godzinę stałą (ściśle / elastycznie) bierze z harmonogramu. Po północy bloki mogą przejść raz na następny dzień.');
  const hintBlocks = h('div', { class: 'hint' }, 'Każdy blok kreatora to nowy blok legacy o tej długości z jedną pozycją (źródło, kolejność); szablon dnia ustawia bloki o ich godzinach. Start i czas co 5 minut, blok kończy się najpóźniej o 24:00; luki wypełnia legacy wg deco.');
  const tailHint = tails.length || !classic ? null : h('div', { class: 'hint kw-classic' }, 'W legacy nie ma wypełniacza rodzaju „ogon” – resztę czasu bloku pokaże plansza offline. Wypełniacz załóż w Wypełniaczach.');

  const rows = [];
  const list = h('div', { class: 'kw-rows' });
  const check = h('div', { class: 'kw-check', 'aria-live': 'polite' });
  const read = () => rows.map((r) => r.read());
  const bar = (res, blocks) => (res.abs.length
    ? dayBar(res.abs.map((a, i) => ({ start: a % 1440, end: a % 1440 + blocks[i].dur, label: shortLabel(blocks[i]) })), { label: 'Podgląd doby: bloki kreatora' }) : '');
  const showCheck = (res, extra = { errors: [], warnings: [] }) => {
    const errors = [...res.errors, ...extra.errors], warnings = [...res.warnings, ...extra.warnings];
    const blocks = read();
    check.replaceChildren(bar(res, blocks), note('note err', 'Do poprawy (zapis zablokowany):', errors), note('note', 'Ostrzeżenia:', warnings),
      !errors.length && !warnings.length && blocks.length ? h('p', { class: 'dim' }, 'Bloki po kolei, bez nakładania, pełna doba.') : '');
  };
  let timer = null;
  const refresh = () => { clearTimeout(timer); timer = setTimeout(() => showCheck(checkBlocks(read(), { mode: mode() })), 150); };
  const renum = () => rows.forEach((r, i) => { r.el.querySelector('.kw-n').textContent = String(i + 1); });
  const remove = (r) => { rows.splice(rows.indexOf(r), 1); r.el.remove(); renum(); refresh(); };
  const add = (b) => { const r = wizardRow(b, tails, remove); rows.push(r); list.append(r.el); renum(); };
  const addNext = () => {
    // następny blok zaczyna się tam, gdzie kończy się ostatni
    const last = rows.length ? rows[rows.length - 1].read() : null;
    add(last && last.start != null && last.dur != null ? { start: (last.start + last.dur) % 1440, dur: null, order: 'Shuffle', tail: last.tail, content: emptyContent('SmartCollection') } : null);
    refresh();
  };
  list.addEventListener('input', refresh);
  list.addEventListener('change', refresh);

  const head = h('div', { class: 'kw-head dim', 'aria-hidden': 'true' }, h('span', null, '#'), h('span', null, 'Start'), h('span', null, 'Czas'), h('span', null, 'Źródło'),
    h('span', null, 'Kolejność'), h('span', { class: 'kw-tail' }, 'Wypełniacz ogona'), h('span', null, ''));
  const body = h('div', { class: 'kw' }, h('div', { class: 'form' }, h('label', { for: 'kw-target' }, 'Zapis do'), target, ...nameEls, ...classicNew, ...(bf ? bf.els : [])),
    head, list, h('div', { class: 'bar' }, btn('+ Dodaj blok', addNext)), tailHint, hintClassic, hintBlocks, check);
  const syncTarget = () => {
    const blk = mode() === 'blocks';
    body.classList.toggle('blk', blk);
    nameEls.forEach((x) => { x.hidden = target.value === 'cur'; });
    classicNew.forEach((x) => { x.hidden = target.value !== 'new'; });
    bf?.hide(!blk);
    if (tailHint) tailHint.hidden = blk;
    hintClassic.hidden = blk; hintBlocks.hidden = !blk;
    name.placeholder = blk ? 'np. Dzień roboczy (szablon i nowe grupy)' : 'np. INFO24 – dzień powszedni';
    refresh();
  };
  target.addEventListener('change', syncTarget);

  const initial = classic?.initial || [];
  if (initial.length) initial.forEach(add);
  else add(null);
  syncTarget();
  showCheck(checkBlocks(read(), { mode: mode() }));

  for (;;) {
    if (!(await dialog('Kreator dnia', body, [['Anuluj', false], ['Dalej', true, 'acc']]))) return;
    const blocks = read();
    const m = mode();
    const res = checkBlocks(blocks, { mode: m });
    const extra = { errors: [], warnings: [] };
    const replace = target.value === 'cur' && !!cur;
    const nm = name.value.trim();
    const o = bf && m === 'blocks' ? bf.read() : null;
    let taken = [];
    if (m === 'classic') extra.errors.push(...classic.validate(replace, nm));
    else { const t = checkBlockTarget(bd, nm, o); extra.errors.push(...t.errors); taken = t.taken; }
    if (!res.errors.length) {
      check.replaceChildren(h('p', { class: 'dim' }, 'Sprawdzam źródła w legacy…'));
      const sz = await sourceSizes(blocks);
      extra.errors.push(...sz.errors);
      extra.warnings.push(...sz.warnings);
    }
    showCheck(res, extra);
    if (res.errors.length || extra.errors.length) continue;
    const warnings = [...res.warnings, ...extra.warnings];

    if (m === 'classic') {
      const go = await dialog(replace ? `Zastąpić pozycje „${cur.Name}”?` : `Założyć harmonogram „${nm}”?`,
        h('div', { class: 'kw-prev' }, bar(res, blocks), classic.preview(blocks, replace), note('note', 'Ostrzeżenia:', warnings), classic.replaceNote(replace)),
        [['Wróć', 'back'], [replace ? 'Zastąp pozycje' : 'Załóż harmonogram', true, replace ? 'danger' : 'acc']]);
      if (go === 'back') continue;
      if (!go) return;
      return classic.save(blocks, { replace, name: nm, behavior: behavior.value });
    }

    // K26: podgląd bloków, szablonu i przypisania
    const made = blocksToTemplate(blocks, { stop: o.stop, taken });
    const bgName = o.bgroup == null ? `nowa „${nm}”` : bd.bgroups.find((g) => g.Id === o.bgroup)?.Name;
    const tgName = o.tgroup == null ? `nowa „${nm}”` : bd.tgroups.find((g) => g.Id === o.tgroup)?.Name;
    const po = o.playout != null ? bd.playouts.find((p) => p.PlayoutId === o.playout) : null;
    const dayTxt = DAYS.filter(([d]) => o.days.includes(d)).map(([, t]) => t).join(', ');
    const preview = h('div', { class: 'kw-prev' },
      bar(res, blocks),
      h('p', null, `Szablon dnia „${nm}” (grupa szablonów: ${tgName}) z ${made.length} nowymi blokami (grupa bloków: ${bgName}):`),
      h('div', { class: 'tw' }, h('table', null,
        h('thead', null, h('tr', null, ['#', 'Start', 'Koniec', 'Blok legacy', 'Treść', 'Kolejność'].map((t) => h('th', null, t)))),
        h('tbody', null, made.map((b, i) => h('tr', null, h('td', { class: 'num dim' }, String(i + 1)), h('td', { class: 'num' }, b.StartTime.slice(0, 5)),
          h('td', { class: 'num' }, minutesOf(b.StartTime) + b.Minutes >= 1440 ? '24:00' : hhmm(minutesOf(b.StartTime) + b.Minutes)),
          h('td', null, `${b.Name} (${b.Minutes} min)`), h('td', null, b._label), h('td', null, ORDER_TEXT[b._order])))))),
      note('note', 'Ostrzeżenia:', warnings),
      po ? h('div', { class: 'note' }, `Kalendarz playoutu ${po.ChannelNumber} · ${po.ChannelName}: szablon „${nm}” na ${dayTxt} jako pierwsza pozycja listy (wygrywa z dotychczasowymi przypisaniami w te dni; bez szablonu deco). `,
        o.build ? 'Po zapisie panel przebuduje playout (Refresh).' : 'Legacy nie przebudowuje playoutu po zmianie kalendarza – zmiana wejdzie na antenę po przebudowie („Przebuduj” w Playoutach) albo przy codziennej przebudowie.')
        : h('div', { class: 'hint' }, 'Szablon nie trafi na antenę, dopóki nie przypiszesz go w kalendarzu playoutu blokowego (Playouty → kalendarz tygodnia).'));
    const go = await dialog(`Założyć szablon dnia „${nm}”?`, preview, [['Wróć', 'back'], [po ? 'Załóż i przypisz' : 'Załóż bloki i szablon', true, 'acc']]);
    if (go === 'back') continue;
    if (!go) return;
    const tId = await saveBlocks(bd, nm, o, made);
    if (tId == null) return;
    let msg = `${nm}: założono szablon dnia z ${made.length} blokami.`;
    let ok = 'ok';
    if (po) {
      try {
        await assignCalendar(o, tId);
        msg += ` Przypisany w kalendarzu kanału ${po.ChannelNumber} (${dayTxt}).`;
        if (o.build) {
          try { await cmd('BuildPlayout', { PlayoutId: po.PlayoutId, Mode: 'Refresh' }); msg += ' Przebudowa playoutu zlecona.'; }
          catch (e) { msg += ` Legacy odrzucił przebudowę: ${e.message}.`; ok = 'bad'; }
        } else msg += ' Na antenie po przebudowie playoutu.';
      } catch (e) { msg += ` Legacy odrzucił przypisanie w kalendarzu: ${e.message} – bloki i szablon zostały.`; ok = 'bad'; }
    }
    toast(msg, ok);
    onTemplate?.(tId);
    return;
  }
}
