# Go-live checklist: handover 31 Dec 2026, live 1 Jan 2027, deployment 3 Jan 2027

Owner: Atreya. Client: Arpan (Arna Luxury Living). Written 21 Dec 2026.

## 0. Where the app points today (decision of 21 Dec: stay on the existing project)

Everything keeps pointing at the **existing (staging) Supabase project** `ophcgeaqvpsvfsyxauaj` for now. The production
project `hvktdtdnfzpbkqkdddew` exists, has the same 47+ migrations, and holds no data. Nobody uses it until the owner
decides to switch.

| Part | Points at | How to check |
|---|---|---|
| Phone app, build profile `preview` (the APK you install) | staging | `apps/mobile/eas.json`: `preview` and `development` have the staging URL built in |
| Phone app, GitHub workflow "Android APK" | staging unless profile `production` is chosen | `.github/workflows/android-apk.yml`: production needs the `PROD_*` variables, so leaving them unset keeps it safe |
| Web dashboard (Cloudflare Workers project `arna-one`, address ends `.workers.dev` unless a custom domain is set) | whatever `VITE_SUPABASE_URL` says per environment | Cloudflare → Pages → arna-one → Settings → Environment variables. **Production must show the staging URL** until the switch. Do not add production values yet |
| Backups | nothing to back up (production is empty) | the nightly workflow says "no secret yet" and exits cleanly |

**To switch to production later** (not now): follow `docs/production-setup.md` steps 2, 5, 6, 7, 8 in that order, then
repeat part B of this file against production with one test person, then remove that person (part B, step B9).

## A. Owner steps before 31 Dec (staging mode)

Tick each one. "Now" steps work on staging today.

- [ ] **A1 (now)** Build the new APK from `main` (`npx eas-cli build --platform android --profile preview`). Install on
      your phone and Nidhi's. The last build is from 17 Dec: it lacks the daily report, follow-ups, offline flag, error
      reporting and the new colours.
- [ ] **A2 (now)** Supabase staging → Authentication: sign-ups **off**, confirm email **off**, TOTP **on** (check; it
      was set on 17 Dec).
- [ ] **A3 (now)** Run part B below with one test person. Fix or report anything that does not match "Expected".
- [ ] **A4 (now)** Send Arpan the monthly-statement questions (WhatsApp message, in chat) and the privacy `[BRACKETS]`.
- [ ] **A5** Arpan fills the privacy policy brackets in `apps/web/public/privacy.html` (company legal name, date,
      contact name or role, contact email, phone, address in Goa) and removes the DRAFT box. Claude can make the edit once
      Arpan sends the text.
- [ ] **A6** Arpan's written OK on the 5 SOW changes and on what "successfully delivered" means for the fast-track fee.
- [ ] **A7** Real data on **staging** (it becomes the live system): workplaces with pins and 100 m radius, shifts,
      2027 holidays, staff accounts (bulk import on Employees), checklists and monthly tasks. Use the real list from Arpan.
      Remove the test person(s) from part B (deactivate).
- [ ] **A8** Test the monthly statement for December on staging once Claude has built it (draft PR).
- [ ] **A9** Play Store (internal testing) or direct APK install for staff. Direct APK is fine for 1 Jan.
- [ ] **A10** Decide: stay on this project for go-live, or switch to production (see section 0). If you switch, do it
      before 28 Dec so there are three days of testing on the new project.

## B. Full test on staging with real accounts (about 40 minutes, two phones)

Use fake phone numbers for test people, for example `9000000001` and `9000000002`. Names start with `ZZ Test` so they
are easy to find and hide. Do this on staging only. **Never create test people on production.**

| # | Do this | Expected |
|---|---|---|
| B1 | Admin (web, with 2FA code): Employees → Add person `ZZ Test One`, role Employee, workplace, a shift. Note the temporary password | Person appears; audit log has "created" |
| B2 | Signed out: try to open the dashboard URL | Sign-in page only, no data |
| B3 | Phone: sign in as `ZZ Test One` with the temporary password | Forced to set a new password; nothing else opens before that |
| B4 | Phone: check in at the workplace | Check-in recorded, Admin gets a push |
| B5 | Phone: check in again right away | Refused (already checked in) |
| B6 | Phone, far from the workplace: check out with a reason | Saved, flagged "outside the fence", counted, shows in Admin review list |
| B7 | Phone: turn on aeroplane mode, check in, turn it off | Entry saved, sent later, flagged if more than 10 minutes late |
| B8 | Phone: do a checklist item, a task (add a photo), write the daily report | Shows on the Admin's reports; photo opens for management only, not for other employees |
| B9 | Admin: set `ZZ Test One` to inactive (Employees → person → Deactivate) | Person is signed out; next sign-in fails; history stays |
| B10 | Admin: reactivate, then deactivate again at the end | Works both ways |

**Abuse attempts (each must fail).** As `ZZ Test One` on the phone or web, and as a stranger:

| # | Try | Expected |
|---|---|---|
| X1 | Open another person's page by editing the address (web) | Empty or "not found" |
| X2 | Open the Admin pages (Employees, Pay, Audit) as the employee | Not shown; direct address shows nothing |
| X3 | Sign in as an Admin or Super User without the 2FA code, then open Employees | Nothing loads until 2FA is done |
| X4 | Super User tries to create a second Admin, or to approve a password reset | Refused |
| X5 | From a computer: `SUPABASE_URL=https://ophcgeaqvpsvfsyxauaj.supabase.co SUPABASE_ANON_KEY=<publishable key> scripts/probe-anon.sh` | Every line "ok", last line "ALL ANON PROBES PASSED" |
| X6 | Type `'); drop table profiles;--` as a checkout note | Saved as plain text; nothing breaks |
| X7 | Wrong password several times | Sign-in fails with the same message each time (it never says which part was wrong). Write down if it ever locks or slows, so we know Supabase's limit |

**Clean up after the test:** deactivate every `ZZ Test` person in the app (step B9). History cannot be deleted by
design (attendance is immutable), so test people stay as inactive rows. They do not show in reports for active staff.
On **production** this is why no test people are ever created: they could not be removed.

## C. Automated tests (run before every merge)

| Command | What it proves |
|---|---|
| `npm run check` | dependency rules, lint, types, 130+ unit tests per package, web and phone component tests |
| `scripts/db.sh test` | builds a fresh local Postgres from the migrations and runs three suites: `rls.sql` (every rule, role by role), `security.sql` (abuse tests and structure audits) and `lifecycle.sql` (add a person, first sign-in, normal use, abuse attempts, deactivate, reactivate, nothing left behind) |
| `node scripts/contract-check.mjs` | every database function the app calls exists |
| `cd apps/web && npx tsc --noEmit -p tsconfig.app.json` and `cd apps/mobile && npx tsc --noEmit` | types in both apps |

CI runs the same on every pull request (checks `check` and `database`). Docker is not needed: `scripts/db.sh` starts a
private Postgres. It is **not** Supabase (it imitates only the parts the migrations need). That is why part B exists:
it covers what a local copy cannot (real sign-in, 2FA, storage, push).

## D. The days

| Date | What | Who |
|---|---|---|
| Mon 21 Dec | Statement questions to Arpan; privacy brackets to Arpan; new APK build | Atreya |
| 22 to 24 Dec | Part B on staging; fix findings; statement built (draft PR) | Atreya + Claude |
| 25 to 27 Dec | Real staff data on staging; Nidhi tests on a second phone; December statement checked against Arpan's sheet | Atreya + Nidhi |
| 28 Dec | Decision A10 (stay or switch). If switching, production setup starts today | Atreya |
| 29 Dec | Everything done (SOW date). Last full run of parts B and C | Atreya + Claude |
| 30 Dec | Freeze: only fixes. Final APK built from `main` | Claude |
| **31 Dec** | **Handover to Arpan.** Admin signs in, changes password, enrols 2FA. Walk through the handover guide | Atreya + Arpan |
| **1 Jan** | **Live.** Staff install the app; first real check-ins; Atreya watches the Admin review list and the error list | Everyone |
| 2 Jan | Check: errors list, notifications, photos, backups (if on production) | Atreya |
| 3 Jan | Deployment date in the SOW. Monthly P&L task is due on the 3rd | Atreya |

## E. If something breaks on 1 Jan

1. People cannot sign in: Admin → Employees → reset password (Admin only, up to 5 a month per person).
2. Check-in refused at the workplace: the manager adds a **correction** (it keeps approval by design).
3. App crashes: Admin → Errors list shows the crash with the screen name. Send it to Claude.
4. Whole site down: check status.supabase.com and cloudflarestatus.com; staff keep working offline (check-ins are sent later).
5. Never edit data by hand in the Supabase editor on a live project without a backup note in this file.
