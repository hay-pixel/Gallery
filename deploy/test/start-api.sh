#!/usr/bin/env bash
# Test gateway only. Does not provision services, modify firewall or migrate data.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
envfile="${1:?Pass a private test environment file outside the repository}"
envfile="$(realpath "$envfile")"
[[ -f "$envfile" && "$(stat -c %u "$envfile")" == "$(id -u)" && "$(stat -c %a "$envfile")" == 600 ]] || { echo "Environment file must be owned by current user, mode 600" >&2; exit 2; }
case "$envfile" in "$root"/*) echo "Keep credentials outside Git" >&2; exit 2;; esac
set -a
# Trusted operator-owned file; no credentials are printed.
. "$envfile"
set +a
export NODE_ENV=production GALLERY_DEPLOYMENT_PROFILE=production HOST=127.0.0.1 PORT=3000 AI_GATEWAY_URL=http://127.0.0.1:8002 GALLERY_ALLOW_TEST_SCHEME=1
node -e 'try { const u = new URL(process.env.DATABASE_URL); if (u.protocol !== "mysql:" || u.pathname !== "/gallery_test" || !["127.0.0.1","localhost"].includes(u.hostname)) throw new Error(); } catch { console.error("Use an isolated local gallery_test database"); process.exit(2); }'
cd "$root/apps/gallery"
[[ -f dist/index.mjs ]] || { echo "Build the Node API first" >&2; exit 1; }
exec node dist/index.mjs
