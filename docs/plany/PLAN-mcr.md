# Plan rozwoju VizRS Live (PLAN-mcr) – braki wobec legacy, wzorzec Viz Channel Branding, legacy czy Next

> **Stan:** gałąź `next-v`, wydanie testowe 1.3.0-test.1 (2026-11-10): K1–K11, K18 zrobione; K12–K14, K17 – panel gotowy, czeka na VizRS CG Playout; K15–K16 – kontrakt; Q1 zamknięte (2026-11-28: OBS sprawdzone ręcznie, test Plexa usunięty decyzją użytkownika); decyzja legacy/Next: **A – legacy** (§6), próba N0/N1 odrzucona (2026-11-28, §8.7). Nagła emisja live (§5): K22–K24 zrobione i wydane w 26.11.36 (K24 drogą W1). K25 – kreator szablonu dnia, K26 – kreator dla playoutu blokowego i K27 – ramówka dnia zrobione (2026-11-28, niewydane); do zrobienia (decyzja 2026-11-28 „dokończ cały plan”): K28 – D3, jedna droga zapisu do legacy. Stan prac: [../STATUS.md](../STATUS.md), znane braki: [../LUKI.md](../LUKI.md), opis działania: [../DOKUMENTACJA.md](../DOKUMENTACJA.md).
>
> **Jedyny dokument planów rozwoju VizRS Live** (decyzja użytkownika 2026-11-09): nowe plany i punkty panelu dopisuj tutaj – nowy punkt w tabeli §4 (w miejscu kolejki, które mu odpowiada) i opis w §5, nowe analizy jako kolejne sekcje – zamiast zakładać nowe pliki `PLAN-*.md`. Zakończone plany [PLAN-rozbudowy.md](archiwum/PLAN-rozbudowy.md) i [PLAN-makieta.md](archiwum/PLAN-makieta.md) zostają jako archiwum.
>
> Treść: §4 tabela punktów (stan – jedyne źródło), §5 punkty otwarte, §7 harmonogram w stylu ffplayout (podstawa K27), §9 zdublowane funkcje (podstawa K28). Analizy §1–§3, §6, §8 i opisy punktów zrobionych – [archiwum/PLAN-mcr-zrobione.md](archiwum/PLAN-mcr-zrobione.md) (sesja planu czyta tylko ten plik; archiwum – gdy punkt się do niego odwołuje).

## 1. Źródła i ograniczenia rozpoznania

W archiwum: [PLAN-mcr-zrobione.md](archiwum/PLAN-mcr-zrobione.md) §1.

## 2. Web GUI legacy – co jeszcze nie ma odpowiednika

W archiwum: [PLAN-mcr-zrobione.md](archiwum/PLAN-mcr-zrobione.md) §2.

## 3. Wzorzec Vizrt – co z niego brać

W archiwum: [PLAN-mcr-zrobione.md](archiwum/PLAN-mcr-zrobione.md) §3.

## 4. Jeden przebieg: luki + plan

**Decyzja użytkownika (2026-11-09): wariant A – zostajemy przy ErsatzTV legacy** (§6). Realizacja na gałęzi **`next-v`**.

Przebieg łączy [LUKI.md](../LUKI.md) i punkty z §2–§3 w jedną kolejkę: najpierw G1 (bezpieczeństwo), potem szybkie G2 wobec legacy (tylko panel i biała lista), potem funkcje MCR z danych, które panel już ma, na końcu punkty wymagające zmian w API VizRS CG Playout i G3. Luki spoza przebiegu – na końcu tej sekcji, z powodem.

**Jak pracować.** Jak w [PLAN-rozbudowy.md](archiwum/PLAN-rozbudowy.md) („Jak pracować”): jeden punkt = jedna sesja, pierwszy „do zrobienia” ze spełnionym „Wymaga”, warunki „gotowe”, commit „Kn: …”. Testy wg [PLAN-makieta.md](archiwum/PLAN-makieta.md): `DEPLOY_SHOTS=<katalog poza repo> tests/deploy.sh` zielony, zrzut obejrzany, nowe przypadki w `tests/e2e.cjs` (sprawdzi je CI). Zamknięta luka: wiersz usunięty z LUKI i wpis w `CHANGELOG.md` („Niewydane”). Punkty **CG** zmieniają API VizRS CG Playout – zasada „pakiet zawsze zgodny”: najpierw CG Playout (kod, testy kontraktu, jego DOKUMENTACJA §1 „Live API”), potem panel, w tym samym cyklu; starszy CG Playout nie może psuć panelu (brak pola = brak elementu UI). Punkt **ręcznie** robi się z użytkownikiem – automat go pomija.

| Punkt | Zakres | Wymaga | Stan |
|---|---|---|---|
| K1 | Sesje panelu: losowy identyfikator sesji zamiast tokenu w ciasteczku, wylogowanie, wygasanie (LUKI #2, G1) | – | zrobione (2026-11-09) |
| K2 | CSP zawężone do znanych źródeł obrazów i ramek zamiast `http:`/`https:` (LUKI #6, G1) | – | zrobione (2026-11-09) |
| K3 | Numeracja kanałów naraz (LUKI #23) | – | zrobione (2026-11-09) |
| K4 | Własne rozdzielczości w Profilach (LUKI #24) | – | zrobione (2026-11-09) |
| K5 | Silnik Next w Profilach i Diagnostyce, paczka diagnostyczna (LUKI #11, #27) | – | zrobione (2026-11-09; #27 zostaje – DOKUMENTACJA §4) |
| K6 | Wyniki zadań w tle (nakładanie pozycji, konserwacja) w panelu, nie tylko w Logach (LUKI #10) | – | zrobione (2026-11-09) |
| K7 | Diagnostyka i historia playoutu blokowego (LUKI #13, część #25) | – | zrobione (2026-11-09) |
| K8 | Biblioteki: czas folderów obrazów, skan jednego serialu, wyodrębnianie napisów (LUKI #18, #26) | – | zrobione (2026-11-09) |
| K9 | Kontrola ramówki: błędy na czerwono w Na antenie, EPG i Playoutach (Vizrt B) | K6 | zrobione (2026-11-09) |
| K10 | Mozaika kanałów (multiview) w Na antenie (Vizrt J) | K9 | zrobione (2026-11-09) |
| K11 | Import ramówki z pliku CSV/XML do playlisty legacy (Vizrt E) | – | zrobione (2026-11-09) |
| Q1 | Sloty na żywo z prawdziwym sygnałem OBS → CG Playout, Plex z prawdziwym kontem (LUKI #3, G1) | – | zamknięte (2026-11-28): OBS sprawdzone ręcznie przez użytkownika; test Plexa z prawdziwym kontem usunięty decyzją użytkownika |
| K12 | Warstwy i strony VizRS na antenie w karcie kanału (LUKI #22, Vizrt D; CG) | – | zrobione (panel + CG Playout 26.11.x) |
| K13 | Ręczne TAKE / CONTINUE / OUT pojedynczej strony (Vizrt H; CG) | K12 | zrobione (panel + CG Playout 26.11.x) |
| K14 | Dziennik emisji (as-run) z eksportem CSV (Vizrt C; CG) | K12 | zrobione (panel + CG Playout 26.11.x) |
| K15 | Zdarzenia wtórne przypięte do audycji/kolekcji, oś pozycji z grafiką (Vizrt A; CG) | K12 | zrobione (2026-11-24, wydane w 26.11.29; cel tylko po tytule – niżej) |
| K16 | Ważność (od–do) i zatwierdzanie stron promo (Vizrt G; CG) | K15 | zrobione (2026-11-24, wydane w 26.11.29) |
| K17 | Alarmy: banner, dźwięk, webhook (Vizrt I; webhook w CG) | K9, K14 | zrobione (panel + CG Playout 26.11.x) |
| K18 | Podgląd kanału: HEVC w `mux.js`, dźwięk inny niż AAC – sprawdzić wykonalność (LUKI #21, G3) | – | zrobione (2026-11-09) |
| K19 | Konta operatorów: login i hasło zamiast tokenu, konfiguracja z panelu (pierwsze konto kodem z logu, Użytkownicy, Moje konto, role admin/operator, sesje na wolumenie) | – | zrobione (2026-11-18, gałąź `live-ingest-new`) |
| K20 | Okno AppImage logowane kontem (pośrednik z sesją konta zamiast `Bearer`) | K19 | zrobione (2026-11-24, wydane w 26.11.29) |
| K21 | Jedno konto w pakiecie (opcja): konta panelu logują do VizRS Trio i Artist (przełącznik w Użytkownicy, `/api/sso`, CG System `--panel-login`) | K19 | zrobione (2026-11-18, `live-ingest-new` + CG System `konta-panelu`) |
| K22 | Przebudowa ramówki bez kasowania postępu serii: Refresh zamiast Reset po zapisie emisji audycji i na karcie kanału | – | zrobione (2026-11-28, wydane w 26.11.36) |
| K23 | Nagła emisja na żywo z datą: zaplanowane okno przejęcia kanału w CG Playout (wariant B, decyzja użytkownika 2026-11-28), wybór losu pozycji pod spodem przy dodawaniu (CG) | K22 | zrobione (2026-11-28, wydane w 26.11.36; sprawdzone ręcznie przez użytkownika) |
| K24 | Zachowanie odcinka pozycji zastąpionej przez nagłą emisję (wybór „zachowaj odcinek” z K23): rozpoznanie w legacy, potem wykonanie | K23 | zrobione (2026-11-28, wydane w 26.11.36; droga W1) |
| K25 | Kreator szablonu dnia w Harmonogramach: bloki godzinowe (start, czas, źródło, losowo/po kolei, wypełniacz) → pozycje harmonogramu, kontrola nakładania i pełnej doby (dawna propozycja „K20” z §7.3, decyzja użytkownika 2026-11-28) | – | zrobione (2026-11-28, niewydane) |
| K26 | Kreator szablonu dnia dla playoutu blokowego: bloki kreatora K25 jako bloki legacy o tej długości (`CreateBlock`, `ReplaceBlockItems`) i szablon dnia z ich godzinami (`ReplaceTemplateItems`), opcjonalnie przypisanie w kalendarzu tygodnia (wydzielone z K25 – nie wyszło tanio, opis w §5) | K25 | zrobione (2026-11-28, niewydane) |
| K27 | Ramówka dnia: edytor listy plików na konkretną datę dla kanału z playoutem klasycznym (wzorzec ffplayout, §7.3), zapis jako jednodniowy harmonogram zastępczy z rokiem (pliki przez playlistę dnia) | – | zrobione (2026-11-28, niewydane) |
| K28 | D3 z §9: CG Playout przestaje pisać do legacy – kroki audycji LIVE (kolekcja `LIVE · …`, skan biblioteki, usunięcie kolekcji) wykonuje panel przez most; trasa `rebuild` (Reset) CG znika albo zostaje tylko do odczytu stanu | – | do zrobienia (decyzja użytkownika 2026-11-28) |

**Poza przebiegiem** (wiersze zostają w LUKI):

| LUKI | Dlaczego nie w przebiegu |
|---|---|
| #1 TLS | zamierzone: serwer bez zależności, TLS w zewnętrznym proxy (RUNBOOK) |
| #5 blokada biblioteki, #8 test odtwarzania, #9 postęp skanu, #12 stan Plex | poza MediatR – wymagałyby nowego kodu C# w moście; korzyść mała |
| #14 pliki YAML/skrypty, #20 elementy graficzne, walidator YAML z #25 | decyzja R2 (panel nie zapisuje na `/config`); zmiana tylko decyzją użytkownika – wtedy także Scripted Schedule (§6, C2) |
| #15, #17 | zamierzone albo ograniczenie legacy |
| #16 Trakt, #19 głęboki skan | pominięte świadomie (klucz API Trakt; rzadko potrzebny) |
| Vizrt F (dane w stronach) | praca w VizRS CG System i CG Playout, nie w panelu |

## 5. Punkty

Opisy punktów zrobionych i zamkniętych (K1–K26, Q1, wstęp „Nagła emisja na żywo”) – w archiwum: [PLAN-mcr-zrobione.md §5](archiwum/PLAN-mcr-zrobione.md#5-punkty). Tu tylko punkty otwarte.

### K27 – ramówka dnia (decyzja użytkownika 2026-11-28)
Specyfikacja: §7.3 „Ramówka dnia” (dawne „K19”) – ekran albo karta w Playoutach dla playoutu **klasycznego**: kanał i data, lista pozycji z wyliczonymi godzinami (start doby + suma długości z metadanych legacy), pasek zapełnienia doby, pozycje po końcu doby na czerwono; dodawanie z Przeglądarki i wyszukiwarki, zmiana kolejności, usuwanie, „zapętl do pełnej doby”, „kopiuj dzień na datę…”, źródło z importu K11; zapis: harmonogram „VizRS dzień RRRR-MM-DD · kanał” (`CreateProgramSchedule`, `ReplaceProgramScheduleItems`: pierwsza pozycja `Fixed` ścisła o starcie doby, reszta `Dynamic`, każda jeden element mediów, ogon i zapas z wybranego wypełniacza), dopięty jako zastępczy playoutu z `LimitToDateRange` i rokiem na tę datę, na pierwszym miejscu (`ReplacePlayoutAlternateScheduleItems` – ten sam wzór co K24 `keepApply` w `views/live.js`; wspólny kod wydzielić, nie kopiować), legacy sam robi Refresh; odczyt dnia z harmonogramu dnia i porównanie z EPG; sprzątanie „usuń dni starsze niż N” z potwierdzeniem. Przed kodem sprawdzić w źródłach legacy (`~/.cache/legacy-src`) punkty (2)–(4) z §7.3: pozycja z jednym elementem mediów (`MediaItemId`) w `ReplaceProgramScheduleItems` – inaczej zapasowo playlista na dzień (`CreatePlaylist`, `ReplacePlaylistItems`, jak K11); `Fixed` ścisła po przekroczeniu doby; wydajność wielu zastępczych. Dzień okna K24 („Nagła emisja …”) i dzień K27 na tę samą datę się wykluczają – panel ostrzega. Gotowe: e2e (dzień zapisany jako zastępczy z rokiem, pozycje, sprzątanie), DOKUMENTACJA §12, INSTRUKCJA, zrzut UI.

**Rozstrzygnięcia w źródłach legacy (2026-11-28, `~/.cache/legacy-src`, przed kodem):** (1) dopasowanie zastępczego po roku – `AlternateScheduleSelector` bierze `StartYear`/`EndYear`, gdy oba są ustawione (działa – potwierdza też e2e K24 w prawdziwym legacy); (2) `Fixed` **ścisła** po przekroczeniu doby – `PlayoutModeSchedulerBase.GetStartTimeAfter`: gdy bieżąca godzina jest po godzinie startu, ściśle przesuwa start na następną dobę; budowa idzie dobami (`PlayoutBuilder`, harmonogram wybierany raz na przebieg), a kotwica po zmianie harmonogramu zastępczego liczy start pierwszej pozycji nowego harmonogramu od chwili końca poprzedniego dnia – ścisłe 00:00 po przekroczeniu = **cały dzień przepada**. Dlatego pierwsza pozycja dnia jest `Fixed` o 00:00 **elastycznie**: po przekroczeniu zaczyna od razu; elastycznie czeka na następną północ najwyżej 12 h (`MaximumFlexibleWait`), więc lista krótsza niż 12 h zaczęłaby się od nowa – panel ostrzega; (3) pozycja harmonogramu z jednym plikiem (`MediaItemId`, `CollectionType` = `Movie`/`Episode`/`OtherVideo`/…) – **odrzucana**: `ProgramScheduleItemCommandBase.CollectionTypeMustBeValid` zna tylko kolekcje, seriale, sezony, artystów, wielokolekcje, inteligentne, powtórki, playlisty i zapytania („[CollectionType] is invalid”) – zapasowo **playlista na dzień** (`CreatePlaylist` + `ReplacePlaylistItems`, jak K11) i jedna pozycja harmonogramu z playlistą w trybie „kilka pozycji” (`MultipleMode=Count` = liczba plików; `PlaylistEnumerator` daje po jednym pliku z każdej pozycji playlisty po kolei, powtórzone pliki dzielą wyliczacz); (4) wiele zastępczych – selektor jest liniowy (tani), ale `PlayoutBuilder` przy każdej budowie wczytuje treść harmonogramów **wszystkich** zastępczych, a `ReplacePlayoutAlternateScheduleItems` sprawdza każdy dzień zbudowanego horyzontu – stąd ręczne „usuń stare dni”; nie mierzone na stosie testowym. Refresh: `ReplacePlayoutAlternateScheduleItems` przebudowuje (Refresh) tylko, gdy zmienił się harmonogram któregoś zbudowanego dnia; `ReplaceProgramScheduleItems` – tylko playouty z tym harmonogramem jako głównym; `ReplacePlaylistItems` – nic. Ponowny zapis istniejącego dnia zleca więc `BuildPlayout` Refresh panel.

**Zrobione (2026-11-28, niewydane):** ekran Ramówka → „Ramówka dnia” (`views/dzien.js`, wpis w `STATIC`): kanał (playouty klasyczne) i data, zapisane dni kanału, lista z godzinami od 00:00 z `GetMediaItemInfo`, pasek zapełnienia doby, pozycja przez północ i pozycje po końcu doby na czerwono; wyszukiwarka pojedynczych plików (zapytania jak w Przeglądarce), „Z pliku…” (parser i dopasowanie importu K11 – `candidates` wyeksportowane z `views/import.js`; tylko jednoznaczne dopasowania), ↑ ↓ ✕, „Zapętl do pełnej doby”, „Kopiuj dzień na datę…”, wypełniacz ogona i zapasu; kontrola `dayCheck` (błędy: data, przeszłość, pusta lista, ponad 500 pozycji, brak długości; ostrzeżenia: po końcu doby, przekroczenie, lista < 12 h, wolny czas, dzień dzisiejszy). Zapis: grupa playlist „VizRS dni”, playlista i harmonogram „VizRS dzień RRRR-MM-DD · k.N” (pozycja: playlista, `Fixed` 00:00 `Flexible`, `Multiple`/`Count` = liczba plików, ogon i zapas), zastępczy na jedną datę z rokiem na pierwszym miejscu; przy błędzie panel usuwa założone obiekty; komunikat mówi, czy Refresh robi legacy (nowy dzień), czy panel (ponowny zapis). Odczyt dnia do edycji, porównanie z EPG (`GetFuturePlayoutItemsById`), „Usuń ten dzień…”, „Usuń stare dni…” (N dni, lista do potwierdzenia). Wspólny kod z K24 wydzielony do `oneday.js` (`playoutAlts`, `withDayFirst`, `withoutSchedule`, `putDayAlt`, `dropDayAlt`, `dayOf`, nazwy dni) – `keepPlan`/`keepApply`/`keepUndo` w `views/live.js` używają go zamiast własnej kopii; „zachowaj odcinek” na dzień z ramówką dnia odmawia z opisem, ekran dnia ostrzega o innym zastępczym na tę datę. Bez nowych komend mostu. e2e (czyste funkcje; zapis dnia w legacy – playlista, harmonogram, zastępczy z rokiem; ponowna edycja z Refresh z panelu; sprzątanie; usunięcie), atrapa mostu (grupy playlist, `DeletePlaylist`, `BuildPlayout`, długości plików, wyszukiwanie `type:other_video`), DOKUMENTACJA §12, INSTRUKCJA, zrzuty UI z atrapą. **Ograniczenia:** start doby zawsze 00:00; bez `in`/`out` (§7.2); edycja trwającego dnia działa od przebudowy; plik bez treści legacy pomija w playliście, a licznik zostaje – lista zawinie się na początek; zaznaczonych pozycji z Przeglądarki nie da się przekazać wprost do ramówki dnia (wyszukiwarka ekranu używa tych samych zapytań).

### K28 – D3: jedna droga zapisu do legacy (decyzja użytkownika 2026-11-28)
Dziś CG Playout (`src/etv_api.rs`, wołane z `src/panel.rs`: `scan`, `create_collection`/`update_collection`, `delete_collection`, `reset_playout`) pisze do legacy przez REST obok mostu panelu. Zrobić: kroki audycji LIVE w ErsatzTV (kolekcja inteligentna `LIVE · <tytuł>` z zapytaniem `etv_api::show_query`, skan biblioteki, usunięcie kolekcji przy usunięciu audycji) wykonuje panel przez most (komendy z białej listy: `CreateSmartCollection`/`UpdateSmartCollection`/`DeleteSmartCollection`, skan biblioteki – sprawdzić nazwy w `bridge/commands.txt` i źródłach legacy); CG Playout zostaje przy pliku audycji (`shows.json`, `.yml`) i odczycie (kanały, kolekcje, EPG). Zmiana styku po obu stronach w jednym wydaniu: CG – nowa cecha w `features` (np. `shows_panel_steps`), przy której CG nie wykonuje kroków legacy i zwraca w `steps` tylko plik; starszy panel bez tej cechy działa jak dziś (zgodność wsteczna: CG bez wiedzy o panelu dalej wykonuje kroki, gdy żądanie nie niesie znacznika panelu – np. pole `etv_steps: "panel"` w `POST/PUT/DELETE /api/live/shows`). Trasa `POST /api/live/channels/<n>/rebuild` (Reset): panel jej nie woła od K22 – usunąć z CG i z białej listy pośrednika (`panel/server/src/proxy.rs`) albo zostawić z adnotacją; decyzja w punkcie z uzasadnieniem. Nazwa `LIVE · …` zostaje zarezerwowana (dziś pigułka „CG Playout” w Kolekcjach – po zmianie „audycja LIVE”). Gotowe: testy kontraktu CG (z i bez znacznika), e2e panelu (audycja: kolekcja przez most, usunięcie), API.md §1, DOKUMENTACJA §1 i §12, §9 D3 → „zrobione”, STYKI w centrum przy wydaniu.

## 6. Legacy czy Next

Decyzja: **A – legacy** (2026-11-09); analiza w archiwum: [PLAN-mcr-zrobione.md §6](archiwum/PLAN-mcr-zrobione.md#6-legacy-czy-next).

## 7. Harmonogram w stylu ffplayout – analiza (2026-11-11)

**Pytanie użytkownika:** czy sposób układania ramówki z [ffplayout](https://github.com/ffplayout/ffplayout) da się dodać do VizRS Live? **Krótka odpowiedź:** tak, ale tylko jego część „ramówka dnia jako lista plików z wyliczonymi godzinami” i „generator z szablonu”. Da się to zbudować w samym panelu, na komendach z białej listy, bez nowego kodu C#. Nie przeniesiemy tego, co w ffplayout robi silnik: punktów wejścia i wyjścia klipu, cięcia klipu, przeskoku w czasie i edycji tego, co właśnie leci, ze skutkiem od razu. Ani legacy, ani Next tego nie umieją.

**Źródła:** `ffplayout/ffplayout` na `main`, commit `5482009` (2026-11-09): README, `docs/playlist_gen.md`, `docs/folder_mode.md`, `crates/app/src/utils/generator.rs`, `crates/app/src/player/input/playlist.rs`, `frontend/src/views/PlayerView.vue`, `components/player/PlaylistGenerator.vue`, `composables/helper.ts` (`processPlaylist`). Legacy: `ErsatzTV/legacy` `main` (2026-11-11), `ErsatzTV.Core/Domain/{ProgramScheduleItem,ProgramScheduleAlternate,CollectionType}.cs`, `Scheduling/PlayoutTemplate.cs`.

### 7.1 Jak układa ramówkę ffplayout

- **Jedna playlista na dzień i kanał:** plik JSON `playlists/RRRR/MM/RRRR-MM-DD.json`, w nim `program: [{ in, out, duration, source, title?, audio?, ad?, custom_filter?, graphics? }]`. Godzin nie zapisuje się w pliku. Start pozycji = `day_start` (np. 06:00) + suma `out − in` pozycji wcześniejszych. Doba trwa `length` (zwykle 24 h).
- **Edytor dnia** (strona Player): wybór daty, przeciąganie plików z przeglądarki mediów na listę, zmiana kolejności, okno pozycji (`in`/`out`, osobna ścieżka audio, znacznik reklamy, grafika), podział klipu na N części, „zapętl”, czyli powielanie listy do pełnej doby, pozycje poza dobą na czerwono (`overtime`), kopiowanie dnia na inną datę, usuwanie, import TXT/M3U z kontrolą plików, podgląd klipu. Zapis jest jawny, przyciskiem. Gdy ktoś inny zmienił ten dzień, ffplayout ostrzega o niezapisanych zmianach.
- **Generator:** prosty (wszystkie albo wybrane foldery, po kolei albo losowo) i zaawansowany, z szablonu bloków `{ start, duration, shuffle, paths[] }`. Każdy blok wypełnia się plikami z folderów, bez powtórzenia klipu tuż po sobie i z limitem powtórzeń, a resztę bloku dopełnia wypełniacz. Generator pisze JSON dla zakresu dat i pomija dni, które już istnieją. Wywołanie z CLI albo przez `POST /api/playlist/{kanał}/generate/{data}`.
- **Silnik:** wybiera pozycję po zegarze (ta, w której mieści się „teraz”) i przewija ją do bieżącego miejsca. Ostatni klip przycina do końca doby, brakujący czas wypełnia wypełniaczem (plik albo folder w pętli), a gdy nie ma playlisty, gra sam wypełniacz. Pilnuje zgodności z zegarem (`stop_threshold`, wykrywa zmianę czasu letni/zimowy). Operator może przeskoczyć w przód lub w tył (`time_shift` do końca dnia). Inne tryby: `infinit` (jedna playlista w pętli) i tryb folderu (obserwowany katalog, po kolei albo losowo).

### 7.2 Jak to się ma do legacy

| ffplayout | Odpowiednik w legacy (komendy na białej liście) | Ocena |
|---|---|---|
| Szablon bloków `start/duration/shuffle/paths` | **harmonogram klasyczny**: pozycja `StartType=Fixed`, `PlayoutMode=Duration`, `PlaybackOrder=Shuffle`/`Chronological`, ogon `TailMode=Filler` (`ReplaceProgramScheduleItems`). Albo **blok** o długości N min z szablonem dnia (`ReplaceBlockItems`, `ReplaceTemplateItems`) | jest, w legacy bogatsze (kolekcje, inteligentne kolekcje, `SearchQuery`, seriale, wypełniacze przed, w trakcie i po). Brakuje tylko prostego kreatora w stylu ffplayout |
| Generowanie zakresu dat | playout klasyczny lub blokowy buduje się N dni naprzód (`BuildPlayout`), dni różnią się harmonogramami zastępczymi albo kalendarzem szablonów | jest (dynamicznie, bez plików na dzień) |
| **Konkretna lista plików na konkretny dzień** z godzinami wyliczonymi z długości | brak gotowego ekranu. Da się to złożyć: harmonogram „Dzień RRRR-MM-DD” z pozycjami, z których każda to **jeden element mediów** (`CollectionType` = `OtherVideo`/`Movie`/`Episode`…, `MediaItemId`, `PlayoutMode=One`). Pierwsza pozycja `Fixed` o `day_start`, reszta `Dynamic`, ogon z wypełniacza. Harmonogram dołączony jako **zastępczy na jedną datę** (`ProgramScheduleAlternate`: `LimitToDateRange` + `StartYear/EndYear` = ta sama data; `ReplacePlayoutAlternateScheduleItems`) | **wykonalne** w panelu, bez C# i bez plików na `/config` (R2) – to propozycja **K19** (zrobione jako K27; pozycję z jednym plikiem legacy odrzuca, pliki idą przez playlistę dnia – §5 K27) |
| `in`/`out`, podział klipu | brak (pozycja legacy gra cały plik) | **niewykonalne** bez zmian w legacy |
| Przeskok w czasie (`time_shift`), „pomiń klip” | brak: Next nie ma sterowania odtwarzaniem | **niewykonalne**; zastępstwo: zmiana ramówki + `BuildPlayout` (Next wczytuje playout po zmianie) |
| Przycięcie ostatniego klipu do końca doby | legacy nie tnie. O styku z następną stałą godziną decyduje `FixedStartTimeBehavior` (ścisła albo elastyczna) i ogon wypełniacza | częściowo; panel pokaże przekroczenie na czerwono, tak jak `overtime` w ffplayout |
| Wypełniacz przy braku playlisty | `FallbackFiller`, kanał bez playoutu = plansza Next | jest |
| Znacznik reklamy `ad`, grafika przy klipie | wypełniacz w trakcie / przerwa reklamowa i reguły grafiki CG Playout. Zdarzenia przy pozycji to K15 | przez CG (K15), nie w ramówce legacy |
| Import TXT/M3U | K11 (CSV/XML → playlista legacy) | jest; K19 może przyjmować ten sam import jako źródło dnia |
| Tryb folderu (obserwowany katalog) | biblioteka lokalna ze skanem + kolekcja albo `SearchQuery` + pozycja `Flood` | jest |
| Dokładne godziny „co do sekundy” z systemu emisyjnego | Scripted Schedule (`wait_until_exact`, `pad_until_exact`) – §6, C2 | tylko po zmianie decyzji R2 |

**Wniosek:** model ffplayout i model legacy różnią się zasadniczo. ffplayout trzyma **gotową listę na każdy dzień**, legacy **opisuje regułę i co dzień buduje z niej listę**. Panel nie powinien podmieniać modelu legacy. Może dać operatorowi **widok i edytor w stylu ffplayout** jako drugi sposób zapisu tej samej ramówki, z zapisem przez komendy legacy.

### 7.3 Propozycja (decyzje użytkownika 2026-11-28: kreator → K25, ramówka dnia → K27)

> Uwaga (2026-11-28): numery K19 i K20 z tej propozycji zajęły później konta operatorów (K19) i okno logowane kontem (K20) w §4. **Decyzje użytkownika (2026-11-28):** „Kreator szablonu dnia” przyjęty jako **K25** (§4, §5); „Ramówka dnia” – najpierw odłożona, potem („dokończ cały plan”) przyjęta jako **K27**.

**K19 – Ramówka dnia (edytor listy na datę, wzorzec ffplayout).** Nowy ekran albo karta w Playoutach dla kanału z playoutem **klasycznym**:
- wybór kanału i daty, lista pozycji z wyliczonymi godzinami (start doby + suma długości z metadanych legacy), pasek zapełnienia doby i pozycje po końcu doby na czerwono;
- dodawanie z Przeglądarki i wyszukiwarki (jak `contentPicker`), zmiana kolejności, usuwanie, „zapętl do pełnej doby”, „kopiuj dzień na datę…”, źródło z importu K11;
- zapis: `CreateProgramSchedule` „VizRS dzień RRRR-MM-DD · kanał”, potem `ReplaceProgramScheduleItems` (pierwsza pozycja `Fixed`, ścisła, pozostałe `Dynamic`, każda to jeden element mediów, ogon i zapas z wybranego wypełniacza), potem `ReplacePlayoutAlternateScheduleItems` (dopisany zastępczy na tę datę, istniejące zastępcze bez zmian, kolejność wg `Index`), na końcu `BuildPlayout` (Refresh). Kontrola K9 porównuje wynik z planem;
- odczyt dnia: `GetProgramScheduleItems` harmonogramu dnia, a dla porównania faktyczne pozycje z EPG;
- sprzątanie: „usuń dni starsze niż N” (`DeleteProgramSchedule` + zastępcze), ręcznie, z potwierdzeniem.
- **Rozstrzygnięte w źródłach legacy przy K27 (2026-11-28, §5 K27):** (1) zastępczy z rokiem działa; (2) ścisłe 00:00 po przekroczeniu doby kasuje cały dzień – pierwsza pozycja dnia jest elastyczna; (3) pozycji z jednym plikiem legacy nie przyjmuje – pliki idą przez playlistę dnia; (4) budowa wczytuje treść wszystkich zastępczych – ręczne sprzątanie starych dni. Pierwotny opis: **do sprawdzenia przed startem, na stosie testowym (automat nie wdraża):** (1) czy dopasowanie zastępczego po `StartYear/EndYear` działa w bieżącym legacy; (2) zachowanie pozycji `Fixed` ścisłej, gdy poprzedni dzień przekroczył dobę (legacy może przesunąć start na następny dzień); (3) czy legacy przyjmuje `ReplaceProgramScheduleItems` z pozycją pojedynczego elementu mediów (`MediaItemId`) – jeśli nie, zapasowo jedna playlista legacy na dzień (`CreatePlaylist` + `ReplacePlaylistItems`, jak w K11) i jedna pozycja harmonogramu z tą playlistą; (4) ile harmonogramów zastępczych znosi playout (wydajność budowania).
- **Wymaga:** – (wszystkie komendy są już na białej liście). **Koszt:** średni, wyłącznie JS w panelu (`views/dzien.js`, wpis w `STATIC`), e2e w `tests/e2e.cjs`.

**K20 – Kreator szablonu dnia (generator ffplayout „zaawansowany”).** Okno w Harmonogramach: wiersze `start · czas · źródło (kolekcja, inteligentna kolekcja, zapytanie) · losowo/po kolei · wypełniacz` → komplet pozycji `Fixed` + `Duration` + `TailMode=Filler` w nowym albo wybranym harmonogramie (`ReplaceProgramScheduleItems`). Panel sprawdza, czy bloki się nie nakładają i czy dają razem pełną dobę. Wariant dla playoutu blokowego: bloki o tej długości i szablon dnia. **Koszt:** niski (logika jest w `views/harmonogramy.js`, kreator tylko składa pozycje). **Wymaga:** –.

**Odrzucone (z powodem):** `in`/`out` i podział klipu, przeskok w czasie, edycja tego, co właśnie leci, ze skutkiem od razu (legacy i Next tego nie umieją, a zmiana wymagałaby forka – zasada „legacy bez zmian”); własne pliki JSON dnia, czytane przez Next albo przez ExternalJson legacy (zapis na `/config` – R2, a ExternalJson przyjmuje format dizqueTV, nie listę plików z czasami).

## 8. Przepisanie legacy do Rusta

Propozycja N0–N7 odrzucona 2026-11-28; analiza w archiwum: [PLAN-mcr-zrobione.md §8](archiwum/PLAN-mcr-zrobione.md).

## 9. Zdublowane funkcje w pakiecie VizRS – analiza i porządki (2026-11-11)

Przegląd VizRS Live wobec VizRS CG Playout i VizRS CG System. Kodu przeniesionego między repozytoriami nie ma (własne HTTP i JSON w każdym to zasada „zero zależności”), ale te same czynności dało się wykonać w kilku miejscach.

| # | Dublowanie | Decyzja / stan |
|---|---|---|
| D1 | Ręczne TAKE / CONTINUE / OUT na antenie kanału w Trio (CG System) i w Live (K13); dziennik emisji widział tylko komendy z Live | **Live zachowuje sterowanie grafiką** (decyzja użytkownika 2026-11-11 – role Trio i Live nie są rozdzielane). Dziennik pełny: CG Playout wykrywa zmiany warstw, których sam nie wysłał (Trio, `/mobile`, makra, karuzela, Companion) i zapisuje `take`/`out` z operatorem „VizRS (poza panelem)”. Przy okazji naprawiona flaga `manual` (K13). **Zrobione** (CG Playout `panel.rs`, `vizrs.rs`) |
| D2 | „Kiedy grafika wchodzi” w trzech miejscach: czas strony w Trio (⏱ kanał), reguły CG Playout (`on_clip`, `on_end`, `shows`, `channels`), elementy `page-<ID>.yml` w ramówce legacy | Jeden widok w Live: Grafika kanału → „Kiedy strona wchodzi na antenę” (trzy źródła przy każdej stronie, ostrzeżenie „może wejść dwa razy”). **Zrobione.** Otwarte: który mechanizm ma być główny (proponowany: element w ramówce + czas z Trio; reguły CG do pasków stałych i reklam) – do decyzji użytkownika |
| D3 | Zapisy do legacy dwiema drogami: CG Playout `etv_api.rs` (Smart Collections `LIVE · …`, skan biblioteki, reset playoutu, XMLTV) i Live przez most | Kolekcje `LIVE · …` w Live tylko do odczytu, z pigułką „CG Playout”, nazwa zarezerwowana. **Zrobione.** Otwarte: CG przestaje pisać do legacy, a kroki audycji LIVE (kolekcja, skan, przebudowa) wykonuje Live przez most – zmiana styku po obu stronach, osobny punkt. Najpierw odłożone, potem (decyzja użytkownika 2026-11-28 „dokończ cały plan”) przyjęte jako **K28** (§4, §5) |
| D4 | Wdrożenie opisane dwa razy: `compose.cg-playout.yml` (lokalnie) i `docker-compose.live.yml` CG (Portainer), kopia Caddyfile, `compose.vaapi.yml` | `scripts/check-cg-overlay.sh` (na początku `tests/deploy.sh`) wymusza zgodność; wyrównany rozjazd `TZ`. **Zrobione.** Otwarte: jedna nakładka (lokalnie `docker-compose.live.yml` CG + cienka nakładka Live tylko z budową mostu) – wymaga zmiany `COMPOSE_FILE` w `.env` lokalnego stosu i odtworzenia proxy, więc tylko na prośbę użytkownika. **Zamknięte (2026-11-28, decyzja użytkownika):** po połączeniu aplikacji `compose.cg-playout.yml` zniknął, lokalny stos używa `docker-compose.live.yml` CG + cienkiej `panel/compose.build.yml` (budowa mostu) – stan docelowy D4 |
| D5 | Ramówka czytana dwa razy: XMLTV w CG Playout i `GetFuturePlayoutItemsById` w Live | Bez zmian: małe ryzyko (EPG legacy odświeża się z opóźnieniem); do obserwacji |
| D6 | Alarmy: webhook CG System (`--webhook`), `alert_webhook` CG Playout, alarmy w przeglądarce Live; stan systemu w Trio i w Live | Bez zmian: uzupełniają się (różne zdarzenia) |
| D7 | „Show/audycja” w trzech znaczeniach (paczka grafiki VizRS, `shows` w regułach CG, Audycje LIVE) | Tylko pojęcia: w UI Live używać „show VizRS”, „reguła audycji”, „audycja LIVE” |
