# Gallery production integration / release handoff

## Sources and selection
- Base: codex/gallery-independent-review (f23560a8), a strict descendant of codex/gallery-environment-bootstrap (396fe652). Carries the complete newer local Edge runtime, native model bridge, newer canonical catalogue and reviewed Android test workflow; retains local setup.
- Selective input: codex/drive-client-1.1.0 (3c0fe05f). Retains operator-managed API origin, compatible mobile AbortController timeout, and sanitised hosted model catalogue. Its older UI, native folder-index module, dependency lock and AWS/nginx deployment stack are NOT copied wholesale: they diverged before current main and would overwrite newer canonical and Edge work. See its historical release handoff for native SAF/device acceptance evidence, not proof for this build.
- Copilot deployment plan: one HTTPS EC2 backend + standalone ARM64 APK. Explicitly separate local and production profiles and reconcile the previous AWS retirement decision. No paid resources provisioned here.

## Server-first test direction

See `deploy/test/README.md`: the existing E2-micro fronts the private inference gateway on dev-workstation-n4. The test APK excludes LiteRT JNI, uses its own package and secure operator-set HTTPS origin, and calls remote search. Production provisioning remains deferred pending the new account. The old local native build has a Kotlin metadata mismatch and is not fixed by this hosted-only variant.

## Build and configuration

Production profile targets version 1.2.0 / Android versionCode 9 / package com.ollamabinsaden.gallery. Test workflow builds local/debug-key-signed standalone APK; don't distribute it as release. Native Android architecture is arm64-v8a for S23 Ultra. Hosted builds exclude the LiteRT module to avoid local inference; local builds retain it. Production workflow validates the live API health before building and uses a persistent signing key; never generate a new key per build.

Configure protected GitHub environment gallery-production:
- Variables: GALLERY_PUBLIC_ORIGIN (exact https://hostname), GALLERY_SIGNER_SHA256 (certificate SHA-256, not key material), optional GALLERY_RELEASE_ENABLED=true to opt in to release build on a commit to this integration branch.
- Secrets: GALLERY_KEYSTORE_B64, GALLERY_KEYSTORE_PASSWORD, GALLERY_KEY_ALIAS, GALLERY_KEY_PASSWORD. Prefer the original key if a previously distributed APK must be updated; a new signature may require uninstalling the old app and losing local state. Back up signing key outside Git.
- Optional EC2 deployment variables: GALLERY_SSH_HOST, GALLERY_SSH_USER, GALLERY_EBS_DEVICE. Secrets GALLERY_SSH_PRIVATE_KEY and independently verified GALLERY_SSH_KNOWN_HOSTS. Restrict SSH to trusted source; direct script is often more appropriate than hosted CI.
- Manual workflow dispatch normally requires workflow files on the default branch; this branch's opt-in push release job lets an approved commit trigger the release without merging main. Manual deployment can be done from a trusted checkout immediately. Do not toggle opt-in until the domain and secrets are configured.

If no compatible release key exists, create and back up a new private keystore on an authorized machine (keytool -genkeypair -v -keystore gallery-release.jks -alias gallery -keyalg RSA -keysize 2048 -validity 10000). Copy only the base64 representation into the protected GitHub secret; do not expose the key/passphrase in chats or logs. Verify signer fingerprint out of band. A new signing key means a fresh installation if the existing app uses another certificate.

For local production APK assembly on a suitable x86-64 Android build host: set EXPO_PUBLIC_GALLERY_PROFILE=production, EXPO_PUBLIC_API_BASE_URL and EXPO_PUBLIC_GALLERY_RETURN_ORIGIN to the approved HTTPS origin; use bash scripts/build-hosted-android.sh, then scripts/sign-production-apk.sh with secure env injection. Native build requires appropriate JDK/SDK. Signing script verifies certificate, package, version, ARM64, absence of native LiteRT JNI, embedded JS and production origin.

## Acceptance tracker

- [ ] GitHub app CI (TypeScript, ESLint, tests, Node build) and full Python suite pass on this exact branch.
- [ ] Production readiness script, real CPU ResNet model and Ollama weights on confirmed EC2.
- [ ] Verified HTTPS public domain; internal services bind loopback; restrictive security group; reboot and EBS/MySQL persistence.
- [ ] Operator enrollment works, anonymous enrollment denied; Google OAuth configured and native callback works.
- [ ] Signed production APK assembled, signer matches retained keystore, cleartext disabled; package/version/ABI verified.
- [ ] Physical Galaxy S23 Ultra installation, media permissions incl. denial, offline browse, remote indexing/search, Google Drive, hosted AI, degraded Ollama, restart/resume.
- [ ] Backup replicated securely and recovery exercised.

Do not mark any live gate complete without evidence. Backend/provider sharing is single-operator only; multi-user catalogue isolation, rate limits and account recovery remain future work.

## Existing host readiness
Read-only SSM inventory found a running legacy Gallery stack with Nginx, MySQL and Docker Ollama on Ubuntu 26.04; the local API, AI gateway and Ollama checks returned HTTP 200. No dedicated EBS data volume is attached. Use the conservative [existing-host migration plan](../deploy/aws/EXISTING-HOST.md) rather than overwriting its proxy, database or state. Existing health checks do not verify the integration branch is running. Host authentication was verified via SSM; no production changes have been made.
