#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
cd "$ROOT"
export PATH="$ROOT/.tools/node/node_modules/.bin:$ROOT/.tools/pnpm/node_modules/.bin:$ROOT/.tools/uv/bin:$PATH"
edge=0
model=0
verify=0
for arg in "$@"; do
  case "$arg" in
    --edge) edge=1 ;;
    --model) model=1 ;;
    --verify) verify=1 ;;
    *) echo "Usage: $0 [--edge] [--model] [--verify]" >&2; exit 2 ;;
  esac
done
[[ -f apps/gallery/pnpm-lock.yaml && -f services/analysis/pyproject.toml ]] || { echo "Not a Gallery checkout" >&2; exit 1; }
need() { command -v "$1" >/dev/null || { echo "Missing prerequisite: $1" >&2; exit 1; }; }
node_ok() { command -v node >/dev/null && node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; }
mkdir -p .tools
if ! node_ok; then
  need npm
  npm install --prefix "$ROOT/.tools/node" --no-save --no-package-lock node@22
  hash -r
fi
node_ok || { echo "Install Node 22+ and retry" >&2; exit 1; }
if ! command -v pnpm >/dev/null || [[ "$(pnpm --version)" != 9.12.0 ]]; then
  need npm
  npm install --prefix "$ROOT/.tools/pnpm" --no-save --no-package-lock pnpm@9.12.0
  hash -r
fi
if ! command -v uv >/dev/null; then
  need python3
  python3 -m venv .tools/uv
  .tools/uv/bin/python -m pip install uv
  hash -r
fi
bash scripts/codex/environment.sh setup
if (( edge )); then
  # Isolate experimental dependencies from the existing Python services.
  uv venv --allow-existing --python 3.12 .tools/edge-venv
  uv pip install --python .tools/edge-venv/bin/python "litert-lm${GALLERY_LITERT_VERSION:+==$GALLERY_LITERT_VERSION}"
  uv pip freeze --python .tools/edge-venv/bin/python > .tools/edge-runtime-versions.txt
  .tools/edge-venv/bin/litert-lm --help >/dev/null
fi
if (( model )); then
  need curl
  dir="${GALLERY_MODEL_DIR:-$HOME/.cache/gallery/models}"
  mkdir -p "$dir"
  file="$dir/embeddinggemma-2-740m.litertlm"
  sha=e7a8a2204b91e0f96e92960e84a09a89212e1633dcb7575a9bf3378b4df77f4c
  check() { .venv/bin/python -c 'import hashlib,sys; f=open(sys.argv[1],"rb"); sys.exit(hashlib.file_digest(f,"sha256").hexdigest()!=sys.argv[2])' "$1" "$sha"; }
  if [[ -f "$file" ]]; then
    check "$file" || { echo "Existing model checksum mismatch; move it aside manually: $file" >&2; exit 1; }
  else
    tmp="$(mktemp "$dir/.embeddinggemma.XXXXXXXX")"
    trap 'rm -f "$tmp"' EXIT
    curl --fail --location --retry 3 --output "$tmp" 'https://huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm/resolve/86b903a/embeddinggemma-2-740m.litertlm'
    check "$tmp" || { echo "Model checksum mismatch" >&2; exit 1; }
    mv -n "$tmp" "$file"
    check "$file"
  fi
  printf 'Verified model: %s\n' "$file"
fi
if (( verify )); then
  bash scripts/codex/environment.sh test
fi
echo "Gallery development setup complete. No cloud services provisioned."
