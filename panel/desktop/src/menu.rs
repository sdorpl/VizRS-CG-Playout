//! Menu okna panelu: budowa, akcje, powiększenie.

use super::*;

/// Podmenu „Język”: Auto (język systemu) i języki okna; zaznaczony bieżący wybór (lang.rs).
fn lang_menu(app: &AppHandle) -> tauri::Result<Submenu<tauri::Wry>> {
    let auto = lang::is_auto();
    let mut items = vec![CheckMenuItem::with_id(
        app,
        "lang:auto",
        format!("Auto · {}", lang::name(lang::detected())),
        true,
        auto,
        None::<&str>,
    )?];
    for l in lang::langs() {
        items.push(CheckMenuItem::with_id(
            app,
            format!("lang:{l}"),
            lang::name(l),
            true,
            !auto && lang::code() == l,
            None::<&str>,
        )?);
    }
    let refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = items
        .iter()
        .map(|i| i as &dyn tauri::menu::IsMenuItem<tauri::Wry>)
        .collect();
    Submenu::with_items(app, format!("{} · Language", lang::t("Język")), true, &refs)
}

/// Wybór w menu „Język”: zapis, nowe menu, strony panelu w nowym języku.
fn choose_lang(app: &AppHandle, choice: &str) {
    if let Err(e) = lang::choose(choice) {
        return error(app, &e);
    }
    if let Ok(m) = build_menu(app) {
        let _ = app.set_menu(m);
    }
    let v = if lang::is_auto() {
        "auto"
    } else {
        lang::code()
    };
    for w in app.webview_windows().values() {
        let _ = w.eval(format!(
            "window.VizRSI18n ? window.VizRSI18n.set({}) : location.reload()",
            serde_json::Value::from(v)
        ));
    }
}

pub(crate) fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    type Item = dyn tauri::menu::IsMenuItem<tauri::Wry>;
    let mac = cfg!(target_os = "macos");
    let item = |id: &str, label: &str, accel: Option<&str>| {
        MenuItem::with_id(app, id, lang::t(label), true, accel)
    };
    let sep = || PredefinedMenuItem::separator(app);
    let quit = item(
        "quit",
        if mac {
            "Zakończ VizRS CG Playout"
        } else {
            "Zakończ"
        },
        if cfg!(target_os = "windows") {
            None
        } else {
            Some("CmdOrCtrl+Q")
        },
    )?;
    let connect = item("connect", "Połącz z panelem…", Some("CmdOrCtrl+Shift+K"))?;
    let new_window = item("new-window", "Nowe okno", Some("CmdOrCtrl+Shift+N"))?;
    let close = item("close", "Zamknij okno", Some("CmdOrCtrl+W"))?;
    let (s1, s2, s3) = (sep()?, sep()?, sep()?);
    let mut file: Vec<&Item> = vec![&connect, &s1, &new_window, &s2, &close];
    if !mac {
        file.extend([&s3 as &Item, &quit]);
    }
    let reload = item("reload", "Odśwież", Some("F5"))?;
    let full = item("fullscreen", "Pełny ekran", Some("F11"))?;
    let zin = item("zoom-in", "Powiększ", Some("CmdOrCtrl+="))?;
    let zout = item("zoom-out", "Pomniejsz", Some("CmdOrCtrl+-"))?;
    let z0 = item("zoom-reset", "Rozmiar 100%", Some("CmdOrCtrl+0"))?;
    let dev = item(
        "devtools",
        "Narzędzia deweloperskie",
        Some("CmdOrCtrl+Shift+I"),
    )?;
    let (s4, s5, s6) = (sep()?, sep()?, sep()?);
    let language = lang_menu(app)?;
    let view: Vec<&Item> = vec![
        &reload, &full, &s4, &zin, &zout, &z0, &s5, &language, &s6, &dev,
    ];
    let updates = item("updates", "Sprawdź aktualizacje", None)?;
    let about = item(
        "about",
        if mac {
            "O programie VizRS CG Playout"
        } else {
            "O programie"
        },
        None,
    )?;
    let s7 = sep()?;
    let mut help: Vec<&Item> = vec![&updates];
    if !mac {
        help.extend([&s7 as &Item, &about]);
    }
    let help_menu = Submenu::with_items(app, lang::t("Pomo&c"), true, &help)?;
    #[allow(unused_mut)]
    let mut subs = vec![
        Submenu::with_items(app, lang::t("&Plik"), true, &file)?,
        Submenu::with_items(app, lang::t("&Widok"), true, &view)?,
    ];
    #[cfg(target_os = "macos")]
    {
        let app_menu = Submenu::with_items(
            app,
            "VizRS CG Playout",
            true,
            &[
                &about as &Item,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::hide(app, Some(lang::t("Ukryj VizRS CG Playout").as_str()))?,
                &PredefinedMenuItem::hide_others(app, Some(lang::t("Ukryj pozostałe").as_str()))?,
                &PredefinedMenuItem::show_all(app, Some(lang::t("Pokaż wszystko").as_str()))?,
                &PredefinedMenuItem::separator(app)?,
                &quit,
            ],
        )?;
        let edit = Submenu::with_items(
            app,
            lang::t("Edycja"),
            true,
            &[
                &PredefinedMenuItem::undo(app, Some(lang::t("Cofnij").as_str()))? as &Item,
                &PredefinedMenuItem::redo(app, Some(lang::t("Ponów").as_str()))?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::cut(app, Some(lang::t("Wytnij").as_str()))?,
                &PredefinedMenuItem::copy(app, Some(lang::t("Kopiuj").as_str()))?,
                &PredefinedMenuItem::paste(app, Some(lang::t("Wklej").as_str()))?,
                &PredefinedMenuItem::select_all(app, Some(lang::t("Zaznacz wszystko").as_str()))?,
            ],
        )?;
        let window_menu = Submenu::with_items(
            app,
            lang::t("Okno"),
            true,
            &[
                &PredefinedMenuItem::minimize(app, Some(lang::t("Zminimalizuj").as_str()))?
                    as &Item,
                &PredefinedMenuItem::maximize(app, Some(lang::t("Powiększ okno").as_str()))?,
            ],
        )?;
        window_menu.set_as_windows_menu_for_nsapp()?;
        help_menu.set_as_help_menu_for_nsapp()?;
        subs.insert(0, app_menu);
        subs.insert(2, edit);
        subs.push(window_menu);
    }
    subs.push(help_menu);
    let refs: Vec<&Item> = subs.iter().map(|s| s as &Item).collect();
    Menu::with_items(app, &refs)
}

pub(crate) fn on_menu(app: &AppHandle, id: &str) {
    if let Some(l) = id.strip_prefix("lang:") {
        return choose_lang(app, l);
    }
    let target = state(app).target_label();
    let win = target.as_deref().and_then(|l| app.get_webview_window(l));
    match id {
        "connect" => open_connect(app),
        "new-window" => open_panel(app),
        "close" => {
            if let Some(w) = win {
                let _ = w.close();
            }
        }
        "quit" => app.exit(0),
        "reload" => {
            if let Some(w) = win {
                let _ = w.eval("location.reload()");
            }
        }
        "fullscreen" => {
            if let Some(w) = win {
                let _ = w.set_fullscreen(!w.is_fullscreen().unwrap_or(false));
            }
        }
        "zoom-in" | "zoom-out" | "zoom-reset" => {
            if let Some(w) = win {
                let z = zoom_step(app, w.label(), id);
                let _ = w.set_zoom(z);
            }
        }
        "devtools" => {
            if let Some(w) = win {
                w.open_devtools();
            }
        }
        "updates" => open_external(RELEASES),
        "about" => {
            let msg = {
                let a = state(app);
                let mode = match &a.mode {
                    Mode::Remote { url, .. } => lang::tf(
                        "panel {url} (przez pośrednika okna – sesja konta i token zostają w programie)",
                        &[("url", url)],
                    ),
                    Mode::None => lang::t("nie połączono"),
                };
                // treść jak w pozostałych aplikacjach pakietu (sdorpl/VizRS ZASADY.md Z14)
                let data = crate::connect::config_dir().map_or_else(
                    || lang::t("brak katalogu konfiguracji użytkownika"),
                    |d| d.display().to_string(),
                );
                format!(
                    "{}\n{mode}\n{}\n\n{}\n{}\n{}",
                    lang::tf(
                        "VizRS CG Playout – natywny klient panelu (vizrs-cg-playout {v}, Tauri 2)",
                        &[("v", env!("CARGO_PKG_VERSION"))]
                    ),
                    lang::tf("Dane: {d}", &[("d", &data)]),
                    lang::t("Powered by ErsatzTV (https://ersatztv.org) – playout kanałów"),
                    lang::t("© VizRS · licencja MIT, składniki zewnętrzne: THIRD-PARTY.md"),
                    lang::tf("Wydania: {url}", &[("url", RELEASES)])
                )
            };
            app.dialog()
                .message(msg)
                .title(lang::t("O programie"))
                .show(|_| {});
        }
        _ => {}
    }
}

/// Powiększenie okna (menu Widok): ×1,1 / ÷1,1 / 100%, w granicach 30–300%.
pub(crate) fn zoom_step(app: &AppHandle, label: &str, id: &str) -> f64 {
    let zooms = app.state::<Zooms>();
    let mut m = zooms.lock().unwrap_or_else(|p| p.into_inner());
    let z = m.entry(label.to_string()).or_insert(1.0);
    *z = match id {
        "zoom-in" => (*z * 1.1).min(3.0),
        "zoom-out" => (*z / 1.1).max(0.3),
        _ => 1.0,
    };
    *z
}
