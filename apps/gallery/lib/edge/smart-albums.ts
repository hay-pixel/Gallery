import type { CatalogueAssetView } from "../catalogue/types";

export type SmartAlbumKind =
  | "media_type"
  | "screenshots"
  | "exact_duplicates"
  | "near_duplicate_candidates"
  | "needs_review"
  | "visual_cluster"
  | "topic";

export type SmartAlbumView = {
  id: string;
  title: string;
  subtitle: string;
  kind: SmartAlbumKind;
  icon: string;
  accentColor: string;
  assetIds: string[];
  assets: CatalogueAssetView[];
  averageSimilarity?: number;
};

export type VisualSimilarityClusterInput = {
  albumId: string;
  title: string;
  reason: string;
  kind: "visual_cluster" | "near_duplicate_candidates";
  assetIds: string[];
  averageSimilarity?: number;
};

/**
 * Builds deterministic and embedding-backed intelligent albums from canonical catalogue views.
 *
 * Strictly preserves the canonical boundary:
 * - Exact duplicates are derived ONLY from SHA-256 multi-occurrence provenance.
 * - Visual similarity clusters / near-duplicate candidates are clearly labelled as visual
 *   suggestions and never claim byte identity.
 */
export function buildSmartAlbums(
  views: CatalogueAssetView[],
  embeddingClusters: VisualSimilarityClusterInput[] = [],
): SmartAlbumView[] {
  const byId = new Map(views.map((v) => [v.asset.asset_id, v]));
  const albums: SmartAlbumView[] = [];

  const photos = views.filter((v) => v.asset.mime_type.startsWith("image/"));
  const videos = views.filter((v) => v.asset.mime_type.startsWith("video/"));
  const audio = views.filter((v) => v.asset.mime_type.startsWith("audio/"));
  const documents = views.filter(
    (v) =>
      !v.asset.mime_type.startsWith("image/") &&
      !v.asset.mime_type.startsWith("video/") &&
      !v.asset.mime_type.startsWith("audio/"),
  );
  const screenshots = photos.filter((v) =>
    v.occurrences.some((occ) => occ.original_path.toLowerCase().includes("screenshot")) ||
    v.displayName.toLowerCase().includes("screenshot"),
  );

  const exactDuplicates = views.filter(
    (v) => v.occurrences.length > 1 || Boolean(v.annotations.duplicateGroupId),
  );
  const needsReview = views.filter(
    (v) => String(v.annotations.reviewState).toUpperCase() === "NEEDS_REVIEW",
  );

  if (photos.length > 0) {
    albums.push({
      id: "smart:media:photos",
      title: "Photos & Images",
      subtitle: `${photos.length} canonical visual ${photos.length === 1 ? "asset" : "assets"}`,
      kind: "media_type",
      icon: "photo-library",
      accentColor: "#50D4FF",
      assetIds: photos.map((v) => v.asset.asset_id),
      assets: photos,
    });
  }

  if (videos.length > 0) {
    albums.push({
      id: "smart:media:videos",
      title: "Videos & Clips",
      subtitle: `${videos.length} temporal media ${videos.length === 1 ? "file" : "files"}`,
      kind: "media_type",
      icon: "videocam",
      accentColor: "#A78BFA",
      assetIds: videos.map((v) => v.asset.asset_id),
      assets: videos,
    });
  }

  if (audio.length > 0) {
    albums.push({
      id: "smart:media:audio",
      title: "Audio & Voice",
      subtitle: `${audio.length} audio ${audio.length === 1 ? "recording" : "recordings"}`,
      kind: "media_type",
      icon: "audiotrack",
      accentColor: "#34D399",
      assetIds: audio.map((v) => v.asset.asset_id),
      assets: audio,
    });
  }

  if (screenshots.length > 0) {
    albums.push({
      id: "smart:screenshots",
      title: "Screenshots",
      subtitle: `${screenshots.length} screen captures`,
      kind: "screenshots",
      icon: "screenshot",
      accentColor: "#38BDF8",
      assetIds: screenshots.map((v) => v.asset.asset_id),
      assets: screenshots,
    });
  }

  if (documents.length > 0) {
    albums.push({
      id: "smart:media:documents",
      title: "Documents & Notes",
      subtitle: `${documents.length} searchable files`,
      kind: "media_type",
      icon: "description",
      accentColor: "#FBBF24",
      assetIds: documents.map((v) => v.asset.asset_id),
      assets: documents,
    });
  }

  // Real embedding-backed clusters (visual similarity / near-duplicate candidates)
  for (const cluster of embeddingClusters) {
    const matched = cluster.assetIds
      .map((id) => byId.get(id))
      .filter((v): v is CatalogueAssetView => v !== undefined);
    if (matched.length === 0) continue;
    albums.push({
      id: cluster.albumId,
      title: cluster.title,
      subtitle: cluster.reason,
      kind: cluster.kind,
      icon: cluster.kind === "near_duplicate_candidates" ? "compare" : "auto-awesome",
      accentColor: cluster.kind === "near_duplicate_candidates" ? "#FB923C" : "#2DD4BF",
      assetIds: matched.map((v) => v.asset.asset_id),
      assets: matched,
      averageSimilarity: cluster.averageSimilarity,
    });
  }

  if (exactDuplicates.length > 0) {
    albums.push({
      id: "smart:exact-duplicates",
      title: "Exact Duplicates (SHA-256)",
      subtitle: `${exactDuplicates.length} byte-identical multi-occurrence assets`,
      kind: "exact_duplicates",
      icon: "content-copy",
      accentColor: "#F87171",
      assetIds: exactDuplicates.map((v) => v.asset.asset_id),
      assets: exactDuplicates,
    });
  }

  if (needsReview.length > 0) {
    albums.push({
      id: "smart:needs-review",
      title: "Needs Review",
      subtitle: `${needsReview.length} items awaiting user approval`,
      kind: "needs_review",
      icon: "rate-review",
      accentColor: "#F59E0B",
      assetIds: needsReview.map((v) => v.asset.asset_id),
      assets: needsReview,
    });
  }

  // Topic smart collections derived from user labels + classifier tags (minimum 2 assets)
  const tagMap = new Map<string, CatalogueAssetView[]>();
  const genericTags = new Set(["photos", "videos", "audio", "documents", "image", "file"]);
  for (const view of views) {
    const terms = new Set<string>();
    for (const label of view.annotations.labels) {
      const clean = label.trim().toLowerCase();
      if (clean && !genericTags.has(clean)) terms.add(clean);
    }
    if (view.analysis) {
      for (const t of view.analysis.tags) {
        const clean = t.tag.trim().toLowerCase();
        if (clean && !genericTags.has(clean) && t.confidence >= 0.5) terms.add(clean);
      }
    }
    for (const term of terms) {
      const list = tagMap.get(term) ?? [];
      list.push(view);
      tagMap.set(term, list);
    }
  }

  const topicEntries = Array.from(tagMap.entries())
    .filter(([, list]) => list.length >= 2)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, 6);

  for (const [term, matched] of topicEntries) {
    const title = term.charAt(0).toUpperCase() + term.slice(1);
    albums.push({
      id: `smart:topic:${term}`,
      title,
      subtitle: `${matched.length} items tagged “${term}”`,
      kind: "topic",
      icon: "label",
      accentColor: "#60A5FA",
      assetIds: matched.map((v) => v.asset.asset_id),
      assets: matched,
    });
  }

  return albums;
}
