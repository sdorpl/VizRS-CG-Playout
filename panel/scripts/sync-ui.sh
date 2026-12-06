#!/bin/sh
# Wspólny rdzeń wyglądu rodziny VizRS (vizrs-ui.css) – kopia ze źródła w VizRS CG System (source/web/vizrs-ui.css) –
# rdzeń języków interfejsu (server/web/i18n.js ← source/web/i18n.js, scripts/i18n-extract.mjs ← source/tools/), komunikaty (server/web/toast.js ← source/web/toast.js),
# bramka spójności UI (scripts/ui-gate.mjs ← source/tools/ui-gate.mjs)
# i moduły okna wspólne dla okien pakietu (desktop/src/gpu.rs, scale.rs, screen.rs, conn_url.rs ← source/shell/src/),
# informacja o aktualizacji AppImage (scripts/appimage-update-info.sh ← deploy/appimage/update-info.sh; wydanie)
# i czcionka interfejsu Inter (server/web/fonts/ ← source/web/fonts/inter/: pliki z `url(/fonts/…)` w vizrs-ui.css + LICENSE.txt).
#   scripts/sync-ui.sh [KATALOG-CG-SYSTEM]          – skopiuj vizrs-ui.css do server/web/ i zapisz wersję źródła
#   scripts/sync-ui.sh --check [KATALOG-CG-SYSTEM]  – sprawdź, że server/web/vizrs-ui.css jest identyczny ze źródłem (CI, deploy.sh)
# Domyślnie ../../VizRS CG System (repo obok repozytorium VizRS CG Playout). Wersja źródła: server/web/CG_SYSTEM (commit CG System; CI pobiera ten stan do --check).
# Zmiana wyglądu wspólnego zawsze najpierw w CG System, potem tu ten skrypt; style własne panelu – server/web/style.css.
set -e
CHECK=
[ "$1" = --check ] && { CHECK=1; shift; }
TOP="$(cd "$(dirname "$0")/.." && pwd)"
CG="${1:-$TOP/../../VizRS CG System}"
SRC="$CG/source/web/vizrs-ui.css"
DST="$TOP/server/web/vizrs-ui.css"
[ -f "$SRC" ] || { echo "sync-ui: brak źródła $SRC" >&2; exit 2; }
WINDOW="gpu.rs scale.rs screen.rs conn_url.rs lang.rs"
# rdzeń języków interfejsu i jego narzędzie (słownik server/web/i18n-en.js jest tutejszy)
I18N="$CG/source/web/i18n.js"
I18N_TOOL="$CG/source/tools/i18n-extract.mjs"
# wspólny moduł komunikatów pakietu (.toast z vizrs-ui.css; sdorpl/VizRS PLAN-ui U5)
TOAST="$CG/source/web/toast.js"
# bramka spójności UI pakietu (sdorpl/VizRS PLAN-ui U7; w CI: node scripts/ui-gate.mjs server/web desktop/ui)
UI_GATE="$CG/source/tools/ui-gate.mjs"
# .upd_info i .zsync AppImage okna panelu – ten sam skrypt w wydaniach całego pakietu
UPD="$CG/deploy/appimage/update-info.sh"
# czcionka Inter: dokładnie te pliki, które wskazuje @font-face w vizrs-ui.css (panel podaje je pod /fonts/, server/src/routes.rs FONTS)
FONT_SRC="$CG/source/web/fonts/inter"
FONT_DST="$TOP/server/web/fonts"
FONTS="$(grep -o 'url(/fonts/[^)]*)' "$SRC" | sed 's|url(/fonts/||; s|)$||' | sort -u | tr '\n' ' ')LICENSE.txt"
if [ -n "$CHECK" ]; then
  cmp -s "$SRC" "$DST" || { echo "sync-ui: server/web/vizrs-ui.css różni się od CG System – uruchom scripts/sync-ui.sh" >&2; exit 1; }
  cmp -s "$I18N" "$TOP/server/web/i18n.js" || { echo "sync-ui: server/web/i18n.js różni się od CG System – uruchom scripts/sync-ui.sh" >&2; exit 1; }
  cmp -s "$UI_GATE" "$TOP/scripts/ui-gate.mjs" || { echo "sync-ui: scripts/ui-gate.mjs różni się od CG System – uruchom scripts/sync-ui.sh" >&2; exit 1; }
  cmp -s "$TOAST" "$TOP/server/web/toast.js" || { echo "sync-ui: server/web/toast.js różni się od CG System – uruchom scripts/sync-ui.sh" >&2; exit 1; }
  cmp -s "$I18N_TOOL" "$TOP/scripts/i18n-extract.mjs" || { echo "sync-ui: scripts/i18n-extract.mjs różni się od CG System – uruchom scripts/sync-ui.sh" >&2; exit 1; }
  cmp -s "$UPD" "$TOP/scripts/appimage-update-info.sh" || { echo "sync-ui: scripts/appimage-update-info.sh różni się od CG System – uruchom scripts/sync-ui.sh" >&2; exit 1; }
  for f in $WINDOW; do
    cmp -s "$CG/source/shell/src/$f" "$TOP/desktop/src/$f" || { echo "sync-ui: desktop/src/$f różni się od CG System – uruchom scripts/sync-ui.sh" >&2; exit 1; }
  done
  for f in $FONTS; do
    cmp -s "$FONT_SRC/$f" "$FONT_DST/$f" || { echo "sync-ui: server/web/fonts/$f różni się od CG System – uruchom scripts/sync-ui.sh" >&2; exit 1; }
  done
  for f in "$FONT_DST"/*; do
    case " $FONTS " in *" ${f##*/} "*) ;; *) echo "sync-ui: server/web/fonts/${f##*/} nie jest w vizrs-ui.css – uruchom scripts/sync-ui.sh" >&2; exit 1 ;; esac
  done
  echo "server/web/vizrs-ui.css i moduły okna zgodne z CG System ($(git -C "$CG" describe --tags --always 2>/dev/null || echo '?'))"
  exit 0
fi
cp "$SRC" "$DST"
cp "$I18N" "$TOP/server/web/i18n.js"
cp "$I18N_TOOL" "$TOP/scripts/i18n-extract.mjs"
cp "$TOAST" "$TOP/server/web/toast.js"
cp "$UI_GATE" "$TOP/scripts/ui-gate.mjs"
cp "$UPD" "$TOP/scripts/appimage-update-info.sh"
for f in $WINDOW; do cp "$CG/source/shell/src/$f" "$TOP/desktop/src/$f"; done
rm -rf "$FONT_DST" && mkdir -p "$FONT_DST"
for f in $FONTS; do cp "$FONT_SRC/$f" "$FONT_DST/$f"; done
git -C "$CG" rev-parse HEAD > "$TOP/server/web/CG_SYSTEM"
echo "Skopiowano vizrs-ui.css z CG System $(git -C "$CG" describe --tags --always 2>/dev/null || echo '?') – sprawdź: git diff --stat server/web/"
