import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ModelManagerCard } from "../features/settings/model-manager-card";
import { HomeScreen } from "../features/home/home-screen";
import { LibraryScreen } from "../features/library/library-screen";
import { SearchScreen } from "../features/search/search-screen";
import { applyGalleryAnnotation } from "../lib/catalogue/annotations";
import { createEmptyCatalogueSnapshot, snapshotFromFixtures } from "../lib/catalogue/fixture-adapter";
import { mergeCanonicalImport } from "../lib/catalogue/merge";
import { buildAllCatalogueAssetViews } from "../lib/catalogue/view-model";
import { EdgeRuntimeController } from "../lib/edge/edge-runtime";
import {
  canonicalizeDiscoveredLocalMedia,
  computeSha256HexFromBase64,
} from "../lib/edge/media-discovery";
import { EMBEDDINGGEMMA2_MANIFEST, formatBytes } from "../lib/edge/model-catalog";
import { buildSmartAlbums } from "../lib/edge/smart-albums";

describe("Local-first Edge runtime, media discovery, and smart albums", () => {
  it("pins verified EmbeddingGemma 2 740M manifest metadata", () => {
    expect(EMBEDDINGGEMMA2_MANIFEST.modelId).toBe(
      "litert-community/embeddinggemma-2-740m-litert-lm",
    );
    expect(EMBEDDINGGEMMA2_MANIFEST.expectedSha256).toBe(
      "e7a8a2204b91e0f96e92960e84a09a89212e1633dcb7575a9bf3378b4df77f4c",
    );
    expect(EMBEDDINGGEMMA2_MANIFEST.expectedBytes).toBe(484_622_336);
    expect(EMBEDDINGGEMMA2_MANIFEST.dimensions).toBe(768);
    expect(EMBEDDINGGEMMA2_MANIFEST.modalities).toEqual(["text", "image", "audio", "video"]);
    expect(formatBytes(EMBEDDINGGEMMA2_MANIFEST.expectedBytes)).toBe("462 MB");
  });

  it("canonicalizes discovered local media by SHA-256 bytes and preserves user overrides across merge", async () => {
    const photoBase64 = Buffer.from("sample-photo-bytes-001").toString("base64");
    const audioBase64 = Buffer.from("sample-audio-bytes-002").toString("base64");
    const expectedPhotoId = `sha256:${computeSha256HexFromBase64(photoBase64)}`;
    const expectedAudioId = `sha256:${computeSha256HexFromBase64(audioBase64)}`;

    const filesByUri: Record<string, string> = {
      "file:///DCIM/IMG_001.jpg": photoBase64,
      "file:///Backup/IMG_001_copy.jpg": photoBase64,
      "file:///Recordings/memo.m4a": audioBase64,
    };

    const { batch, failed } = await canonicalizeDiscoveredLocalMedia(
      [
        {
          discoveryHandle: "media:1",
          providerKind: "local_media",
          displayName: "IMG_001.jpg",
          uri: "file:///DCIM/IMG_001.jpg",
          mimeType: "image/jpeg",
          accessState: "granted",
        },
        {
          discoveryHandle: "media:2",
          providerKind: "local_media",
          displayName: "IMG_001_copy.jpg",
          uri: "file:///Backup/IMG_001_copy.jpg",
          mimeType: "image/jpeg",
          accessState: "granted",
        },
        {
          discoveryHandle: "media:3",
          providerKind: "local_media",
          displayName: "memo.m4a",
          uri: "file:///Recordings/memo.m4a",
          mimeType: "audio/mp4",
          accessState: "granted",
        },
      ],
      {
        async readBase64(uri) {
          const b64 = filesByUri[uri];
          return { base64: b64, sizeBytes: Buffer.from(b64, "base64").length };
        },
      },
    );

    expect(failed).toBe(0);
    // Exact duplicate photo bytes collapse to 1 canonical asset with 2 source occurrences
    expect(batch.assets).toHaveLength(2);
    expect(batch.occurrences).toHaveLength(3);
    expect(batch.assets.map((a) => a.asset_id).sort()).toEqual(
      [expectedPhotoId, expectedAudioId].sort(),
    );

    const empty = createEmptyCatalogueSnapshot();
    const merged1 = mergeCanonicalImport(empty, batch);
    const annotated = applyGalleryAnnotation(merged1, expectedPhotoId, {
      title: "Family Beach Photo",
      category: "Photos",
      userNotes: "Keep this copy",
      labels: ["beach", "family"],
    });

    // Re-importing the same batch preserves user overrides
    const merged2 = mergeCanonicalImport(annotated, batch);
    expect(merged2.annotations[expectedPhotoId]?.title).toBe("Family Beach Photo");
    expect(merged2.annotations[expectedPhotoId]?.userNotes).toBe("Keep this copy");
    expect(merged2.annotations[expectedPhotoId]?.labels).toEqual(["beach", "family"]);
  });

  it("builds intelligent albums separating exact SHA-256 duplicates from visual near-duplicate candidates", () => {
    const snap = snapshotFromFixtures(true);
    const views = buildAllCatalogueAssetViews(snap);
    const firstTwoIds = views.slice(0, 2).map((v) => v.asset.asset_id);

    const albums = buildSmartAlbums(views, [
      {
        albumId: "smart:near-dup",
        title: "Near-Duplicate Review",
        reason: "Visually similar (cosine >= 0.94); byte identity differs.",
        kind: "near_duplicate_candidates",
        assetIds: firstTwoIds,
        averageSimilarity: 0.96,
      },
    ]);

    expect(albums.some((a) => a.id === "smart:media:photos")).toBe(true);
    expect(albums.some((a) => a.kind === "near_duplicate_candidates")).toBe(true);
    const nearDup = albums.find((a) => a.kind === "near_duplicate_candidates");
    expect(nearDup?.assetIds).toEqual(firstTwoIds);
    expect(nearDup?.subtitle).not.toMatch(/exact duplicate/i);
  });

  it("reports truthful unavailable state when native Android LiteRT module is absent", async () => {
    const ctrl = new EdgeRuntimeController();
    const state = await ctrl.inspectState();
    expect(state.nativeAvailable).toBe(false);
    expect(state.model.installed).toBe(false);

    const nl = await ctrl.searchNaturalLanguage("red car near beach");
    expect(nl.available).toBe(false);
    expect(nl.hits).toEqual([]);
    expect(nl.reason).toContain("EmbeddingGemma 2");

    const sim = await ctrl.findVisuallySimilar("sha256:" + "a".repeat(64));
    expect(sim.available).toBe(false);
    expect(sim.hits).toEqual([]);
  });

  it("renders On-Device Model Manager and upgraded offline-first screens cleanly", () => {
    const snap = snapshotFromFixtures(true);
    const views = buildAllCatalogueAssetViews(snap);

    const modelMarkup = renderToStaticMarkup(<ModelManagerCard />);
    expect(modelMarkup).toContain("EmbeddingGemma 2 (740M)");
    expect(modelMarkup).toContain("Persistent SQLite Vector Index");
    expect(modelMarkup).toContain("e7a8a2204b91e0f96e92960e");

    const homeMarkup = renderToStaticMarkup(
      <HomeScreen views={views} snapshot={snap} />,
    );
    expect(homeMarkup).toContain("Intelligent Albums");
    expect(homeMarkup).toContain("EmbeddingGemma 2");

    const libMarkup = renderToStaticMarkup(<LibraryScreen views={views} />);
    expect(libMarkup).toContain("Intelligent Albums");

    const searchMarkup = renderToStaticMarkup(<SearchScreen views={views} />);
    expect(searchMarkup).toContain("Offline AI");
    expect(searchMarkup).toContain("Ask (Optional)");
  });
});
