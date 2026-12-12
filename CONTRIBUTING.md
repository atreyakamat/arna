# Contributing to MORII Operations

Thank you for contributing to **MORII Operations** (Arna Luxury Living Pvt. Ltd.).

## Repository Rules & Security Hygiene

- **Never commit secrets or real company data:** `.env`, `*.sqlite*`, `uploads/*`, `backups/`, `.venv/`, and `node_modules/` are ignored by `.gitignore` and must never be committed.
- **No machine-specific paths:** Keep configuration environment-driven (`.env.example` + `server/config.ts`). Do not hardcode Windows drive letters, local usernames, or absolute host paths.
- **Preserve demo vs. production boundaries:**
  - `x-demo-user-id` is strictly for local demonstration when `DEMO_AUTH_ENABLED=true` and must never auto-enable when `NODE_ENV=production`.
  - Do not present `SessionTokenAuthStrategy` as production-ready while it returns `501 Not Implemented`.
- **Keep external integrations gated:** Do not fabricate live connectivity for WhatsApp, MyOperator, Easy Hotel Software, or Accounts software.

## Development Workflow

1. Copy environment template:
   ```bash
   cp .env.example .env
   ```
2. Install Node dependencies:
   ```bash
   npm ci
   ```
3. Make changes incrementally in `src/` (React UI), `server/` (Express API, SQLite services, integrations), or `stt_service/` (`faster-whisper` service).
4. Run all required checks before submitting a pull request:
   ```bash
   npm run typecheck
   npm run build
   npm test
   docker compose config -q
   ```
5. Make sure new backend permissions, lifecycle rules, or parser fixes include regression tests in `tests/`.
