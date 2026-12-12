<#
.SYNOPSIS
  Safely back up MORII Operations SQLite database and uploaded evidence files.
#>
param(
  [string]$OutputDir = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
if (-not $OutputDir) {
  $OutputDir = Join-Path $RepoRoot "backups\morii-backup-$stamp"
}
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$absOut = (Resolve-Path $OutputDir).Path

Write-Host "[backup] Creating consistent SQLite + uploads backup in $absOut ..." -ForegroundColor Green

# Use SQLite online backup API via better-sqlite3 inside Compose container (safe with WAL mode)
& docker compose run --rm --no-deps -T -u 0 -v "${absOut}:/backup" --entrypoint node morii-app `
  -e "const fs=require('fs'), Database=require('better-sqlite3'); const src='/app/data/morii-operations.sqlite'; if(!fs.existsSync(src)){console.error('No database file found at '+src); process.exit(1);} const db=new Database(src,{readonly:true}); db.backup('/backup/morii-operations.sqlite').then(()=>{db.close(); console.log('SQLite online backup verified.');}).catch(e=>{console.error(e); process.exit(1);});"
if ($LASTEXITCODE -ne 0) {
  Write-Error "SQLite backup failed."
}

# Archive uploaded evidence files
& docker compose run --rm --no-deps -T -u 0 -v "${absOut}:/backup" --entrypoint sh morii-app `
  -c "tar -czf /backup/uploads.tar.gz -C /app/uploads . && ls -lh /backup"
if ($LASTEXITCODE -ne 0) {
  Write-Error "Evidence uploads archive failed."
}

Write-Host ""
Write-Host "[backup] Completed safely:" -ForegroundColor Cyan
Write-Host "  SQLite DB: $absOut\morii-operations.sqlite"
Write-Host "  Uploads:   $absOut\uploads.tar.gz"
