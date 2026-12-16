# Prototype increments 1-8 (built 15-16 Dec 2026): status, how it works, demo script

Internal increment plan (identity, roles, employees, workplaces, shifts and schedules). In SOW terms this is Sprint 0 plus part of SOW Sprint 1; see `sprint-plan.md`. Everything runs on an
**in-memory backend** (`createInMemoryServices` in `packages/services`). No database is connected yet.

## How it is built
- `packages/shared`, `validation`, `business-logic`, `services`: domain schemas (Zod), business rules, the `Services` interface and the in-memory
  adapter. The adapter enforces role rules and writes an audit log, so the apps and tests behave like
  the future backend.
- `apps/web` (management only) and `apps/mobile` (employees and management) call only the `Services`
  interface. Swapping in a Supabase adapter later does not change screens.
- Data lives in memory: refreshing the page or restarting the app resets it to demo data.

## Role rules (also enforced by the service layer and tested)
| | Employee | Super User | Admin |
|---|---|---|---|
| Web dashboard | No (told to use mobile) | Yes | Yes |
| Create / deactivate employees | No | Yes | Yes |
| Create / deactivate management accounts | No | No | Yes |
| Reset someone's MFA | No | No | Yes |
| Workplaces, shifts, schedules, holidays | Read own | Manage | Manage |
| Audit log | No | Read | Read |
| MFA | Not required | Required | Required |

## Demo accounts (test build only; fake data)
- Admin `+919000000001` / `Demo-Admin-1`
- Super User `+919000000002` / `Demo-Super-1`
- Employee `+919000000003` / `Demo-Emp-1234`

MFA is a **mock**: the enrol screen shows the current 6-digit code. A real authenticator app will not
work until Supabase MFA replaces it.

## Run it
```bash
npm i -g npm@latest && npm install
npm run dev:web        # http://localhost:5173
npm run dev:mobile     # Expo; scan the QR in Expo Go on Android
npm run check          # lint + typecheck + tests
```

## Demo script (about 10 minutes)
1. Web: sign in as Super User. Enrol MFA using the code shown on screen. Sign out and back in; verify.
2. Employees: add "Riya Naik", `98765 43210`. Copy the temporary password. Try `12345` to see validation.
3. Workplaces: add a workplace with `15.5917, 73.8087`. Assign Riya. Edit the radius to 350 m.
4. Schedules: add a shift 09:00-18:00 (try 22:00-06:00 to see the overnight rejection). Set Riya's
   Monday-Saturday pattern. Add a day off for tomorrow and a holiday. Check the 14-day preview.
5. Audit log: see every step above with who and when.
6. Mobile: sign in as Riya with the temporary password. Change the password. See Today, Workplaces, Profile.
7. Web: sign in as the Employee demo account; see "Use the Arna mobile app".

## Database (increment 8)
- `supabase/migrations/0002_schedules.sql`: shifts, weekly patterns (no overlap), holidays, overrides.
- `supabase/migrations/0003_security.sql`: role helpers, RLS policies, append-only audit log, immutable attendance,
  per-employee idempotency keys.
- `scripts/db.sh` runs an **isolated local Postgres 16** (Unix socket only, no network) with
  `supabase/dev/bootstrap.sql` emulating Supabase's roles and `auth.uid()`. `npm run db:test` applies everything and
  runs 54 RLS/integrity checks. The same script runs in CI against a Postgres service container.
- Migrations 0001-0005 are applied to the Supabase project "Arna Workforce" and the RLS suite (about 68 checks) passes there
  (run inside a rolled-back transaction, nothing persisted). The Supabase adapter for `Services` is not written;
  the apps still run on the in-memory backend.
- `0004` closes advisor findings; `0005` adds the 1 km radius cap, forward-only schedule changes (from tomorrow,
  history never rewritten) and database-stamped `created_by` on every management write.

## Known limits and decisions
- Backend is in memory; the Supabase adapter and Edge Functions (provisioning, deactivate, MFA reset) are the first Sprint 2 task.
- Mobile uses simple state navigation (no Expo Router); verified by a Metro bundle, not on a device.
- Temporary passwords are shown to the manager once; delivery to the employee is manual for now.
- No map picker; coordinates are pasted from Google Maps.
- Open product decisions still unanswered: task approval model, multi-workplace selection, schedule
  changes after attendance exists, production support (see `decisions-and-open-items.md`).
