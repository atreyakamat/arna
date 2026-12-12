#!/usr/bin/env bash
# Stop MORII Operations containers cleanly WITHOUT deleting persistent volumes.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo "[stop] Stopping MORII Operations containers (preserving SQLite, uploads & AI model volumes)..."
docker compose --profile ai down
echo "[stop] Containers stopped cleanly. All persistent data remains in Docker volumes."
