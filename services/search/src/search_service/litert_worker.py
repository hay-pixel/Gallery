"""Persistent stdio JSON-lines worker for LiteRT-LM EmbeddingEngine.

Allows Python processes running in the main application venv (.venv) to invoke
real EmbeddingGemma 2 inference hosted inside the isolated edge runtime venv
(.tools/edge-venv) without duplicating native C++ wheel installations.

Protocol (newline-delimited JSON on stdin -> stdout):
  Request:
    {"id": 1, "op": "info"}
    {"id": 2, "op": "embed", "parts": [{"kind": "text", "text": "..."}, ...], "output_size": 768, "normalize": true}
    {"id": 3, "op": "close"}
  Response:
    {"id": 1, "ok": true, "result": {...}}
    {"id": 2, "ok": false, "error": "..."}
"""

from __future__ import annotations

import argparse
import base64
import json
import sys
import time
from pathlib import Path
from typing import Any


def _build_content(part: dict[str, Any], litert_lm: Any) -> Any:
    kind = str(part.get("kind", ""))
    if kind == "text":
        return litert_lm.Content.Text(str(part["text"]))
    if kind == "image_bytes":
        raw = base64.b64decode(part["data_b64"])
        return litert_lm.Content.ImageBytes(raw)
    if kind == "image_file":
        return litert_lm.Content.ImageFile(str(part["path"]))
    if kind == "audio_bytes":
        raw = base64.b64decode(part["data_b64"])
        return litert_lm.Content.AudioBytes(raw)
    if kind == "audio_file":
        return litert_lm.Content.AudioFile(str(part["path"]))
    raise ValueError(f"Unsupported embedding input part kind: {kind!r}")


def _resolve_backend(name: str, litert_lm: Any, num_threads: int | None) -> Any:
    lowered = name.strip().lower()
    if lowered == "gpu":
        return litert_lm.Backend.GPU()
    if lowered == "npu":
        return litert_lm.Backend.NPU()
    return litert_lm.Backend.CPU(thread_count=num_threads)


def _emit(payload: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(payload, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def main() -> int:
    parser = argparse.ArgumentParser(description="LiteRT-LM EmbeddingEngine stdio worker")
    parser.add_argument("--model-path", required=True)
    parser.add_argument("--backend", default="cpu")
    parser.add_argument("--vision-backend", default="cpu")
    parser.add_argument("--audio-backend", default="cpu")
    parser.add_argument("--cache-dir", default=None)
    parser.add_argument("--num-threads", type=int, default=None)
    args = parser.parse_args()

    try:
        import litert_lm  # type: ignore[import-not-found]
    except Exception as exc:
        _emit({"id": 0, "ok": False, "error": f"Failed to import litert_lm: {exc}"})
        return 1

    # Suppress verbose C++ INFO/WARNING logs so stdout stays clean JSON-lines
    try:
        litert_lm.set_min_log_severity(litert_lm.LogSeverity.ERROR)
    except Exception:
        pass

    model_path = str(Path(args.model_path).expanduser().resolve())
    backend = _resolve_backend(args.backend, litert_lm, args.num_threads)
    vision_backend = _resolve_backend(args.vision_backend, litert_lm, args.num_threads)
    audio_backend = _resolve_backend(args.audio_backend, litert_lm, args.num_threads)

    t0 = time.perf_counter()
    try:
        engine = litert_lm.EmbeddingEngine(
            model_path=model_path,
            backend=backend,
            vision_backend=vision_backend,
            audio_backend=audio_backend,
            cache_dir=args.cache_dir,
        )
    except Exception as exc:
        _emit({"id": 0, "ok": False, "error": f"Failed to initialize EmbeddingEngine: {exc}"})
        return 1
    init_ms = (time.perf_counter() - t0) * 1000.0

    model_meta: dict[str, Any] = {"init_ms": round(init_ms, 2), "model_path": model_path}
    try:
        info = litert_lm.ModelInfo.from_file(model_path)
        model_meta["model_info"] = str(info)
    except Exception:
        pass

    _emit({"id": 0, "ok": True, "result": model_meta})

    try:
        for raw_line in sys.stdin:
            line = raw_line.strip()
            if not line:
                continue
            try:
                req = json.loads(line)
                req_id = req.get("id", 0)
                op = req.get("op")
                if op == "close":
                    _emit({"id": req_id, "ok": True, "result": {"closed": True}})
                    break
                if op == "info":
                    _emit({"id": req_id, "ok": True, "result": model_meta})
                    continue
                if op == "embed":
                    parts = req.get("parts") or []
                    if not isinstance(parts, list) or not parts:
                        raise ValueError("parts must be a non-empty list")
                    contents = [_build_content(p, litert_lm) for p in parts]
                    options = litert_lm.EmbeddingOptions(
                        normalize=req.get("normalize", True),
                        insert_special_tokens=req.get("insert_special_tokens", True),
                        output_size=req.get("output_size"),
                    )
                    start = time.perf_counter()
                    response = engine.compute_embedding(contents, options=options)
                    latency_ms = (time.perf_counter() - start) * 1000.0
                    _emit(
                        {
                            "id": req_id,
                            "ok": True,
                            "result": {
                                "embedding": response.embedding,
                                "dimensions": len(response.embedding),
                                "latency_ms": round(latency_ms, 3),
                            },
                        }
                    )
                    continue
                raise ValueError(f"Unknown op: {op!r}")
            except Exception as exc:
                _emit({"id": req.get("id", 0) if isinstance(req, dict) else 0, "ok": False, "error": str(exc)})
    finally:
        engine.close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
