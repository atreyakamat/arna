# Architecture (v2, aligned to SOW v1.1 of 15 Dec 2026)

This is the binding technical design for the first release described in
`Workforce_Management_SOW_For_Review_1.pdf` (SOW). Section numbers in brackets refer to the SOW.
Traceability for every SOW requirement is in [`sow-traceability.md`](sow-traceability.md); decisions are in [`adr/`](adr/).

## 1. Goals and constraints
- Full release demonstrable **29 Dec 2026**; target deployment **3 Jan 2027** [9.2]; plan in `sprint-plan.md`. Every design choice below favours fewer moving parts.
- Android first; iOS later [11.2]. Employees: mobile only. Admin and Super User: web **and** mobile [1.2].
- Backend is authoritative: permissions and business rules live in Postgres (RLS, constraints, RPC functions),
  never only in the UI [1.2, 8.2, 8.4].
- History is never overwritten: attendance, schedules, checklist and task changes are prospective; corrections are
  separate records [3.4, 4.1, 5.3].
- Out of scope: offline capture, background location, payroll, biometrics, SMS/WhatsApp/email, public store
  publication [11.2].

## 2. Components

```mermaid
flowchart LR
  subgraph Clients
    MOB[Android app\nExpo + React Native\nemployee + management]
    WEB[Web dashboard\nReact + Vite\nAdmin / Super User]
  end
  subgraph Supabase["Supabase (staging, production)"]
    AUTH[Auth\n+91 phone + password\nTOTP MFA for management]
    REST[PostgREST\nRLS-filtered tables]
    RPC[Postgres RPC functions\nattendance, checkout, approvals,\ntask transitions, reports]
    DB[(Postgres\nRLS + constraints + triggers\naudit_events)]
    CRON[pg_cron\noccurrence generation\nreminder scan]
    EF[Edge Functions\nprovision-user, admin-user-ops,\nsend-push]
    ST[Private Storage\nreport-attachments]
  end
  PUSH[Expo Push → FCM]
  MOB & WEB --> AUTH
  MOB & WEB --> REST --> DB
  MOB & WEB --> RPC --> DB
  MOB & WEB --> ST
  WEB & MOB -->|management only| EF
  CRON --> DB
  CRON -->|pg_net| EF
  EF --> PUSH --> MOB
```

| Layer [8.1] | Choice | Notes |
|---|---|---|
| Mobile | Expo SDK 58, React Native, TypeScript, **Expo Router** | ADR-003. Management screens live in the same app, gated by role. |
| Web | React 19 + Vite + TypeScript + Tailwind + TanStack Query | Management only; employees get "use the mobile app" and the backend denies them anyway. |
| Shared code | `@arna/shared` (enums, constants), `@arna/validation` (Zod), `@arna/business-logic` (pure rules), `@arna/services` (interface + adapters) | ADR-005; SOW 8.2 plus the services package. |
| Auth | Supabase Auth; +91 phone mapped to an internal login ID (no SMS, zero cost); password 6+ chars with upper, lower, symbol; forced first-login change; TOTP MFA (aal2) for management; public sign-up off | ADR-002. |
| Authorisation | RLS on every table and the storage bucket; role helpers; aal2 required for management | Already live (migrations 0003-0005). |
| Server operations | **Postgres RPC functions** for business transactions; **Edge Functions** only where a secret or external call is needed | ADR-004. |
| Scheduling | pg_cron: daily occurrence generation (00:05 IST), reminder scan every 5 min | ADR-006. |
| Notifications | `notifications` table (in-app) + Expo Push → FCM for Android | ADR-006, ADR-009: free Firebase project used only for the FCM key. |
| Files | Private bucket `report-attachments`, path `{employee_id}/{report_id}/{uuid}`; signed URLs after RLS check | [6.1] |
| Location | `expo-location`, foreground only, at check-in/out, one retry [3.1, 3.2] | No background permission requested. |
| Deployment | Android APK via EAS internal distribution for employees and management; web dashboard on Cloudflare Workers | Two Supabase projects: staging, production (owned by Atreya). |

## 3. Where logic runs

| Concern | Runs in | Why |
|---|---|---|
| Reads (lists, history, dashboards) | PostgREST + RLS | Row scoping in one place; tested by `supabase/tests`. |
| Simple management writes (workplaces, shifts, holidays, schedules, checklist items, task definitions) | PostgREST + RLS + triggers | Triggers stamp `created_by`, enforce forward-only history and write `audit_events`. |
| Check-in / check-out | RPC `record_attendance(...)` | Server timestamp, geofence distance in SQL, late flag, checkout blockers, idempotency key, all in one transaction [3.1-3.3, 4.2, 5.4]. |
| Checkout evaluation | RPC `checkout_blockers(date)` (read) + `record_attendance` (enforce) | Client shows the list; server is the gate. |
| Checklist completion, task status changes, approvals, correction decisions | RPCs with an explicit state machine | Valid transitions only; history rows written atomically [4.1, 5.3, 6.2, 3.4]. |
| Create / deactivate users, reset password or MFA | Edge Functions using the service-role key server-side | Needs the Auth admin API [2.1, 2.2, 8.4]. |
| Occurrence generation | pg_cron → SQL function, idempotent unique keys | [4.1, 5.2] |
| Reminders, follow-ups, escalation | pg_cron scan → `notifications` rows → Edge Function `send-push` | [5.5] |
| Monthly report | SQL function `monthly_report(month)` | Definitions from [7.2], reconciled by tests. |

Clients never receive the service-role key [8.4]. All RPCs are `security definer` with `search_path = ''`, check the
caller's role and aal, and are granted to `authenticated` only.

## 4. Data model
See [`data-model.md`](data-model.md). Live today: profiles, workplaces, employee_workplaces, shifts,
employee_schedules, holidays, schedule_overrides, audit log, attendance tables. Migration `0006` (planned, ADR-007)
reshapes the checklist, task, reminder, approval and checkout-exception tables to the SOW entity list [8.3].

## 5. Security [8.4]
- RLS on every exposed table **and** storage bucket; deny-all until a policy exists; policies tested per role
  (anon, employee, other employee, password-change pending, deactivated, management without MFA, management).
- Management requires `aal2` (TOTP). Employees cannot reach management data or RPCs even with a valid token.
- Temporary passwords: unique per user, generated in the Edge Function, shown once to the manager, never stored in
  app tables [2.2].
- Location captured only inside `record_attendance` calls; no background permission in the manifest [8.4].
- Append-only `audit_events` (triggers + RPCs), immutable attendance, prospective edits only.
- Supabase advisors (security + performance) run before each release; findings are fixed or recorded.

## 6. Environments and release
| Env | Supabase | Web | Mobile |
|---|---|---|---|
| Local / CI | Isolated Postgres 16 + `supabase/dev/bootstrap.sql`; in-memory services for UI tests | Vite dev | Expo dev build |
| Staging | Project "Arna Workforce" (current) | Cloudflare Workers preview | EAS internal build (staging profile) |
| Production | New project at release, owned by Atreya [11.3] | Cloudflare Workers production | EAS internal build (production profile) |

Acceptance [10.2] is run on staging. Migrations are applied to staging first, then production, from the repo only.

## 7. Testing
- Unit: `packages/*` rules (late, geofence, recurrence, checkout blockers, report metrics).
- Service/UI integration: web and mobile against the in-memory adapter, then against staging with seeded test users.
- Database: `supabase/tests/*.sql` RLS and integrity suite, locally, in CI and on staging (rolled back).
- Contract: one scenario suite run against both the in-memory adapter and the Supabase adapter.
- Device: Android check-in/out with GPS on, off, denied and outside the fence [3.2].
