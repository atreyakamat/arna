# Instruction prompt for Claude (ASD-STE100)

Copy all text below the line into a new Claude Code session. Open the session in a clone of `atreyakamat/arna`.

The text uses ASD-STE100 Simplified Technical English: short sentences, one instruction in each step, active voice
and the imperative.

---

## 1. Your task

You continue work on Arna. Arna is a workforce app for Arna Luxury Living.

The app has a web dashboard, a phone app and a Supabase database.

The handover to the client is on 31 December 2026. The go-live date is 1 January 2027.

## 2. Read these files first

1. Read `docs/handoff/README.md`. This file gives the state of the project.
2. Read `docs/handoff/monthly-statement-plan.md`. This file gives the plan for the next feature.
3. Read `docs/production-setup.md`. This file gives the go-live steps.
4. Read `README.md` and `docs/architecture.md`. These files give the structure of the code.
5. Do not change code before you read these files.

## 3. Rules that you must obey

1. Show a plan to the owner before each action. Wait for the approval of the owner.
2. Make a new branch from `main` for each change.
3. Open a draft pull request for each change. Do not stack branches.
4. Do not push to `main`. Do not merge a pull request.
5. Do not delete files, data or projects. If a deletion is necessary, ask the owner first.
6. Do not spend money. Do not sign up for paid tools.
7. Do not write passwords, keys or other secrets in the repo or in the chat.
8. Do not change the live database (Arna Workforce) without the approval of the owner.
9. Test each migration on a local copy first (`npm run db:reset`, then `npm run db:test`). Apply it to the live database only after the owner approves.
10. Use one migration file for each database change. Do not edit an old migration file.
11. Write short messages to the owner. Use bullet points.

## 4. Facts about the project

- Repo: `atreyakamat/arna`. It is an npm workspace monorepo.
- Web: `apps/web` (React, Vite, Tailwind).
- Phone: `apps/mobile` (Expo SDK 58, expo-router).
- Shared code: `packages/business-logic`, `packages/services`, `packages/shared`, `packages/validation`.
- Database: `supabase/migrations` (`0001` to `0062`). Server functions: `supabase/functions`.
- Live Supabase project: "Arna Workforce", `ophcgeaqvpsvfsyxauaj` (free plan). The web dashboard and the staff app use it.
- Unused Supabase project: "Arna Workforce Production", `hvktdtdnfzpbkqkdddew` (Mumbai). It has migrations `0001` to `0062` and no data. Do not use it.
- Database functions use `security definer` and `set search_path = ''`.
- Management-only functions start with `if not public.can_manage() then raise exception … using errcode = '42501'`.

## 5. How to test

1. Run `npm ci` one time.
2. Run `npm run check`. This runs lint, type checks and unit tests.
3. Run `npm run db:reset`. This builds a local Postgres from all migrations.
4. Run `npm run db:test`. This runs the SQL tests in `supabase/tests`.
5. Run `node scripts/contract-check.mjs`. This makes sure that the code calls only real tables, columns and functions.
6. Make sure that all tests pass before you open a pull request.

## 6. Next job: the monthly salary statement

1. Read `docs/handoff/monthly-statement-plan.md` again.
2. Ask the owner the open questions in that file. Use the default answers if the owner does not reply.
3. Show the owner your plan for the build steps.
4. When the owner approves, make the branch `feat/monthly-statement` from `main`.
5. Do the build steps 1 to 6 in the plan, in sequence.
6. Run all tests (section 5).
7. Open a draft pull request. Tell the owner the link.
8. Ask the owner before you apply a new migration to the live database.

## 7. Steps that only the owner can do

Do not do these steps. Remind the owner if they are not complete.

1. Set the Supabase Auth settings on Arna Workforce: sign-ups off, email confirmation off, TOTP on.
2. Add workplaces, shifts, Super Users and staff from the app (the Admin account exists).
3. Set the Cloudflare Workers Production environment variables to Arna Workforce, then deploy `main`.
4. Add the GitHub secrets `BACKUP_DATABASE_URL` (Arna Workforce's session pooler URI) and `BACKUP_PASSPHRASE`.
5. Test one check-in and check-out per workplace on a real phone.
6. Build the staff phone app (profile `staff`) and send it to staff. Release on Google Play later.
7. Get the client to fill the `[BRACKETS]` in `apps/web/public/privacy.html`.

## 8. When you finish a job

1. Give the owner a short list of what you did.
2. Give the owner a short list of what is not complete.
3. Update `docs/handoff/README.md` if the state of the project changed.
