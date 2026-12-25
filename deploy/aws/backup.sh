#!/usr/bin/env bash
# Offline application backup; stop API and gateway first for consistent SQLite and records.
set -euo pipefail
mountpoint -q /var/lib/gallery
if systemctl is-active --quiet gallery-web || systemctl is-active --quiet gallery-ai; then
  echo "Stop gallery-web and gallery-ai first" >&2; exit 1
fi
umask 077
dir="/var/lib/gallery/backups/$(date -u +%Y%m%dT%H%M%SZ)"
install -d -o root -g root -m 0700 "$dir"
mysqldump --single-transaction --databases gallery | gzip > "$dir/gallery.sql.gz"
tar -C /var/lib/gallery -czf "$dir/state.tar.gz" analysis uploads imports $(find /var/lib/gallery -maxdepth 1 -name 'search.sqlite3*' -printf '%f ')
tar -C /etc -czf "$dir/config.tar.gz" gallery
(cd "$dir" && sha256sum ./*.gz > SHA256SUMS)
printf 'Backup complete: %s\n' "$dir"
