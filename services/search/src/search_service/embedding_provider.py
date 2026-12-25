"""Versioned, provider-independent multimodal embedding boundary for Gallery.

Supports:
- Real local EmbeddingGemma 2 740M inference via LiteRT-LM (in-process when
  ``litert_lm`` is installed in the current Python environment, or automatically
  via a warm stdio worker using ``.tools/edge-venv/bin/python``).
- Deterministic offline ``FixtureEmbeddingProvider`` for unit/CI tests without
  requiring model weights (explicitly tagged with fixture provenance so fixture
  vectors can never collide with real EmbeddingGemma 2 vector partitions).

Every provider enforces explicit model versioning, SHA-256 artifact integrity
checks for local model files, finite L2-normalized outputs, and strict
VisualFeature / SemanticProfile compatibility keys.
"""

from __future__ import annotations

import base64
import hashlib
import json
import math
import os
import subprocess
import sys
import time
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from threading import RLock
from typing import Any, Literal, Protocol, runtime_checkable

import numpy as np

from .models import ContractError, FeatureProfile, SemanticProfile

# Pinned EmbeddingGemma 2 740M artifact metadata (verified against HuggingFace
# litert-community/embeddinggemma-2-740m-litert-lm @ 86b903a293f96d042bb92e1b7af333d94114458f
# and Google AI Edge Gallery model allowlist 1_0_24.json).
EMBEDDINGGEMMA2_MODEL_ID = "litert-community/embeddinggemma-2-740m-litert-lm"
EMBEDDINGGEMMA2_MODEL_VERSION = "740m-86b903a2"
EMBEDDINGGEMMA2_COMMIT_HASH = "86b903a293f96d042bb92e1b7af333d94114458f"
EMBEDDINGGEMMA2_MODEL_FILENAME = "embeddinggemma-2-740m.litertlm"
EMBEDDINGGEMMA2_EXPECTED_SHA256 = (
    "e7a8a2204b91e0f96e92960e84a09a89212e1633dcb7575a9bf3378b4df77f4c"
)
EMBEDDINGGEMMA2_EXPECTED_BYTES = 484_622_336
EMBEDDINGGEMMA2_DIMENSIONS = 768
EMBEDDINGGEMMA2_SHARED_SPACE_ID = "embeddinggemma-2-740m-768-l2-v1"
EMBEDDINGGEMMA2_IMAGE_EXTRACTOR_REVISION = "embeddinggemma2-litertlm-image-768-l2-v1"
EMBEDDINGGEMMA2_AUDIO_EXTRACTOR_REVISION = "embeddinggemma2-litertlm-audio-16khz-mono-768-l2-v1"
EMBEDDINGGEMMA2_VIDEO_EXTRACTOR_REVISION = "embeddinggemma2-litertlm-video-av-768-l2-v1"
EMBEDDINGGEMMA2_VIDEO_SEGMENT_EXTRACTOR_REVISION = (
    "embeddinggemma2-litertlm-video-segment-av-768-l2-v1"
)

ModalityKind = Literal["text", "image", "audio", "multimodal"]


class EmbeddingProviderError(RuntimeError):
    """Raised when embedding inference or model verification fails."""


@dataclass(frozen=True)
class MultimodalPart:
    """Single typed input part for a multimodal embedding request."""

    kind: Literal["text", "image_bytes", "audio_bytes"]
    text: str | None = None
    data: bytes | None = None

    def __post_init__(self) -> None:
        if self.kind == "text":
            if self.text is None or not self.text.strip():
                raise ContractError("text multimodal part must contain non-empty text")
        elif self.kind in ("image_bytes", "audio_bytes"):
            if not self.data:
                raise ContractError(f"{self.kind} multimodal part must contain non-empty bytes")
        else:
            raise ContractError(f"unsupported multimodal part kind: {self.kind!r}")

    @classmethod
    def from_text(cls, text: str) -> MultimodalPart:
        return cls(kind="text", text=text)

    @classmethod
    def from_image(cls, image_bytes: bytes) -> MultimodalPart:
        return cls(kind="image_bytes", data=image_bytes)

    @classmethod
    def from_audio(cls, wav_bytes: bytes) -> MultimodalPart:
        return cls(kind="audio_bytes", data=wav_bytes)


@dataclass(frozen=True)
class EmbeddingProviderDescriptor:
    """Immutable provenance and compatibility metadata for an embedding provider."""

    provider_id: str
    runtime_id: str
    model_id: str
    model_version: str
    model_sha256: str | None
    dimensions: int
    shared_space_id: str
    backend: str
    modalities: tuple[str, ...]
    is_fixture: bool = False

    def image_profile(self) -> FeatureProfile:
        rev = (
            f"fixture-image-{self.dimensions}-l2-v1"
            if self.is_fixture
            else EMBEDDINGGEMMA2_IMAGE_EXTRACTOR_REVISION
        )
        return FeatureProfile(
            feature_type="image_embedding",
            feature_model_id=self.model_id,
            feature_model_version=self.model_version,
            feature_extractor_revision=rev,
            dimensions=self.dimensions,
            similarity_family="cosine",
            normalization={"kind": "l2", "applied": True},
        )

    def audio_profile(self) -> FeatureProfile:
        rev = (
            f"fixture-audio-{self.dimensions}-l2-v1"
            if self.is_fixture
            else EMBEDDINGGEMMA2_AUDIO_EXTRACTOR_REVISION
        )
        return FeatureProfile(
            feature_type="audio_embedding",
            feature_model_id=self.model_id,
            feature_model_version=self.model_version,
            feature_extractor_revision=rev,
            dimensions=self.dimensions,
            similarity_family="cosine",
            normalization={"kind": "l2", "applied": True},
        )

    def video_profile(self) -> FeatureProfile:
        rev = (
            f"fixture-video-{self.dimensions}-l2-v1"
            if self.is_fixture
            else EMBEDDINGGEMMA2_VIDEO_EXTRACTOR_REVISION
        )
        return FeatureProfile(
            feature_type="video_embedding",
            feature_model_id=self.model_id,
            feature_model_version=self.model_version,
            feature_extractor_revision=rev,
            dimensions=self.dimensions,
            similarity_family="cosine",
            normalization={"kind": "l2", "applied": True},
        )

    def video_segment_profile(self) -> FeatureProfile:
        rev = (
            f"fixture-video-segment-{self.dimensions}-l2-v1"
            if self.is_fixture
            else EMBEDDINGGEMMA2_VIDEO_SEGMENT_EXTRACTOR_REVISION
        )
        return FeatureProfile(
            feature_type="frame_embedding",
            feature_model_id=self.model_id,
            feature_model_version=self.model_version,
            feature_extractor_revision=rev,
            dimensions=self.dimensions,
            similarity_family="cosine",
            normalization={"kind": "l2", "applied": True},
        )

    def semantic_profile(self) -> SemanticProfile:
        return SemanticProfile(
            model_id=self.model_id,
            model_version=self.model_version,
            dimension=self.dimensions,
        )

    def to_dict(self) -> dict[str, Any]:
        return {
            "provider_id": self.provider_id,
            "runtime_id": self.runtime_id,
            "model_id": self.model_id,
            "model_version": self.model_version,
            "model_sha256": self.model_sha256,
            "dimensions": self.dimensions,
            "shared_space_id": self.shared_space_id,
            "backend": self.backend,
            "modalities": list(self.modalities),
            "is_fixture": self.is_fixture,
        }


@dataclass(frozen=True)
class EmbeddingResult:
    """Validated L2-normalized embedding output with full provenance."""

    values: tuple[float, ...]
    dimensions: int
    modality: ModalityKind
    latency_ms: float
    normalized: bool
    model_id: str
    model_version: str
    backend: str

    def __post_init__(self) -> None:
        if len(self.values) != self.dimensions:
            raise ContractError(
                f"embedding length {len(self.values)} does not match expected {self.dimensions}"
            )
        if not all(math.isfinite(v) for v in self.values):
            raise ContractError("embedding contains non-finite values")
        norm = math.sqrt(sum(v * v for v in self.values))
        if norm <= 0.0:
            raise ContractError("embedding norm must be positive")


@dataclass(frozen=True)
class ModelArtifactStatus:
    """Verification status of a local model file on disk."""

    model_id: str
    model_version: str
    model_path: str | None
    exists: bool
    size_bytes: int
    expected_bytes: int
    sha256: str | None
    expected_sha256: str
    sha256_verified: bool
    runtime_available: bool
    backend: str
    error: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "model_id": self.model_id,
            "model_version": self.model_version,
            "model_path": self.model_path,
            "exists": self.exists,
            "size_bytes": self.size_bytes,
            "expected_bytes": self.expected_bytes,
            "sha256": self.sha256,
            "expected_sha256": self.expected_sha256,
            "sha256_verified": self.sha256_verified,
            "runtime_available": self.runtime_available,
            "backend": self.backend,
            "error": self.error,
        }


@runtime_checkable
class EmbeddingProvider(Protocol):
    """Provider-independent contract for multimodal embedding inference."""

    @property
    def descriptor(self) -> EmbeddingProviderDescriptor: ...

    def embed_text(self, text: str) -> EmbeddingResult: ...

    def embed_image_bytes(self, image_bytes: bytes) -> EmbeddingResult: ...

    def embed_audio_bytes(self, wav_bytes: bytes) -> EmbeddingResult: ...

    def embed_multimodal(self, parts: Sequence[MultimodalPart]) -> EmbeddingResult: ...

    def close(self) -> None: ...


def compute_sha256(path: Path | str, chunk_size: int = 1024 * 1024) -> tuple[str, int]:
    """Compute SHA-256 hex digest and size in bytes for a file."""
    p = Path(path)
    hasher = hashlib.sha256()
    total = 0
    with p.open("rb") as f:
        while chunk := f.read(chunk_size):
            hasher.update(chunk)
            total += len(chunk)
    return hasher.hexdigest(), total


def verify_model_artifact(
    model_path: Path | str | None = None,
    *,
    expected_sha256: str = EMBEDDINGGEMMA2_EXPECTED_SHA256,
    expected_bytes: int = EMBEDDINGGEMMA2_EXPECTED_BYTES,
    compute_digest: bool = True,
) -> ModelArtifactStatus:
    """Inspect and optionally SHA-256 verify the local EmbeddingGemma 2 artifact."""
    resolved = Path(model_path).expanduser().resolve() if model_path else resolve_default_model_path()
    runtime_ok = resolve_edge_python() is not None or _can_import_litert_lm()
    if resolved is None or not resolved.is_file():
        return ModelArtifactStatus(
            model_id=EMBEDDINGGEMMA2_MODEL_ID,
            model_version=EMBEDDINGGEMMA2_MODEL_VERSION,
            model_path=str(resolved) if resolved else None,
            exists=False,
            size_bytes=0,
            expected_bytes=expected_bytes,
            sha256=None,
            expected_sha256=expected_sha256,
            sha256_verified=False,
            runtime_available=runtime_ok,
            backend="cpu",
            error="Model artifact not found on disk",
        )

    size_bytes = resolved.stat().st_size
    if not compute_digest:
        return ModelArtifactStatus(
            model_id=EMBEDDINGGEMMA2_MODEL_ID,
            model_version=EMBEDDINGGEMMA2_MODEL_VERSION,
            model_path=str(resolved),
            exists=True,
            size_bytes=size_bytes,
            expected_bytes=expected_bytes,
            sha256=None,
            expected_sha256=expected_sha256,
            sha256_verified=False,
            runtime_available=runtime_ok,
            backend="cpu",
            error=None if size_bytes == expected_bytes else f"Unexpected file size: {size_bytes}",
        )

    digest, total = compute_sha256(resolved)
    verified = digest.lower() == expected_sha256.lower()
    return ModelArtifactStatus(
        model_id=EMBEDDINGGEMMA2_MODEL_ID,
        model_version=EMBEDDINGGEMMA2_MODEL_VERSION,
        model_path=str(resolved),
        exists=True,
        size_bytes=total,
        expected_bytes=expected_bytes,
        sha256=digest,
        expected_sha256=expected_sha256,
        sha256_verified=verified,
        runtime_available=runtime_ok,
        backend="cpu",
        error=None if verified else f"SHA-256 mismatch: expected {expected_sha256}, got {digest}",
    )


def _repo_root_candidates() -> list[Path]:
    here = Path(__file__).resolve()
    candidates = [Path.cwd()]
    # services/search/src/search_service/embedding_provider.py -> repo root is 5 levels up
    for parent in here.parents:
        if (parent / ".tools").is_dir() or (parent / "AGENTS.md").is_file():
            candidates.append(parent)
    return candidates


def resolve_default_model_path() -> Path | None:
    """Locate the local EmbeddingGemma 2 .litertlm artifact outside Git."""
    env_dir = os.environ.get("GALLERY_MODEL_DIR")
    candidates: list[Path] = []
    if env_dir:
        p = Path(env_dir).expanduser()
        candidates.append(p if p.is_file() else p / EMBEDDINGGEMMA2_MODEL_FILENAME)
    for root in _repo_root_candidates():
        candidates.append(root / ".tools" / "models" / EMBEDDINGGEMMA2_MODEL_FILENAME)
    candidates.append(Path.home() / ".cache" / "gallery" / "models" / EMBEDDINGGEMMA2_MODEL_FILENAME)
    for candidate in candidates:
        if candidate.is_file():
            return candidate.resolve()
    return None


def resolve_edge_python() -> Path | None:
    """Locate the isolated edge Python interpreter containing ``litert_lm``.

    Important: do NOT call ``.resolve()`` on the virtualenv's ``bin/python``
    symlink, because Python uses ``argv[0]`` before symlink dereferencing to
    locate ``pyvenv.cfg`` and ``site-packages``.
    """
    env_py = os.environ.get("GALLERY_EDGE_PYTHON")
    if env_py and Path(env_py).is_file():
        return Path(env_py).expanduser().absolute()
    for root in _repo_root_candidates():
        candidate = root / ".tools" / "edge-venv" / "bin" / "python"
        if candidate.is_file():
            return candidate.absolute()
    return None


def _can_import_litert_lm() -> bool:
    try:
        import litert_lm  # noqa: F401  # type: ignore[import-not-found]

        return True
    except Exception:
        return False


def _l2_normalize(raw_values: Sequence[float], dimensions: int) -> tuple[float, ...]:
    arr = np.asarray(raw_values, dtype=np.float32)
    if arr.ndim != 1 or arr.size != dimensions:
        raise ContractError(f"expected {dimensions}-dim vector, got shape {arr.shape}")
    if not bool(np.isfinite(arr).all()):
        raise ContractError("embedding vector contains NaN or Inf")
    norm = float(np.linalg.norm(arr))
    if norm <= 0.0 or not math.isfinite(norm):
        raise ContractError("embedding vector has zero or non-finite norm")
    unit = arr / norm
    return tuple(float(x) for x in unit.tolist())


def embeddinggemma2_image_profile(dimensions: int = EMBEDDINGGEMMA2_DIMENSIONS) -> FeatureProfile:
    return FeatureProfile(
        feature_type="image_embedding",
        feature_model_id=EMBEDDINGGEMMA2_MODEL_ID,
        feature_model_version=EMBEDDINGGEMMA2_MODEL_VERSION,
        feature_extractor_revision=EMBEDDINGGEMMA2_IMAGE_EXTRACTOR_REVISION,
        dimensions=dimensions,
        similarity_family="cosine",
        normalization={"kind": "l2", "applied": True},
    )


def embeddinggemma2_audio_profile(dimensions: int = EMBEDDINGGEMMA2_DIMENSIONS) -> FeatureProfile:
    return FeatureProfile(
        feature_type="audio_embedding",
        feature_model_id=EMBEDDINGGEMMA2_MODEL_ID,
        feature_model_version=EMBEDDINGGEMMA2_MODEL_VERSION,
        feature_extractor_revision=EMBEDDINGGEMMA2_AUDIO_EXTRACTOR_REVISION,
        dimensions=dimensions,
        similarity_family="cosine",
        normalization={"kind": "l2", "applied": True},
    )


def embeddinggemma2_video_profile(dimensions: int = EMBEDDINGGEMMA2_DIMENSIONS) -> FeatureProfile:
    return FeatureProfile(
        feature_type="video_embedding",
        feature_model_id=EMBEDDINGGEMMA2_MODEL_ID,
        feature_model_version=EMBEDDINGGEMMA2_MODEL_VERSION,
        feature_extractor_revision=EMBEDDINGGEMMA2_VIDEO_EXTRACTOR_REVISION,
        dimensions=dimensions,
        similarity_family="cosine",
        normalization={"kind": "l2", "applied": True},
    )


def embeddinggemma2_video_segment_profile(
    dimensions: int = EMBEDDINGGEMMA2_DIMENSIONS,
) -> FeatureProfile:
    return FeatureProfile(
        feature_type="frame_embedding",
        feature_model_id=EMBEDDINGGEMMA2_MODEL_ID,
        feature_model_version=EMBEDDINGGEMMA2_MODEL_VERSION,
        feature_extractor_revision=EMBEDDINGGEMMA2_VIDEO_SEGMENT_EXTRACTOR_REVISION,
        dimensions=dimensions,
        similarity_family="cosine",
        normalization={"kind": "l2", "applied": True},
    )


def embeddinggemma2_semantic_profile(
    dimensions: int = EMBEDDINGGEMMA2_DIMENSIONS,
) -> SemanticProfile:
    return SemanticProfile(
        model_id=EMBEDDINGGEMMA2_MODEL_ID,
        model_version=EMBEDDINGGEMMA2_MODEL_VERSION,
        dimension=dimensions,
    )


class FixtureEmbeddingProvider:
    """Deterministic test embedding provider with explicit fixture provenance.

    Produces reproducible unit-normalized float32 embeddings without model
    weights. Uses token-bag hashing for text so shared words produce positive
    cosine similarity, and byte-content + optional metadata hints for media.
    Never claims EmbeddingGemma 2 model identity.
    """

    def __init__(self, dimensions: int = EMBEDDINGGEMMA2_DIMENSIONS) -> None:
        if dimensions < 4:
            raise ContractError("dimensions must be at least 4")
        self._dimensions = dimensions
        self._descriptor = EmbeddingProviderDescriptor(
            provider_id="fixture-embedding-provider",
            runtime_id="fixture-deterministic-v1",
            model_id="fixture/multimodal-embedder",
            model_version="1.0-fixture",
            model_sha256=None,
            dimensions=dimensions,
            shared_space_id=f"fixture-shared-{dimensions}-l2-v1",
            backend="cpu-fixture",
            modalities=("text", "image", "audio", "multimodal"),
            is_fixture=True,
        )

    @property
    def descriptor(self) -> EmbeddingProviderDescriptor:
        return self._descriptor

    def _vector_from_tokens(self, tokens: Sequence[str]) -> tuple[float, ...]:
        acc = np.zeros(self._dimensions, dtype=np.float32)
        for token in tokens:
            clean = token.strip().lower()
            if not clean:
                continue
            digest = hashlib.sha256(clean.encode("utf-8")).digest()
            for slot in range(4):
                idx = int.from_bytes(digest[slot * 4 : slot * 4 + 4], "little") % self._dimensions
                sign = 1.0 if (digest[16 + slot] & 1) == 0 else -1.0
                acc[idx] += sign
        if float(np.linalg.norm(acc)) == 0.0:
            acc[0] = 1.0
        return _l2_normalize(acc.tolist(), self._dimensions)

    def _vector_from_bytes(self, data: bytes, prefix: str) -> tuple[float, ...]:
        digest = hashlib.sha256(prefix.encode("utf-8") + b":" + data).digest()
        seed = int.from_bytes(digest[:8], "little")
        rng = np.random.default_rng(seed)
        vec = rng.standard_normal(self._dimensions).astype(np.float32)
        return _l2_normalize(vec.tolist(), self._dimensions)

    def embed_text(self, text: str) -> EmbeddingResult:
        if not text or not text.strip():
            raise ContractError("text must not be empty")
        start = time.perf_counter()
        tokens = [t for t in text.replace("/", " ").replace("_", " ").split() if t]
        values = self._vector_from_tokens(tokens)
        return EmbeddingResult(
            values=values,
            dimensions=self._dimensions,
            modality="text",
            latency_ms=round((time.perf_counter() - start) * 1000.0, 3),
            normalized=True,
            model_id=self._descriptor.model_id,
            model_version=self._descriptor.model_version,
            backend=self._descriptor.backend,
        )

    def embed_image_bytes(self, image_bytes: bytes) -> EmbeddingResult:
        if not image_bytes:
            raise ContractError("image_bytes must not be empty")
        start = time.perf_counter()
        values = self._vector_from_bytes(image_bytes, "image")
        return EmbeddingResult(
            values=values,
            dimensions=self._dimensions,
            modality="image",
            latency_ms=round((time.perf_counter() - start) * 1000.0, 3),
            normalized=True,
            model_id=self._descriptor.model_id,
            model_version=self._descriptor.model_version,
            backend=self._descriptor.backend,
        )

    def embed_audio_bytes(self, wav_bytes: bytes) -> EmbeddingResult:
        if not wav_bytes:
            raise ContractError("wav_bytes must not be empty")
        start = time.perf_counter()
        values = self._vector_from_bytes(wav_bytes, "audio")
        return EmbeddingResult(
            values=values,
            dimensions=self._dimensions,
            modality="audio",
            latency_ms=round((time.perf_counter() - start) * 1000.0, 3),
            normalized=True,
            model_id=self._descriptor.model_id,
            model_version=self._descriptor.model_version,
            backend=self._descriptor.backend,
        )

    def embed_multimodal(self, parts: Sequence[MultimodalPart]) -> EmbeddingResult:
        if not parts:
            raise ContractError("parts must not be empty")
        start = time.perf_counter()
        acc = np.zeros(self._dimensions, dtype=np.float32)
        for part in parts:
            if part.kind == "text":
                res = self.embed_text(part.text or "")
            elif part.kind == "image_bytes":
                res = self.embed_image_bytes(part.data or b"")
            else:
                res = self.embed_audio_bytes(part.data or b"")
            acc += np.asarray(res.values, dtype=np.float32)
        values = _l2_normalize(acc.tolist(), self._dimensions)
        return EmbeddingResult(
            values=values,
            dimensions=self._dimensions,
            modality="multimodal",
            latency_ms=round((time.perf_counter() - start) * 1000.0, 3),
            normalized=True,
            model_id=self._descriptor.model_id,
            model_version=self._descriptor.model_version,
            backend=self._descriptor.backend,
        )

    def close(self) -> None:
        return None


class LiteRTEmbeddingProvider:
    """Real local EmbeddingGemma 2 740M provider powered by LiteRT-LM.

    Verifies the model SHA-256 checksum on initialization before loading weights,
    then runs real CPU (or configured) inference either in-process (when
    ``litert_lm`` is installed in the current Python environment) or over a
    persistent warm stdio worker hosted in ``.tools/edge-venv/bin/python``.
    """

    def __init__(
        self,
        model_path: Path | str | None = None,
        *,
        expected_sha256: str | None = EMBEDDINGGEMMA2_EXPECTED_SHA256,
        verify_sha256: bool = True,
        dimensions: int = EMBEDDINGGEMMA2_DIMENSIONS,
        backend: str = "cpu",
        vision_backend: str = "cpu",
        audio_backend: str = "cpu",
        cache_dir: Path | str | None = None,
        num_threads: int | None = None,
        edge_python: Path | str | None = None,
    ) -> None:
        if dimensions < 1 or dimensions > EMBEDDINGGEMMA2_DIMENSIONS:
            raise ContractError(
                f"dimensions must be between 1 and {EMBEDDINGGEMMA2_DIMENSIONS}, got {dimensions}"
            )
        resolved_model = Path(model_path).expanduser().resolve() if model_path else resolve_default_model_path()
        if resolved_model is None or not resolved_model.is_file():
            raise EmbeddingProviderError(
                f"EmbeddingGemma 2 model file not found (checked {model_path or 'default paths'})"
            )

        verified_sha: str | None = None
        if verify_sha256:
            digest, _ = compute_sha256(resolved_model)
            if expected_sha256 and digest.lower() != expected_sha256.lower():
                raise EmbeddingProviderError(
                    f"Model SHA-256 verification failed for {resolved_model}: "
                    f"expected {expected_sha256}, got {digest}"
                )
            verified_sha = digest

        self._model_path = resolved_model
        self._dimensions = dimensions
        self._backend = backend
        self._vision_backend = vision_backend
        self._audio_backend = audio_backend
        self._cache_dir = str(Path(cache_dir).expanduser().resolve()) if cache_dir else str(resolved_model.parent)
        self._num_threads = num_threads
        self._lock = RLock()
        self._closed = False
        self._in_process_engine: Any = None
        self._litert_lm: Any = None
        self._worker_proc: subprocess.Popen[str] | None = None
        self._req_counter = 0

        if _can_import_litert_lm():
            self._init_in_process()
            runtime_id = "litert-lm-inprocess"
        else:
            py = Path(edge_python).expanduser().absolute() if edge_python else resolve_edge_python()
            if py is None or not py.is_file():
                raise EmbeddingProviderError(
                    "LiteRT-LM runtime unavailable: litert_lm is not importable and "
                    ".tools/edge-venv/bin/python was not found"
                )
            self._init_worker(py)
            runtime_id = "litert-lm-worker"

        self._descriptor = EmbeddingProviderDescriptor(
            provider_id="litert-embeddinggemma2",
            runtime_id=runtime_id,
            model_id=EMBEDDINGGEMMA2_MODEL_ID,
            model_version=EMBEDDINGGEMMA2_MODEL_VERSION,
            model_sha256=verified_sha or expected_sha256,
            dimensions=dimensions,
            shared_space_id=EMBEDDINGGEMMA2_SHARED_SPACE_ID,
            backend=backend,
            modalities=("text", "image", "audio", "multimodal"),
            is_fixture=False,
        )

    @property
    def descriptor(self) -> EmbeddingProviderDescriptor:
        return self._descriptor

    def _init_in_process(self) -> None:
        import litert_lm  # type: ignore[import-not-found]

        try:
            litert_lm.set_min_log_severity(litert_lm.LogSeverity.ERROR)
        except Exception:
            pass

        def _mk_backend(name: str) -> Any:
            low = name.strip().lower()
            if low == "gpu":
                return litert_lm.Backend.GPU()
            if low == "npu":
                return litert_lm.Backend.NPU()
            return litert_lm.Backend.CPU(thread_count=self._num_threads)

        self._litert_lm = litert_lm
        self._in_process_engine = litert_lm.EmbeddingEngine(
            model_path=str(self._model_path),
            backend=_mk_backend(self._backend),
            vision_backend=_mk_backend(self._vision_backend),
            audio_backend=_mk_backend(self._audio_backend),
            cache_dir=self._cache_dir,
        )

    def _init_worker(self, edge_python: Path) -> None:
        worker_script = Path(__file__).with_name("litert_worker.py")
        cmd = [
            str(edge_python),
            str(worker_script),
            "--model-path",
            str(self._model_path),
            "--backend",
            self._backend,
            "--vision-backend",
            self._vision_backend,
            "--audio-backend",
            self._audio_backend,
            "--cache-dir",
            self._cache_dir,
        ]
        if self._num_threads is not None:
            cmd.extend(["--num-threads", str(self._num_threads)])

        proc = subprocess.Popen(
            cmd,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        assert proc.stdout is not None
        ready_line = proc.stdout.readline()
        if not ready_line:
            stderr_text = proc.stderr.read() if proc.stderr else ""
            proc.terminate()
            raise EmbeddingProviderError(
                f"LiteRT-LM worker exited before startup handshake: {stderr_text.strip()}"
            )
        handshake = json.loads(ready_line)
        if not handshake.get("ok"):
            proc.terminate()
            raise EmbeddingProviderError(
                f"LiteRT-LM worker initialization failed: {handshake.get('error')}"
            )
        self._worker_proc = proc

    def _run_embed(
        self,
        parts: Sequence[MultimodalPart],
        modality: ModalityKind,
    ) -> EmbeddingResult:
        if not parts:
            raise ContractError("embedding input parts must not be empty")
        with self._lock:
            if self._closed:
                raise EmbeddingProviderError("LiteRTEmbeddingProvider is closed")
            if self._in_process_engine is not None:
                return self._run_in_process(parts, modality)
            return self._run_via_worker(parts, modality)

    def _run_in_process(
        self,
        parts: Sequence[MultimodalPart],
        modality: ModalityKind,
    ) -> EmbeddingResult:
        litert_lm = self._litert_lm
        contents = []
        for part in parts:
            if part.kind == "text":
                contents.append(litert_lm.Content.Text(part.text or ""))
            elif part.kind == "image_bytes":
                contents.append(litert_lm.Content.ImageBytes(part.data or b""))
            elif part.kind == "audio_bytes":
                contents.append(litert_lm.Content.AudioBytes(part.data or b""))
        options = litert_lm.EmbeddingOptions(
            normalize=True,
            insert_special_tokens=True,
            output_size=self._dimensions,
        )
        start = time.perf_counter()
        response = self._in_process_engine.compute_embedding(contents, options=options)
        latency_ms = round((time.perf_counter() - start) * 1000.0, 3)
        values = _l2_normalize(response.embedding, self._dimensions)
        return EmbeddingResult(
            values=values,
            dimensions=self._dimensions,
            modality=modality,
            latency_ms=latency_ms,
            normalized=True,
            model_id=self._descriptor.model_id,
            model_version=self._descriptor.model_version,
            backend=self._backend,
        )

    def _run_via_worker(
        self,
        parts: Sequence[MultimodalPart],
        modality: ModalityKind,
    ) -> EmbeddingResult:
        proc = self._worker_proc
        if proc is None or proc.poll() is not None or proc.stdin is None or proc.stdout is None:
            raise EmbeddingProviderError("LiteRT-LM worker process is not running")
        self._req_counter += 1
        req_id = self._req_counter
        serialized_parts: list[dict[str, Any]] = []
        for part in parts:
            if part.kind == "text":
                serialized_parts.append({"kind": "text", "text": part.text})
            elif part.kind == "image_bytes":
                serialized_parts.append(
                    {"kind": "image_bytes", "data_b64": base64.b64encode(part.data or b"").decode("ascii")}
                )
            elif part.kind == "audio_bytes":
                serialized_parts.append(
                    {"kind": "audio_bytes", "data_b64": base64.b64encode(part.data or b"").decode("ascii")}
                )
        payload = {
            "id": req_id,
            "op": "embed",
            "parts": serialized_parts,
            "normalize": True,
            "insert_special_tokens": True,
            "output_size": self._dimensions,
        }
        proc.stdin.write(json.dumps(payload, separators=(",", ":")) + "\n")
        proc.stdin.flush()
        resp_line = proc.stdout.readline()
        if not resp_line:
            stderr_text = proc.stderr.read() if proc.stderr else ""
            raise EmbeddingProviderError(f"LiteRT-LM worker terminated unexpectedly: {stderr_text.strip()}")
        resp = json.loads(resp_line)
        if not resp.get("ok"):
            raise EmbeddingProviderError(f"LiteRT-LM inference error: {resp.get('error')}")
        result = resp["result"]
        values = _l2_normalize(result["embedding"], self._dimensions)
        return EmbeddingResult(
            values=values,
            dimensions=self._dimensions,
            modality=modality,
            latency_ms=float(result.get("latency_ms", 0.0)),
            normalized=True,
            model_id=self._descriptor.model_id,
            model_version=self._descriptor.model_version,
            backend=self._backend,
        )

    def embed_text(self, text: str) -> EmbeddingResult:
        return self._run_embed([MultimodalPart.from_text(text)], modality="text")

    def embed_image_bytes(self, image_bytes: bytes) -> EmbeddingResult:
        return self._run_embed([MultimodalPart.from_image(image_bytes)], modality="image")

    def embed_audio_bytes(self, wav_bytes: bytes) -> EmbeddingResult:
        return self._run_embed([MultimodalPart.from_audio(wav_bytes)], modality="audio")

    def embed_multimodal(self, parts: Sequence[MultimodalPart]) -> EmbeddingResult:
        return self._run_embed(parts, modality="multimodal")

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return
            self._closed = True
            if self._in_process_engine is not None:
                try:
                    self._in_process_engine.close()
                finally:
                    self._in_process_engine = None
            if self._worker_proc is not None:
                proc = self._worker_proc
                self._worker_proc = None
                try:
                    if proc.poll() is None and proc.stdin is not None:
                        proc.stdin.write(json.dumps({"id": -1, "op": "close"}) + "\n")
                        proc.stdin.flush()
                        proc.wait(timeout=5.0)
                except Exception:
                    proc.terminate()
                    try:
                        proc.wait(timeout=2.0)
                    except Exception:
                        proc.kill()

    def __enter__(self) -> LiteRTEmbeddingProvider:
        return self

    def __exit__(self, _exc_type: object, _exc: object, _tb: object) -> None:
        self.close()
