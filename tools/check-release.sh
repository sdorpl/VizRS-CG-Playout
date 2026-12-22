#!/bin/sh
# Czy najnowszy znacznik wydania ma opublikowane wydanie na GitHubie – wspólne dla pakietu VizRS
# (źródło: VizRS CG System, kopie: tools/sync-zasady.sh). Wydanie, którego CI padło (np. brak maszyny macOS),
# zostawia sam znacznik, a CHANGELOG i STATUS mówią o nim jak o wydanym.
#   tools/check-release.sh [przedrostek]   – domyślnie „v”; centrum: „appmanager-v”. Kod 1 = znacznik bez wydania
# Potrzebne: git z origin i gh (w CI GH_TOKEN). Uruchamiaj po zakończeniu release.yml; w CI – raz w tygodniu (audit.yml).
set -e
cd "$(dirname "$0")/.."
PREFIX="${1:-v}"
# wersje bez łącznika (wydania wstępne -rc pomijane), najwyższa na końcu
ver=$(git ls-remote --tags --refs origin "refs/tags/${PREFIX}[0-9]*" | sed "s|.*refs/tags/$PREFIX||" | grep -E '^[0-9]+(\.[0-9]+)*$' | sort -V | tail -n 1)
[ -n "$ver" ] || { echo "Brak znaczników $PREFIX* w origin" >&2; exit 2; }
tag="$PREFIX$ver"
state=$(gh release view "$tag" --json isDraft --jq .isDraft 2>&1) || {
  case "$state" in
    *"release not found"*) echo "WYDANIE: znacznik $tag nie ma wydania na GitHubie – sprawdź przebieg release.yml" >&2; exit 1;;
    *) echo "gh: $state" >&2; exit 2;;
  esac
}
[ "$state" = false ] || { echo "WYDANIE: $tag jest tylko szkicem" >&2; exit 1; }
echo "Najnowszy znacznik $tag ma opublikowane wydanie"
