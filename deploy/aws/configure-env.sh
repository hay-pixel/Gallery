#!/usr/bin/env bash
# Generate strong secrets once. Never place them in Git, CLI args, or CI output.
set -euo pipefail
domain="${1:?Supply public DNS hostname}"
[[ "$domain" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$ ]] || { echo "Invalid DNS hostname" >&2; exit 1; }
install -d -m 0700 /etc/gallery
envfile=/etc/gallery/gallery-web.env
if [[ ! -f "$envfile" ]]; then
  umask 077
  password="$(openssl rand -hex 32)"
  jwt="$(openssl rand -hex 32)"
  enrollment="$(openssl rand -hex 32)"
  # A previous account without its env file is a recovery scenario, not permission to overwrite credentials.
  if mysql -Nse "SELECT User FROM mysql.user WHERE User='gallery' AND Host='127.0.0.1'" | grep -qx gallery; then
    echo "Existing gallery DB account but no env file; restore the original credentials" >&2; exit 1
  fi
  mysql <<SQL
CREATE DATABASE IF NOT EXISTS gallery CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'gallery'@'127.0.0.1' IDENTIFIED BY '$password';
GRANT ALL PRIVILEGES ON gallery.* TO 'gallery'@'127.0.0.1';
SQL
  cat > "$envfile" <<ENV
NODE_ENV=production
GALLERY_DEPLOYMENT_PROFILE=production
HOST=127.0.0.1
PORT=3000
AI_GATEWAY_URL=http://127.0.0.1:8002
DATABASE_URL=mysql://gallery:$password@127.0.0.1:3306/gallery
JWT_SECRET=$jwt
GALLERY_ENROLLMENT_CODE=$enrollment
GALLERY_PUBLIC_ORIGIN=https://$domain
GALLERY_WEB_RETURN_ORIGINS=https://$domain
GOOGLE_DRIVE_OAUTH_CLIENT_ID=
GOOGLE_DRIVE_OAUTH_CLIENT_SECRET=
GALLERY_APPROVED_MODELS_JSON='[{"id":"llama3.2:3b","name":"Llama 3.2 3B","description":"Private reasoning default"}]'
ENV
fi
chmod 600 "$envfile"
chown root:root "$envfile"
grep -Fxq "GALLERY_PUBLIC_ORIGIN=https://$domain" "$envfile" || { echo "Existing environment uses a different domain; review manually" >&2; exit 1; }
printf 'GALLERY_DOMAIN=%s\n' "$domain" > /etc/gallery/caddy.env
chmod 600 /etc/gallery/caddy.env
