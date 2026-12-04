# VizRS CG Playout – mapa plików

Co gdzie leży w repozytorium – sidecar i panel (wyjęte z `CLAUDE.md` 2026-11-28 – czytaj na żądanie; najpierw graf `/graphify`). Nowy albo przeniesiony plik = wiersz tutaj w tym samym commicie. Opis działania: [DOKUMENTACJA.md](DOKUMENTACJA.md) (sidecar §1–§8, panel §9–§15).

## Struktura

| Ścieżka | Rola |
|---|---|
| `src/main.rs` | start: konfiguracja, serwer, `SIGTERM` (zamyka przeglądarki) |
| `src/config.rs` | domyślne opcje, plik JSON, zmienne środowiskowe |
| `src/server.rs` | HTTP: `POST /etv?channel=N` (strumień pakietów), `GET /etv/pages` (strony VizRS), `GET /ffmpeg`, `GET /ffmpeg/frames` (nakładka ffmpeg), `GET /health`; przechwytywanie na rozmiar, przejmowanie sesji |
| `src/http.rs`, `src/json.rs` | własny minimalny HTTP/1.1 (strumienie chunked jak w Node; HTTP/1.0 dla nakładki) i JSON |
| `src/template.rs`, `src/time.rs` | kontekst klipu z danych szablonu ErsatzTV, symbole `{title}`, `{next_*}`…, wykrywanie reklam (`regex`), daty ISO |
| `src/vizrs.rs` | klient TCP VizRS (`AUTH`, `STATE`, komendy), zdarzenia kanału w kolejności, zdejmowanie/przywracanie stron przy reklamach |
| `src/capture/` (`tape.rs` – taśma crawla), `src/devtools.rs`, `src/sys.rs` | bezgłowy Chromium (screencast DevTools albo klatki na żądanie `beginFrame`, `capture_mode`, przez `--remote-debugging-pipe`), restart po awarii, `PR_SET_PDEATHSIG`, sygnały (też dla nakładki), zegar monotoniczny |
| `src/native.rs` | renderer natywny VizRS (`renderer: native\|auto`): proces `vizrs-render stream` na warstwę show (`?layers=`, `native_layers`; kolejność `layerZ`, mieszanie nachodzących warstw) albo jeden na całą antenę, rekordy klatek, prostokąty dla historii (DOKUMENTACJA §1) |
| `src/frames.rs`, `src/png.rs`, `src/rects.rs`, `src/scale.rs`, `src/area.rs`, `src/footprint.rs`, `src/bounds.rs` | historia klatek, dekodowanie PNG, widoczne prostokąty, skalowanie jak libvips, obszar grafiki (`area`), ślady stron i strefy `area: auto` (komórki 16 px, PLAN-strefy), granice stron z VizRS (`vizrs-render bounds`, PLAN-strefy S6) |
| `src/packets.rs`, `src/stream.rs`, `src/yuva.rs`, `src/delta.rs` | pakiety ETV (`Rectangles`/`Repeat`; piksele `Arc`, wspólne między obrazami), tempo strumienia i `lead_seconds`, wstrzymanie strumienia przed obrazem spoza stref, klatki `yuva420p` dla nakładki ffmpeg (z poprzedniej klatki, liczby całkowite, wątki przy dużej zmianie), delta klatek do `vizrs-ffmpeg` (tylko zmienione wiersze) |
| `src/etv_client.rs`, `src/bin/vizrs-etv-client.rs` | klient elementu „script” w kontenerze ErsatzTV: stdin → sidecar → stdout, w tle synchronizacja elementów stron |
| `src/etv_sync.rs` | sidecar instaluje programy ErsatzTV i `vizrs.yml`, a cyklicznie synchronizuje kanały i elementy stron (DOKUMENTACJA §4) |
| `src/sync.rs` | strony VizRS → elementy `page-<ID>.yml` ErsatzTV (także `vizrs-cg sync`); plików nie kasuje, bo ErsatzTV usunąłby przypisania (DOKUMENTACJA §3) |
| `src/net.rs` | wspólny klient HTTP programów ErsatzTV (URL, połączenia z limitami czasu) |
| `src/overlay/`, `src/bin/vizrs-ffmpeg.rs` | nakładka ffmpeg ErsatzTV (binarka `vizrs-ffmpeg`): płótno grafiki zastąpione klatkami `yuva420p` z sidecara (DOKUMENTACJA §1); `settings.rs`, `args.rs` (argumenty ffmpeg), `cuda.rs`, `cpu.rs`, `ram_sync.rs`, `canvas.rs`, `zones.rs`, `relay.rs` (strumień klatek), `run.rs` (przebieg, przejęcie anteny) |
| `src/ingest.rs` | live ingest w sidecarze: `POST /ingest` (MPEG-TS z odbiornika, token), `GET /ingest` (strumień od ostatniej klatki kluczowej), `GET /ingest/state`; parser PAT/PMT/klatek kluczowych |
| `src/listener.rs` | odbiorniki live ingest (`vizrs-ffmpeg vizrs-ingest`, usługa `ingest` w profilu compose): ffmpeg `-listen` RTMP/SRT → `-c copy` MPEG-TS → sidecar |
| `src/live_shows.rs`, `src/standby.ts` | audycje na żywo w ramówce: lista `<etv_config>/vizrs-live/shows.json` (z `live_shows` tylko pierwszy raz), definicje Remote Stream ErsatzTV obok; sekunda czerni MPEG-TS slotu bez sygnału (dla ffprobe ErsatzTV) |
| `src/panel.rs`, `src/etv_api.rs`, `src/encoder.rs` | live API dla VizRS Live (`/api/live/*`, `panel_token`; bez własnej strony – dawny Live Panel `/live` usunięty 2026-11-07): stan kanałów, ZDEJMIJ / WPUŚĆ (`control.json`), koder nakładki (`encoder.json`: presety x264/NVENC/QSV, profil H.264, opcje x264, klatki B sprzętowe; czytane też przez `vizrs-ffmpeg`; `.env` tylko na start), kreator audycji LIVE (plik; skan i Smart Collection `LIVE · …` – przy znaczniku `etv_steps: "panel"` robi je panel przez most, K28); klient API ErsatzTV (odczyt; zapis tylko bez znacznika) i parser XMLTV |
| `src/thumbs.rs` | miniatury stron VizRS dla panelu (`GET /api/live/thumbs/<numer>.png`): `vizrs-render thumb`, pamięć podręczna wg wersji strony w `<etv_config>/vizrs-live/thumbs/` |
| `src/takeover.rs` | przejęcie kawałka przez live w nakładce (`VIZRS_FFMPEG_INGEST`): przebiegi kawałek/live do tej samej playlisty HLS, `-ss`/`-t`/`-output_ts_offset` z EXTINF, komenda live z koderem i HLS ErsatzTV, przełączanie pipe'ów grafiki; restart przebiegu przy strefach poszerzonych w środku kawałka (`area: auto`, PLAN-strefy S3b) |
| `etv/templates/…/vizrs.yml` | definicja elementu grafiki „VizRS” dla ErsatzTV |
| `Dockerfile` | obraz sidecara: binarka i `vizrs-render` z wydania VizRS (`VIZRS_REF`; arm64 krzyżowo) + `chromium-headless-shell` |
| `tests/*.rs`, `tests/vectors/` | testy Rusta, wektory referencyjne |
| `tests/contract/` | testy kontraktu w Node.js (`npm test`) |
| `seed/` | dane startowe stosu: show VizRS, baza ErsatzTV (kanał 1), media testowe; obraz `vizrs-seed` z wydania – `init.sh` wypełnia puste wolumeny i daje sidecarowi dostęp, stos bez plików z hosta (Portainer z GitHuba; DOKUMENTACJA §4) |
| `bench/` | benchmark sidecara (`sidecar.mjs`, scena `scene.html`, obraz i compose, DOKUMENTACJA §8) |
| `docs/` | dokumentacja produktu: `DOKUMENTACJA.md` (sidecar §1–§8, panel §9–§15), `API.md` (Live API, API panelu i mostu), `INSTRUKCJA.md` (operator), `RUNBOOK.md` (wdrożenie, kopie, wydanie), `STATUS.md`, `LUKI.md`; `plany/` – plany prac (spis: `plany/README.md`; `PLAN-mcr.md` – jedyny plan rozwoju panelu, `native.md`, `PLAN-strefy.md`; zakończone w `plany/archiwum/`) |
| `.github/workflows/ci.yml` | testy, binarka jako artefakt |
| `.github/workflows/release.yml` | po znaczniku `v*` – jedno wydanie produktu: archiwa sidecara i panelu (Linux x86_64/arm64), obrazy `vizrs-cg`, `vizrs-seed`, `vizrs-live`, `vizrs-live-legacy` (amd64 + arm64), AppImage okna panelu, wydanie GitHub; sprawdza jedną wersję (Cargo.toml, panel, okno, most) |


### Panel (ścieżki względem `panel/`)

| Ścieżka | Rola |
|---|---|
| `bridge/Bridge.cs` | VizRS Bridge (C#, .NET 10): hak startowy, `/vizrs-bridge/{health,commands,command/…,upload/…}`, refleksja po `ErsatzTV.Application`, serializacja wyników |
| `bridge/commands.txt` | biała lista komend legacy (jedna w wierszu, `#` – komentarz) |
| `server/src/main.rs` | serwer panelu: start, połączenia, healthcheck, stan aplikacji |
| `server/src/config.rs`, `session.rs` | opcje i `VIZRS_LIVE_*`; ciasteczko, logowanie (konto, token, pierwsze konto), limit prób, autoryzacja, API kont `/api/users` |
| `server/src/accounts.rs`, `crypto.rs` | konta i sesje w katalogu danych (`users.json`, `sessions.json`, role); SHA-256, HMAC, PBKDF2 bez crate'ów |
| `server/src/routes.rs` | routing `/api/*`, komendy ErsatzTV, stan, `STATIC` (CSRF/CSP – `http.rs`) |
| `server/src/proxy.rs`, `upload.rs`, `secrets.rs` | pośrednik ErsatzTV i CG (`/api/cg/…`, strumienie, podgląd, miniatury); przesyłanie obrazów; `mask_secrets` |
| `server/src/bridge.rs` | klient HTTP mostu i CG Playout (sieć wewnętrzna) |
| `server/src/http.rs` | minimalny HTTP/1.1: jedno żądanie na połączenie, limity rozmiaru i czasu, nagłówki bezpieczeństwa |
| `desktop/` | aplikacja VizRS CG Playout – natywny klient panelu (Tauri 2, program `vizrs-cg-playout`): `src/main.rs` (opcje, stan, start), `src/window.rs` (okna), `src/menu.rs`, `src/ipc.rs` (komenda `ipc`, okno połączenia); `src/gpu.rs`, `scale.rs`, `screen.rs`, `conn_url.rs` (adres i token serwera), `lang.rs` (język okna) – kopie z VizRS CG System (`scripts/sync-ui.sh`, `--check` w CI; kopiuje też `server/web/i18n.js`, `desktop/src/lang.rs` i `scripts/i18n-extract.mjs`), `src/proxy.rs` (pośrednik z tokenem), `src/connect.rs` + `ui/connect.html` (okno połączenia), `src/bridge.rs` (biała lista), `tests/okno.cjs` (Linux, z `vizrs-live`), `tests/paczka.cjs` (okno z paczki na każdym systemie); `tauri.conf.json` (paczki: sam klient) |
| `desktop/src/lang.rs` | język okna panelu (kopia z CG System; `panel/desktop/src/lang.rs`) |
| `server/web/desktop.js` | most panelu z aplikacją `desktop/` (tytuł okna, alarm); w przeglądarce nic nie robi |
| `server/web/i18n.js` | rdzeń języków (kopia z CG System; `panel/server/web/i18n.js`) |
| `server/web/fonts/` | czcionka interfejsu Inter (woff2 latin + latin-ext, 400–800, `LICENSE.txt` – OFL-1.1): kopia z CG System (`panel/scripts/sync-ui.sh`), w binarce – `FONTS` w `routes.rs` |
| `server/web/icon.svg` | ikona panelu w przeglądarce (favicon) i logo w pasku górnym (`--logo`); ikona okna i paczek – `desktop/icons/` (źródło `desktop/icons/icon.svg`, pliki: `npx @tauri-apps/cli@2 icon`) |
| `server/web/i18n-en.js` | słownik panelu i okna panelu (`panel/server/web/i18n-en.js`) |
| `server/web/app.js`, `core.js` | wejście i pasek górny; DOM (`h`, `table`…), `api`/`cmd`, toast, dialog, router (`VIEWS`), etykiety `PL`, kontrola białej listy |
| `server/web/form.js`, `parts.js`, `when.js`, `tasks.js`, `check.js` | formularz z metadanych komend; `crudView`, `itemsEditor`, `contentPicker`, `dayBar`; „kiedy obowiązuje”; wyniki zadań w tle z logu legacy; kontrola ramówki |
| `server/web/views/*.js` | ekrany (po jednym pliku na grupę menu albo duży ekran; spis: DOKUMENTACJA §11 „UI”) |
| `docker/` | `legacy-bridge.Dockerfile` (oficjalny legacy + DLL + `commands.txt` + workstation GC; bez limitu sterty – strojenie Ampere A1 w nakładce CG Playout), `live.Dockerfile` (`scratch`, musl, kompilacja krzyżowa z `-C target-cpu=neoverse-n1` dla arm64), `proxy.Caddyfile` |
| `.env.example` | zmienne panelu (`VIZRS_LIVE_*`, `LEGACY_IMAGE`); wdrożenie panelu – `docker-compose.live.yml` w korzeniu repo, karta graficzna – `docker-compose.{vaapi,nvidia}.yml` |
| `compose.build.yml` | nakładka do lokalnej budowy obrazów panelu i legacy z mostem (`tests/deploy.sh`); Portainer jej nie używa |
| `scripts/check-caddy.sh` | `docker/proxy.Caddyfile` = kopia w `configs:` nakładki `docker-compose.live.yml` (CI, `deploy.sh`) |
| `scripts/sync-ui.sh` | kopiowanie i `--check` vizrs-ui.css, czcionki Inter (`server/web/fonts/`), modułów okna oraz `i18n.js`, `lang.rs`, `i18n-extract.mjs` z CG System (`panel/scripts/sync-ui.sh`) |
| `scripts/i18n-extract.mjs` | narzędzie słowników (kopia z CG System; `panel/scripts/i18n-extract.mjs`) |
| `scripts/i18n-check.sh` | bramka słowników języków w CI (`panel/scripts/i18n-check.sh`) |
| `tests/` | `deploy.sh` (szybkie testy + wdrożenie panelu na lokalny stos + `prod-smoke.cjs`, przejście tylko do odczytu), `stack.sh` (stos testowy, smoke, seed), `e2e.cjs` (Playwright + atrapy), `gate.sh` (pełna bramka, CI), `real.sh` (prawdziwe usługi), `mock-bridge.cjs` (atrapa mostu do zrzutów UI bez Dockera), `hwaccel.sh` (akceleracja Intel/AMD/NVIDIA w obrazie legacy – CI i wydanie) |
| `scripts/plan.sh` | automat planu: jeden punkt = jedna świeża sesja `claude -p`; dzienniki w `.plan-logs/` (poza repo) |
| `../.github/workflows/` | `panel-ci.yml` (bramka panelu), `panel-legacy-latest.yml` (co tydzień najnowsze legacy); wydanie panelu w `release.yml` produktu (jeden tag `v*`: binarka, obrazy `vizrs-live`, `vizrs-live-legacy`, AppImage) |

**Model panelu:** Przeglądarka → `POST /api/cmd/{Nazwa}` (panel, ciasteczko + `X-VizRS-Live`) → `POST /vizrs-bridge/command/{Nazwa}` (token mostu, biała lista) → komenda legacy przez MediatR. Wynik: `{"ok":true,"result":…}`, odrzucenie legacy `{"ok":false,"error":…}`, zadanie w tle `queued` (202), wynik nieodczytywalny `warning`. Formularze budują się z metadanych `GET /api/commands` (typy parametrów, wyliczenia); wyliczeń typów zagnieżdżonych most nie opisuje – listy są wtedy w pliku ekranu. Zmiany ramówki wchodzą na antenę dopiero po przebudowie playoutu. Szczegóły: [docs/DOKUMENTACJA.md](DOKUMENTACJA.md) §10–§12, trasy – [docs/API.md](API.md).
