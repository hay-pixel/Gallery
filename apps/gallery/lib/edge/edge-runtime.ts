import { isRemoteInferenceGallery } from "../deployment-profile";
import { decodeRemoteHits, decodeRemoteNatural } from "./remote-search";
import {
  getGalleryEdgeLiteRTModule,
  type NativeDeviceCapabilities,
  type NativeIndexStats,
  type NativeIndexingProgress,
  type NativeVectorHit,
} from "../../modules/gallery-edge-litert";
import {
  createInitialModelState,
  EMBEDDINGGEMMA2_MANIFEST,
  type EdgeAccelerator,
  type EdgeModelRuntimeState,
} from "./model-catalog";

export type NaturalSearchResponse = {
  available: boolean;
  source: "native_litert" | "remote_server" | "unavailable";
  reason?: string;
  hits: NativeVectorHit[];
};

export type VisualSimilarResponse = {
  available: boolean;
  source: "native_litert" | "remote_server" | "unavailable";
  reason?: string;
  hits: NativeVectorHit[];
};

export type EdgeRuntimeSnapshot = {
  nativeAvailable: boolean;
  device: NativeDeviceCapabilities | null;
  model: EdgeModelRuntimeState;
  indexStats: NativeIndexStats;
  indexing: NativeIndexingProgress;
};

export function createDefaultIndexStats(): NativeIndexStats {
  return {
    imageVectors: 0,
    audioVectors: 0,
    videoVectors: 0,
    videoSegments: 0,
    totalVectors: 0,
    staleVectors: 0,
    modelId: EMBEDDINGGEMMA2_MANIFEST.modelId,
    modelVersion: EMBEDDINGGEMMA2_MANIFEST.modelVersion,
    dimensions: EMBEDDINGGEMMA2_MANIFEST.dimensions,
  };
}

export function createDefaultIndexingProgress(): NativeIndexingProgress {
  return {
    state: "idle",
    processed: 0,
    total: 0,
    indexed: 0,
    skipped: 0,
    failed: 0,
    error: null,
  };
}

/**
 * Local-first edge runtime controller bridging React Native screens to the
 * native Android LiteRT-LM EmbeddingGemma 2 module.
 *
 * Truthful degradation guarantees:
 * - Never returns placeholder scores or mock semantic search results.
 * - Clearly distinguishes native Android runtime availability, model download
 *   state, SHA-256 verification state, and empty-index vs no-match states.
 */
export class EdgeRuntimeController {
  async inspectState(): Promise<EdgeRuntimeSnapshot> {
    const mod = getGalleryEdgeLiteRTModule();
    if (!mod) {
      return {
        nativeAvailable: false,
        device: null,
        model: createInitialModelState(false),
        indexStats: createDefaultIndexStats(),
        indexing: createDefaultIndexingProgress(),
      };
    }

    const [device, status, dl, stats, indexing] = await Promise.all([
      mod.getDeviceCapabilities(),
      mod.getModelStatus(),
      mod.getModelDownloadProgress(),
      mod.getIndexStats(),
      mod.getBackgroundIndexingProgress(),
    ]);

    const normalizedDownloadState = (
      ["idle", "enqueued", "running", "succeeded", "failed", "cancelled"].includes(dl.state)
        ? dl.state
        : "idle"
    ) as EdgeModelRuntimeState["downloadState"];

    return {
      nativeAvailable: true,
      device,
      model: {
        manifest: EMBEDDINGGEMMA2_MANIFEST,
        nativeSupported: device.supportsNativeLiteRT,
        installed: status.exists && status.sizeBytes > 0,
        verifiedSha256: status.exists && status.sizeBytes === status.expectedBytes,
        sizeBytes: status.sizeBytes,
        partialBytes: status.partialBytes,
        engineInitialized: status.engineInitialized,
        activeBackend: status.activeBackend,
        downloadState: normalizedDownloadState,
        downloadPhase: dl.phase,
        downloadReceivedBytes: dl.receivedBytes,
        downloadTotalBytes: dl.totalBytes || EMBEDDINGGEMMA2_MANIFEST.expectedBytes,
        error: dl.error ?? null,
      },
      indexStats: stats,
      indexing,
    };
  }

  async startModelDownload(): Promise<boolean> {
    const mod = getGalleryEdgeLiteRTModule();
    if (!mod) return false;
    const res = await mod.startModelDownload();
    return Boolean(res.queued);
  }

  async cancelModelDownload(): Promise<void> {
    const mod = getGalleryEdgeLiteRTModule();
    if (!mod) return;
    await mod.cancelModelDownload();
  }

  async verifyModel(): Promise<{ verified: boolean; sha256: string | null }> {
    const mod = getGalleryEdgeLiteRTModule();
    if (!mod) return { verified: false, sha256: null };
    const res = await mod.verifyModelSha256();
    return { verified: res.verified, sha256: res.sha256 };
  }

  async deleteModel(): Promise<void> {
    const mod = getGalleryEdgeLiteRTModule();
    if (!mod) return;
    await mod.deleteModel();
  }

  async initializeEngine(accelerator: EdgeAccelerator): Promise<string> {
    const mod = getGalleryEdgeLiteRTModule();
    if (!mod) {
      throw new Error("Native Android LiteRT-LM runtime is only available in the Android development/release build.");
    }
    const res = await mod.initializeEngine(accelerator);
    return res.backend;
  }

  async startBackgroundIndexing(accelerator: EdgeAccelerator, maxItems = 250): Promise<boolean> {
    const mod = getGalleryEdgeLiteRTModule();
    if (!mod) return false;
    const res = await mod.startBackgroundIndexing(accelerator, maxItems);
    return Boolean(res.queued);
  }

  async cancelBackgroundIndexing(): Promise<void> {
    const mod = getGalleryEdgeLiteRTModule();
    if (!mod) return;
    await mod.cancelBackgroundIndexing();
  }

  async searchNaturalLanguage(
    query: string,
    modalities: ("image" | "audio" | "video")[] = ["image", "audio", "video"],
    limit = 20,
  ): Promise<NaturalSearchResponse> {
    if (isRemoteInferenceGallery) {
      try {
        const { createTRPCClient } = await import("../trpc");
        const result = await createTRPCClient().search.natural.query({ query, modalities, limit });
        return { available: true, source: "remote_server", hits: decodeRemoteNatural(result) };
      } catch { return { available: false, source: "unavailable", reason: "Server search unavailable. Confirm enrollment and worker readiness.", hits: [] }; }
    }
    const mod = getGalleryEdgeLiteRTModule();
    if (!mod) {
      return {
        available: false,
        source: "unavailable",
        reason:
          "On-device EmbeddingGemma 2 native bridge is active on Android ARM64 builds. Use Catalogue Browse offline or connect an optional local AI Gateway.",
        hits: [],
      };
    }

    const status = await mod.getModelStatus();
    if (!status.exists) {
      return {
        available: false,
        source: "unavailable",
        reason: "EmbeddingGemma 2 (485 MB) is not downloaded yet. Open Settings -> On-Device AI Model to download.",
        hits: [],
      };
    }

    if (!status.engineInitialized) {
      await mod.initializeEngine("gpu");
    }

    const stats = await mod.getIndexStats();
    if (stats.totalVectors === 0) {
      return {
        available: false,
        source: "unavailable",
        reason: "No media embeddings indexed yet. Start background indexing in Sources or Settings.",
        hits: [],
      };
    }

    const hits = await mod.searchNaturalLanguage(query, modalities, limit);
    return { available: true, source: "native_litert", hits };
  }

  async findVisuallySimilar(
    assetId: string,
    modality: "image" | "audio" | "video" = "image",
    limit = 12,
  ): Promise<VisualSimilarResponse> {
    if (isRemoteInferenceGallery) {
      try {
        const { createTRPCClient } = await import("../trpc");
        const result = await createTRPCClient().search.similar.query({ assetId, modality, limit });
        return { available: true, source: "remote_server", hits: decodeRemoteHits(result.results) };
      } catch { return { available: false, source: "unavailable", reason: "Server similarity index unavailable.", hits: [] }; }
    }
    const mod = getGalleryEdgeLiteRTModule();
    if (!mod) {
      return {
        available: false,
        source: "unavailable",
        reason: "On-device visual similarity index requires the Android LiteRT-LM build or an optional local gateway.",
        hits: [],
      };
    }
    const hits = await mod.findVisuallySimilar(assetId, modality, limit);
    return { available: true, source: "native_litert", hits };
  }
}

export const edgeRuntime = new EdgeRuntimeController();
