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
| 1 | `anon` and `authenticated` hold TRUNCATE on every public table (Supabase default grants). RLS does not apply to TRUNCATE. Not reachable through PostgREST, so only exploitable with raw SQL access. | Low (defence in depth) | Fixed in migration `0012_revoke_excess_grants.sql` + test A7/A8. **Not yet applied to staging: needs owner approval.** |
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

## Known gaps (not covered yet)

- No device test of GPS, permissions, background behaviour or the APK (needs a phone).
- No browser end-to-end run against staging (Playwright is available; add after PR merge with demo accounts).
- Supabase adapter `select` column lists and embed constraint names (`profiles!..._fkey`) are only checked against the real database by a manual run; the contract test covers RPCs, not table selects.
- Rate limiting and brute force on login rely on Supabase Auth defaults; not load-tested.
- No coverage tool installed (would add a dev dependency).
- Task management has no backend yet (Sprint 2); its tables have RLS enabled with no policies, which is deny-all by design (A1 keeps it that way).
