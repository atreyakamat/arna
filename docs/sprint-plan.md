# Sprint plan (SOW v1.1, compressed for a 29 Dec 2026 demo)

Owner decision (16 Dec): the full first release must be demonstrable on **Tue 29 Dec 2026**. The SOW cycles keep
their names and content [SOW 9.2] and are pulled forward. SOW Sprint 3 and the **3 Jan 2027** target deployment are
unchanged. Each sprint ends with a short demo on staging and a merged, reviewed PR set.

| SOW cycle | SOW dates | Our dates | Outcome |
|---|---|---|---|
| Sprint 0 · Discovery and prototype | 15-21 Dec | 15-19 Dec | Prototype done; live backend, real sign-in, restructure |
| Sprint 1 · Foundation and attendance | 22-27 Dec | 20-24 Dec | Attendance, corrections, checklists, mobile management basics |
| Sprint 2 · Tasks and management operations | 28-30 Dec | 25-28 Dec | Tasks, reminders, reports, approvals, monthly report |
| **Demo to Arpan** | - | **29 Dec** | Release-candidate APK + Netlify web on staging |
| Sprint 3 · Stabilisation and release | 31 Dec-2 Jan | 30 Dec-2 Jan | Demo feedback, UAT fixes, production setup, handover |
| Target deployment | 3 Jan | 3 Jan | Production |

Distribution: employees and management get the Android APK (EAS internal distribution); management also uses the
web dashboard on Netlify. Staging = Supabase project "Arna Workforce". Production = a new project owned by Atreya.

## Overview: 4 sprints, 5 reviews

| # | Sprint (SOW name) | Dates | Review gate (you review) | What you check |
|---|---|---|---|---|
| S0 | Discovery and prototype | 15-19 Dec | **Review 0 · Fri 19 Dec** | Real sign-in on a phone, onboarding, web dashboard foundations |
| S1 | Foundation and attendance | 20-24 Dec | **Review 1 · Wed 24 Dec** | GPS attendance, corrections, checklists, mobile management |
| S2 | Tasks and management operations | 25-28 Dec | **Review 2 · Sun 28 Dec** | Tasks, reminders, reports, approvals, monthly report |
| - | Client demo | 29 Dec | **Review 3 · Tue 29 Dec** (with Arpan) | Whole first release end to end |
| S3 | Stabilisation and release | 30 Dec-2 Jan | **Review 4 · Fri 2 Jan** (release go/no-go) | UAT results, production readiness |
| - | Target deployment | 3 Jan | - | Production live |

How each review works: I publish a build (web on Netlify staging, Android APK via EAS) and a short demo script with
the SOW 10.2 rows to tick. You try it, list findings in one message, and I fix them in the next sprint (blocking
defects first). Scope changes go to change control [SOW 9.3]. Every sprint's work lands as small draft PRs
you merge; nothing reaches `main` without your merge.

## Where each SOW area lands

Legend: W = web dashboard, M = mobile app, DB = database/server. "Mgmt" = Admin and Super User.

| SOW area | S0 | S1 | S2 | S3 |
|---|---|---|---|---|
| 2 Employees, accounts, workplaces [W+M mgmt] | Real sign-in, provisioning, forced password change, MFA, map picker (W) | Mobile mgmt screens polished | - | UAT fixes |
| 3 Attendance + GPS [M employee, W+M mgmt review] | - | Check-in/out, 4 GPS outcomes, late flag, corrections, history, review filters | Correction approvals | Device testing |
| 4 Checklists [M employee, W+M mgmt setup] | - | Items, shared templates, assignment, daily generator, completion, checkout blockers | - | - |
| 5 Tasks, reminders, follow-ups [M employee, W+M mgmt] | - | - | One-time + recurring, statuses, carry-forward, reminders, push, follow-up tasks | Tuning |
| 6 Daily reports + approvals [M employee, W+M mgmt] | - | - | Reports, attachments, approvals | - |
| 7 Dashboards + monthly report [W+M mgmt] | Dashboard shell + audit (W) | Attendance + checklist panels | Task, approval and monthly report panels | Polish |
| 8.4 Security | RLS live, real MFA | RLS tests for each new table | RLS tests, storage policies | Advisors clean, full regression |
| 10-11 Acceptance, handover | - | - | - | UAT, production, runbook |

## Web dashboard (management) build order
1. S0: shell, role gate, employees, workplaces (map picker), schedules, audit (exists on mock; moves to live data).
2. S1: attendance review (filters by employee, date, workplace, verification status), correction queue, checklist setup.
3. S2: task board (statuses, overdue, follow-ups), approval queue, daily reports with attachments, monthly report.
4. S3: polish, empty/error states, performance, UAT fixes.

## Sprint 0 — Discovery and prototype (15-19 Dec)
Done (15-16 Dec):
- [x] Monorepo, CI, lint/typecheck/tests, web + Expo scaffolds.
- [x] Prototype on in-memory backend: sign-in, forced password change, MFA flow, employees, workplaces, shifts,
      weekly patterns, holidays, overrides, audit log (web); sign-in, today, workplaces, employees (mobile).
- [x] Database baseline + security (migrations 0001-0005) live on staging; 68-check RLS suite passes there.
- [x] Decisions: forward-only schedules, 1 km radius cap, zero-cost auth (ADR-002), password policy
      (6+ chars, upper, lower, symbol), Netlify, Expo Router, package split, Firebase only for push keys.
- [x] Architecture v2 + SOW traceability + ADR-001…009.

To do (17-19 Dec):
- [x] Package split `shared` / `validation` / `business-logic` / `services` (ADR-005), 16 Dec.
- [x] Mobile on Expo Router with `(auth)`, `(employee)`, `(management)` groups and tested role guards (ADR-003), 16 Dec.
- [x] Supabase adapter for `Services` (unit-tested helpers; live end-to-end check against staging pending the first Admin account).
- [ ] Contract tests run against both adapters.
- [x] Edge Functions `provision-user`, `admin-user-ops` (deactivate, reset password, reset MFA); public sign-up off.
- [ ] Real TOTP MFA (web + mobile).
- [ ] Web map picker (Leaflet + OpenStreetMap); mobile "use current location".
- [ ] Netlify site for web (staging); first EAS internal APK.
- **Demo 19 Dec:** provision an employee on web → sign in on the APK with the temporary password → forced change;
  outsider phone cannot sign in; manager MFA.

## Sprint 1 — Foundation and attendance (20-24 Dec)
- [ ] Migration 0006 (ADR-007) with RLS policies and tests for every new table.
- [x] (0009, DB + tests) `record_attendance` RPC: server time, geofence distance, one GPS retry, the four outcomes [3.2], late flag
      with shift snapshot [3.3], idempotency key, session rules (no double check-in).
- [x] Mobile check-in/out: pick workplace (nearest in range pre-selected), GPS states, mandatory reasons.
- [x] Corrections: employee request → Admin/Super User decision → history [3.4].
- [x] Attendance history (employee) and review with filters (management, web + mobile) [3.5].
- [x] Recurring checklist: items, per-employee assignment, recurrence, pause/deactivate, on-demand daily
      generation, completion + history, prospective edits [4.1]. Nightly pg_cron generation moves to Sprint 2.
- [x] Checkout blockers for required items + Exception Checkout with reason [4.2] (0011; apply to staging, then device test).
- [x] Mobile management: employees, workplaces, attendance review (Today overview), checklist setup (basic).
- [x] Dashboard with attendance analytics, filters, CSV export; employee "This month" summary; metric definitions in `docs/attendance-ui-analysis.md`.
- [x] Common-password floor in place of leaked-password protection (not on free plan), ADR-010.
- [x] UX pass: simpler employee home, grouped history, Super User Today overview on web and mobile (`docs/ux-plan.md`). Task-management UX criteria recorded for Sprint 2.
- **Demo 24 Dec** — SOW 10.2 rows: Access control, Employee onboarding, Workplaces, Attendance, Recurring checklist.

## Sprint 2 — Tasks and management operations (25-28 Dec)
- [ ] One-time + recurring tasks; one occurrence per employee per cycle; six statuses; status history [5.1-5.3].
- [ ] Carry-forward, Due Today, checkout blockers, designated blockers [5.4].
- [ ] Per-task reminders, overdue repeats, follow-up prompts, recipients, escalation, safeguards; in-app
      notifications; push via Expo + FCM (ADR-006, ADR-009) [5.5].
- [ ] Linked follow-up tasks [5.6].
- [ ] Daily reports + private attachments (bucket, policies, signed URLs, 5 × 10 MB, JPG/PNG/PDF) [6.1].
- [ ] Approvals: tasks, reports, corrections, checkout exceptions; Super User primary, Admin oversight [6.2].
- [ ] Monthly employee-wise report + reconciliation tests [7.2].
- [ ] Remaining management screens on web and mobile [7.1].
- **Demo 28 Dec (internal dry run)** — SOW 10.2 rows: Tasks, Reminders/follow-ups, Reports and files, Approvals
  and exceptions, Reporting, Security.

## 29 Dec — Demo to Arpan
Release-candidate APK and web on staging with realistic test data. Script follows SOW 12 summary: onboarding →
attendance (all four GPS outcomes) → checklist → tasks and reminders → daily report → approvals → monthly report.

## Sprint 3 — Stabilisation and release (30 Dec-2 Jan)
- [ ] Demo feedback fixes (scope changes go to change control [9.3]).
- [ ] Full regression: unit, integration, RLS on staging, Android devices; Supabase advisors clean.
- [ ] Client UAT on staging against all SOW 10.2 rows.
- [ ] Production Supabase project (owned by Atreya), migrations, Auth settings, secrets, cron jobs; EAS production
      APK; Netlify production.
- [ ] Handover: runbook, backup/restore, account ownership, support notes [11.3].

## If time runs short (cut order, agreed before cutting)
1. Mobile versions of rarely used management screens (monthly report, audit) → web only for the demo.
2. Escalation to management (keep assignee reminders).
3. Linked follow-up tasks (keep follow-up reminders).
Attendance, checklists, tasks, reports, approvals and security are never cut.

## Owner actions (free, no client data needed)
- Create Expo/EAS account and a Firebase project (Spark plan) for the FCM key (ADR-009) — by 24 Dec.
- Netlify site connected to the repo — by 19 Dec.
- Real employee names, numbers and workplaces can come later; staging uses clearly fake test data until then.

## Definition of done
The SOW 10.2 acceptance row passes on staging; RLS tests for new tables pass; loading/empty/error states; audit
history written; no secrets in clients; tested on an Android device; reviewed PR merged.
