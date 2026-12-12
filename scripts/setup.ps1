<#
.SYNOPSIS
  First-time Docker setup for MORII Operations (Windows PowerShell).
.DESCRIPTION
  Verifies Docker & Docker Compose, creates .env from .env.example if missing,
  and builds the local Docker images cleanly without deleting any existing data.
#>
$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

Write-Host "=== MORII Operations — Initial Docker Setup ===" -ForegroundColor Green

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Write-Error "Docker is not installed or not on PATH. Install Docker Desktop first: https://docs.docker.com/desktop/setup/install/windows-install/"
}

try {
  docker info | Out-Null
} catch {
  Write-Error "Docker daemon is not running. Start Docker Desktop and re-run .\scripts\setup.ps1."
}

& docker compose version | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Error "Docker Compose v2 is required ('docker compose')."
}

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "[setup] Created .env from .env.example (local demo mode defaults)." -ForegroundColor Cyan
} else {
  Write-Host "[setup] Existing .env preserved."
}

Write-Host "[setup] Building MORII Operations Docker images (App + faster-whisper STT)..."
& docker compose build
if ($LASTEXITCODE -ne 0) {
  Write-Error "Docker image build failed."
}

Write-Host ""
Write-Host "Setup complete!" -ForegroundColor Green
Write-Host "Next steps:"
Write-Host "  1. Start MORII (App + Whisper STT):       .\scripts\start.ps1"
Write-Host "  2. Start with Ollama AI container too:    .\scripts\start.ps1 -WithAi"
Write-Host "  3. Pull Qwen 3.5 4B (optional, ~3.4 GB):  docker compose --profile ai exec morii-ollama ollama pull qwen3.5:4b"
Write-Host "  4. Cache Whisper weights (optional):      docker compose exec morii-stt python stt_service/download_model.py --model small"
