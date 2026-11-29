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
// placeholder / aria-label / alt; z JS – napisy i szablony (`${x}` → wzorzec {x}, HTML w szablonie rozbierany jak
// wyżej). Teksty są kandydatami: kod (selektory, adresy, CSS, identyfikatory) odsiewa heurystyka, resztę – człowiek
// albo tłumacz przy przekładzie (pusty przekład = „to nie jest tekst interfejsu”, zapisywany jako klucz = klucz).
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const PL = /[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/;
const ATTR = /\b(?:title|placeholder|aria-label|alt)\s*=\s*("([^"]*)"|'([^']*)')/g;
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
const unent = (s) => s.replace(/&[#\w]+;/g, (e) => ENT[e] ?? e);

/** Czy napis wygląda na tekst dla człowieka (a nie kod). */
export function human(s) {
  if (!s || s.length < 2 || s.length > 600) return false;
  if (!/\p{L}{2}/u.test(s.replace(/\{\w+\}/g, ''))) return false;
  if (PL.test(s)) return !/^[\w.-]+\.(js|css|html|json|rs|png|svg)$/.test(s);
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
  const nameOf = (expr, k) => {
    const m = /([A-Za-z_$][\w$]*)\s*(\(\))?\s*$/.exec(expr.replace(/\?\?.*$|\|\|.*$/s, '').trim());
    return m && !/[?:]/.test(expr) ? m[1] : 'x' + k;
  };
  // napis: z HTML – rozebrany jak strona, inaczej cały
  const addStr = (s) => (/<\/?[a-z][^>]*>/i.test(s) ? fromHtml(s, add) : add(s));
  const template = () => {
    // i wskazuje znak po `; zwraca [kawałki, nazwy]
    const parts = [''];
    const names = [];
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { parts[parts.length - 1] += src[i + 1] ?? ''; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        i += 2;
        let depth = 1;
        const start = i;
        while (i < n && depth) {
          const c = src[i];
          if (c === '{') depth++;
          else if (c === '}') depth--;
          else if (c === '`') { i++; template(); continue; }
          else if (c === '"' || c === "'") { addStr(str(c)); continue; } // napis we wstawce (np. warunkowe zdanie)
          if (depth) i++;
        }
        names.push(nameOf(src.slice(start, i), names.length + 1));
        i++;
        parts.push('');
        continue;
      }
      parts[parts.length - 1] += src[i++];
    }
    i++;
    return [parts, names];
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
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2); i = i < 0 ? n : i + 2; continue; }
    if (c === '/' && /[(,=:[!&|?{};+\-*%<>~^]|^$|return$|typeof$/.test(prev)) {
      // wyrażenie regularne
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
      prev = 'x';
      continue;
    }
    if (c === '"' || c === "'") {
      addStr(str(c));
      prev = 'x';
      continue;
    }
    if (c === '`') {
      i++;
      const [parts, names] = template();
      const joined = parts.map((p, k) => (k ? '\u0000' + (k - 1) + '\u0000' : '') + p).join('');
      const back = (s) => s.replace(/\u0000(\d+)\u0000/g, (_, k) => '{' + names[+k] + '}');
      if (/<\/?[a-z][^>]*>/i.test(joined)) fromHtml(joined, (s, l) => add(back(s), l));
      else add(back(joined));
      prev = 'x';
      continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (/[\w$]/.test(c)) {
      const m = /^[\w$]+/.exec(src.slice(i, i + 64));
      prev = m[0];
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
  src = src.replace(/'(?:\\.|[^'\\\n])'/g, "' '").replace(/\/\/[^\n]*/g, '');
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
      const word = loose && /^\p{Ll}[\p{L}.…]{1,30}$/u.test(s);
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
