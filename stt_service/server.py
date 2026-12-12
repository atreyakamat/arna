"""Local offline Speech-to-Text service for MORII Operations using faster-whisper.

Runs locally without cloud API keys. Supports CPU fallback, configurable base/small
models, sequential locking, and optional model unloading for low-VRAM desktops.
"""

from __future__ import annotations

import gc
import importlib.util
import json
import os
import subprocess
import tempfile
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import numpy as np

HOST = os.getenv("STT_HOST", "127.0.0.1")
PORT = int(os.getenv("STT_PORT", "8765"))
MODEL_NAME = os.getenv("STT_MODEL", "small")
DEVICE_PREF = os.getenv("STT_DEVICE", "auto")
ALLOW_DOWNLOAD = os.getenv("STT_ALLOW_MODEL_DOWNLOAD", "false").lower() == "true"
UNLOAD_AFTER_USE = os.getenv("STT_UNLOAD_AFTER_USE", "false").lower() == "true"

_LOCK = threading.Lock()
_MODEL_INSTANCE: Any = None
_RESOLVED_DEVICE: str | None = None


def _has_faster_whisper() -> bool:
    return importlib.util.find_spec("faster_whisper") is not None


def _detect_device() -> tuple[str, str]:
    if DEVICE_PREF in ("cpu", "cuda"):
        return DEVICE_PREF, ("float16" if DEVICE_PREF == "cuda" else "int8")
    try:
        import ctranslate2  # type: ignore

        if ctranslate2.get_cuda_device_count() > 0:
            return "cuda", "float16"
    except Exception:
        pass
    return "cpu", "int8"


def _is_model_cached() -> bool:
    if not _has_faster_whisper():
        return False
    try:
        from faster_whisper.utils import download_model

        download_model(MODEL_NAME, local_files_only=True)
        return True
    except Exception:
        return False


def _get_or_load_model() -> tuple[Any, str]:
    global _MODEL_INSTANCE, _RESOLVED_DEVICE
    if _MODEL_INSTANCE is not None and _RESOLVED_DEVICE is not None:
        return _MODEL_INSTANCE, _RESOLVED_DEVICE

    from faster_whisper import WhisperModel  # type: ignore

    device, compute_type = _detect_device()
    _MODEL_INSTANCE = WhisperModel(
        MODEL_NAME,
        device=device,
        compute_type=compute_type,
        local_files_only=not ALLOW_DOWNLOAD,
    )
    _RESOLVED_DEVICE = device
    return _MODEL_INSTANCE, device


def _maybe_unload_model() -> None:
    global _MODEL_INSTANCE
    if UNLOAD_AFTER_USE and _MODEL_INSTANCE is not None:
        _MODEL_INSTANCE = None
        gc.collect()


def _convert_to_wav_if_needed(input_path: str) -> tuple[str, bool]:
    # Always normalize to 16 kHz mono 16-bit PCM WAV via ffmpeg when needed, or verify PCM format
    fd, wav_path = tempfile.mkstemp(suffix=".wav", prefix="morii_stt_")
    os.close(fd)
    proc = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            input_path,
            "-ac",
            "1",
            "-ar",
            "16000",
            "-sample_fmt",
            "s16",
            wav_path,
        ],
        capture_output=True,
        text=True,
        timeout=30,
    )
    if proc.returncode != 0:
        if os.path.exists(wav_path):
            os.remove(wav_path)
        raise RuntimeError(f"Audio conversion failed: {proc.stderr[-250:]}")
    return wav_path, True


def _load_wav_float32(wav_path: str) -> np.ndarray:
    with wave.open(wav_path, "rb") as wf:
        frames = wf.readframes(wf.getnframes())
    audio_i16 = np.frombuffer(frames, dtype=np.int16)
    return audio_i16.astype(np.float32) / 32768.0


class SttRequestHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        return

    def _send_json(self, code: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path != "/health":
            self._send_json(404, {"ok": False, "error": "Not found"})
            return
        device, _ = _detect_device()
        self._send_json(
            200,
            {
                "ok": True,
                "provider": "faster-whisper",
                "fasterWhisperInstalled": _has_faster_whisper(),
                "model": MODEL_NAME,
                "device": _RESOLVED_DEVICE or device,
                "modelCached": _is_model_cached(),
                "modelLoaded": _MODEL_INSTANCE is not None,
                "allowDownload": ALLOW_DOWNLOAD,
            },
        )

    def do_POST(self) -> None:
        if self.path != "/transcribe":
            self._send_json(404, {"ok": False, "error": "Not found"})
            return

        if not _has_faster_whisper():
            self._send_json(
                503,
                {
                    "ok": False,
                    "error": "FASTER_WHISPER_NOT_INSTALLED",
                    "message": "faster-whisper Python package is not installed.",
                },
            )
            return

        content_len = int(self.headers.get("Content-Length", "0"))
        if content_len <= 0:
            self._send_json(400, {"ok": False, "error": "EMPTY_REQUEST", "message": "No audio data received."})
            return

        raw = self.rfile.read(content_len)
        temp_audio_path: str | None = None
        wav_path: str | None = None
        created_wav = False

        try:
            content_type = (self.headers.get("Content-Type") or "").lower()
            if "application/json" in content_type:
                payload = json.loads(raw.decode("utf-8"))
                file_path = str(payload.get("filePath") or "")
                if not file_path or not os.path.exists(file_path):
                    self._send_json(400, {"ok": False, "error": "INVALID_AUDIO_PATH", "message": "Audio file not found."})
                    return
                source_path = file_path
            else:
                ext = self.headers.get("X-Audio-Extension", ".webm")
                fd, temp_audio_path = tempfile.mkstemp(suffix=ext, prefix="morii_in_")
                os.close(fd)
                with open(temp_audio_path, "wb") as f:
                    f.write(raw)
                source_path = temp_audio_path

            if os.path.getsize(source_path) < 128:
                self._send_json(400, {"ok": False, "error": "MALFORMED_AUDIO", "message": "Audio file is too small or empty."})
                return

            wav_path, created_wav = _convert_to_wav_if_needed(source_path)
            audio_np = _load_wav_float32(wav_path)

            with _LOCK:
                model, device = _get_or_load_model()
                segments, info = model.transcribe(
                    audio_np,
                    beam_size=5,
                    vad_filter=True,
                )
                text_parts = [seg.text.strip() for seg in segments if seg.text and seg.text.strip()]
                transcript = " ".join(text_parts).strip()
                _maybe_unload_model()

            if not transcript:
                self._send_json(
                    422,
                    {
                        "ok": False,
                        "error": "NO_SPEECH_DETECTED",
                        "noSpeechDetected": True,
                        "message": "No clear speech was detected in the recording.",
                        "language": getattr(info, "language", None),
                        "durationSec": getattr(info, "duration", 0),
                        "model": MODEL_NAME,
                        "device": device,
                    },
                )
                return

            self._send_json(
                200,
                {
                    "ok": True,
                    "transcript": transcript,
                    "language": getattr(info, "language", "en"),
                    "languageProbability": round(float(getattr(info, "language_probability", 1.0)), 3),
                    "durationSec": round(float(getattr(info, "duration", 0.0)), 2),
                    "noSpeechDetected": False,
                    "model": MODEL_NAME,
                    "device": device,
                    "provider": "faster-whisper",
                },
            )
        except Exception as exc:
            self._send_json(
                500,
                {
                    "ok": False,
                    "error": "TRANSCRIPTION_FAILED",
                    "message": str(exc),
                },
            )
        finally:
            if created_wav and wav_path and os.path.exists(wav_path):
                os.remove(wav_path)
            if temp_audio_path and os.path.exists(temp_audio_path):
                os.remove(temp_audio_path)


if __name__ == "__main__":
    server = ThreadingHTTPServer((HOST, PORT), SttRequestHandler)
    print(f"MORII Local faster-whisper STT listening on http://{HOST}:{PORT} (model={MODEL_NAME}, device={DEVICE_PREF})")
    server.serve_forever()
