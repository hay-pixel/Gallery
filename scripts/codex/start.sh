#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
cd "$ROOT"
export PATH="$ROOT/.tools/node/node_modules/.bin:$ROOT/.tools/pnpm/node_modules/.bin:$ROOT/.tools/uv/bin:$PATH"
case "${1:-status}" in
  status)
    printf 'Gallery checkout: %s\n' "$ROOT"
    git status --short --branch
    git rev-parse --short HEAD
    missing=0
    if command -v node >/dev/null && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then node --version; else echo "Missing Node 22+"; missing=1; fi
    if command -v pnpm >/dev/null && [[ "$(pnpm --version)" == 9.12.0 ]]; then pnpm --version; else echo "Missing pnpm 9.12.0"; missing=1; fi
    if [[ -x .venv/bin/python ]] && .venv/bin/python -c 'import sys; assert sys.version_info[:2]==(3,12); import pytest, PIL, numpy'; then .venv/bin/python --version; else echo "Python environment needs setup"; missing=1; fi
    [[ -d apps/gallery/node_modules ]] || { echo "Node dependencies need setup"; missing=1; }
    [[ -x .tools/edge-venv/bin/litert-lm ]] && echo "Optional LiteRT CLI present" || echo "Optional LiteRT CLI not installed"
    [[ -f "${GALLERY_MODEL_DIR:-$HOME/.cache/gallery/models}/embeddinggemma-2-740m.litertlm" ]] && echo "Model file present (not inference-verified)" || echo "Optional model not downloaded"
    echo "Read AGENTS.md, README.md and docs/EDGE-REBUILD.md before changing code."
    if (( missing )); then echo "Run bash scripts/codex/install.sh"; exit 1; fi
    ;;
  test|build|dev) exec bash scripts/codex/environment.sh "$1" ;;
  install) shift; exec bash scripts/codex/install.sh "$@" ;;
  *) echo "Usage: $0 {status|install|test|build|dev}" >&2; exit 2 ;;
esac
