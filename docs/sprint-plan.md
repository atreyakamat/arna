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
- [ ] Mobile on Expo Router with `(auth)`, `(employee)`, `(management)` groups (ADR-003).
- [ ] Supabase adapter for `Services`; contract tests run against both adapters.
- [ ] Edge Functions `provision-user`, `admin-user-ops` (deactivate, reset password, reset MFA); public sign-up off.
- [ ] Real TOTP MFA (web + mobile).
- [ ] Web map picker (Leaflet + OpenStreetMap); mobile "use current location".
- [ ] Netlify site for web (staging); first EAS internal APK.
- **Demo 19 Dec:** provision an employee on web → sign in on the APK with the temporary password → forced change;
  outsider phone cannot sign in; manager MFA.

## Sprint 1 — Foundation and attendance (20-24 Dec)
- [ ] Migration 0006 (ADR-007) with RLS policies and tests for every new table.
- [ ] `record_attendance` RPC: server time, geofence distance, one GPS retry, the four outcomes [3.2], late flag
      with shift snapshot [3.3], idempotency key, session rules (no double check-in).
- [ ] Mobile check-in/out: pick workplace (nearest in range pre-selected), GPS states, mandatory reasons.
- [ ] Corrections: employee request → Admin/Super User decision → history [3.4].
- [ ] Attendance history (employee) and review with filters (management, web + mobile) [3.5].
- [ ] Recurring checklist: items, shared templates, per-employee assignment, recurrence, pause/deactivate,
      daily generator, completion + history, prospective edits [4.1].
- [ ] Checkout blockers for required items + Exception Checkout with reason [4.2].
- [ ] Mobile management: employees, workplaces, schedules, attendance review, checklist setup.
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
