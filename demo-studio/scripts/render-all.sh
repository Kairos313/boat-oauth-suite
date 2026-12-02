#!/usr/bin/env bash
# Bundle → render (silent H.264) → synthesise audio from the beat sheets → mux.
#   bash scripts/render-all.sh            # all five films
#   bash scripts/render-all.sh XHook      # one composition id
# Tuned for a 4-core / ~2 GB-free box: existing Chromium, concurrency 2, and frames
# rendered before encoding so Chromium and x264 never hold memory at the same time.
set -euo pipefail
cd "$(dirname "$0")/.."

# The headless shell of the Chromium build already cached on this machine. The full
# `chromium-1255/chrome-linux64/chrome` binary also works (CHROME_MODE=chrome-for-testing)
# but intermittently drops raster tiles in captured frames, so it is not the default.
CHROME="${CHROME:-/home/user/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell}"
CHROME_MODE="${CHROME_MODE:-headless-shell}"
OUT_FINAL="${OUT_FINAL:-../demo-videos}"
ONLY="${1:-}"

FILMS=(
  "Flagship:01-backseat-flagship-launch"
  "XHook:02-backseat-x-autoplay-hook"
  "ChaosKillSwitch:03-backseat-chaos-vs-killswitch"
  "ArchitectureTeardown:04-backseat-architecture-teardown"
  "VerticalReel:05-backseat-vertical-reel"
  "RewindHook:06-rewind-x-autoplay-hook"
  "MultiverseHook:07-multiverse-x-autoplay-hook"
)

mkdir -p out/silent out/audio "$OUT_FINAL"
npx remotion bundle src/index.ts --out-dir=build >/dev/null
node scripts/score-sfx.mjs ${ONLY:+"$ONLY"}

for entry in "${FILMS[@]}"; do
  id="${entry%%:*}"
  file="${entry##*:}"
  if [[ -n "$ONLY" && "$ONLY" != "$id" ]]; then continue; fi
  echo "── render $id → $file.mp4"
  npx remotion render build "$id" "out/silent/$file.mp4" \
    --browser-executable="$CHROME" --chrome-mode="$CHROME_MODE" \
    --concurrency=2 --codec=h264 --pixel-format=yuv420p --crf=18 \
    --image-format=png --color-space=bt709 --x264-preset=faster --disallow-parallel-encoding \
    --muted --log=error
  ffmpeg -hide_banner -loglevel error -y \
    -i "out/silent/$file.mp4" -i "out/audio/$file.wav" \
    -c:v copy -c:a aac -b:a 192k -shortest -movflags +faststart \
    "$OUT_FINAL/$file.mp4"
  echo "   done: $OUT_FINAL/$file.mp4"
  node scripts/glitch-scan.mjs "$OUT_FINAL/$file.mp4" || echo "   !! suspect frames above: inspect them"
done
