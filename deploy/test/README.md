# Gallery two-host test environment (not production)
 
Owner decision: use existing E2-micro as HTTPS/API gateway and existing dev-workstation-n4 as remote AI worker. Keep the new deployment account separate. **No VM provisioning, resizing, port opening, disk formatting, credential rotation or replacement of existing services is authorized by this runbook.** Both hosts need an operator-approved, verified SSH connection before execution.
 
## Acceptance and isolation
- Test APK is separate Android package `com.ollamabinsaden.gallery.test`, scheme `ollamabinsaden-gallery-test`, debug signer. No uninstall or overwrite of the installed Gallery. This profile excludes LiteRT JNI rather than claiming the native Kotlin 2.4/Expo compiler conflict is fixed. The local source remains in Git.
- Use a dedicated checkout and database `gallery_test`; fresh random JWT, enrollment code, restricted DB user; no production credentials or database copies. Empty hosted catalogue is intentional (no fixture data).
- E2-micro runs the Node API and a small, bounded DB or dedicated existing local DB schema. Check RAM first. Do not install heavy Python, Torch, Ollama or Android tooling on the micro. If OOM, stop and reassess instead of resizing automatically.
- On dev-workstation-n4, private Python gateway runs on loopback 18002; its selected Ollama endpoint is local 11434. It uses a separate state directory. The verified model file may be reused read-only.
- On the micro, SSH local forward connects loopback 8002 to worker loopback 18002. Never publish or firewall-open 8002, 18002, 3000, 3306 or 11434. Use verified existing HTTPS reverse proxy for port 443; don't replace another service or add DNS without review.
 
## 1. Read-only readiness on each existing VM
From the branch checkout:
 
```bash
bash deploy/test/preflight.sh
```
 
Identify current host name, zone/project via the GCP console, public HTTPS origin, available memory/disk and port conflicts. If the micro has no HTTPS hostname or approved proxy, stop rather than relaxing cleartext. Use only test files initially.
 
## 2. Worker (dev-workstation-n4)
Prepare a dedicated checkout using the repo's established installer. Reuse a verified existing model cache with `GALLERY_MODEL_DIR`; if the model isn't present, the documented download option uses its pinned SHA-256. Check dependency/model disk space before installing. Do not change any existing service or model registry without approval.
 
```bash
# On dev-workstation-n4 only, from a dedicated checkout:
bash scripts/codex/install.sh --edge --model
# The installer isolates LiteRT in .tools/edge-venv; select an existing Ollama runtime
# with the intended model installed. For real ResNet, follow services/analysis/README.md.
bash deploy/test/start-worker.sh
```
 
In another worker terminal, verify real embeddings (not fixtures) and Ollama:
 
```bash
curl -fsS http://127.0.0.1:18002/health | jq '{status,analysis_service,search_service,embedding: .edge_embeddings | if . then {model_id, is_fixture} else null end,ollama: .ollama.status}'
curl -fsS http://127.0.0.1:11434/api/tags | jq '.models[].name'
```
 
Use a small, approved sample directory, not the real archive. The private /ingest/scan endpoint is operator-only; do not forward it through the public API. A successful health response alone is not proof of analysed files. Confirm a real non-fixture semantic result and canonical hash after scanning.
 
## 3. Gateway (E2-micro)
In an existing authorized SSH configuration, add/verify the alias for the workstation using independently checked host keys and narrow firewall access. No private key transfer into Git. Forward from a separate terminal on the micro:
 
```bash
bash deploy/test/connect-worker.sh VERIFIED_WORKER_ALIAS
curl -fsS http://127.0.0.1:8002/health
```
 
Use a separate local MySQL database named gallery_test, a restricted account and random unique secrets. The environment file must be outside Git, mode 600. Values to configure in that file (example names only; no actual secrets supplied):
 
```dotenv
DATABASE_URL=mysql://GALLERY_TEST_USER:GENERATED_PASSWORD@127.0.0.1:3306/gallery_test
JWT_SECRET=GENERATED_RANDOM_SECRET
GALLERY_ENROLLMENT_CODE=GENERATED_RANDOM_ENROLLMENT_CODE
GALLERY_PUBLIC_ORIGIN=https://YOUR_EXISTING_VERIFIED_TEST_HOSTNAME
GALLERY_WEB_RETURN_ORIGINS=https://YOUR_EXISTING_VERIFIED_TEST_HOSTNAME
GOOGLE_DRIVE_OAUTH_CLIENT_ID=
GOOGLE_DRIVE_OAUTH_CLIENT_SECRET=
```
 
On the workstation build the Node bundle and install the frozen dependencies for its target architecture; if building on the micro, measure memory and use only the lean Node installation. Database creation and reviewed Drizzle migrations must target only gallery_test. Do not run the AWS installer; it assumes EBS and dedicated resources. Launch the micro API:
 
```bash
bash deploy/test/start-api.sh "$HOME/.config/gallery-test.env"
```
 
Re-use an approved dedicated HTTPS virtual host proxying 127.0.0.1:3000. Confirm TLS and /api/health publicly (DB required); corroborate no sensitive service ports are public. Test anonymous enrollment is rejected. Enter the test hostname in Gallery Test settings and its test enrollment code. Never put enrollment codes in Git or logs.
 
## 4. Test status
- [ ] Hosted-only APK CI / signature, ABI, package, and absence of LiteRT JNI.
- [ ] Authorized access to both VMs and actual resource/port inventory.
- [ ] Real worker model, test sample analysis, index and search.
- [ ] Worker to micro authenticated SSH link, micro DB/TLS and public API.
- [ ] Install test APK on S23 Ultra, enroll, run server-side semantic search, similar and Ask; worker must show corresponding requests while no local model runs.
- [ ] Google Drive OAuth with dedicated test client and explicit callback if needed; consent and indexing are separate acceptance gates.
- [ ] Assert no production data and no changes to live deployments.
 
No queue/autoscaling, cloud provisioner, full server catalogue synchronisation or phone-media upload is implemented by this test runbook. Use approved server-side sample files first; the app can display canonical IDs before catalogue import/synchronisation. The production account is a later explicit deployment decision, not a change to either test VM.
