# MORII Operations — Local-First Operations & Accountability Platform

A portable, Docker-ready operations and accountability platform for **Arna Luxury Living Pvt. Ltd. / Morii Homes & Morii by the Sea**, built with **React + TypeScript + Vite + Tailwind CSS**, **Node.js + Express + SQLite (`better-sqlite3`)**, Python **`faster-whisper`** speech-to-text, and optional local **Ollama (`qwen3.5:4b`)** AI task extraction.

> **Important Boundaries & Demo Notice:**
> - **No cloud accounts or paid APIs required:** All data is persisted locally in SQLite and local uploads storage (backed by named Docker volumes in containers).
> - **Integration transparency:** **WhatsApp**, **MyOperator**, **Easy Hotel Software**, and **Accounts** run via local simulators or structured CSV imports until official vendor API credentials and endpoints are provided.
> - **Authentication boundary:** The top-bar role switcher uses `x-demo-user-id` and is **for local demo evaluation only**. When `NODE_ENV=production`, demo auth never auto-enables unless `DEMO_AUTH_ENABLED=true` is explicitly configured. `SessionTokenAuthStrategy` is an unimplemented `501` boundary seam. Production deployment requires real session/SSO authentication, HTTPS, rate limiting, and network controls.

---

## Architecture Overview

```text
Host Browser (http://localhost:4000)
        │  (Only port 4000 / APP_PORT exposed to host)
        ▼
┌──────────────────────────────────────────────────────────┐
│ morii-app (Node.js 22 + Express + React Vite dist)       │
│  - Serves SPA frontend + /api REST backend               │
│  - Validates uploaded evidence (magic bytes + MIME/size) │
│  - Serialized SQLite migrations + lease-guarded scheduler│
│  - Deterministic rule fallback when Ollama is offline    │
└──────────┬────────────────────────┬──────────────────────┘
           │ Internal Docker network (morii_net)
           ├────────────────────────────────┐
           ▼ (http://morii-stt:8765)        ▼ (optional profile "ai": http://morii-ollama:11434)
┌────────────────────────┐        ┌────────────────────────┐
│ morii-stt              │        │ morii-ollama           │
│ Python 3.11 + ffmpeg + │        │ Ollama + Qwen 3.5 4B   │
│ faster-whisper (CPU)   │        │ (Manual pull required) │
└──────────┬─────────────┘        └──────────┬─────────────┘
           ▼                                 ▼
  [morii_whisper_cache]             [morii_ollama_models]

Persistent Data Volumes (morii-app):
  - morii_sqlite_data  -> /app/data/morii-operations.sqlite (+ WAL)
  - morii_uploads_data -> /app/uploads
```

---

## Quick Start (Docker — Recommended for Any New Computer)

You do **not** need Node.js or Python installed on the host machine—only **Docker** with **Docker Compose v2**.

### Windows (PowerShell)

1. Install **Docker Desktop for Windows** and start it.
2. Clone this repository and open PowerShell in the project folder:
   ```powershell
   git clone <your-repo-url> morii-operations
   cd morii-operations
   ```
3. Create `.env` from `.env.example` and start the application (or run `.\scripts\setup.ps1`):
   ```powershell
   Copy-Item .env.example .env
   docker compose up -d --build
   ```
   Or using the helper scripts:
   ```powershell
   .\scripts\setup.ps1
   .\scripts\start.ps1
   ```
4. Open **`http://localhost:4000`** in your browser.

### Linux / macOS

1. Install **Docker Engine** and **Docker Compose v2**.
2. Clone the repository:
   ```bash
   git clone <your-repo-url> morii-operations
   cd morii-operations
   ```
3. Make scripts executable (first clone), copy `.env.example`, and start:
   ```bash
   chmod +x scripts/*.sh
   cp .env.example .env
   docker compose up -d --build
   ```
   Or using the helper scripts:
   ```bash
   ./scripts/setup.sh
   ./scripts/start.sh
   ```
4. Open **`http://localhost:4000`** in your browser.

> **First-Run Behavior:** On first startup with an empty SQLite volume, `morii-app` runs serialized SQL migrations and seeds initial demo properties, departments, demo employees, tasks, RR01/OA01 templates, and fictional sample records. Subsequent restarts preserve existing records and never overwrite your database.

---

## Optional AI Setup (Ollama + `faster-whisper`)

Neither **Ollama** nor **Whisper weights** are downloaded automatically during `docker compose up` so initial installation stays fast and deterministic. Without Ollama running, MORII automatically falls back to deterministic rule-based extraction and labels it honestly in **Alerts & Audit Log → System, Local AI & Offline Voice Status**.

### Enabling Local Ollama (`qwen3.5:4b`)

1. Start the optional `ai` profile (runs on CPU by default):
   ```bash
   docker compose --profile ai up -d --build
   ```
   *(Windows shortcut: `.\scripts\start.ps1 -WithAi` · Linux/macOS: `./scripts/start.sh --with-ai`)*
2. Pull the `qwen3.5:4b` model (~3.4 GB) into the persistent `morii_ollama_models` volume:
   ```bash
   docker compose --profile ai exec morii-ollama ollama pull qwen3.5:4b
   ```
3. Check connection & model readiness inside MORII under **Alerts & Audit Log → System, Local AI & Offline Voice Status** (or via `/api/ai/status` while authenticated).
4. Optional NVIDIA GPU acceleration (Linux/WSL2 with NVIDIA Container Toolkit): uncomment the `deploy.resources.reservations.devices` block in `docker-compose.yml` under `morii-ollama`.

### Downloading & Verifying `faster-whisper` Voice Transcription

The `morii-stt` container comes with Python 3.11, `ffmpeg`, and `faster-whisper` preinstalled on CPU (`int8`), and mounts the persistent `morii_whisper_cache` volume.

1. Explicitly download Whisper weights (`small` default, or `base` for lower RAM):
   ```bash
   docker compose exec morii-stt python stt_service/download_model.py --model small
   ```
2. Verify `morii-stt` health from inside the Compose network:
   ```bash
   docker compose exec -T morii-stt python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8765/health').read().decode())"
   ```
   Confirm `"fasterWhisperInstalled": true` and `"modelCached": true`.

---

## Everyday Operations & Management Commands

| Action | Windows / Cross-Platform Command | Helper Script |
|---|---|---|
| **Start app** | `docker compose up -d --build` | `.\scripts\start.ps1` / `./scripts/start.sh` |
| **Start with Ollama** | `docker compose --profile ai up -d --build` | `.\scripts\start.ps1 -WithAi` / `./scripts/start.sh --with-ai` |
| **Stop app (keeps data)** | `docker compose --profile ai down` | `.\scripts\stop.ps1` / `./scripts/stop.sh` |
| **View logs** | `docker compose logs -f` | `docker compose logs -f morii-app morii-stt` |
| **Restart services** | `docker compose restart` | — |
| **Check container status** | `docker compose ps` | — |
| **Check API & DB health** | `curl http://localhost:4000/api/health` | `Invoke-RestMethod http://localhost:4000/api/health` |
| **Run automated tests** | `npm test` (host Node) or `docker compose run --rm ...` | `npm test` |
| **Back up SQLite + uploads** | See Backup section below | `.\scripts\backup.ps1` / `./scripts/backup.sh` |
| **Restore backup** | See Restore section below | `.\scripts\restore.ps1 -BackupDir ...` / `./scripts/restore.sh ...` |
| **Update & rebuild app** | `git pull && docker compose up -d --build` | — |
| **Remove containers (keep volumes)** | `docker compose --profile ai down` | Data volumes stay intact |

### Explicit Demo Data Reset (Destructive Warning)

- **Reset seeded demo tables inside running DB** (only removes seeded demo records if used via the UI **Reset Demo Data** action as Management; does **not** remove Docker volumes).
- **Wipe ALL persistent Docker volumes cleanly (ERASES database, uploaded evidence, Whisper cache, and Ollama models permanently):**
  ```bash
  # WARNING: Destroys all named volumes! Take a backup first.
  docker compose --profile ai down -v
  ```

---

## Backup and Restore Guide

Never copy an active SQLite WAL database with raw file copy while `morii-app` is writing. The provided backup scripts use `better-sqlite3`'s online `.backup()` API to create a consistent point-in-time snapshot plus a compressed archive of `/app/uploads`.

### Back Up

```powershell
# Windows PowerShell
.\scripts\backup.ps1
```
```bash
# Linux / macOS
./scripts/backup.sh
```
Backups are saved to `backups/morii-backup-YYYYMMDD-HHMMSS/` containing `morii-operations.sqlite` and `uploads.tar.gz`.

### Restore

```powershell
# Windows PowerShell (prompts for RESTORE confirmation)
.\scripts\restore.ps1 -BackupDir .\backups\morii-backup-20261211-210000
```
```bash
# Linux / macOS (prompts for RESTORE confirmation)
./scripts/restore.sh ./backups/morii-backup-20261211-210000
```

---

## Environment Variable Reference

See [`.env.example`](.env.example). No credentials are committed to Git.

| Variable | Default | Purpose |
|---|---|---|
| `APP_PORT` | `4000` | Host port mapped to `morii-app` |
| `PORT` | `4000` | Internal Express listening port inside container |
| `NODE_ENV` | `production` | Node runtime mode (`development` or `production`) |
| `SERVE_STATIC_DIST` | `true` | Serve compiled Vite frontend from `dist/` |
| `DEMO_AUTH_ENABLED` | `false` *(compose fallback)* / `true` *(.env.example)* | Enables local demo role switcher (`x-demo-user-id`). Must be `false` in real production. |
| `APP_TIMEZONE` | `Asia/Kolkata` | Display & schedule timezone (IST) |
| `SCHEDULER_ENABLED` | `true` | Enables lease-locked local scheduler sweeps |
| `MAX_UPLOAD_MB` | `15` | Maximum uploaded evidence or audio file size |
| `AI_EXTRACTION_PROVIDER` | `ollama` | `ollama` (with deterministic fallback) or `local-rules` |
| `DOCKER_OLLAMA_BASE_URL` | `http://morii-ollama:11434` | Internal Docker URL for Ollama |
| `OLLAMA_MODEL` | `qwen3.5:4b` | Local extraction LLM model tag |
| `AI_EXTRACTION_TIMEOUT_MS` | `120000` | Timeout per LLM extraction attempt |
| `AI_SEQUENTIAL_INFERENCE` | `true` | Serializes heavy local inference calls |
| `STT_MODEL` | `small` | `faster-whisper` model (`base`, `small`, `medium`) |
| `STT_DEVICE` | `cpu` (`auto` in local non-Docker) | Compute device inside `morii-stt` (`cpu` / `cuda` / `auto`) |
| `STT_ALLOW_MODEL_DOWNLOAD` | `false` | Keeps app startup offline/predictable without silent downloads |

---

## Troubleshooting

1. **Port `4000` is already in use on the host**
   - Change `APP_PORT=4080` in `.env` and run `docker compose up -d`. Access `http://localhost:4080`.
2. **UI shows "Offline — Rules Fallback" for Ollama**
   - Expected when Ollama is not started or `qwen3.5:4b` hasn't been pulled yet. Start with `--profile ai` and run `docker compose --profile ai exec morii-ollama ollama pull qwen3.5:4b`.
   - If you already run Ollama natively on your Windows/macOS host instead of the `morii-ollama` container, set `DOCKER_OLLAMA_BASE_URL=http://host.docker.internal:11434` in `.env` and restart `morii-app`.
3. **UI returns HTTP `403: Local demo header authentication (x-demo-user-id) is disabled`**
   - `.env` was missing or `DEMO_AUTH_ENABLED` was `false` while using the demo role switcher UI. Copy `.env.example` to `.env` for local demo mode, or configure real session authentication for production.
4. **Whisper STT says `Model "small" is not downloaded yet`**
   - Run `docker compose exec morii-stt python stt_service/download_model.py --model small` and click **Check Status** in the UI.
5. **Slow startup during first `docker compose build`**
   - Initial image build installs Python packages (`faster-whisper` + `ctranslate2` + `ffmpeg`) and compiles `better-sqlite3` and Vite assets. Subsequent builds reuse Docker layer cache.

---

## Non-Docker Local Development

Non-Docker development continues to work seamlessly:

```bash
npm install
npm run db:migrate
npm run db:seed
npm run dev          # Express (4000) + Vite HMR (5173)
npm run typecheck    # TypeScript validation
npm test             # Automated Vitest suite (21 tests across 4 suites)
npm run build        # Production TypeScript + Vite bundle
```

Windows one-file launcher (`start-morii.bat` / `start-morii.ps1`) also remains intact for local native development.

---

## Production Authentication & HTTPS Reverse-Proxy Setup

For local demo mode, `.env.example` uses `NODE_ENV=development` and `DEMO_AUTH_ENABLED=true`. When deploying for real team use:

1. **Enable session authentication & disable demo mode:**
   ```env
   NODE_ENV=production
   DEMO_AUTH_ENABLED=false
   SESSION_SECRET=<generate with: openssl rand -hex 32>
   COOKIE_SECURE=auto
   TRUST_PROXY=true
   ```
   The server refuses to start if `DEMO_AUTH_ENABLED=true` while `NODE_ENV=production`, and no default management password exists (on first visit, complete the **Initial Management Account Setup** screen).
2. **Put TLS (HTTPS) in front of `morii-app`:** Terminate HTTPS with a reverse proxy (Caddy, Nginx, Traefik, or Tailscale Serve) and forward `X-Forwarded-Proto: https` and `X-Forwarded-Host` with `TRUST_PROXY=true` so `HttpOnly` + `Secure` + `SameSite=Lax` session cookies and Origin/CSRF checks work properly.
3. **Restrict host and LAN firewall access** so only the reverse proxy (or tailnet) can reach port `4000`, and internal services (`morii-stt`, `morii-ollama`) remain unexposed.
4. **Maintain regular automated backups** (`./scripts/backup.sh` or `.\scripts\backup.ps1`) stored off-host.
