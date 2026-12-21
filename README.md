# Workforce Management System — Starter Pack

Starter repository for the agreed first release: attendance, recurring employee checklists, task management, daily reports, and management oversight.

## Stack
- Web: React + TypeScript (Admin and Super User)
- Mobile: React Native + Expo (Admin, Super User, Employees)
- Backend: Supabase — PostgreSQL, Auth, Storage, Edge Functions
- Android first; iOS later
- Timezone: Asia/Kolkata

## Structure
- `apps/web` — management dashboard
- `apps/mobile` — employee and management mobile app
- `packages/shared` (enums, constants), `validation` (Zod), `business-logic` (pure rules), `services` (interface + adapters); see docs/adr/ADR-005-package-layout.md
- `supabase/migrations` — database migrations
- `supabase/functions` — trusted server-side operations
- `docs` — product, architecture, workflows, backlog and QA

## Start in this order
1. Create a private GitHub monorepo.
2. Scaffold React/Vite web and Expo mobile apps.
3. Create a development Supabase project.
4. Apply `supabase/migrations/0001_initial_schema.sql`.
5. Add and test RLS policies before connecting either client.
6. Implement authentication, roles and first-login password change.
7. Implement workplaces and employee assignments.
8. Implement attendance and exception review.
9. Implement recurring checklist occurrences.
10. Implement tasks, notifications, daily reports and monthly reports.

Never expose the Supabase service-role key in web/mobile apps. Use development, staging and production environments. Read `docs/decisions-and-open-items.md` before locking unresolved behaviour.

## Getting started
Requires Node 22+ and npm 11+ (`npm i -g npm@latest`; npm 10 fails on the Expo dependency tree).

```bash
npm install
cp .env.example .env.local   # fill in the dev Supabase URL + anon key only
npm run check                # lint + typecheck + tests
npm run db:test              # RLS tests on an isolated local Postgres 16 (see docs/prototype-increments.md)
npm run dev:web              # Vite dashboard
npm run dev:mobile           # Expo (Android first)
```

Packages: `@arna/web`, `@arna/mobile`, `@arna/shared` (enums, Zod schemas, attendance/geofence rules with tests).

## Going live
Production setup, backups, Play Store and the privacy policy: `docs/production-setup.md` (`scripts/prod-init.sh`,
`.github/workflows/db-backup.yml`, `apps/web/public/privacy.html`).

## Status
Status and plan: see `docs/sprint-plan.md` (SOW-aligned sprints, demo on 29 Dec 2026). The prototype increments are described in `docs/prototype-increments.md`.
`project.md` is the earlier brief (mentions Firebase and a fixed six-item checklist); the starter pack in `docs/` supersedes it (Supabase, no fixed item count).
