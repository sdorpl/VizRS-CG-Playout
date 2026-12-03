//! Okno „Połącz z panelem”: adres i token panelu VizRS CG Playout (np. na VPS), lista zapisanych połączeń.
//! Bez tokenu okno loguje się kontem operatora na ekranie logowania panelu (K20) – identyfikator sesji (nie hasło)
//! zostaje w pośredniku i w `cg-playout-connections.json`, więc po ponownym uruchomieniu logowanie nie wraca.
//! Wzór: okno połączenia VizRS CG System (`source/shell/src/connect.rs`) – bez wspólnego crate'a.
//!
//! Strona okna jest wbudowana w program (nie pochodzi z panelu), więc tylko ona może wysłać przez most
//! komunikat połączenia – strona panelu nie może przełączyć okna na inny adres.
//! Lista leży w `cg-playout-connections.json` (do 26.11.38 `live-connections.json` – przejmowany przy
//! pierwszym zapisie) w katalogu konfiguracji użytkownika (Linux `~/.config/vizrs`,
//! Windows `%APPDATA%\VizRS`, macOS `~/Library/Application Support/VizRS`); token tylko na życzenie, sesja konta
//! zawsze (jak ciasteczko w przeglądarce – wygasa w panelu, wylogowanie ją kasuje).

use std::path::PathBuf;

use serde_json::{json, Value};

pub use crate::conn_url::{normalize_url, valid_token};

/// Najwięcej zapisanych serwerów.
const MAX_SAVED: usize = 20;

/// Zapisany panel.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Server {
    pub url: String,
    /// token, jeśli zapamiętany
    pub token: Option<String>,
    /// identyfikator sesji konta (ciasteczko `vizrs_live` panelu)
    pub session: Option<String>,
}

/// Identyfikator sesji panelu: same litery i cyfry (panel daje 64 znaki szesnastkowe).
pub fn valid_session(s: &str) -> bool {
    !s.is_empty() && s.len() <= 256 && s.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// Zapisane połączenia.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Saved {
    pub servers: Vec<Server>,
    /// adres, z którym okno łączy się przy uruchomieniu (bez `--connect`)
    pub auto: Option<String>,
}

/// Plik listy zapisanych połączeń.
pub const FILE: &str = "cg-playout-connections.json";
/// Nazwa sprzed połączenia z VizRS CG Playout (D1, do 26.11.38) – czytana, gdy nowej jeszcze nie ma; pierwszy zapis ją usuwa.
pub const OLD_FILE: &str = "live-connections.json";

/// Katalog konfiguracji użytkownika (wspólny z oknem Trio: `vizrs` / `VizRS`); też w oknie „O programie”.
pub(crate) fn config_dir() -> Option<PathBuf> {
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

impl Saved {
    pub fn parse(text: &str) -> Saved {
        let Ok(v) = serde_json::from_str::<Value>(text) else {
            return Saved::default();
        };
        let servers = v["servers"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|s| {
                        let url = normalize_url(s["url"].as_str()?).ok()?;
                        let token = s["token"]
                            .as_str()
                            .filter(|t| valid_token(t))
                            .map(str::to_string);
                        let session = s["session"]
                            .as_str()
                            .filter(|t| valid_session(t))
                            .map(str::to_string);
                        Some(Server {
                            url,
                            token,
                            session,
                        })
                    })
                    .take(MAX_SAVED)
                    .collect()
            })
            .unwrap_or_default();
        let auto = v["auto"].as_str().and_then(|u| normalize_url(u).ok());
        Saved { servers, auto }
    }

    pub fn to_json(&self) -> String {
        let servers: Vec<Value> = self
            .servers
            .iter()
            .map(|s| json!({ "url": s.url, "token": s.token, "session": s.session }))
            .collect();
        serde_json::to_string_pretty(&json!({ "servers": servers, "auto": self.auto }))
            .unwrap_or_default()
    }

    pub fn load() -> Saved {
        config_dir()
            .map(|d| Saved::load_from(&d))
            .unwrap_or_default()
    }

    /// Lista z katalogu; bez nowego pliku – z pliku o dawnej nazwie (`live-connections.json`).
    fn load_from(dir: &std::path::Path) -> Saved {
        std::fs::read_to_string(dir.join(FILE))
            .or_else(|_| std::fs::read_to_string(dir.join(OLD_FILE)))
            .map(|t| Saved::parse(&t))
            .unwrap_or_default()
    }

    /// Zapis z prawami tylko dla właściciela (plik może zawierać token i sesję).
    pub fn save(&self) -> Result<(), String> {
        let d = config_dir().ok_or("brak katalogu konfiguracji użytkownika")?;
        self.save_to(&d)
    }

    /// Zapis atomowy: plik tymczasowy, `fsync`, `rename`; potem usunięcie pliku o dawnej nazwie (miał token i sesję).
    fn save_to(&self, dir: &std::path::Path) -> Result<(), String> {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let p = dir.join(FILE);
        let tmp = dir.join(format!("{FILE}.tmp"));
        let mut opt = std::fs::OpenOptions::new();
        opt.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opt.mode(0o600);
        }
        use std::io::Write;
        opt.open(&tmp)
            .and_then(|mut f| {
                f.write_all(self.to_json().as_bytes())?;
                f.sync_all()
            })
            .and_then(|_| std::fs::rename(&tmp, &p))
            .map_err(|e| {
                let _ = std::fs::remove_file(&tmp);
                format!("{}: {e}", p.display())
            })?;
        let _ = std::fs::remove_file(dir.join(OLD_FILE));
        Ok(())
    }

    /// Serwer na początek listy (ostatnio używany); sesja konta zostaje.
    pub fn remember(&mut self, url: &str, token: Option<&str>, keep_token: bool, auto: bool) {
        let session = self.session_for(url);
        self.servers.retain(|s| s.url != url);
        self.servers.insert(
            0,
            Server {
                url: url.to_string(),
                token: token.filter(|_| keep_token).map(str::to_string),
                session,
            },
        );
        self.servers.truncate(MAX_SAVED);
        if auto {
            self.auto = Some(url.to_string());
        } else if self.auto.as_deref() == Some(url) {
            self.auto = None;
        }
    }

    pub fn forget(&mut self, url: &str) {
        self.servers.retain(|s| s.url != url);
        if self.auto.as_deref() == Some(url) {
            self.auto = None;
        }
    }

    pub fn token_for(&self, url: &str) -> Option<String> {
        self.servers
            .iter()
            .find(|s| s.url == url)
            .and_then(|s| s.token.clone())
    }

    pub fn session_for(&self, url: &str) -> Option<String> {
        self.servers
            .iter()
            .find(|s| s.url == url)
            .and_then(|s| s.session.clone())
    }

    /// Sesja konta panelu `url` (z pośrednika: logowanie i wylogowanie na stronie). Panel spoza listy
    /// (`--connect`) trafia na jej koniec, gdy jest sesja – inaczej po ponownym uruchomieniu logowanie wraca.
    pub fn set_session(&mut self, url: &str, session: Option<&str>) {
        let session = session.filter(|t| valid_session(t)).map(str::to_string);
        let full = self.servers.len() >= MAX_SAVED;
        match self.servers.iter_mut().find(|s| s.url == url) {
            Some(s) => s.session = session,
            None if session.is_some() && !full => self.servers.push(Server {
                url: url.to_string(),
                token: None,
                session,
            }),
            None => {}
        }
    }
}

/// Żądanie połączenia z serwerem.
#[derive(Debug, Clone, PartialEq)]
pub struct Request {
    pub url: String,
    pub token: Option<String>,
    /// zapamiętaj token w `cg-playout-connections.json`
    pub keep_token: bool,
    /// łącz przy uruchomieniu
    pub auto: bool,
}

/// Komunikat z okna połączenia.
#[derive(Debug, PartialEq)]
pub enum Msg {
    Connect(Request),
    Forget(String),
    Cancel,
}

pub fn parse_msg(body: &str) -> Result<Msg, String> {
    let v: Value = serde_json::from_str(body).map_err(|_| "zły komunikat".to_string())?;
    match v["action"].as_str() {
        Some("connect") => {
            let url = normalize_url(v["url"].as_str().unwrap_or(""))?;
            let token = v["token"].as_str().map(str::trim).filter(|t| !t.is_empty());
            if let Some(t) = token {
                if !valid_token(t) {
                    return Err(
                        "token może zawierać tylko litery A–Z a–z, cyfry i znaki - _ .".into(),
                    );
                }
            }
            Ok(Msg::Connect(Request {
                url,
                token: token.map(str::to_string),
                keep_token: v["keepToken"].as_bool().unwrap_or(false),
                auto: v["auto"].as_bool().unwrap_or(false),
            }))
        }
        Some("forget") => Ok(Msg::Forget(v["url"].as_str().unwrap_or("").to_string())),
        Some("cancel") => Ok(Msg::Cancel),
        _ => Err("zły komunikat".into()),
    }
}

/// Dane dla strony okna (`window.__vizrsConn`).
pub fn page_data(saved: &Saved, current: &str, current_token: Option<&str>) -> String {
    let servers: Vec<Value> = saved
        .servers
        .iter()
        .map(|s| json!({ "url": s.url, "hasToken": s.token.is_some(), "hasSession": s.session.is_some() }))
        .collect();
    let remote = !current.is_empty();
    let data = json!({
        "current": current,
        "remote": remote,
        "token": if remote { current_token } else { None },
        "auto": saved.auto,
        "servers": servers,
    });
    format!("window.__vizrsConn = {data};")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn health() {}

    #[test]
    fn messages() {
        let m = parse_msg(r#"{"action":"connect","url":"cg.pl","token":" abc ","keepToken":true}"#)
            .unwrap();
        assert_eq!(
            m,
            Msg::Connect(Request {
                url: "https://cg.pl".into(),
                token: Some("abc".into()),
                keep_token: true,
                auto: false
            })
        );
        assert!(parse_msg(r#"{"action":"connect","url":"cg.pl","token":"a&b"}"#).is_err());
        assert!(parse_msg(r#"{"action":"local"}"#).is_err()); // panelu lokalnego już nie ma
        assert!(parse_msg("probe:{}").is_err());
    }

    #[test]
    fn old_file_migrates() {
        let dir = std::env::temp_dir().join(format!("vizrs-conn-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join(OLD_FILE),
            r#"{"servers":[{"url":"https://a","session":"s1"}],"auto":"https://a"}"#,
        )
        .unwrap();
        let mut s = Saved::load_from(&dir);
        assert_eq!(s.session_for("https://a").as_deref(), Some("s1"));
        assert_eq!(s.auto.as_deref(), Some("https://a"));
        s.remember("https://b", None, false, false);
        s.save_to(&dir).unwrap();
        assert!(
            !dir.join(OLD_FILE).exists(),
            "dawny plik usunięty po zapisie"
        );
        assert!(!dir.join(format!("{FILE}.tmp")).exists());
        let t = Saved::load_from(&dir);
        assert_eq!(t.servers.len(), 2);
        assert_eq!(t.session_for("https://a").as_deref(), Some("s1"));
        // nowy plik ma pierwszeństwo przed dawnym
        std::fs::write(dir.join(OLD_FILE), r#"{"servers":[{"url":"https://x"}]}"#).unwrap();
        assert_eq!(Saved::load_from(&dir).servers.len(), 2);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn saved_roundtrip() {
        let mut s = Saved::default();
        s.remember("https://a", Some("t1"), true, true);
        s.remember("https://b", Some("t2"), false, false);
        s.remember("https://a", Some("t3"), true, false);
        let pairs = |s: &Saved| {
            s.servers
                .iter()
                .map(|x| (x.url.clone(), x.token.clone()))
                .collect::<Vec<_>>()
        };
        assert_eq!(
            pairs(&s),
            vec![
                ("https://a".into(), Some("t3".into())),
                ("https://b".into(), None)
            ]
        );
        // sesja konta: przeżywa ponowne połączenie i zapis, wylogowanie ją kasuje
        s.set_session("https://a", Some("abc123"));
        s.remember("https://a", None, false, false);
        assert_eq!(s.session_for("https://a").as_deref(), Some("abc123"));
        assert_eq!(
            Saved::parse(&s.to_json())
                .session_for("https://a")
                .as_deref(),
            Some("abc123")
        );
        s.set_session("https://a", Some("z ł a"));
        assert_eq!(s.session_for("https://a"), None);
        s.set_session("https://nieznany", None);
        assert_eq!(s.servers.len(), 2);
        s.set_session("https://nieznany", Some("abc"));
        assert_eq!(s.servers.len(), 3);
        s.forget("https://nieznany");
        assert_eq!(s.auto, None);
        s.remember("https://b", None, false, true);
        let back = Saved::parse(&s.to_json());
        assert_eq!(back, s);
        s.forget("https://b");
        assert_eq!(s.auto, None);
        assert_eq!(Saved::parse("{zły"), Saved::default());
        assert_eq!(
            Saved::parse(r#"{"servers":[{"url":"https://x","token":"z ł y","session":"a b"}]}"#)
                .servers,
            vec![Server {
                url: "https://x".into(),
                token: None,
                session: None
            }]
        );
    }
}
