# ADR-004: Business transactions as Postgres RPC functions; Edge Functions only for secrets and external calls

**Status:** Accepted · **Date:** 2026-12-16 · **Deciders:** Atreya Kamat

## Context
SOW 8.1 lists "PostgreSQL functions / Supabase Edge Functions" for trusted operations. Check-in, checkout blockers,
approvals and task transitions each touch several tables and must be atomic and auditable.

## Options considered
| | All Edge Functions | RPC + Edge where needed (chosen) |
|---|---|---|
| Atomicity | Several round trips, needs care | One transaction |
| Testing | Deno harness + live project | Existing SQL test harness, local and CI |
| Secrets | Has service role | Runs as definer; no secret needed |
| External calls | Native | Not possible → Edge Function |

## Decision
- RPC (`security definer`, `search_path = ''`, role and aal checked inside, granted to `authenticated`):
  `record_attendance`, `checkout_blockers`, `request_correction`, `decide_correction`, `complete_checklist_item`,
  `task_transition`, `decide_approval`, `submit_daily_report`, `monthly_report`.
- Edge Functions: `provision-user`, `admin-user-ops` (deactivate, reset password, reset MFA), `send-push`.

## Consequences
Business rules live once, in SQL, with unit-style tests. `packages/business-logic` mirrors the pure parts (late,
geofence, recurrence) for instant client feedback; the server result always wins.
