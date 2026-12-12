<#
.SYNOPSIS
  Restore MORII Operations SQLite database and uploaded evidence from a backup folder.
.DESCRIPTION
  Requires explicit confirmation before overwriting persistent volumes.
#>
param(
  [Parameter(Mandatory = $true)]
  [string]$BackupDir,
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

if (-not (Test-Path $BackupDir)) {
  Write-Error "Backup directory not found: $BackupDir"
}
$absBackup = (Resolve-Path $BackupDir).Path
$dbFile = Join-Path $absBackup "morii-operations.sqlite"
$uploadsTar = Join-Path $absBackup "uploads.tar.gz"

if (-not (Test-Path $dbFile)) {
  Write-Error "Backup SQLite file missing: $dbFile"
}
if (-not (Test-Path $uploadsTar)) {
  Write-Error "Backup uploads archive missing: $uploadsTar"
}

if (-not $Force) {
  Write-Warning "This will stop morii-app and REPLACE the active SQLite database and uploaded evidence in Docker volumes with: $absBackup"
  $confirm = Read-Host "Type RESTORE to continue"
  if ($confirm -ne "RESTORE") {
    Write-Host "Restore cancelled."
    exit 1
  }
}

Write-Host "[restore] Stopping morii-app before restoring persistent volumes..." -ForegroundColor Yellow
& docker compose stop morii-app | Out-Null

try {
  & docker compose run --rm --no-deps -T -u 0 -v "${absBackup}:/backup:ro" --entrypoint sh morii-app `
    -c "rm -f /app/data/morii-operations.sqlite-wal /app/data/morii-operations.sqlite-shm && cp /backup/morii-operations.sqlite /app/data/morii-operations.sqlite && find /app/uploads -mindepth 1 ! -name '.gitkeep' -delete && tar -xzf /backup/uploads.tar.gz -C /app/uploads && chown -R 1000:1000 /app/data /app/uploads"
  if ($LASTEXITCODE -ne 0) {
    Write-Error "Failed to copy backup files into persistent volumes."
  }
} finally {
  Write-Host "[restore] Restarting morii-app..." -ForegroundColor Green
  & docker compose up -d morii-app
}

Write-Host "[restore] Restore complete. Check health with: docker compose ps" -ForegroundColor Cyan
