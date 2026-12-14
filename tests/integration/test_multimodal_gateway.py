"""Integration test for multimodal indexing, natural-language search, and smart albums via Gateway."""

from __future__ import annotations

import json
import math
import struct
import threading
import urllib.request
import wave
from pathlib import Path
from typing import Any

from PIL import Image

from search_service import FixtureEmbeddingProvider
from services.gateway import run_gateway_server


def _post_json(base_url: str, path: str, payload: dict[str, Any]) -> dict[str, Any]:
    req = urllib.request.Request(
        f"{base_url}{path}",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10.0) as resp:
        return json.loads(resp.read().decode("utf-8"))  # type: ignore[no-any-return]


def _get_json(base_url: str, path: str) -> dict[str, Any]:
    req = urllib.request.Request(f"{base_url}{path}", method="GET")
    with urllib.request.urlopen(req, timeout=10.0) as resp:
        return json.loads(resp.read().decode("utf-8"))  # type: ignore[no-any-return]


def test_gateway_multimodal_scan_natural_search_and_albums(tmp_path: Path) -> None:
    media_dir = tmp_path / "media"
    media_dir.mkdir()

    img1 = media_dir / "mountain.jpg"
    Image.new("RGB", (64, 64), (40, 120, 210)).save(img1, format="JPEG")
    img2 = media_dir / "sunset.jpg"
    Image.new("RGB", (64, 64), (240, 110, 40)).save(img2, format="JPEG")
    wav1 = media_dir / "note.wav"
    with wave.open(str(wav1), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        samples = [int(10000 * math.sin(2 * math.pi * 440 * i / 16000)) for i in range(8000)]
        wf.writeframes(struct.pack(f"<{len(samples)}h", *samples))

    provider = FixtureEmbeddingProvider(dimensions=768)
    server = run_gateway_server(
        host="127.0.0.1",
        port=0,
        analysis_root=tmp_path / "analysis",
        search_db_path=tmp_path / "search.sqlite3",
        ollama_host="http://127.0.0.1:65530",
        embedding_provider=provider,
    )
    port = server.server_address[1]
    base_url = f"http://127.0.0.1:{port}"
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()

    try:
        health = _get_json(base_url, "/health")
        assert health["edge_embeddings"]["model_id"] == "fixture/multimodal-embedder"
        assert health["edge_embeddings"]["dimensions"] == 768

        model_status = _get_json(base_url, "/models/status")
        assert "artifact" in model_status
        assert model_status["active_provider"]["dimensions"] == 768

        scan = _post_json(
            base_url,
            "/ingest/scan",
            {
                "path": str(media_dir),
                "source_id": "local_media",
                "recursive": True,
                "auto_analyse": True,
            },
        )
        assert scan["files_scanned"] == 3
        assert scan["assets_created"] == 3

        nl = _post_json(
            base_url,
            "/search/natural",
            {"query": "mountain blue sky", "modalities": ["image", "audio"], "limit": 5},
        )
        assert nl["available"] is True
        assert len(nl["results"]) == 3

        albums = _get_json(base_url, "/search/albums")
        assert albums["available"] is True
    finally:
        server.shutdown()
        server.gateway_state.close()  # type: ignore[attr-defined]
        server.server_close()
