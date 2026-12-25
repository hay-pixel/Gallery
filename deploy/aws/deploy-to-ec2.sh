#!/usr/bin/env bash
# Deploy an exact Git revision using SSH host verification. No automatic root-disk fallback.
set -euo pipefail
host="${1:?SSH host}"; device="${2:?Dedicated EBS device}"; domain="${3:?Public hostname}"
[[ "$host" =~ ^[A-Za-z0-9.-]+$ && "$device" =~ ^/dev/[A-Za-z0-9_./-]+$ && "$domain" =~ ^[A-Za-z0-9.-]+$ ]] || exit 1
user="${GALLERY_SSH_USER:-ubuntu}"
[[ "$user" =~ ^[A-Za-z0-9_-]+$ ]] || exit 1
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
bundle="$(mktemp)"; trap 'rm -f "$bundle"' EXIT
git archive --format=tar.gz HEAD > "$bundle"
opts=(-o BatchMode=yes -o StrictHostKeyChecking=yes)
[[ -z "${GALLERY_SSH_KEY:-}" ]] || opts+=(-i "$GALLERY_SSH_KEY")
remote="$(ssh "${opts[@]}" "$user@$host" 'mktemp -d /tmp/gallery-release.XXXXXXXX')"
[[ "$remote" =~ ^/tmp/gallery-release\.[a-zA-Z0-9]+$ ]] || exit 1
scp "${opts[@]}" "$bundle" "$user@$host:$remote/bundle.tar.gz"
init="${GALLERY_INITIALIZE_EBS:-0}"; [[ "$init" == 0 || "$init" == 1 ]] || exit 1
ssh "${opts[@]}" "$user@$host" "set -e; cd '$remote'; tar -xzf bundle.tar.gz; rm bundle.tar.gz; sudo -n env GALLERY_INITIALIZE_EBS=$init bash install-on-ec2.sh '$device' '$domain'; cd /tmp; rm -rf '$remote'"
