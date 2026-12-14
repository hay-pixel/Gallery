# Gallery Local-First Edge Rebuild Report

Date: 2026-12-14  
Target Hardware: Samsung Galaxy S23 Ultra (`arm64-v8a`, Snapdragon 8 Gen 2 / SM8550, Adreno 740)  
Development Host: Debian 13 ARM64 (`aarch64`, 31 GiB RAM, Node.js 22.24.0, pnpm 9.12.0, Python 3.12.16)

## 1. Architecture Summary

Gallery has been rebuilt around a local-first, offline-capable multimodal AI architecture powered by **EmbeddingGemma 2 740M** (`litert-community/embeddinggemma-2-740m-litert-lm`, 768 dimensions, L2-normalized) and persistent SQLite vector storage, while preserving 100% of existing canonical SHA-256 asset identities, source occurrence provenance, user overrides, and optional server/Ollama/Drive integrations.

### A. Versioned Multimodal Embedding Provider & SQLite v3 Vector Index (`services/search/`)

- `services/search/src/search_service/embedding_provider.py` & `litert_worker.py`:
  - Provider-independent `EmbeddingProvider` contract with explicit `EmbeddingProviderDescriptor` (model ID, pinned version `740m-86b903a2`, expected SHA-256 `e7a8a2204b91e0f96e92960e84a09a89212e1633dcb7575a9bf3378b4df77f4c`, 768 dims, extractor revisions).
  - `LiteRTEmbeddingProvider`: Verifies model SHA-256 prior to loading and runs real EmbeddingGemma 2 CPU inference either in-process (`litert_lm`) or via a warm persistent stdio worker hosted in `.tools/edge-venv/bin/python`.
  - `FixtureEmbeddingProvider`: Deterministic test-only provider with explicit `is_fixture=True` provenance so fixture partitions can never collide with real EmbeddingGemma 2 partitions.
  - Strict partition isolation: EmbeddingGemma 2 image/audio/video/segment profiles (`768D`) coexist alongside legacy ResNet-18 (`512D`) profiles without overwriting existing indexes.
- `services/search/src/search_service/media_preprocessor.py`:
  - Image EXIF-transposed RGB normalization (`PIL`), 16 kHz mono 16-bit PCM WAV audio normalization (`wave` + `ffmpeg`), and `ffprobe`/`ffmpeg` video keyframe + aligned audio segment extraction.
- `services/search/src/search_service/store.py`, `models.py`, `service.py`, `multimodal_indexer.py`:
  - Additive SQLite schema v3 migration adding `segment_vectors` for timestamped video moments (`start_ms`, `end_ms`) anchored to canonical parent `asset_id`.
  - `MultimodalMediaIndexer`: Indexes images, audio, video (segments + temporal aggregate), runs cross-modal natural-language search across all modalities, finds visually similar neighbors, and builds intelligent albums (`build_smart_albums`) strictly separating SHA-256 `exact_duplicates` from visual `near_duplicate_candidates`.
- `services/ingest.py` & `services/gateway.py`:
  - Added audio/video MIME support (`.wav`, `.mp3`, `.m4a`, `.flac`, `.ogg`, `.aac`, `.mkv`, `.webm`, `.heic`) and optional multimodal gateway endpoints (`/models/status`, `/index/media`, `/search/natural`, `/search/albums`, and EmbeddingGemma 2-first `/search/similar` with ResNet-18 fallback).

### B. Native Android LiteRT-LM Bridge (`apps/gallery/modules/gallery-edge-litert/`)

- Local autolinked Expo module (`expo-module.config.json`, `android/build.gradle`, `index.ts`) targeting `arm64-v8a` (`minSdk 24`, `compileSdk 35`) with `com.google.ai.edge.litertlm:litertlm-android:0.20.1`:
  - `LiteRTEmbeddingRuntime.kt`: Wraps `com.google.ai.edge.litertlm.EmbeddingEngine`, reads `ModelInfo.from(modelPath)`, isolates GPU/CPU compiled caches, pins audio encoding to CPU, implements automatic GPU -> CPU fallback, and checks `PowerManager.getCurrentThermalStatus()`.
  - `ImageTgaEncoder.kt` & `MediaAudioVideoDecoder.kt`: Bounded bitmap decoding, fast 32-bit TGA/JPEG encoding, `MediaMetadataRetriever` video keyframes, and `MediaExtractor`/`MediaCodec` 16 kHz mono WAV decoding.
  - `SqliteVectorIndex.kt`: On-device SQLite WAL vector store (`profiles`, `vectors`, `segment_vectors`) keyed by canonical `sha256:` `asset_id` with cosine similarity search and staleness tracking.
  - `ModelDownloadWorker.kt`: Resumable WorkManager (`FOREGROUND_SERVICE_TYPE_DATA_SYNC`) HTTP `Range` `.tmp` downloader with **mandatory SHA-256 verification** before atomic commit.
  - `MediaIndexingWorker.kt`: Background WorkManager MediaStore scanner (images, videos, audio) computing canonical SHA-256 hashes and extracting embeddings in thermally throttled batches.
  - `GalleryEdgeLiteRTModule.kt`: Expo Module bridge exposing device capabilities, model lifecycle, natural-language search, visual similarity search, index stats, and background indexing controls.
- `apps/gallery/plugins/withEdgeLiteRT.js` & `apps/gallery/app.config.ts`:
  - Injects optional native library declarations (`libvndksupport.so`, `libOpenCL.so`, `libcdsprpc.so`), WorkManager `SystemForegroundService` (`dataSync`), `READ_MEDIA_AUDIO`, and `pickFirsts += ['**/liblitertlm_jni.so']`, while keeping strictly read-only permissions and localhost-only network security config.

### C. Offline-First Mobile App & UI (`apps/gallery/`)

- `lib/edge/`: Pinned model catalog (`model-catalog.ts`), canonical SHA-256 local media ingestion (`media-discovery.ts`), intelligent albums engine (`smart-albums.ts`), and truthful offline runtime controller (`edge-runtime.ts`).
- Upgraded screens:
  - **Settings (`ModelManagerCard`):** On-device EmbeddingGemma 2 download/verify/load/delete, GPU/CPU backend selector, SQLite vector breakdown, background indexing controls; optional self-hosted API server & private Ollama clearly marked secondary.
  - **Search (`SearchScreen`):** Three modes — **Offline AI** (on-device EmbeddingGemma 2 multimodal search with video moment timestamps and truthful unavailable states), **Browse** (instant deterministic filter), and **Ask (Optional)** (optional Ollama).
  - **Library (`LibraryScreen`) & Home (`HomeScreen`):** Intelligent Albums carousel/shelf (Photos, Videos, Audio, Screenshots, Documents, Exact Duplicates SHA-256, Near-Duplicate Review, Needs Review, Topic Clusters).
  - **Images & Media (`ImagesScreen`) & Asset Detail (`AssetDetailSheet`):** Real thumbnail rendering when local URI or bounded preview exists, Video/Audio badges, and on-device **Find Similar** visual/acoustic neighbor lookup.
  - **Sources (`SourcesScreen` & `app/(tabs)/sources.tsx`):** One-tap **Discover & Index Local Media** (SHA-256 canonicalization + background WorkManager indexing), read-only local browse, canonical JSON import, and optional Google Drive connector.

## 2. Verified Test & Inference Results

| Verification | Command | Result |
|---|---|---|
| Python full suite (incl. real EmbeddingGemma 2 CPU test) | `.venv/bin/python -m pytest services/analysis/tests services/search/tests services/ollama/tests tests/integration` | **105 passed** (up from 99) |
| TypeScript validation | `cd apps/gallery && pnpm check` | **Passed (0 errors)** |
| ESLint validation | `cd apps/gallery && pnpm exec eslint .` | **Passed (0 errors, 6 pre-existing warnings)** |
| Gallery app Vitest suite | `cd apps/gallery && pnpm test` | **24 files / 83 passed** (up from 78) |
| Node server bundle build | `cd apps/gallery && pnpm build` | **Passed (`dist/index.mjs 37.3kb`)** |
| Expo Android prebuild & autolinking | `cd apps/gallery && CI=1 npx expo prebuild --platform android --no-install` | **Passed** (`gallery-edge-litert` autolinked, `arm64-v8a`, manifest & Gradle patches verified) |

### Real CPU Multimodal Inference Benchmarks (Debian 13 ARM64)

Model: `.tools/models/embeddinggemma-2-740m.litertlm` (`484,622,336` bytes, SHA-256 verified `e7a8a2204b91e0f96e92960e84a09a89212e1633dcb7575a9bf3378b4df77f4c`)  
Runtime: `litert-lm-worker` (`.tools/edge-venv/bin/python`), Output dimensions: **768**, L2 norm: **1.000000**

- **Text embedding:** `48.0 ms`
- **Image embedding:** `953.8 ms`
- **Audio embedding (16 kHz mono WAV):** `117.8 ms`
- **Video indexing (4 s clip, 2 interleaved frame+audio segments):** `2005.3 ms` total (~`1003 ms`/segment)
- **Cross-modal text-to-image retrieval:** `"solid bright red rectangle"` ranked the bright red rectangle above the blue circle image; SQLite index persistence verified across close/reopen.

## 3. Android Compilation Investigation (ARM64 Host vs x86-64 CI)

- **ARM64 Development Host Findings:**
  - Host architecture is `aarch64` with no JDK (`java`/`javac`), `gradle`, or Android SDK installed.
  - Official Google Android SDK build-tools (`aapt2`) and NDK Linux toolchains target `x86_64`, so full Gradle APK compilation is not natively supported on Linux ARM64 without x86-64 emulation or an x86-64 build runner.
  - Pure-JS Expo project generation (`npx expo prebuild --platform android --no-install`) and `expo-modules-autolinking` **were verified locally on ARM64**, confirming `reactNativeArchitectures=arm64-v8a`, `minSdkVersion=24`, manifest permissions/native libs, `packagingOptions`, and `gallery-edge-litert` autolinking.
- **x86-64 CI Solution:**
  - Added `.github/workflows/android-build.yml` running on `ubuntu-latest` (`x86_64`) with Temurin JDK 17 + Android SDK to execute `expo prebuild --platform android --no-install` and `./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a`, publishing `gallery-android-arm64-debug-apk`.

## 4. Remaining Physical Device Verification

The following steps require executing the CI-built ARM64 APK on the physical Samsung Galaxy S23 Ultra:

1. Trigger `.github/workflows/android-build.yml` on GitHub Actions x86-64 and install `app-debug.apk` on Galaxy S23 Ultra.
2. Verify on-device resumable download + SHA-256 checksum pass for `embeddinggemma-2-740m.litertlm`.
3. Benchmark Adreno 740 GPU (`Backend.GPU()`) vs Kryo CPU (`Backend.CPU()`) initialization and per-media inference latency on SM8550, confirming automatic CPU fallback if GPU shader compilation fails.
4. Verify WorkManager foreground MediaStore background indexing over real camera photos, voice recordings, and 4K videos under thermal load.
