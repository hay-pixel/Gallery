#!/usr/bin/env bash
# Mount an explicitly selected, dedicated EBS filesystem. Never format implicitly.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root" >&2; exit 1; }
dev="$(readlink -f "${1:?Supply the dedicated EBS block device (prefer /dev/disk/by-id/...)}")"
target=/var/lib/gallery
[[ -b "$dev" ]] || { echo "Not a block device" >&2; exit 1; }
# Reject root disk (including its parent), partitions with mounted children, and other mounted filesystems.
root_src="$(findmnt -nro SOURCE /)"
root_src="$(readlink -f "$root_src")"
if lsblk -snrpo NAME "$root_src" | grep -Fxq "$dev"; then echo "Refusing root disk" >&2; exit 1; fi
mkdir -p "$target"
if mountpoint -q "$target"; then
  [[ "$(readlink -f "$(findmnt -nro SOURCE "$target")")" == "$dev" ]] || { echo "Wrong data volume mounted" >&2; exit 1; }
else
  [[ -z "$(find "$target" -mindepth 1 -maxdepth 1 -print -quit)" ]] || { echo "Existing unmounted state; refusing to obscure it" >&2; exit 1; }
  if lsblk -nrpo MOUNTPOINTS "$dev" | grep -q '[^[:space:]]'; then echo "Volume or child is already mounted" >&2; exit 1; fi
  [[ "$(lsblk -nrpo NAME "$dev" | wc -l)" == 1 ]] || { echo "Partitioned disk; specify intended partition" >&2; exit 1; }
  if ! blkid "$dev" >/dev/null 2>&1; then
    [[ "${GALLERY_INITIALIZE_EBS:-0}" == 1 ]] || { echo "Blank volume; set GALLERY_INITIALIZE_EBS=1 only for new data volume" >&2; exit 1; }
    [[ -z "$(wipefs -n --noheadings -o TYPE "$dev")" ]] || { echo "Existing signature; refusing format" >&2; exit 1; }
    mkfs.ext4 -L gallery-data "$dev"
  fi
  [[ "$(blkid -s TYPE -o value "$dev")" == ext4 ]] || { echo "Expected ext4" >&2; exit 1; }
  mount "$dev" "$target"
fi
uuid="$(blkid -s UUID -o value "$dev")"
entry="UUID=$uuid $target ext4 defaults 0 2"
existing="$(awk -v p="$target" '$2 == p {print $1}' /etc/fstab)"
[[ -z "$existing" || "$existing" == "UUID=$uuid" ]] || { echo "Conflicting fstab entry" >&2; exit 1; }
[[ -n "$existing" ]] || printf '%s\n' "$entry" >> /etc/fstab
chown root:gallery "$target"
chmod 1775 "$target" # gallery can create SQLite; sticky bit protects root/mysql-owned entries
install -d -o root -g root -m 0700 "$target/backups"
for dir in analysis ollama ollama/models uploads imports cache cache/torch; do
  install -d -o gallery -g gallery -m 0750 "$target/$dir"
done
mountpoint -q "$target"
