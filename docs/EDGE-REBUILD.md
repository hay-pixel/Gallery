# Gallery local-first edge rebuild

AWS is retired as the active deployment target. Development and inference must work without AWS. Existing AWS files are historical; no cloud resources are created or destroyed by setup. The next deployment target is local desktop/Android or an explicitly chosen self-hosted server.

## Setup

- Default: `bash scripts/codex/install.sh` installs existing Node/Python development dependencies and builds the server.
- Optional: `bash scripts/codex/install.sh --edge --model --verify` installs LiteRT-LM in an isolated environment, downloads one model artifact, validates SHA-256, and runs existing tests.
- `GALLERY_MODEL_DIR` overrides the model cache (keep outside Git); `GALLERY_LITERT_VERSION` can pin an experimentally verified package release. The default runtime is not locked yet; its resolved dependencies are recorded in .tools/edge-runtime-versions.txt.
- Model source: https://huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm/blob/main/embeddinggemma-2-740m.litertlm ; 485 MB CPU/GPU variant; expected SHA-256 e7a8a2204b91e0f96e92960e84a09a89212e1633dcb7575a9bf3378b4df77f4c. No full model repository clone.
- Linux/macOS development only where packages exist; Android uses native LiteRT integration, not Python wheels in Termux. The installer does not install Android SDK, MySQL, Ollama, OAuth credentials or deploy services.

## Reference sources (review licenses before copying code)

- https://github.com/google-ai-edge/gallery — media search, model management, Android UI and inference patterns
- https://github.com/google-ai-edge/LiteRT-LM — runtime, embeddings APIs and supported backends
- https://github.com/google-ai-edge/mediapipe — preprocessing and retrieval tasks
- https://github.com/google-ai-edge/litert-samples — integration examples
- https://huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm — model card, supported modalities, quantization and benchmarks

## Implementation sequence (not implemented by bootstrap)

1. Audit existing Analysis, Search, catalogue, gateway and app modules. Define an embedding provider boundary and fixture implementation.
2. Prove local CPU text-to-text and text-to-image retrieval with real model outputs; record shape, normalization, latency and memory. The model supports up to 768 output dimensions; select one explicit dimension and version the index. Then validate audio/video segmentation and retrieval.
3. Add a local native Android bridge to the existing Expo app (development build, not Expo Go); validate CPU first on the target phone, then supported GPU/NPU. Handle permissions, cancellation, batching, background limits and thermal pressure.
4. Preserve SQLite index and canonical/source occurrence contracts. Reindex by model version without destroying old indexes; preserve metadata and exact-hash fallbacks. Assess local catalogue storage migration separately from the existing MySQL backend.
5. Make Ollama optional for grounded conversational answers; retrieval and browsing must work offline. Never send local files to external services by default.
6. Test fixtures and end-to-end hardware behavior; preserve licenses and attribution for any borrowed code. Do not claim real inference based on installing a CLI or checking a model hash.

