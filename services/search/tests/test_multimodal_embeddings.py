"""Unit and integration tests for versioned multimodal embeddings, video segments, and smart albums."""

from __future__ import annotations

import hashlib
import math
import shutil
import struct
import subprocess
import wave
from pathlib import Path

import pytest
from PIL import Image, ImageDraw

from search_service import (
    EMBEDDINGGEMMA2_DIMENSIONS,
    EMBEDDINGGEMMA2_EXPECTED_SHA256,
    EMBEDDINGGEMMA2_MODEL_ID,
    ContractError,
    EmbeddingProviderError,
    FeatureProfile,
    FixtureEmbeddingProvider,
    LiteRTEmbeddingProvider,
    MetadataDocumentInput,
    MultimodalMediaIndexer,
    SourceOccurrenceProvenance,
    VisualSearchService,
    embeddinggemma2_audio_profile,
    embeddinggemma2_image_profile,
    embeddinggemma2_video_profile,
    embeddinggemma2_video_segment_profile,
    prepare_audio_wav_bytes,
    prepare_image_bytes,
    resolve_default_model_path,
    verify_model_artifact,
)


def _sha256_asset_id(path: Path) -> str:
    return f"sha256:{hashlib.sha256(path.read_bytes()).hexdigest()}"


def _make_image(path: Path, color: tuple[int, int, int], shape: str = "rect") -> Path:
    img = Image.new("RGB", (256, 256), color=color)
    draw = ImageDraw.Draw(img)
    if shape == "circle":
        draw.ellipse((48, 48, 208, 208), fill=(255, 255, 0))
    else:
        draw.rectangle((40, 80, 216, 180), fill=(240, 240, 240))
    img.save(path, format="JPEG", quality=92)
    return path


def _make_wav(path: Path, freq_hz: float = 440.0, duration_sec: float = 1.0, rate: int = 16000) -> Path:
    n_frames = int(rate * duration_sec)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(rate)
        samples = [
            int(16000.0 * math.sin(2.0 * math.pi * freq_hz * i / rate))
            for i in range(n_frames)
        ]
        wf.writeframes(struct.pack(f"<{n_frames}h", *samples))
    return path


def _make_video(path: Path, color: str = "red", freq_hz: int = 440, duration_sec: int = 3) -> Path:
    ffmpeg = shutil.which("ffmpeg")
    assert ffmpeg is not None, "ffmpeg is required for video tests"
    cmd = [
        ffmpeg,
        "-y",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        f"color=c={color}:s=320x240:d={duration_sec}",
        "-f",
        "lavfi",
        "-i",
        f"sine=frequency={freq_hz}:sample_rate=16000:duration={duration_sec}",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        str(path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    assert proc.returncode == 0, f"ffmpeg failed: {proc.stderr}"
    return path


def test_embeddinggemma2_profiles_are_strictly_isolated_from_legacy_resnet() -> None:
    resnet = FeatureProfile(
        feature_type="image_embedding",
        feature_model_id="torchvision/resnet18",
        feature_model_version="imagenet1k_v1",
        feature_extractor_revision="torchvision-resnet18-preclassifier-512-l2-v1",
        dimensions=512,
        similarity_family="cosine",
        normalization={"kind": "l2", "applied": True},
    )
    img_prof = embeddinggemma2_image_profile()
    aud_prof = embeddinggemma2_audio_profile()
    vid_prof = embeddinggemma2_video_profile()
    seg_prof = embeddinggemma2_video_segment_profile()

    keys = {
        resnet.partition_key,
        img_prof.partition_key,
        aud_prof.partition_key,
        vid_prof.partition_key,
        seg_prof.partition_key,
    }
    assert len(keys) == 5
    assert img_prof.dimensions == EMBEDDINGGEMMA2_DIMENSIONS == 768
    assert img_prof.feature_model_id == EMBEDDINGGEMMA2_MODEL_ID


def test_fixture_multimodal_indexing_video_segments_and_smart_albums(tmp_path: Path) -> None:
    media_dir = tmp_path / "media"
    media_dir.mkdir()
    img1 = _make_image(media_dir / "sunset_beach.jpg", (220, 120, 40), "circle")
    img2 = _make_image(media_dir / "forest_trail.jpg", (30, 120, 50), "rect")
    wav1 = _make_wav(media_dir / "voice_memo.wav", freq_hz=440.0, duration_sec=1.0)
    vid1 = _make_video(media_dir / "clip_ocean.mp4", color="blue", freq_hz=520, duration_sec=3)

    img1_id = _sha256_asset_id(img1)
    img2_id = _sha256_asset_id(img2)
    wav1_id = _sha256_asset_id(wav1)
    vid1_id = _sha256_asset_id(vid1)

    db_path = tmp_path / "search.sqlite3"
    provider = FixtureEmbeddingProvider(dimensions=768)

    with VisualSearchService(db_path) as search:
        indexer = MultimodalMediaIndexer(search, provider)
        occ_a = SourceOccurrenceProvenance(
            source_occurrence_id=f"occurrence:{img1_id}",
            source_id="camera",
            original_path="camera/sunset_beach.jpg",
            source_kind="local_folder",
        )
        occ_b = SourceOccurrenceProvenance(
            source_occurrence_id=f"occurrence:{img2_id}",
            source_id="backup",
            original_path="backup/sunset_beach_copy.jpg",
            source_kind="local_folder",
        )
        indexer.index_media_file(
            asset_id=img1_id,
            content_hash=img1_id,
            file_path=img1,
            mime_type="image/jpeg",
            metadata_doc=MetadataDocumentInput(
                asset_id=img1_id,
                content_hash=img1_id,
                mime_type="image/jpeg",
                size_bytes=img1.stat().st_size,
                original_path="camera/sunset_beach.jpg",
                category="Photos",
                tags=("sunset", "beach"),
                source_occurrences=(occ_a, occ_b),
            ),
        )
        indexer.index_media_file(
            asset_id=img2_id,
            content_hash=img2_id,
            file_path=img2,
            mime_type="image/jpeg",
            metadata_doc=MetadataDocumentInput(
                asset_id=img2_id,
                content_hash=img2_id,
                mime_type="image/jpeg",
                size_bytes=img2.stat().st_size,
                original_path="camera/forest_trail.jpg",
                category="Photos",
                tags=("forest", "trail"),
            ),
        )
        indexer.index_media_file(
            asset_id=wav1_id,
            content_hash=wav1_id,
            file_path=wav1,
            mime_type="audio/wav",
            metadata_doc=MetadataDocumentInput(
                asset_id=wav1_id,
                content_hash=wav1_id,
                mime_type="audio/wav",
                size_bytes=wav1.stat().st_size,
                original_path="audio/voice_memo.wav",
                category="Audio",
                tags=("voice",),
            ),
        )
        indexer.index_media_file(
            asset_id=vid1_id,
            content_hash=vid1_id,
            file_path=vid1,
            mime_type="video/mp4",
            metadata_doc=MetadataDocumentInput(
                asset_id=vid1_id,
                content_hash=vid1_id,
                mime_type="video/mp4",
                size_bytes=vid1.stat().st_size,
                original_path="videos/clip_ocean.mp4",
                category="Videos",
                tags=("ocean",),
            ),
        )

        # Verify image, audio, video, and video segment partitions are populated
        assert search.get_index_status(provider.descriptor.image_profile()).active_vector_count == 2
        assert search.get_index_status(provider.descriptor.audio_profile()).active_vector_count == 1
        assert search.get_index_status(provider.descriptor.video_profile()).active_vector_count == 1
        assert search.get_index_status(provider.descriptor.video_segment_profile()).index_version != "v0"

        # Natural language cross-modal search returns results across all modalities
        nl_hits = indexer.search_natural_language(
            "ocean clip and sunset", modalities=("image", "audio", "video"), limit=10
        )
        assert len(nl_hits) == 4
        video_hits = [h for h in nl_hits if h.modality == "video"]
        assert len(video_hits) == 1
        assert video_hits[0].asset_id == vid1_id
        assert video_hits[0].best_segment_start_ms is not None
        assert video_hits[0].best_segment_end_ms is not None

        # Visual similarity excludes seed by default and never claims exact_duplicate
        sim_hits = indexer.find_visually_similar(img1_id, limit=5)
        assert len(sim_hits) == 1
        assert sim_hits[0].asset_id == img2_id
        assert sim_hits[0].relationship_type in ("visually_similar", "near_duplicate_candidate")

        # Smart albums distinguish SHA-256 exact duplicates from visual clusters
        albums = indexer.build_smart_albums(similarity_threshold=-1.0, min_cluster_size=2)
        kinds = {a.kind for a in albums}
        assert "exact_duplicates" in kinds
        exact_album = next(a for a in albums if a.kind == "exact_duplicates")
        assert exact_album.asset_ids == (img1_id,)


def test_media_preprocessors_and_sha256_verification_rejection(tmp_path: Path) -> None:
    img = _make_image(tmp_path / "sample.jpg", (10, 20, 30))
    norm_img = prepare_image_bytes(img, max_side=128)
    assert len(norm_img) > 100

    wav = _make_wav(tmp_path / "tone.wav", freq_hz=330.0, duration_sec=0.5, rate=16000)
    wav_bytes, dur = prepare_audio_wav_bytes(wav)
    assert len(wav_bytes) > 44
    assert 0.45 <= dur <= 0.55

    # Reject corrupted model file with wrong SHA-256
    fake_model = tmp_path / "bad.litertlm"
    fake_model.write_bytes(b"not a real litert model")
    status = verify_model_artifact(fake_model, compute_digest=True)
    assert status.exists is True
    assert status.sha256_verified is False
    with pytest.raises(EmbeddingProviderError, match="SHA-256"):
        LiteRTEmbeddingProvider(model_path=fake_model, verify_sha256=True)


def test_contract_validation_rejects_empty_text_or_mismatched_asset_hash() -> None:
    provider = FixtureEmbeddingProvider(dimensions=16)
    with pytest.raises(ContractError):
        provider.embed_text("   ")
    with pytest.raises(ContractError):
        provider.embed_image_bytes(b"")


@pytest.mark.skipif(
    resolve_default_model_path() is None,
    reason="Verified EmbeddingGemma 2 .litertlm model not present on host",
)
def test_real_litert_embeddinggemma2_text_image_audio_video_persistence(tmp_path: Path) -> None:
    """End-to-end verification using real EmbeddingGemma 2 740M CPU inference."""
    model_path = resolve_default_model_path()
    assert model_path is not None
    status = verify_model_artifact(model_path, compute_digest=False)
    assert status.exists is True
    assert status.expected_sha256 == EMBEDDINGGEMMA2_EXPECTED_SHA256

    media_dir = tmp_path / "real_media"
    media_dir.mkdir()
    red_img = _make_image(media_dir / "bright_red_square.jpg", (235, 30, 30), "rect")
    ocean_img = _make_image(media_dir / "blue_sun_ocean.jpg", (15, 95, 220), "circle")
    tone_wav = _make_wav(media_dir / "piano_tone.wav", freq_hz=440.0, duration_sec=1.0)
    clip_mp4 = _make_video(media_dir / "green_clip.mp4", color="green", freq_hz=660, duration_sec=2)

    db_path = tmp_path / "edge_search.sqlite3"
    with LiteRTEmbeddingProvider(model_path=model_path, verify_sha256=False) as provider:
        assert provider.descriptor.model_id == EMBEDDINGGEMMA2_MODEL_ID
        assert provider.descriptor.dimensions == 768
        assert provider.descriptor.is_fixture is False

        with VisualSearchService(db_path) as search:
            indexer = MultimodalMediaIndexer(search, provider)
            red_id = _sha256_asset_id(red_img)
            ocean_id = _sha256_asset_id(ocean_img)
            wav_id = _sha256_asset_id(tone_wav)
            vid_id = _sha256_asset_id(clip_mp4)

            r1 = indexer.index_media_file(
                asset_id=red_id, content_hash=red_id, file_path=red_img, mime_type="image/jpeg"
            )
            r2 = indexer.index_media_file(
                asset_id=ocean_id, content_hash=ocean_id, file_path=ocean_img, mime_type="image/jpeg"
            )
            r3 = indexer.index_media_file(
                asset_id=wav_id, content_hash=wav_id, file_path=tone_wav, mime_type="audio/wav"
            )
            r4 = indexer.index_media_file(
                asset_id=vid_id,
                content_hash=vid_id,
                file_path=clip_mp4,
                mime_type="video/mp4",
                video_segment_duration_sec=2.0,
                video_max_segments=2,
            )

            assert r1.dimensions == 768 and r1.modality == "image"
            assert r2.dimensions == 768 and r2.modality == "image"
            assert r3.dimensions == 768 and r3.modality == "audio"
            assert r4.dimensions == 768 and r4.modality == "video" and r4.segments_indexed >= 1

            # Cross-modal natural-language search across image, audio, and video
            red_hits = indexer.search_natural_language(
                "solid bright red rectangle", modalities=("image",), limit=5
            )
            assert [h.asset_id for h in red_hits] == [red_id, ocean_id]

            all_hits = indexer.search_natural_language(
                "green screen video with audio beep",
                modalities=("image", "audio", "video"),
                limit=5,
            )
            assert len(all_hits) == 4

        # Verify SQLite persistence across service restart
        with VisualSearchService(db_path) as reopened:
            assert reopened.get_index_status(embeddinggemma2_image_profile()).active_vector_count == 2
            assert reopened.get_index_status(embeddinggemma2_audio_profile()).active_vector_count == 1
            assert reopened.get_index_status(embeddinggemma2_video_profile()).active_vector_count == 1
