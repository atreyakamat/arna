# Handoff: state of Arna on 21 Dec 2026

This folder lets work on Arna continue in a new Claude session or with another developer.

- `README.md` (this file): what is done, what is live, and what is left.
- `monthly-statement-plan.md`: the plan for the next feature, the monthly salary statement.
- `CLAUDE_PROMPT.md`: the instruction prompt to give to Claude. It is written in ASD-STE100 Simplified Technical English.

Dates: handover to Arpan (Arna Luxury Living) on **31 Dec 2026**. Go-live on **1 Jan 2027**.

## 1. Code (repo `atreyakamat/arna`, branch `main`)

All feature work is merged. Nothing is waiting in an open PR except this handoff PR.

| PR | What it did |
|---|---|
| #32, #36, #39, #42–#48 | Core app: attendance with geofence and offline check-in, shifts, leave, tasks (daily / as required / monthly / one-time), checklists, reports, pay rates, incentives and penalties, salary draft, Super User dashboard, brand assets. |
| #49 | Test date fixes, MessageThread/TicketSummary refactor, SonarCloud duplication exclusions, CI permissions. |
| #50 | Migration 0047 `app_errors`: errors on web and phone are reported to the Admin list. |
| #51 | `docs/production-setup.md`, `scripts/prod-init.sh`, nightly encrypted backup workflow, production variables in the Android build, privacy policy draft. |
| #52 | Brand-only colours (Onyx / Charcoal / Ivory / Gold) for avatars, info badges and dark links. |

Migrations on `main`: `0001` to `0047`.

## 2. Supabase

| Project | Ref | Region | Plan | State |
|---|---|---|---|---|
| Staging | `ophcgeaqvpsvfsyxauaj` | eu-west-1 | Free | 47 migrations, 5 edge functions, test data. Cloudflare Workers preview deployments use it. Keep it. |
| **Production** "Arna Workforce Production" | `hvktdtdnfzpbkqkdddew` | ap-south-1 (Mumbai) | **Free** | Created 21 Dec. 47 migrations applied (8 batches), `app_config.functions_url` set, 5 edge functions deployed, 8 `arna-*` cron jobs, buckets `task-photos` and `report-files`. **No data** (no profiles, no checklist items). |

Both projects are in the Supabase organisation "Arna Luxury Living" (free plan). The Gym Billing project was deleted
by the owner on 21 Dec, so the two free project slots are staging and production. The owner chose to **stay on the
free plan** until the app is stable, then move to Supabase Pro.

Checks done on production (21 Dec):
- Every database function on production has the same text as a database built from `main` (`scripts/db.sh reset`).
- RLS policies (79), table columns, cron jobs and buckets are the same as on staging. Staging only differs by missing
  comments inside 13 functions, and one platform helper `rls_auto_enable()`.
- Security advisors show the same expected list as staging (SECURITY DEFINER functions that management calls on
  purpose, RLS on with no policy on 8 internal tables, `pg_net` in `public`).

Staging clean-up on 21 Dec: the 23 sample duties from Gunjan's work list were deleted (they had no assignments and no
history). Only the test duty "Open the shop" (17 Dec) is left. `supabase/seed/gunjan_work_list.sql` is still in the
repo as a manual seed. It was never run on production.

## 3. Steps left for the owner (before 31 Dec)

All steps are in `docs/production-setup.md`. Steps 1, 3 and 4 are done.

1. **Auth settings** (step 2): sign-ups OFF, confirm email OFF, TOTP ON.
2. **First Admin** (step 5): create once in the Supabase dashboard, then Arpan changes the password and enrols TOTP.
3. **Cloudflare Workers** (step 6): Production environment variables → production URL and publishable key. Preview deployments stay
   on staging.
4. **GitHub variables** (step 8.2): `PROD_SUPABASE_URL`, `PROD_SUPABASE_ANON_KEY` (Supabase → Settings → API).
5. **Backup secrets** (step 7): `PROD_DATABASE_URL`, `BACKUP_PASSPHRASE`. The free plan has no Supabase backups, so the
   nightly encrypted GitHub backup is the only backup until these are set.
6. **Phone app** (step 8): build the production APK / AAB, Play internal testing. The phone shows the new brand
   colours and error reporting only after this new build (last build: 17 Dec).
7. **Privacy policy** (step 9): Arpan fills the `[BRACKETS]` in `apps/web/public/privacy.html`.

## 4. Open items

- **Monthly salary statement**: not built. Plan in `monthly-statement-plan.md`.
- **Salary formula** from Arpan: not received. Today the app pays the monthly rate minus (monthly rate × unpaid days ÷ day basis). Unpaid days are absent days, unpaid leave and days before joining.
- **Arpan's written OK** on the 5 SOW changes and the meaning of "successfully delivered" for the fast-track fee.
- **SonarCloud**: one old security issue still shows on `main`. Its title and file are needed to fix it.
- **Unused files**: `apps/web/public/favicon.svg` and `icons.svg` (Vite leftovers). Delete only with the owner's OK.
- **To-add list** for after go-live: a reminder fires on 1 Jan 2027.

## 5. Docs written for Arpan

- Handover guide (Claude Doc): https://claude.ai/artifact/FxWsW7KLeXx5yCA4G9ubmx
- SOW progress (Claude Doc): https://claude.ai/artifact/2ag4qdkf2ZzrCmsn53Pshu

These links open only for the owner's Claude account.
