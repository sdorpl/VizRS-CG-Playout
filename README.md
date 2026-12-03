**English** · [Polski](README.pl.md)

# VizRS CG Playout — VizRS graphics on ErsatzTV channels

> Until 2026-10-31 the project was named **VirtRS CG Playout** (repository `sdorpl/VirtRS-CG-Playout`, GitHub redirects the old address). Technical names remain unchanged – binary `vizrs-cg`, image `ghcr.io/sdorpl/vizrs-cg`; environment variables `VIZRS_*`.

Part of the **VizRS** family: graphics from [VizRS CG System](https://github.com/sdorpl/VizRS-CG-System)
on [ErsatzTV](https://ersatztv.org) channels. A small helper service (sidecar)
alongside unmodified ErsatzTV:

- **Commands on clip start** – when a playout item starts, TCP commands
  (`TAKE`, `UPDATE`, `OUT`, `MACRO`, …) are sent to VizRS with clip data
  and the next program (`{title}`, `{next_title}`, `{next_start}`, …).
- **Ad breaks without graphics** – during commercials all layers on air go
  off; pages return with a single `TAKE` on the first regular clip.
- **Burn-in** – the VizRS `/output` page rendered by headless Chromium
  (without GPU) and overlaid onto video in ErsatzTV ffmpeg (ffmpeg wrapper)
  or via an ErsatzTV graphics element.
- **Live ingest** – an RTMP/SRT signal takes over the channel in place of
  the schedule (with VizRS graphics), and when it ends the program returns;
  live broadcasts can also be schedule and EPG items ([DOKUMENTACJA.md §1](docs/DOKUMENTACJA.md#1-jak-to-działa) (in Polish)).
- **Live API** (`:7700/api/live/*`) for the **channel panel** – studio
  signal status, TAKE OFF / BRING IN, LIVE broadcasts in the ErsatzTV schedule,
  and graphics rules; the operator's workstation is the channel panel (formerly
  VizRS Live, `panel/` directory), the sidecar has no panel of its own
  ([DOKUMENTACJA.md §1](docs/DOKUMENTACJA.md#1-jak-to-działa), [API.md §1](docs/API.md) (in Polish)).

The sidecar is a single Rust binary (`vizrs-cg`) alongside headless Chromium;
releases: `ghcr.io/sdorpl/vizrs-cg` image (amd64, arm64) and archives for Linux
x86_64 and arm64 ([DOKUMENTACJA.md §4](docs/DOKUMENTACJA.md#4-uruchamianie-w-dockerze), [§7](docs/DOKUMENTACJA.md#7-testy)).

## VizRS Suite

VizRS CG Playout is one of the VizRS suite applications, which are meant to be
**always compatible** with each other: [VizRS CG System](https://github.com/sdorpl/VizRS-CG-System) (graphics engine, Trio, `/output`), **VizRS CG Playout** (this repo – sidecar and channel panel in `panel/`, formerly VizRS Live), and [VizRS CG Artist](https://github.com/sdorpl/VizRS-CG-Artist) (graphics and animation editor). Interfaces and compatibility rules: [DOKUMENTACJA §1](docs/DOKUMENTACJA.md#pakiet-vizrs--zgodność-aplikacji).

| Repository | Role |
|---|---|
| [VizRS CG System](https://github.com/sdorpl/VizRS-CG-System) | graphics engine: Trio (page playout), `/output`, TCP 6100 / HTTP / SSE API |
| **VizRS CG Playout** (this repo) | VizRS integration for ErsatzTV channels (sidecar) and channel panel (`panel/`) over ErsatzTV legacy |
| [VizRS CG Artist](https://github.com/sdorpl/VizRS-CG-Artist) | standalone graphics and animation editor (Tauri 2), scenes for VizRS CG System |

With VizRS CG System, the application communicates only via the VizRS protocol (TCP 6100, `/output`), described in
[API.md](https://github.com/sdorpl/VizRS-CG-System/blob/main/docs/API.md) (in Polish) of VizRS; the panel uses
the sidecar Live API (`/api/live/*`, [DOKUMENTACJA.md §1](docs/DOKUMENTACJA.md#1-jak-to-działa), [API.md §1](docs/API.md)).

## Quick Start

```sh
# Stack with VizRS graphics:
COMPOSE_PROFILES=grafika docker compose up -d

# With channel panel:
COMPOSE_PROFILES=grafika docker compose -f docker-compose.yml -f docker-compose.live.yml up -d

# Without graphics (ErsatzTV with panel only):
docker compose -f docker-compose.yml -f docker-compose.live.yml up -d
```

Compose profiles in `docker-compose.yml`:
- no profile: ErsatzTV only (`seed` + `ersatztv`), without VizRS graphics;
- `grafika` profile: adds the VizRS engine (`:8788`, Trio at `/trio`) and sidecar (`:7700/health`);
- `ingest` profile (requires `grafika`): `ingest` service (RTMP/SRT) – `COMPOSE_PROFILES=grafika,ingest`.

In Portainer, the profile is enabled by the stack environment variable `COMPOSE_PROFILES`. The first start populates empty volumes with data from `seed/`:
a VizRS show and ErsatzTV channel 1 with VizRS graphics on test episodes.
For additional channels: add the **VizRS** graphics element to a schedule item or in channel **Deco**, then reset the playout. Before exposing ports, change `VIZRS_TOKEN` and `VIZRS_OUTPUT_TOKEN`.

## Documentation

| Document | Contents |
|---|---|
| [docs/DOKUMENTACJA.md](docs/DOKUMENTACJA.md) | full technical description and architecture: sidecar (§1–§8) and channel panel (§9–§15) |
| [docs/API.md](docs/API.md) | HTTP interface specification: sidecar Live API (§1), panel API (§2), VizRS Bridge (§3) |
| [docs/GUIDE.md](docs/GUIDE.md) | daily work of the channel operator |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) (in Polish) | administrator runbook: deployment, Docker/Portainer, hardware acceleration, backups, incidents, releases |
| [docs/STATUS.md](docs/STATUS.md) (in Polish) | current status and plan for upcoming steps |
| [docs/LUKI.md](docs/LUKI.md) (in Polish) | known gaps and limitations ordered G1 → G2 → G3 |
| [CHANGELOG.md](CHANGELOG.md) (in Polish) | product release history and panel release history |
| [docs/plany/](docs/plany/README.md) (in Polish) | development plans ([PLAN-mcr](docs/plany/PLAN-mcr.md) (in Polish)) and archive of completed plans |
| [docs/STRUKTURA.md](docs/STRUKTURA.md) (in Polish) | repository file map (sidecar and panel) |
| [CLAUDE.md](CLAUDE.md) (in Polish) | repository working rules for developers and agents (`AGENTS.md` – excerpt for Gemini) |
| [docs/AGENCI.md](docs/AGENCI.md) (in Polish) | division of roles and collaboration between Claude Code and Gemini (Antigravity CLI) in the VizRS suite |

## Panel (`panel/`, formerly VizRS Live)

Since 2026-11-15 this repo also contains the **channel panel** – previously a separate repo [VizRS-Live-Playout](https://github.com/sdorpl/VizRS-Live-Playout) (merge plan: [sdorpl/VizRS](https://github.com/sdorpl/VizRS) §3). A panel over **ErsatzTV legacy**: channels, schedule, playouts, media, EPG, mosaic, alarms, as-run log, channel graphics, and live slots – without the ErsatzTV web GUI.

```
 browser / window ──► vizrs-live (Rust, :8090) ──► ErsatzTV legacy (Docker internal network)
                      panel UI + proxy             └─ VizRS Bridge (C#, in legacy process)
                             └─ /api/cg/* ──► sidecar `cg` (:7700, Live API)
 viewers ──► proxy (Caddy, :8409) ──► legacy: only /iptv/*, /artwork/*, HDHomeRun (rest 403)
```

- **VizRS Bridge** (`panel/bridge/`, C#): plugin loaded into unmodified legacy (`DOTNET_STARTUP_HOOKS`), MediatR command dispatcher with allowlist `panel/bridge/commands.txt`.
- **vizrs-live** (`panel/server/`, dependency-free Rust): panel UI and proxy to the bridge and sidecar Live API; tokens never reach the browser.
- **Panel window** (`panel/desktop/`, Tauri 2; Linux `.deb`, `.rpm` and AppImage, Windows `-setup.exe` installer for all users, macOS `.dmg`): native panel client on the server – connects to the panel (e.g. via proxy with TLS and domain on a production server) using a token (`VIZRS_LIVE_TOKEN`).
- Deployment: single overlay `docker-compose.live.yml` (Portainer and docker compose) and `docker-compose.yml` with profiles. Local build: `panel/compose.build.yml`. Documentation: [docs/DOKUMENTACJA.md](docs/DOKUMENTACJA.md) (§9–§15), [docs/GUIDE.md](docs/GUIDE.md), [docs/RUNBOOK.md](docs/RUNBOOK.md).

## License

MIT – [LICENSE](LICENSE). Third-party components (fonts, libraries, images): [THIRD-PARTY.md](THIRD-PARTY.md). Description of the entire VizRS suite: [sdorpl/VizRS](https://github.com/sdorpl/VizRS). Works with [ErsatzTV](https://ersatztv.org) (legacy: Zlib, Next: MIT) without modifying its code – powered by ErsatzTV.
