#!/usr/bin/env bash
# Start MORII Operations Docker containers and wait until /api/health passes.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

WITH_AI=false
BUILD_FLAG="--build"

for arg in "$@"; do
  case "$arg" in
    --with-ai) WITH_AI=true ;;
    --no-build) BUILD_FLAG="" ;;
    *)
      echo "Usage: $0 [--with-ai] [--no-build]" >&2
      exit 1
      ;;
  esac
done

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp ".env.example" ".env"
  echo "[start] Created .env from .env.example."
fi

COMPOSE_CMD=(docker compose)
if [ "$WITH_AI" = true ]; then
  COMPOSE_CMD+=(--profile ai)
fi
COMPOSE_CMD+=(up -d)
if [ -n "$BUILD_FLAG" ]; then
  COMPOSE_CMD+=("$BUILD_FLAG")
fi

echo "[start] Launching MORII Operations containers..."
"${COMPOSE_CMD[@]}"

APP_PORT="4000"
if [ -f ".env" ]; then
  PARSED_PORT="$(grep -E '^APP_PORT=' .env | head -n1 | cut -d'=' -f2 | tr -d '[:space:]\r' || true)"
  if [ -n "$PARSED_PORT" ]; then
    APP_PORT="$PARSED_PORT"
  fi
fi

echo "[start] Waiting for http://127.0.0.1:${APP_PORT}/api/health ..."
READY=false
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${APP_PORT}/api/health" >/dev/null 2>&1; then
    READY=true
    break
  fi
  sleep 2
done

if [ "$READY" != true ]; then
  echo "Warning: MORII API did not report healthy within 60 seconds. Check logs with: docker compose logs -f morii-app" >&2
  exit 1
fi

echo ""
echo "MORII Operations is running at: http://localhost:${APP_PORT}"
echo "Logs:   docker compose logs -f"
echo "Stop:   ./scripts/stop.sh"
