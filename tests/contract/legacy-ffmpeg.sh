#!/usr/bin/env bash
# Contract tests that use ffmpeg, run on the ffmpeg of the ErsatzTV image (not the one of the system):
# options removed or changed in its newer versions fail here, not on the air.
# Needs the release binaries (cargo build --release) and Docker; no network, the repository is read-only.
#   tests/contract/legacy-ffmpeg.sh [test ...]      default: ingest zones, in parallel
#   LEGACY_IMAGE=ghcr.io/ersatztv/legacy:<version>  another image
set -euo pipefail
cd "$(dirname "$0")/../.."
IMAGE="${LEGACY_IMAGE:-ghcr.io/ersatztv/legacy:latest}"
NODE="$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")"
TARGET="$(readlink -f target)"
[ $# -gt 0 ] || set -- ingest zones
LOGS="$(mktemp -d)"
trap 'rm -rf "$LOGS"' EXIT

docker run --rm --entrypoint ffmpeg "$IMAGE" -version | sed -n 1p

pids=()
for name in "$@"; do
  # the tests skip themselves without ffmpeg, here that is an error; `node` in PATH is for their fake renderer
  docker run --rm --init --network none -u "$(id -u):$(id -g)" -e HOME=/tmp \
    -v "$PWD:/w:ro" -v "$TARGET:$TARGET:ro" -v "$NODE:/node:ro" -w /w --entrypoint sh "$IMAGE" -c \
    'PATH=/node/bin:$PATH; export PATH; ffmpeg -version >/dev/null && exec node --test "$0"' \
    "tests/contract/$name.test.mjs" >"$LOGS/$name" 2>&1 &
  pids+=("$!")
done
failed=0
i=0
for name in "$@"; do
  if wait "${pids[$i]}"; then echo "ok   $name"; else echo "FAIL $name"; failed=1; fi
  cat "$LOGS/$name"
  i=$((i + 1))
done
exit "$failed"
