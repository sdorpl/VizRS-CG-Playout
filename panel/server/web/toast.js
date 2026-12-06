// Komunikat (.toast z vizrs-ui.css) wspólny dla stron pakietu VizRS (sdorpl/VizRS PLAN-ui U5): jeden naraz, na dole
// ekranu, znika po chwili; błąd (.bad) wisi dłużej. Kopie: VizRS CG Artist (tools/sync-cg.sh), panel VizRS CG Playout
// (panel/scripts/sync-ui.sh) – zmiana tylko tutaj.
//   toast(tekst)                – informacja
//   toast(tekst, 'ok' | 'bad')  – sukces / błąd; true albo 'err' = 'bad' (dawne wywołania toast(msg, err))
//   toast(tekst, kind, { ms, title }) – własny czas, podpowiedź z pełną treścią
let el = null, timer = 0;

export function toast(text, kind = '', { ms, title = '' } = {}) {
  if (!el || !el.isConnected) {
    el = document.querySelector('.toast') || document.createElement('div');
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    if (!el.isConnected) document.body.append(el);
  }
  if (kind === true || kind === 'err') kind = 'bad';
  if (!kind) kind = '';
  el.className = 'toast' + (kind ? ' ' + kind : '');
  el.textContent = String(text);
  el.title = title;
  el.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(hideToast, ms ?? (kind === 'bad' ? 6000 : 3000));
}

export function hideToast() {
  clearTimeout(timer);
  if (el) el.hidden = true;
}
