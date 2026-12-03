#!/usr/bin/env node
// Teksty interfejsu do słownika języka (web/i18n.js) – narzędzie wspólne pakietu (źródło: VizRS CG System
// `source/tools/i18n-extract.mjs`; kopie w VizRS CG Artist i VizRS CG Playout `tools/` – nie edytuj w kopii).
//
//   node i18n-extract.mjs missing SŁOWNIK PLIK|KATALOG…   – JSON { "tekst": "" } tekstów bez przekładu (na stdout)
//   node i18n-extract.mjs check   SŁOWNIK PLIK|KATALOG…   – liczba brakujących; kod 1, gdy brakuje tekstu z polską literą
//   node i18n-extract.mjs merge   SŁOWNIK PRZEKŁADY.json  – dopisuje przekłady (puste pomija) i sortuje słownik
//   node i18n-extract.mjs unused  SŁOWNIK PLIK|KATALOG…   – klucze słownika, których nie ma już w źródłach
//
// SŁOWNIK to plik `i18n-<język>.js` (np. `i18n-en.js`): `VizRSI18n.add('en', { …JSON… });` – kod języka z nazwy
// pliku; nowy język: `missing` z nieistniejącym słownikiem (wszystkie teksty), przekład, `merge` (zakłada plik), kod
// w `data-langs` znacznika rdzenia na stronach. Źródła: *.html, *.js, *.mjs (katalogi
// rekurencyjnie, bez node_modules, vendor, fonts, tests). Z HTML – teksty między znacznikami i atrybuty title /
// placeholder / aria-label / alt / data-hint; z JS – napisy i szablony (`${x}` → wzorzec {x}, HTML w szablonie rozbierany
// jak wyżej; szablon zagnieżdżony we wstawce – osobny tekst, a wstawka ze znacznikami HTML dzieli tekst jak znacznik),
// wartości obiektów `…LABELS = { klucz: 'etykieta' }` – także pojedyncze słowa. Teksty są kandydatami: kod (selektory, adresy, CSS, identyfikatory) odsiewa heurystyka, resztę – człowiek
// albo tłumacz przy przekładzie (pusty przekład = „to nie jest tekst interfejsu”, zapisywany jako klucz = klucz).
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const PL = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
const ATTR = /\b(?:title|placeholder|aria-label|alt|data-hint)\s*=\s*("([^"]*)"|'([^']*)')/g;
const SKIP_DIR = new Set(['node_modules', 'vendor', 'fonts', 'tests', 'target', 'gen', '.git']);

export const norm = (s) => s.replace(/\s+/g, ' ').trim();

function files(paths) {
  const out = [];
  const go = (p) => {
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const n of readdirSync(p).sort()) if (!SKIP_DIR.has(n)) go(join(p, n));
    } else if (['.html', '.js', '.mjs'].includes(extname(p)) && !/i18n(-\w+)?\.js$/.test(p)) out.push([p, false]);
    else if (extname(p) === '.rs') out.push([p, top]);
  };
  let top = false;
  paths.forEach((p) => { top = !statSync(p).isDirectory(); go(p); });
  return out;
}

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ', '&hellip;': '…', '&ndash;': '–', '&mdash;': '—', '&middot;': '·', '&rarr;': '→', '&larr;': '←' };
const TAG = /<\/?[a-z][^>]*>/i;
const ATTRS_ONLY = /^\s*[\w-]+\s*=\s*["']/; // sam fragment atrybutów (`stroke-dasharray="6 4"`, `title="…"`) – jak wnętrze znacznika
const unent = (s) => s.replace(/&[#\w]+;/g, (e) => ENT[e] ?? e);

/** Czy napis wygląda na tekst dla człowieka (a nie kod). */
export function human(s) {
  if (!s || s.length < 2 || s.length > 600) return false;
  if (!/\p{L}{2}/u.test(s.replace(/\{\w+\}/g, ''))) return false;
  if (/^[\w.{}-]+\.(js|mjs|css|html|json|rs|png|svg|jpe?g|webp|dmg|deb|rpm|exe|msi|AppImage|zip|gz)$/i.test(s)) return false; // nazwa pliku
  if (PL.test(s)) return true;
  // wartość CSS (`inset(0 {x1}% 0 0)`, `0 .16em`, `{size}px "{font}"`, `transform {dur}s`) – wstawka liczona jak liczba
  const css = s.replace(/\{\w+\}/g, '0');
  if (/^[\w-]+\(|^(transform|transition|animation|font|border)\b|\b(sans-serif|monospace)\b/.test(css) || /\d(px|em|rem|deg|vh|vw|ms)\b/.test(css)) return false;
  if (/^(https?:|\/|\.\/|#|\.|\[|@|data:|mailto:)/.test(s)) return false;
  if (/[{};]|=>|==|&&|\|\||\(\)|^<|\$\{/.test(s.replace(/\{\w+\}/g, ''))) return false;
  if (/^[\w-]+(\s*:\s*[^ ]+)?$/.test(s) && !/^[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+$/.test(s)) return false; // identyfikator, klasa, styl
  if (/^[a-z-]+( [a-z-]+)*$/.test(s) && /-/.test(s)) return false; // lista klas CSS
  if (/^[\d\s.,:%px()-]+$/.test(s)) return false;
  if (/^(rgba?|hsla?|var|calc|url|translate|scale|rotate)\(/.test(s)) return false;
  if (/^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/.test(s)) return false;
  return /\s/.test(s) || /^[A-ZĄĆĘŁŃÓŚŹŻ]/.test(s);
}

/** Teksty z HTML (znaczniki rozebrane; `\u0000N\u0000` – miejsce wstawki N z szablonu JS). */
function fromHtml(src, add) {
  const loose = (s) => add(s, true);
  src = src.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
  for (const m of src.matchAll(ATTR)) loose(unent(m[2] ?? m[3]));
  for (const m of src.matchAll(/\bvalue\s*=\s*"([^"]*)"/g)) if (PL.test(m[1])) add(unent(m[1]));
  const text = src.replace(/<[^>]*>/g, '\u0001');
  for (const part of text.split('\u0001')) loose(unent(part));
}

/** Napisy z JS: '…', "…", `…` (szablony z wstawkami), bez komentarzy. Prosty skaner – wyrażenia regularne
 *  rozpoznaje po poprzedzającym znaku. */
function fromJs(src, add) {
  let i = 0;
  const n = src.length;
  let prev = '';
  let depth = 0; // zagnieżdżenie { } poza napisami
  let labels = -1; // głębokość obiektu etykiet albo -1
  let pend = false; // po `…LABELS =` czekamy na `{`
  const nameOf = (expr, k) => {
    const m = /([A-Za-z_$][\w$]*)\s*(\(\))?\s*$/.exec(expr.replace(/\?\?.*$|\|\|.*$/s, '').trim());
    return m && !/[?:]/.test(expr) ? m[1] : 'x' + k;
  };
  // napis: z HTML – rozebrany jak strona, inaczej cały
  // napis jako wartość atrybutu technicznego (`{ class: 'bar pad' }`, `type: 'date'`) – nie tekst UI
  const TECH = /\b(?:class|className|id|type|role|for|key|lang|dir|href|src|method|inputmode|autocomplete)\s*:\s*$/;
  const tech = (at) => TECH.test(src.slice(Math.max(0, at - 24), at));
  // wartość pola opisu (`{ label: 'odstęp liter' }`, `short: ['szer.', 'wys.']`) – tekst UI, także jedno słowo
  const UI = /\b(?:label|title|placeholder|hint|short)\s*:\s*(?:\[\s*(?:'[^'\n]*'\s*,\s*)*)?$/;
  const ui = (at) => UI.test(src.slice(Math.max(0, at - 80), at));
  const addStr = (s) => (TAG.test(s) ? fromHtml(s, add) : ATTRS_ONLY.test(s) ? fromHtml(`<x ${s}>`, add) : add(s));
  // szablon: wstawki → {nazwa}; wstawka ze znacznikami HTML (zagnieżdżony html`<b>…` albo napis z HTML) to znacznik –
  // w DOM dzieli tekst, więc i tu (inaczej klucz „czas s{x2}” nie pasuje do węzła „czas s”)
  const emit = (parts, names, markup) => {
    const joined = parts.map((p, k) => (k ? (markup[k - 1] ? '<i18n-x>' : '\u0000' + (k - 1) + '\u0000') : '') + p).join('');
    const back = (s) => s.replace(/\u0000(\d+)\u0000/g, (_, k) => '{' + names[+k] + '}');
    if (ATTRS_ONLY.test(joined) && !TAG.test(joined)) fromHtml(`<x ${joined}>`, (s, l) => add(back(s), l));
    else if (TAG.test(joined)) fromHtml(joined, (s, l) => add(back(s), l));
    else add(back(joined));
  };
  // wyrażenie regularne po znaku `prev` (i wskazuje `/`); true, gdy pominięte
  const RX_PREV = /[(,=:[!&|?{};+\-*%<>~^]|^$|return$|typeof$/;
  const skipRegex = (p) => {
    if (src[i] !== '/' || src[i + 1] === '/' || src[i + 1] === '*' || !RX_PREV.test(p)) return false;
    i++;
    let cls = false;
    while (i < n && src[i] !== '\n') {
      if (src[i] === '\\') { i += 2; continue; }
      if (src[i] === '[') cls = true;
      else if (src[i] === ']') cls = false;
      else if (src[i] === '/' && !cls) break;
      i++;
    }
    i++;
    return true;
  };
  const skipComment = () => {
    if (src[i] !== '/') return false;
    if (src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; return true; }
    if (src[i + 1] === '*') { i = src.indexOf('*/', i + 2); i = i < 0 ? n : i + 2; return true; }
    return false;
  };
  const template = () => {
    // i wskazuje znak po `; zwraca [kawałki, nazwy, wstawki-znaczniki]; szablony zagnieżdżone emituje od razu
    const parts = [''];
    const names = [];
    const markup = [];
    const exprs = []; // wyrażenia wstawek: ta sama nazwa tylko dla tego samego wyrażenia (`{t}` dwa razy – tak; `a.length`, `b.length` – nie)
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { parts[parts.length - 1] += src[i + 1] ?? ''; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        i += 2;
        let depth = 1;
        let tag = false;
        let p = '{'; // poprzedni znaczący znak / słowo – rozpoznanie wyrażeń regularnych jak niżej
        const start = i;
        while (i < n && depth) {
          const c = src[i];
          if (skipComment()) continue;
          if (skipRegex(p)) { p = 'x'; continue; }
          if (/\s/.test(c)) { i++; continue; }
          if (/[\w$]/.test(c)) { const m = /^[\w$]+/.exec(src.slice(i, i + 64)); p = m[0]; i += m[0].length; continue; }
          p = c;
          if (c === '{') depth++;
          else if (c === '}') depth--;
          else if (c === '`') {
            i++;
            const [p2, n2, m2] = template();
            emit(p2, n2, m2);
            if (TAG.test(p2.join('')) || m2.some(Boolean)) tag = true;
            p = 'x';
            continue;
          } else if (c === '"' || c === "'") { const at = i; const s2 = str(c); if (tech(at)) { p = 'x'; continue; } if (TAG.test(s2)) tag = true; addStr(s2); p = 'x'; continue; } // napis we wstawce (np. warunkowe zdanie)
          if (depth) i++;
        }
        const ex = src.slice(start, i).replace(/\s+/g, '');
        let nm = nameOf(src.slice(start, i), names.length + 1);
        const j = names.indexOf(nm);
        if (j >= 0 && exprs[j] !== ex) nm = 'x' + (names.length + 1);
        names.push(nm);
        exprs.push(ex);
        markup.push(tag);
        i++;
        parts.push('');
        continue;
      }
      parts[parts.length - 1] += src[i++];
    }
    i++;
    return [parts, names, markup];
  };
  const str = (q) => {
    i++;
    let s = '';
    while (i < n && src[i] !== q && src[i] !== '\n') {
      if (src[i] === '\\') {
        const c = src[i + 1];
        s += c === 'n' ? '\n' : c === 't' ? '\t' : c === 'u' ? String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16)) : c;
        i += c === 'u' ? 6 : 2;
        continue;
      }
      s += src[i++];
    }
    i++;
    return s;
  };
  while (i < n) {
    const c = src[i];
    if (skipComment()) continue;
    if (skipRegex(prev)) { prev = 'x'; continue; }
    if (c === '"' || c === "'") {
      const at = i;
      const s2 = str(c);
      if (tech(at)) { prev = 'x'; continue; }
      // w obiekcie etykiet (`…LABELS = {`) wartość to tekst UI, także pojedyncze słowo („przenikanie”); klucz – nie
      if ((labels >= 0 && !/^\s*:/.test(src.slice(i, i + 8))) || ui(at)) add(s2, true);
      else addStr(s2);
      prev = 'x';
      continue;
    }
    if (c === '`') {
      i++;
      emit(...template());
      prev = 'x';
      continue;
    }
    if (c === '{') { depth++; if (pend) { labels = depth; pend = false; } }
    else if (c === '}') { if (depth === labels) labels = -1; depth--; }
    if (/\s/.test(c)) { i++; continue; }
    if (/[\w$]/.test(c)) {
      const m = /^[\w$]+/.exec(src.slice(i, i + 64));
      prev = m[0];
      if (/LABELS?$/.test(m[0]) && /^\s*=\s*\{/.test(src.slice(i + m[0].length, i + m[0].length + 8))) pend = true;
      i += m[0].length;
      continue;
    }
    prev = c;
    i++;
  }
}

/** Napisy Rusta: plik podany wprost – wszystkie (menu, zasobnik), z katalogu – `t("…")`, `tf("…"`, `tr("…"` (lang.rs)
 *  i `error(app, "…")` (okno dialogowe błędu). */
function fromRust(src, all, add) {
  src = src.split(/#\[cfg\(test\)\]\s*mod\b/)[0]; // moduł testów (komunikaty asercji) – nie UI
  // komentarze `//` poza napisami (adres „https://…” w napisie zostaje); znaki 'x' – na spację
  src = src.replace(/'(?:\\.|[^'\\\n])'/g, "' '").replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*/g, (m) => (m[0] === '"' ? m : ''));
  // z katalogu: lang::t/tf/tr("…") i komunikaty okien dialogowych error(app, "…" | &format!("…"))
  const re = all
    ? /"((?:[^"\\]|\\.)*)"/g
    : /(?:\b(?:tf?|tr)\(\s*|\berror\(\s*&?\w+,\s*&?(?:format!\(\s*)?)"((?:[^"\\]|\\.)*)"/g;
  for (const m of src.matchAll(re)) add(m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\'));
}

export function extract(paths) {
  const found = new Map(); // tekst → pierwszy plik
  for (const [f, all] of files(paths)) {
    const src = readFileSync(f, 'utf8');
    // loose – tekst z HTML (między znacznikami, title/placeholder): także pojedyncze słowo z małej litery („szablon”, „szukaj…”)
    const add = (s, loose) => {
      s = norm(s);
      const word = loose && /^\p{L}[\p{L}.…]{1,30}$/u.test(s); // także „SEKWENCJA” (wersaliki z HTML)
      if ((human(s) || word) && !found.has(s)) found.set(s, f);
    };
    if (f.endsWith('.html')) fromHtml(src, add);
    else if (f.endsWith('.rs')) fromRust(src, all, add);
    else fromJs(src, add);
  }
  return found;
}

/** Kod języka z nazwy słownika: `i18n-de.js` → `de`. */
export const langOf = (path) => (/i18n-([a-z]{2,3})\.js$/.exec(path) || [, 'en'])[1];

export function readDict(path) {
  let src;
  try { src = readFileSync(path, 'utf8'); } catch { return {}; }
  const a = src.indexOf('{');
  const b = src.lastIndexOf('}');
  return a < 0 ? {} : JSON.parse(src.slice(a, b + 1));
}

export function writeDict(path, dict, lang = 'en') {
  const keys = Object.keys(dict).sort((x, y) => x.localeCompare(y, 'pl'));
  const body = keys.map((k) => '  ' + JSON.stringify(k) + ': ' + JSON.stringify(dict[k])).join(',\n');
  const head =
    `// Słownik języka „${lang}” interfejsu tej aplikacji: polski tekst → przekład (rdzeń: i18n.js, plan: sdorpl/VizRS PLAN-i18n.md).\n` +
    `// Ścisły JSON między nawiasami (czyta go tools/i18n-extract.mjs); klucze posortowane – dopisuj przez \`merge\`.\n`;
  writeFileSync(path, head + `VizRSI18n.add('${lang}', {\n${body}\n});\n`);
}

function main(argv) {
  const [cmd, dictPath, ...rest] = argv;
  if (!cmd || !dictPath) {
    console.error('użycie: i18n-extract.mjs missing|check|unused SŁOWNIK ŹRÓDŁA… | merge SŁOWNIK PRZEKŁADY.json');
    return 2;
  }
  const dict = readDict(dictPath);
  if (cmd === 'merge') {
    const add = JSON.parse(readFileSync(rest[0], 'utf8'));
    let k = 0;
    for (const [pl, en] of Object.entries(add)) {
      if (typeof en !== 'string') continue;
      dict[norm(pl)] = en.trim() ? en : norm(pl);
      k++;
    }
    writeDict(dictPath, dict, langOf(dictPath));
    console.error(`dopisano ${k}, w słowniku ${Object.keys(dict).length}`);
    return 0;
  }
  const found = extract(rest);
  if (cmd === 'unused') {
    const all = [...found.keys()].join('\n');
    const un = Object.keys(dict).filter((k) => !found.has(k) && !all.includes(k.split('|')[0]));
    console.log(JSON.stringify(un, null, 2));
    return 0;
  }
  const miss = [...found.keys()].filter((s) => !(s in dict));
  if (cmd === 'missing') {
    console.log(JSON.stringify(Object.fromEntries(miss.map((s) => [s, ''])), null, 2));
    console.error(`teksty: ${found.size}, bez przekładu: ${miss.length}`);
    return 0;
  }
  if (cmd === 'check') {
    const pl = miss.filter((s) => PL.test(s));
    for (const s of pl.slice(0, 40)) console.error(`bez przekładu: ${JSON.stringify(s)}  (${found.get(s)})`);
    console.error(`teksty: ${found.size}, w słowniku: ${Object.keys(dict).length}, bez przekładu: ${miss.length} (z polską literą: ${pl.length})`);
    return pl.length ? 1 : 0;
  }
  console.error(`nieznane polecenie: ${cmd}`);
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exit(main(process.argv.slice(2)));
