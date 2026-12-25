# Gallery production integration

Follow root AGENTS.md and docs/PRODUCTION-INTEGRATION.md. Preserve the reviewed Edge rebuild (native ARM64 LiteRT-LM, local catalogue and multimodal search). Use the older hosted client only for compatible safeguards; do not regress canonical identity or replace the current UI wholesale.

- Two profiles: local development/Docker and production single-operator AWS. Explicitly choose the profile; do not use local loopback as the production APK API origin.
- Production backend: Caddy public HTTPS, Node 127.0.0.1:3000, private gateway 127.0.0.1:8002, Ollama 127.0.0.1:11434, MySQL 127.0.0.1:3306. Keep local gateway port 8000 distinct.
- Secrets, JWT/enrollment codes, OAuth client secrets, DB and signing keys belong outside Git. Never put them in EXPO_PUBLIC_* variables. Release signing key is stable across upgrades.
- No anonymous hosted sessions, no arbitrary remote host-path import, no raw Ollama routes. Do not remove offline browsing/search if server unavailable.
- Do not provision billable resources or format disks without explicit approval. EBS persistence and reviewed migrations are mandatory.
- Complete all relevant verification: app CI, Python integration suite, deployment syntax checks, real external HTTPS, private-port test, signed native APK and physical S23 Ultra acceptance. Record observed evidence and blockers, never fabricated success.
