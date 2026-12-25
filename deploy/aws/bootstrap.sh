#!/usr/bin/env bash
# Use the single canonical installer; do not maintain duplicate bootstrap paths.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
exec bash "$root/install-on-ec2.sh" "$@"
