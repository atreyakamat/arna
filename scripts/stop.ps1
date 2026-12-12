<#
.SYNOPSIS
  Stop MORII Operations containers cleanly WITHOUT deleting persistent volumes.
#>
$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

Write-Host "[stop] Stopping MORII Operations containers (preserving SQLite, uploads & AI model volumes)..." -ForegroundColor Yellow
& docker compose --profile ai down
if ($LASTEXITCODE -ne 0) {
  Write-Error "Failed to stop containers."
}
Write-Host "[stop] Containers stopped cleanly. All persistent data remains in Docker volumes." -ForegroundColor Green
