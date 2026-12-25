# STATUS – stan prac

> Aktualizuj w tym samym commicie, który zmienia stan. Plan: [plany/PLAN-mcr.md](plany/PLAN-mcr.md), znane braki: [LUKI.md](LUKI.md), opis działania: [DOKUMENTACJA.md](DOKUMENTACJA.md), specyfikacja API: [API.md](API.md), zmiany wydań: [CHANGELOG.md](../CHANGELOG.md).
>
> **Ostatnia aktualizacja:** 2026-12-25

## Bieżący etap

**Wydanie 26.12.13** (2026-12-25; znacznik v26.12.12 nie ma wydania – ta sama treść, budowa stanęła na clippy z Rusta 1.101 i teście): mała strefa grafiki na pustej antenie, wejście strony widoczne od pierwszej klatki także w kawałku bez elementu VizRS (PLAN-strefy, „Poprawki 2026-12-24”) i renderer natywny z VizRS CG System 26.12.12 (tańsze tło `glow`). Sidecar i panel wychodzą razem, z jedną wersją (`vizrs-cg` = `vizrs-live`); historia wydań – [CHANGELOG.md](../CHANGELOG.md), wersje sąsiadów – `ZGODNOSC.md` w [sdorpl/VizRS](https://github.com/sdorpl/VizRS/blob/main/ZGODNOSC.md).

**Niewydane (2026-12-25):** luki panelu #5, #9, #12, #17, #19, #25 i sidecara #28 zamknięte (skany z blokadą i postępem, stan konta Plex, własna kolejność kolekcji filmów, głęboka synchronizacja, walidator YAML, CI na ffmpeg z obrazu ErsatzTV); #4 i #8 były nieaktualne. Nowe funkcje panelu wymagają nowego obrazu `vizrs-live-legacy` (most); ze starszym panel działa jak dotąd.

**Stosy s1, s2, s3** (Portainer) biorą obrazy `:latest`; po wydaniu `stack-refresh` wpisuje nowe wersje do `.release`, co przeładowuje stosy.

**Plany:** [PLAN-mcr](plany/PLAN-mcr.md) (K1–K28) i [PLAN-strefy](plany/PLAN-strefy.md) (S0–S6) wykonane. Próba ErsatzTV Next odrzucona ([archiwum/PLAN-mcr-zrobione.md §8.7](plany/archiwum/PLAN-mcr-zrobione.md)). Nowe punkty panelu – tylko po decyzji użytkownika.

## Następne

Kolejność prac całego pakietu – sdorpl/VizRS [PLAN-domkniecie.md](https://github.com/sdorpl/VizRS/blob/main/PLAN-domkniecie.md). W tym repo:

1. pomiar na Ampere A1 razem z VizRS CG System: koszt renderera natywnego i Chromium, strefy na s1 i s2 (PLAN-strefy „Wdrożenie S6” pkt 3).

## Panel – zrobione (wg planu)

**Grafika i sloty na żywo** – przez **VizRS CG Playout** (sidecar w tym repo): reguły grafiki (`/api/live/graphics`), stan wejść, przejęcie kanału, audycje LIVE. Logika zostaje w CG Playout; panel woła jego API przez pośrednika `/api/cg/…`.

| Punkt | Zakres | Gdzie |
|---|---|---|
| R0 | fundament UI: moduły, formularz z metadanych, wspólne edytory | `panel/server/web/{core,form,parts}.js` |
| R1–R2 | harmonogramy z pozycjami; playouty wszystkich rodzajów, harmonogramy zastępcze | `views/harmonogramy.js`, `views/playouty.js` |
| R3–R4 | biblioteki lokalne, skan, przeglądarka, kosz; kolekcje (4 rodzaje) i playlisty | `views/media.js`, `views/listy.js`, `views/playlisty.js` |
| R5 | profile kodowania, znaki wodne (wgrywanie obrazu – jedyny nowy endpoint mostu), wypełniacze, logo kanału | `views/{profile,znaki,wypelniacze}.js`, `bridge/` `/upload` |
| R6 | bloki, szablony dnia, deco, kalendarz tygodnia playoutu blokowego | `views/{bloki,deco,kalendarz}.js`, `when.js` |
| R7 | ustawienia legacy, logi, konserwacja, test odtwarzania | `views/system.js` |
| R8 | Jellyfin, Emby, Plex (PIN), strumienie zdalne; sekrety tylko do zapisu | `views/zrodla.js`, `mask_secrets` |
| R9 | grafika VizRS i sloty na żywo (pośrednik CG Playout) | `views/grafika.js`, `/api/cg/…` |
| R10 | web GUI legacy zamknięte za proxy Caddy, lista pokrycia, legacy v26.12.0, CI | `panel/docker/proxy.Caddyfile`, `.github/workflows/` |
| R11 | wydanie 1.0: instrukcja operatora, runbook, obrazy ghcr, przegląd bezpieczeństwa | `docs/INSTRUKCJA.md`, `docs/RUNBOOK.md`, `release.yml` |
| R12 | Sloty na żywo (MCR), Audycje LIVE, operator i studio w pasku górnym | `views/live.js`, `app.js` |
| K1–K28 | PLAN-mcr: sesje, CSP, kontrola ramówki, mozaika, import ramówki, warstwy i TAKE/OUT, as-run, zdarzenia wtórne z ważnością, alarmy, konta operatorów, okno logowane kontem, jedno konto w pakiecie, nagła emisja live, kreator szablonu dnia, ramówka dnia | [plany/PLAN-mcr.md](plany/PLAN-mcr.md) §4 |

## Panel – blokery / uwagi

- e2e wymaga Playwright (`PLAYWRIGHT_DIR` albo `panel/tests/local.env`) i Dockera (stos testowy).
- Prawdziwe usługi (`panel/tests/real.sh`) sprawdza się ręcznie; przed `panel/tests/stack.sh test` zawsze `panel/tests/real.sh down` (inaczej liczby pozycji w e2e się nie zgadzają).
