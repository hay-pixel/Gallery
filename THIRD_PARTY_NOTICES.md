# Third-Party Licenses & Attribution

Gallery's local-first Edge rebuild integrates and adapts open-source components and
reference patterns from the Google AI Edge ecosystem. All upstream licenses and
copyright notices are preserved below.

## 1. Google AI Edge LiteRT-LM

- **Repository:** https://github.com/google-ai-edge/LiteRT-LM
- **License:** Apache License 2.0
- **Copyright:** Copyright 2026 The ODML Authors / Google LLC
- **Usage:**
  - Android Maven artifact `com.google.ai.edge.litertlm:litertlm-android:0.20.1`
  - Python `litert_lm` `EmbeddingEngine` runtime integration in
    `services/search/src/search_service/embedding_provider.py` and `litert_worker.py`
  - Kotlin `EmbeddingEngine`, `EmbeddingEngineConfig`, `EmbeddingOptions`, `InputData`,
    and `ModelInfo` API integration in `apps/gallery/modules/gallery-edge-litert/`

## 2. Google AI Edge Gallery

- **Repository:** https://github.com/google-ai-edge/gallery
- **License:** Apache License 2.0
- **Copyright:** Copyright 2026 Google LLC
- **Usage:**
  - Model allowlist metadata for EmbeddingGemma 2 740M (`model_allowlists/1_0_24.json`,
    pinned commit `86b903a293f96d042bb92e1b7af333d94114458f`)
  - Adapted GPU-to-CPU fallback, CPU audio delegate pinning, and isolated cache directory
    patterns from `OnDeviceEmbedder.kt` in `LiteRTEmbeddingRuntime.kt`
  - Adapted 32-bit BGRA TGA bitmap encoding from `ImageUtils.kt` in `ImageTgaEncoder.kt`
  - Adapted `MediaExtractor`/`MediaCodec` 16 kHz mono resampling & video segment extraction
    patterns from `VideoAudioExtractor.kt` and `AudioInterleaving.kt` in
    `MediaAudioVideoDecoder.kt` and `services/search/src/search_service/media_preprocessor.py`
  - Adapted WorkManager foreground resumable `.tmp` download and background indexing patterns
    from `DownloadWorker.kt` and `SmartAlbumIndexingWorker.kt` in `ModelDownloadWorker.kt`
    and `MediaIndexingWorker.kt` (extended with mandatory SHA-256 verification)

## 3. Google AI Edge MediaPipe

- **Repository:** https://github.com/google-ai-edge/mediapipe
- **License:** Apache License 2.0 (with Lucent Technologies notice for `tasks/cc/text/language_detector/custom_ops/utils/utf/`)
- **Copyright:** Copyright 2026 The MediaPipe Authors / Google LLC
- **Usage:**
  - Adapted 44-byte RIFF 16-bit PCM WAV header wrapping from
    `mediapipe/tasks/java/com/google/mediapipe/tasks/retrieval/universalembedder/UniversalEmbedder.java`
    in `MediaAudioVideoDecoder.kt`

## 4. Google AI Edge LiteRT Samples

- **Repository:** https://github.com/google-ai-edge/litert-samples
- **License:** Apache License 2.0
- **Copyright:** Copyright 2026 Google LLC
- **Usage:**
  - Reference for ARM64 (`arm64-v8a`) and Qualcomm SM8550 (Snapdragon 8 Gen 2 / Galaxy S23 Ultra)
    Android native library manifest declarations (`libOpenCL.so`, `libcdsprpc.so`, `libvndksupport.so`)

## 5. EmbeddingGemma 2 740M Model Weights

- **Model Card & Artifact:** https://huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm
- **File:** `embeddinggemma-2-740m.litertlm` (484,622,336 bytes)
- **SHA-256:** `e7a8a2204b91e0f96e92960e84a09a89212e1633dcb7575a9bf3378b4df77f4c`
- **License:** Gemma Terms of Use (weights are downloaded outside Git and verified by SHA-256)
