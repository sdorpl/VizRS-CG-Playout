<!-- AGENTS.md – wyciąg z CLAUDE.md dla Gemini (bez części tylko dla Claude); generuje tools/sync-zasady.sh – nie edytuj -->
# VizRS CG Playout

Sidecar (jeden plik binarny w Ruście + bezgłowy Chromium) łączący **ErsatzTV** z silnikiem grafiki **VizRS**: komendy TCP na start klipu,
reklamy bez grafiki i wtapianie `/output` – przez nakładkę ffmpeg (grafika wprost do ffmpeg ErsatzTV) albo element grafiki „script” ErsatzTV –
oraz live ingest (RTMP/SRT przejmuje kanał). Kod ErsatzTV zostaje niezmieniony.

**Panel** (`panel/`, do 2026-11-15 osobne repo VizRS Live – połączone, plan: sdorpl/VizRS §3): polski panel kanału nad **ErsatzTV legacy** – operator nie korzysta z web GUI legacy; logika (baza, skaner, planowanie, nadawanie przez ErsatzTV Next) zostaje w legacy, panel ją pokazuje i nią steruje przez **VizRS Bridge** (C#, w procesie legacy); grafikę kanału i sloty na żywo daje sidecar przez Live API. Do tego **natywny klient panelu** (Tauri 2: AppImage, instalator Windows, `.dmg` macOS) dla stanowiska operatora.

Sidecar: kod, komentarze i komunikaty logu po angielsku; panel: po polsku. Dokumentacja i rozmowa po polsku.

<!-- pakiet:A – blok wspólny pakietu VizRS; źródło: VizRS CG System/CLAUDE.md, kopie: tools/sync-zasady.sh (nie edytuj w kopii) -->
Język pracy z użytkownikiem, dokumentacji dla programistów, komentarzy, komunikatów i UI: **polski** – pisz zgodnie z otoczeniem; **commity i `CHANGELOG.md` – po angielsku** (wpisy do 26.12.x zostają po polsku; zmiany przed wydaniem – sekcja `## Unreleased`). Jedyny wyjątek: sidecar VizRS CG Playout (`src/` w korzeniu tamtego repo) – kod, komentarze i logi po angielsku; jego dokumentacja i panel – po polsku. **UI jest wielojęzyczne**: tekst UI (strony i okna) piszesz po polsku (język źródłowy), a przekład trafia do każdego słownika aplikacji `i18n-<język>.js` w tym samym commicie (rdzeń `i18n.js`, okna – `lang.rs`; bramka `i18n-check.sh`; sdorpl/VizRS `PLAN-i18n.md`); nazwy i treść użytkownika w UI – w `translate="no"`. **Instrukcje użytkownika są dwujęzyczne, domyślnie po angielsku**: `README.md` i instrukcje dla użytkownika (`docs/GUIDE*.md`, `QUICK_START.txt`) piszesz po angielsku (źródło; GitHub domyślnie pokazuje angielski), a przekład polski leży obok (`README.pl.md`, `docs/INSTRUKCJA*.md`, `SZYBKI_START.txt`; przełącznik języka w pierwszym wierszu obu plików) ze znacznikiem `translation-source` i zmienia się w tym samym commicie co źródło (bramka `tools/check-translations.sh`, w CI przez `tools/check-docs.sh`; zmiana źródła, która przekładu nie dotyczy – `tools/check-translations.sh --stamp <przekład>`). Dokumentacja dla programistów (DOKUMENTACJA, API, RUNBOOK, STATUS, LUKI, plany, zasady) – tylko po polsku.

## Pakiet VizRS

To repo jest częścią pakietu **VizRS**. **Centrum projektu (hub i wiki): [sdorpl/VizRS](https://github.com/sdorpl/VizRS)** (lokalnie `../VizRS`) – opis pakietu i każdej aplikacji, styki (`STYKI.md`), zgodność wydań (`ZGODNOSC.md`), stos, porty i spis całej dokumentacji. Co dotyczy więcej niż jednej aplikacji, opisuj tam; szczegóły aplikacji – w jej repozytorium.

| Aplikacja (katalog obok, `../`) | Rola | Dostawca styku |
|---|---|---|
| **VizRS CG System** (`VizRS CG System`) | silnik grafiki: Trio, wyjście `/output`, TCP 6100, HTTP/SSE, `vizrs-render`; źródło wspólnego kodu i zasad pakietu | protokół VizRS, `/output`, `vizrs-render`, format show i `.cgpack` (`docs/API.md`) |
| **VizRS CG Artist** (`VizRS CG Artist`) | edytor scen i animacji (Tauri 2) | – (klient CG System) |
| **VizRS CG Playout** (`VizRS CG Playout`) | sidecar grafiki i live ingest obok ErsatzTV; panel kanału nad ErsatzTV legacy (`panel/`, dawny VizRS Live): VizRS Bridge, natywny klient panelu; stos compose | Live API `:7700`, API panelu i most `/vizrs-bridge/*` (`docs/API.md`) |

VizRS Live (panel, most, okno) połączono 2026-11-15 z VizRS CG Playout w jeden produkt **„VizRS CG Playout”** z jedną wersją i jednym wydaniem (decyzja D1, plan: sdorpl/VizRS §3); repo `sdorpl/VizRS-Live-Playout` przechodzi do archiwum.

Zgodność – wszystkie aplikacje w bieżących wersjach działają razem:
- **Aplikacje rozmawiają tylko przez styki** z `STYKI.md` (TCP 6100, HTTP/SSE, `/output`, `vizrs-render`, format show i `.cgpack`, Live API, API panelu, most) – bez czytania plików, baz i katalogów danych sąsiada.
- **Styk zmienia się po obu stronach w tym samym cyklu.** Opis styku jest u dostawcy; klient opisuje tylko, jak z niego korzysta.
- **Starsza wersja sąsiada nie psuje aplikacji ani emisji** – brak nowego pola lub ścieżki to „niedostępne w tej wersji”, nie błąd.
- **Wydania razem:** przed wydaniem sprawdź z bieżącymi wersjami sąsiadów; zmianę wymagającą nowszego sąsiada odnotuj w `CHANGELOG.md` z minimalną wersją.
- **Po wydaniu – centrum projektu (tylko przy wydaniu):** w sdorpl/VizRS wiersz w `ZGODNOSC.md` (wersja, data, pliki, nowe minimalne wersje sąsiadów); zmiana funkcji albo styku – także README (§1–§2, z przekładem `README.pl.md`) i `STYKI.md`; nowy dokument – wiersz w spisie dokumentacji README. Stanu planów aplikacji centrum nie powtarza (README §9 odsyła do `docs/STATUS.md` aplikacji) – zmiana stanu punktu nie wymaga commitu w centrum.
- **Plan w innym repo:** wdrożenie punktu planu, który leży w sąsiednim repozytorium (np. A1 Artist w CG System, renderer natywny w CG System i CG Playout), aktualizuje stan tego planu w tym samym cyklu – commit w repo planu, nie tylko w repo kodu.
<!-- /pakiet:A -->

## Niepodważalne zasady

### Wspólne dla pakietu

<!-- pakiet:B -->
- **Emisja nie pada przez nasz błąd.** Błędy przez `Result`, limity czasu na połączeniach, blokady odporne na zatrucie; awaria grafiki, panelu albo zapisu na dysk nie zatrzymuje anteny ani kanału.
- **Dane z zewnątrz są obce.** Wejście z sieci, plików, ErsatzTV i sąsiadów – walidacja i limity. DOM: `textContent`, HTML tylko szablonem `html` z `dom.js` (`setHtml` – jedyne `innerHTML`; wyjątek: zamrożony `/artist`) albo `h()` panelu; bez `eval`. Serwer z UI wysyła CSP bez skryptów inline (braki istniejących – w LUKI).
- **Sekrety zostają w oknie albo w serwerze.** Tokeny dokleja pośrednik okna albo serwera – strona ich nie zna; pola sekretów w odpowiedziach maskowane, w logach ich nie ma.
- **Strona nie ma dostępu do systemu.** Okno przyjmuje komunikaty strony tylko z białej listy (`src/bridge.rs`) z limitami i tylko od strony bieżącego serwera (uprawnienie `ipc` dla jednego adresu); okno połączenia wbudowane w binarkę.
- **Żądanie zmieniające stan sprawdza pochodzenie** (`Sec-Fetch-Site`/`Origin`/`Host` albo własny nagłówek); serwery okien – tylko `127.0.0.1`, z sekretem okna.
- **Nowe wejście = granica danych + test** – nowe pole modelu, trasa, opcja, komenda, wiersz białej listy albo komunikat okna: w tym samym commicie limit/walidacja w miejscu granicy („Tego projektu”) i test.
- **Zapis atomowy, jeden zapisujący:** plik tymczasowy, `fsync`, `rename`; katalog danych ma jednego właściciela (`.vizrs.lock` w formacie serwera); uszkodzonego pliku się nie nadpisuje.
- **Zależności tylko z listy.** Serwery `vizrs` i `vizrs-live` – bez zależności; front-end – czysty JS (moduły ES), bez bundlera, bibliotek i CDN. Okna Tauri, renderer natywny i sidecar – tylko crate'y z nagłówka ich `Cargo.toml`; nowa zależność to decyzja użytkownika.
- **Okno to klient:** osobny workspace i `Cargo.lock`, nie wkompilowuje serwera (uruchamia go albo dołącza), nie powiela logiki strony (skróty edycji zostają w stronie).
- **UI wbudowane w binarkę:** nowy plik strony = wpis w `STATIC` (`include_str!`); z dysku – `--web <katalog>`.
- **Kod wspólny tylko przez synchronizację.** Źródłem kodu, wyglądu (`vizrs-ui.css`), modułów okna (`gpu.rs`, `scale.rs`, `screen.rs`, `conn_url.rs`) i zasad jest VizRS CG System; kopie – skrypty `tools/sync-cg.sh`, `scripts/sync-ui.sh`, `tools/sync-zasady.sh` (`--check` w CI), nigdy ręcznie. Cudzy kod – licencja zgodna z MIT i wpis w `THIRD-PARTY.md`. ErsatzTV – tylko przez jego interfejsy (element „script”, ścieżka FFmpeg, startup hook mostu, komendy MediatR), bez kopiowania i zmian.
- **Spójny wygląd pakietu – całe UI, nie tylko barwy.** Każdy ekran każdej aplikacji (strony, okna, AppManager) z komponentów `vizrs-ui.css` (AppManager – kopia w `theme.rs`): czcionka Inter z pakietu, barwy, promienie i cienie z tokenów; przyciski, pola, zakładki, panele, tabele, pigułki stanu, okna dialogowe (`dialogs.js`, nie `confirm()`), komunikaty (`toast.js`), menu kontekstowe (`menu.js`), przyciski komend emisji (`button.cmd`) – wspólne klasy i moduły, aplikacja dokłada tylko układ i treść; pilnuje tego bramka `tools/ui-gate.mjs` w CI każdej aplikacji (wygląd komponentu rdzenia w stylach aplikacji – tylko z `/* ui-wyjatek: powód */`). Nagłówek w jednym wierszu: logo z ikoną aplikacji (`--logo`), nawigacja / kontekst, jedna pigułka stanu, akcje bez ramki, wybór języka, konto; rzadsze akcje w menu, nie w drugim wierszu. Każda aplikacja ma własną ikonę z rodziny pakietu (znak nad napisem VizRS; źródło `icon.svg` w repozytorium). Okna mają to samo menu (Plik / Widok / Pomoc; macOS – menu programu, Edycja, Okno) z Pomoc → Sprawdź aktualizacje i O programie; „O programie”: nazwa, wersja i technika okna, dane aplikacji (serwer, moduły, katalog danych), © VizRS, licencja MIT z `THIRD-PARTY.md`, wydania. Kolor spoza tokenów tylko dla treści (grafika, wideo, narzędzia kanwy). Nowy wspólny element UI – najpierw w CG System, w pozostałych aplikacjach w tym samym cyklu; odstępstwo z powodem – w DOKUMENTACJI aplikacji. Plan: sdorpl/VizRS `PLAN-ui.md`.
- **Licencja MIT** (`LICENSE`, `Copyright (c) 2026 sdorpl`, pole `license` w manifestach).
- **Wersja rok.miesiąc.rewizja** (`26.11.1`, `26.11.2`, w grudniu `26.12.1`; bez zer wiodących). Znacznik `v<wersja>` = wersja we wszystkich manifestach („Tego projektu”). Wydania z `main` (`main-oldstable` – stan sprzed 26.11.1), tylko przez `release.yml`: wywołuje `ci.yml` tego commita, sprawdza manifesty, publikuje po zielonym.
- **Gdzie co opisywać:** README wprowadza i odsyła; działanie, opcje i zmienne – tylko `docs/DOKUMENTACJA.md` (nie powielaj w README, planach, STATUS ani `CLAUDE.md`); API dostawcy – `docs/API.md`; praca użytkownika – `docs/INSTRUKCJA*.md`; wdrożenie i awarie – `docs/RUNBOOK.md`; mapa plików – `docs/STRUKTURA.md`; plany – `docs/plany/` + wiersz w `docs/plany/README.md` (tabela „Punkt | Zakres | Wymaga | Stan”, opis punktu wykonalny w świeżej sesji, jeden punkt = jedna sesja; opisy zrobionych punktów i zamknięte analizy – do `docs/plany/archiwum/`); cały pakiet – sdorpl/VizRS.
- **Dokumentacja razem z kodem:** commit zmieniający zachowanie (UI, API, format, opcje, obrazy) aktualizuje DOKUMENTACJĘ, a przy codziennej pracy – instrukcję; API – `docs/API.md`; wdrożenie – RUNBOOK; zmiany – `CHANGELOG.md` („Unreleased”, po angielsku); zamknięta luka – wiersz z `docs/LUKI.md` usunięty; nowy albo przeniesiony plik – `docs/STRUKTURA.md`.
- **Stan – jedno źródło, wszystkie miejsca w jednym commicie.** Stan punktu (zrobione / częściowo / czeka / decyzja / propozycja, z wersją) trzyma tabela planu; nagłówek planu, wiersz w `docs/plany/README.md` i `docs/STATUS.md` podają go krótko, LUKI – tylko braki. Wydanie aktualizuje STATUS (data, etap, następne); scalenie do `main` usuwa zapisy „na gałęzi X”. Nowa propozycja od razu dostaje wiersz z numerem (numerów nie używa się ponownie). `CHANGELOG.md` tylko się wydłuża – pilnuje tego i daty STATUS `tools/check-docs.sh`.
- **Produkcji i danych użytkownika nie ruszaj bez prośby.** Testy na kopii danych, innym porcie (`--port 8099`, `--tcp 0`) albo stosie testowym; działających serwerów, stosów i kontenerów nie zatrzymuj (mogą nadawać); po teście w Dockerze sprzątasz tylko swoje – bez `down -v` i `volume prune`. Wyjątki – „Tego projektu”.
- **Zobacz wynik:** przy pracy nad UI zrzut ekranu (Playwright, PNG poza repo) obejrzany przed commitem.
<!-- /pakiet:B -->

### Tego projektu

- **Manifesty wersji (jeden produkt, jedna wersja – sprawdza `release.yml`):** `Cargo.toml`, `package.json`, panel `server/Cargo.toml`, `desktop/Cargo.toml`, `desktop/tauri.conf.json`, `bridge/VizRS.Bridge.csproj` i stała `Version` w `bridge/Bridge.cs`.
- **Miejsca zasad pakietu:** granica danych – `src/config.rs` (opcje), panel `bridge/commands.txt` (biała lista) i `server/src/routes.rs`; pochodzenie i sekrety – panel `server/src/http.rs` (CSP, `X-VizRS-Live`), `session.rs`, `secrets.rs` (`mask_secrets`); biała lista okna – `panel/desktop/src/bridge.rs`, pośrednik z tokenem – `panel/desktop/src/proxy.rs`; zależności – nagłówki `Cargo.toml` (budowa z `--locked`), testy kontraktu w Node.js – tylko biblioteka standardowa.
- **Z VizRS CG System tylko przez protokół:** TCP 6100 (`AUTH`, `STATE`, `TAKE`, `OUT`…; składnia – `../VizRS CG System/docs/API.md`), `GET /api/show`, `/output`, proces `vizrs-render stream|bounds|thumb` (kod w CG System – obraz `vizrs-cg` buduje go z tagu `VIZRS_REF`).
- **ErsatzTV bez zmian w kodzie:** tylko element „script” (`etv/templates/graphics-elements/script/vizrs.yml`, klient `vizrs-etv-client`) i nakładka `vizrs-ffmpeg` jako ścieżka FFmpeg – statyczne binarki musl z tego crate'a (amd64, arm64), instalowane przez sidecara; w obrazie ErsatzTV niczego nie doinstalowujemy. Nakładka zmienia tylko wejście płótna grafiki (ze znakami wodnymi tej pozycji) i jawnie włączone opcje `VIZRS_FFMPEG_*` (DOKUMENTACJA §1, §5); każde inne wywołanie i każdy błąd = oryginalna komenda.
- **Grafika nigdy nie zatrzymuje emisji:** komendy w tle z limitami czasu, błędy tylko do logu, awaria Chromium = czyste klatki i restart, brak sidecara = klip bez grafiki.
- **Bez GPU na ścieżce grafiki:** Chromium / `vizrs-render` renderuje programowo; obraz na amd64 i arm64 bez emulacji QEMU (DOKUMENTACJA §4 „Oracle Cloud Ampere A1”).
- **Gdzie co opisywać (uzupełnienie):** Live API (`/api/live/*`, `/health`, `/etv/pages`, `/ingest/*`) – `docs/API.md` §1. Nowa opcja = `src/config.rs` + `config.example.json` (gdy dotyczy) + `docker-compose.yml` + DOKUMENTACJA §5 + test.

#### Panel (ścieżki względem `panel/`; dokumentacja – DOKUMENTACJA §9–§15, API – `docs/API.md` §2–§3)

- **Legacy bez zmian.** Bez forka i zgłoszeń; most ładuje się do oficjalnego obrazu przez `DOTNET_STARTUP_HOOKS` + `ASPNETCORE_HOSTINGSTARTUPASSEMBLIES`. **Żadnych zapisów wprost do bazy legacy** – tylko komendy MediatR, te same co w jego UI.
- **C# tylko w moście** (`bridge/`): dyspozytor `POST /vizrs-bridge/command/{Nazwa}` z białą listą. Nowa funkcja = wiersz w `bridge/commands.txt` + Rust/JS; nowy C# tylko, gdy dyspozytor nie wystarcza – mały, ogólny endpoint (DOKUMENTACJA §10, API §3).
- **Biała lista to granica bezpieczeństwa.** Bez komend zwracających sekret w innym kształcie niż pole (`Get{Jellyfin,Emby,Plex}ConnectionParameters`), wewnętrznych (`TryCompletePlexPinFlow`, `RebuildSearchIndex`) i psutych przez legacy (DOKUMENTACJA §13).
- **Serwer bez zależności:** `server/Cargo.toml` – pusta `[dependencies]` (własny HTTP/1.1 `http.rs`, klient mostu `bridge.rs`, JSON). UI: `STATIC` w `server/src/routes.rs`, z dysku `--web server/web`; importy pilnuje test `module_imports_resolve`.
- **Okno `desktop/`** (`vizrs-cg-playout`, Tauri 2): klient panelu na serwerze – nie wkompilowuje ani nie uruchamia panelu; pośrednik `desktop/src/proxy.rs` dokleja token (strona go nie zna), także drugim portem dla podglądu `/output`; strona → okno tylko przez `desktop/src/bridge.rs`. AppImage dołącza GStreamer z wtyczkami – sprawdza to `release.yml`, nie usuwaj (decyzja użytkownika 2026-11-25). Szczegóły: DOKUMENTACJA §11 „Aplikacja okienna panelu”; test: `node desktop/tests/okno.cjs` (otwiera okna).
- **DOM panelu** tylko `textContent` i `h()` – `innerHTML` wcale; CSP bez stylów i skryptów inline na każdej odpowiedzi. Błąd legacy – toast z polskim wstępem.
- **Sekrety:** token mostu i token CG Playout nie trafiają do przeglądarki, `mask_secrets` maskuje pola `…apikey/token/password/secret`; każde żądanie zmieniające wymaga `X-VizRS-Live: 1`.
- **CG Playout tylko przez jego API** – pośrednik `/api/cg/…` z białą listą ścieżek (DOKUMENTACJA §11). Panel nie zapisuje plików CG ani legacy (decyzja R2: YAML, skrypty, JSON na wolumenie `/config`).
- **Lokalny stos użytkownika (`virtrs-*`, port 8409) to produkcja; jedyny wyjątek – `tests/deploy.sh`** (decyzja użytkownika 2026-11-07): podmienia sam panel (`live`), przejście po ekranach tylko do odczytu, błąd = powrót do poprzedniego obrazu. Legacy, CG Playout, VizRS i proxy nie restartuj; żadnego `docker compose` produkcji, zapisów w `etv-config/`, do legacy ani CG poza prośbą użytkownika.
- **Gdzie co opisywać (uzupełnienie):** panel i most – DOKUMENTACJA §9–§15 (także tabela ekranów §12, biała lista i ograniczenia legacy §13, obrazy), API – `docs/API.md` §2–§3; operator – `docs/INSTRUKCJA.md`; wdrożenie – `docs/RUNBOOK.md`; plany panelu – tylko `docs/plany/PLAN-mcr.md`.

## Współpraca z Gemini

<!-- pakiet:C -->
Szczegóły: [docs/AGENCI.md](docs/AGENCI.md) (wspólny dla pakietu). W skrócie:

- **Claude dowodzi i jako jedyny pisze kod** (lista „Kod” niżej oraz zasady, CI, Docker, testy, skrypty, manifesty, licencje, białe listy, decyzje w planach). **Gemini** redaguje wskazane pliki z listy „Dokumentacja”, uruchamia bramkę z listy „Bramka” i streszcza wynik, streszcza długie wyjścia, przeszukuje źródła (sąsiednie repo – tylko do czytania); nie commituje.
- **Kontekst Gemini:** `agy` sam wczytuje `AGENTS.md` i `GEMINI.md` (także w `-p`; importów `@plik` nie rozwija). `AGENTS.md` to **wyciąg** z `CLAUDE.md` bez części `<!-- tylko-claude -->` (start sesji, uruchamianie, testy, commity) – generuje go `tools/sync-zasady.sh`, `--check` porównuje; zwykły plik, nie dowiązanie (Portainer GitOps odrzuca symlinki). `GEMINI.md` i `docs/AGENCI.md` – wspólne dla pakietu.
- **Wywołanie:** `PATH="$HOME/.gemini/bin:$PATH" agy-delegate [-m "Gemini Hydrogen (Medium)"] [--digest] [--mode plan] --dir . "<zlecenie>"` (albo `--tier flash|flash-lo|pro` – modele z ustawień wtyczki, dziś Gemini Helium Medium/Low/High; przełączniki `agy` – AGENCI §5). Kody: 10 limit, 11 logowanie, 12 czas, 14 brak modelu, 15 odmowa uprawnień, 3 pusta odpowiedź; na stderr `AGY_USAGE`. Tylko subskrypcja Google. `--yolo` / `--dangerously-skip-permissions` – nigdy (zgoda na cały komputer). Polityka z tego bloku zastępuje wstrzykiwaną przez wtyczkę antigravity (jej `coding_policy` – wyłączone).
- **Próg opłacalności:** zlecenie ma koszt stały (zlecenie, czekanie, przegląd) – małe i wymagające decyzji zadania rób sam. Zlecaj duże porcje tekstu przy niewielu decyzjach (proza dokumentacji, też w kilku repo naraz; przeszukanie dużych źródeł; nieustrukturyzowane logi), jedno duże zamiast wielu małych, ze streszczeniem (`--digest`). Plików przerobionych przez Gemini nie czytaj ponownie – przeglądaj diff.
- **Weryfikacja:** przed zleceniem `git status` (i `git diff`, gdy pliki mają zmiany), po – diff razem z usuniętymi wierszami. Kod 0 i „gotowe” niczego nie dowodzą; bramkę uruchom sam, w czystym stanie (`agy` potrafi połatać środowisko, żeby test przeszedł); liczby, ścieżki i stany sprawdź z kodem.
<!-- /pakiet:C -->

### Ten projekt

- **Kod (tylko Claude):** `src/**`, `tests/**` (wektory, kontrakt), `Cargo.toml`, `Cargo.lock`, `package.json`, `Dockerfile`, `docker-compose*.yml`, `.release`, `etv/`, `seed/`, `bench/`, `.github/`, `config.example.json`, `tools/`; plany w `docs/plany/`. Panel: `server/**` (`*.rs`, `server/web/*`), `bridge/**` (`*.cs`, `*.csproj`, **`commands.txt`** – granica bezpieczeństwa), `desktop/**`, `tests/**`, `scripts/**`, `docker/**`, `compose*.yml`, `.env.example`.
- **Dokumentacja (Gemini – tylko pliki wskazane w zleceniu):** `README.md`, `README.pl.md`, `CHANGELOG.md`, `docs/DOKUMENTACJA.md`, `docs/API.md`, `docs/INSTRUKCJA.md`, `docs/GUIDE.md`, `docs/RUNBOOK.md`, `docs/STATUS.md`, `docs/LUKI.md`, `docs/STRUKTURA.md`.
- **Bramka (Gemini może uruchomić i streścić):** `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`, `cargo build --release`, `npm test`, `tools/sync-zasady.sh --check`; panel: to samo z `--manifest-path server/Cargo.toml` (i `desktop/`), `tests/gate.sh`, `tests/stack.sh up|seed|test|down`.

