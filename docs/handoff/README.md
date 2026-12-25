# Handoff: state of Arna on 25 Dec 2026

This folder lets work on Arna continue in a new Claude session or with another developer.

- `README.md` (this file): what is done, what is live, and what is left.
- `monthly-statement-plan.md`: the original plan for the monthly salary statement (built in #55, #64).
- `CLAUDE_PROMPT.md`: the instruction prompt to give to Claude. It is written in ASD-STE100 Simplified Technical English.

Dates: handover to Arpan (Arna Luxury Living) on **31 Dec 2026**. Go-live on **1 Jan 2027**.

## 1. Code (repo `atreyakamat/arna`, branch `main`)

Feature work up to #92 is merged (attendance and geofence, offline check-in, shifts and flexible hours, leave, tasks
and per-person checklists, site requests, pay, the monthly statement, error reporting, brand, first-open permissions,
in-app updates, audit and anti-cheat fixes). Migrations on `main`: `0001` to `0062`.

## 2. Supabase: which database is live

**Decision of 25 Dec 2026 (owner): the live database is "Arna Workforce" (`ophcgeaqvpsvfsyxauaj`).** It replaces the
24 Dec plan to go live on Arna Workforce Production. It stays on the free plan until the app is stable, then moves to
Supabase Pro.

| Project | Ref | Region | Role |
|---|---|---|---|
| **Arna Workforce** | `ophcgeaqvpsvfsyxauaj` | eu-west-1 | **Live.** The web dashboard, the staff app (#92) and in-app updates point here. Migrations to `0061` (`0062` to be added). Test records are to be cleared before staff are added (owner's go-ahead pending). |
| Arna Workforce Production | `hvktdtdnfzpbkqkdddew` | ap-south-1 (Mumbai) | **Not used.** Migrations `0001`–`0062` and the 5 edge functions are applied and checked against `main` (25 Dec); no users, no data. Do not point anything at it unless the owner decides so. |

Both projects are in the Supabase organisation "Arna Luxury Living" (free plan). Schema `backup_20261223` on Arna
Workforce holds an older copy of staff records; the app cannot reach it. Delete it only on the owner's word.

## 3. Steps left for the owner (before 31 Dec)

The step numbers refer to `docs/production-setup.md`. Do each step on **Arna Workforce**, not on the Mumbai project.

1. **Auth settings** (step 2): sign-ups OFF, confirm email OFF, TOTP ON.
2. **Admin**: the owner's Admin account already exists on Arna Workforce. After the clear-out, sign in and add
   workplaces, shifts, Super Users and staff from the app.
3. **Web dashboard** (step 6): the Production environment variables `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
   point at Arna Workforce. Deploy `main`.
4. **Backups** (step 7): add the GitHub secrets `BACKUP_DATABASE_URL` (Arna Workforce's session pooler URI, with its
   database password) and `BACKUP_PASSPHRASE`. The free plan has no Supabase backups, so this nightly copy is the only one.
5. **Staff app** (step 8): build the `staff` profile from `main` and send the APK. Since #92 it has Arna Workforce's
   public address built in, so no `PROD_SUPABASE_*` GitHub variables are needed.
6. **Phone test**: one check-in and check-out per workplace on a real phone before staff install the app.
7. **Privacy policy** (step 9): Arpan fills the `[BRACKETS]` in `apps/web/public/privacy.html`.

## 4. Open items

- **Salary formula** from Arpan: not received. Today the app pays the monthly rate minus (monthly rate × unpaid days ÷ day basis). Unpaid days are absent days, unpaid leave and days before joining.
- **Arpan's written OK** on the 5 SOW changes and the meaning of "successfully delivered" for the fast-track fee.
- **SonarCloud**: one old security issue still shows on `main`. Its title and file are needed to fix it.
- **Unused files**: `apps/web/public/favicon.svg` and `icons.svg` (Vite leftovers). Delete only with the owner's OK.
- **To-add list** for after go-live: a reminder fires on 1 Jan 2027.

## 5. Docs written for Arpan

- Handover guide (Claude Doc): https://claude.ai/artifact/FxWsW7KLeXx5yCA4G9ubmx
- SOW progress (Claude Doc): https://claude.ai/artifact/2ag4qdkf2ZzrCmsn53Pshu

These links open only for the owner's Claude account.
