// Live API (DOKUMENTACJA §1 „Live API”): the live sources of the channels and
// the live programmes of ErsatzTV's schedule, for VizRS Live (the operator's
// panel, a separate application). The sidecar has no page of its own here.
//
//   GET    /api/live/state                channels: source, on air, hold, takeover, anytime,
//                                         now and next from the guide; events
//   PUT    /api/live/settings             {"library": id|null}
//   POST   /api/live/channels/<n>/hold    keep the studio off the channel
//   POST   /api/live/channels/<n>/release let it on again
//   PUT    /api/live/channels/<n>         {"anytime": bool|null, "input": id|null}
//   GET    /api/live/shows                live programmes with their state in ErsatzTV
//   POST   /api/live/shows                a new one: file, library scan, smart collection
//   PUT    /api/live/shows/<id>           change (the file and the item in ErsatzTV stay)
//   DELETE /api/live/shows/<id>           remove: file and collection
//   POST   /api/live/shows/scan           scan the library, make missing collections
//                                         With `"etv_steps": "panel"` (K28, feature
//                                         `shows_panel_steps`) the four above write only the
//                                         file: VizRS Live makes the steps in ErsatzTV through
//                                         its bridge from what `etv` of the reply says, and
//                                         the scan only reads the collections back.
//   GET    /api/live/graphics             graphics rules in force (src/graphics.rs)
//   POST   /api/live/graphics/off · /on   all graphics off the air at once · back (control.json)
//   PUT    /api/live/graphics             replace them: graphics.json, from the next clip
//   GET    /api/live/inputs               studio inputs (listeners) and the ports they may use
//   PUT    /api/live/inputs               {"listeners":[{"channel","url"}]}: inputs.json; the
//                                         listener service takes them over within seconds
//   POST   /api/live/channels/<n>/take    {"page": "101"} one page on the channel's antenna (K13)
//   POST   /api/live/channels/<n>/continue {"layer": …} · /out {"layer": …} one layer
//   GET    /api/live/asrun?channel=&day=  the as-run log of a day (K14, src/asrun.rs)
//   GET    /api/live/logs?source=&channel=&day=  sidecar, ingest and takeover logs of a day (src/logs.rs)
//   GET    /api/live/encoder              encoder settings of the ffmpeg overlay in force (x264
//                                         preset, H.264 profile, x264 options, NVENC/QSV presets,
//                                         hardware B-frames), and where from
//   GET    /api/live/thumbs/<number>.png  thumbnail of a VizRS page (src/thumbs.rs), 404 = none
//   PUT    /api/live/encoder              {"preset", "profile", "x264_params", "nvenc_preset",
//                                         "qsv_preset", "bframes"} ("" or null = default):
//                                         encoder.json, from the next ffmpeg (src/encoder.rs)
//   GET    /api/live/channels/<n>/windows  emergency live windows of the channel (K23, src/windows.rs)
//   POST   /api/live/channels/<n>/windows  {"start", "end", "input", "title", "under"}: a new one
//   DELETE /api/live/channels/<n>/windows/<id>  remove it (an active one ends at once)
//   GET    /api/live/youtube-cookies      the cookies file of YouTube inputs: whether there is
//                                         one, when saved, how many, signed in, expiry (no values)
//   PUT    /api/live/youtube-cookies      {"text": Netscape cookies.txt or a browser's JSON}:
//                                         youtube-cookies.txt (0600), for yt-dlp (src/yt_cookies.rs)
//   DELETE /api/live/youtube-cookies      remove it
//
// `features` of `/api/live/state` says what this build can do, so an older
// sidecar never breaks a newer VizRS Live: it shows only what is listed.
//
// The token (`panel_token`) comes in `X-Panel-Token` or `Authorization:
// Bearer`. Requests that change something are refused when a browser says they
// come from another site (`Sec-Fetch-Site`, `Origin`). Decisions on channels
// persist in `<etv_config>/vizrs-live/control.json`, operator actions go to
// `log.jsonl` next to it. Nothing here can stop the air: ErsatzTV calls run
// with timeouts and their failures are only shown.

use std::collections::BTreeMap;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use crate::config::{self, Config, LiveShow};
use crate::etv_api::{self, Collection, Etv, Programme};
use crate::http::{self, Request};
use crate::ingest::{ChannelControl, Ingest, constant_eq};
use crate::json::{self, Value};
use crate::live_shows;
use crate::windows::{self, Window};

/// A wrong token waits this long (slows guessing down).
const BAD_TOKEN_DELAY: Duration = Duration::from_secs(1);
/// ErsatzTV's channels, collections and guide are fetched this often.
const REFRESH: Duration = Duration::from_secs(30);
/// Items of the guide per channel in the state.
const GUIDE_ITEMS: usize = 8;
const MAX_LOG: u64 = 1024 * 1024;

/// What the panel keeps between restarts (`control.json`).
#[derive(Clone, Debug, Default, PartialEq)]
struct Settings {
    /// ErsatzTV's library of the live programmes (a Remote Streams library of `/config/vizrs-live`).
    library: Option<u64>,
    channels: BTreeMap<String, ChannelControl>,
    /// All graphics taken off the air (ZDEJMIJ GRAFIKĘ in VizRS Live), on every channel.
    graphics_off: bool,
    /// When they were taken off (epoch ms), for the alarms of VizRS Live (K17).
    graphics_off_since: Option<i64>,
    /// Emergency live windows (K23), all channels.
    windows: Vec<Window>,
}

impl Settings {
    fn to_json(&self) -> String {
        let channels = self.channels.iter().map(|(number, c)| {
            (
                number.clone(),
                json::object([
                    ("hold", c.hold.into()),
                    ("anytime", c.anytime.map_or(Value::Null, Value::from)),
                    ("input", c.input.as_deref().map_or(Value::Null, Value::from)),
                ]),
            )
        });
        let value = json::object([
            ("library", self.library.map_or(Value::Null, Value::from)),
            ("channels", Value::Object(channels.collect())),
            ("graphics_off", self.graphics_off.into()),
            ("graphics_off_since", self.graphics_off_since.map_or(Value::Null, |t| (t as f64).into())),
            ("windows", Value::Array(self.windows.iter().map(|w| w.to_value(None)).collect())),
        ]);
        format!("{value}\n")
    }

    fn from_json(text: &str) -> Result<Settings, String> {
        let value = json::parse(text).map_err(|e| e.to_string())?;
        let mut settings = Settings {
            library: value.get("library").and_then(Value::as_f64).filter(|n| *n >= 1.0 && n.fract() == 0.0).map(|n| n as u64),
            channels: BTreeMap::new(),
            graphics_off: value.get("graphics_off").and_then(Value::as_bool).unwrap_or(false),
            graphics_off_since: value.get("graphics_off_since").and_then(Value::as_f64).map(|t| t as i64),
            windows: match value.get("windows") {
                Some(Value::Array(items)) => items.iter().filter_map(Window::from_value).take(crate::windows::MAX_WINDOWS).collect(),
                _ => Vec::new(),
            },
        };
        if let Some(Value::Object(channels)) = value.get("channels") {
            for (number, c) in channels {
                let control = ChannelControl {
                    hold: c.get("hold").and_then(Value::as_bool).unwrap_or(false),
                    anytime: c.get("anytime").and_then(Value::as_bool),
                    input: c.get("input").and_then(Value::as_str).filter(|id| valid_input_id(id)).map(str::to_owned),
                };
                settings.channels.insert(number.clone(), control);
            }
        }
        Ok(settings)
    }
}

/// An input id (`listener::input_id`): 16 hexadecimal digits.
fn valid_input_id(id: &str) -> bool {
    id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Graphics of the inputs on air in a takeover (in place of the channel's
/// `on_live`), by their entry `channel=url`.
type InputGraphics = BTreeMap<String, String>;

/// ErsatzTV watermarks (ids, `3,5`) of the inputs over a takeover from them
/// (in place of the channel's `live_watermark`), by their entry `channel=url`.
type InputWatermarks = BTreeMap<String, String>;

/// Longest `on_live` of an input (characters).
const INPUT_GRAPHICS_MAX: usize = 4000;

fn entry_of(l: &crate::listener::Listener) -> String {
    format!("{}={}", l.channel, l.url)
}

/// `inputs.json`: `{"listeners": "1=rtmp://…; 2=srt://…", "on_live": {"1=rtmp://…": "TAKE 7510"},
/// "live_watermark": {"1=rtmp://…": "3"}}` (`listeners` in `VIZRS_INGEST`'s format; `on_live` and
/// `live_watermark` only for the inputs that have them).
fn inputs_to_json(list: &[crate::listener::Listener], graphics: &InputGraphics, marks: &InputWatermarks) -> String {
    let text = list.iter().map(entry_of).collect::<Vec<_>>().join("; ");
    let own = |map: &BTreeMap<String, String>| -> Vec<(String, Value)> {
        list.iter().filter_map(|l| map.get(&entry_of(l)).map(|g| (entry_of(l), Value::from(g.as_str())))).collect()
    };
    let mut members = vec![("listeners".to_owned(), Value::from(text))];
    for (name, map) in [("on_live", graphics), ("live_watermark", marks)] {
        let own = own(map);
        if !own.is_empty() {
            members.push((name.to_owned(), Value::Object(own)));
        }
    }
    format!("{}\n", Value::Object(members))
}

fn inputs_from_json(text: &str) -> Result<(Vec<crate::listener::Listener>, InputGraphics, InputWatermarks), String> {
    let value = json::parse(text).map_err(|e| e.to_string())?;
    let listeners = value.get("listeners").and_then(Value::as_str).ok_or("listeners?")?;
    let (list, errors) = crate::listener::parse_listeners(listeners);
    if let Some(e) = errors.first() {
        return Err(e.clone());
    }
    let mut graphics = InputGraphics::new();
    if let Some(Value::Object(own)) = value.get("on_live") {
        for (entry, commands) in own {
            if let Some(commands) = commands.as_str().map(str::trim).filter(|c| !c.is_empty()) {
                if list.iter().any(|l| entry_of(l) == *entry) {
                    graphics.insert(entry.clone(), commands.chars().take(INPUT_GRAPHICS_MAX).collect());
                }
            }
        }
    }
    let mut marks = InputWatermarks::new();
    if let Some(Value::Object(own)) = value.get("live_watermark") {
        for (entry, ids) in own {
            let ids = ids.as_str().and_then(|ids| crate::config::watermark_ids(ids).ok()).filter(|ids| !ids.is_empty());
            if let Some(ids) = ids.filter(|_| list.iter().any(|l| entry_of(l) == *entry)) {
                marks.insert(entry.clone(), ids);
            }
        }
    }
    Ok((list, graphics, marks))
}

/// What the panel last got from ErsatzTV.
#[derive(Default)]
struct Cache {
    channels: Vec<(String, String)>,
    collections: Option<Vec<Collection>>,
    guide: Vec<Programme>,
    error: Option<String>,
    at: Option<Instant>,
}

/// One step of an operation on a programme, for the operator.
struct Step {
    name: &'static str,
    ok: bool,
    detail: String,
}

impl Step {
    fn of<T>(name: &'static str, result: io::Result<T>, ok_detail: impl FnOnce(T) -> String) -> Step {
        match result {
            Ok(value) => Step { name, ok: true, detail: ok_detail(value) },
            Err(e) => Step { name, ok: false, detail: e.to_string() },
        }
    }

    fn json(steps: &[Step]) -> Value {
        Value::Array(
            steps
                .iter()
                .map(|s| json::object([("step", s.name.into()), ("ok", s.ok.into()), ("detail", s.detail.as_str().into())]))
                .collect(),
        )
    }
}

pub struct Panel {
    token: String,
    /// The sidecar's configuration: VizRS of each channel (layers, TAKE/OUT) and the alert webhook.
    config: Config,
    /// Live ingest listeners in force: `inputs.json` (VizRS Live) or `VIZRS_INGEST`, and whether from the file.
    listeners: Mutex<(Vec<crate::listener::Listener>, bool)>,
    /// Graphics of the inputs (`on_live` of an input in `inputs.json`).
    input_graphics: Mutex<InputGraphics>,
    /// ErsatzTV watermarks of the inputs (`live_watermark` of an input in `inputs.json`).
    input_watermarks: Mutex<InputWatermarks>,
    /// How publishers reach the listeners: host, host ports of the first port of each range.
    public: (String, Option<u16>, Option<u16>),
    graphics: Arc<crate::graphics::Store>,
    etv_config: String,
    configured: Vec<LiveShow>,
    anytime: bool,
    etv: Etv,
    settings: Mutex<Settings>,
    cache: Mutex<Cache>,
    /// The layers on air of each channel (K12), refreshed in the background.
    layers: Mutex<Layers>,
    /// Thumbnails of the show's pages (`vizrs-render thumb`), made on demand and kept.
    thumbs: crate::thumbs::Thumbs,
    /// Emergency live windows on air now, by channel (`tick_windows`).
    active: Mutex<BTreeMap<String, Active>>,
}

/// An emergency live window on air: what the channel takes in place of the operator's decision.
#[derive(Clone, Debug, PartialEq)]
struct Active {
    id: String,
    title: String,
    input: Option<String>,
    /// The operator held the studio off within the window (WSTRZYMAJ); after the window the hold from before is back.
    held: bool,
}

/// What VizRS has on the antenna of each channel, and since when.
#[derive(Default)]
struct Layers {
    by_channel: BTreeMap<String, Vec<Value>>,
    /// `channel|layer` → the page there and when it was first seen (epoch ms).
    since: BTreeMap<String, (String, i64)>,
    /// `channel|layer` of pages a person took in from VizRS Live (K13); until the
    /// next read shows the layer, the key is `channel|page`.
    manual: BTreeMap<String, String>,
    /// The latest successful read of each channel: `(layer, page)` and when (epoch ms).
    /// The as-run log compares two reads; after a failed one it starts over.
    seen: BTreeMap<String, (Vec<(String, String)>, i64)>,
}

/// Who changed the antenna, in the as-run log, when neither the sidecar nor VizRS Live did.
const FOREIGN_OPERATOR: &str = "VizRS (poza panelem)";
/// A command counts for the read after it even when it was sent this long before the read before.
const SENT_SLACK_MS: i64 = 5_000;

/// How often the layers on air are read from VizRS (`STATE` per channel).
const LAYERS_EVERY: Duration = Duration::from_secs(2);

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// The host part of an `Origin` (`http://host:port` → `host:port`).
fn origin_host(origin: &str) -> &str {
    origin.split_once("://").map_or(origin, |(_, rest)| rest).trim_end_matches('/')
}

/// A request that changes something does not come from a browser on another site.
fn same_site(request: &Request) -> bool {
    if request.header("sec-fetch-site").is_some_and(|site| site != "same-origin" && site != "none") {
        return false;
    }
    match (request.header("origin"), request.header("host")) {
        (Some("null"), _) => false,
        (Some(origin), Some(host)) => origin_host(origin).eq_ignore_ascii_case(host),
        (Some(_), None) => false,
        (None, _) => true,
    }
}

/// The operator's name from `X-Operator`: printable, at most 40 characters.
fn operator(request: &Request) -> String {
    let name: String = request.header("x-operator").unwrap_or("").chars().filter(|c| !c.is_control()).take(40).collect();
    let name = name.trim();
    if name.is_empty() { "operator".into() } else { name.to_owned() }
}

fn reply(stream: &mut TcpStream, status: u16, value: &Value) -> io::Result<()> {
    let headers = [("Content-Type", "application/json; charset=utf-8"), ("Cache-Control", "no-store")];
    http::respond_with(stream, status, &headers, value.to_string().as_bytes())
}

fn fail(stream: &mut TcpStream, status: u16, message: &str) -> io::Result<()> {
    reply(stream, status, &json::object([("error", message.into())]))
}

/// `"00:30:00"`, `"45:00"` or seconds, as in `live_shows`.
fn duration_of(value: Option<&Value>) -> Result<f64, String> {
    config::duration(value.ok_or("długość: brak")?, "długość").map_err(|_| "długość: od 00:00:01 do 23:59:59 (GG:MM:SS)".into())
}

fn text_of(body: &Value, name: &str) -> Result<String, String> {
    match body.get(name) {
        None | Some(Value::Null) => Ok(String::new()),
        Some(Value::String(text)) => Ok(text.replace("\r\n", "\n")),
        Some(Value::Number(n)) if name == "channel" => Ok(n.to_string()),
        Some(_) => Err(format!("{name}: oczekiwano tekstu")),
    }
}

/// A programme from the JSON of the panel; `file` is the old one when editing.
fn show_of(body: &Value, file: &str) -> Result<LiveShow, String> {
    let show = LiveShow {
        channel: text_of(body, "channel")?.trim().to_owned(),
        title: text_of(body, "title")?.trim().to_owned(),
        seconds: duration_of(body.get("duration"))?,
        plot: text_of(body, "plot")?.trim().to_owned(),
        rating: text_of(body, "content_rating")?.trim().to_owned(),
        file: file.to_owned(),
        collection: None,
    };
    live_shows::validate(&show)?;
    Ok(show)
}

/// Who makes the steps of a live programme in ErsatzTV (`etv_steps`, K28): the sidecar
/// (no field or `"cg"` – what an older VizRS Live sends) or VizRS Live through its bridge
/// (`"panel"`); then the sidecar writes only the programme's file.
fn panel_steps(body: &Value) -> Result<bool, String> {
    match body.get("etv_steps") {
        None | Some(Value::Null) => Ok(false),
        Some(Value::String(s)) if s == "cg" => Ok(false),
        Some(Value::String(s)) if s == "panel" => Ok(true),
        Some(_) => Err("etv_steps: \"panel\" albo \"cg\"".into()),
    }
}

/// The programme's smart collection as last read from ErsatzTV: the one it keeps when
/// ErsatzTV has it, else one of its name (made by VizRS Live), else the kept id unchecked.
fn resolve_collection(collections: Option<&[Collection]>, show: &LiveShow) -> Option<u64> {
    let Some(list) = collections else { return show.collection };
    let name = etv_api::collection_name(&show.title);
    show.collection
        .filter(|id| list.iter().any(|c| c.id == *id))
        .or_else(|| list.iter().find(|c| c.name == name).map(|c| c.id))
        .or(show.collection)
}

fn sort_channels(channels: &mut [String]) {
    channels.sort_by(|a, b| match (a.parse::<f64>(), b.parse::<f64>()) {
        (Ok(x), Ok(y)) => x.partial_cmp(&y).unwrap_or(std::cmp::Ordering::Equal),
        _ => a.cmp(b),
    });
}

fn programme_json(p: &Programme, live: bool) -> Value {
    json::object([
        ("title", p.title.as_str().into()),
        ("start", (p.start_ms as f64).into()),
        ("stop", (p.stop_ms as f64).into()),
        ("live", live.into()),
    ])
}

impl Panel {
    pub fn new(config: &Config, ingest: &Ingest, graphics: Arc<crate::graphics::Store>) -> Arc<Panel> {
        let (listeners, errors) = crate::listener::parse_listeners(&config.ingest_listeners);
        for error in errors {
            crate::warn!("VIZRS_INGEST: {error}");
        }
        let panel = Arc::new(Panel {
            token: config.panel_token.clone(),
            listeners: Mutex::new((listeners, false)),
            input_graphics: Mutex::new(InputGraphics::new()),
            input_watermarks: Mutex::new(InputWatermarks::new()),
            public: (config.ingest_public.clone(), config.ingest_rtmp_port, config.ingest_srt_port),
            graphics,
            etv_config: config.etv_config.clone(),
            configured: config.live_shows.clone(),
            anytime: config.ingest_anytime,
            etv: Etv { url: config.etv_url.clone(), config: config.etv_config.clone() },
            settings: Mutex::new(Settings::default()),
            cache: Mutex::new(Cache::default()),
            layers: Mutex::new(Layers::default()),
            thumbs: crate::thumbs::Thumbs::new(
                &config.etv_config,
                crate::native::find_renderer(&config.renderer_bin),
                &config.output_url,
                &config.vizrs.token,
            ),
            config: config.clone(),
            active: Mutex::new(BTreeMap::new()),
        });
        if let Some(path) = panel.control_path() {
            match fs::read_to_string(&path) {
                Ok(text) => match Settings::from_json(&text) {
                    Ok(settings) => *lock(&panel.settings) = settings,
                    Err(e) => crate::warn!("{}: {e}; panel settings start empty", path.display()),
                },
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => crate::warn!("{}: {e}", path.display()),
            }
        }
        panel.fill_encoder();
        if let Some(path) = panel.inputs_path() {
            match fs::read_to_string(&path).map(|text| inputs_from_json(&text)) {
                Ok(Ok((list, graphics, marks))) => {
                    *lock(&panel.listeners) = (list, true);
                    *lock(&panel.input_graphics) = graphics;
                    *lock(&panel.input_watermarks) = marks;
                }
                Ok(Err(e)) => crate::warn!("{}: {e}; inputs from VIZRS_INGEST", path.display()),
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(e) => crate::warn!("{}: {e}", path.display()),
            }
        }
        // Graphics taken off stay off after a restart, as a hold does.
        if lock(&panel.settings).graphics_off {
            crate::vizrs::graphics_switch(true, false);
        }
        // A hold survives a restart: the studio must not come back on by itself.
        for (number, control) in &lock(&panel.settings).channels {
            let mut control = control.clone();
            // A chosen input no longer on the list: automatic (the file keeps it until a change).
            if control.input.as_deref().is_some_and(|id| !panel.has_input(number, id)) {
                control.input = None;
            }
            ingest.set_control(number, control);
        }
        if panel.enabled() {
            crate::info!("live API on /api/live");
            if !panel.config.vizrs.address.is_empty() {
                let watcher = Arc::clone(&panel);
                let _ = thread::Builder::new().name("panel-layers".into()).spawn(move || {
                    loop {
                        watcher.refresh_layers();
                        thread::sleep(LAYERS_EVERY);
                    }
                });
            }
            if panel.etv.configured() {
                let refresher = Arc::clone(&panel);
                let _ = thread::Builder::new().name("panel-etv".into()).spawn(move || {
                    loop {
                        refresher.refresh();
                        thread::sleep(REFRESH);
                    }
                });
            }
        }
        panel
    }

    pub fn enabled(&self) -> bool {
        !self.token.is_empty()
    }

    /// The live API's paths.
    pub fn owns(path: &str) -> bool {
        path == "/api/live" || path.starts_with("/api/live/")
    }

    fn control_path(&self) -> Option<PathBuf> {
        (!self.etv_config.is_empty()).then(|| live_shows::folder(&self.etv_config).join("control.json"))
    }

    fn encoder_path(&self) -> Option<PathBuf> {
        (!self.etv_config.is_empty()).then(|| live_shows::folder(&self.etv_config).join(crate::encoder::FILE))
    }

    /// `GET /api/live/encoder`: what the overlay uses from the next ffmpeg and
    /// where it comes from: `panel` (`encoder.json`, as a whole), `env` (no file
    /// yet: the environment) or `default` (neither: ffmpeg as ErsatzTV calls it).
    fn encoder_json(&self) -> Value {
        use crate::encoder::{Encoder, MAX_BFRAMES, NVENC_PRESETS, PRESETS, PROFILES, QSV_PRESETS, X264_KEYS};
        let env = &self.config.ffmpeg_encoder;
        let (used, from_file) = Encoder::in_force(self.encoder_path().as_deref(), env);
        let from = if from_file {
            "panel"
        } else if !env.is_empty() {
            "env"
        } else {
            "default"
        };
        let list = |items: &[&str]| Value::Array(items.iter().map(|&i| i.into()).collect());
        json::object([
            ("used", used.to_value()),
            ("from", from.into()),
            ("store", (!self.etv_config.is_empty()).into()),
            ("presets", list(&PRESETS)),
            ("profiles", list(&PROFILES)),
            ("x264_keys", list(&X264_KEYS)),
            ("nvenc_presets", list(&NVENC_PRESETS)),
            ("qsv_presets", list(&QSV_PRESETS)),
            ("max_bframes", f64::from(MAX_BFRAMES).into()),
        ])
    }

    /// First filling of `encoder.json` from the environment (`VIZRS_FFMPEG_PRESET`,
    /// `VIZRS_FFMPEG_X264_PARAMS`, `VIZRS_FFMPEG_NVENC_BF`), once: from then on VizRS
    /// Live sets the encoder.
    fn fill_encoder(&self) {
        let env = &self.config.ffmpeg_encoder;
        let Some(path) = self.encoder_path() else { return };
        if env.is_empty() || path.exists() {
            return;
        }
        let env = crate::encoder::Encoder::from_value(&env.to_value()).unwrap_or_else(|e| {
            crate::warn!("VIZRS_FFMPEG_PRESET / _X264_PARAMS / _NVENC_BF: {e}; encoder.json not filled");
            crate::encoder::Encoder::default()
        });
        if env.is_empty() {
            return;
        }
        match fs::create_dir_all(live_shows::folder(&self.etv_config)).and_then(|()| crate::sync::write_atomic(&path, &env.to_json())) {
            Ok(()) => crate::info!("{}: filled from the environment; VizRS Live sets the encoder from now on", path.display()),
            Err(e) => crate::warn!("{}: {e}", path.display()),
        }
    }

    /// `PUT /api/live/encoder`: every value (src/encoder.rs `KEYS`); empty, `null` or missing = the default.
    fn put_encoder(&self, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        let encoder = match crate::encoder::Encoder::from_value(body) {
            Ok(encoder) => encoder,
            Err(e) => return fail(stream, 400, &format!("koder: {e}")),
        };
        let Some(path) = self.encoder_path() else {
            return fail(stream, 409, "brak etv_config – ustawień kodera nie ma gdzie zapisać");
        };
        let written =
            fs::create_dir_all(live_shows::folder(&self.etv_config)).and_then(|()| crate::sync::write_atomic(&path, &encoder.to_json()));
        if let Err(e) = written {
            return fail(stream, 500, &format!("zapis {}: {e}", crate::encoder::FILE));
        }
        let shown = |v: &str, default: &str| if v.is_empty() { default.to_owned() } else { v.to_owned() };
        self.record(
            ingest,
            who,
            "",
            &format!(
                "koder zmieniony (od następnego ffmpeg): preset {}, profil {}, opcje x264 {}, preset NVENC {}, preset QSV {}, klatki B sprzętowe {}",
                shown(&encoder.preset, "domyślny"),
                shown(&encoder.profile, "domyślny"),
                shown(&encoder.x264_params, "brak"),
                shown(&encoder.nvenc_preset, "domyślny"),
                shown(&encoder.qsv_preset, "domyślny"),
                shown(&encoder.bframes, "domyślne")
            ),
        );
        reply(stream, 200, &self.encoder_json())
    }

    fn inputs_path(&self) -> Option<PathBuf> {
        (!self.etv_config.is_empty()).then(|| live_shows::folder(&self.etv_config).join("inputs.json"))
    }

    /// The own graphics (`on_live`) of the channel's input `input`
    /// (`listener::input_id`) – in a takeover in place of the channel's.
    pub fn input_on_live(&self, channel: &str, input: &str) -> Option<String> {
        let listeners = lock(&self.listeners);
        let listener = listeners.0.iter().find(|l| l.channel == channel && crate::listener::input_id(l) == input)?;
        lock(&self.input_graphics).get(&entry_of(listener)).cloned()
    }

    /// The ErsatzTV watermarks of a takeover of the channel from its input `input`
    /// (`listener::input_id`, none = unknown): the input's own, else the channel's
    /// (`channels.N.live_watermark`); empty = none.
    pub fn live_watermark(&self, channel: &str, input: Option<&str>) -> String {
        let own = input.and_then(|input| {
            let listeners = lock(&self.listeners);
            let listener = listeners.0.iter().find(|l| l.channel == channel && crate::listener::input_id(l) == input)?;
            lock(&self.input_watermarks).get(&entry_of(listener)).cloned()
        });
        own.unwrap_or_else(|| self.graphics.applied(&self.config).for_channel(channel).live_watermark)
    }

    /// VizRS graphics on the channel's antenna now (layers of `STATE`, read
    /// every `LAYERS_EVERY`), for the overlay of a piece whose item has no
    /// VizRS element (`/ingest/state`); None when nothing reads them (live API
    /// off, no VizRS address, a channel not known) – the overlay then leaves such pieces alone.
    pub fn graphics_on_air(&self, channel: &str) -> Option<bool> {
        let read = self.enabled() && !self.config.vizrs.address.is_empty() && self.known_channels().iter().any(|c| c == channel);
        read.then(|| !self.layers_of(channel).is_empty())
    }

    /// The channel has the input `id` (`listener::input_id`) on its list.
    fn has_input(&self, channel: &str, id: &str) -> bool {
        lock(&self.listeners).0.iter().any(|l| l.channel == channel && crate::listener::input_id(l) == id)
    }

    /// Chosen inputs no longer on the list: those channels back to automatic.
    fn drop_gone_choices(&self, ingest: &Ingest) {
        let gone: Vec<String> = lock(&self.settings)
            .channels
            .iter()
            .filter(|(number, c)| c.input.as_deref().is_some_and(|id| !self.has_input(number, id)))
            .map(|(number, _)| number.clone())
            .collect();
        for number in gone {
            if let Err(e) = self.set_channel(&number, ingest, |c| c.input = None) {
                crate::warn!("panel settings: {e}");
            }
            self.record(ingest, "CG Playout", &number, "wybrane wejście zniknęło z listy – wejście: automatycznie");
        }
    }

    /// Inputs of a channel as publishers see them, each with its id and state:
    /// `on` (the source on the channel), `waiting` (a signal refused for now),
    /// `off` (another input chosen; YouTube and links do not read then) or "".
    fn inputs_of(&self, number: &str, ingest: &Ingest) -> Vec<Value> {
        let (host, rtmp, srt) = &self.public;
        let listeners = lock(&self.listeners);
        let (current, waiting, chosen) = (ingest.input_of(number), ingest.waiting(number), ingest.control(number).input);
        let live = ingest.source(number).and_then(|s| s.get("live").and_then(Value::as_bool)).unwrap_or(false);
        listeners
            .0
            .iter()
            .filter(|l| l.channel == number)
            .map(|l| {
                let id = crate::listener::input_id(l);
                let state = if current.as_deref() == Some(id.as_str()) && live {
                    "on"
                } else if waiting.contains(&id) {
                    "waiting"
                } else if chosen.as_deref().is_some_and(|c| c != id) {
                    "off"
                } else {
                    ""
                };
                let mut value = crate::listener::publisher(l, host, *rtmp, *srt);
                if let Value::Object(fields) = &mut value {
                    fields.push(("id".into(), id.as_str().into()));
                    fields.push(("label".into(), crate::listener::label(l).into()));
                    fields.push(("state".into(), state.into()));
                }
                value
            })
            .collect()
    }

    /// `GET /ingest/listeners` (the listener service, ingest token): `VIZRS_INGEST`'s format.
    pub fn listeners_request(&self, request: &Request, mut stream: TcpStream, ingest: &Ingest) -> io::Result<()> {
        if !ingest.authorized(request) {
            return http::respond(&mut stream, 401, None, b"");
        }
        // YouTube and links of a channel with another input chosen do not read (no bandwidth, no source to refuse).
        let fetches = |l: &crate::listener::Listener| {
            matches!(crate::listener::kind_of(&l.url), Some(crate::listener::Kind::YouTube | crate::listener::Kind::Link))
        };
        let text = lock(&self.listeners)
            .0
            .iter()
            .filter(|l| !fetches(l) || ingest.control(&l.channel).input.is_none_or(|id| id == crate::listener::input_id(l)))
            .map(|l| format!("{}={}", l.channel, l.url))
            .collect::<Vec<_>>()
            .join("; ");
        http::respond(&mut stream, 200, Some("text/plain; charset=utf-8"), text.as_bytes())
    }

    /// `POST /ingest/listeners/done?channel=N&url=…` (the listener service, ingest
    /// token): a YouTube input that was one video is over – off the list (and
    /// `inputs.json`), so that it is not played again.
    pub fn listener_done(&self, request: &Request, mut stream: TcpStream, ingest: &Ingest) -> io::Result<()> {
        if !ingest.authorized(request) {
            return http::respond(&mut stream, 401, None, b"");
        }
        let (channel, url) = (request.param("channel").unwrap_or(""), request.param("url").unwrap_or(""));
        let wanted = crate::listener::Listener { channel: channel.to_owned(), url: url.to_owned() };
        if crate::listener::kind_of(url) != Some(crate::listener::Kind::YouTube) || crate::listener::youtube_channel_live(url) {
            return http::respond(&mut stream, 400, Some("text/plain"), b"only a YouTube video input ends");
        }
        let (list, from_file) = {
            let mut listeners = lock(&self.listeners);
            if !listeners.0.contains(&wanted) {
                return http::respond(&mut stream, 200, Some("text/plain"), b"not on the list");
            }
            listeners.0.retain(|l| *l != wanted);
            listeners.clone()
        };
        let graphics = {
            let mut graphics = lock(&self.input_graphics);
            graphics.remove(&entry_of(&wanted));
            graphics.clone()
        };
        let marks = {
            let mut marks = lock(&self.input_watermarks);
            marks.remove(&entry_of(&wanted));
            marks.clone()
        };
        if from_file {
            if let Some(path) = self.inputs_path() {
                if let Err(e) = crate::sync::write_atomic(&path, &inputs_to_json(&list, &graphics, &marks)) {
                    crate::warn!("{}: {e}", path.display());
                }
            }
        }
        self.record(ingest, "odbiornik", channel, &format!("wejście YouTube zakończone i usunięte z listy: {url}"));
        self.drop_gone_choices(ingest);
        http::respond(&mut stream, 200, Some("text/plain"), b"done")
    }

    fn inputs_json(&self, ingest: &Ingest) -> Value {
        use crate::listener::{RTMP_PORTS, SRT_PORTS};
        let (listeners, from_file) = lock(&self.listeners).clone();
        let graphics = lock(&self.input_graphics).clone();
        let marks = lock(&self.input_watermarks).clone();
        let range = |r: std::ops::RangeInclusive<u16>| Value::Array(vec![f64::from(*r.start()).into(), f64::from(*r.end()).into()]);
        let items = listeners.iter().map(|l| {
            json::object([
                ("channel", l.channel.as_str().into()),
                ("url", l.url.as_str().into()),
                ("on_live", graphics.get(&entry_of(l)).map_or(Value::Null, |g| g.as_str().into())),
                ("live_watermark", marks.get(&entry_of(l)).map_or(Value::Null, |m| m.as_str().into())),
            ])
        });
        json::object([
            ("listeners", Value::Array(items.collect())),
            ("from", if from_file { "panel" } else { "env" }.into()),
            ("store", (!self.etv_config.is_empty()).into()),
            ("ingest", ingest.enabled().into()),
            ("ports", json::object([("rtmp", range(RTMP_PORTS)), ("srt", range(SRT_PORTS))])),
        ])
    }

    /// `PUT /api/live/inputs`: the whole list of inputs.
    fn put_inputs(&self, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        let Some(Value::Array(items)) = body.get("listeners") else {
            return fail(stream, 400, "listeners: lista {channel, url}");
        };
        let mut entries = Vec::new();
        let mut graphics = InputGraphics::new();
        let mut marks = InputWatermarks::new();
        for item in items {
            let channel = item.get("channel").and_then(|v| v.as_str().map(str::to_owned).or_else(|| v.as_f64().map(|n| n.to_string())));
            let url = item.get("url").and_then(Value::as_str);
            let entry = match (channel, url) {
                (Some(c), Some(u)) if Self::valid_channel(c.trim()) => format!("{}={}", c.trim(), u.trim()),
                _ => {
                    return fail(
                        stream,
                        400,
                        "wejście: kanał (np. 2) i adres rtmp:// albo srt:// (odbiornik na 0.0.0.0), YouTube albo link do strumienia",
                    );
                }
            };
            match item.get("on_live") {
                None | Some(Value::Null) => {}
                Some(Value::String(commands)) if commands.chars().count() <= INPUT_GRAPHICS_MAX => {
                    if !commands.trim().is_empty() {
                        graphics.insert(entry.clone(), commands.trim().to_owned());
                    }
                }
                Some(_) => return fail(stream, 400, &format!("grafika wejścia: tekst komend, do {INPUT_GRAPHICS_MAX} znaków")),
            }
            match item.get("live_watermark") {
                None | Some(Value::Null) => {}
                Some(Value::String(ids)) => match crate::config::watermark_ids(ids) {
                    Ok(ids) if ids.is_empty() => {}
                    Ok(ids) => {
                        marks.insert(entry.clone(), ids);
                    }
                    Err(_) => return fail(stream, 400, "znak wodny wejścia: numery znaków wodnych ErsatzTV, np. 3 albo 3,5 (do 8)"),
                },
                Some(_) => return fail(stream, 400, "znak wodny wejścia: numery znaków wodnych ErsatzTV, np. 3 albo 3,5 (do 8)"),
            }
            entries.push(entry);
        }
        let (list, errors) = crate::listener::parse_listeners(&entries.join("; "));
        if let Some(e) = errors.first() {
            return fail(stream, 400, &format!("wejścia: {e}"));
        }
        if let Some(e) = crate::listener::check_listeners(&list) {
            return fail(stream, 400, &format!("wejścia: {e}"));
        }
        let Some(path) = self.inputs_path() else {
            return fail(stream, 409, "brak etv_config – wejść nie ma gdzie zapisać");
        };
        let written = fs::create_dir_all(live_shows::folder(&self.etv_config))
            .and_then(|()| crate::sync::write_atomic(&path, &inputs_to_json(&list, &graphics, &marks)));
        if let Err(e) = written {
            return fail(stream, 500, &format!("zapis inputs.json: {e}"));
        }
        let channels: Vec<&str> = list.iter().map(|l| l.channel.as_str()).collect();
        self.record(
            ingest,
            who,
            "",
            &format!("wejścia studia zmienione: {}", if channels.is_empty() { "brak".into() } else { channels.join(", ") }),
        );
        *lock(&self.listeners) = (list, true);
        *lock(&self.input_graphics) = graphics;
        *lock(&self.input_watermarks) = marks;
        self.drop_gone_choices(ingest);
        reply(stream, 200, &self.inputs_json(ingest))
    }

    /// `GET /api/live/youtube-cookies`: what the panel shows of the file – never the values.
    fn cookies_json(&self) -> Value {
        let store = !self.etv_config.is_empty();
        let path = store.then(|| crate::yt_cookies::path(&live_shows::folder(&self.etv_config)));
        let text = path.as_ref().and_then(|p| fs::read_to_string(p).ok());
        let saved = path.as_ref().and_then(|p| fs::metadata(p).ok()?.modified().ok());
        let saved_ms = saved.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64);
        let iso = |ms: i64| Value::from(crate::time::iso_time(ms));
        let mut members = vec![("store".to_owned(), Value::from(store)), ("present".to_owned(), Value::from(text.is_some()))];
        if let Some(text) = text {
            members.push(("saved_at".into(), saved_ms.map_or(Value::Null, iso)));
            let ended = crate::yt_cookies::ended(&live_shows::folder(&self.etv_config));
            members.push(("ended_at".into(), ended.map_or(Value::Null, Value::from)));
            let checked = crate::yt_cookies::checked(&live_shows::folder(&self.etv_config));
            members.push(("checked_at".into(), checked.map_or(Value::Null, Value::from)));
            match crate::yt_cookies::parse(&text) {
                Ok(cookies) => {
                    let summary = crate::yt_cookies::summary(&cookies);
                    members.push(("cookies".into(), (summary.cookies as u64).into()));
                    members.push(("youtube".into(), (summary.youtube as u64).into()));
                    members.push(("signed_in".into(), summary.signed_in.into()));
                    members.push(("expires".into(), summary.expires.map_or(Value::Null, |s| iso(s.saturating_mul(1000)))));
                }
                Err(e) => members.push(("error".into(), e.into())),
            }
        }
        Value::Object(members)
    }

    /// `PUT /api/live/youtube-cookies`: the cookies of a signed-in account for
    /// yt-dlp; the ingest service takes them at its next YouTube lookup.
    fn put_cookies(&self, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        let Some(text) = body.get("text").and_then(Value::as_str) else {
            return fail(stream, 400, "text: treść pliku cookies (Netscape cookies.txt albo JSON z rozszerzenia przeglądarki)");
        };
        if text.len() > crate::yt_cookies::MAX_TEXT {
            return fail(
                stream,
                400,
                &format!("plik cookies za duży (najwyżej {} KB) – wyeksportuj tylko youtube.com", crate::yt_cookies::MAX_TEXT / 1024),
            );
        }
        let cookies = match crate::yt_cookies::parse(text) {
            Ok(cookies) => cookies,
            Err(e) => return fail(stream, 400, &format!("ciasteczka YouTube: {e}")),
        };
        if self.etv_config.is_empty() {
            return fail(stream, 409, "brak etv_config – ciasteczek nie ma gdzie zapisać");
        }
        let summary = crate::yt_cookies::summary(&cookies);
        if let Err(e) = crate::yt_cookies::save(&live_shows::folder(&self.etv_config), &crate::yt_cookies::to_netscape(&cookies)) {
            return fail(stream, 500, &format!("zapis ciasteczek YouTube: {e}"));
        }
        self.record(
            ingest,
            who,
            "",
            &format!(
                "ciasteczka YouTube wgrane: {} z youtube.com, {}",
                summary.youtube,
                if summary.signed_in { "konto zalogowane" } else { "bez zalogowanego konta" }
            ),
        );
        reply(stream, 200, &self.cookies_json())
    }

    fn delete_cookies(&self, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        if self.etv_config.is_empty() {
            return reply(stream, 200, &self.cookies_json());
        }
        if let Err(e) = crate::yt_cookies::remove(&live_shows::folder(&self.etv_config)) {
            return fail(stream, 500, &format!("usunięcie ciasteczek YouTube: {e}"));
        }
        self.record(ingest, who, "", "ciasteczka YouTube usunięte");
        reply(stream, 200, &self.cookies_json())
    }

    fn save_settings(&self, settings: &Settings) -> io::Result<()> {
        let Some(path) = self.control_path() else { return Ok(()) };
        fs::create_dir_all(live_shows::folder(&self.etv_config))?;
        crate::sync::write_atomic(&path, &settings.to_json())
    }

    /// An operator action: the events of the panel and `log.jsonl`.
    fn record(&self, ingest: &Ingest, operator: &str, channel: &str, action: &str) {
        crate::info!("live API: {operator}: {action}{}", if channel.is_empty() { String::new() } else { format!(" (channel {channel})") });
        ingest.event(channel, format!("{operator}: {action}"));
        if self.etv_config.is_empty() {
            return;
        }
        let path = live_shows::folder(&self.etv_config).join("log.jsonl");
        if fs::metadata(&path).is_ok_and(|m| m.len() > MAX_LOG) {
            let _ = fs::rename(&path, path.with_extension("jsonl.1"));
        }
        let line = json::object([
            ("at", crate::time::iso_time(crate::time::now_ms()).into()),
            ("operator", operator.into()),
            ("channel", channel.into()),
            ("action", action.into()),
        ]);
        let written = fs::create_dir_all(live_shows::folder(&self.etv_config))
            .and_then(|()| OpenOptions::new().create(true).append(true).open(&path))
            .and_then(|mut file| writeln!(file, "{line}"));
        if let Err(e) = written {
            crate::warn!("live API log: {e}");
        }
    }

    /// Channels, collections and the guide of ErsatzTV, now.
    fn refresh(&self) {
        if !self.etv.configured() {
            return;
        }
        let channels = self.etv.channels();
        let collections = self.etv.collections();
        let guide = self.etv.guide();
        let mut cache = lock(&self.cache);
        cache.at = Some(Instant::now());
        cache.error = [channels.as_ref().err(), collections.as_ref().err(), guide.as_ref().err()]
            .into_iter()
            .flatten()
            .next()
            .map(ToString::to_string);
        if let Ok(channels) = channels {
            cache.channels = channels;
        }
        cache.collections = collections.ok();
        if let Ok(guide) = guide {
            cache.guide = guide;
        }
    }

    /// The channels the panel knows: ErsatzTV's, those with a source, a decision or a listener.
    fn known_channels(&self) -> Vec<String> {
        let mut numbers: Vec<String> = lock(&self.cache).channels.iter().map(|(n, _)| n.clone()).collect();
        let settings = lock(&self.settings);
        let extra = settings.channels.keys().cloned().chain(lock(&self.listeners).0.iter().map(|l| l.channel.clone()).collect::<Vec<_>>());
        for number in extra {
            if !numbers.contains(&number) {
                numbers.push(number);
            }
        }
        sort_channels(&mut numbers);
        numbers
    }

    /// `STATE` of every channel's antenna → the layers on air (K12), with the
    /// moment each page went on there and whether a person took it in (K13).
    fn refresh_layers(&self) {
        let now = crate::time::now_ms();
        for channel in self.known_channels() {
            let config = self.config.for_channel(&channel);
            let Ok(reply) = crate::vizrs::state(&config.vizrs.address, &config.vizrs.token, &config.command_prefix) else {
                lock(&self.layers).seen.remove(&channel);
                continue;
            };
            let mut layers = crate::vizrs::layers(&reply);
            let mut state = lock(&self.layers);
            let mut keys = Vec::new();
            let mut read = Vec::new();
            for layer in &mut layers {
                let name = layer.get("layer").map(crate::template::js_string).unwrap_or_default();
                let page = layer.get("page").map(crate::template::js_string).unwrap_or_default();
                read.push((name.clone(), page.clone()));
                let key = format!("{channel}|{name}");
                keys.push(key.clone());
                // A page taken in from the panel: its layer is known now.
                if let Some(taken) = state.manual.remove(&format!("{channel}|{page}")) {
                    state.manual.insert(key.clone(), taken);
                }
                let since = match state.since.get(&key) {
                    Some((seen, at)) if *seen == page => *at,
                    _ => {
                        state.since.insert(key.clone(), (page.clone(), now));
                        now
                    }
                };
                let manual = state.manual.get(&key).is_some_and(|p| *p == page);
                if let Value::Object(members) = layer {
                    members.push(("since".into(), (since as f64).into()));
                    if manual {
                        members.push(("manual".into(), true.into()));
                    }
                }
            }
            state.since.retain(|key, _| !key.starts_with(&format!("{channel}|")) || keys.contains(key));
            state.manual.retain(|key, _| !key.starts_with(&format!("{channel}|")) || keys.contains(key));
            // As-run (K14): what changed on air since the previous read and was not
            // sent by the sidecar (rules, VizRS Live) came from Trio, a macro and so on.
            if let Some((before, at)) = state.seen.insert(channel.clone(), (read.clone(), now)) {
                let sent = crate::vizrs::sent_since(&config.vizrs.address, &config.command_prefix, at - SENT_SLACK_MS);
                for (kind, layer, page) in crate::vizrs::foreign_changes(&before, &read, &sent) {
                    let name = layers
                        .iter()
                        .find(|l| l.get("page").map(crate::template::js_string).as_deref() == Some(page.as_str()))
                        .and_then(|l| l.get("name").and_then(Value::as_str))
                        .unwrap_or_default();
                    let entry = crate::asrun::Entry::of(if kind == "take" { crate::asrun::TAKE } else { crate::asrun::OUT })
                        .title(name)
                        .page(page.clone())
                        .layer(layer.parse::<f64>().ok())
                        .operator(FOREIGN_OPERATOR)
                        .detail(format!("wykryte na antenie (warstwa {layer}): Trio, makro, karuzela albo inne sterowanie VizRS"));
                    crate::asrun::log(&self.etv_config, &channel, &entry);
                }
            }
            state.by_channel.insert(channel, layers);
        }
    }

    fn layers_of(&self, channel: &str) -> Vec<Value> {
        lock(&self.layers).by_channel.get(channel).cloned().unwrap_or_default()
    }

    /// `POST /api/live/channels/<n>/take|continue|out` (K13): one page or layer
    /// on the channel's antenna, by hand from VizRS Live. A page taken in this
    /// way stays until it is taken out: the rules put their own pages on other
    /// layers, and the next `OUT` of this one lets them have it back.
    fn command(&self, channel: &str, action: &str, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        if !Self::valid_channel(channel) {
            return fail(stream, 400, "zły numer kanału");
        }
        let page = body.get("page").map(crate::template::js_string).unwrap_or_default();
        let layer = body.get("layer").map(crate::template::js_string).unwrap_or_default();
        let target = if action == "take" { page.clone() } else { layer.clone() };
        if target.trim().is_empty() || target.contains(|c: char| c.is_whitespace()) {
            return fail(stream, 400, if action == "take" { "podaj stronę (page)" } else { "podaj warstwę (layer)" });
        }
        let verb = match action {
            "take" => "TAKE",
            "continue" => "CONTINUE",
            _ => "OUT",
        };
        let config = self.config.for_channel(channel);
        let command = format!("{verb} {target}");
        match crate::vizrs::send(&config.vizrs.address, &config.vizrs.token, &config.command_prefix, std::slice::from_ref(&command), false)
        {
            Ok(sent) => {
                let answer = sent.replies.first().map(|(_, r)| r.clone()).unwrap_or_default();
                if !answer.starts_with("OK") {
                    return fail(stream, 502, &format!("VizRS {command}: {answer}"));
                }
                let entry = crate::asrun::Entry::of(match action {
                    "take" => crate::asrun::TAKE,
                    "continue" => crate::asrun::CONTINUE,
                    _ => crate::asrun::OUT,
                })
                .page(page.clone())
                .layer(body.get("layer").and_then(Value::as_f64))
                .operator(who);
                crate::asrun::log(&self.etv_config, channel, &entry);
                self.record(ingest, who, channel, &format!("{command} (ręcznie z panelu)"));
                // The page a person took in is theirs until it goes out.
                {
                    // Which layer VizRS put the page on is known at the next refresh;
                    // until then the page itself marks the layer as a person's.
                    let mut state = lock(&self.layers);
                    match action {
                        "take" => {
                            state.manual.insert(format!("{channel}|{page}"), page.clone());
                        }
                        "out" => {
                            state.manual.remove(&format!("{channel}|{layer}"));
                        }
                        _ => {}
                    }
                }
                reply(stream, 200, &json::object([("ok", true.into()), ("reply", answer.as_str().into())]))
            }
            Err(e) => fail(stream, 502, &format!("VizRS: {e}")),
        }
    }

    /// `GET /api/live/asrun?channel=<n>&day=<YYYY-MM-DD>` (K14).
    fn asrun(&self, request: &Request, stream: &mut TcpStream) -> io::Result<()> {
        let channel = request.param("channel").unwrap_or("").to_owned();
        let day = request.param("day").unwrap_or("").to_owned();
        let day = if day.is_empty() { crate::asrun::day_of(crate::time::now_ms()) } else { day };
        if !Self::valid_channel(&channel) {
            return fail(stream, 400, "zły numer kanału");
        }
        if !crate::asrun::valid_day(&day) {
            return fail(stream, 400, "zły dzień (RRRR-MM-DD)");
        }
        let entries = crate::asrun::read(&self.etv_config, &channel, &day);
        reply(
            stream,
            200,
            &json::object([
                ("channel", channel.as_str().into()),
                ("day", day.as_str().into()),
                ("tz", "UTC".into()),
                ("keep_days", (crate::asrun::KEEP_DAYS as f64).into()),
                ("store", (!self.etv_config.is_empty()).into()),
                ("entries", Value::Array(entries)),
            ]),
        )
    }

    /// `GET /api/live/logs?source=<cg|ingest|takeover>&channel=<n>&day=<YYYY-MM-DD>`.
    fn logs(&self, request: &Request, stream: &mut TcpStream) -> io::Result<()> {
        let source = request.param("source").unwrap_or("").to_owned();
        let channel = request.param("channel").unwrap_or("").to_owned();
        let day = request.param("day").unwrap_or("").to_owned();
        let day = if day.is_empty() { crate::asrun::day_of(crate::time::now_ms()) } else { day };
        if !crate::logs::SOURCES.contains(&source.as_str()) {
            return fail(stream, 400, "złe źródło logu (cg, ingest, takeover)");
        }
        if !Self::valid_channel(&channel) {
            return fail(stream, 400, "zły numer kanału");
        }
        if !crate::asrun::valid_day(&day) {
            return fail(stream, 400, "zły dzień (RRRR-MM-DD)");
        }
        let (entries, truncated) = crate::logs::read(&self.etv_config, &source, &channel, &day);
        reply(
            stream,
            200,
            &json::object([
                ("source", source.as_str().into()),
                ("channel", channel.as_str().into()),
                ("day", day.as_str().into()),
                ("tz", "UTC".into()),
                ("store", (!self.etv_config.is_empty()).into()),
                ("truncated", truncated.into()),
                ("entries", Value::Array(entries)),
            ]),
        )
    }

    fn shows(&self) -> io::Result<Vec<LiveShow>> {
        if self.etv_config.is_empty() {
            return Ok(self.configured.clone());
        }
        live_shows::load(&self.etv_config, &self.configured)
    }

    pub fn handle(&self, request: &Request, mut stream: TcpStream, ingest: &Ingest) -> io::Result<()> {
        if !self.enabled() {
            return http::respond(&mut stream, 404, None, b"");
        }
        let path = request.path.trim_end_matches('/');
        let presented = request
            .header("x-panel-token")
            .map(str::to_owned)
            .or_else(|| request.header("authorization").and_then(|v| v.strip_prefix("Bearer ")).map(str::to_owned));
        match presented {
            Some(token) if constant_eq(token.trim().as_bytes(), self.token.as_bytes()) => {}
            Some(_) => {
                thread::sleep(BAD_TOKEN_DELAY);
                return fail(&mut stream, 401, "zły token panelu");
            }
            None => return fail(&mut stream, 401, "brak tokenu panelu"),
        }
        if request.method != "GET" && !same_site(request) {
            return fail(&mut stream, 403, "żądanie z obcej strony");
        }
        let body = if request.body.is_empty() {
            Value::Object(Vec::new())
        } else {
            match json::parse(&String::from_utf8_lossy(&request.body)) {
                Ok(value @ Value::Object(_)) => value,
                _ => return fail(&mut stream, 400, "oczekiwano obiektu JSON"),
            }
        };
        let who = operator(request);
        let parts: Vec<&str> = path.trim_start_matches("/api/live").split('/').filter(|p| !p.is_empty()).collect();
        match (request.method.as_str(), parts.as_slice()) {
            ("GET", ["state"]) => reply(&mut stream, 200, &self.state(ingest)),
            ("PUT", ["settings"]) => self.put_settings(&body, &mut stream, ingest, &who),
            ("POST", ["channels", channel, action @ ("hold" | "release")]) => {
                self.hold(channel, *action == "hold", &mut stream, ingest, &who)
            }
            ("PUT", ["channels", channel]) => self.put_channel(channel, &body, &mut stream, ingest, &who),
            ("POST", ["channels", channel, action @ ("take" | "continue" | "out")]) => {
                self.command(channel, action, &body, &mut stream, ingest, &who)
            }
            ("GET", ["channels", channel, "windows"]) => {
                let now = crate::time::now_ms();
                reply(&mut stream, 200, &windows::list_json(&lock(&self.settings).windows, channel, now))
            }
            ("POST", ["channels", channel, "windows"]) => self.add_window(channel, &body, &mut stream, ingest, &who),
            ("DELETE", ["channels", channel, "windows", id]) => self.delete_window(channel, id, &mut stream, ingest, &who),
            ("GET", ["asrun"]) => self.asrun(request, &mut stream),
            ("GET", ["logs"]) => self.logs(request, &mut stream),
            ("POST", ["graphics", action @ ("off" | "on")]) => self.graphics_switch(*action == "off", &mut stream, ingest, &who),
            ("GET", ["graphics"]) => reply(&mut stream, 200, &self.graphics.to_json()),
            ("PUT", ["graphics"]) => self.put_graphics(&body, &mut stream, ingest, &who),
            ("GET", ["inputs"]) => reply(&mut stream, 200, &self.inputs_json(ingest)),
            ("PUT", ["inputs"]) => self.put_inputs(&body, &mut stream, ingest, &who),
            ("GET", ["encoder"]) => reply(&mut stream, 200, &self.encoder_json()),
            ("GET", ["thumbs", file]) => self.thumb(file.strip_suffix(".png").unwrap_or(""), &mut stream),
            ("PUT", ["encoder"]) => self.put_encoder(&body, &mut stream, ingest, &who),
            ("GET", ["youtube-cookies"]) => reply(&mut stream, 200, &self.cookies_json()),
            ("PUT", ["youtube-cookies"]) => self.put_cookies(&body, &mut stream, ingest, &who),
            ("DELETE", ["youtube-cookies"]) => self.delete_cookies(&mut stream, ingest, &who),
            ("GET", ["shows"]) => reply(&mut stream, 200, &self.shows_state()),
            ("POST", ["shows", "scan"]) => self.scan(&body, &mut stream, ingest, &who),
            ("POST", ["shows"]) => self.create(&body, &mut stream, ingest, &who),
            ("PUT", ["shows", id]) => self.update(id, &body, &mut stream, ingest, &who),
            ("DELETE", ["shows", id]) => self.delete(id, &body, &mut stream, ingest, &who),
            _ => fail(&mut stream, 404, "nie ma takiego adresu API"),
        }
    }

    /// `POST /api/live/graphics/off` · `/on`: every channel's graphics off the air at
    /// once (transparent frames from the next frame) or back. Kept in `control.json`.
    fn graphics_switch(&self, off: bool, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        crate::vizrs::graphics_switch(off, true);
        let next = {
            let mut settings = lock(&self.settings);
            settings.graphics_off = off;
            settings.graphics_off_since = off.then(crate::time::now_ms);
            settings.clone()
        };
        crate::asrun::log(
            &self.etv_config,
            "",
            &crate::asrun::Entry::of(if off { crate::asrun::GRAPHICS_OFF } else { crate::asrun::GRAPHICS_ON }).operator(who),
        );
        self.record(
            ingest,
            who,
            "",
            if off { "ZDEJMIJ GRAFIKĘ – OUT grafiki na wszystkich kanałach" } else { "PRZYWRÓĆ GRAFIKĘ – TAKE stron z powrotem" },
        );
        // The switch works even when the disk fails; it is only not kept.
        if let Err(e) = self.save_settings(&next) {
            crate::warn!("control.json: {e}");
        }
        reply(stream, 200, &self.settings_json())
    }

    /// `PUT /api/live/graphics`: the whole rules document, in force from the next clip.
    fn put_graphics(&self, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        use crate::graphics::Replace;
        match self.graphics.replace(body) {
            Ok(()) => {
                self.record(ingest, who, "", "reguły grafiki zmienione (od następnej pozycji)");
                reply(stream, 200, &self.graphics.to_json())
            }
            Err(Replace::Invalid(e)) => fail(stream, 400, &format!("reguły grafiki: {e}")),
            Err(Replace::NoStore) => fail(stream, 409, "brak etv_config – reguł nie ma gdzie zapisać"),
            Err(Replace::Io(e)) => fail(stream, 500, &format!("zapis graphics.json: {e}")),
        }
    }

    fn etv_json(&self, cache: &Cache) -> Value {
        json::object([
            ("configured", self.etv.configured().into()),
            ("ok", (cache.at.is_some() && cache.error.is_none()).into()),
            ("error", cache.error.as_deref().map_or(Value::Null, Value::from)),
            ("checked", cache.at.map_or(Value::Null, |t| (t.elapsed().as_secs_f64().floor()).into())),
        ])
    }

    /// `GET /api/live/thumbs/<number>.png`: the page's thumbnail; 404 when there is no
    /// such page or it draws nothing, 502 when VizRS or the renderer fails.
    fn thumb(&self, number: &str, stream: &mut TcpStream) -> io::Result<()> {
        match self.thumbs.get(number) {
            Ok(Some(thumb)) => {
                let etag = format!("\"{}\"", thumb.tag);
                let headers = [("Content-Type", "image/png"), ("Cache-Control", "private, max-age=300"), ("ETag", etag.as_str())];
                http::respond_with(stream, 200, &headers, &thumb.png)
            }
            Ok(None) => fail(stream, 404, "brak miniatury tej strony"),
            Err(e) => {
                crate::warn!("thumbnails: {e}");
                fail(stream, 502, &format!("miniatura strony: {e}"))
            }
        }
    }

    /// What this build can do, for VizRS Live (an older sidecar simply lists less).
    fn features(&self) -> Vec<Value> {
        let mut features = vec![
            Value::from("layers"),
            Value::from("take"),
            Value::from("asrun"),
            Value::from("encoder"),
            Value::from("thumbs"),
            Value::from("logs"),
            Value::from("on_live"),
            Value::from("input_on_live"),
            Value::from("live_watermark"),
            Value::from("input_select"),
            Value::from("youtube_cookies"),
            Value::from("events"),
            Value::from("approval"),
            Value::from("windows"),
            Value::from("windows_keep"),
            Value::from("shows_panel_steps"),
        ];
        if !self.config.alert_webhook.is_empty() {
            features.push("webhook".into());
        }
        features
    }

    fn settings_json(&self) -> Value {
        let settings = lock(&self.settings);
        json::object([
            ("library", settings.library.map_or(Value::Null, Value::from)),
            ("store", (!self.etv_config.is_empty()).into()),
            ("graphics_off", crate::frames::graphics_off().into()),
            ("graphics_off_since", settings.graphics_off_since.map_or(Value::Null, |t| (t as f64).into())),
        ])
    }

    /// `/api/live/state`.
    fn state(&self, ingest: &Ingest) -> Value {
        let now = crate::time::now_ms();
        let shows = self.shows().unwrap_or_default();
        let is_live_show = |channel: &str, title: &str| shows.iter().any(|s| s.channel == channel && s.title == title);
        let cache = lock(&self.cache);
        let names: BTreeMap<&str, &str> = cache.channels.iter().map(|(n, name)| (n.as_str(), name.as_str())).collect();
        let mut numbers: Vec<String> = cache.channels.iter().map(|(n, _)| n.clone()).collect();
        let settings = lock(&self.settings).clone();
        let active = lock(&self.active).clone();
        let extra = ingest
            .channels()
            .into_iter()
            .chain(shows.iter().map(|s| s.channel.clone()))
            .chain(settings.channels.keys().cloned())
            .chain(lock(&self.listeners).0.iter().map(|l| l.channel.clone()).collect::<Vec<_>>());
        for number in extra {
            if !numbers.contains(&number) {
                numbers.push(number);
            }
        }
        sort_channels(&mut numbers);

        // Taken over by the overlay now: schedule graphics held, `on_live` on air.
        let takeovers: BTreeMap<String, bool> = ingest.takeovers(crate::ingest::TAKEOVER_GRACE).into_iter().collect();
        let mut guide_by_channel = Vec::new();
        let channels: Vec<Value> = numbers
            .iter()
            .map(|number| {
                let items: Vec<&Programme> = cache.guide.iter().filter(|p| p.channel == *number && p.stop_ms > now).collect();
                let current = items.iter().find(|p| p.start_ms <= now);
                let next_live = items.iter().find(|p| is_live_show(number, &p.title));
                let control = ingest.control(number);
                let anytime = ingest.anytime_of(number);
                let source = ingest.source(number);
                let signal = source.as_ref().and_then(|s| s.get("live")).and_then(Value::as_bool).unwrap_or(false);
                let in_slot = current.is_some_and(|p| is_live_show(number, &p.title));
                let guide: Vec<Value> = items.iter().take(GUIDE_ITEMS).map(|p| programme_json(p, is_live_show(number, &p.title))).collect();
                guide_by_channel.push((number.clone(), Value::Array(guide)));
                json::object([
                    ("number", number.as_str().into()),
                    ("name", names.get(number.as_str()).map_or(Value::Null, |n| (*n).into())),
                    ("source", source.unwrap_or(Value::Null)),
                    ("on_air", (signal && !control.hold && (anytime || in_slot)).into()),
                    ("hold", control.hold.into()),
                    ("takeover", takeovers.get(number.as_str()).copied().unwrap_or(false).into()),
                    ("anytime", anytime.into()),
                    ("anytime_own", control.anytime.map_or(Value::Null, Value::from)),
                    ("now", current.map_or(Value::Null, |p| programme_json(p, in_slot))),
                    ("next_live", next_live.map_or(Value::Null, |p| programme_json(p, true))),
                    ("input", control.input.as_deref().map_or(Value::Null, Value::from)),
                    ("inputs", Value::Array(self.inputs_of(number, ingest))),
                    ("layers", Value::Array(self.layers_of(number))),
                    (
                        "window",
                        windows::current_or_next(&settings.windows, number, now).map_or(Value::Null, |w| {
                            let mut v = w.to_value(Some(now));
                            if let Value::Object(m) = &mut v {
                                m.push(("held".into(), active.get(number.as_str()).is_some_and(|a| a.id == w.id && a.held).into()));
                            }
                            v
                        }),
                    ),
                    (
                        "windows",
                        Value::Array(windows::of_channel(&settings.windows, number).into_iter().map(|w| w.to_value(Some(now))).collect()),
                    ),
                ])
            })
            .collect();
        let events = ingest
            .events()
            .into_iter()
            .take(40)
            .map(|(at, channel, text)| json::object([("at", (at as f64).into()), ("channel", channel.into()), ("text", text.into())]));
        json::object([
            ("version", env!("CARGO_PKG_VERSION").into()),
            ("features", Value::Array(self.features())),
            ("now", (now as f64).into()),
            ("ingest", ingest.enabled().into()),
            ("anytime", self.anytime.into()),
            ("etv", self.etv_json(&cache)),
            ("settings", self.settings_json()),
            ("channels", Value::Array(channels)),
            ("guide", Value::Object(guide_by_channel)),
            ("events", Value::Array(events.collect())),
        ])
    }

    /// `/api/live/shows`.
    fn shows_state(&self) -> Value {
        let now = crate::time::now_ms();
        let (shows, error) = match self.shows() {
            Ok(shows) => (shows, None),
            Err(e) => (Vec::new(), Some(e.to_string())),
        };
        let folder = live_shows::folder(&self.etv_config);
        let library = lock(&self.settings).library;
        let cache = lock(&self.cache);
        let items = shows.iter().map(|show| {
            let known = resolve_collection(cache.collections.as_deref(), show);
            let collection = match (&cache.collections, known) {
                (_, None) => Value::Bool(false),
                (Some(list), Some(id)) => list.iter().any(|c| c.id == id).into(),
                (None, Some(_)) => Value::Null,
            };
            let airings: Vec<&Programme> =
                cache.guide.iter().filter(|p| p.channel == show.channel && p.title == show.title && p.stop_ms > now).collect();
            json::object([
                ("id", live_shows::id(show).into()),
                ("channel", show.channel.as_str().into()),
                ("title", show.title.as_str().into()),
                ("duration", live_shows::clock(show.seconds).into()),
                ("plot", show.plot.as_str().into()),
                ("content_rating", show.rating.as_str().into()),
                ("file", format!("vizrs-live/{}", live_shows::file_name(show)).into()),
                ("file_ok", (self.etv_config.is_empty() || folder.join(live_shows::file_name(show)).exists()).into()),
                ("collection", collection),
                ("collection_id", known.map_or(Value::Null, Value::from)),
                ("collection_name", etv_api::collection_name(&show.title).into()),
                ("collection_query", library.map_or(Value::Null, |l| etv_api::show_query(l, &show.title).into())),
                ("next", airings.first().map_or(Value::Null, |p| programme_json(p, true))),
                ("airings", (airings.len() as u64).into()),
            ])
        });
        let channels = cache.channels.iter().map(|(n, name)| json::object([("number", n.as_str().into()), ("name", name.as_str().into())]));
        json::object([
            ("shows", Value::Array(items.collect())),
            ("error", error.map_or(Value::Null, Value::from)),
            ("guide_known", (!cache.guide.is_empty()).into()),
            ("channels", Value::Array(channels.collect())),
            ("etv", self.etv_json(&cache)),
            ("settings", self.settings_json()),
            ("max", (live_shows::MAX_SHOWS as u64).into()),
        ])
    }

    fn put_settings(&self, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        let mut settings = lock(&self.settings).clone();
        match body.get("library") {
            None => {}
            Some(Value::Null) => settings.library = None,
            Some(Value::Number(n)) if *n >= 1.0 && *n < 1e9 && n.fract() == 0.0 => settings.library = Some(*n as u64),
            Some(_) => return fail(stream, 400, "biblioteka: numer ID biblioteki ErsatzTV"),
        }
        if let Err(e) = self.save_settings(&settings) {
            return fail(stream, 500, &format!("zapis ustawień: {e}"));
        }
        *lock(&self.settings) = settings.clone();
        let library = settings.library.map_or("brak".into(), |l| l.to_string());
        self.record(ingest, who, "", &format!("ustawienia: biblioteka {library}"));
        reply(stream, 200, &self.settings_json())
    }

    fn set_channel(&self, channel: &str, ingest: &Ingest, change: impl FnOnce(&mut ChannelControl)) -> io::Result<ChannelControl> {
        let mut settings = lock(&self.settings);
        let mut control = settings.channels.get(channel).cloned().unwrap_or_default();
        change(&mut control);
        let mut next = settings.clone();
        if control == ChannelControl::default() {
            next.channels.remove(channel);
        } else {
            next.channels.insert(channel.to_owned(), control.clone());
        }
        // The decision takes effect even when the disk fails; it is only not kept.
        ingest.set_control(channel, self.effective(channel, &control));
        *settings = next.clone();
        drop(settings);
        self.save_settings(&next)?;
        Ok(control)
    }

    /// What the channel takes: the operator's decision, or within an emergency
    /// live window `anytime`, no hold (unless held in the window) and the window's input.
    fn effective(&self, channel: &str, stored: &ChannelControl) -> ChannelControl {
        match lock(&self.active).get(channel) {
            Some(a) => ChannelControl { hold: a.held, anytime: Some(true), input: a.input.clone().or_else(|| stored.input.clone()) },
            None => stored.clone(),
        }
    }

    /// Pushes what the channel takes now to the ingest.
    fn apply(&self, channel: &str, ingest: &Ingest) {
        let stored = lock(&self.settings).channels.get(channel).cloned().unwrap_or_default();
        ingest.set_control(channel, self.effective(channel, &stored));
    }

    /// A hold within the channel's active window; false = no window on now.
    fn window_hold(&self, channel: &str, hold: bool, ingest: &Ingest) -> bool {
        match lock(&self.active).get_mut(channel) {
            Some(a) => a.held = hold,
            None => return false,
        }
        self.apply(channel, ingest);
        true
    }

    /// The title of the channel's emergency live window on air now (`/ingest/state`).
    pub fn window_title(&self, channel: &str) -> Option<String> {
        lock(&self.active).get(channel).map(|a| a.title.clone())
    }

    /// Starts and ends the emergency live windows (every second, src/server.rs):
    /// windows over go away from `control.json`; a channel whose window begins
    /// takes it over, one whose window ended is back to the operator's decision.
    pub fn tick_windows(&self, ingest: &Ingest) {
        let now = crate::time::now_ms();
        let on_now: BTreeMap<String, Window> = {
            let mut settings = lock(&self.settings);
            let before = settings.windows.len();
            settings.windows.retain(|w| w.kept(now));
            if settings.windows.len() != before {
                let next = settings.clone();
                drop(settings);
                if let Err(e) = self.save_settings(&next) {
                    crate::warn!("panel settings: {e}");
                }
                settings = lock(&self.settings);
            }
            settings.windows.iter().filter(|w| w.active(now)).map(|w| (w.channel.clone(), w.clone())).collect()
        };
        let (ended, began) = {
            let mut active = lock(&self.active);
            let ended: Vec<(String, Active)> = active
                .iter()
                .filter(|(channel, a)| on_now.get(channel.as_str()).is_none_or(|w| w.id != a.id))
                .map(|(c, a)| (c.clone(), a.clone()))
                .collect();
            for (channel, _) in &ended {
                active.remove(channel);
            }
            let began: Vec<Window> = on_now.values().filter(|w| !active.contains_key(&w.channel)).cloned().collect();
            for w in &began {
                active.insert(w.channel.clone(), Active { id: w.id.clone(), title: w.title.clone(), input: w.input.clone(), held: false });
            }
            (ended, began)
        };
        for (channel, a) in ended {
            self.apply(&channel, ingest);
            crate::asrun::log(&self.etv_config, &channel, &crate::asrun::Entry::of(crate::asrun::WINDOW_END).title(&a.title));
            self.record(
                ingest,
                "CG Playout",
                &channel,
                &format!("okno nagłej emisji „{}” zakończone – kanał wraca do stanu sprzed okna", a.title),
            );
        }
        for w in began {
            self.apply(&w.channel, ingest);
            crate::asrun::log(
                &self.etv_config,
                &w.channel,
                &crate::asrun::Entry::of(crate::asrun::WINDOW_START).title(&w.title).operator(&w.created_by),
            );
            self.record(ingest, "CG Playout", &w.channel, &format!("okno nagłej emisji „{}” – studio przejmuje antenę", w.title));
        }
    }

    /// `POST /api/live/channels/<n>/windows`.
    fn add_window(&self, channel: &str, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        let now = crate::time::now_ms();
        let (window, next) = {
            let mut settings = lock(&self.settings);
            let window = match windows::new_window(body, channel, windows::new_id(now), who, now, &settings.windows, |id| {
                self.has_input(channel, id)
            }) {
                Ok(w) => w,
                Err(e) => return fail(stream, 400, &e),
            };
            settings.windows.push(window.clone());
            (window, settings.clone())
        };
        let saved = self.save_settings(&next);
        self.record(
            ingest,
            who,
            channel,
            &format!(
                "okno nagłej emisji „{}” zaplanowane: {} – {} UTC ({})",
                window.title,
                crate::time::iso_time(window.start_ms),
                crate::time::iso_time(window.end_ms),
                if window.under == windows::Under::Keep { "zachowaj odcinek" } else { "zastąp" }
            ),
        );
        self.tick_windows(ingest);
        match saved {
            Ok(()) => reply(stream, 201, &json::object([("window", window.to_value(Some(now)))])),
            Err(e) => fail(stream, 500, &format!("okno działa, ale nie zapisało się na dysku (zniknie po restarcie): {e}")),
        }
    }

    /// `DELETE /api/live/channels/<n>/windows/<id>`.
    fn delete_window(&self, channel: &str, id: &str, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        let (gone, next) = {
            let mut settings = lock(&self.settings);
            let Some(at) = settings.windows.iter().position(|w| w.id == id && w.channel == channel) else {
                return fail(stream, 404, "nie ma takiego okna (już minęło?)");
            };
            let gone = settings.windows.remove(at);
            (gone, settings.clone())
        };
        let saved = self.save_settings(&next);
        self.record(ingest, who, channel, &format!("okno nagłej emisji „{}” usunięte", gone.title));
        self.tick_windows(ingest);
        match saved {
            Ok(()) => reply(stream, 200, &json::object([("ok", true.into())])),
            Err(e) => fail(stream, 500, &format!("okno usunięte, ale zmiana nie zapisała się na dysku: {e}")),
        }
    }

    fn valid_channel(channel: &str) -> bool {
        !channel.is_empty() && channel.len() <= 20 && channel.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
    }

    fn hold(&self, channel: &str, hold: bool, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        crate::asrun::log(
            &self.etv_config,
            channel,
            &crate::asrun::Entry::of(if hold { crate::asrun::HOLD } else { crate::asrun::RELEASE }).operator(who),
        );
        if !Self::valid_channel(channel) {
            return fail(stream, 400, "kanał?");
        }
        // Within an emergency live window a hold is the window's: after it the decision from before is back.
        if self.window_hold(channel, hold, ingest) {
            let text = if hold {
                "studio wstrzymane w oknie nagłej emisji (ZDEJMIJ)"
            } else {
                "studio wpuszczone w oknie nagłej emisji (WPUŚĆ)"
            };
            self.record(ingest, who, channel, text);
            return reply(stream, 200, &json::object([("hold", hold.into()), ("window", true.into())]));
        }
        let saved = self.set_channel(channel, ingest, |c| c.hold = hold);
        self.record(ingest, who, channel, if hold { "studio wstrzymane (ZDEJMIJ)" } else { "studio wpuszczone (WPUŚĆ)" });
        match saved {
            Ok(_) => reply(stream, 200, &json::object([("hold", hold.into())])),
            Err(e) => fail(stream, 500, &format!("decyzja działa, ale nie zapisała się na dysku: {e}")),
        }
    }

    fn put_channel(&self, channel: &str, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        if !Self::valid_channel(channel) {
            return fail(stream, 400, "kanał?");
        }
        if body.get("anytime").is_none() && body.get("input").is_some() {
            return self.choose_input(channel, body.get("input"), stream, ingest, who);
        }
        let anytime = match body.get("anytime") {
            Some(Value::Bool(b)) => Some(*b),
            Some(Value::Null) => None,
            _ => return fail(stream, 400, "anytime: true, false albo null"),
        };
        if body.get("input").is_some() {
            return fail(stream, 400, "anytime i input osobno");
        }
        let saved = self.set_channel(channel, ingest, |c| c.anytime = anytime);
        let text = match anytime {
            Some(true) => "studio także poza audycjami",
            Some(false) => "studio tylko w audycjach na żywo",
            None => "poza audycjami: jak w konfiguracji",
        };
        self.record(ingest, who, channel, text);
        match saved {
            Ok(_) => reply(stream, 200, &json::object([("anytime", ingest.anytime_of(channel).into())])),
            Err(e) => fail(stream, 500, &format!("decyzja działa, ale nie zapisała się na dysku: {e}")),
        }
    }

    /// `PUT /api/live/channels/<n>` `{"input": id|null}`: the input the channel takes (null = automatic).
    fn choose_input(&self, channel: &str, input: Option<&Value>, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        let input = match input {
            Some(Value::Null) => None,
            Some(Value::String(id)) if self.has_input(channel, id) => Some(id.clone()),
            Some(Value::String(_)) => return fail(stream, 400, "kanał nie ma takiego wejścia (lista wejść się zmieniła?)"),
            _ => return fail(stream, 400, "input: id wejścia albo null"),
        };
        let text = match &input {
            None => "wejście: automatycznie (pierwsze z sygnałem)".to_owned(),
            Some(id) => {
                let listeners = lock(&self.listeners);
                let label =
                    listeners.0.iter().find(|l| l.channel == channel && crate::listener::input_id(l) == *id).map(crate::listener::label);
                format!("wejście: {}", label.unwrap_or_default())
            }
        };
        let saved = self.set_channel(channel, ingest, |c| c.input = input.clone());
        crate::asrun::log(&self.etv_config, channel, &crate::asrun::Entry::of(crate::asrun::INPUT).operator(who).detail(&text));
        self.record(ingest, who, channel, &text);
        match saved {
            Ok(_) => reply(stream, 200, &json::object([("input", input.as_deref().map_or(Value::Null, Value::from))])),
            Err(e) => fail(stream, 500, &format!("decyzja działa, ale nie zapisała się na dysku: {e}")),
        }
    }

    /// Writes the list and its definitions.
    fn store(&self, shows: &[LiveShow]) -> io::Result<()> {
        live_shows::save(&self.etv_config, shows)?;
        live_shows::write(shows, &live_shows::folder(&self.etv_config), &crate::etv_sync::sidecar_origin(&self.etv_config)).map(drop)
    }

    /// The library scan, as a step.
    fn scan_step(&self) -> Step {
        match lock(&self.settings).library {
            None => Step { name: "scan", ok: false, detail: "ustaw ID biblioteki „Na żywo” w panelu".into() },
            Some(library) => Step::of("scan", self.etv.scan(library), |()| format!("skan biblioteki {library} zlecony")),
        }
    }

    /// Gives the programme its smart collection: the one it has (name and
    /// query brought in line), one of the same name, or a new one.
    fn ensure_collection(&self, show: &mut LiveShow) -> Step {
        let Some(library) = lock(&self.settings).library else {
            return Step { name: "collection", ok: false, detail: "bez ID biblioteki nie ma kolekcji".into() };
        };
        let name = etv_api::collection_name(&show.title);
        let query = etv_api::show_query(library, &show.title);
        let result = (|| {
            let existing = self.etv.collections()?;
            let own =
                show.collection.and_then(|id| existing.iter().find(|c| c.id == id)).or_else(|| existing.iter().find(|c| c.name == name));
            match own {
                Some(c) if c.name == name && c.query == query => Ok(c.id),
                Some(c) => self.etv.update_collection(c.id, &name, &query).map(|()| c.id),
                None => self.etv.create_collection(&name, &query),
            }
        })();
        if let Ok(id) = result {
            show.collection = Some(id);
        }
        Step::of("collection", result, |id| format!("{name} (ID {id})"))
    }

    /// What VizRS Live needs for the steps in ErsatzTV it makes itself (K28): the library to
    /// scan, the collection's name and query, the collection the sidecar knows (checked by
    /// the panel against ErsatzTV) and whether another programme shares it (then it stays).
    fn panel_etv(&self, show: &LiveShow, collection: Option<u64>, shared: bool) -> Value {
        let library = lock(&self.settings).library;
        json::object([
            ("library", library.map_or(Value::Null, Value::from)),
            ("collection_name", etv_api::collection_name(&show.title).into()),
            ("collection_query", library.map_or(Value::Null, |l| etv_api::show_query(l, &show.title).into())),
            ("collection_id", collection.map_or(Value::Null, Value::from)),
            ("shared", shared.into()),
        ])
    }

    /// The reply when VizRS Live makes the steps in ErsatzTV: only the file step is done.
    fn done_for_panel(&self, stream: &mut TcpStream, show: &LiveShow, steps: &[Step], etv: Value, keep: bool) -> io::Result<()> {
        let show_json = keep.then(|| {
            json::object([
                ("id", live_shows::id(show).into()),
                ("channel", show.channel.as_str().into()),
                ("title", show.title.as_str().into()),
                ("collection_name", etv_api::collection_name(&show.title).into()),
            ])
        });
        reply(stream, 200, &json::object([("show", show_json.unwrap_or(Value::Null)), ("steps", Step::json(steps)), ("etv", etv)]))
    }

    fn known_collection(&self, show: &LiveShow) -> Option<u64> {
        resolve_collection(lock(&self.cache).collections.as_deref(), show)
    }

    fn done(&self, stream: &mut TcpStream, show: Option<&LiveShow>, steps: &[Step]) -> io::Result<()> {
        // The table shows what ErsatzTV has now.
        self.refresh();
        let show = show.map_or(Value::Null, |s| {
            json::object([
                ("id", live_shows::id(s).into()),
                ("channel", s.channel.as_str().into()),
                ("title", s.title.as_str().into()),
                ("collection_name", etv_api::collection_name(&s.title).into()),
            ])
        });
        reply(stream, 200, &json::object([("show", show), ("steps", Step::json(steps))]))
    }

    fn needs_store(&self, stream: &mut TcpStream) -> Option<io::Result<()>> {
        self.etv_config.is_empty().then(|| fail(stream, 409, "sidecar bez etv_config: audycji nie ma gdzie zapisać"))
    }

    fn create(&self, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        if let Some(done) = self.needs_store(stream) {
            return done;
        }
        let (mut show, panel) = match show_of(body, "").and_then(|show| Ok((show, panel_steps(body)?))) {
            Ok(both) => both,
            Err(e) => return fail(stream, 400, &e),
        };
        show.file = live_shows::id(&show);
        let mut steps = Vec::new();
        {
            let _store = live_shows::lock();
            let mut shows = match self.shows() {
                Ok(shows) => shows,
                Err(e) => return fail(stream, 500, &e.to_string()),
            };
            if shows.len() >= live_shows::MAX_SHOWS {
                return fail(stream, 409, &format!("najwyżej {} audycji", live_shows::MAX_SHOWS));
            }
            if shows.iter().any(|s| live_shows::id(s) == show.file) {
                return fail(stream, 409, "taka audycja na tym kanale już jest (ten sam plik)");
            }
            shows.push(show.clone());
            if let Err(e) = self.store(&shows) {
                return fail(stream, 500, &format!("zapis audycji: {e}"));
            }
        }
        steps.push(Step { name: "file", ok: true, detail: format!("vizrs-live/{}", live_shows::file_name(&show)) });
        self.record(ingest, who, &show.channel, &format!("dodana audycja „{}”", show.title));
        if panel {
            let etv = self.panel_etv(&show, self.known_collection(&show), false);
            return self.done_for_panel(stream, &show, &steps, etv, true);
        }
        steps.push(self.scan_step());
        steps.push(self.ensure_collection(&mut show));
        self.remember_collection(&show);
        self.done(stream, Some(&show), &steps)
    }

    /// Keeps the collection id of a programme in `shows.json`.
    fn remember_collection(&self, show: &LiveShow) {
        let _store = live_shows::lock();
        let Ok(mut shows) = self.shows() else { return };
        let id = live_shows::id(show);
        let mut changed = false;
        for s in shows.iter_mut().filter(|s| live_shows::id(s) == id && s.collection != show.collection) {
            s.collection = show.collection;
            changed = true;
        }
        if changed {
            if let Err(e) = live_shows::save(&self.etv_config, &shows) {
                crate::warn!("live programmes: {e}");
            }
        }
    }

    fn update(&self, id: &str, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        if let Some(done) = self.needs_store(stream) {
            return done;
        }
        let panel = match panel_steps(body) {
            Ok(panel) => panel,
            Err(e) => return fail(stream, 400, &e),
        };
        let mut steps = Vec::new();
        let show = {
            let _store = live_shows::lock();
            let mut shows = match self.shows() {
                Ok(shows) => shows,
                Err(e) => return fail(stream, 500, &e.to_string()),
            };
            let Some(old) = shows.iter_mut().find(|s| live_shows::id(s) == id) else {
                return fail(stream, 404, "nie ma takiej audycji");
            };
            // The file stays: ErsatzTV keeps the item and the schedule items that use it.
            let mut show = match show_of(body, &old.file) {
                Ok(show) => show,
                Err(e) => return fail(stream, 400, &e),
            };
            show.collection = old.collection;
            *old = show.clone();
            if let Err(e) = self.store(&shows) {
                return fail(stream, 500, &format!("zapis audycji: {e}"));
            }
            show
        };
        steps.push(Step { name: "file", ok: true, detail: format!("vizrs-live/{}", live_shows::file_name(&show)) });
        self.record(ingest, who, &show.channel, &format!("zmieniona audycja „{}”", show.title));
        if panel {
            let etv = self.panel_etv(&show, self.known_collection(&show), false);
            return self.done_for_panel(stream, &show, &steps, etv, true);
        }
        steps.push(self.scan_step());
        let mut show = show;
        steps.push(self.ensure_collection(&mut show));
        self.remember_collection(&show);
        self.done(stream, Some(&show), &steps)
    }

    fn delete(&self, id: &str, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        if let Some(done) = self.needs_store(stream) {
            return done;
        }
        let panel = match panel_steps(body) {
            Ok(panel) => panel,
            Err(e) => return fail(stream, 400, &e),
        };
        let mut steps = Vec::new();
        let shared;
        let show = {
            let _store = live_shows::lock();
            let mut shows = match self.shows() {
                Ok(shows) => shows,
                Err(e) => return fail(stream, 500, &e.to_string()),
            };
            let Some(at) = shows.iter().position(|s| live_shows::id(s) == id) else {
                return fail(stream, 404, "nie ma takiej audycji");
            };
            let show = shows.remove(at);
            // Programmes of one title (on other channels) share the collection: it stays for them.
            shared = shows.iter().any(|s| etv_api::collection_name(&s.title) == etv_api::collection_name(&show.title));
            if let Err(e) = live_shows::save(&self.etv_config, &shows) {
                return fail(stream, 500, &format!("zapis audycji: {e}"));
            }
            let path = live_shows::folder(&self.etv_config).join(live_shows::file_name(&show));
            steps.push(Step::of(
                "file",
                fs::remove_file(&path).or_else(|e| if e.kind() == io::ErrorKind::NotFound { Ok(()) } else { Err(e) }),
                |()| format!("vizrs-live/{} usunięty", live_shows::file_name(&show)),
            ));
            show
        };
        self.record(ingest, who, &show.channel, &format!("usunięta audycja „{}”", show.title));
        if panel {
            let collection = if shared { None } else { self.known_collection(&show) };
            let etv = self.panel_etv(&show, collection, shared);
            return self.done_for_panel(stream, &show, &steps, etv, false);
        }
        steps.push(self.scan_step());
        match show.collection {
            Some(_) if shared => steps.push(Step {
                name: "collection",
                ok: true,
                detail: format!("{} zostaje: ma ją inna audycja o tym tytule", etv_api::collection_name(&show.title)),
            }),
            Some(collection) => {
                steps.push(Step::of("collection", self.etv.delete_collection(collection), |()| format!("kolekcja {collection} usunięta")))
            }
            None => {}
        }
        self.done(stream, None, &steps)
    }

    fn scan(&self, body: &Value, stream: &mut TcpStream, ingest: &Ingest, who: &str) -> io::Result<()> {
        match panel_steps(body) {
            Ok(true) => return self.read_collections(stream),
            Ok(false) => {}
            Err(e) => return fail(stream, 400, &e),
        }
        let mut steps = vec![self.scan_step()];
        let shows = self.shows().unwrap_or_default();
        if lock(&self.settings).library.is_some() {
            for mut show in shows {
                let step = self.ensure_collection(&mut show);
                if show.collection.is_some() {
                    self.remember_collection(&show);
                }
                steps.push(step);
            }
        }
        self.record(ingest, who, "", "odświeżenie audycji w ErsatzTV (skan, kolekcje)");
        self.done(stream, None, &steps)
    }

    /// `POST /api/live/shows/scan` `{"etv_steps": "panel"}` (K28): after VizRS Live made the
    /// collections through its bridge, ErsatzTV is read again (nothing written there) and the
    /// programmes keep the ids of their collections, found by name, in `shows.json`.
    fn read_collections(&self, stream: &mut TcpStream) -> io::Result<()> {
        self.refresh();
        let (collections, error) = {
            let cache = lock(&self.cache);
            (cache.collections.clone(), cache.error.clone())
        };
        let Some(list) = collections else {
            let why = if self.etv.configured() { error.unwrap_or_default() } else { "CG Playout bez VIZRS_ETV_URL".into() };
            let steps = [Step { name: "collection", ok: false, detail: format!("kolekcji nie da się odczytać z ErsatzTV: {why}") }];
            return reply(stream, 200, &json::object([("show", Value::Null), ("steps", Step::json(&steps))]));
        };
        let mut steps = Vec::new();
        {
            let _store = live_shows::lock();
            let mut shows = match self.shows() {
                Ok(shows) => shows,
                Err(e) => return fail(stream, 500, &e.to_string()),
            };
            let mut changed = false;
            for show in shows.iter_mut() {
                let name = etv_api::collection_name(&show.title);
                let found = show
                    .collection
                    .filter(|id| list.iter().any(|c| c.id == *id && c.name == name))
                    .or_else(|| list.iter().find(|c| c.name == name).map(|c| c.id));
                if show.collection != found {
                    show.collection = found;
                    changed = true;
                }
                steps.push(match found {
                    Some(id) => Step { name: "collection", ok: true, detail: format!("{name} (ID {id})") },
                    None => Step { name: "collection", ok: false, detail: format!("{name}: brak w ErsatzTV") },
                });
            }
            if changed && !self.etv_config.is_empty() {
                if let Err(e) = live_shows::save(&self.etv_config, &shows) {
                    crate::warn!("live programmes: {e}");
                }
            }
        }
        reply(stream, 200, &json::object([("show", Value::Null), ("steps", Step::json(&steps))]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(headers: &[(&str, &str)]) -> Request {
        Request {
            method: "POST".into(),
            path: "/api/live/shows".into(),
            query: Vec::new(),
            headers: headers.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect(),
            body: Vec::new(),
            http10: false,
        }
    }

    #[test]
    fn requests_from_other_sites_are_refused() {
        assert!(same_site(&request(&[("Host", "cg:7700")])));
        assert!(same_site(&request(&[("Host", "cg:7700"), ("Origin", "http://cg:7700"), ("Sec-Fetch-Site", "same-origin")])));
        assert!(!same_site(&request(&[("Host", "cg:7700"), ("Origin", "http://evil.example")])));
        assert!(!same_site(&request(&[("Host", "cg:7700"), ("Sec-Fetch-Site", "cross-site")])));
        assert!(!same_site(&request(&[("Host", "cg:7700"), ("Origin", "null")])));
    }

    #[test]
    fn who_makes_the_steps_in_ersatztv() {
        let body = |text: &str| json::parse(text).unwrap();
        assert_eq!(panel_steps(&body("{}")), Ok(false), "an older VizRS Live sends nothing");
        assert_eq!(panel_steps(&body(r#"{"etv_steps":null}"#)), Ok(false));
        assert_eq!(panel_steps(&body(r#"{"etv_steps":"cg"}"#)), Ok(false));
        assert_eq!(panel_steps(&body(r#"{"etv_steps":"panel"}"#)), Ok(true));
        assert!(panel_steps(&body(r#"{"etv_steps":"PANEL"}"#)).is_err());
        assert!(panel_steps(&body(r#"{"etv_steps":true}"#)).is_err());
    }

    #[test]
    fn collections_of_programmes() {
        let show = |collection| LiveShow {
            channel: "4".into(),
            title: "Rozmowa".into(),
            seconds: 60.0,
            plot: String::new(),
            rating: String::new(),
            file: String::new(),
            collection,
        };
        let c = |id, name: &str| Collection { id, name: name.into(), query: String::new() };
        let list = [c(3, "LIVE · Inna"), c(5, "LIVE · Rozmowa")];
        assert_eq!(resolve_collection(Some(&list), &show(Some(3))), Some(3), "the kept one first");
        assert_eq!(resolve_collection(Some(&list), &show(None)), Some(5), "one VizRS Live made, by name");
        assert_eq!(resolve_collection(Some(&list), &show(Some(9))), Some(5));
        assert_eq!(resolve_collection(Some(&[]), &show(Some(9))), Some(9), "gone: the kept id, shown as missing");
        assert_eq!(resolve_collection(None, &show(Some(9))), Some(9), "ErsatzTV not read yet");
    }

    #[test]
    fn operators() {
        let r = request(&[("X-Operator", " MCR 1\u{7} ")]);
        assert_eq!(operator(&r), "MCR 1");
        assert_eq!(operator(&request(&[])), "operator");
    }

    #[test]
    fn inputs_round_trip() {
        let (list, _) = crate::listener::parse_listeners("1=rtmp://0.0.0.0:1936/live/a; 2=srt://0.0.0.0:9000?passphrase=0123456789");
        let none = InputGraphics::new();
        let no_marks = InputWatermarks::new();
        assert_eq!(inputs_from_json(&inputs_to_json(&list, &none, &no_marks)).unwrap(), (list.clone(), none.clone(), no_marks.clone()));
        assert!(!inputs_to_json(&list, &none, &no_marks).contains("on_live"), "an older reader sees the same file");
        assert!(!inputs_to_json(&list, &none, &no_marks).contains("live_watermark"));
        let mut own = InputGraphics::new();
        own.insert("2=srt://0.0.0.0:9000?passphrase=0123456789".into(), "TAKE 7510".into());
        own.insert("3=rtmp://0.0.0.0:1937/live/gone".into(), "TAKE 1".into());
        let mut marks = InputWatermarks::new();
        marks.insert("1=rtmp://0.0.0.0:1936/live/a".into(), "3,5".into());
        marks.insert("3=rtmp://0.0.0.0:1937/live/gone".into(), "4".into());
        let (back, graphics, back_marks) = inputs_from_json(&inputs_to_json(&list, &own, &marks)).unwrap();
        assert_eq!(back, list);
        assert_eq!(back_marks.into_iter().collect::<Vec<_>>(), [("1=rtmp://0.0.0.0:1936/live/a".to_owned(), "3,5".to_owned())]);
        // Graphics of an input not on the list are left out.
        assert_eq!(
            graphics.into_iter().collect::<Vec<_>>(),
            [("2=srt://0.0.0.0:9000?passphrase=0123456789".to_owned(), "TAKE 7510".to_owned())]
        );
        assert_eq!(inputs_from_json(r#"{"listeners":""}"#).unwrap(), (vec![], none, no_marks));
        assert!(inputs_from_json(r#"{"listeners":"1=ftp://x"}"#).is_err());
    }

    #[test]
    fn settings_round_trip() {
        let mut settings = Settings {
            library: Some(7),
            channels: BTreeMap::new(),
            graphics_off: true,
            graphics_off_since: Some(1_700_000_000_000),
            windows: Vec::new(),
        };
        settings.channels.insert("4".into(), ChannelControl { hold: true, anytime: Some(false), input: None });
        settings.channels.insert("5".into(), ChannelControl { hold: false, anytime: None, input: Some("00112233aabbccdd".into()) });
        assert_eq!(Settings::from_json(&settings.to_json()).unwrap(), settings);
        assert_eq!(Settings::from_json("{}").unwrap(), Settings::default());
    }

    fn window(channel: &str, start_ms: i64, end_ms: i64) -> Window {
        Window {
            id: windows::new_id(start_ms),
            channel: channel.into(),
            start_ms,
            end_ms,
            input: None,
            title: "Debata".into(),
            under: windows::Under::Replace,
            created_by: "jan".into(),
            keep: None,
        }
    }

    #[test]
    fn windows_survive_a_restart() {
        let now = crate::time::now_ms();
        let settings = Settings { windows: vec![window("1", now + 60_000, now + 120_000)], ..Settings::default() };
        assert_eq!(Settings::from_json(&settings.to_json()).unwrap(), settings);
    }

    #[test]
    fn an_emergency_window_takes_the_channel_and_gives_it_back() {
        let config = Config::default();
        let ingest = Ingest::new("", false);
        let panel = Panel::new(&config, &ingest, Arc::new(crate::graphics::Store::new(&config)));
        // Held by the operator before the window, input chosen.
        panel.set_channel("1", &ingest, |c| c.hold = true).unwrap();
        let now = crate::time::now_ms();
        lock(&panel.settings).windows.push(window("1", now - 1_000, now + 60_000));
        lock(&panel.settings).windows.push(window("1", now + 120_000, now + 180_000));
        panel.tick_windows(&ingest);
        let c = ingest.control("1");
        assert!(!c.hold && c.anytime == Some(true), "in the window: anytime, no hold ({c:?})");
        assert!(ingest.anytime_of("1"));
        assert_eq!(panel.window_title("1").as_deref(), Some("Debata"));
        assert!(panel.window_title("2").is_none());
        // An explicit hold within the window keeps the studio off, and is the window's only.
        assert!(panel.window_hold("1", true, &ingest));
        assert!(ingest.control("1").hold);
        assert!(!panel.window_hold("2", true, &ingest), "no window on channel 2");
        // A change of the operator's decision within the window is kept for after it.
        panel.set_channel("1", &ingest, |c| c.anytime = Some(false)).unwrap();
        assert_eq!(ingest.control("1").anytime, Some(true));
        // The window is over: gone, the decision from before (and the change) is back.
        lock(&panel.settings).windows[0].end_ms = now - 1;
        panel.tick_windows(&ingest);
        assert_eq!(lock(&panel.settings).windows.len(), 1, "the window over is gone, the next stays");
        let c = ingest.control("1");
        assert!(c.hold && c.anytime == Some(false), "back to the decision from before ({c:?})");
        assert!(panel.window_title("1").is_none());
    }

    #[test]
    fn shows_from_the_panel() {
        let body = json::parse(
            r#"{"channel":4,"title":" Rozmowa dnia ","duration":"00:45:00","plot":"Gość\r\nw studiu","content_rating":" 12 "}"#,
        )
        .unwrap();
        let show = show_of(&body, "").unwrap();
        assert_eq!(
            (show.channel.as_str(), show.title.as_str(), show.seconds, show.plot.as_str()),
            ("4", "Rozmowa dnia", 2700.0, "Gość\nw studiu")
        );
        assert_eq!(show.rating, "12");
        assert!(show_of(&json::parse(r#"{"channel":"4","title":"X","duration":"25:00:00"}"#).unwrap(), "").is_err());
        assert!(show_of(&json::parse(r#"{"channel":"4","title":["X"],"duration":60}"#).unwrap(), "").is_err());
        let mut channels = vec!["10".to_owned(), "2".into(), "1.5".into(), "a".into()];
        sort_channels(&mut channels);
        assert_eq!(channels, ["1.5", "2", "10", "a"]);
    }
}
