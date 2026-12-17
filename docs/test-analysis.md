# Test analysis and exploit testing (Sprint 1)

Status: 17 Dec 2026. Scope: attendance (0009/0010), checklists (0011), insights, adapters, web and mobile.

## What runs, where

| Layer | What | Where | Runs in CI |
|---|---|---|---|
| Unit | Business rules, schemas, formatting, insights maths, fuzz of validators | `packages/*/src/*.test.ts` | yes |
| Service/integration | In-memory services against the same contract as Supabase (scenarios, attendance, checklist, insights) | `packages/services/src/*.test.ts` | yes |
| Adapter contract | Every `client.rpc(...)` in the Supabase adapter must match a SQL function: name, parameter names, required params | `packages/services/src/rpc-contract.test.ts` | yes |
| Component | Web pages with Testing Library | `apps/web/src/**/*.test.tsx` | yes |
| Static security | No raw HTML/eval, no secret keys, no secret env in bundles, no token logging, no `grant execute ... to anon` | `apps/web/src/security.static.test.ts` | yes |
| Database: RLS and rules | 580+ checks as each role in one rolled-back transaction | `supabase/tests/rls.sql` | yes |
| Database: exploit/abuse | Structural audits, blanket write attempts, forged claims, cross-employee abuse, injection, oversize/NaN input | `supabase/tests/security.sql` | yes |
| Real concurrency | N parallel sessions, real commits: one row per idempotency key, one check-in per employee/day | `scripts/concurrency.sh` | yes |
| Black-box probe | Public key only against a live project: tables empty, RPCs refused, writes refused, sign-up closed | `scripts/probe-anon.sh` | manual (needs a project URL) |

Run locally: `npm run check`, `npm run db:test`, `npm run db:concurrency`,
`SUPABASE_URL=... SUPABASE_ANON_KEY=... scripts/probe-anon.sh`.

## Findings from exploit testing

| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | `anon` and `authenticated` hold TRUNCATE on every public table (Supabase default grants). RLS does not apply to TRUNCATE. Not reachable through PostgREST, so only exploitable with raw SQL access. | Low (defence in depth) | Fixed in `0012_revoke_excess_grants.sql` + tests A7/A8. Applied to staging 17 Dec (verified: no TRUNCATE, no anon writes). |
| 2 | `anon` also holds INSERT/UPDATE/DELETE grants (blocked by RLS, never used). | Low | Same migration. |
| 3 | pgcrypto helper functions (`crypt`, `digest`, ...) are executable by anon where the extension sits in `public` (local scratch DB). They cannot reach data. Staging installs extensions in `extensions`; verify with the advisor before production. | Info | Documented |
| 4 | Leaked-password protection is unavailable on the free plan. Replaced by a common-password floor (ADR-010). | Medium until upgrade | Mitigated |

No finding allowed data access across employees, privilege escalation, or an attendance/audit mutation.

## Attack classes covered

- Broken access control: every table, employee / admin without MFA / anon, delete and update (B1-B3); management RPCs as employee (E5-E8).
- Identity forgery: role / app_metadata / user_metadata claims, malformed `sub`, valid JWT with no profile, deactivated user, must-change-password user (D1-D10).
- Tampering: attendance events, audit log, forged insert even as admin with MFA (C1-C5).
- IDOR and idempotency-key reuse across employees (E1-E4, E9).
- Injection and stored XSS: SQL text and HTML stored verbatim as data, tables intact (F1-F3); UI escaping relies on React text rendering, enforced by the static guard.
- Oversize/malformed input: 100 000 char fields, NaN/Infinity/negative numbers, bad recurrence shapes (F4-F12).
- Race conditions: duplicate retries and double taps (concurrency script).
- API surface drift: the list of callable SECURITY DEFINER functions is pinned (A4); a new RPC fails CI until reviewed.

## Added 17 Dec (attendance close-out)

- `decide_checkout_exception` (0013): RLS suite covers note-required reject, unknown id, double decision, audit, employee refused; security suite pins it in the API surface (A4) and refuses it to employees (E8b); anon probe refuses it on staging.
- `loadReviewQueue` integration test (all three queues, one count, empties after decisions, employee refused).
- Display helpers (`format.ts`) unit tests: IST times across midnight, dates, greeting, initials, late explanation.
- `insightPresets` / `needsAttention` shared by web and mobile, unit tested.
- Web: Approvals flow end to end (accept location exception with note, reject early check-out needs a note, nav badge drops to zero).
- Static guard: mobile tab files match `mobileTabsFor` for both roles.

## Added 17 Dec (flags + notifications, 0014)

- RLS suite: one notification per active manager per punch (none for employees or corrections), plain/flagged/left-early text, read-own-only, mark one/all, token format and platform validation, unregister only your own, tokens unreadable, claim batch service-role only and never twice, anon refused.
- Security suite: new RPCs pinned in A4; `claim_push_batch` / `drop_push_tokens` not callable by API roles (A5b).
- Services: `loadReviewQueue` = corrections only; `loadFlagged` (late + outside on the check-in, left early on the check-out, reasons, not-done items); in-memory notifications mirror the trigger text (shared `attendanceNotificationText`, unit tested).
- Web: Flagged view shows flags and reasons with no approve buttons; the badge counts correction requests only.
- Staging: anon probe extended (notifications, push_tokens, new RPCs); `push-dispatch` refuses calls without a user JWT (401).
- Not yet: a real push on a phone (needs the setup in docs/push-setup.md and a new APK).

## Known gaps (not covered yet)

- Mobile screens have no render tests (no React Native test runner in the repo); checked by typecheck, lint and an Android bundle export only. Needs a look on a real phone.

- No device test of GPS, permissions, background behaviour or the APK (needs a phone).
- No browser end-to-end run against staging (Playwright is available; add after PR merge with demo accounts).
- Supabase adapter `select` column lists and embed constraint names (`profiles!..._fkey`) are only checked against the real database by a manual run; the contract test covers RPCs, not table selects.
- Rate limiting and brute force on login rely on Supabase Auth defaults; not load-tested.
- No coverage tool installed (would add a dev dependency).
- Task management has no backend yet (Sprint 2); its tables have RLS enabled with no policies, which is deny-all by design (A1 keeps it that way).
