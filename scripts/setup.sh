#!/usr/bin/env bash
# First-time Docker setup for MORII Operations (Linux / macOS).
# Verifies Docker & Compose, creates .env from .env.example if missing,
# and builds the local Docker images without deleting any existing volumes.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo "=== MORII Operations — Initial Docker Setup ==="

if ! command -v docker >/dev/null 2>&1; then
  echo "Error: Docker is not installed. Install Docker Engine + Compose v2 first." >&2
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "Error: Docker daemon is not running or current user lacks Docker socket permission." >&2
  exit 1
fi

docker compose version >/dev/null 2>&1 || {
  echo "Error: Docker Compose v2 ('docker compose') is required." >&2
  exit 1
}

if [ ! -f ".env" ]; then
  cp ".env.example" ".env"
  echo "[setup] Created .env from .env.example (local demo mode defaults)."
else
  echo "[setup] Existing .env preserved."
fi

echo "[setup] Building MORII Operations Docker images (App + faster-whisper STT)..."
docker compose build

echo ""
echo "Setup complete!"
echo "Next steps:"
echo "  1. Start MORII (App + Whisper STT):       ./scripts/start.sh"
echo "  2. Start with Ollama AI container too:    ./scripts/start.sh --with-ai"
echo "  3. Pull Qwen 3.5 4B (optional, ~3.4 GB):  docker compose --profile ai exec morii-ollama ollama pull qwen3.5:4b"
echo "  4. Cache Whisper weights (optional):      docker compose exec morii-stt python stt_service/download_model.py --model small"
