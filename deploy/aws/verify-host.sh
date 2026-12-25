#!/usr/bin/env bash
set -euo pipefail
mountpoint -q /var/lib/gallery
mountpoint -q /var/lib/mysql
for svc in mysql ollama gallery-ai gallery-web caddy; do
  systemctl is-enabled --quiet "$svc"
  systemctl is-active --quiet "$svc"
done
for i in {1..30}; do
  if curl -fsS http://127.0.0.1:3000/api/health | jq -e '.ok == true' >/dev/null &&
    curl -fsS http://127.0.0.1:8002/health | jq -e '.analysis_service == true and .search_service == true and .ollama.reachable == true' >/dev/null; then break; fi
  [[ "$i" != 30 ]] || exit 1
  sleep 2
done
curl -fsS http://127.0.0.1:11434/api/tags | jq -e '.models | any(.name == "llama3.2:3b")' >/dev/null
for port in 3000 8002 11434 3306; do
  ss -H -ltn "sport = :$port" | awk -v p="$port" 'BEGIN{ok=0} $4 == "127.0.0.1:"p {ok=1;next} {bad=1} END{exit !(ok&&!bad)}'
done
echo "Private services healthy and bound to loopback."
