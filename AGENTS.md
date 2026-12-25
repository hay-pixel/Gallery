# Gallery agent instructions

Read README.md, docs/MIGRATION.md, relevant subsystem contracts, docs/EDGE-REBUILD.md, and deploy/aws/DEPLOYMENT.md before implementation. README describes implemented and pending milestones; never claim planned work or unexecuted acceptance gates are complete.

Gallery owns independent source connectors, canonical catalogue, Analysis, Search and private Ollama. Preserve canonical SHA-256 identity, all source occurrences, user overrides, read-only local media, and degraded/offline behaviour. Extract is optional. Keep credentials, signing material and mutable state outside Git.

## Active test and deployment profiles

- For the existing E2-micro and dev-workstation-n4, use the isolated server-first test profile in `deploy/test/README.md`. The test app has a distinct package, dynamically configured HTTPS origin, operator enrollment, and no local AI module. Future production account provisioning is not part of testing.
- Local development retains the reviewed Edge rebuild, native LiteRT-LM, Docker, and repository skill gallery-start. Use scripts/codex/install.sh and start.sh; do not require cloud login for local tests.
- Production is a single-operator Gallery backend on dedicated Ubuntu 24.04 EC2 in AWS project ollamabinsaden, selected Region ap-southeast-2 (Sydney). Public Caddy HTTPS only; bind Node 3000, Python gateway 8002, Ollama 11434 and MySQL 3306 to loopback. The local gateway default 8000 is intentionally not changed.
- Keep the APK operator-configured, package com.ollamabinsaden.gallery, ARM64, verified release signature, HTTPS only, no secrets or private service addresses. Hosted release builds omit native LiteRT until its Kotlin toolchain is resolved; local source remains intact. Production enrollment is an operator code supplied on device, never bundled. Offline usage stays possible without enrollment.
- The production catalogue/search index is shared within ONE operator deployment. Never open anonymous enrollment or describe this as safe multi-tenant hosting without ownership isolation. Do not grant remote file-path access; use private gateway on host.
- Never provision, start chargeable resources, open SSH broadly, format a volume or alter existing cloud infrastructure without the operator's explicit approval. Look up regional resources and project spend limits before any live provisioning. Never store long-lived AWS credentials in CI.

## Verification

Run the app check/lint/test/build, full Python integration tests, deployment-config smoke checks and native prebuild/assembly. Review Drizzle migrations and release acceptance. Distinguish local mock inference and debug-signed test APK from real inference, signed release APK, physical device and live deployment. See docs/PRODUCTION-INTEGRATION.md for outstanding gates. Do not delete or overwrite other branches.
