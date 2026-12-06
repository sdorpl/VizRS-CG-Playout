# STATUS – stan prac

> Aktualizuj w tym samym commicie, który zmienia stan. Plan: [plany/PLAN-mcr.md](plany/PLAN-mcr.md), znane braki: [LUKI.md](LUKI.md), opis działania: [DOKUMENTACJA.md](DOKUMENTACJA.md), specyfikacja API: [API.md](API.md), zmiany wydań: [CHANGELOG.md](../CHANGELOG.md).
>
> **Ostatnia aktualizacja:** 2026-12-06

## Bieżący etap

**Wydanie 26.12.9** (2026-12-06): panel na wspólnych przyciskach komend emisji `button.cmd` i komunikacie `toast.js` (sdorpl/VizRS PLAN-ui U5), bramka spójności UI `scripts/ui-gate.mjs` w CI panelu (U7); `vizrs-ui.css` z VizRS CG System 26.12.8. 26.12.8 (2026-12-06): panel na wspólnych komponentach pakietu (sdorpl/VizRS PLAN-ui U4) – nagłówki sekcji `.sec`, dioda nagrywania `.led`, przełącznik kanałów ramówki `.tabs`; `vizrs-ui.css` i `i18n.js` z VizRS CG System 26.12.7 (przetłumaczone podpowiedzi pól wielowierszowych). 26.12.7 (2026-12-04): zawartość 26.12.6 (znacznik bez wydania – CI panelu nie pobierał z CG System plików czcionki Inter do sprawdzenia kopii). 26.12.6: spójny UI pakietu (sdorpl/VizRS PLAN-ui U1, U3) – czcionka Inter z `vizrs-ui.css` VizRS CG System 26.12.5 (pliki wbudowane w `vizrs-live`, `/fonts/`), pasek górny panelu w jednym wierszu z ikoną panelu jako logo i jedną pigułką stanu (szczegóły w podpowiedzi). 26.12.5 (2026-12-04): własna ikona VizRS CG Playout z napisem VizRS (rodzina ikon pakietu) – okno panelu, paczki i favicon strony panelu (`/icon.svg`). 26.12.4 (2026-12-03): panel po angielsku – ok. 140 kolejnych przekładów (dziennik emisji, import ramówki, przeglądarka mediów, kosz, mozaika, kalendarz); narzędzie przekładów i rdzeń `i18n.js` z VizRS CG System 26.12.3. 26.12.3 (2026-12-03): „O programie” w oknie panelu z tą samą treścią co w pozostałych aplikacjach pakietu (zasada Z14); README i przewodnik użytkownika domyślnie po angielsku (`README.md`, `docs/GUIDE.md`) z przekładem polskim obok. 26.12.2 (2026-12-03): kanał bez playoutu bez podglądu – w mozaice kafel „brak playoutu” poza limitem podglądów, na karcie w Na antenie bez „Podgląd ▶”. Stosy s1, s2 i s3 (Portainer, obrazy `:latest`; s3 – stos `vizplay-s3` od 2026-11-21) dostają każde wydanie przy najbliższym przebiegu `stack-refresh`. Sidecar i panel wychodzą razem (jedna wersja `vizrs-cg` = `vizrs-live`, wydanie z bramką CI od 26.11.32); wersje sąsiadów – `ZGODNOSC.md` w [sdorpl/VizRS](https://github.com/sdorpl/VizRS/blob/main/ZGODNOSC.md), zmiany – [CHANGELOG.md](../CHANGELOG.md).

Ostatnie wydania (szczegóły w CHANGELOG):
- 26.11.29–26.11.30 – zdarzenia wtórne (K15) z ważnością i zatwierdzaniem (K16), symbol `{next_start_iso}` (Za chwilę Z4), okno AppImage logowane kontem (K20), renderer natywny z VizRS CG System 26.11.13;
- 26.11.31–26.11.33 – okno AppImage z GStreamerem i podglądem `/output`, grafika VizRS na pozycji bez elementu VizRS, wydanie z bramką CI;
- 26.11.34–26.11.35 – grafika na pozycji bez elementu także przy `ingest_anytime`, yt-dlp 2026.11.23 dla wejścia YouTube;
- 26.11.36 – nagła emisja live: przebudowa Refresh zamiast Reset (K22), okno przejęcia kanału z datą (K23), „zachowaj odcinek” (K24);
- 26.11.37 – kreator szablonu dnia (K25) i jego wariant blokowy (K26), ramówka dnia (K27), kroki audycji LIVE w legacy przez most i usunięta trasa `rebuild` (K28);
- 26.11.38 – okno panelu: tytuł bez licznika z menu, nagłówek „VizRS CG Playout” zamiast „VizRS Live”;
- 26.11.39 – okno panelu `vizrs-cg-playout` (`pl.vizrs.CgPlayout`) z instalatorem NSIS i `.dmg`, podpis operacji `Panel · stanowisko`, audyt zależności (`cargo audit`);
- 26.11.40 – okno panelu na Tauri 2.13 (`glib` 0.22, `webkit2gtk` 3; `tauri-plugin-dialog` tymczasowo z gita);
- 26.11.41 – okno panelu jako `.deb` (z GStreamerem z systemu) i `.rpm`, instalator NSIS dla wszystkich (Program Files);
- 26.11.44 (26.11.42–26.11.43 bez wydania) – wielojęzyczny panel i okno panelu (lista języków w pasku, menu Widok → Język), AppImage okna w podkatalogu artefaktu;
- 26.12.1 – okno panelu na macOS Intel, AppImage okna z aktualizacją przez Gear Lever / AppImageUpdate / AppManager, instrukcje po angielsku;
- 26.12.2 – kanał bez playoutu bez podglądu (mozaika i karta w Na antenie);
- 26.12.3 – „O programie” w oknie panelu jak w pozostałych aplikacjach (Z14), instrukcje domyślnie po angielsku;
- 26.12.4 – ok. 140 kolejnych przekładów panelu;
- 26.12.5 – własna ikona VizRS CG Playout;
- 26.12.7 (26.12.6 bez wydania) – spójny UI pakietu: czcionka Inter, pasek górny w jednym wierszu (PLAN-ui U1, U3);
- 26.12.8 – panel na wspólnych komponentach pakietu (PLAN-ui U4), przetłumaczone podpowiedzi pól wielowierszowych;
- 26.12.9 – przyciski komend emisji i komunikaty z rdzenia (PLAN-ui U5), bramka spójności UI w CI (U7).

**PLAN-mcr** ([plany/PLAN-mcr.md](plany/PLAN-mcr.md)): K1–K28 zrobione i wydane (K22–K24 – nagła emisja live, w 26.11.36; K25–K28 w 26.11.37); sloty na żywo i nagła emisja z prawdziwym OBS sprawdzone ręcznie przez użytkownika (2026-11-28), test Plexa usunięty (Q1 zamknięte); K25 (kreator szablonu dnia w Harmonogramach), K26 (kreator dla playoutu blokowego – bloki i szablon dnia, przypisanie w kalendarzu), K27 (ramówka dnia – lista plików na datę jako harmonogram zastępczy z rokiem) i K28 (D3 – kroki audycji LIVE w legacy przez most, CG tylko plik i odczyt, trasa `rebuild` usunięta) zrobione (2026-11-28, wydane w 26.11.37); propozycje bez decyzji: §8.

## Następne

1. **s1, s2, s3 na 26.12.7** – przy najbliższym przebiegu `stack-refresh` (obrazy `:latest`).
2. PLAN-mcr wykonany w całości (K1–K28); nowe punkty – tylko po decyzji użytkownika. Próba ErsatzTV Next odrzucona ([archiwum/PLAN-mcr-zrobione.md §8.7](plany/archiwum/PLAN-mcr-zrobione.md)), D4 zamknięte (§9).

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
| K1–K21 | PLAN-mcr: sesje, CSP, kontrola ramówki, mozaika, import ramówki, warstwy i TAKE/OUT, as-run, zdarzenia wtórne z ważnością, alarmy, konta operatorów, okno logowane kontem, jedno konto w pakiecie | [plany/PLAN-mcr.md](plany/PLAN-mcr.md) §4 |

## Panel – historia wydań

Wydania od 26.11.11 (wspólne z sidecarem) opisuje [CHANGELOG.md](../CHANGELOG.md); niżej historia panelu sprzed połączenia.

### Wydanie 26.11.10 (2026-11-14, gałąź `main`)

Okno panelu: przy NVIDIA rysowanie Skia na CPU – rasteryzacja na GPU wywracała proces strony (puste okno); po awarii procesu strony okno wczytuje stronę od nowa (`panel/desktop/src/gpu.rs`, `main.rs` – jak VizRS CG Artist 26.11.8 i okno Trio). Panel (`panel/server/`) bez zmian względem 26.11.9.

### Wydanie 26.11.9 (2026-11-14)

Okno panelu: na KDE Plasma Wayland przy niecałkowitej skali okno otwiera się przez XWayland – ostre piksele zamiast bufora ×2 zmniejszanego przez kompozytor (`panel/desktop/src/scale.rs`, `gpu.rs` – jak VizRS CG Artist 26.11.7); pierwszy AppImage aplikacji w wydaniu. Panel (`panel/server/`) bez zmian względem 26.11.8.

### Wydanie 26.11.8 (2026-11-14)

26.11.7 nieopublikowane (bramka wydania: test e2e wybierał pole w zwiniętej karcie reguły kanału). Grafika na przejęcie kanału przez live ingest: w regule kanału logo (`on_live`, np. strona 7510 – NA ŻYWO na BTB), grafika ramówki wstrzymana na czas przejęcia; wiersz „Grafika” w Slotach na żywo, nowe zdarzenia w Dzienniku emisji – z CG Playout 26.11.10.

Wcześniej – 26.11.6 (2026-11-14): Dziennik emisji jako centralne miejsce logów (live ingest, przejęcia, sidecar CG – z CG Playout 26.11.9), aplikacja `desktop/`: akceleracja WebKitGTK na NVIDIA i rozmiar okna przy skalowaniu ułamkowym, nakładka CG Playout z `MEDIA_MOUNT`.

Wcześniej – 26.11.5 (2026-11-13): 26.11.2–26.11.4 nieopublikowane (bramka wydania: wyścig routera; zamierzony 404 miniatury liczony jako błąd testu; chwiejny test podglądu i nieaktualny `desktop/Cargo.lock`). Powiększenie miniatury po najechaniu. Aplikacja na Tauri 2 (`desktop/`), wspólny rdzeń wyglądu `vizrs-ui.css`, profile kodowania bez akceleracji, karta pozycji na telefonie, wybór znaków wodnych i elementów graficznych z wyszukiwarką i miniaturami (strony VizRS – z CG Playout 26.11.4). Szczegóły: CHANGELOG.

### Wydanie 26.11.1 (2026-11-12, gałąź `main`)

Pierwsze wydanie w numeracji rok.miesiąc.rewizja: zawartość 1.3.0-test.1 i późniejszych zmian z `next-v`; poprzednia `main` → `main-oldstable`.

### PLAN-mcr – wydanie testowe 1.3.0-test.1 (2026-11-10, gałąź `next-v`)

Zrobione w panelu: K1–K11, K18 (sesje, CSP, numeracja kanałów, rozdzielczości, silnik Next, wyniki zadań w tle, historia bloków, biblioteki, kontrola ramówki, mozaika, import ramówki, HEVC/AC-3). K12–K14 i K17 – strona panelu gotowa, włącza się po `features` z VizRS CG Playout; K15–K16 – kontrakt API ([DOKUMENTACJA.md §11](DOKUMENTACJA.md#11-panel-vizrs-live) oraz [API.md §2](API.md)). Zrzuty bez legacy: atrapa mostu `panel/tests/mock-bridge.cjs` (`MOCK_CG=1 MOCK_HLS=1`). e2e nowych punktów – do sprawdzenia w CI (bramka `release.yml` przed publikacją obrazów).

**Kroki ręczne po tym wydaniu:** (1) VizRS CG Playout – zaimplementować kontrakt K12–K17 (`features`, `layers`, `take/continue/out`, `asrun`, `VIZRS_ALERT_WEBHOOK`, potem K15/K16) i wydać razem z panelem; (2) Q1 z użytkownikiem; (3) po zielonej bramce i teście na stosie `virtrs` – scalenie `next-v` do `main` i wydanie 1.3.0.

**Jeden przebieg** luk i planu rozwoju: [PLAN-mcr.md](plany/PLAN-mcr.md) §4 (K1–K18 + Q1 ręcznie), realizacja na gałęzi **`next-v`**. Stan: przebieg wykonany do 1.3.0-test.1 (wyżej); następne – kontrakt CG Playout (K12–K17) i Q1. Decyzja użytkownika 2026-11-09: **zostajemy przy ErsatzTV legacy** (wariant A, PLAN-mcr §6). Punkty K12–K17 wymagają zmian w API VizRS CG Playout.

## Panel – kroki ręczne (czekają na użytkownika)

- Lokalny stos `virtrs` (poza repo): `.env` poprawiony 2026-11-16 (`COMPOSE_FILE` z `docker-compose.live.yml` i `panel/compose.build.yml`, `COMPOSE_PROFILES=grafika,ingest`; kopia `.env.bak-przed-p4`). Kroki ręczne sprzed połączenia (nakładka `compose.cg-playout.yml`, legacy v26.12.0, `VIZRS_LIVE_VIZRS_URL`) są nieaktualne – historia w gicie (`d849485` i wcześniej).

## Panel – blokery / uwagi

- e2e wymaga Playwright (`PLAYWRIGHT_DIR` albo `panel/tests/local.env`) i Dockera (stos testowy).
- Prawdziwe usługi (`panel/tests/real.sh`) sprawdza się ręcznie; przed `panel/tests/stack.sh test` zawsze `panel/tests/real.sh down` (inaczej liczby pozycji w e2e się nie zgadzają).
