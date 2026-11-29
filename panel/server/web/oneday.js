// Panel VizRS CG Playout – harmonogram zastępczy playoutu klasycznego na jedną datę z rokiem, na pierwszym miejscu.
// Wspólne dla nagłej emisji „zachowaj odcinek” (K24, views/live.js) i ramówki dnia (K27, views/dzien.js).
// Legacy wybiera harmonogram dnia selektorem AlternateScheduleSelector – pierwsza pasująca pozycja wg Index wygrywa;
// pozycja z najwyższym Index to harmonogram główny playoutu (ReplacePlayoutAlternateScheduleItems zapisuje go wprost
// do playoutu). Po zapisie legacy sam robi Refresh, gdy zmienił się harmonogram któregoś zbudowanego już dnia.

import { cmd, pad2 } from './core.js';
import { fromWhen, matchesDate, ALL_DAYS, ALL_MDAYS, ALL_MONTHS } from './when.js';

/** Data lokalna „RRRR-MM-DD”. */
export const dateKey = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
/** „RRRR-MM-DD” → północ tego dnia (czas przeglądarki); zły zapis albo nieistniejąca data – null. */
export function parseDate(s) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || '');
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return dateKey(d) === s ? d : null;
}

/** Pozycja z GetPlayoutAlternateSchedules w kształcie ReplacePlayoutAlternateSchedule z nowym Index. */
export const altItem = (a, index) => ({ Id: a.Id, ProgramScheduleId: a.ProgramScheduleId, ...fromWhen(a), Index: index });

/** Pola „kiedy” dla jednej daty z rokiem. */
export function oneDayWhen(date) {
  const [y, m, d] = date.split('-').map(Number);
  return fromWhen({ DaysOfWeek: ALL_DAYS, DaysOfMonth: ALL_MDAYS, MonthsOfYear: ALL_MONTHS,
    LimitToDateRange: true, StartYear: y, StartMonth: m, StartDay: d, EndYear: y, EndMonth: m, EndDay: d });
}

/** Data pozycji zastępczej, gdy obowiązuje dokładnie jeden dzień z rokiem; inaczej null. */
export function dayOf(a) {
  if (!a?.LimitToDateRange || a.StartYear == null || a.StartYear !== a.EndYear || a.StartMonth !== a.EndMonth || a.StartDay !== a.EndDay) return null;
  return `${a.StartYear}-${pad2(a.StartMonth)}-${pad2(a.StartDay)}`;
}

/** Pozycje zastępcze playoutu wg kolejności: { alts – bez głównego, main – harmonogram główny }. */
export async function playoutAlts(playoutId) {
  const alts = [...((await cmd('GetPlayoutAlternateSchedules', { PlayoutId: playoutId })) || [])].sort((a, b) => a.Index - b.Index);
  const main = alts.pop();
  if (!main) throw new Error('legacy nie podał harmonogramu playoutu');
  return { alts, main };
}

/** Id harmonogramu, który legacy weźmie na tę datę (pierwsza pasująca pozycja zastępcza albo główny). */
export function scheduleFor(alts, main, date) {
  const d = parseDate(date);
  return (alts.find((a) => matchesDate(fromWhen(a), d)) || main).ProgramScheduleId;
}

/** Lista do ReplacePlayoutAlternateScheduleItems: harmonogram na jedną datę na pierwszym miejscu
 * (jego dotychczasowy wiersz – o ile był – przechodzi na początek), pozostałe bez zmian, główny na końcu. */
export function withDayFirst(alts, main, scheduleId, date) {
  const own = alts.find((a) => a.ProgramScheduleId === scheduleId);
  const rest = alts.filter((a) => a.ProgramScheduleId !== scheduleId);
  return [{ Id: own?.Id ?? 0, ProgramScheduleId: scheduleId, Index: 1, ...oneDayWhen(date) },
    ...rest.map((a, i) => altItem(a, i + 2)), altItem(main, rest.length + 2)];
}

/** Lista bez wierszy harmonogramu; null, gdy go nie było. */
export function withoutSchedule(alts, main, scheduleId) {
  const rest = alts.filter((a) => a.ProgramScheduleId !== scheduleId);
  return rest.length === alts.length ? null : [...rest.map((a, i) => altItem(a, i + 1)), altItem(main, rest.length + 1)];
}

/** Dopięcie harmonogramu na datę (pierwszy). Zwraca { written, changed }: written – zapisano listę,
 * changed – zmienił się harmonogram tej daty (wtedy legacy robi Refresh sam, o ile ten dzień jest już zbudowany). */
export async function putDayAlt(playoutId, scheduleId, date) {
  const { alts, main } = await playoutAlts(playoutId);
  const changed = scheduleFor(alts, main, date) !== scheduleId;
  const first = alts[0];
  if (first?.ProgramScheduleId === scheduleId && dayOf(first) === date) return { written: false, changed };
  await cmd('ReplacePlayoutAlternateScheduleItems', { PlayoutId: playoutId, Items: withDayFirst(alts, main, scheduleId, date) });
  return { written: true, changed };
}

/** Zdjęcie wierszy harmonogramu z pozycji zastępczych playoutu; true, gdy były. */
export async function dropDayAlt(playoutId, scheduleId) {
  const { alts, main } = await playoutAlts(playoutId);
  const items = withoutSchedule(alts, main, scheduleId);
  if (!items) return false;
  await cmd('ReplacePlayoutAlternateScheduleItems', { PlayoutId: playoutId, Items: items });
  return true;
}

// ---------- nazwy harmonogramów dnia (K27) ----------
/** „VizRS dzień RRRR-MM-DD · k.N” – nazwa harmonogramu i playlisty dnia (legacy: do 50 znaków, unikalna). */
export const dayName = (date, channel) => `VizRS dzień ${date} · k.${channel}`.slice(0, 50);
/** Nazwa harmonogramu dnia → { date, channel }; inna nazwa – null. */
export function parseDayName(name) {
  const m = /^VizRS dzień (\d{4}-\d\d-\d\d) · k\.(.+)$/.exec(name || '');
  return m && parseDate(m[1]) ? { date: m[1], channel: m[2] } : null;
}
