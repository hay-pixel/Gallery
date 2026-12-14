"""Media preprocessing for image, audio, and video embedding extraction.

Prepares canonical media files into the exact byte encodings expected by
EmbeddingGemma 2 / LiteRT-LM:
- Images: RGB JPEG/PNG normalized to a bounded resolution.
- Audio: 16 kHz mono 16-bit PCM WAV (matching EmbeddingGemma 2's miniaudio
  16 kHz / 128 mel-bin encoder contract).
- Video: Representative timestamped keyframes plus aligned 16 kHz mono audio
  segments via ffprobe/ffmpeg (preserving parent canonical asset identity).

Reference: Audio interleaving & 16 kHz mono resampling patterns adapted from
Google AI Edge Gallery (Apache-2.0, VideoAudioExtractor.kt & AudioInterleaving.kt).
"""

from __future__ import annotations

import io
import json
import shutil
import subprocess
import tempfile
import wave
from dataclasses import dataclass
from pathlib import Path

from .models import ContractError

TARGET_AUDIO_SAMPLE_RATE = 16_000
TARGET_AUDIO_CHANNELS = 1
TARGET_AUDIO_SAMPLE_WIDTH = 2  # 16-bit signed PCM


class MediaPreprocessingError(RuntimeError):
    """Raised when a media file cannot be decoded or preprocessed."""


@dataclass(frozen=True)
class VideoSegmentMedia:
    """One extracted video segment containing a keyframe and optional aligned audio."""

    segment_index: int
    start_ms: int
    end_ms: int
    frame_jpeg_bytes: bytes
    audio_wav_bytes: bytes | None = None

    @property
    def label(self) -> str:
        seconds = self.start_ms // 1000
        return f"{seconds // 60:02d}:{seconds % 60:02d}"


def prepare_image_bytes(
    source: Path | str | bytes,
    *,
    max_side: int = 1024,
    jpeg_quality: int = 90,
) -> bytes:
    """Normalize an image file or raw bytes into RGB JPEG bytes for embedding."""
    if max_side < 32:
        raise ContractError("max_side must be at least 32")
    raw = source if isinstance(source, bytes) else Path(source).read_bytes()
    if not raw:
        raise MediaPreprocessingError("image payload is empty")

    try:
        from PIL import Image, ImageOps  # type: ignore[import-untyped]
    except ImportError:
        return raw

    try:
        with Image.open(io.BytesIO(raw)) as img:
            img = ImageOps.exif_transpose(img)
            if img.mode != "RGB":
                img = img.convert("RGB")
            width, height = img.size
            longest = max(width, height)
            if longest > max_side:
                scale = max_side / float(longest)
                new_size = (max(1, int(round(width * scale))), max(1, int(round(height * scale))))
                img = img.resize(new_size, Image.Resampling.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=jpeg_quality)
            return buf.getvalue()
    except Exception as exc:
        raise MediaPreprocessingError(f"failed to decode image: {exc}") from exc


def _inspect_wav_bytes(raw: bytes) -> tuple[bool, float]:
    """Return (is_16khz_mono_pcm16_wav, duration_seconds)."""
    try:
        with wave.open(io.BytesIO(raw), "rb") as wf:
            rate = wf.getframerate()
            channels = wf.getnchannels()
            width = wf.getsampwidth()
            frames = wf.getnframes()
            duration = frames / float(rate) if rate > 0 else 0.0
            compatible = (
                rate == TARGET_AUDIO_SAMPLE_RATE
                and channels == TARGET_AUDIO_CHANNELS
                and width == TARGET_AUDIO_SAMPLE_WIDTH
                and frames > 0
            )
            return compatible, duration
    except Exception:
        return False, 0.0


def prepare_audio_wav_bytes(
    source: Path | str,
    *,
    max_duration_sec: float = 30.0,
) -> tuple[bytes, float]:
    """Return 16 kHz mono 16-bit PCM WAV bytes and duration in seconds."""
    path = Path(source).expanduser().resolve()
    if not path.is_file():
        raise MediaPreprocessingError(f"audio file not found: {path}")

    if path.suffix.lower() == ".wav":
        raw = path.read_bytes()
        compatible, duration = _inspect_wav_bytes(raw)
        if compatible and duration <= max_duration_sec:
            return raw, duration

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise MediaPreprocessingError(
            "ffmpeg is required to transcode non-16kHz-mono WAV audio files"
        )

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=True) as tmp:
        cmd = [
            ffmpeg,
            "-y",
            "-loglevel",
            "error",
            "-i",
            str(path),
            "-t",
            f"{max_duration_sec:.2f}",
            "-ac",
            str(TARGET_AUDIO_CHANNELS),
            "-ar",
            str(TARGET_AUDIO_SAMPLE_RATE),
            "-acodec",
            "pcm_s16le",
            "-f",
            "wav",
            tmp.name,
        ]
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
        if proc.returncode != 0:
            raise MediaPreprocessingError(
                f"ffmpeg audio conversion failed for {path.name}: {proc.stderr.strip()}"
            )
        wav_bytes = Path(tmp.name).read_bytes()

    compatible, duration = _inspect_wav_bytes(wav_bytes)
    if not compatible or not wav_bytes:
        raise MediaPreprocessingError(f"converted audio is invalid or empty for {path.name}")
    return wav_bytes, duration


def probe_video_metadata(source: Path | str) -> tuple[float, bool]:
    """Return (duration_seconds, has_audio_stream) for a video file using ffprobe."""
    path = Path(source).expanduser().resolve()
    if not path.is_file():
        raise MediaPreprocessingError(f"video file not found: {path}")
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        raise MediaPreprocessingError("ffprobe is required for video indexing")

    cmd = [
        ffprobe,
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        raise MediaPreprocessingError(f"ffprobe failed for {path.name}: {proc.stderr.strip()}")

    data = json.loads(proc.stdout or "{}")
    duration_str = data.get("format", {}).get("duration")
    duration = float(duration_str) if duration_str not in (None, "N/A") else 0.0
    streams = data.get("streams", [])
    has_audio = any(s.get("codec_type") == "audio" for s in streams)
    if duration <= 0.0:
        for stream in streams:
            s_dur = stream.get("duration")
            if s_dur not in (None, "N/A"):
                duration = max(duration, float(s_dur))
    return max(duration, 0.0), has_audio


def extract_video_segments(
    source: Path | str,
    *,
    segment_duration_sec: float = 4.0,
    max_segments: int = 8,
    max_frame_side: int = 768,
    include_audio: bool = True,
) -> list[VideoSegmentMedia]:
    """Extract timestamped keyframes and optional aligned 16 kHz mono WAV audio clips."""
    if segment_duration_sec <= 0:
        raise ContractError("segment_duration_sec must be positive")
    if max_segments < 1:
        raise ContractError("max_segments must be at least 1")

    path = Path(source).expanduser().resolve()
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise MediaPreprocessingError("ffmpeg is required for video segment extraction")

    duration_sec, has_audio = probe_video_metadata(path)
    if duration_sec <= 0.0:
        duration_sec = segment_duration_sec

    # Compute evenly spaced segment windows capped at max_segments
    raw_count = max(1, int(round(duration_sec / segment_duration_sec)))
    seg_count = min(max_segments, raw_count)
    window_sec = duration_sec / float(seg_count)

    segments: list[VideoSegmentMedia] = []
    with tempfile.TemporaryDirectory(prefix="gallery_vid_") as tmpdir:
        tmp = Path(tmpdir)
        for idx in range(seg_count):
            start_sec = idx * window_sec
            end_sec = min(duration_sec, (idx + 1) * window_sec)
            frame_time = min(max(0.0, start_sec + (end_sec - start_sec) * 0.5), max(0.0, duration_sec - 0.05))

            frame_path = tmp / f"frame_{idx:03d}.jpg"
            frame_cmd = [
                ffmpeg,
                "-y",
                "-loglevel",
                "error",
                "-ss",
                f"{frame_time:.3f}",
                "-i",
                str(path),
                "-frames:v",
                "1",
                "-q:v",
                "3",
                str(frame_path),
            ]
            proc = subprocess.run(frame_cmd, capture_output=True, text=True, check=False)
            if proc.returncode != 0 or not frame_path.is_file() or frame_path.stat().st_size == 0:
                # Fallback to first frame at 0.0s for very short videos
                fallback_cmd = [
                    ffmpeg,
                    "-y",
                    "-loglevel",
                    "error",
                    "-i",
                    str(path),
                    "-frames:v",
                    "1",
                    "-q:v",
                    "3",
                    str(frame_path),
                ]
                proc2 = subprocess.run(fallback_cmd, capture_output=True, text=True, check=False)
                if proc2.returncode != 0 or not frame_path.is_file() or frame_path.stat().st_size == 0:
                    raise MediaPreprocessingError(
                        f"failed to extract video frame {idx} from {path.name}: {proc2.stderr.strip()}"
                    )
            frame_bytes = prepare_image_bytes(frame_path.read_bytes(), max_side=max_frame_side)

            audio_bytes: bytes | None = None
            if include_audio and has_audio:
                audio_path = tmp / f"audio_{idx:03d}.wav"
                clip_len = max(0.25, end_sec - start_sec)
                audio_cmd = [
                    ffmpeg,
                    "-y",
                    "-loglevel",
                    "error",
                    "-ss",
                    f"{start_sec:.3f}",
                    "-t",
                    f"{clip_len:.3f}",
                    "-i",
                    str(path),
                    "-vn",
                    "-ac",
                    str(TARGET_AUDIO_CHANNELS),
                    "-ar",
                    str(TARGET_AUDIO_SAMPLE_RATE),
                    "-acodec",
                    "pcm_s16le",
                    "-f",
                    "wav",
                    str(audio_path),
                ]
                aproc = subprocess.run(audio_cmd, capture_output=True, text=True, check=False)
                if aproc.returncode == 0 and audio_path.is_file() and audio_path.stat().st_size > 44:
                    raw_wav = audio_path.read_bytes()
                    ok, _ = _inspect_wav_bytes(raw_wav)
                    if ok:
                        audio_bytes = raw_wav

            segments.append(
                VideoSegmentMedia(
                    segment_index=idx,
                    start_ms=int(round(start_sec * 1000)),
                    end_ms=int(round(end_sec * 1000)),
                    frame_jpeg_bytes=frame_bytes,
                    audio_wav_bytes=audio_bytes,
                )
            )

    if not segments:
        raise MediaPreprocessingError(f"no video segments extracted from {path.name}")
    return segments
