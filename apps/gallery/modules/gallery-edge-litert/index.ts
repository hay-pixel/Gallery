import { isRemoteInferenceGallery } from "../../lib/deployment-profile";

export type NativeDeviceCapabilities = {
  platform: string;
  model: string;
  manufacturer: string;
  socModel: string;
  sdkInt: number;
  supportedAbis: string[];
  isArm64: boolean;
  supportsNativeLiteRT: boolean;
  recommendedBackends: ("cpu" | "gpu")[];
  thermallyThrottled: boolean;
};

export type NativeModelStatus = {
  modelId: string;
  modelVersion: string;
  modelPath: string;
  exists: boolean;
  sizeBytes: number;
  partialBytes: number;
  expectedBytes: number;
  expectedSha256: string;
  engineInitialized: boolean;
  activeBackend: string;
  dimensions: number;
};

export type NativeModelDownloadProgress = {
  state: string;
  phase: string;
  receivedBytes: number;
  totalBytes: number;
  error?: string | null;
};

export type NativeVectorHit = {
  assetId: string;
  contentHash: string;
  modality: "image" | "audio" | "video";
  score: number;
  indexId: string;
  segmentId?: string;
  startMs?: number;
  endMs?: number;
  relationshipType?: "visually_similar" | "near_duplicate_candidate";
};

export type NativeIndexStats = {
  imageVectors: number;
  audioVectors: number;
  videoVectors: number;
  videoSegments: number;
  totalVectors: number;
  staleVectors: number;
  modelId: string;
  modelVersion: string;
  dimensions: number;
};

export type NativeIndexingProgress = {
  state: string;
  processed: number;
  total: number;
  indexed: number;
  skipped: number;
  failed: number;
  error?: string | null;
};

export type GalleryEdgeLiteRTNativeInterface = {
  getDeviceCapabilities: () => Promise<NativeDeviceCapabilities>;
  getModelStatus: () => Promise<NativeModelStatus>;
  verifyModelSha256: () => Promise<{ exists: boolean; verified: boolean; sha256: string | null; sizeBytes?: number }>;
  startModelDownload: () => Promise<{ queued: boolean; workId: string; destPath: string }>;
  getModelDownloadProgress: () => Promise<NativeModelDownloadProgress>;
  cancelModelDownload: () => Promise<{ cancelled: boolean }>;
  deleteModel: () => Promise<{ deleted: boolean }>;
  initializeEngine: (preferredBackend: "cpu" | "gpu") => Promise<{
    initialized: boolean;
    backend: string;
    modelPath: string;
    dimensions: number;
    supportsVision: boolean;
    supportsAudio: boolean;
  }>;
  closeEngine: () => Promise<{ closed: boolean }>;
  embedText: (text: string) => Promise<number[]>;
  indexMediaUri: (
    assetId: string,
    uri: string,
    mimeType: string,
  ) => Promise<{
    assetId: string;
    modality: string;
    dimensions: number;
    segmentsIndexed: number;
    latencyMs: number;
  }>;
  searchNaturalLanguage: (
    query: string,
    modalities: string[],
    limit: number,
  ) => Promise<NativeVectorHit[]>;
  findVisuallySimilar: (
    seedAssetId: string,
    modality: string,
    limit: number,
  ) => Promise<NativeVectorHit[]>;
  getIndexStats: () => Promise<NativeIndexStats>;
  startBackgroundIndexing: (
    preferredBackend: "cpu" | "gpu",
    maxItems: number,
  ) => Promise<{ queued: boolean; workId: string }>;
  getBackgroundIndexingProgress: () => Promise<NativeIndexingProgress>;
  cancelBackgroundIndexing: () => Promise<{ cancelled: boolean }>;
};

let cachedModule: GalleryEdgeLiteRTNativeInterface | null | undefined;

export function getGalleryEdgeLiteRTModule(): GalleryEdgeLiteRTNativeInterface | null {
  if (isRemoteInferenceGallery) return null; // Never initialise local inference on a hosted client.
  if (cachedModule !== undefined) {
    return cachedModule;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require("expo") as {
      requireOptionalNativeModule?: <T>(name: string) => T | null;
    };
    cachedModule = core.requireOptionalNativeModule?.<GalleryEdgeLiteRTNativeInterface>(
      "GalleryEdgeLiteRT",
    ) ?? null;
  } catch {
    cachedModule = null;
  }
  return cachedModule ?? null;
}

export function isNativeEdgeLiteRTAvailable(): boolean {
  return getGalleryEdgeLiteRTModule() !== null;
}
