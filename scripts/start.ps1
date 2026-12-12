<#
.SYNOPSIS
  Start MORII Operations Docker stack and wait for healthy API/UI readiness.
#>
param(
  [switch]$WithAi,
  [switch]$NoBuild
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

if (-not (Test-Path ".env") -and (Test-Path ".env.example")) {
  Copy-Item ".env.example" ".env"
  Write-Host "[start] Created .env from .env.example." -ForegroundColor Cyan
}

$composeArgs = @()
if ($WithAi) {
  $composeArgs += @("--profile", "ai")
}
$composeArgs += @("up", "-d")
if (-not $NoBuild) {
  $composeArgs += "--build"
}

Write-Host "[start] Launching MORII Operations containers..." -ForegroundColor Green
& docker compose @composeArgs
if ($LASTEXITCODE -ne 0) {
  Write-Error "Failed to start MORII Operations containers."
}

$port = "4000"
if (Test-Path ".env") {
  $portLine = Get-Content ".env" | Where-Object { $_ -match "^APP_PORT=" } | Select-Object -First 1
  if ($portLine) {
    $parsedPort = ($portLine -split "=", 2)[1].Trim()
    if ($parsedPort) { $port = $parsedPort }
  }
}

Write-Host "[start] Waiting for http://127.0.0.1:$port/api/health ..."
$ready = $false
for ($i = 0; $i -lt 30; $i++) {
  try {
    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 2
    if ($resp.ok -eq $true) {
      $ready = $true
      break
    }
  } catch {
    Start-Sleep -Seconds 2
  }
}

if (-not $ready) {
  Write-Warning "MORII API did not report healthy within 60 seconds. Check logs with: docker compose logs -f morii-app"
  exit 1
}

Write-Host ""
Write-Host "MORII Operations is running at: http://localhost:$port" -ForegroundColor Cyan
Write-Host "Logs:   docker compose logs -f"
Write-Host "Stop:   .\scripts\stop.ps1"
