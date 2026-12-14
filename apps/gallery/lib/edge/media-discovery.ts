import CryptoJS from "crypto-js";
import type { AssetRecordV1, SourceOccurrenceRecordV1 } from "../catalogue/contracts";
import type { CanonicalImportBatch, CanonicalImportMetadataItem } from "../catalogue/import";
import type { DiscoveredSourceItem } from "../catalogue/types";

export type LocalFileByteReader = {
  readBase64(uri: string): Promise<{ base64: string; sizeBytes: number }>;
};

export type LocalIngestProgress = {
  processed: number;
  total: number;
  canonicalized: number;
  failed: number;
};

/**
 * Computes canonical SHA-256 asset identity from exact file bytes (base64 encoded).
 * Never derives canonical asset_id from MediaStore IDs, filenames, or provider handles.
 */
export function computeSha256HexFromBase64(base64: string): string {
  const words = CryptoJS.enc.Base64.parse(base64);
  return CryptoJS.SHA256(words).toString(CryptoJS.enc.Hex).toLowerCase();
}

export function computeOccurrenceId(sourceId: string, originalPath: string): string {
  const digest = CryptoJS.SHA256(`${sourceId}:${originalPath}`).toString(CryptoJS.enc.Hex).toLowerCase();
  return `occurrence:sha256:${digest}`;
}

export function createExpoLocalFileByteReader(): LocalFileByteReader {
  return {
    async readBase64(uri: string): Promise<{ base64: string; sizeBytes: number }> {
      const FileSystem = await import("expo-file-system/legacy");
      const info = await FileSystem.getInfoAsync(uri);
      const base64 = await FileSystem.readAsStringAsync(uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      const inferredSize = Math.floor((base64.length * 3) / 4);
      const sizeBytes =
        info && "size" in info && typeof info.size === "number" ? info.size : inferredSize;
      return { base64, sizeBytes };
    },
  };
}

/**
 * Canonicalizes discovered local device media into schema-valid AssetRecordV1 and
 * SourceOccurrenceRecordV1 records using exact SHA-256 byte identity.
 */
export async function canonicalizeDiscoveredLocalMedia(
  items: DiscoveredSourceItem[],
  reader: LocalFileByteReader,
  options?: {
    sourceId?: string;
    jobId?: string;
    onProgress?: (progress: LocalIngestProgress) => void;
    shouldCancel?: () => boolean;
  },
): Promise<{ batch: CanonicalImportBatch; failed: number }> {
  const sourceId = options?.sourceId ?? "device-local-media";
  const jobId = options?.jobId ?? `local-discover-${Date.now()}`;
  const assetsById = new Map<string, AssetRecordV1>();
  const occurrences: SourceOccurrenceRecordV1[] = [];
  const metadata: Record<string, CanonicalImportMetadataItem> = {};

  let processed = 0;
  let failed = 0;

  for (const item of items) {
    if (options?.shouldCancel?.()) break;
    processed++;
    try {
      const { base64, sizeBytes } = await reader.readBase64(item.uri);
      const shaHex = computeSha256HexFromBase64(base64);
      const assetId = `sha256:${shaHex}`;
      const mimeType = item.mimeType || "application/octet-stream";

      if (!assetsById.has(assetId)) {
        assetsById.set(assetId, {
          schema: "asset-record",
          schema_version: 1,
          asset_id: assetId,
          content_hash: assetId,
          storage_locator: item.uri,
          mime_type: mimeType,
          size_bytes: item.sizeBytes ?? sizeBytes,
          processing_state: "ready",
        });
      }

      const originalPath = item.displayName || item.uri;
      occurrences.push({
        schema: "source-occurrence-record",
        schema_version: 1,
        source_occurrence_id: computeOccurrenceId(sourceId, `${item.discoveryHandle}:${originalPath}`),
        asset_id: assetId,
        source_id: sourceId,
        source_kind: item.providerKind,
        source_location: item.uri,
        original_path: originalPath,
        source_archive_id: null,
        source_archive_location: null,
        source_member: null,
        ingest_job_id: jobId,
        observed_at: item.modifiedAt ?? new Date().toISOString(),
      });

      // Keep small inline preview for fast offline rendering if under 128 KiB
      const previewDataUri =
        mimeType.startsWith("image/") && base64.length <= 180_000
          ? `data:${mimeType};base64,${base64}`
          : undefined;
      if (!metadata[assetId]) {
        metadata[assetId] = {
          asset_id: assetId,
          title: item.displayName || undefined,
          category: mimeType.startsWith("image/")
            ? "Photos"
            : mimeType.startsWith("video/")
              ? "Videos"
              : mimeType.startsWith("audio/")
                ? "Audio"
                : "Documents",
          previewDataUri,
        };
      }
    } catch {
      failed++;
    }

    options?.onProgress?.({
      processed,
      total: items.length,
      canonicalized: assetsById.size,
      failed,
    });
  }

  return {
    batch: {
      assets: Array.from(assetsById.values()),
      occurrences,
      metadata,
    },
    failed,
  };
}
