// `area: auto` with the ffmpeg overlay (PLAN-strefy S3b): graphics leaving
// the zones of a run widen them in the middle of the piece, the overlay stops
// the run and the next one, from where the piece is, overlays the frames in the
// new zones – one HLS playlist, timestamps going on. A fake native renderer
// draws the graphics; a real ffmpeg (VIZRS_TEST_FFMPEG or `ffmpeg` in PATH)
// transcodes; skipped without it.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { CLIENT, startSidecar } from "./sidecar.mjs";

const WRAPPER = process.env.VIZRS_FFMPEG_BIN || fileURLToPath(new URL("../../target/release/vizrs-ffmpeg", import.meta.url));

function findFfmpeg() {
  const candidate = process.env.VIZRS_TEST_FFMPEG || "ffmpeg";
  try {
    execFileSync(candidate, ["-hide_banner", "-version"], { stdio: "ignore" });
    return candidate;
  } catch {
    return null;
  }
}
const FFMPEG = findFfmpeg();
const FFPROBE = FFMPEG && path.join(path.dirname(FFMPEG), "ffprobe").replace(/^ffprobe$/, "ffprobe");

// A full picture every frame: a red box always, a green one far from it once
// the file `wide` is there (an animation going beyond the page's footprint).
const RENDERER = `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
const [w, h] = args[args.indexOf("--size") + 1].split("x").map(Number);
const header = Buffer.alloc(16); header.write("VZR1"); header[4] = 1; header[5] = 3;
header.writeUInt32LE(w, 8); header.writeUInt32LE(h, 12);
const box = (px, x0, y0, x1, y1, rgba) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set(rgba, (y * w + x) * 4); };
let rest = "";
process.stdin.on("data", (d) => {
  rest += d;
  let i;
  while ((i = rest.indexOf("\\n")) >= 0) {
    const line = rest.slice(0, i); rest = rest.slice(i + 1);
    if (line === "Q") process.exit(0);
    if (!line.startsWith("F ")) continue;
    const px = Buffer.alloc(w * h * 4);
    box(px, 40, 100, 160, 120, [255, 0, 0, 255]);
    if (fs.existsSync(process.env.FAKE_DIR + "/wide")) box(px, 200, 10, 300, 40, [0, 255, 0, 255]);
    process.stdout.write(Buffer.concat([header, px]));
  }
});
`;

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

function pixel(file, x, y) {
  const raw = execFileSync(FFMPEG, ["-v", "error", "-i", file, "-frames:v", "1", "-vf", `crop=2:2:${x}:${y}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  return [...raw.subarray(0, 3)];
}

/** `POST /ingest` of a live source for `seconds`: ffmpeg's MPEG-TS at the clock, a yellow picture. */
function liveSource(t, cg, seconds) {
  const source = spawn(FFMPEG, [
    "-v", "error", "-re", "-f", "lavfi", "-i", "color=c=yellow:s=320x180:r=25", "-f", "lavfi", "-i", "sine=f=220:sample_rate=48000",
    "-t", String(seconds), "-c:v", "libx264", "-preset", "ultrafast", "-g", "25", "-c:a", "aac", "-f", "mpegts", "pipe:1",
  ], { stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => source.kill("SIGKILL"));
  const socket = net.connect(cg.port, "127.0.0.1", () => {
    socket.write("POST /ingest?channel=1 HTTP/1.0\r\nHost: cg\r\nAuthorization: Bearer ing\r\n\r\n");
    source.stdout.pipe(socket);
  });
  socket.on("error", () => {});
  t.after(() => socket.destroy());
}

for (const live of [false, true]) {
test(live
  ? "area auto with a live takeover: zones widened in the middle of a live run restart it, the graphics come out whole"
  : "area auto: graphics beyond the zones widen them in the middle of the piece, the next run overlays them", { skip: !FFMPEG && "no ffmpeg", timeout: 90000 }, async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "vizrs-zones-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "vizrs-render");
  writeFileSync(bin, RENDERER);
  chmodSync(bin, 0o755);
  // The page on air has a footprint already (its red box): the first run gets that zone only.
  mkdirSync(path.join(dir, "vizrs-live"));
  writeFileSync(path.join(dir, "vizrs-live", "footprints.json"), JSON.stringify({ version: 2, pages: { "p9:4001@320x180": ["160x64+16+80"] } }));
  const vizrs = net.createServer((socket) => {
    // the sidecar stopped at the end of the test may reset it
    socket.on("error", () => {});
    let rest = "";
    socket.on("data", (d) => {
      rest += d;
      let i;
      while ((i = rest.indexOf("\n")) >= 0) {
        const line = rest.slice(0, i);
        rest = rest.slice(i + 1);
        socket.write(line.endsWith("STATE") ? 'OK {"layers":[{"layer":"main","page":{"id":"p9","number":4001},"since":1}]}\n' : "OK\n");
      }
    });
  });
  await listen(vizrs);
  t.after(() => vizrs.close());

  const media = path.join(dir, "news.mp4");
  execFileSync(FFMPEG, [
    "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=25", "-f", "lavfi", "-i", "sine=f=440:sample_rate=48000",
    "-t", "30", "-c:v", "libx264", "-preset", "ultrafast", "-g", "25", "-c:a", "aac", "-shortest", media,
  ]);
  const out = path.join(dir, "transcode", "1");
  mkdirSync(out, { recursive: true });

  const cg = await startSidecar(
    {
      vizrs: { address: `127.0.0.1:${vizrs.address().port}`, token: "" },
      output_url: "http://127.0.0.1:9/output",
      lead_seconds: 0.4,
      in_seconds: 0,
      out_seconds: -1,
      renderer: "native",
      renderer_bin: bin,
      area: "auto",
      etv_config: dir,
      ...(live ? { ingest_token: "ing" } : {}),
    },
    { FAKE_DIR: dir },
  );
  t.after(cg.stop);

  // ErsatzTV stand-in: the canvas request starts the script element of the item.
  const etv = http.createServer((request, response) => {
    const child = spawn(CLIENT, [`${cg.url}/etv?channel=1`]);
    child.stdout.resume();
    child.stdin.end(JSON.stringify({ Resolution: { Width: 320, Height: 180 }, FrameRate: 25, MediaItem_Path: media, MediaItem_Title: "News" }));
    response.writeHead(200);
    response.flushHeaders();
    response.on("close", () => child.kill());
  });
  const etvPort = await listen(etv);
  t.after(() => etv.close());

  if (live) {
    liveSource(t, cg, 40);
    const deadline = Date.now() + 15000;
    while (!(await (await fetch(`${cg.url}/ingest/state?channel=1`)).json()).live) {
      assert.ok(Date.now() < deadline, `the source goes live\n${cg.logs()}`);
      await sleep(200);
    }
  }
  // The piece as ErsatzTV Next builds it; without live ingest in the sidecar the runs serve the zones only.
  const headers = "x-etv-channel:1\r\nx-etv-offset-ms:0\r\nx-etv-duration-ms:14000\r\nx-etv-frame-rate:25/1\r\n";
  const piece = spawn(WRAPPER, [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-readrate", "1.0", "-i", media,
    "-headers", headers, "-i", `http://127.0.0.1:${etvPort}/internal/graphics/1/7?exp=1&sig=x`,
    "-filter_complex", "[0:0]fps=25,setsar=1[v_m0];[1:0]format=yuva420p[v_s0];[v_m0][v_s0]overlay=x=0:y=0:format=auto[v_o0]",
    "-map", "[v_o0]", "-map", "0:1", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-ac", "2", "-t", "14000ms", "-g", "50",
    "-f", "hls", "-hls_time", "2", "-hls_list_size", "0", "-hls_segment_filename", path.join(out, "live%06d.ts"), "-hls_segment_type", "mpegts",
    "-hls_flags", "program_date_time+omit_endlist+append_list+independent_segments", "-hls_segment_options", "mpegts_flags=+initial_discontinuity",
    path.join(out, "live.m3u8"),
  ], { env: { PATH: process.env.PATH, VIZRS_FFMPEG: FFMPEG, VIZRS_CG_URL: cg.url, VIZRS_FFMPEG_INGEST: "1" }, stdio: ["ignore", "ignore", "pipe"] });
  const pieceLog = [];
  piece.stderr.on("data", (chunk) => pieceLog.push(chunk));
  t.after(() => piece.kill("SIGKILL"));
  const pieceExit = new Promise((resolve) => piece.once("exit", resolve));

  await sleep(5000);
  const before = await (await fetch(`${cg.url}/health`)).json();
  assert.deepEqual(before.zones.runs.map((r) => [r.zones, r.widenings]), [["160x64+16+80", 0]], `the zone of the page\n${cg.logs()}`);
  writeFileSync(path.join(dir, "wide"), "1");

  const code = await pieceExit;
  const log = Buffer.concat(pieceLog).toString();
  assert.equal(code, 0, log);
  if (live) {
    // Before 2026-11-18 a live run kept the zones it started with: the sidecar held
    // their frames (graphics outside them) and the picture came out torn.
    assert.match(log, /live from 0\.0 s of the piece/, log);
    assert.match(log, /live run restarted for new graphics zones/, log);
    assert.doesNotMatch(log, /gave no picture/, log);
  } else {
    assert.match(log, /piece restarted for new graphics zones after \d+\.\d s/, log);
  }
  // Seen in the picture streamed, not at the next learning step: the run stops before a frame cut off.
  // With a live run either may come first (on CI the learning step 5 s in did, 3 of 3) – the live
  // checks above (run restarted, no gap in the picture) are what that variant is about.
  const widened = live
    ? /graphics zones( widened to|: the whole channel) .*\((graphics outside the zones, frames held|page \S+ outside the zones)\)/
    : /graphics zones( widened to|: the whole channel) .*\(graphics outside the zones, frames held\)/;
  assert.match(cg.logs(), widened, cg.logs());

  // One playlist of the whole piece, timestamps going on across the runs.
  const playlist = readFileSync(path.join(out, "live.m3u8"), "utf8");
  const segments = [...playlist.matchAll(/#EXTINF:([\d.]+),\s*\n(?:#.*\n)*(live\d+\.ts)/g)].map((m) => [m[2], Number(m[1])]);
  const total = segments.reduce((sum, [, length]) => sum + length, 0);
  assert.ok(Math.abs(total - 14) < 0.3, `the piece is 14 s long: ${total}\n${playlist}`);
  let end = null;
  const green = [];
  for (const [name] of segments) {
    const file = path.join(out, name);
    assert.ok(existsSync(file), name);
    const probe = execFileSync(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=start_time,duration", "-of", "csv=p=0", file]).toString();
    const [start, duration] = probe.trim().split("\n").filter(Boolean)[0].split(",").map(Number);
    if (end !== null) assert.ok(Math.abs(start - end) < 0.1, `${name} starts where the one before ends: ${start} vs ${end}`);
    end = start + duration;
    const [r, g, b] = pixel(file, 250, 25);
    green.push(g > 200 && r < 60 && b < 60);
  }
  // The red box in its zone; the green one, outside it, overlaid after the widening (before
  // S3b it stayed cut off until the end of the run, here the whole piece).
  assert.deepEqual(pixel(path.join(out, segments[segments.length - 1][0]), 100, 110).map((v) => v > 128), [true, false, false], "the red box");
  assert.ok(!green[0] && green[green.length - 1], `green only after the widening: ${JSON.stringify(green)}\n${log}\n${cg.logs()}`);
  if (live) {
    const [r, g, b] = pixel(path.join(out, segments[segments.length - 1][0]), 160, 150);
    assert.ok(r > 200 && g > 200 && b < 80, `the studio's yellow picture under the graphics: ${[r, g, b]}`);
  }
});
}

// Nothing drawn until the file `on` is there, then a red bar growing by 2 px
// every frame drawn, 60 frames long: the output says which frame it shows.
const ENTRANCE = RENDERER.replace(/box\(px, 40[\s\S]*?\n    if .*\n/, `if (fs.existsSync(process.env.FAKE_DIR + "/on")) {
      global.n = Math.min((global.n || 0) + 1, 60);
      box(px, 40, 100, 40 + 2 * global.n, 120, [255, 0, 0, 255]);
    }
`);

/** Length (px) of the red bar in every frame of the segments, in order. */
function bars(files) {
  const raw = execFileSync(FFMPEG, ["-v", "error", "-i", `concat:${files.join("|")}`, "-vf", "crop=160:2:40:108,scale=160:1", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 28 });
  const lengths = [];
  for (let at = 0; at + 480 <= raw.length; at += 480) {
    let length = 0;
    while (length < 160 && raw[at + length * 3] > 128) length++;
    lengths.push(length);
  }
  return lengths;
}

for (const element of [true, false]) {
test(`area auto, an empty antenna: a small zone, the first page taken in costs one new run and comes in whole (${element ? "a piece with" : "a piece without"} a VizRS element)`, { skip: !FFMPEG && "no ffmpeg", timeout: 90000 }, async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "vizrs-entrance-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "vizrs-render");
  writeFileSync(bin, ENTRANCE);
  chmodSync(bin, 0o755);
  mkdirSync(path.join(dir, "vizrs-live"));
  writeFileSync(path.join(dir, "vizrs-live", "footprints.json"), JSON.stringify({ version: 2, pages: { "p9:4001@320x180": ["160x64+16+80"] } }));
  const on = path.join(dir, "on");
  const vizrs = net.createServer((socket) => {
    let rest = "";
    socket.on("error", () => {});
    socket.on("data", (d) => {
      rest += d;
      let i;
      while ((i = rest.indexOf("\n")) >= 0) {
        const line = rest.slice(0, i);
        rest = rest.slice(i + 1);
        const layers = existsSync(on) ? '{"layer":"main","page":{"id":"p9","number":4001},"since":1}' : "";
        socket.write(line.endsWith("STATE") ? `OK {"layers":[${layers}]}\n` : "OK\n");
      }
    });
  });
  await listen(vizrs);
  t.after(() => vizrs.close());
  const media = path.join(dir, "news.mp4");
  execFileSync(FFMPEG, [
    "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=25", "-f", "lavfi", "-i", "sine=f=440:sample_rate=48000",
    "-t", "30", "-c:v", "libx264", "-preset", "ultrafast", "-g", "25", "-c:a", "aac", "-shortest", media,
  ]);
  const out = path.join(dir, "transcode", "1");
  mkdirSync(out, { recursive: true });
  const cg = await startSidecar(
    {
      vizrs: { address: `127.0.0.1:${vizrs.address().port}`, token: "" }, output_url: "http://127.0.0.1:9/output",
      lead_seconds: 5, in_seconds: 0, out_seconds: -1, renderer: "native", renderer_bin: bin, area: "auto", etv_config: dir,
      ...(element ? {} : { ingest_token: "ing", ingest_anytime: true, panel_token: "panel-test" }),
    },
    { FAKE_DIR: dir, ...(element ? {} : { VIZRS_INGEST: "1=rtmp://127.0.0.1:9/live/key" }) },
  );
  t.after(cg.stop);
  const etv = http.createServer((request, response) => {
    const child = spawn(CLIENT, [`${cg.url}/etv?channel=1`]);
    child.stdout.resume();
    child.stdin.end(JSON.stringify({ Resolution: { Width: 320, Height: 180 }, FrameRate: 25, MediaItem_Path: media, MediaItem_Title: "News" }));
    response.writeHead(200);
    response.flushHeaders();
    response.on("close", () => child.kill());
  });
  const etvPort = await listen(etv);
  t.after(() => etv.close());

  const started = Date.now();
  writeFileSync(path.join(out, "live.m3u8"), `#EXTM3U\n#EXT-X-VERSION:6\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:4.000000,\n#EXT-X-PROGRAM-DATE-TIME:${new Date(started - 4000).toISOString()}\nseed000000.ts\n`);
  const canvas = ["-headers", "x-etv-channel:1\r\nx-etv-offset-ms:0\r\nx-etv-duration-ms:20000\r\nx-etv-frame-rate:25/1\r\n", "-i", `http://127.0.0.1:${etvPort}/internal/graphics/1/7?exp=1&sig=x`];
  const piece = spawn(WRAPPER, [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-readrate", "1.0", "-i", media, ...(element ? canvas : []),
    "-filter_complex", element ? "[0:0]fps=25,setsar=1[v_m0];[1:0]format=yuva420p[v_s0];[v_m0][v_s0]overlay=x=0:y=0:format=auto[v_o0]" : "[0:0]fps=25,scale=320:180,setsar=1[v_o0]",
    "-map", "[v_o0]", "-map", "0:1", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-ac", "2", "-t", "20000ms", "-g", "50",
    "-f", "hls", "-hls_time", "2", "-hls_list_size", "0", "-hls_segment_filename", path.join(out, "live%06d.ts"), "-hls_segment_type", "mpegts",
    "-hls_flags", "program_date_time+omit_endlist+append_list+independent_segments", "-hls_segment_options", "mpegts_flags=+initial_discontinuity",
    path.join(out, "live.m3u8"),
  ], { env: { PATH: process.env.PATH, VIZRS_FFMPEG: FFMPEG, VIZRS_CG_URL: cg.url, VIZRS_FFMPEG_INGEST: "1" }, stdio: ["ignore", "ignore", "pipe"] });
  const pieceLog = [];
  piece.stderr.on("data", (chunk) => pieceLog.push(chunk));
  t.after(() => piece.kill("SIGKILL"));
  const pieceExit = new Promise((resolve) => piece.once("exit", resolve));

  await sleep(5000);
  if (element) {
    const { zones } = await (await fetch(`${cg.url}/health`)).json();
    assert.deepEqual(zones.runs.map((r) => r.zones), ["64x64+0+0"], `a small zone on an empty antenna\n${cg.logs()}`);
  }
  writeFileSync(on, "1");
  const taken = Date.now();
  const code = await pieceExit;
  const log = Buffer.concat(pieceLog).toString();
  const all = `${log}\n${cg.logs()}`;
  assert.equal(code, 0, all);
  assert.equal([...log.matchAll(element ? /piece restarted for new graphics zones/g : /VizRS graphics over the piece from/g)].length, 1, `one new run\n${all}`);
  assert.doesNotMatch(log, /gave no picture/, all);
  assert.match(cg.logs(), /graphics zones (widened to )?160x64\+16\+80/, all);
  assert.doesNotMatch(cg.logs(), /off the end of the run before|without graphics since the run before/, all);
  assert.doesNotMatch(cg.logs(), /the whole channel/, all);

  const playlist = readFileSync(path.join(out, "live.m3u8"), "utf8");
  const files = [...playlist.matchAll(/^(live\d+\.ts)$/gm)].map((m) => path.join(out, m[1]));
  const seen = bars(files);
  assert.ok(Math.abs(seen.length - 500) <= 3, `no frame of the piece lost or repeated by the switch: ${seen.length}\n${all}`);
  const first = seen.findIndex((l) => l > 0);
  // Frame n of the piece shows the graphics of `lead_seconds` before its air time.
  const late = first / 25 - 5 - (taken - started) / 1000;
  t.diagnostic(`frames ${seen.length}, the entrance ${late.toFixed(2)} s off its place, the bar: ${seen.filter((l) => l > 0 && l < 120).join(" ")}`);
  assert.ok(Math.abs(late) < 1, `the entrance at its place on the timeline: ${late}\n${all}`);
  assert.ok(first > 0 && seen[first] <= 6, `the entrance from its first frames: ${seen[first]}\n${all}`);
  const steps = seen.slice(first, seen.indexOf(120, first) + 1).map((l, i, a) => (i ? l - a[i - 1] : 2));
  assert.ok(steps.every((s) => s >= 0 && s <= 6), `the entrance without a jump: ${steps.join(" ")}\n${all}`);
  assert.ok(seen.slice(first + steps.length).every((l) => l === 120), `the graphics stay on air\n${all}`);
});
}
