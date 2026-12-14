"""Multimodal media indexing, cross-modal natural-language search, and smart albums.

Uses any conforming ``EmbeddingProvider`` (such as ``LiteRTEmbeddingProvider``
backed by verified EmbeddingGemma 2 740M, or ``FixtureEmbeddingProvider`` for
tests) together with ``VisualSearchService``'s persistent SQLite vector store.

Key architectural guarantees:
- Canonical identity is always ``asset_id == sha256:<exact bytes>``.
- Model versions, dimensions, and extractor revisions stay isolated in separate
  SQLite partitions; legacy indexes (e.g., ResNet-18 512-dim) are never overwritten.
- Video indexing preserves parent canonical ``asset_id`` while storing both
  whole-video temporal aggregate vectors and timestamped ``segment_vectors``.
- Visual similarity never claims ``exact_duplicate`` (byte identity requires SHA-256).
"""

from __future__ import annotations

import hashlib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

from .embedding_provider import EmbeddingProvider, MultimodalPart
from .media_preprocessor import (
    extract_video_segments,
    prepare_audio_wav_bytes,
    prepare_image_bytes,
)
from .models import (
    ContractError,
    FeatureProfile,
    IndexUnavailableError,
    MetadataDocumentInput,
    SegmentFeatureInput,
    SemanticEmbeddingInput,
    SimilarityResult,
    SourceOccurrenceProvenance,
    VisualFeatureInput,
)
from .service import VisualSearchService


@dataclass(frozen=True)
class IndexedMediaSummary:
    """Outcome of indexing one canonical media file."""

    asset_id: str
    content_hash: str
    modality: str
    profile_index_id: str
    dimensions: int
    segments_indexed: int
    latency_ms: float
    changed: bool

    def to_dict(self) -> dict[str, Any]:
        return {
            "asset_id": self.asset_id,
            "content_hash": self.content_hash,
            "modality": self.modality,
            "profile_index_id": self.profile_index_id,
            "dimensions": self.dimensions,
            "segments_indexed": self.segments_indexed,
            "latency_ms": round(self.latency_ms, 3),
            "changed": self.changed,
        }


@dataclass(frozen=True)
class NaturalLanguageMediaMatch:
    """Cross-modal natural-language retrieval result anchored to canonical asset_id."""

    asset_id: str
    content_hash: str
    modality: str
    score: float
    profile: FeatureProfile
    index_version: str
    best_segment_start_ms: int | None = None
    best_segment_end_ms: int | None = None
    best_segment_id: str | None = None
    source_occurrences: tuple[SourceOccurrenceProvenance, ...] = ()
    explanation: str = ""

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "asset_id": self.asset_id,
            "content_hash": self.content_hash,
            "modality": self.modality,
            "retrieval_mode": "semantic",
            "relationship_type": "semantically_related",
            "score": round(self.score, 6),
            "score_kind": "cosine_similarity",
            "index_id": self.profile.index_id,
            "index_version": self.index_version,
            "model": self.profile.to_dict(),
            "explanation": {"deterministic": False, "summary": self.explanation},
        }
        if self.best_segment_start_ms is not None and self.best_segment_end_ms is not None:
            payload["moment"] = {
                "segment_id": self.best_segment_id,
                "start_ms": self.best_segment_start_ms,
                "end_ms": self.best_segment_end_ms,
            }
        if self.source_occurrences:
            payload["provenance"] = {
                "source_occurrences": [occ.to_dict() for occ in self.source_occurrences]
            }
        return payload


@dataclass(frozen=True)
class SmartAlbum:
    """Derived intelligent collection built from embeddings and/or canonical metadata."""

    album_id: str
    title: str
    kind: str
    reason: str
    asset_ids: tuple[str, ...]
    representative_asset_id: str | None
    average_similarity: float | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "album_id": self.album_id,
            "title": self.title,
            "kind": self.kind,
            "reason": self.reason,
            "asset_ids": list(self.asset_ids),
            "asset_count": len(self.asset_ids),
            "representative_asset_id": self.representative_asset_id,
            "average_similarity": (
                round(self.average_similarity, 4) if self.average_similarity is not None else None
            ),
        }


def _deterministic_feature_id(profile: FeatureProfile, asset_id: str, suffix: str = "whole") -> str:
    seed = f"{profile.partition_key}:{asset_id}:{suffix}"
    return f"feature:sha256:{hashlib.sha256(seed.encode('utf-8')).hexdigest()}"


class MultimodalMediaIndexer:
    """Indexes images, audio, video, and text into versioned SQLite partitions."""

    def __init__(
        self,
        search_service: VisualSearchService,
        provider: EmbeddingProvider,
    ) -> None:
        self.search = search_service
        self.provider = provider

    def index_media_file(
        self,
        *,
        asset_id: str,
        content_hash: str,
        file_path: Path | str,
        mime_type: str,
        metadata_doc: MetadataDocumentInput | None = None,
        video_segment_duration_sec: float = 4.0,
        video_max_segments: int = 8,
    ) -> IndexedMediaSummary:
        """Extract and persist multimodal embeddings for an image, audio, or video asset."""
        if asset_id != content_hash:
            raise ContractError("asset_id and content_hash must match for canonical media indexing")
        path = Path(file_path).expanduser().resolve()
        if not path.is_file():
            raise FileNotFoundError(f"Media file not found: {path}")

        if metadata_doc is not None:
            self.search.index_metadata(metadata_doc)

        desc = self.provider.descriptor
        lower_mime = mime_type.strip().lower()

        if lower_mime.startswith("image/"):
            img_bytes = prepare_image_bytes(path)
            result = self.provider.embed_image_bytes(img_bytes)
            profile = desc.image_profile()
            changed = self.search.index_visual_feature(
                VisualFeatureInput(
                    asset_id=asset_id,
                    input_content_hash=content_hash,
                    profile=profile,
                    values=result.values,
                    feature_id=_deterministic_feature_id(profile, asset_id, "image"),
                )
            )
            return IndexedMediaSummary(
                asset_id=asset_id,
                content_hash=content_hash,
                modality="image",
                profile_index_id=profile.index_id,
                dimensions=result.dimensions,
                segments_indexed=0,
                latency_ms=result.latency_ms,
                changed=changed,
            )

        if lower_mime.startswith("audio/"):
            wav_bytes, _duration = prepare_audio_wav_bytes(path)
            result = self.provider.embed_audio_bytes(wav_bytes)
            profile = desc.audio_profile()
            changed = self.search.index_visual_feature(
                VisualFeatureInput(
                    asset_id=asset_id,
                    input_content_hash=content_hash,
                    profile=profile,
                    values=result.values,
                    feature_id=_deterministic_feature_id(profile, asset_id, "audio"),
                )
            )
            return IndexedMediaSummary(
                asset_id=asset_id,
                content_hash=content_hash,
                modality="audio",
                profile_index_id=profile.index_id,
                dimensions=result.dimensions,
                segments_indexed=0,
                latency_ms=result.latency_ms,
                changed=changed,
            )

        if lower_mime.startswith("video/"):
            segments = extract_video_segments(
                path,
                segment_duration_sec=video_segment_duration_sec,
                max_segments=video_max_segments,
            )
            seg_profile = desc.video_segment_profile()
            vid_profile = desc.video_profile()
            total_latency = 0.0
            seg_vectors: list[np.ndarray] = []
            any_changed = False

            for seg in segments:
                parts: list[MultimodalPart] = [MultimodalPart.from_image(seg.frame_jpeg_bytes)]
                modality: str = "video_frame"
                if seg.audio_wav_bytes is not None:
                    parts.append(MultimodalPart.from_audio(seg.audio_wav_bytes))
                    modality = "video_av"
                res = self.provider.embed_multimodal(parts)
                total_latency += res.latency_ms
                seg_vectors.append(np.asarray(res.values, dtype=np.float32))
                seg_id = f"seg:{seg.segment_index:04d}:{seg.start_ms}-{seg.end_ms}"
                seg_changed = self.search.index_segment_feature(
                    SegmentFeatureInput(
                        asset_id=asset_id,
                        input_content_hash=content_hash,
                        segment_id=seg_id,
                        start_ms=seg.start_ms,
                        end_ms=seg.end_ms,
                        modality="video_av" if modality == "video_av" else "video_frame",
                        profile=seg_profile,
                        values=res.values,
                    )
                )
                any_changed = any_changed or seg_changed

            # Whole-video temporal aggregate (mean of unit segment vectors, re-normalized)
            mean_vec = np.mean(np.vstack(seg_vectors), axis=0)
            norm = float(np.linalg.norm(mean_vec))
            if norm <= 0.0:
                mean_vec = seg_vectors[0]
                norm = float(np.linalg.norm(mean_vec))
            agg_values = (mean_vec / norm).tolist()
            vid_changed = self.search.index_visual_feature(
                VisualFeatureInput(
                    asset_id=asset_id,
                    input_content_hash=content_hash,
                    profile=vid_profile,
                    values=agg_values,
                    feature_id=_deterministic_feature_id(vid_profile, asset_id, "video"),
                )
            )
            return IndexedMediaSummary(
                asset_id=asset_id,
                content_hash=content_hash,
                modality="video",
                profile_index_id=vid_profile.index_id,
                dimensions=desc.dimensions,
                segments_indexed=len(segments),
                latency_ms=total_latency,
                changed=any_changed or vid_changed,
            )

        # Fallback for documents/text: index semantic text embedding if metadata or text available
        text_snippet = ""
        if metadata_doc is not None:
            parts_txt = [
                metadata_doc.original_path,
                metadata_doc.category,
                " ".join(metadata_doc.tags),
                metadata_doc.summary,
                metadata_doc.ocr_text[:2000],
            ]
            text_snippet = " ".join(p for p in parts_txt if p and p.strip()).strip()
        if not text_snippet and lower_mime.startswith("text/"):
            text_snippet = path.read_text(encoding="utf-8", errors="ignore")[:4000].strip()
        if not text_snippet:
            raise ContractError(f"Unsupported MIME type for multimodal indexing: {mime_type}")

        res = self.provider.embed_text(text_snippet)
        sem_profile = desc.semantic_profile()
        input_rev = f"text-sha256:{hashlib.sha256(text_snippet.encode('utf-8')).hexdigest()[:16]}"
        changed = self.search.index_semantic_embedding(
            SemanticEmbeddingInput(
                asset_id=asset_id,
                content_hash=content_hash,
                profile=sem_profile,
                values=res.values,
                semantic_input_revision=input_rev,
            )
        )
        return IndexedMediaSummary(
            asset_id=asset_id,
            content_hash=content_hash,
            modality="text",
            profile_index_id=sem_profile.index_id,
            dimensions=res.dimensions,
            segments_indexed=0,
            latency_ms=res.latency_ms,
            changed=changed,
        )

    def search_natural_language(
        self,
        query_text: str,
        *,
        filters: Mapping[str, Any] | None = None,
        modalities: Sequence[str] = ("image", "audio", "video"),
        limit: int = 20,
        include_video_moments: bool = True,
    ) -> list[NaturalLanguageMediaMatch]:
        """Search indexed images, audio, and video using natural-language text queries.

        EmbeddingGemma 2 projects text, images, audio, and video segments into one
        shared L2-normalized vector space, enabling offline cross-modal search.
        """
        if not query_text or not query_text.strip():
            raise ContractError("query_text must not be empty")
        if limit < 1:
            raise ContractError("limit must be at least one")

        query_emb = self.provider.embed_text(query_text.strip())
        desc = self.provider.descriptor

        allowed_ids: set[str] | None = None
        if filters:
            meta_page = self.search.search_metadata(filters=filters, limit=10000)
            allowed_ids = {r.asset_id for r in meta_page.results}
            if not allowed_ids:
                return []

        visual_filter = (
            {"include_asset_ids": sorted(allowed_ids)} if allowed_ids is not None else None
        )

        best_by_asset: dict[str, NaturalLanguageMediaMatch] = {}

        def _record(match: NaturalLanguageMediaMatch) -> None:
            existing = best_by_asset.get(match.asset_id)
            if existing is None:
                best_by_asset[match.asset_id] = match
                return
            if match.score > existing.score:
                best_by_asset[match.asset_id] = match
                return
            if (
                match.best_segment_start_ms is not None
                and existing.best_segment_start_ms is None
                and match.score >= existing.score - 1e-5
            ):
                best_by_asset[match.asset_id] = match

        profile_map: list[tuple[str, FeatureProfile]] = []
        mod_set = {m.strip().lower() for m in modalities}
        if "image" in mod_set:
            profile_map.append(("image", desc.image_profile()))
        if "audio" in mod_set:
            profile_map.append(("audio", desc.audio_profile()))
        if "video" in mod_set:
            profile_map.append(("video", desc.video_profile()))

        for modality, profile in profile_map:
            try:
                hits = self.search.find_similar_vector(
                    query_emb.values, profile, limit=limit * 2, filters=visual_filter
                )
            except IndexUnavailableError:
                continue
            for hit in hits:
                meta = self.search.get_metadata(hit.asset_id)
                occs = tuple(meta.source_occurrences) if meta else ()
                _record(
                    NaturalLanguageMediaMatch(
                        asset_id=hit.asset_id,
                        content_hash=hit.content_hash,
                        modality=modality,
                        score=hit.score,
                        profile=profile,
                        index_version=hit.index_version,
                        source_occurrences=occs,
                        explanation=f"Cross-modal cosine match in {desc.shared_space_id} ({modality}).",
                    )
                )

        if "video" in mod_set and include_video_moments:
            seg_profile = desc.video_segment_profile()
            try:
                seg_hits = self.search.search_segment_vector(
                    query_emb.values, seg_profile, filters=filters, limit=limit * 3
                )
            except IndexUnavailableError:
                seg_hits = []
            for seg in seg_hits:
                _record(
                    NaturalLanguageMediaMatch(
                        asset_id=seg.asset_id,
                        content_hash=seg.content_hash,
                        modality="video",
                        score=seg.score,
                        profile=seg_profile,
                        index_version=seg.index_version,
                        best_segment_start_ms=seg.start_ms,
                        best_segment_end_ms=seg.end_ms,
                        best_segment_id=seg.segment_id,
                        source_occurrences=seg.source_occurrences,
                        explanation=(
                            f"Matched video moment {seg.start_ms}ms-{seg.end_ms}ms "
                            f"in {desc.shared_space_id}."
                        ),
                    )
                )

        ranked = sorted(best_by_asset.values(), key=lambda m: (-m.score, m.asset_id))
        return ranked[:limit]

    def find_visually_similar(
        self,
        asset_id: str,
        *,
        modality: str = "image",
        limit: int = 20,
        filters: Mapping[str, Any] | None = None,
        include_seed: bool = False,
    ) -> list[SimilarityResult]:
        """Find visually/acoustically similar canonical assets within the provider's profile."""
        desc = self.provider.descriptor
        profile = desc.video_profile() if modality == "video" else (
            desc.audio_profile() if modality == "audio" else desc.image_profile()
        )
        return self.search.find_visually_similar(
            asset_id, profile, limit=limit, filters=filters, include_seed=include_seed
        )

    def build_smart_albums(
        self,
        *,
        similarity_threshold: float = 0.72,
        near_duplicate_threshold: float = 0.94,
        min_cluster_size: int = 2,
    ) -> list[SmartAlbum]:
        """Generate intelligent albums from real stored embeddings + canonical metadata.

        Always separates exact duplicates (proven by SHA-256 multi-occurrence)
        from visual near-duplicate review candidates.
        """
        albums: list[SmartAlbum] = []
        docs = self.search.search_metadata(limit=10000).results

        # 1. Exact duplicate occurrences (proven by canonical SHA-256)
        exact_dup_assets = [
            r.asset_id for r in docs if len(r.source_occurrences) > 1
        ]
        if exact_dup_assets:
            albums.append(
                SmartAlbum(
                    album_id="smart:exact-duplicates",
                    title="Exact Duplicates",
                    kind="exact_duplicates",
                    reason="Assets proven byte-identical via SHA-256 across multiple source occurrences.",
                    asset_ids=tuple(sorted(exact_dup_assets)),
                    representative_asset_id=sorted(exact_dup_assets)[0],
                )
            )

        # 2. Embedding-based visual clusters & near-duplicate review candidates
        desc = self.provider.descriptor
        image_profile = desc.image_profile()
        try:
            vectors = self.search.export_active_vectors(image_profile)
        except IndexUnavailableError:
            vectors = []

        if len(vectors) >= 2:
            asset_ids = [aid for aid, _ in vectors]
            mat = np.vstack([vec for _, vec in vectors])
            sim_matrix = np.clip(mat @ mat.T, -1.0, 1.0)

            # Near-duplicate review candidates (visual similarity only, never claimed exact)
            near_dup_ids: set[str] = set()
            near_scores: list[float] = []
            for i in range(len(asset_ids)):
                for j in range(i + 1, len(asset_ids)):
                    s = float(sim_matrix[i, j])
                    if s >= near_duplicate_threshold:
                        near_dup_ids.add(asset_ids[i])
                        near_dup_ids.add(asset_ids[j])
                        near_scores.append(s)
            if near_dup_ids:
                ordered = tuple(sorted(near_dup_ids))
                albums.append(
                    SmartAlbum(
                        album_id="smart:near-duplicate-candidates",
                        title="Near-Duplicate Review",
                        kind="near_duplicate_candidates",
                        reason=(
                            f"Visually similar candidates (cosine >= {near_duplicate_threshold:.2f}); "
                            "byte identity differs or remains unproven."
                        ),
                        asset_ids=ordered,
                        representative_asset_id=ordered[0],
                        average_similarity=sum(near_scores) / len(near_scores),
                    )
                )

            # Greedy centroid visual clusters
            visited: set[int] = set()
            cluster_idx = 0
            for i in range(len(asset_ids)):
                if i in visited:
                    continue
                members = [i]
                pair_scores: list[float] = []
                for j in range(i + 1, len(asset_ids)):
                    if j in visited:
                        continue
                    s = float(sim_matrix[i, j])
                    if s >= similarity_threshold:
                        members.append(j)
                        pair_scores.append(s)
                if len(members) >= min_cluster_size:
                    cluster_idx += 1
                    for m in members:
                        visited.add(m)
                    member_ids = tuple(sorted(asset_ids[m] for m in members))
                    avg_sim = sum(pair_scores) / len(pair_scores) if pair_scores else 1.0
                    # Derive human-readable label from shared tags/category if indexed
                    label = self._cluster_label(member_ids, cluster_idx)
                    albums.append(
                        SmartAlbum(
                            album_id=f"smart:cluster:{hashlib.sha256(','.join(member_ids).encode()).hexdigest()[:12]}",
                            title=label,
                            kind="visual_cluster",
                            reason=f"Grouped by EmbeddingGemma cosine similarity >= {similarity_threshold:.2f}.",
                            asset_ids=member_ids,
                            representative_asset_id=member_ids[0],
                            average_similarity=avg_sim,
                        )
                    )

        return albums

    def _cluster_label(self, asset_ids: Sequence[str], index: int) -> str:
        tag_counts: dict[str, int] = {}
        for aid in asset_ids:
            doc = self.search.get_metadata(aid)
            if doc is None:
                continue
            for tag in doc.tags:
                if tag in ("photos", "videos", "audio", "documents"):
                    continue
                tag_counts[tag] = tag_counts.get(tag, 0) + 1
        if tag_counts:
            top_tag = sorted(tag_counts.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]
            return f"{top_tag.title()} Collection"
        return f"Visual Collection {index}"
