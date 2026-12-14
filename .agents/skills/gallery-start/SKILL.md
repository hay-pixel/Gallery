---
name: gallery-start
description: Prepare or resume development in hay-pixel/Gallery, verify the checkout and toolchain, run existing tests, and orient local-first LiteRT/EmbeddingGemma rebuild work.
---

# Gallery startup

1. Run `bash scripts/codex/start.sh status` from the repository root. Inspect dirty changes and preserve them. Do not reset, pull, or deploy automatically.
2. Read AGENTS.md, README.md, docs/MIGRATION.md, docs/EDGE-REBUILD.md and relevant contracts. Historical deployment documents are not active instructions.
3. If dependencies are absent, run `bash scripts/codex/install.sh` when network/setup is permitted. If unavailable, report the blocker and continue source inspection.
4. For explicit edge research, use `bash scripts/codex/install.sh --edge --model`. Do not download models by default. Record resolved runtime version, model checksum and device/backend evidence. Consult official embedding APIs, not generic text generation examples.
5. Before changing the search stack, run relevant fixture tests. Preserve canonical asset identity, occurrence provenance, permissions, overrides and existing fallback behavior. Keep embeddings separated by model revision, dimension and preprocessing. Never treat similarity as exact duplication.
6. Use `bash scripts/codex/start.sh test` and `bash scripts/codex/start.sh build` after changes. Report commands, failures and unverified hardware/runtime behavior. Do not claim server build is Android release verification.

Local-first, no AWS credentials or infrastructure. Keep Ollama optional and private. Do not overwrite local data or start services without an explicit request. Use the Android-native LiteRT bridge only after confirming platform support and benchmarking.
