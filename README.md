# Arna Workforce

Staff attendance, daily checklists, tasks, leave and pay for Arna Luxury Living. Staff use an Android app. Managers use the same app or a web dashboard.

## Who uses it

| Role | Web dashboard | Mobile app |
|---|---|---|
| Admin | Yes | Yes |
| Super User | Yes | Yes |
| Employee | No | Yes |

There is no public sign-up. Managers create every account. People sign in with a +91 phone number and a password, and managers also use a code from an authenticator app.

## What it does

- **Attendance:** check-in and check-out with GPS against each workplace's radius. Check-ins outside the radius, or without GPS, go to a manager for review. A check-in made with no signal is saved on the phone and sent later.
- **Shifts:** employee schedules, flexible hours, weekly days off and holidays.
- **Checklists and tasks:** repeating checklists, one-time and repeating tasks, subtasks, reminders and approvals.
- **Requests and reports:** leave, tickets, attendance corrections and daily reports with attachments.
- **Pay:** hours and salary by day, penalties, incentives and a monthly statement.
- **Oversight:** overview, employee summaries, an audit log and app error reports.
- **Notifications:** in the app and by push.

Permissions and business rules are enforced in the database, not only on the screens.

## Built with

- **Web:** React 19, TypeScript, Vite, Tailwind CSS, TanStack Query, Leaflet
- **Mobile:** React Native with Expo and Expo Router. Android first
- **Backend:** Supabase (Postgres, Auth, Storage, Edge Functions)
- **Checks:** Vitest, Oxlint, and database tests on a local Postgres 16

All dates and times use Asia/Kolkata.

## Folders

| Folder | What is in it |
|---|---|
| `apps/web` | Management dashboard |
| `apps/mobile` | Staff and management app |
| `packages/shared` | Enums and constants |
| `packages/validation` | Input checks (Zod) |
| `packages/business-logic` | Attendance, schedule, pay and salary rules |
| `packages/services` | Data access for both apps |
| `supabase/migrations` | Database changes, in order |
| `supabase/functions` | Server functions for accounts, password requests, push and photo clean-up |
| `scripts` | Local database, tests and production setup |
| `docs` | Design, decisions, setup guides and test plans |

## Run it on your computer

You need Node 22 or newer and npm 11 or newer. npm 10 fails on the Expo packages.

```bash
git clone https://github.com/atreyakamat/arna.git
cd arna
npm install
cp .env.example .env.local   # fill in a development Supabase URL and its public key
npm run dev:web              # web dashboard
npm run dev:mobile           # mobile app in Expo
```

Expo reads settings from its own folder, so put the two `EXPO_PUBLIC_` values in `apps/mobile/.env.local` too.

Use a development Supabase project, never the live one. Keep the service-role key out of the web and mobile apps.

## Commands

| Command | What it does |
|---|---|
| `npm run check` | Dependency check, lint, types and tests |
| `npm run build` | Builds every package that has a build step |
| `npm run db:test` | Database and permission tests on a local Postgres 16 |
| `npm run db:reset` | Wipes and rebuilds the local test database. Never point `DATABASE_URL` at a real project |
| `npm run db:stop` | Stops the local test database |
| `npm run deploy:web` | Puts the built dashboard on Cloudflare Workers. This changes the live site |

## Releases

- **Every pull request:** `ci.yml` runs the checks, the mobile bundle and the database tests.
- **Android app file:** run the "Android APK" workflow by hand.
- **App update without a new install:** run "Publish app update" by hand. See [docs/app-updates.md](docs/app-updates.md).
- **Database backup:** `db-backup.yml` runs every night once its two secrets are set. See [docs/backup-setup.md](docs/backup-setup.md).

Apply new database migrations before publishing an app update that needs them.

## Read next

- [Architecture](docs/architecture.md) and [data model](docs/data-model.md)
- [Decisions and open items](docs/decisions-and-open-items.md)
- [Workflows](docs/workflows.md)
- [Going live](docs/production-setup.md)
- [Push notifications](docs/push-setup.md)
- [Handoff notes](docs/handoff/README.md), written on 25 December 2026

`project.md` is the first brief. Where it differs from `docs/`, go by `docs/`.
