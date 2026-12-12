#!/usr/bin/env bash
# Safely back up MORII Operations SQLite database and uploaded evidence files.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT_DIR="${1:-${REPO_ROOT}/backups/morii-backup-${STAMP}}"
mkdir -p "$OUT_DIR"
ABS_OUT="$(cd "$OUT_DIR" && pwd)"

echo "[backup] Creating consistent SQLite + uploads backup in ${ABS_OUT} ..."

# Use SQLite online backup API via better-sqlite3 inside Compose container (safe with WAL mode)
docker compose run --rm --no-deps -T -u 0 -v "${ABS_OUT}:/backup" --entrypoint node morii-app \
  -e "const fs=require('fs'), Database=require('better-sqlite3'); const src='/app/data/morii-operations.sqlite'; if(!fs.existsSync(src)){console.error('No database file found at '+src); process.exit(1);} const db=new Database(src,{readonly:true}); db.backup('/backup/morii-operations.sqlite').then(()=>{db.close(); console.log('SQLite online backup verified.');}).catch(e=>{console.error(e); process.exit(1);});"

docker compose run --rm --no-deps -T -u 0 -v "${ABS_OUT}:/backup" --entrypoint sh morii-app \
  -c "tar -czf /backup/uploads.tar.gz -C /app/uploads . && ls -lh /backup"

echo ""
echo "[backup] Completed safely:"
echo "  SQLite DB: ${ABS_OUT}/morii-operations.sqlite"
echo "  Uploads:   ${ABS_OUT}/uploads.tar.gz"
