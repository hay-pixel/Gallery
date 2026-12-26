#!/usr/bin/env bash
# Read-only host inventory; no account details, secrets, installations or changes.
set -euo pipefail
echo "=== Gallery testing host ==="
hostname
uname -m
nproc
free -h
df -h /
echo "=== Tool availability ==="
for tool in git node pnpm python3 uv ffmpeg ffprobe curl ssh mysql caddy nginx ollama docker; do
  command -v "$tool" || true
done
echo "=== Relevant listening TCP ports (no process arguments) ==="
ss -ltn | awk 'NR == 1 || $4 ~ /:(22|80|443|3000|3001|3306|8000|8002|18002|11434)$/'
