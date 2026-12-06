#!/usr/bin/env node
// Bramka spójności UI pakietu VizRS (sdorpl/VizRS PLAN-ui U7, zasada Z14): style aplikacji nie zmieniają wyglądu
// komponentów rdzenia (vizrs-ui.css). Reguła, której podmiot (ostatni człon selektora) ma klasę komponentu rdzenia
// (.pill, button.acc, .ctxmenu, .seg-group, .toast…), może ustawiać tylko układ (margin, position, display, flex, grid,
// gap, rozmiary, z-index, padding, font-size…); barwy, tła, ramki, cienie, zaokrąglenia i krój pisma – tylko w rdzeniu.
// Zmiana wyglądu komponentu = zmiana w VizRS CG System source/web/vizrs-ui.css (i na /ui-kit), nie w aplikacji.
// Wyjątek z powodem – komentarz `/* ui-wyjatek: powód */` tuż przed regułą (albo w jej bloku); cały plik (zamrożony
// wygląd do usunięcia) – `ui-wyjatek-plik: powód` w komentarzu w pliku.
// Kopie: VizRS CG Artist (tools/sync-cg.sh), VizRS CG Playout (panel/scripts/sync-ui.sh) – zmiana tylko tutaj.
//   node tools/ui-gate.mjs PLIK|KATALOG…   – sprawdź .css i bloki <style> w .html (bez vizrs-ui.css); kod 1 = naruszenia
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// komponenty rdzenia – nazwy bloków z vizrs-ui.css (modyfikatory .on/.sel/.ok… same w sobie nie są komponentem)
export const COMPONENTS = [
  'acc', 'brand', 'cards', 'cmd', 'ctxmenu', 'danger', 'dialog', 'dlg', 'dlg-back', 'dlg-btns', 'dlg-danger',
  'dlg-input', 'dlg-text', 'dlg-title', 'empty', 'icon', 'kv', 'led', 'list', 'mc', 'note', 'overlay', 'panel',
  'pill', 'sec', 'seg-group', 'side', 'statusbar', 'switch', 'tabs', 'tb', 'toast', 'topbar',
];
// własności wyglądu zastrzeżone dla rdzenia
const VISUAL = /^(color|background(-color|-image)?|border(-(top|right|bottom|left))?(-(color|style|width))?|border-(color|style|width)|border-radius|border-(top|bottom)-(left|right)-radius|box-shadow|outline(-color|-style|-width|-offset)?|font-family|font-weight|text-shadow|letter-spacing|text-transform)$/;

const COMP_RE = new RegExp(`\\.(${COMPONENTS.map((c) => c.replace(/-/g, '\\-')).join('|')})(?![\\w-])`);

/** Podmiot selektora: ostatni człon złożony, bez pseudoelementów i pseudoklas w nawiasach. */
function subject(sel) {
  const s = sel.replace(/\([^()]*\)/g, '()').trim();
  const parts = s.split(/\s*[>+~]\s*|\s+/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

/** Reguły z tekstu CSS: { sel, decls, line, waived }; @media / @supports – do środka, @keyframes / @font-face – pomijane. */
export function rules(css, base = 1) {
  const out = [];
  let i = 0, line = base, pendingWaive = false;
  const n = css.length;
  const skipWs = () => {
    for (;;) {
      while (i < n && /\s/.test(css[i])) { if (css[i] === '\n') line++; i++; }
      if (css.startsWith('/*', i)) {
        const e = css.indexOf('*/', i + 2), c = css.slice(i, e < 0 ? n : e + 2);
        if (/ui-wyjatek\s*:\s*[^\s*]/.test(c)) pendingWaive = true;
        line += (c.match(/\n/g) || []).length;
        i = e < 0 ? n : e + 2;
        continue;
      }
      break;
    }
  };
  const block = () => { // od '{' do pasującego '}'; zwraca treść
    let depth = 0, start = i + 1;
    for (; i < n; i++) {
      if (css.startsWith('/*', i)) { const e = css.indexOf('*/', i + 2); i = e < 0 ? n : e + 1; continue; }
      if (css[i] === '{') depth++;
      else if (css[i] === '}' && --depth === 0) { const body = css.slice(start, i); i++; return body; }
    }
    return css.slice(start);
  };
  while (i < n) {
    skipWs();
    if (i >= n) break;
    const at = line;
    const bracePos = css.indexOf('{', i);
    const semiPos = css.indexOf(';', i);
    if (css[i] === '@' && semiPos >= 0 && (bracePos < 0 || semiPos < bracePos)) { // @import, @charset
      line += (css.slice(i, semiPos).match(/\n/g) || []).length; i = semiPos + 1; continue;
    }
    if (bracePos < 0) break;
    const head = css.slice(i, bracePos).trim();
    line += (css.slice(i, bracePos).match(/\n/g) || []).length;
    i = bracePos;
    const bodyLine = line;
    const body = block();
    const waived = pendingWaive || /ui-wyjatek\s*:\s*[^\s*]/.test(body);
    pendingWaive = false;
    if (head.startsWith('@')) {
      if (/^@(media|supports|layer|container)\b/.test(head)) out.push(...rules(body, bodyLine));
    } else {
      out.push({ sel: head, decls: body, line: at, waived });
    }
    line = bodyLine + (body.match(/\n/g) || []).length;
  }
  return out;
}

/** Naruszenia w tekście CSS: [{ line, sel, props }]. */
export function check(css, base = 1) {
  const bad = [];
  for (const r of rules(css, base)) {
    if (r.waived) continue;
    const sels = r.sel.split(',').map((s) => s.trim()).filter((s) => COMP_RE.test(subject(s)));
    if (!sels.length) continue;
    const props = r.decls.replace(/\/\*[\s\S]*?\*\//g, '').split(';')
      .map((d) => d.split(':')[0].trim().toLowerCase()).filter((p) => VISUAL.test(p));
    if (props.length) bad.push({ line: r.line, sel: sels.join(', '), props: [...new Set(props)] });
  }
  return bad;
}

/** CSS z pliku: .css w całości, z .html – bloki <style> (z numerem wiersza początku). */
function sources(file) {
  const text = readFileSync(file, 'utf8');
  if (/ui-wyjatek-plik\s*:\s*[^\s*]/.test(text)) return [];
  if (file.endsWith('.css')) return [[text, 1]];
  const out = [];
  for (const m of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
    const before = text.slice(0, m.index + m[0].indexOf('>') + 1);
    out.push([m[1], (before.match(/\n/g) || []).length + 1]);
  }
  return out;
}

function files(p) {
  if (statSync(p).isDirectory()) {
    return readdirSync(p).flatMap((f) => (f === 'node_modules' || f.startsWith('.') ? [] : files(join(p, f))));
  }
  return /\.(css|html)$/.test(p) && basename(p) !== 'vizrs-ui.css' ? [p] : [];
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (!args.length) { console.error('użycie: node tools/ui-gate.mjs PLIK|KATALOG…'); process.exit(2); }
  let total = 0, n = 0;
  for (const f of args.flatMap(files)) {
    n++;
    for (const [css, base] of sources(f)) {
      for (const b of check(css, base)) {
        total++;
        console.log(`${f}:${b.line}: ${b.sel} – wygląd komponentu rdzenia (${b.props.join(', ')}); zmień w vizrs-ui.css albo /* ui-wyjatek: powód */`);
      }
    }
  }
  console.log(`ui-gate: plików ${n}, naruszeń ${total}`);
  process.exit(total ? 1 : 0);
}
