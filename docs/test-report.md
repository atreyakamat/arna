# Sprint 1 test report

Date: 2026-12-16. Branch `test/sprint1-verification` (all 8 increments + fixes below).

## Results
| Layer | Where | Result |
|---|---|---|
| Unit + service scenarios (shared) | `packages/shared/src/*.test.ts`, `services/*.test.ts` | 145 pass |
| UI integration (web, real pages + in-memory services) | `apps/web/src/test/*.test.tsx` | 27 pass |
| Database (RLS, constraints, triggers) | `supabase/tests/rls.sql`, 68 checks | all pass, locally on Postgres 16 and on the real Supabase project (rolled back) |
| Lint, typecheck, web build, mobile Metro bundle | `npm run check`, build | pass (4 non-blocking lint warnings) |

## Scenario coverage
- Positive: sign-in with any +91 format, onboarding journey (create employee, temp password, forced change, mobile-only page), MFA enrol/verify, schedules, holidays, overrides, workplace assignment, audit trail.
- Negative: wrong/unknown credentials (identical message), weak or mismatched passwords, temp password dead after change, deactivated users, signed-out access, deep links before MFA, employee/super-user permission limits, invalid dates/coordinates/radius/phone, duplicate holiday (CONFLICT), anon/employee/no-MFA DB access, audit and attendance tamper attempts.
- Ambiguous (decision pinned by a test): phone with leading 0 or 00 prefix is rejected, not guessed; swapped lat/lon is accepted (cannot be detected); removing a missing holiday/override is a silent no-op; overlapping weekly rows resolve to latest `validFrom`; 10-digit numbers starting `91` are not stripped.

## Defects fixed during verification
1. Merged tip had react 19.3.1 + react-dom 19.3.0 -> all web UI tests failed. Pinned both to 19.3.0; added `scripts/check-deps.mjs` to `npm run check`.
2. In-memory `addHoliday` silently overwrote an existing date, but the DB primary key errors. Now returns CONFLICT in both.
3. Supabase advisors on the real project: RLS helper functions executable by `anon`, 4 trigger functions without pinned `search_path`, per-row `auth.uid()` in one policy. Fixed in `0004_advisor_fixes.sql` (applied to Supabase).
4. `btree_gist` now created in the `extensions` schema (Supabase convention).

## Decisions made on 2026-12-16 (implemented and tested)
- Schedule changes start tomorrow at the earliest; earlier days are never rewritten; who made the change is logged (service audit + DB `created_by`).
- Geofence radius max 1000 m (service, UI and DB check).
- `rls_auto_enable()` anon/authenticated execute revoked on the Supabase project.

## Open findings
- No upper limit on name length.
- MFA is a mock TOTP (not RFC 6238); real MFA comes from Supabase Auth.
- `Mfa.tsx` calls `Date.now()` during render (lint warning); harmless but should move into an effect/state.
- 29 foreign keys lack covering indexes; add as later sprints query them.
- Root `.env` was untracked from git (it was 1.7 KB, not empty); rotate anything real that was in it, it remains in git history.

## Not covered yet
Supabase adapter (UI still runs on the in-memory services), Edge Functions for provisioning, real MFA, on-device mobile testing. A contract test running the same scenarios against mock and DB is the next step once the adapter exists.

## Sprint 0 close-out (16 Dec) and Sprint 1 attendance core
- Sprint 0 verified on merged `main`: CI green, `npm run check` (web 29, business-logic 59, services 79, shared 6, validation 37), local RLS suite, staging black-box probe (sign-up disabled, no account probing, anon reads/writes refused).
- Migration 0009 (attendance): 28 new SQL assertions — four GPS outcomes, mandatory reasons, idempotent retries, session rules (no double check-in, no checkout without check-in), late flag with shift snapshot and grace, day-off, unassigned workplace, forced-password-change employees, management accounts, history immutability, RLS reads, anon/API-role refusal.
- Found while testing: "last event" ordering by timestamp can tie within a transaction; fixed with a strict `seq` identity column.
- Corrections/review (0010): 38 more SQL assertions (request rules, one pending per event, 30-day window, approve appends an event and keeps the original, reject needs a note, decided requests immutable, audit, session isolation, anon/employee refusals). Found while testing: an approved correction for another day would have become the "last event" and broken the open session; session rules now look at today only.
- Services: attendance + corrections 33 tests incl. seeded fuzz; web Attendance page 2 UI tests; toIstInstant boundary tests. Totals: web 31, business-logic 78, services 106, shared 6, validation 37.

## Sprint 1 checklists (0011)
- SQL: about 60 new assertions (recurrence validation, due rules incl. month ends, versioned edits, assignment/unassignment and waiving, generation only on working days and idempotent, completion/undo rules, blocked check-out with 55006, exception check-out with reason, RLS reads per role, anon refusal).
- Services: `checklist.test.ts` (memory adapter behaviour, 5-seed fuzz of the blocker invariant, Supabase row and error mappers); business-logic: `isChecklistDue` parity and an exhaustive "due exactly once per month" test; web: Checklists page flows.
- Totals after this step: web 34, business-logic 83, services 126, shared 6, validation 37. Android export passes.
- Found while testing: `ensureDay` expectation (4, not 5), undo-after-check-out rule, unassign must waive today's item. All fixed with tests.
- Not yet done: apply 0011 to staging, real-device script (see `sprint-1-test-strategy.md`).

## Sprint 1 UX increment
- New pure helpers with tests: `summarizeDay` (open sessions, several sessions, stray check-out, clock skew, reviewed flags), `formatDuration`, `dayLabel` (year and leap-day boundaries), `groupByDate`; `loadTeamToday` on the in-memory adapter (working day, Sunday, holiday, work on a day off, employee refused).
- Web: Attendance opens on Today; one UI test for counts, rows and the shortcut button.
- Totals: web 35, business-logic 92, services 130, shared 6, validation 37. Android export passes.

## Sprint 1 insights and dashboard
- `computeInsights`: present/absent/late/extra/pending rules, future days ignored, empty and reversed ranges, review flags, 25-run randomized invariant (present + absent = scheduled, rates within 0..1, series sums match totals); `toCsv` quoting and formula neutralisation; `formatPercent`; `datesBetween` bound.
- `loadInsights` / `loadMyInsights` on the in-memory adapter: real schedule data, holiday and Sunday not absences, employee and workplace filters, range validation, employee refused.
- Web: Dashboard landing, presets, problems-only filter, employee filter and sorting. Existing tests updated for the new landing page.
- Password floor: common passwords and swaps rejected, ordinary strong passwords accepted.
- Totals: web 38, business-logic 101, services 135, shared 6, validation 39. Android export passes.
