// Most panelu z oknem VizRS CG Playout (desktop/, Tauri 2); w przeglądarce nic nie robi.
// Protokół jak okna VizRS CG System i VizRS CG Artist: window.__vizrsPost('app:' + JSON) – aplikacja przyjmuje
// tylko { t: 'state', title, alert } i { t: 'fullscreen', on } (biała lista: desktop/src/bridge.rs). Własny moduł zamiast native.js CG System:
// tamten buduje okno pytania przez innerHTML i style w wierszu, czego panel nie robi (CSP, tekst przez textContent).
const shell = window.__vizrsShell;

/** W oknie aplikacji: pełny ekran okna (podgląd kanału) – true; w przeglądarce nic nie robi – false. */
export function windowFullscreen(on) {
  if (!shell || typeof window.__vizrsPost !== 'function') return false;
  try { window.__vizrsPost('app:' + JSON.stringify({ t: 'fullscreen', on: !!on })); } catch { return false; }
  return true;
}

export function desktopBridge() {
  if (!shell || typeof window.__vizrsPost !== 'function') return;
  document.documentElement.classList.add('native');
  // tytuł okna: ekran (w pasku zadań widać, co jest otwarte); alarm (nie samo ostrzeżenie) – okno w tle prosi o uwagę
  const state = () => {
    const screen = document.querySelector('.side a.on')?.firstChild?.textContent?.trim(); // bez licznika .n z menu
    const alarm = document.querySelector('#alarm:not([hidden]):not(.warn-only)');
    return { t: 'state', title: (alarm ? '● ALARM – ' : '') + (screen ? screen + ' – ' : '') + 'VizRS CG Playout', alert: !!alarm };
  };
  let last = '';
  const sync = () => {
    const j = JSON.stringify(state());
    if (j === last) return;
    last = j;
    try { window.__vizrsPost('app:' + j); } catch { /* okno zamykane */ }
  };
  sync();
  setInterval(sync, 500);
  // okno programu: bez skrótów przeglądarki (szukaj, drukuj, narzędzia); Odśwież i narzędzia są w menu Widok
  addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (['F3', 'F7', 'F12'].includes(e.key) || ((e.ctrlKey || e.metaKey) && !e.altKey && k.length === 1 && 'fghjpr'.includes(k))) e.preventDefault();
  }, true);
}
