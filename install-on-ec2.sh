#!/usr/bin/env bash
# Ubuntu 24.04 production installer; run on a dedicated host with explicit persistent EBS.
# sudo bash install-on-ec2.sh /dev/disk/by-id/... gallery.example.com
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root" >&2; exit 1; }
dev="${1:?Supply dedicated EBS device}"
domain="${2:?Supply public DNS hostname}"
source /etc/os-release
# This installer owns the entire dedicated host proxy and service layout. Never replace an existing shared proxy or legacy Gallery layout.
if systemctl is-active --quiet nginx || { [[ -d /opt/gallery ]] && [[ ! -L /opt/gallery/current ]] && [[ -n "$(find /opt/gallery -mindepth 1 -maxdepth 1 -print -quit)" ]]; }; then
  echo "Existing host detected. Stop here and use deploy/aws/EXISTING-HOST.md for an approved upgrade." >&2; exit 1
fi
[[ "$ID" == ubuntu && "$VERSION_ID" == 24.04 ]] || { echo "Ubuntu 24.04 required" >&2; exit 1; }
cd "$(dirname "$(readlink -f "$0")")"
source_dir="$PWD"
[[ -f apps/gallery/pnpm-lock.yaml && -f services/gateway.py ]] || exit 1
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends curl ca-certificates git rsync jq openssl python3.12 python3.12-venv python3-pip build-essential ffmpeg tesseract-ocr mysql-server caddy
if ! command -v node >/dev/null || [[ "$(node -p 'process.versions.node.split(".")[0]')" != 22 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x -o /tmp/gallery-node-setup.sh
  bash /tmp/gallery-node-setup.sh
  apt-get install -y nodejs
fi
command -v corepack >/dev/null || npm install --global corepack@0.31.0
corepack enable
corepack prepare pnpm@9.12.0 --activate
id gallery >/dev/null 2>&1 || useradd --system --home /var/lib/gallery --shell /usr/sbin/nologin gallery
bash deploy/aws/mount-ebs.sh "$dev"
bash deploy/aws/mysql-ebs.sh
bash deploy/aws/configure-env.sh "$domain"
if ! command -v ollama >/dev/null; then
  curl -fsSL https://ollama.com/install.sh -o /tmp/gallery-ollama-setup.sh
  sh /tmp/gallery-ollama-setup.sh
fi
[[ -x /usr/local/bin/ollama ]] || { echo "Expected /usr/local/bin/ollama" >&2; exit 1; }

# Isolated, timestamped release; don't modify running code during build.
release="/opt/gallery/releases/$(date -u +%Y%m%dT%H%M%S)-$$"
install -d -m 0755 /opt/gallery/releases "$release"
rsync -a --exclude=node_modules --exclude=.venv --exclude=.tools --exclude=.git --exclude=.env --exclude='*.env.local' --exclude=dist --exclude=android/app/build "$source_dir/" "$release/"
python3.12 -m venv "$release/.venv"
"$release/.venv/bin/pip" install --upgrade pip
"$release/.venv/bin/pip" install -r "$release/services/analysis/requirements-cpu.txt"
"$release/.venv/bin/pip" install -e "$release/services/analysis[runtime,ocr]" -e "$release/services/search" -e "$release/services/ollama"
(
  cd "$release/apps/gallery"
  corepack pnpm install --frozen-lockfile
  corepack pnpm check
  corepack pnpm build
  test -s dist/index.mjs
)
# Prime the analysis model once on persistent storage.
runuser -u gallery -- env HOME=/var/lib/gallery SORTER_ANALYSIS_MODEL_CACHE=/var/lib/gallery/cache/torch "$release/.venv/bin/python" -c 'from analysis_service.backends import TorchvisionResNet18Backend; TorchvisionResNet18Backend(cache_dir="/var/lib/gallery/cache/torch")'
systemctl stop gallery-web gallery-ai 2>/dev/null || true
systemctl stop ollama 2>/dev/null || true
if [[ -L /opt/gallery/current ]]; then
  bash deploy/aws/backup.sh
fi
# Only load this root-owned, generated environment for the reviewed migrations.
set -a
source /etc/gallery/gallery-web.env
set +a
(cd "$release/apps/gallery" && corepack pnpm exec drizzle-kit migrate --config=drizzle.config.ts)
for unit in ollama gallery-ai gallery-web; do install -m 0644 "deploy/aws/$unit.service" "/etc/systemd/system/$unit.service"; done
# Save previous code pointer for manual rollback (database rollback requires backup/compatibility review).
if [[ -L /opt/gallery/current ]]; then ln -sfn "$(readlink -f /opt/gallery/current)" /opt/gallery/previous; fi
ln -s "$release" /opt/gallery/current.new
mv -Tf /opt/gallery/current.new /opt/gallery/current
install -d /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironmentFile=/etc/gallery/caddy.env\n' > /etc/systemd/system/caddy.service.d/gallery.conf
install -m 0644 deploy/aws/Caddyfile /etc/caddy/Caddyfile
set -a; source /etc/gallery/caddy.env; set +a
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl daemon-reload
systemctl enable ollama gallery-ai gallery-web mysql caddy
systemctl restart ollama
for i in {1..30}; do curl -fsS http://127.0.0.1:11434/api/tags >/dev/null && break; sleep 2; done
ollama pull llama3.2:3b
ollama pull nomic-embed-text
systemctl restart gallery-ai gallery-web caddy
bash deploy/aws/verify-host.sh
echo "Deployment services verified. Verify external HTTPS and device acceptance separately."
