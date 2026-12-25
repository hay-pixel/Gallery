#!/usr/bin/env bash
# On the E2-micro, forward its private 8002 to dev-workstation-n4's private 18002.
# Use an operator-authorized SSH alias with independently verified known_hosts.
set -euo pipefail
worker="${1:?Usage: bash deploy/test/connect-worker.sh VERIFIED_SSH_ALIAS}"
[[ "$worker" =~ ^[A-Za-z0-9_.@-]+$ && "$worker" != -* ]] || exit 2
exec ssh -N -T -o BatchMode=yes -o StrictHostKeyChecking=yes -o ExitOnForwardFailure=yes -o ServerAliveInterval=20 -o ServerAliveCountMax=3 -L 127.0.0.1:8002:127.0.0.1:18002 "$worker"
