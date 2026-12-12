#!/usr/bin/env bash
# Restore MORII Operations SQLite database and uploaded evidence from a backup folder.
# Requires explicit confirmation unless --yes is passed.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if [ $# -lt 1 ]; then
  echo "Usage: $0 <backup-directory> [--yes]" >&2
  exit 1
fi

BACKUP_DIR="$1"
FORCE="${2:-}"

if [ ! -d "$BACKUP_DIR" ]; then
  echo "Error: Backup directory not found: $BACKUP_DIR" >&2
  exit 1
fi

ABS_BACKUP="$(cd "$BACKUP_DIR" && pwd)"
DB_FILE="${ABS_BACKUP}/morii-operations.sqlite"
UPLOADS_TAR="${ABS_BACKUP}/uploads.tar.gz"

if [ ! -f "$DB_FILE" ]; then
  echo "Error: Backup SQLite file missing: $DB_FILE" >&2
  exit 1
fi
if [ ! -f "$UPLOADS_TAR" ]; then
  echo "Error: Backup uploads archive missing: $UPLOADS_TAR" >&2
  exit 1
fi

if [ "$FORCE" != "--yes" ]; then
  echo "WARNING: This will stop morii-app and REPLACE the active SQLite database and uploaded evidence in Docker volumes with: ${ABS_BACKUP}"
  printf "Type RESTORE to continue: "
  read -r CONFIRM
  if [ "$CONFIRM" != "RESTORE" ]; then
    echo "Restore cancelled."
    exit 1
  fi
fi

echo "[restore] Stopping morii-app before restoring persistent volumes..."
docker compose stop morii-app >/dev/null || true

trap 'echo "[restore] Restarting morii-app..."; docker compose up -d morii-app' EXIT

docker compose run --rm --no-deps -T -u 0 -v "${ABS_BACKUP}:/backup:ro" --entrypoint sh morii-app \
  -c "rm -f /app/data/morii-operations.sqlite-wal /app/data/morii-operations.sqlite-shm && cp /backup/morii-operations.sqlite /app/data/morii-operations.sqlite && find /app/uploads -mindepth 1 ! -name '.gitkeep' -delete && tar -xzf /backup/uploads.tar.gz -C /app/uploads && chown -R 1000:1000 /app/data /app/uploads"

echo "[restore] Restore complete. Verify service health with: docker compose ps"
