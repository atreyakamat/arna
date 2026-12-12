# MORII Local Speech-to-Text Service (`faster-whisper`)

Offline speech-to-text worker for **MORII Operations** using `faster-whisper`.

## 1. Prerequisites
- Python 3.10–3.12
- `ffmpeg` on `PATH` (for converting browser `.webm`/`.ogg`/`.mp4` recordings to 16 kHz mono WAV)

## 2. Install Dependencies
```bash
pip install -r stt_service/requirements.txt
```

## 3. Download Whisper Model Weights Explicitly
Models are **not** downloaded automatically on app startup:
```bash
# Default multilingual small model (recommended for Indian English accuracy)
python stt_service/download_model.py --model small

# Or lighter base model for lower RAM/CPU machines
python stt_service/download_model.py --model base
```

## 4. Start the Local STT Service
```bash
npm run dev:stt
```
Or directly:
```bash
python stt_service/server.py
```

Environment variables (see `.env.example`):
- `STT_HOST=127.0.0.1`
- `STT_PORT=8765`
- `STT_MODEL=small` (`base` | `small` | `medium`)
- `STT_DEVICE=auto` (`auto` | `cpu` | `cuda`)
- `STT_UNLOAD_AFTER_USE=false` (set `true` on low-VRAM desktops to release model memory after each clip)
