// Atrapa mostu VizRS Bridge (bez Dockera i bez legacy) – do zrzutów UI i szybkiego sprawdzenia ekranów.
// Nie zastępuje stosu testowego (tests/stack.sh + e2e): dane są stałe, zapisy tylko w pamięci.
//
//   node tests/mock-bridge.cjs [port=18409] [token=test-token-0123456789]
//   LEGACY_SRC=<klon ErsatzTV/legacy> – metadane komend (parametry, wyliczenia) z rekordów MediatR jak /vizrs-bridge/commands;
//   bez niego – same nazwy z bridge/commands.txt (formularze bez list wyboru).
//   MOCK_CG=1 – atrapa VizRS CG Playout na porcie+1 (token test-cg-token-0123456789): stan z warstwami, TAKE/CONTINUE/OUT, dziennik emisji (K12–K17).
//   MOCK_HLS=1 – strumienie testowe kanałów 24–26 (ffmpeg: plansza testowa + ton, HLS) dla podglądu i mozaiki.
//   MOCK_NO_HW=1 – maszyna bez akceleracji sprzętowej (sonda Next: żadna akceleracja nie koduje) – ekran Profile kodowania bez karty.
// Panel: server/target/…/vizrs-live --bridge http://127.0.0.1:18409 --bridge-token <token> --web server/web
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.argv[2] || 18409);
const TOKEN = process.argv[3] || 'test-token-0123456789';
const ROOT = path.join(__dirname, '..');
const allowed = fs.readFileSync(path.join(ROOT, 'bridge/commands.txt'), 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

// ---------- metadane z rekordów legacy ----------
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!/^(bin|obj|\.git|node_modules)$/.test(e.name)) walk(p, out); } else if (e.name.endsWith('.cs')) out.push(p);
  }
  return out;
}
function splitTop(s) {
  const out = []; let d = 0, cur = '';
  for (const ch of s) {
    if ('<([{'.includes(ch)) d++;
    if ('>)]}'.includes(ch)) d--;
    if (ch === ',' && d === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}
const PRIM = { int: 'Int32', long: 'Int64', string: 'String', bool: 'Boolean', double: 'Double', float: 'Single', decimal: 'Decimal', 'byte[]': 'Byte[]' };
function typeName(t, enums) {
  t = t.trim();
  let m = t.match(/^Option<(.+)>$/);
  if (m) return typeName(m[1], enums) + '?';
  if (t.endsWith('?')) return typeName(t.slice(0, -1), enums) + '?';
  m = t.match(/^([A-Za-z]+)<(.+)>$/);
  if (m) return `${m[1]}<${splitTop(m[2]).map((x) => typeName(x, enums)).join(', ')}>`;
  return PRIM[t] || t;
}
function loadMeta() {
  const src = process.env.LEGACY_SRC;
  if (!src || !fs.existsSync(src)) return allowed.map((name) => ({ name, kind: /^(Get|Query|Search|Count)/.test(name) ? 'query' : 'command', parameters: [] }));
  const files = walk(src).filter((f) => !/Tests/.test(f));
  const enums = {}, records = {};
  for (const f of files) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/public enum (\w+)\s*(?::\s*\w+\s*)?\{([^}]*)\}/g)) {
      enums[m[1]] = m[2].replace(/\/\/[^\n]*/g, '').replace(/\[[^\]]*\]/g, '').split(',').map((x) => x.split('=')[0].trim()).filter((x) => /^\w+$/.test(x));
    }
    // rekordy z białej listy (także dziedziczące, np. CreateClassicPlayout : CreatePlayout)
    for (const m of s.matchAll(/public (?:sealed )?record (\w+)\s*(\(([^;{]*?)\))?\s*[:;{]/gs)) {
      if (allowed.includes(m[1]) && !records[m[1]]) records[m[1]] = { params: m[3] || '', query: /[\\/]Queries[\\/]/.test(f) };
    }
  }
  return allowed.filter((n) => records[n]).map((name) => {
    const r = records[name];
    const parameters = splitTop(r.params).map((p) => {
      p = p.replace(/\[[^\]]*\]/g, '').trim();
      const def = p.includes('=');
      const [decl] = p.split('=');
      const parts = decl.trim().split(/\s+/);
      const pname = parts.pop();
      const raw = parts.join(' ');
      const type = typeName(raw, enums);
      const base = raw.replace(/^Option<(.+)>$/, '$1').replace(/\?$/, '');
      return { name: pname, type, optional: def || type.endsWith('?'), values: enums[base] || null };
    }).filter((p) => p.name);
    return { name, kind: r.query ? 'query' : 'command', parameters };
  });
}
const META = loadMeta();
const KNOWN = new Set(META.map((m) => m.name));

// ---------- dane ----------
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const res = [
  { Id: 1, Name: '1920x1080', Width: 1920, Height: 1080, IsCustom: false },
  { Id: 2, Name: '1280x720', Width: 1280, Height: 720, IsCustom: false },
  { Id: 3, Name: '720x576', Width: 720, Height: 576, IsCustom: false },
  { Id: 9, Name: '1024x576', Width: 1024, Height: 576, IsCustom: true },
];
/** Klatkaż profili w moście (GET /framerates) – profil 2 ustawiony na 25. */
const FRAME_RATES = { 2: '25' };
const profile = (Id, Name, r, hw, extra = {}) => ({
  Id, Name, ThreadCount: 0, NormalizeAudio: true, NormalizeVideo: true, HardwareAcceleration: hw, VaapiDisplay: 'drm', VaapiDriver: 'Default', VaapiDevice: '',
  QsvExtraHardwareFrames: 64, Resolution: res[r], ScalingBehavior: 'ScaleAndPad', PadMode: 'Software', VideoFormat: 'H264', VideoProfile: 'high', VideoPreset: 'veryfast',
  AllowBFrames: false, BitDepth: 'EightBit', VideoBitrate: 4000, VideoBufferSize: 8000, TonemapAlgorithm: 'Linear', AudioFormat: 'Aac', AudioBitrate: 192, AudioBufferSize: 384,
  NormalizeLoudnessMode: 'LoudNorm', TargetLoudness: -23, AudioChannels: 2, AudioSampleRate: 48, NormalizeFramerate: false, NormalizeColors: true, DeinterlaceVideo: true, ...extra,
});
const DB = {
  resolutions: res,
  profiles: [profile(1, '1080p H.264 (NVENC)', 0, 'Nvenc'), profile(2, '720p H.264', 1, 'None', { VideoBitrate: 2500 }), profile(3, 'SD 576i VAAPI', 2, 'Vaapi', { VaapiDriver: 'iHD', VaapiDevice: '/dev/dri/renderD128' })],
  channels: [
    ['24', 'INFO24', 'Informacje', 1, 1], ['25', 'Muzyka VizRS', 'Muzyka', 2, 2], ['26', 'Kino Klasyka', 'Filmy', 2, 3], ['27', 'Sport Extra', 'Sport', 1, 4],
  ].map(([Number, Name, Group, FFmpegProfileId, Id]) => ({
    Id, Number, Name, Group, Categories: Group.toLowerCase(), FFmpegProfileId, SlugSeconds: null, Logo: { Path: '', ContentType: '' }, StreamSelectorMode: 'Default', StreamSelector: '',
    PreferredAudioLanguageCode: 'pol', PreferredAudioTitle: '', PlayoutSource: 'Generated', PlayoutMode: 'Continuous', MirrorSourceChannelId: null, PlayoutOffset: null, StreamingEngine: 'Next',
    NextEngineTextSubtitleMode: 'Burn', StreamingMode: 'HttpLiveStreamingSegmenter', WatermarkId: Id === 1 ? 1 : null, FallbackFillerId: 1, PlayoutCount: Id < 4 ? 1 : 0,
    PreferredSubtitleLanguageCode: 'pol', SubtitleMode: 'None', MusicVideoCreditsMode: 'None', MusicVideoCreditsTemplate: '', SongVideoMode: 'Default', TranscodeMode: 'OnDemand',
    IdleBehavior: 'StopOnDisconnect', IsEnabled: true, ShowInEpg: true,
  })),
  playouts: [
    { PlayoutId: 1, ScheduleKind: 'Classic', ChannelName: 'INFO24', ChannelNumber: '24', PlayoutMode: 'Continuous', ScheduleName: 'INFO24 – dzień', ScheduleFile: null, DbDailyRebuildTime: null, BuildStatus: { LastBuild: iso(now - 7200e3), Success: true, Message: '' } },
    { PlayoutId: 2, ScheduleKind: 'Block', ChannelName: 'Muzyka VizRS', ChannelNumber: '25', PlayoutMode: 'Continuous', ScheduleName: '', ScheduleFile: null, DbDailyRebuildTime: '04:00:00', BuildStatus: { LastBuild: iso(now - 7200e3), Success: true, Message: '' } },
    { PlayoutId: 3, ScheduleKind: 'Classic', ChannelName: 'Kino Klasyka', ChannelNumber: '26', PlayoutMode: 'Continuous', ScheduleName: 'Kino – wieczór', ScheduleFile: null, DbDailyRebuildTime: null, BuildStatus: { LastBuild: iso(now - 600e3), Success: false, Message: 'Collection "Westerny" is empty' } },
  ],
  watermarks: [{ Id: 1, Name: 'Logo INFO24', Image: '', ImageSource: 'ChannelLogo', Mode: 'Permanent', Location: 'TopRight', Size: 'Scaled', WidthPercent: 12, HorizontalMarginPercent: 4, VerticalMarginPercent: 5, FrequencyMinutes: 15, DurationSeconds: 15, Opacity: 90, PlaceWithinSourceContent: false, ZIndex: 0 }],
  fillers: [{ Id: 1, Name: 'Plansza zapasowa', FillerKind: 'Fallback', FillerMode: 'None' }, { Id: 2, Name: 'Zapowiedzi', FillerKind: 'MidRoll', FillerMode: 'Count' },
    { Id: 3, Name: 'Ogon – plansze INFO24', FillerKind: 'Tail', FillerMode: 'None' }],
};
const TITLES = {
  1: ['Serwis informacyjny', 'Pogoda', 'Rozmowa dnia', 'Serwis informacyjny', 'Magazyn regionalny', 'Pogoda', 'Gość VizRS', 'Serwis informacyjny'],
  2: ['Lista przebojów', 'Teledyski non-stop', 'Koncert w studiu', 'Nocne granie', 'Teledyski non-stop', 'Lista przebojów', 'Nowości', 'Teledyski non-stop'],
  3: ['Zapowiedzi', 'Rejs (1970)', 'Miś (1981)', 'Zapowiedzi', 'Seksmisja (1984)', 'Vabank (1981)', 'Zapowiedzi', 'Kingsajz (1987)'],
};
function items(pid, n = 8) {
  const titles = TITLES[pid] || [];
  const out = []; let t = now - 12 * 60000;
  for (let i = 0; i < n; i++) {
    const len = pid === 3 ? (i % 3 === 0 ? 3 : 95) : pid === 1 ? [30, 5, 25][i % 3] : 20;
    if (pid === 3 && i === 4) t += 7 * 60000; // dziura w ramówce (K9)
    out.push({ Title: titles[i % titles.length], Start: iso(t), Finish: iso(t + len * 60000), Duration: `${String(Math.floor(len / 60)).padStart(2, '0')}:${String(len % 60).padStart(2, '0')}:00`, SchedulingContext: '', FillerKind: titles[i % titles.length] === 'Zapowiedzi' ? 'PreRoll' : null });
    t += len * 60000;
  }
  return out;
}
const probe = {
  Capability: {
    accels: [
      { accel: 'cuda', configured: true, device: null, driver: null, status: 'Available', error: null, decode: [{ format: 'h264', pixel_formats: ['yuv420p'] }, { format: 'hevc', pixel_formats: ['yuv420p', 'yuv420p10le'] }], encode: [{ format: 'h264', bit_depths: [8] }, { format: 'hevc', bit_depths: [8, 10] }] },
      { accel: 'vaapi', configured: true, device: '/dev/dri/renderD128', driver: 'ihd', status: 'ProbeFailed', error: 'vaInitialize failed with error code -1', decode: [], encode: [] },
      { accel: 'qsv', configured: false, device: null, driver: null, status: 'Skipped', error: null, decode: [], encode: [] },
    ],
    ffmpeg: { hwaccels: ['cuda', 'vaapi', 'qsv'], path: '/usr/local/bin/ffmpeg', version: '7.1.1' },
  },
  Json: '{}', FFmpegPath: '/usr/local/bin/ffmpeg', ProbedAt: iso(now - 3600e3),
};
if (process.env.MOCK_NO_HW) for (const a of probe.Capability.accels) Object.assign(a, { status: a.configured ? 'ProbeFailed' : 'Skipped', error: a.configured ? 'no device' : null, decode: [], encode: [] });
const VIDEOS = ['Serwis 06:00', 'Serwis 12:00', 'Pogoda', 'Pogoda', 'Rozmowa dnia', 'Magazyn regionalny', 'Gość VizRS'].map((Title, i) => ({ MediaItemId: 200 + i, Title, Subtitle: `/media/info24/${Title.toLowerCase().replace(/\W+/g, '-')}${i === 3 ? '-weekend' : ''}.mp4`, SortTitle: Title, Poster: '', State: 'Normal' }));
const SCHEDULES = [
  { Id: 1, Name: 'INFO24 – dzień', items: [
    { Index: 1, StartType: 'Fixed', StartTime: '06:00:00', FixedStartTimeBehavior: null, PlayoutMode: 'Flood', CollectionType: 'SmartCollection', SmartCollectionId: 2, PlaybackOrder: 'Chronological', MultipleCount: '1' },
    { Index: 2, StartType: 'Fixed', StartTime: '18:00:00', FixedStartTimeBehavior: null, PlayoutMode: 'Flood', CollectionType: 'SmartCollection', SmartCollectionId: 2, PlaybackOrder: 'Shuffle', MultipleCount: '1' }] },
  { Id: 2, Name: 'Kino – wieczór', items: [] },
  { Id: 3, Name: 'INFO24 – weekend', items: [
    { Index: 1, StartType: 'Fixed', StartTime: '08:00:00', FixedStartTimeBehavior: null, PlayoutMode: 'Flood', CollectionType: 'SmartCollection', SmartCollectionId: 2, PlaybackOrder: 'Shuffle', MultipleCount: '1' }] },
];
// bloki, szablony dnia i kalendarz playoutu blokowego 2 (K26: kreator dnia → bloki i szablon) – w pamięci, walidacja jak w legacy
const ALL_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const BLK = {
  groups: [{ Id: 1, Name: 'Muzyka' }],
  blocks: [{ Id: 4, GroupId: 1, Name: 'Teledyski 20 min', Minutes: 20, StopScheduling: 'BeforeDurationEnd', items: [] }, { Id: 5, GroupId: 1, Name: 'Lista przebojów', Minutes: 60, StopScheduling: 'BeforeDurationEnd', items: [] }],
  tgroups: [{ Id: 1, Name: 'Tydzień' }],
  templates: [{ Id: 1, TemplateGroupId: 1, Name: 'Muzyka – dzień', items: [{ BlockId: 5, StartTime: '08:00:00' }, { BlockId: 4, StartTime: '09:00:00' }] }],
  playout: { 2: [{ Id: 1, Index: 0, TemplateId: 1, DecoTemplateId: null, DaysOfWeek: ALL_DAYS, DaysOfMonth: Array.from({ length: 31 }, (_, i) => i + 1), MonthsOfYear: Array.from({ length: 12 }, (_, i) => i + 1), LimitToDateRange: false, StartMonth: 1, StartDay: 1, StartYear: null, EndMonth: 12, EndDay: 31, EndYear: null }] },
  seq: 100,
};
const blkVm = (b) => ({ Id: b.Id, GroupId: b.GroupId, GroupName: BLK.groups.find((g) => g.Id === b.GroupId)?.Name, Name: b.Name, Minutes: b.Minutes, StopScheduling: b.StopScheduling });
const tplVm = (t) => ({ Id: t.Id, TemplateGroupId: t.TemplateGroupId, GroupName: BLK.tgroups.find((g) => g.Id === t.TemplateGroupId)?.Name, Name: t.Name });
const fail = (msg) => { throw Object.assign(new Error(msg), { legacy: true }); };
const tmin = (s) => { const m = /(\d+):(\d+)/.exec(s); return +m[1] * 60 + +m[2]; };
const ALTS = {};
const PLAYLISTS = [{ Id: 1, PlaylistGroupId: 1, Name: 'Poranek INFO24', IsSystem: false }];
const PL_GROUPS = [{ Id: 1, Name: 'Ramówki INFO24' }];
const PL_ITEMS = {};
const LOGS = []; // wpisy dopisywane przez zadania w tle atrapy (K6)
const logs = () => [...LOGS,
  { Timestamp: iso(now - 20e3), Level: 'Information', Message: 'Checking for overlapping playout items in 3 playouts', Properties: '' },
  { Timestamp: iso(now - 18e3), Level: 'Warning', Message: 'Playout for channel Kino Klasyka has overlapping playout items; this may be a bug.', Properties: '' },
  { Timestamp: iso(now - 60e3), Level: 'Information', Message: 'Building playout 1 for channel 24 - INFO24', Properties: '' },
];

// kolekcje inteligentne (zmienne – K28: kolekcje audycji LIVE zakłada panel przez most)
const SMART = [{ Id: 1, Name: 'LIVE · Koncert w studiu', Query: 'type:remote_stream AND sort_title:"koncert w studiu"' }, { Id: 2, Name: 'Archiwum INFO24', Query: 'type:other_video AND tag:info' },
  { Id: 3, Name: 'LIVE · Wieczór na żywo', Query: 'type:remote_stream AND sort_title:"wieczór na żywo"' }];
const H = {
  GetAllChannels: () => DB.channels,
  GetChannelById: (a) => DB.channels.find((c) => c.Id === a.Id) || null,
  GetAllChannelsForSort: () => DB.channels.map((c) => ({ Id: c.Id, Number: c.Number, Name: c.Name, OriginalNumber: c.Number, HasChanged: false })),
  UpdateChannelNumbers: (a) => { for (const x of a.Channels || []) { const c = DB.channels.find((y) => y.Id === x.Id); if (c) c.Number = x.Number; } return null; },
  GetAllFFmpegProfiles: () => DB.profiles,
  GetChannelFramerate: (a) => { const ch = DB.channels.find((c) => c.Number === a.ChannelNumber); const r = ch && FRAME_RATES[ch.FFmpegProfileId]; return r ? { FrameRateString: r, RFrameRate: r } : null; },
  NewFFmpegProfile: () => ({ ...profile(0, 'Nowy profil', 0, 'None'), Id: 0 }),
  GetAllResolutions: () => DB.resolutions,
  CreateCustomResolution: (a) => { DB.resolutions.push({ Id: Math.max(...DB.resolutions.map((r) => r.Id)) + 1, Name: `${a.Width}x${a.Height}`, Width: a.Width, Height: a.Height, IsCustom: true }); return null; },
  DeleteCustomResolution: (a) => { DB.resolutions = DB.resolutions.filter((r) => r.Id !== a.ResolutionId); return null; },
  GetSupportedHardwareAccelerationKinds: () => ['None', 'Nvenc', 'Vaapi', 'Qsv'],
  GetNextVersion: () => '0.2.5',
  GetNextDescribe: () => ({ binary: { version: '0.2.5', commit: 'c5cb065' }, describe_version: 1, contract: { playout_schema: { breaking: 2, compatible: 3, uri: '' }, channel_config_schema: { breaking: 1, compatible: 4, uri: '' }, segment_seconds: 4, keyframe_seconds: 2 }, schema_capability: { video_formats: ['h264', 'hevc', 'mpeg2video'], audio_formats: ['aac', 'ac3'], accels: ['cuda', 'qsv', 'vaapi', 'videotoolbox', 'amf', 'rkmpp'], subtitle_modes: ['burn', 'none'], audio_copy_formats: [] } }),
  GetNextProbe: () => probe,
  RefreshNextProbe: () => probe,
  GetAllWatermarks: () => DB.watermarks,
  // kolekcje inteligentne: audycji LIVE (prowadzi je ekran Audycje LIVE – w Kolekcjach tylko do odczytu) i jedna zwykła;
  // K28: kolekcje audycji zakłada, zmienia i usuwa panel przez most
  GetAllSmartCollections: () => SMART,
  CreateSmartCollection: (a) => { const c = { Id: Math.max(0, ...SMART.map((x) => x.Id)) + 1, Name: a.Name, Query: a.Query }; SMART.push(c); return c; },
  UpdateSmartCollection: (a) => { Object.assign(SMART.find((x) => x.Id === a.Id) || {}, { Name: a.Name, Query: a.Query }); return { SmartCollectionId: a.Id }; },
  DeleteSmartCollection: (a) => { SMART.splice(0, SMART.length, ...SMART.filter((x) => x.Id !== a.SmartCollectionId)); return null; },
  // wybór treści (contentPicker): wyszukiwanie po nazwie; kolekcja zwykła „Puste” bez pozycji (K25: kontrola pustego źródła)
  SearchSmartCollections: (a) => H.GetAllSmartCollections().filter((c) => c.Name.toLowerCase().includes(String(a.Query || '').toLowerCase())).map(({ Id, Name }) => ({ Id, Name })),
  SearchCollections: (a) => [{ Id: 1, Name: 'Magazyny' }, { Id: 2, Name: 'Puste' }].filter((c) => c.Name.toLowerCase().includes(String(a.Query || '').toLowerCase())),
  GetCollectionCards: (a) => ({ OtherVideoCards: a.Id === 2 ? [] : VIDEOS.slice(0, 3) }),
  CreateProgramSchedule: (a) => { const Id = Math.max(...SCHEDULES.map((x) => x.Id)) + 1; SCHEDULES.push({ Id, Name: a.Name, items: [] }); return { ProgramScheduleId: Id }; },
  // harmonogramy (w pamięci): „INFO24 – dzień” kanału 24 – godziny emisji audycji LIVE (Audycje LIVE → Ramówka…)
  GetAllProgramSchedules: () => SCHEDULES.map(({ Id, Name }) => ({ Id, Name, FixedStartTimeBehavior: 'Strict', ShuffleScheduleItems: false })),
  // harmonogramy zastępcze w pamięci (K24: kopia harmonogramu na jeden dzień jako zastępczy z rokiem)
  GetPlayoutAlternateSchedules: (a) => (ALTS[a.PlayoutId] ??= (a.PlayoutId === 1 ? [{ Id: 3, Index: 1, ProgramScheduleId: 3, DaysOfWeek: ['Saturday', 'Sunday'], DaysOfMonth: [], MonthsOfYear: [] }, { Id: 1, Index: 2, ProgramScheduleId: 1, DaysOfWeek: [], DaysOfMonth: [], MonthsOfYear: [] }] : a.PlayoutId === 3 ? [{ Id: 2, Index: 1, ProgramScheduleId: 2, DaysOfWeek: [], DaysOfMonth: [], MonthsOfYear: [] }] : [])).map((x) => ({ ...x })),
  ReplacePlayoutAlternateScheduleItems: (a) => { ALTS[a.PlayoutId] = a.Items.map((x) => ({ ...x, Id: x.Id > 0 || x.Id === -1 ? x.Id : 100 + Object.values(ALTS).flat().length })); return null; },
  CopyProgramSchedule: (a) => { const src = SCHEDULES.find((x) => x.Id === a.ProgramScheduleId); const Id = Math.max(...SCHEDULES.map((x) => x.Id)) + 1;
    SCHEDULES.push({ Id, Name: a.Name, items: JSON.parse(JSON.stringify(src?.items || [])) }); return { Id, Name: a.Name }; },
  DeleteProgramSchedule: (a) => { const k = SCHEDULES.findIndex((x) => x.Id === a.ProgramScheduleId); if (k >= 0) SCHEDULES.splice(k, 1); return null; },
  GetProgramScheduleItems: (a) => (SCHEDULES.find((x) => x.Id === a.Id)?.items || []).map((it) => {
    const smart = it.SmartCollectionId && H.GetAllSmartCollections().find((c) => c.Id === it.SmartCollectionId);
    return { ...it, Count: it.MultipleCount, Name: smart?.Name ?? (it.CollectionId && H.SearchCollections({}).find((c) => c.Id === it.CollectionId)?.Name) ?? (it.SearchTitle || 'Archiwum INFO24'), SmartCollection: it.SmartCollectionId ? { Id: it.SmartCollectionId, Name: smart?.Name } : null,
      Collection: it.CollectionId ? { Id: it.CollectionId, Name: H.SearchCollections({}).find((c) => c.Id === it.CollectionId)?.Name } : null,
      TailFiller: it.TailFillerId ? DB.fillers.find((f) => f.Id === it.TailFillerId) : null,
      FallbackFiller: it.FallbackFillerId ? DB.fillers.find((f) => f.Id === it.FallbackFillerId) : null,
      Playlist: it.PlaylistId ? { Id: it.PlaylistId, Name: PLAYLISTS.find((p) => p.Id === it.PlaylistId)?.Name } : null,
      Watermarks: (it.WatermarkIds || []).map((Id) => ({ Id })), GraphicsElements: (it.GraphicsElementIds || []).map((Id) => ({ Id })) };
  }),
  ReplaceProgramScheduleItems: (a) => { const sc = SCHEDULES.find((x) => x.Id === a.ProgramScheduleId); if (sc) sc.items = a.Items; return null; },
  GetAllFillerPresets: () => DB.fillers,
  GetPagedPlayouts: () => ({ TotalCount: DB.playouts.length, Page: DB.playouts }),
  GetPlayoutIdByChannelNumber: (a) => DB.playouts.find((p) => String(p.ChannelNumber) === String(a.ChannelNumber))?.PlayoutId ?? null,
  GetAllBlockPlayouts: () => DB.playouts.filter((p) => p.ScheduleKind === 'Block'),
  GetFuturePlayoutItemsById: (a) => { const it = items(a.PlayoutId, a.PageSize || 8); return { TotalCount: it.length, Page: it }; },
  GetPlayoutWarningsCount: () => 1,
  GetRecentLogEntries: (a) => { const l = logs().filter((e) => !a.Filter || e.Message.toLowerCase().includes(String(a.Filter).toLowerCase())); return { TotalCount: l.length, Page: l }; },
  GetAllHealthCheckResults: () => [
    { Title: 'FFmpeg Version', Status: 'Pass', Message: 'FFmpeg 7.1.1', BriefMessage: 'FFmpeg 7.1.1' },
    { Title: 'Hardware Acceleration', Status: 'Warning', Message: 'VAAPI probe failed', BriefMessage: 'VAAPI: test nieudany' },
    { Title: 'Zero Duration', Status: 'Pass', Message: 'OK', BriefMessage: 'OK' },
  ],
  GetTroubleshootingInfo: () => ({ Version: 'v26.12.0', FFmpegVersion: '7.1.1', NextVersion: '0.2.5', Cpus: [{ Manufacturer: 'ARM', Name: 'Neoverse-N1' }], VideoControllers: [], Channels: DB.channels, FFmpegProfiles: DB.profiles, Watermarks: DB.watermarks }),
  GetAllLocalLibraries: () => [{ Id: 1, Name: 'Archiwum INFO24', MediaKind: 'OtherVideos' }, { Id: 2, Name: 'Plansze i grafiki', MediaKind: 'Images' }, { Id: 3, Name: 'Seriale', MediaKind: 'Shows' }, { Id: 7, Name: 'Remote Streams', MediaKind: 'RemoteStreams' }],
  // biblioteka audycji 7 bez /config/vizrs-live (jak S1 2026-11-21): panel ostrzega i proponuje dopisanie folderu
  GetLocalLibraryPaths: (a) => [{ Id: a.LocalLibraryId * 10, Path: ['', '/media/info24', '/media/plansze', '/media/seriale'][a.LocalLibraryId] || (a.LocalLibraryId === 7 ? '/media/tv/Live' : '/media'), LibraryId: a.LocalLibraryId }],
  CountMediaItemsByLibrary: (a) => [0, 412, 36, 128][a.LibraryId] ?? 0,
  CountMediaItemsByLibraryPath: (a) => [0, 412, 36, 128][a.LibraryPathId / 10] ?? 0,
  GetImageFolders: (a) => (a.LibraryFolderId == null
    ? [{ LibraryFolderId: 21, Name: 'plansze', FullPath: '/media/plansze', SubfolderCount: 2, ImageCount: 12, DurationSeconds: 10 }, { LibraryFolderId: 22, Name: 'pogoda', FullPath: '/media/pogoda', SubfolderCount: 0, ImageCount: 24, DurationSeconds: null }]
    : [{ LibraryFolderId: 31, Name: 'rano', FullPath: '/media/plansze/rano', SubfolderCount: 0, ImageCount: 6, DurationSeconds: 15 }, { LibraryFolderId: 32, Name: 'wieczor', FullPath: '/media/plansze/wieczor', SubfolderCount: 0, ImageCount: 6, DurationSeconds: null }]),
  UpdateImageFolderDuration: (a) => a.ImageFolderDuration,
  QuerySearchIndexAllItems: (a) => (/FileNotFound/.test(a.Query || '') ? { OtherVideoIds: [9], MovieIds: [] } : { OtherVideoIds: [1, 2, 3], ShowIds: [101, 102], MovieIds: [], SeasonIds: [], EpisodeIds: [], MusicVideoIds: [], ArtistIds: [], SongIds: [], ImageIds: [5, 6], RemoteStreamIds: [] }),
  QuerySearchIndexShows: () => ({ Count: 2, Cards: [{ TelevisionShowId: 101, MediaItemId: 101, Title: 'Kryminalni', Subtitle: '2004', SortTitle: 'kryminalni', Poster: '', State: 'Normal' }, { TelevisionShowId: 102, MediaItemId: 102, Title: 'Ranczo', Subtitle: '2006', SortTitle: 'ranczo', Poster: '', State: 'Normal' }] }),
  QuerySearchIndexOtherVideos: (a) => (/^type:other_video( AND \(|$)/.test(a.Query || '') ? (() => { const w = (/\((.*)\)$/.exec(a.Query) || [])[1]?.toLowerCase() || ''; const c = VIDEOS.filter((v) => !w || v.Title.toLowerCase().includes(w)); return { Count: c.length, Cards: c }; })() : /title:"/.test(a.Query || '') ? (() => { const t = /title:"([^"]*)"/.exec(a.Query)[1].trim().toLowerCase(); const c = VIDEOS.filter((v) => v.Title.toLowerCase() === t || v.Title.toLowerCase().includes(t)); return { Count: c.length, Cards: c }; })() : /FileNotFound/.test(a.Query || '') ? { Count: 1, Cards: [{ MediaItemId: 9, Title: 'Seksmisja (1984)', Subtitle: '/media/kino/seksmisja.mkv', State: 'FileNotFound' }] } : { Count: 3, Cards: [['Serwis 06:00', 1], ['Pogoda – plansza', 2], ['Rozmowa dnia – zapowiedź', 3]].map(([Title, MediaItemId]) => ({ MediaItemId, Title, Subtitle: `/media/info24/${MediaItemId}.mp4`, SortTitle: Title, Poster: '', State: 'Normal' })) }),
  GetMediaItemInfo: (a) => ({ Id: a.Id, Title: VIDEOS.find((v) => v.MediaItemId === a.Id)?.Title ?? (a.Id > 100 ? 'Kryminalni' : 'Serwis 06:00'), Kind: a.Id > 100 && a.Id < 200 ? 'Show' : 'OtherVideo', LibraryName: a.Id > 100 && a.Id < 200 ? 'Seriale' : 'Archiwum INFO24', State: 'Normal', Duration: a.Id >= 200 ? ['01:30:00', '02:00:00', '00:10:00', '00:10:00', '03:15:00.4000000', '04:00:00', '01:45:00'][a.Id - 200] || '00:25:00' : '00:25:00', Width: 1920, Height: 1080, DisplayAspectRatio: '16:9', RFrameRate: '25/1', Streams: [{ Index: 0, Kind: 'Video', Codec: 'h264', Profile: 'High' }, { Index: 1, Kind: 'Audio', Codec: 'aac', Language: 'pol', Channels: 2, Default: true }, { Index: 2, Kind: 'Subtitle', Codec: 'subrip', Language: 'pol' }], Chapters: [] }),
  GetTelevisionShowById: (a) => ({ Id: a.Id, LibraryId: 3, Title: 'Kryminalni', Year: '2004' }),
  QueueShowScanByLibraryId: () => true,
  GetAllPlaylistGroups: () => PL_GROUPS.map((g) => ({ ...g, IsSystem: false, PlaylistCount: PLAYLISTS.filter((p) => p.PlaylistGroupId === g.Id).length })),
  // K27: grupa „VizRS dni” i playlisty dni (nazwy do 50 znaków, unikalne w grupie – jak w legacy)
  CreatePlaylistGroup: (a) => { if (!a.Name || a.Name.length > 50 || PL_GROUPS.some((g) => g.Name === a.Name)) fail('Playlist group name must be unique'); const g = { Id: 100 + PL_GROUPS.length, Name: a.Name }; PL_GROUPS.push(g); return g; },
  GetPlaylistsByPlaylistGroupId: (a) => PLAYLISTS.filter((p) => p.PlaylistGroupId === a.PlaylistGroupId),
  DeletePlaylist: (a) => { const k = PLAYLISTS.findIndex((p) => p.Id === a.PlaylistId); if (k >= 0) PLAYLISTS.splice(k, 1); delete PL_ITEMS[a.PlaylistId]; return null; },
  BuildPlayout: () => null,
  CreatePlaylist: (a) => { if (a.Name.length > 50 || PLAYLISTS.some((p) => p.PlaylistGroupId === a.PlaylistGroupId && p.Name === a.Name)) fail('Playlist name must be unique'); const p = { Id: Math.max(0, ...PLAYLISTS.map((x) => x.Id)) + 1, PlaylistGroupId: a.PlaylistGroupId, Name: a.Name, IsSystem: false }; PLAYLISTS.push(p); return p; },
  ReplacePlaylistItems: (a) => { PL_ITEMS[a.PlaylistId] = a.Items; return []; },
  GetPlaylistItems: (a) => (PL_ITEMS[a.PlaylistId] || []).map((i) => ({ ...i, MediaItem: { MediaItemId: i.MediaItemId, Name: (VIDEOS.find((v) => v.MediaItemId === i.MediaItemId) || {}).Title } })),
  GetAllBlockGroups: () => BLK.groups.map((g) => ({ ...g })),
  CreateBlockGroup: (a) => { if (!a.Name || a.Name.length > 50 || BLK.groups.some((g) => g.Name === a.Name)) fail('Block group name must be unique'); const g = { Id: ++BLK.seq, Name: a.Name }; BLK.groups.push(g); return { ...g }; },
  DeleteBlockGroup: (a) => { BLK.blocks = BLK.blocks.filter((b) => b.GroupId !== a.BlockGroupId); BLK.groups = BLK.groups.filter((g) => g.Id !== a.BlockGroupId); return null; },
  GetAllBlocks: () => BLK.blocks.map(blkVm),
  GetBlockItems: (a) => (BLK.blocks.find((b) => b.Id === a.BlockId)?.items || []).map((i) => ({ ...i, SmartCollection: i.SmartCollectionId ? H.GetAllSmartCollections().find((c) => c.Id === i.SmartCollectionId) : null,
    Collection: i.CollectionId ? H.SearchCollections({}).find((c) => c.Id === i.CollectionId) : null, Watermarks: [], GraphicsElements: [] })),
  CreateBlock: (a) => { if (a.Name.length > 50 || BLK.blocks.some((b) => b.GroupId === a.BlockGroupId && b.Name === a.Name)) fail(`A block named "${a.Name}" already exists in that block group`);
    const b = { Id: ++BLK.seq, GroupId: a.BlockGroupId, Name: a.Name, Minutes: 30, StopScheduling: 'BeforeDurationEnd', items: [] }; BLK.blocks.push(b); return blkVm(b); },
  ReplaceBlockItems: (a) => { const b = BLK.blocks.find((x) => x.Id === a.BlockId) || fail('[BlockId] does not exist.');
    if (!(a.Minutes > 0 && a.Minutes % 5 === 0 && a.Minutes <= 1440)) fail('Block duration must be between 5 minutes and 24 hours');
    Object.assign(b, { Name: a.Name, Minutes: a.Minutes, StopScheduling: a.StopScheduling, items: a.Items }); return null; },
  DeleteBlock: (a) => { BLK.blocks = BLK.blocks.filter((b) => b.Id !== a.BlockId); for (const t of BLK.templates) t.items = t.items.filter((i) => i.BlockId !== a.BlockId); return null; },
  GetAllTemplateGroups: () => BLK.tgroups.map((g) => ({ ...g, TemplateCount: BLK.templates.filter((t) => t.TemplateGroupId === g.Id).length })),
  CreateTemplateGroup: (a) => { if (!a.Name || a.Name.length > 50 || BLK.tgroups.some((g) => g.Name === a.Name)) fail('Template group name must be unique'); const g = { Id: ++BLK.seq, Name: a.Name }; BLK.tgroups.push(g); return { ...g, TemplateCount: 0 }; },
  DeleteTemplateGroup: (a) => { BLK.templates = BLK.templates.filter((t) => t.TemplateGroupId !== a.TemplateGroupId); BLK.tgroups = BLK.tgroups.filter((g) => g.Id !== a.TemplateGroupId); return null; },
  GetAllTemplates: () => BLK.templates.map(tplVm),
  CreateTemplate: (a) => { if (a.Name.length > 50 || BLK.templates.some((t) => t.TemplateGroupId === a.TemplateGroupId && t.Name === a.Name)) fail(`A template named "${a.Name}" already exists in that template group`);
    const t = { Id: ++BLK.seq, TemplateGroupId: a.TemplateGroupId, Name: a.Name, items: [] }; BLK.templates.push(t); return tplVm(t); },
  ReplaceTemplateItems: (a) => { const t = BLK.templates.find((x) => x.Id === a.TemplateId) || fail('[TemplateId] does not exist.');
    const its = a.Items.map((i) => { const s = tmin(i.StartTime); return { s, e: s + (BLK.blocks.find((b) => b.Id === i.BlockId)?.Minutes ?? 0) }; });
    for (const x of its) for (const y of its) if (x !== y && x.s < y.e && y.s < x.e) fail(`Block from ${x.s} to ${x.e} intersects block from ${y.s} to ${y.e}`);
    t.Name = a.Name; t.items = a.Items.map((i) => ({ BlockId: i.BlockId, StartTime: i.StartTime })); return H.GetTemplateItems({ TemplateId: t.Id }); },
  GetTemplateItems: (a) => (BLK.templates.find((t) => t.Id === a.TemplateId)?.items || []).map((i) => { const b = BLK.blocks.find((x) => x.Id === i.BlockId); const s = tmin(i.StartTime), e = s + (b?.Minutes ?? 0);
    const dt = (m) => `2026-11-28T${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`; return { BlockId: i.BlockId, BlockName: b?.Name, StartTime: dt(s), EndTime: dt(e) }; }),
  DeleteTemplate: (a) => { BLK.templates = BLK.templates.filter((t) => t.Id !== a.TemplateId); return null; },
  GetPlayoutTemplates: (a) => (BLK.playout[a.PlayoutId] || []).map((p) => ({ ...p, Template: tplVm(BLK.templates.find((t) => t.Id === p.TemplateId) || { Id: p.TemplateId }), DecoTemplate: null })),
  ReplacePlayoutTemplateItems: (a) => { BLK.playout[a.PlayoutId] = a.Items.map((x) => ({ ...x, Id: x.Id > 0 ? x.Id : ++BLK.seq })); return null; },
  GetAllBlocksForPlayout: () => [{ Id: 4, GroupId: 1, GroupName: 'Muzyka', Name: 'Teledyski 20 min' }, { Id: 5, GroupId: 1, GroupName: 'Muzyka', Name: 'Lista przebojów' }],
  GetBlockPlayoutHistory: () => ({ TotalCount: 2, Page: [
    { Id: 11, When: iso(now - 3 * 3600e3), Finish: iso(now - 2 * 3600e3), Key: '{"b":4,"i":2}', Details: '{"CollectionType":"Collection","Name":"Teledyski"}' },
    { Id: 12, When: iso(now - 2 * 3600e3), Finish: iso(now - 3600e3), Key: '{"b":4,"i":3}', Details: '{"CollectionType":"Collection","Name":"Teledyski"}' }] }),
  DecodePlayoutHistory: () => ({ PlaybackOrder: 'Shuffle', CollectionType: 'Collection', Name: 'Teledyski', MediaItemType: 'MusicVideo', MediaItemTitle: 'Teledysk 17' }),
};

// ---------- strumienie testowe (MOCK_HLS=1) ----------
const HLS_DIR = path.join(require('os').tmpdir(), `vizrs-mock-hls-${PORT}`);
if (process.env.MOCK_HLS === '1') {
  const { spawn } = require('child_process');
  const SRC = { 24: 'testsrc2', 25: 'smptehdbars', 26: 'mandelbrot' };
  for (const [ch, src] of Object.entries(SRC)) {
    const dir = path.join(HLS_DIR, ch);
    fs.mkdirSync(dir, { recursive: true });
    const ff = spawn('ffmpeg', ['-loglevel', 'error', '-re', '-f', 'lavfi', '-i', `${src}=size=640x360:rate=25`, '-f', 'lavfi', '-i', `sine=frequency=${300 + Number(ch) * 10}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-g', '50', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k',
      '-f', 'hls', '-hls_time', '2', '-hls_list_size', '6', '-hls_flags', 'delete_segments+program_date_time',
      '-hls_base_url', `http://127.0.0.1:${PORT}/iptv/session/${ch}/`, path.join(dir, 'live.m3u8')], { stdio: 'inherit' });
    process.on('exit', () => ff.kill());
  }
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
}
function serveFile(res, file, type) {
  fs.readFile(file, (e, b) => {
    if (e) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': b.length });
    res.end(b);
  });
}

function reply(res, status, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': b.length });
  res.end(b);
}
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let m = u.pathname.match(/^\/iptv\/channel\/(\d+)\.m3u8$/);
  if (m) return serveFile(res, path.join(HLS_DIR, m[1], 'live.m3u8'), 'application/vnd.apple.mpegurl');
  m = u.pathname.match(/^\/iptv\/session\/(\d+)\/([\w-]+\.(ts|m3u8))$/);
  if (m) return serveFile(res, path.join(HLS_DIR, m[1], m[2]), m[3] === 'ts' ? 'video/mp2t' : 'application/vnd.apple.mpegurl');
  if (req.headers['x-vizrs-token'] !== TOKEN && u.pathname.startsWith('/vizrs-bridge/')) return reply(res, 401, { ok: false, error: 'zły token mostu' });
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const p = u.pathname.replace(/^\/vizrs-bridge/, '');
    if (p === '/health') return reply(res, 200, { ok: true, result: { bridge: 'atrapa', legacy: 'v26.12.0 (atrapa)', commandsAllowed: KNOWN.size, commandsMissing: allowed.filter((n) => !KNOWN.has(n)) } });
    if (p === '/commands') return reply(res, 200, { ok: true, result: META });
    if (p === '/sessions') return reply(res, 200, { ok: true, result: [{ ChannelNumber: '24', State: 'Running', TranscodedUntil: iso(now + 60e3), LastAccess: iso(now), StartedAt: iso(now - 3600e3) }] });
    if (p.startsWith('/session/')) return reply(res, 200, { ok: true, result: true });
    if (p === '/scans' || p.startsWith('/scans/')) {
      const libraries = Object.fromEntries(p.slice('/scans/'.length).split(',').filter(Boolean).map((i) => [i, { running: false, percent: null }]));
      return reply(res, 200, { ok: true, result: { libraries, collections: { Jellyfin: false, Emby: false, Plex: false }, plex: { signedIn: false } } });
    }
    if (p === '/schedule-check') return reply(res, 200, { ok: true, result: { valid: /^playout:/m.test(body), messages: /^playout:/m.test(body) ? [] : ['atrapa: brak „playout”'] } });
    if (p === '/framerates') return reply(res, 200, { ok: true, result: { active: true, problem: null, rates: FRAME_RATES } });
    if (p.startsWith('/framerate/')) {
      let rate = null;
      try { rate = JSON.parse(body || '{}').rate ?? null; } catch { return reply(res, 400, { ok: false, error: 'zły JSON' }); }
      const id = p.slice('/framerate/'.length);
      if (rate == null) delete FRAME_RATES[id]; else FRAME_RATES[id] = rate;
      return reply(res, 200, { ok: true, result: { active: true, problem: null, rates: FRAME_RATES } });
    }
    if (p.startsWith('/command/')) {
      const name = p.slice('/command/'.length);
      if (!allowed.includes(name)) return reply(res, 403, { ok: false, error: `komenda '${name}' nie jest dozwolona (biała lista mostu)` });
      let args = {};
      try { args = body ? JSON.parse(body) : {}; } catch { return reply(res, 400, { ok: false, error: 'zły JSON' }); }
      if (name === 'CheckForOverlappingPlayoutItems' && args.PlayoutId === 3) setTimeout(() => LOGS.unshift({ Timestamp: iso(Date.now()), Level: 'Warning', Message: 'Playout for channel Kino Klasyka has overlapping playout items; this may be a bug.' }), 1500);
      if (name === 'ReleaseMemory') setTimeout(() => LOGS.unshift({ Timestamp: iso(Date.now()), Level: 'Debug', Message: 'Completed garbage collection' }), 1000);
      if (/^(Build|Queue|Extract|Check|Refresh(?!NextProbe)|EmptyTrash|DeleteOrphaned|ReleaseMemory|Synchronize)/.test(name)) return reply(res, 202, { ok: true, queued: 'atrapa' });
      const fn = H[name];
      let result;
      try { result = fn ? fn(args) : /^(Get|Query|Search)/.test(name) ? [] : /^Count/.test(name) ? 0 : null; }
      catch (e) { if (e.legacy) return reply(res, 200, { ok: false, error: e.message }); throw e; } // błąd legacy (BaseError) – jak w moście: 200 i ok: false
      return reply(res, 200, { ok: true, result });
    }
    reply(res, 404, { ok: false, error: 'nieznany adres mostu' });
  });
}).listen(PORT, '127.0.0.1', () => console.log(`atrapa mostu: http://127.0.0.1:${PORT}/vizrs-bridge (${META.length} komend z metadanymi${process.env.LEGACY_SRC ? '' : ' – bez LEGACY_SRC'})`));

// ---------- atrapa VizRS CG Playout (MOCK_CG=1) – kontrakt K12–K17 (DOKUMENTACJA §11) ----------
if (process.env.MOCK_CG === '1') {
  const CGT = 'test-cg-token-0123456789';
  const layers = { 24: [{ layer: 10, page: '101', name: 'belka 101', scene: 'belka', since: now - 300e3 }, { layer: 20, page: '4001', name: 'zegar', scene: 'zegar', since: now - 3600e3 }], 25: [{ layer: 10, page: '201', name: 'teraz gramy', since: now - 120e3 }], 26: [] };
  const asrun = [];
  // wejścia studia (zapis w pamięci): RTMP, YouTube i link; `inputs` kanału jak w CG Playout (listener::publisher)
let ytCookies = true;
let inputs = [{ channel: '24', url: 'rtmp://0.0.0.0:1936/live/x' }, { channel: '24', url: 'https://www.youtube.com/@kanal/live' }, { channel: '25', url: 'https://cdn.example.pl/live/index.m3u8' }];
const chosen = {}; // wybrane wejście kanału (PUT /api/live/channels/<n> {"input"})
let windows = []; // K23: okna nagłej emisji (w pamięci); MOCK_KEEP=1 – CG z windows_keep (K24)
const idOf = (l) => [...`${l.channel}=${l.url}`].reduce((h, ch) => ((h * 31 + ch.charCodeAt(0)) >>> 0), 7).toString(16).padStart(16, '0');
const labelOf = (l) => (/youtu/.test(l.url) ? `YouTube ${l.url.replace(/^https?:\/\/(www\.)?/, '')}` : /^\w+:\/\/0\.0\.0\.0/.test(l.url)
  ? `${l.url.slice(0, 4).toUpperCase().replace(':', '')} ${l.url.split(':')[2].split(/[/?]/)[0]}` : `Link ${/\.m3u8/.test(l.url) ? 'HLS' : 'RTMP'} ${l.url.split('/')[2]}`);
// stan wejścia: kanał 24 – nadaje wybrane (albo pierwsze), drugie z sygnałem czeka
const stateOf = (l, all) => { const on = chosen[l.channel] || (all[0] && idOf(all[0])); const id = idOf(l);
  return l.channel !== '24' ? (chosen[l.channel] && chosen[l.channel] !== id ? 'off' : '') : id === on ? 'on' : /youtu|cdn/.test(l.url) && chosen[l.channel] ? 'off' : 'waiting'; };
const inputsOf = (n) => inputs.filter((l) => l.channel === n).map((l, _, all) => ({ id: idOf(l), label: labelOf(l), state: stateOf(l, all), ...(!/^\w+:\/\/(0\.0\.0\.0|\[::\])[:/?]/.test(l.url) && !/youtu/.test(l.url)
  ? { kind: 'link', url: l.url, scheme: l.url.split(':')[0] }
  : /^https?:/.test(l.url)
  ? { kind: 'youtube', url: l.url, youtube: /\/[^/]+\/live\/?$/.test(l.url.replace(/^https?:\/\/[^/]+/, '')) ? 'channel' : 'video' }
  : { kind: 'rtmp', host: '', port: 1936, app: '/live', key: l.url.split('/').pop(), passphrase: '', streamid: '' }) }));
let cgShows = [{ id: '24-wieczor', channel: '24', title: 'Wieczór na żywo', duration: '01:00:00', plot: '', content_rating: '', collection: true, collection_id: 3, collection_name: 'LIVE · Wieczór na żywo', next: null, file_ok: true, airings: 0 },
        { id: '25-koncert', channel: '25', title: 'Koncert w studiu', duration: '01:00:00', plot: '', content_rating: '', collection: true, collection_id: 1, collection_name: 'LIVE · Koncert w studiu', next: null, file_ok: true, airings: 2 }];
let encoder = { preset: 'veryfast', profile: '', x264_params: '', nvenc_preset: '', qsv_preset: '', bframes: '0' }; // koder nakładki (GET/PUT /api/live/encoder)
  const log = (e) => asrun.push({ t: Date.now(), operator: 'Panel · atrapa', ...e });
  for (let i = 0; i < 8; i++) { const it = items(1, 8)[i]; asrun.push({ t: +new Date(it.Start), kind: 'item_start', title: it.Title }); if (i % 3 === 0) asrun.push({ t: +new Date(it.Start) + 10e3, kind: 'take', page: '101', layer: 10, title: it.Title, operator: 'reguła: on_clip' }); }
  asrun.push({ t: now - 1800e3, kind: 'hold', operator: 'Panel · MCR 1' }, { t: now - 1700e3, kind: 'release', operator: 'Panel · MCR 1' });
  http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x');
    let b = '';
    q.on('data', (d) => (b += d));
    q.on('end', () => {
      if (q.headers.authorization !== 'Bearer ' + CGT) return reply(r, 401, { error: 'zły token panelu' });
      if (u.pathname === '/health') return reply(r, 200, { sessions: 3, overlay: ['24'], ingest: { channels: ['24'] }, captures: [] });
      if (u.pathname === '/api/live/state') return reply(r, 200, {
        ingest: true, now: Date.now(), version: 'atrapa', features: ['layers', 'take', 'asrun', 'encoder', 'thumbs', 'webhook', 'logs', 'on_live', 'input_on_live', 'live_watermark', 'input_select', 'youtube_cookies', 'windows', 'shows_panel_steps', ...(process.env.MOCK_KEEP === '1' ? ['windows_keep'] : [])], settings: { graphics_off: false },
        channels: DB.channels.slice(0, 3).map((c) => ({ number: c.Number, name: c.Name, source: { live: c.Number === '24' }, inputs: inputsOf(c.Number), input: chosen[c.Number] || null, on_air: c.Number === '24', hold: false, takeover: c.Number === '24', anytime: c.Number === '24', layers: layers[c.Number] || [],
          next_live: c.Number === '25' ? { start: Date.now() + 3 * 60e3, title: 'Koncert w studiu' } : null,
          windows: windows.filter((w) => w.channel === c.Number).map((w) => ({ ...w, active: w.start <= Date.now() && Date.now() < w.end, over: w.end <= Date.now() })),
          window: windows.filter((w) => w.channel === c.Number && w.end > Date.now()).sort((a, z) => a.start - z.start)[0] || null })),
        events: [], guide: {},
      });
      if (u.pathname === '/api/live/encoder') {
        if (q.method === 'PUT') { const v = JSON.parse(b || '{}'); encoder = Object.fromEntries(Object.keys(encoder).map((k) => [k, String(v[k] ?? '')])); }
        return reply(r, 200, { used: encoder, from: 'panel', store: true, presets: ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow', 'placebo'],
          profiles: ['baseline', 'main', 'high'], x264_keys: ['bframes', 'subme', 'ref', 'me', 'trellis'], nvenc_presets: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'], qsv_presets: ['veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'], max_bframes: 4 });
      }
      const wm = u.pathname.match(/^\/api\/live\/channels\/([\w.-]+)\/windows(?:\/([0-9a-f]{16}))?$/);
      if (wm && q.method === 'POST' && !wm[2]) {
        const v = JSON.parse(b || '{}');
        const start = Date.parse(v.start), end = Date.parse(v.end);
        if (!(end > start) || !String(v.title || '').trim()) return reply(r, 400, { error: 'koniec po początku i tytuł' });
        if (windows.some((w) => w.channel === wm[1] && w.start < end && start < w.end)) return reply(r, 400, { error: `kanał ${wm[1]} ma już w tym czasie okno` });
        const w = { id: (Date.now().toString(16) + windows.length.toString(16).padStart(4, '0')).padStart(16, '0').slice(-16), channel: wm[1], start, end, input: v.input || null, title: v.title.trim(), under: v.under || 'replace', created_by: 'Panel · atrapa', keep: v.keep || null };
        windows.push(w);
        return reply(r, 201, { window: w });
      }
      if (wm && q.method === 'GET' && !wm[2]) return reply(r, 200, { windows: windows.filter((w) => w.channel === wm[1]), now: Date.now() });
      if (wm && q.method === 'DELETE' && wm[2]) { windows = windows.filter((w) => w.id !== wm[2]); return reply(r, 200, { ok: true }); }
      const chm = u.pathname.match(/^\/api\/live\/channels\/([\w.-]+)$/);
      if (chm && q.method === 'PUT') {
        const v = JSON.parse(b || '{}');
        if ('input' in v) { if (v.input) chosen[chm[1]] = v.input; else delete chosen[chm[1]]; log({ kind: 'input', channel: chm[1], detail: v.input ? 'wejście wybrane' : 'automatycznie' }); return reply(r, 200, { input: v.input }); }
        return reply(r, 200, { anytime: !!v.anytime });
      }
      if (u.pathname === '/api/live/youtube-cookies') {
        if (q.method === 'PUT') ytCookies = true; else if (q.method === 'DELETE') ytCookies = false;
        return reply(r, 200, ytCookies ? { store: true, present: true, saved_at: new Date(Date.now() - 3600e3).toISOString(), checked_at: new Date(Date.now() - 600e3).toISOString(), ended_at: null, cookies: 24, youtube: 18, signed_in: true, expires: new Date(Date.now() + 200 * 86400e3).toISOString() } : { store: true, present: false });
      }
      if (u.pathname === '/api/live/inputs') {
        if (q.method === 'PUT') inputs = JSON.parse(b || '{}').listeners || [];
        return reply(r, 200, { listeners: inputs, from: 'panel', store: true, ingest: true, ports: { rtmp: [1936, 1943], srt: [9000, 9007] } });
      }
      if (u.pathname === '/etv/pages') return reply(r, 200, { pages: [{ number: '101', name: 'belka tytułowa' }, { number: '102', name: 'za chwilę' }, { number: '4001', name: 'zegar' }] });
      if (u.pathname === '/api/live/asrun') return reply(r, 200, { entries: asrun });
      if (u.pathname === '/api/live/logs') {
        const n = Date.now(), src = u.searchParams.get('source');
        const lines = { ingest: [[n - 900e3, 'info', 'channel 24: publisher on rtmp://0.0.0.0:1936/live/***'], [n - 600e3, 'warn', 'channel 24: publisher gone; listening on rtmp://0.0.0.0:1936/live/***']],
          takeover: [[n - 880e3, 'info', 'channel 24: live run ended after 44.0 s in 43.6 s (1.01x, exit 0) | seq 120, listed 11'], [n - 590e3, 'warn', "channel 24: live leaves the channel's timeline 11.2 s behind the clock; the schedule makes it up"]],
          cg: [[n - 899e3, 'info', 'ingest: channel 24: live (h264, with audio)'], [n - 500e3, 'warn', 'graphics stream: the air time is +4.2 s off the end of the run before; going on from its end']] }[src] || [];
        return reply(r, 200, { tz: 'UTC', truncated: false, entries: lines.map(([t, level, text]) => ({ t, level, text })) });
      }
      if (u.pathname === '/api/live/graphics') return reply(r, 200, { rules: { on_clip: 'TAKE 101 headline={title}', on_ad: '', ad_match: { path: '/reklamy/', title: '' }, on_end: 'TAKE 102 next={next_title}', end_seconds: 30, shows: [], channels: { 24: { on_live: 'TAKE 4001' } } }, source: 'config', store: true });
      const cgQuery = (title) => `type:remote_stream AND library_id:7 AND sort_title:"${String(title).toLowerCase()}"`;
      const cgEtv = (show) => ({ library: 7, collection_name: 'LIVE · ' + show.title, collection_query: cgQuery(show.title), collection_id: show.collection_id ?? null, shared: false });
      const marked = (() => { try { return JSON.parse(b || '{}').etv_steps === 'panel'; } catch { return false; } })();
      // K28: odczyt kolekcji z powrotem (znacznik panelu) – numery kolekcji przy audycjach po nazwie
      if (u.pathname === '/api/live/shows/scan' && q.method === 'POST') {
        if (marked) for (const x of cgShows) { const c = SMART.find((y) => y.Name === x.collection_name); x.collection_id = c ? c.Id : null; x.collection = !!c; }
        return reply(r, 200, { show: null, steps: cgShows.map((x) => ({ step: 'collection', ok: x.collection, detail: x.collection_name })) });
      }
      if (u.pathname === '/api/live/shows' && q.method === 'GET') return reply(r, 200, { shows: cgShows.map((x) => ({ ...x, collection_query: cgQuery(x.title) })), error: null,
        channels: DB.channels.slice(0, 3).map((c) => ({ number: c.Number, name: c.Name })), guide_known: true, max: 50, etv: { configured: true, ok: true, error: null }, settings: { library: 7, store: true } });
      {
        // zapis audycji w pamięci (jak CG Playout: kroki w odpowiedzi); nowa audycja dostaje kolejną kolekcję
        const sm = u.pathname.match(/^\/api\/live\/shows(?:\/([\w.-]+))?$/);
        if (sm && (q.method === 'POST' || q.method === 'PUT')) {
          const v = JSON.parse(b || '{}');
          const old = sm[1] && cgShows.find((x) => x.id === sm[1]);
          if (sm[1] && !old) return reply(r, 404, { error: 'nie ma takiej audycji' });
          const show = Object.assign(old || { id: `${v.channel}-${String(v.title).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, channel: v.channel, collection: !marked, collection_id: marked ? null : 10 + cgShows.length, next: null, file_ok: true, airings: 0 },
            { title: v.title, duration: v.duration, plot: v.plot || '', content_rating: v.content_rating || '', collection_name: 'LIVE · ' + v.title });
          if (!old) cgShows.push(show);
          if (marked) return reply(r, 200, { show, steps: [{ step: 'file', ok: true, detail: `vizrs-live/${show.id}.yml` }], etv: cgEtv(show) });
          return reply(r, 200, { show, steps: [{ step: 'file', ok: true, detail: `vizrs-live/${show.id}.yml` }, { step: 'collection', ok: true, detail: `${show.collection_name} (ID ${show.collection_id})` }] });
        }
        if (sm && sm[1] && q.method === 'DELETE') {
          const gone = cgShows.find((x) => x.id === sm[1]);
          if (!gone) return reply(r, 404, { error: 'nie ma takiej audycji' });
          cgShows = cgShows.filter((x) => x !== gone);
          return reply(r, 200, marked ? { show: null, steps: [{ step: 'file', ok: true, detail: `vizrs-live/${gone.id}.yml usunięty` }], etv: cgEtv(gone) } : { show: null, steps: [] });
        }
      }
      const m = u.pathname.match(/^\/api\/live\/channels\/(\w+)\/(take|continue|out)$/);
      if (m && q.method === 'POST') {
        const a = b ? JSON.parse(b) : {};
        const L = (layers[m[1]] ||= []);
        if (m[2] === 'take') { const l = { layer: 30, page: String(a.page), name: 'strona ' + a.page, manual: true, since: Date.now() }; L.splice(0, L.length, ...L.filter((x) => x.layer !== 30), l); log({ kind: 'take', page: a.page, layer: 30 }); }
        if (m[2] === 'out') { const i = L.findIndex((x) => x.layer === a.layer); if (i >= 0) { log({ kind: 'out', page: L[i].page, layer: a.layer }); L.splice(i, 1); } }
        if (m[2] === 'continue') log({ kind: 'continue', layer: a.layer });
        return reply(r, 200, { ok: true });
      }
      reply(r, 404, { error: 'nieznany adres atrapy CG' });
    });
  }).listen(PORT + 1, '127.0.0.1', () => console.log(`atrapa CG Playout: http://127.0.0.1:${PORT + 1}`));
}
