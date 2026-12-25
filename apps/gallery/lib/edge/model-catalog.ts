export type EdgeAccelerator = "cpu" | "gpu";

export type EdgeModelManifest = {
  id: string;
  displayName: string;
  modelId: string;
  modelVersion: string;
  commitHash: string;
  fileName: string;
  downloadUrl: string;
  expectedBytes: number;
  expectedSha256: string;
  dimensions: number;
  modalities: ("text" | "image" | "audio" | "video")[];
  supportedAccelerators: EdgeAccelerator[];
  recommendedAccelerator: EdgeAccelerator;
  license: string;
  attribution: string;
};

/**
 * Verified EmbeddingGemma 2 740M LiteRT-LM artifact manifest.
 * Matches HuggingFace litert-community/embeddinggemma-2-740m-litert-lm
 * commit 86b903a293f96d042bb92e1b7af333d94114458f and Google AI Edge Gallery
 * model allowlist 1_0_24.json.
 */
export const EMBEDDINGGEMMA2_MANIFEST: EdgeModelManifest = {
  id: "embeddinggemma-2-740m",
  displayName: "EmbeddingGemma 2 (740M)",
  modelId: "litert-community/embeddinggemma-2-740m-litert-lm",
  modelVersion: "740m-86b903a2",
  commitHash: "86b903a293f96d042bb92e1b7af333d94114458f",
  fileName: "embeddinggemma-2-740m.litertlm",
  downloadUrl:
    "https://huggingface.co/litert-community/embeddinggemma-2-740m-litert-lm/resolve/86b903a293f96d042bb92e1b7af333d94114458f/embeddinggemma-2-740m.litertlm",
  expectedBytes: 484_622_336,
  expectedSha256: "e7a8a2204b91e0f96e92960e84a09a89212e1633dcb7575a9bf3378b4df77f4c",
  dimensions: 768,
  modalities: ["text", "image", "audio", "video"],
  supportedAccelerators: ["cpu", "gpu"],
  recommendedAccelerator: "gpu",
  license: "Gemma Terms of Use / LiteRT-LM Apache-2.0",
  attribution: "Google AI Edge LiteRT-LM & EmbeddingGemma 2",
};

export type EdgeModelRuntimeState = {
  manifest: EdgeModelManifest;
  nativeSupported: boolean;
  installed: boolean;
  verifiedSha256: boolean;
  sizeBytes: number;
  partialBytes: number;
  engineInitialized: boolean;
  activeBackend: string;
  downloadState: "idle" | "enqueued" | "running" | "succeeded" | "failed" | "cancelled";
  downloadPhase: string;
  downloadReceivedBytes: number;
  downloadTotalBytes: number;
  error: string | null;
};

export function createInitialModelState(nativeSupported: boolean): EdgeModelRuntimeState {
  return {
    manifest: EMBEDDINGGEMMA2_MANIFEST,
    nativeSupported,
    installed: false,
    verifiedSha256: false,
    sizeBytes: 0,
    partialBytes: 0,
    engineInitialized: false,
    activeBackend: nativeSupported ? "uninitialized" : "unavailable",
    downloadState: "idle",
    downloadPhase: "idle",
    downloadReceivedBytes: 0,
    downloadTotalBytes: EMBEDDINGGEMMA2_MANIFEST.expectedBytes,
    error: null,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}
