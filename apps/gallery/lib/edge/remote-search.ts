import { z } from "zod";
import type { NativeVectorHit } from "../../modules/gallery-edge-litert";
const modality = z.enum(["image", "audio", "video"]);
const hash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const row = z.object({ asset_id: hash, content_hash: hash, score: z.number().min(-1).max(1), index_id: z.string().min(1), modality, moment: z.object({ segment_id: z.string().nullable().optional(), start_ms: z.number(), end_ms: z.number() }).optional(), relationship: z.enum(["visually_similar", "near_duplicate_candidate"]).optional() });
export function decodeRemoteHits(raw: unknown): NativeVectorHit[] {
  const rows = z.array(row).parse(raw);
  return rows.map(r => {
    if (r.asset_id !== r.content_hash) throw new Error("Server returned inconsistent canonical identity");
    return { assetId: r.asset_id, contentHash: r.content_hash, modality: r.modality, score: r.score, indexId: r.index_id, segmentId: r.moment?.segment_id ?? undefined, startMs: r.moment?.start_ms, endMs: r.moment?.end_ms, relationshipType: r.relationship };
  });
}
export function decodeRemoteNatural(raw: unknown): NativeVectorHit[] {
  const result = z.object({ available: z.literal(true), provider: z.object({ is_fixture: z.literal(false) }), results: z.unknown() }).parse(raw);
  return decodeRemoteHits(result.results);
}
