//! Język tekstów okna (menu, zasobnik, okna dialogowe, okno połączenia) – moduł wspólny okien pakietu (źródło: VizRS CG
//! System `source/shell/src/lang.rs`; kopie: VizRS CG Artist `src/`, VizRS CG Playout `panel/desktop/src/` – nie
//! edytuj w kopii). Plan: sdorpl/VizRS PLAN-i18n.md (L8).
//!
//! Słowniki to te same pliki co dla strony aplikacji (`i18n-<język>.js`, polski tekst → przekład; polski jest
//! językiem źródłowym). Język (pierwszy, który jest): `VIZRS_LANG` (kod albo `auto`), wybór zapisany w pliku `lang`
//! katalogu konfiguracji pakietu (Linux `~/.config/vizrs`, Windows `%APPDATA%\VizRS`, macOS `~/Library/Application
//! Support/VizRS`, albo `VIZRS_CONFIG`; wspólny dla okien pakietu), język systemu (Linux: `LANGUAGE`, `LC_ALL`,
//! `LC_MESSAGES`, `LANG`; macOS: `AppleLanguages`; Windows: `LocaleName` użytkownika) – pierwszy, który okno ma;
//! żaden – angielski (bez informacji o języku – polski). Stronie w oknie okno przekazuje język przez `?lang=`
//! ([`with_lang`]), więc menu i strona mówią tym samym językiem.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{OnceLock, RwLock};

struct State {
    /// języki okna: polski i te, dla których jest słownik
    langs: Vec<&'static str>,
    dicts: HashMap<&'static str, &'static str>,
    code: &'static str,
    auto: bool,
    detected: &'static str,
    map: HashMap<String, String>,
}

static STATE: OnceLock<RwLock<State>> = OnceLock::new();

/// Nazwa języka w nim samym (menu „Język”).
pub fn name(code: &str) -> &'static str {
    match code {
        "pl" => "Polski",
        "en" => "English",
        "de" => "Deutsch",
        "fr" => "Français",
        "es" => "Español",
        "it" => "Italiano",
        "pt" => "Português",
        "nl" => "Nederlands",
        "cs" => "Čeština",
        "sk" => "Slovenčina",
        "uk" => "Українська",
        "ru" => "Русский",
        "lt" => "Lietuvių",
        "hu" => "Magyar",
        "ro" => "Română",
        "sv" => "Svenska",
        "fi" => "Suomi",
        "tr" => "Türkçe",
        _ => "?",
    }
}

fn config_dir() -> Option<PathBuf> {
    let env = |k: &str| {
        std::env::var_os(k)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    if let Some(p) = env("VIZRS_CONFIG") {
        return Some(p);
    }
    if cfg!(windows) {
        Some(env("APPDATA")?.join("VizRS"))
    } else if cfg!(target_os = "macos") {
        Some(env("HOME")?.join("Library/Application Support/VizRS"))
    } else {
        Some(
            env("XDG_CONFIG_HOME")
                .or_else(|| env("HOME").map(|h| h.join(".config")))?
                .join("vizrs"),
        )
    }
}

/// Kod języka z zapisu typu „pl_PL.UTF-8”, „de-AT”, „en”.
fn primary(s: &str) -> String {
    s.trim()
        .trim_matches('"')
        .split(['_', '-', '.', '@'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// Języki systemu w kolejności preferencji (kody, bez regionu).
fn system_langs() -> Vec<String> {
    let mut out = Vec::new();
    for k in ["LANGUAGE", "LC_ALL", "LC_MESSAGES", "LANG"] {
        if let Ok(v) = std::env::var(k) {
            for p in v.split(':') {
                let c = primary(p);
                // „C” i „POSIX” to brak wyboru języka
                if c.len() >= 2 && c != "posix" {
                    out.push(c);
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    if let Ok(o) = std::process::Command::new("defaults")
        .args(["read", "-g", "AppleLanguages"])
        .output()
    {
        // ( "pl-PL", "en-US" )
        for l in String::from_utf8_lossy(&o.stdout).lines() {
            let c = primary(l.trim().trim_end_matches(','));
            if c.len() >= 2 && c.bytes().all(|b| b.is_ascii_lowercase()) {
                out.push(c);
            }
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        if let Ok(o) = std::process::Command::new("reg")
            .args([
                "query",
                r"HKCU\Control Panel\International",
                "/v",
                "LocaleName",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            // „    LocaleName    REG_SZ    pl-PL”
            if let Some(v) = String::from_utf8_lossy(&o.stdout)
                .lines()
                .find(|l| l.contains("LocaleName"))
                .and_then(|l| l.split_whitespace().last())
            {
                out.push(primary(v));
            }
        }
    }
    out
}

/// Pierwszy z języków `prefs`, który jest w `langs`; żaden – angielski (jeśli jest), bez preferencji – polski.
fn detect(langs: &[&'static str], prefs: &[String]) -> &'static str {
    for p in prefs {
        if let Some(l) = langs.iter().find(|l| **l == p.as_str()) {
            return l;
        }
    }
    if !prefs.is_empty() && langs.contains(&"en") {
        "en"
    } else {
        "pl"
    }
}

/// Słownik z pliku `i18n-<język>.js` (ścisły JSON między pierwszym `{` a ostatnim `}`); zły plik – pusty słownik.
fn parse(js: &str) -> HashMap<String, String> {
    match (js.find('{'), js.rfind('}')) {
        (Some(a), Some(b)) if a < b => serde_json::from_str(&js[a..=b]).unwrap_or_default(),
        _ => HashMap::new(),
    }
}

fn saved() -> Option<String> {
    let p = config_dir()?.join("lang");
    let s = std::fs::read_to_string(p).ok()?;
    let s = s.trim().to_ascii_lowercase();
    (s.len() <= 8).then_some(s)
}

fn resolve(
    langs: &[&'static str],
    env: Option<String>,
    saved: Option<String>,
    prefs: &[String],
) -> (&'static str, bool, &'static str) {
    let detected = detect(langs, prefs);
    for choice in [env, saved].into_iter().flatten() {
        let c = choice.trim().to_ascii_lowercase();
        if c == "auto" {
            return (detected, true, detected);
        }
        if let Some(l) = langs.iter().find(|l| **l == c) {
            return (l, false, detected);
        }
    }
    (detected, true, detected)
}

/// Raz na starcie: słowniki okna jako (kod, treść `i18n-<kod>.js`).
pub fn init(dicts: &[(&'static str, &'static str)]) {
    let mut langs = vec!["pl"];
    langs.extend(dicts.iter().map(|(c, _)| *c).filter(|c| *c != "pl"));
    let dicts: HashMap<_, _> = dicts.iter().copied().collect();
    let (code, auto, detected) = resolve(
        &langs,
        std::env::var("VIZRS_LANG").ok().filter(|v| !v.is_empty()),
        saved(),
        &system_langs(),
    );
    let map = dicts.get(code).map(|js| parse(js)).unwrap_or_default();
    let _ = STATE.set(RwLock::new(State {
        langs,
        dicts,
        code,
        auto,
        detected,
        map,
    }));
}

fn with<R>(f: impl FnOnce(&State) -> R) -> Option<R> {
    STATE.get().and_then(|s| s.read().ok()).map(|s| f(&s))
}

/// Bieżący język (`pl` przed [`init`]).
pub fn code() -> &'static str {
    with(|s| s.code).unwrap_or("pl")
}

/// Język wybierany automatycznie (z systemu), a nie ręcznie.
pub fn is_auto() -> bool {
    with(|s| s.auto).unwrap_or(true)
}

/// Język, który dałby wybór automatyczny.
pub fn detected() -> &'static str {
    with(|s| s.detected).unwrap_or("pl")
}

/// Języki okna (polski pierwszy).
pub fn langs() -> Vec<&'static str> {
    with(|s| s.langs.clone()).unwrap_or_else(|| vec!["pl"])
}

/// Przekład tekstu okna (polski – bez zmian, brak przekładu – polski).
pub fn t(s: &str) -> String {
    with(|st| st.map.get(s).cloned())
        .flatten()
        .unwrap_or_else(|| s.to_string())
}

/// Dopasowanie tekstu do wzorca z `{nazwa}` (jak w i18n.js: wstawka – najkrótszy kawałek do następnego stałego
/// fragmentu); wynik – (nazwa, wartość) wstawek.
fn match_pattern<'a>(key: &'a str, text: &'a str) -> Option<Vec<(&'a str, &'a str)>> {
    // stałe fragmenty i nazwy na przemian: lit0 {n1} lit1 {n2} … litN
    let mut lits = Vec::new();
    let mut names = Vec::new();
    let mut rest = key;
    while let Some(a) = rest.find('{') {
        let b = rest[a..].find('}').map(|b| a + b)?;
        let name = &rest[a + 1..b];
        if name.is_empty() || !name.chars().all(|c| c.is_alphanumeric() || c == '_') {
            return None;
        }
        lits.push(&rest[..a]);
        names.push(name);
        rest = &rest[b + 1..];
    }
    lits.push(rest);
    if names.is_empty() {
        return None;
    }
    let mut pos = text.strip_prefix(lits[0]).map(|_| lits[0].len())?;
    let last = lits[lits.len() - 1];
    let end = text
        .len()
        .checked_sub(last.len())
        .filter(|e| text[*e..] == *last && *e >= pos)?;
    let mut out = Vec::new();
    for (i, name) in names.iter().enumerate() {
        let next = lits[i + 1];
        let stop = if i + 1 == names.len() {
            end
        } else {
            // co najmniej jeden znak wstawki, potem najbliższy następny fragment
            let from = pos + text[pos..].chars().next()?.len_utf8();
            from + text.get(from..end)?.find(next)?
        };
        if stop <= pos {
            return None;
        }
        out.push((*name, &text[pos..stop]));
        pos = stop + next.len();
    }
    Some(out)
}

/// Przekład tekstu przysłanego przez stronę (okno dialogowe, menu kontekstowe): dokładny klucz, potem wzorce
/// `{nazwa}`; wartości wstawek też tłumaczone, gdy są kluczem. Białe znaki w środku zwijane (jak w słowniku).
pub fn tr(text: &str) -> String {
    let norm = text.split_whitespace().collect::<Vec<_>>().join(" ");
    with(|st| {
        if st.code == "pl" {
            return None;
        }
        if let Some(v) = st.map.get(&norm) {
            return Some(v.clone());
        }
        st.map
            .iter()
            .filter(|(k, _)| k.contains('{'))
            .find_map(|(k, v)| {
                let vals = match_pattern(k, &norm)?;
                Some(vals.iter().fold(v.clone(), |acc, (n, val)| {
                    acc.replace(
                        &format!("{{{n}}}"),
                        st.map.get(*val).map(String::as_str).unwrap_or(val),
                    )
                }))
            })
    })
    .flatten()
    .unwrap_or_else(|| text.to_string())
}

/// Przekład z wstawkami: `tf("Plik {f}", &[("f", nazwa)])`.
pub fn tf(s: &str, vals: &[(&str, &str)]) -> String {
    vals.iter()
        .fold(t(s), |acc, (k, v)| acc.replace(&format!("{{{k}}}"), v))
}

/// Ręczny wybór (`auto` – wybór automatyczny): zapis atomowy w katalogu konfiguracji, nowy słownik od razu.
/// `VIZRS_LANG` przy następnym starcie i tak wygrywa.
pub fn choose(choice: &str) -> Result<(), String> {
    let lock = STATE.get().ok_or("język okna nie jest gotowy")?;
    let mut st = lock.write().map_err(|_| "język okna: blokada")?;
    let (code, auto) = if choice == "auto" {
        (st.detected, true)
    } else {
        (
            *st.langs
                .iter()
                .find(|l| **l == choice)
                .ok_or_else(|| format!("nieznany język: {choice}"))?,
            false,
        )
    };
    let dir = config_dir().ok_or("brak katalogu konfiguracji użytkownika")?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let (p, tmp) = (dir.join("lang"), dir.join("lang.tmp"));
    let body = if auto {
        "auto\n".to_string()
    } else {
        format!("{code}\n")
    };
    std::fs::File::create(&tmp)
        .and_then(|mut f| {
            std::io::Write::write_all(&mut f, body.as_bytes())?;
            f.sync_all()
        })
        .and_then(|_| std::fs::rename(&tmp, &p))
        .map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            format!("{}: {e}", p.display())
        })?;
    st.map = st.dicts.get(code).map(|js| parse(js)).unwrap_or_default();
    st.code = code;
    st.auto = auto;
    Ok(())
}

/// Adres strony z językiem okna: `lang=<kod>` albo `lang=auto` (strona wykrywa sama i kasuje swój wybór).
/// Adres, którego nie da się rozebrać, zostaje bez zmian.
pub fn with_lang(url: &str) -> String {
    let v = if is_auto() { "auto" } else { code() };
    let (base, frag) = url
        .split_once('#')
        .map(|(a, b)| (a, Some(b)))
        .unwrap_or((url, None));
    let (path, query) = base.split_once('?').unwrap_or((base, ""));
    if !path.contains("://") {
        return url.to_string();
    }
    let mut parts: Vec<&str> = query
        .split('&')
        .filter(|p| !p.is_empty() && !p.starts_with("lang=") && *p != "lang")
        .collect();
    let lang = format!("lang={v}");
    parts.push(&lang);
    let mut out = format!("{path}?{}", parts.join("&"));
    if let Some(f) = frag {
        out.push('#');
        out.push_str(f);
    }
    out
}

/// Skrypt dla stron okna z plików aplikacji (okno połączenia): rdzeń `i18n.js` i słownik bieżącego języka, bez
/// pobierania z sieci; `?lang=` w adresie nie jest potrzebny.
pub fn page_script(core_js: &str) -> String {
    let (code, dict) =
        with(|s| (s.code, s.dicts.get(s.code).copied().unwrap_or(""))).unwrap_or(("pl", ""));
    format!(
        "window.VIZRS_LANGS = {langs}; window.VIZRS_I18N_INLINE = {code}; window.__vizrsLangMenu = true;\n{core_js}\n{dict}\n",
        langs = serde_json::Value::from(langs().join(" ")),
        code = serde_json::Value::from(code),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn choice_order() {
        let l = ["pl", "en", "uk"];
        assert_eq!(
            resolve(&l, None, None, &p(&["uk", "en"])),
            ("uk", true, "uk")
        );
        assert_eq!(
            resolve(&l, None, None, &p(&["de", "fr"])),
            ("en", true, "en"),
            "żaden – angielski"
        );
        assert_eq!(
            resolve(&l, None, None, &[]),
            ("pl", true, "pl"),
            "bez informacji – polski"
        );
        assert_eq!(
            resolve(&["pl"], None, None, &p(&["de"])),
            ("pl", true, "pl")
        );
        assert_eq!(
            resolve(&l, None, Some("pl".into()), &p(&["en"])),
            ("pl", false, "en"),
            "zapisany wybór"
        );
        assert_eq!(
            resolve(&l, Some("EN".into()), Some("pl".into()), &[]),
            ("en", false, "pl"),
            "VIZRS_LANG wygrywa"
        );
        assert_eq!(
            resolve(&l, Some("auto".into()), Some("pl".into()), &p(&["uk"])),
            ("uk", true, "uk")
        );
        assert_eq!(
            resolve(&l, Some("xx".into()), Some("de".into()), &p(&["en"])),
            ("en", true, "en"),
            "nieznane – pomijane"
        );
    }

    #[test]
    fn locale_codes() {
        assert_eq!(primary("pl_PL.UTF-8"), "pl");
        assert_eq!(primary("  \"de-AT\""), "de");
        assert_eq!(primary("en"), "en");
        assert_eq!(primary("sr@latin"), "sr");
    }

    #[test]
    fn dictionary_file() {
        let m = parse(
            "// x\nVizRSI18n.add('en', {\n  \"Zakończ\": \"Quit\",\n  \"a {b}\": \"c {b}\"\n});\n",
        );
        assert_eq!(m["Zakończ"], "Quit");
        assert!(parse("zepsuty { plik").is_empty());
        assert!(parse("").is_empty());
    }

    #[test]
    fn patterns() {
        assert_eq!(
            match_pattern("Pobieram {f} – {a} z {b} MB", "Pobieram x.deb – 1 z 2 MB"),
            Some(vec![("f", "x.deb"), ("a", "1"), ("b", "2")])
        );
        assert_eq!(
            match_pattern("{n} plików", "7 plików"),
            Some(vec![("n", "7")])
        );
        assert_eq!(
            match_pattern("Usunąć „{x}”?", "Usunąć „a”b”?"),
            Some(vec![("x", "a”b")])
        );
        assert_eq!(match_pattern("Stan: {s}", "Stan: "), None, "pusta wstawka");
        assert_eq!(match_pattern("a {x} b", "a  c"), None);
        assert_eq!(match_pattern("bez wstawek", "bez wstawek"), None);
        assert_eq!(match_pattern("zły {x", "zły {x"), None);
        assert_eq!(tr("Coś"), "Coś", "przed init – bez zmian");
    }

    #[test]
    fn urls() {
        // przed init: polski, automatycznie
        assert_eq!(
            with_lang("http://127.0.0.1:8788/trio"),
            "http://127.0.0.1:8788/trio?lang=auto"
        );
        assert_eq!(
            with_lang("http://h/trio?token=a&lang=pl#x"),
            "http://h/trio?token=a&lang=auto#x"
        );
        assert_eq!(with_lang("connect.html"), "connect.html");
        assert_eq!(tf("Plik {f} ({f})", &[("f", "a")]), "Plik a (a)");
    }
}
