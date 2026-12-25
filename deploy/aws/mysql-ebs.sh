#!/usr/bin/env bash
# Run only on the designated Gallery EC2 host. Preserve original datadir on root disk.
set -euo pipefail
mountpoint -q /var/lib/gallery
target=/var/lib/gallery/mysql
install -d -o mysql -g mysql -m 0750 "$target"
if ! mountpoint -q /var/lib/mysql; then
  systemctl stop mysql
  if [[ -z "$(find "$target" -mindepth 1 -maxdepth 1 -print -quit)" ]]; then
    rsync -aHAX --numeric-ids /var/lib/mysql/ "$target/"
  elif [[ ! -d "$target/mysql" ]]; then
    echo "Existing EBS MySQL directory is incomplete; inspect manually." >&2; exit 1
  fi
  mount --bind "$target" /var/lib/mysql
fi
[[ "$(stat -c '%d:%i' "$target")" == "$(stat -c '%d:%i' /var/lib/mysql)" ]] || { echo "Wrong MySQL mount" >&2; exit 1; }
existing="$(awk '$2 == "/var/lib/mysql" {print $1}' /etc/fstab)"
[[ -z "$existing" || "$existing" == "$target" ]] || { echo "Conflicting MySQL mount" >&2; exit 1; }
[[ -n "$existing" ]] || echo "$target /var/lib/mysql none bind,x-systemd.requires-mounts-for=/var/lib/gallery 0 0" >> /etc/fstab
install -d /etc/systemd/system/mysql.service.d
printf '[Unit]\nRequiresMountsFor=/var/lib/gallery /var/lib/mysql\n' > /etc/systemd/system/mysql.service.d/gallery-storage.conf
printf '[mysqld]\nbind-address=127.0.0.1\nmysqlx-bind-address=127.0.0.1\n' > /etc/mysql/mysql.conf.d/gallery.cnf
systemctl daemon-reload
systemctl enable --now mysql
