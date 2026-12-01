#!/bin/sh
# Przekłady angielskie instrukcji użytkownika – wspólne dla pakietu VizRS (źródło: VizRS CG System, kopie: tools/sync-zasady.sh).
#   tools/check-en.sh                – sprawdź przekłady; kod 1 = przekład nieaktualny albo bez źródła (CI, bramka przed commitem)
#   tools/check-en.sh --stamp PLIK…  – po przekładzie (albo gdy zmiana źródła nie dotyczy przekładu) wpisz bieżący skrót źródła
# Przekład = plik w git (także nowy, nieignorowany) z wierszem znacznika `translation-source: <ścieżka źródła w repo> <skrót>`
# (w .md jako komentarz HTML w pierwszym wierszu: <!-- translation-source: README.md 1a2b3c4d5e6f -->).
# Skrót = pierwsze 12 znaków `git hash-object` źródła; inny skrót = źródło zmieniło się od przekładu.
set -e
TOP="$(cd "$(dirname "$0")/.." && pwd)"
cd "$TOP"
hash() { git hash-object -- "$1" | cut -c1-12; }
# „źródło skrót” ze znacznika pliku $1
marker() { sed -n 's/.*translation-source: \([^ ]*\) \([0-9a-f-]*\).*/\1 \2/p' "$1" | head -n 1; }

if [ "$1" = --stamp ]; then
  shift
  [ $# -gt 0 ] || { echo "Użycie: tools/check-en.sh --stamp PLIK…" >&2; exit 2; }
  for f in "$@"; do
    m=$(marker "$f"); src=${m% *}
    [ -n "$m" ] && [ -f "$src" ] || { echo "$f: brak znacznika translation-source albo jego źródła" >&2; exit 2; }
    h=$(hash "$src"); tmp=$(mktemp)
    sed "s|translation-source: $src [0-9a-f-]*|translation-source: $src $h|" "$f" > "$tmp" && cat "$tmp" > "$f"; rm -f "$tmp"
    echo "$f ← $src $h"
  done
  exit 0
fi

bad=0; n=0
for f in $(git ls-files -co --exclude-standard | grep -E '\.en\.md$|^QUICK_START\.txt$'); do
  n=$((n + 1))
  m=$(marker "$f"); src=${m% *}; h=${m#* }
  if [ -z "$m" ]; then echo "PRZEKŁAD: $f bez wiersza translation-source" >&2; bad=1; continue; fi
  if [ ! -f "$src" ]; then echo "PRZEKŁAD: $f – brak źródła $src" >&2; bad=1; continue; fi
  [ "$h" = "$(hash "$src")" ] || {
    echo "PRZEKŁAD: $src zmienił się od przekładu $f – popraw przekład (albo, gdy zmiana go nie dotyczy) i: tools/check-en.sh --stamp $f" >&2
    bad=1
  }
done
[ $bad = 0 ] || exit 1
echo "Przekłady angielskie aktualne ($n)"
