# Gallery agent instructions

Read README.md, docs/MIGRATION.md, relevant subsystem contracts, before implementation. README.md describes current implementation and remaining milestones; do not claim planned features exist.

Own independent source connectors, catalogue, Analysis, Search, and private Ollama. Extract export is one optional source. Preserve canonical identity, source occurrences, user overrides, and degraded behavior.

This standalone repository supersedes the historical monorepo planning pause for its assigned product. Old handoffs are evidence, not active assignments. Preserve tested behavior. Keep all credentials/runtime state outside Git. Use independent CI and record test evidence and remaining limitations.

# Active direction

Gallery is local-first. AWS is no longer an active deployment target; do not provision AWS or require AWS login. Existing deployment artifacts are historical. Read docs/EDGE-REBUILD.md and use the repository skill gallery-start for setup and local inference work. Preserve all existing behavior until replacement implementations are verified. Do not delete external infrastructure as part of code changes.
