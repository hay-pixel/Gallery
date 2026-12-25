#!/usr/bin/env bash
# Stage code only on an existing legacy host; no services, state, DB, or proxy changes.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root"; exit 1; }
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 22 ]]
command -v python3.12 >/dev/null
command -v corepack >/dev/null
command -v rsync >/dev/null
command -v ffmpeg >/dev/null
available="$(df -Pk /opt | awk 'NR==2 {print $4}')"
[[ "$available" -gt 8388608 ]] || { echo "At least 8 GiB free needed for staging"; exit 1; }
release="/opt/gallery/releases/staged-$(date -u +%Y%m%dT%H%M%S)-$$"
install -d -m 0755 "$release"
rsync -a --exclude=.git --exclude=node_modules --exclude=.venv --exclude=.tools --exclude='.env*' --exclude=dist --exclude=android/app/build "$root/" "$release/"
python3.12 -m venv "$release/.venv"
"$release/.venv/bin/pip" install --upgrade pip
"$release/.venv/bin/pip" install -r "$release/services/analysis/requirements-cpu.txt"
"$release/.venv/bin/pip" install -e "$release/services/analysis[runtime,ocr]" -e "$release/services/search" -e "$release/services/ollama"
(
 cd "$release/apps/gallery"
 [[ "$(corepack pnpm --version)" == 9.12.0 ]]
 corepack pnpm install --frozen-lockfile
 corepack pnpm check
 corepack pnpm test
 corepack pnpm build
 test -s dist/index.mjs
)
printf 'Staged release (not activated): %s\n' "$release"
