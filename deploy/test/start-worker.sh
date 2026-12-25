#!/usr/bin/env bash
# Run on dev-workstation-n4 in a dedicated checkout, with verified local dependencies.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
cd "$root"
state="${GALLERY_TEST_STATE_DIR:-$HOME/.local/state/gallery-test-worker}"
mkdir -p "$state"
export PYTHONPATH="$root"
export GALLERY_MODEL_DIR="${GALLERY_MODEL_DIR:-$HOME/.cache/gallery/models}"
export GALLERY_EDGE_PYTHON="${GALLERY_EDGE_PYTHON:-$root/.tools/edge-venv/bin/python}"
export SORTER_ANALYSIS_MODEL_CACHE="${SORTER_ANALYSIS_MODEL_CACHE:-$state/torch}"
python="${GALLERY_TEST_PYTHON:-$root/.venv/bin/python}"
[[ -x "$python" && -x "$GALLERY_EDGE_PYTHON" && -f "$GALLERY_MODEL_DIR/embeddinggemma-2-740m.litertlm" ]] || { echo "Prepare worker dependencies and verified model first; see deploy/test/README.md" >&2; exit 1; }
exec "$python" -m services.gateway --host 127.0.0.1 --port 18002 --analysis-root "$state/analysis" --search-db "$state/search.sqlite3" --ollama-host http://127.0.0.1:11434 --enable-edge-embeddings
