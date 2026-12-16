# Sprint 1 test report

Date: 2026-12-16. Branch `test/sprint1-verification` (all 8 increments + fixes below).

## Results
| Layer | Where | Result |
|---|---|---|
| Unit + service scenarios (shared) | `packages/shared/src/*.test.ts`, `services/*.test.ts` | 145 pass |
| UI integration (web, real pages + in-memory services) | `apps/web/src/test/*.test.tsx` | 27 pass |
| Database (RLS, constraints, triggers) | `supabase/tests/rls.sql`, 55 checks | all pass, locally on Postgres 16 and on the real Supabase project (rolled back) |
| Lint, typecheck, web build, mobile Metro bundle | `npm run check`, build | pass (4 non-blocking lint warnings) |

## Scenario coverage
- Positive: sign-in with any +91 format, onboarding journey (create employee, temp password, forced change, mobile-only page), MFA enrol/verify, schedules, holidays, overrides, workplace assignment, audit trail.
- Negative: wrong/unknown credentials (identical message), weak or mismatched passwords, temp password dead after change, deactivated users, signed-out access, deep links before MFA, employee/super-user permission limits, invalid dates/coordinates/radius/phone, duplicate holiday (CONFLICT), anon/employee/no-MFA DB access, audit and attendance tamper attempts.
- Ambiguous (decision pinned by a test): phone with leading 0 or 00 prefix is rejected, not guessed; swapped lat/lon is accepted (cannot be detected); removing a missing holiday/override is a silent no-op; overlapping weekly rows resolve to latest `validFrom`; 10-digit numbers starting `91` are not stripped.

## Defects fixed during verification
1. Merged tip had react 19.3.1 + react-dom 19.3.0 -> all web UI tests failed. Pinned both to 19.3.0; added `scripts/check-deps.mjs` to `npm run check`.
2. In-memory `addHoliday` silently overwrote an existing date, but the DB primary key errors. Now returns CONFLICT in both.
3. Supabase advisors on the real project: RLS helper functions executable by `anon`, 4 trigger functions without pinned `search_path`, per-row `auth.uid()` in one policy. Fixed in `0004_advisor_fixes.sql` (tested locally; apply to Supabase is pending approval).
4. `btree_gist` now created in the `extensions` schema (Supabase convention).

## Open findings (need a product decision, not fixed)
- `setWeekly` with a past `validFrom` deletes later rows (rewrites schedule history). Pinned by an `OPEN:` test.
- No upper limit on geofence radius (50 km accepted) or on name length.
- MFA is a mock TOTP (not RFC 6238); real MFA comes from Supabase Auth.
- `Mfa.tsx` calls `Date.now()` during render (lint warning); harmless but should move into an effect/state.
- `public.rls_auto_enable()` exists on the Supabase project and is anon-executable; not created by us, left untouched.
- 29 foreign keys lack covering indexes; add as later sprints query them.
- A tracked `.env` at repo root is a leftover template; remove it from git.

## Not covered yet
Supabase adapter (UI still runs on the in-memory services), Edge Functions for provisioning, real MFA, on-device mobile testing. A contract test running the same scenarios against mock and DB is the next step once the adapter exists.
