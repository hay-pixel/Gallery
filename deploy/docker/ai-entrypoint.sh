#!/bin/sh
set -eu
mkdir -p /var/lib/gallery/analysis /var/lib/gallery/uploads
# Named volumes start as root; drop privileges after preparing writable paths.
if [ "$(id -u)" -eq 0 ]; then
  chown -R gallery:gallery /var/lib/gallery
  if command -v runuser >/dev/null 2>&1; then
    exec runuser -u gallery -- "$@"
  fi
  exec su -s /bin/sh gallery -c 'exec "$0" "$@"' -- "$@"
fi
exec "$@"
