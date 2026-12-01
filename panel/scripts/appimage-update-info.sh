#!/bin/sh
# Informacja o aktualizacji AppImage pakietu VizRS – jeden mechanizm dla menedżerów AppImage (Gear Lever,
# AppImageUpdate) i VizRS AppManagera (STYKI.md centrum, „Aktualizacja AppImage”).
# Wpisuje napis do sekcji ELF `.upd_info` runtime'u AppImage (typ 2; 1024 B, pusta po appimagetool i bundlerze Tauri)
# i tworzy obok `<plik>.zsync` (zsyncmake: pełna suma SHA-1 pliku – po niej menedżer poznaje, że jest nowsza wersja).
# Kolejność w wydaniu: ostateczna nazwa pliku → ten skrypt → SHA256SUMS.txt (suma obejmuje wpisaną informację).
# Użycie: update-info.sh PLIK.AppImage 'gh-releases-zsync|sdorpl|REPO|latest|Wzór-*-x86_64.AppImage.zsync'
# Wymaga: objdump, readelf (binutils), zsyncmake (pakiet zsync).
# Źródło: VizRS CG System deploy/appimage/update-info.sh; kopie: CG Artist (tools/sync-cg.sh), CG Playout
# (panel/scripts/sync-ui.sh), centrum – appmanager/tools/sync-cg.sh. Zmiana tylko tutaj, potem synchronizacja.
set -e
f="$1"; info="$2"
[ -f "$f" ] && [ -n "$info" ] || { echo "Użycie: $0 PLIK.AppImage INFORMACJA" >&2; exit 1; }
case "$info" in
  gh-releases-zsync\|*\|*\|*\|*.zsync) ;;
  *) echo "update-info: oczekuję 'gh-releases-zsync|właściciel|repo|latest|wzór.zsync', jest: $info" >&2; exit 1 ;;
esac
for t in objdump readelf zsyncmake; do
  command -v "$t" >/dev/null || { echo "update-info: brak $t (binutils, zsync)" >&2; exit 1; }
done
# objdump -h: Idx Name Size VMA LMA File-off Algn
sec=$(objdump -h "$f" | awk '$2 == ".upd_info" { print $3, $6 }')
[ -n "$sec" ] || { echo "update-info: $f bez sekcji .upd_info (to nie AppImage typ 2)" >&2; exit 1; }
size=$((0x${sec% *})); off=$((0x${sec#* }))
[ "${#info}" -lt "$size" ] || { echo "update-info: napis dłuższy niż sekcja ($size B)" >&2; exit 1; }
dd if=/dev/zero of="$f" bs=1 seek="$off" count="$size" conv=notrunc status=none
printf '%s' "$info" | dd of="$f" bs=1 seek="$off" conv=notrunc status=none
# tak samo jak czyta Gear Lever
got=$(readelf --string-dump=.upd_info --wide "$f" | sed -n 's/^ *\[ *0\] *//p')
[ "$got" = "$info" ] || { echo "update-info: w sekcji jest '$got', nie '$info'" >&2; exit 1; }
name=$(basename "$f")
# -u: adres pliku względem .zsync (oba w tym samym wydaniu)
(cd "$(dirname "$f")" && zsyncmake -u "$name" -o "$name.zsync" "$name" >/dev/null)
echo "update-info: $name ← $info (+ $name.zsync)"
