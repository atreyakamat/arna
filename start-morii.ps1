$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

Write-Host "=== Starting MORII Operations (Local AI + Voice + SQLite) ===" -ForegroundColor Green

# 1. Ensure .env exists (created from .env.example if missing)
if (-not (Test-Path ".env") -and (Test-Path ".env.example")) {
  Copy-Item ".env.example" ".env"
  Write-Host "[setup] Created .env from .env.example"
}

$spawnedProcesses = @()

try {
  # 2. Start Ollama only if not already running as a background service or HTTP listener
  $ollamaUp = $false
  $existingOllamaProc = Get-Process -Name "ollama*" -ErrorAction SilentlyContinue
  try {
    Invoke-RestMethod -Uri "http://127.0.0.1:11434/api/tags" -TimeoutSec 2 | Out-Null
    $ollamaUp = $true
    Write-Host "[ollama] Already running on http://127.0.0.1:11434"
  } catch {
    if ($existingOllamaProc) {
      Write-Host "[ollama] Background Ollama process detected (PID $($existingOllamaProc[0].Id)); skipping duplicate start."
      $ollamaUp = $true
    } else {
      $ollamaExe = (Get-Command ollama -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source -ErrorAction SilentlyContinue)
      if (-not $ollamaExe) {
        $candidate = Join-Path $env:LOCALAPPDATA "Programs\Ollama\ollama.exe"
        if (Test-Path $candidate) { $ollamaExe = $candidate }
      }
      if ($ollamaExe) {
        Write-Host "[ollama] Starting local Ollama server..."
        $p = Start-Process -FilePath $ollamaExe -ArgumentList "serve" -WindowStyle Hidden -PassThru
        $spawnedProcesses += $p
        Start-Sleep -Seconds 2
        $ollamaUp = $true
      } else {
        Write-Host "[ollama] Not found — MORII will use deterministic rules fallback." -ForegroundColor Yellow
      }
    }
  }

  # 3. Start local faster-whisper STT worker if not already listening on 127.0.0.1:8765
  try {
    Invoke-RestMethod -Uri "http://127.0.0.1:8765/health" -TimeoutSec 2 | Out-Null
    Write-Host "[stt] faster-whisper already running on http://127.0.0.1:8765"
  } catch {
    $pyExe = Join-Path $PSScriptRoot ".venv\Scripts\python.exe"
    if (-not (Test-Path $pyExe)) {
      $pyExe = "python"
    }
    Write-Host "[stt] Starting faster-whisper STT service on http://127.0.0.1:8765..."
    $pStt = Start-Process -FilePath $pyExe -ArgumentList "stt_service/server.py" -WindowStyle Hidden -PassThru
    $spawnedProcesses += $pStt
    Start-Sleep -Seconds 2
  }

  # 4. Run idempotent SQLite migrations & initial seed (preserves existing data)
  Write-Host "[db] Checking SQLite migrations & demo seed..."
  & npm run db:migrate
  & npm run db:seed

  # 5. Launch Express API (4000) + React/Vite UI (5173)
  Write-Host ""
  Write-Host "MORII Operations UI:  http://localhost:5173" -ForegroundColor Cyan
  Write-Host "MORII API Server:     http://localhost:4000" -ForegroundColor Cyan
  Write-Host "Press Ctrl+C to stop MORII Operations." -ForegroundColor DarkGray
  Write-Host ""

  & npm run dev
} finally {
  foreach ($proc in $spawnedProcesses) {
    if ($proc -and -not $proc.HasExited) {
      Write-Host "[cleanup] Stopping background process PID $($proc.Id)..."
      Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    }
  }
}
