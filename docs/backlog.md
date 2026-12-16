# Backlog (aligned to SOW 9.2)

Today: 16 Dec 2026. Target deployment: 3 Jan 2027.

## SOW Sprint 0 — Discovery and prototype (15-21 Dec) — done early
- [x] Monorepo, CI, web + Expo scaffolds, shared package, lint/test/typecheck.
- [x] Schema baseline, RLS on every table, security helpers; applied to staging Supabase; RLS suite passes there.
- [x] Working prototype on in-memory backend: sign-in, forced password change, MFA flow, employees, workplaces,
      shifts, weekly patterns, holidays, overrides, audit log (web); sign-in, today, workplaces, employees (mobile).
- [x] Architecture re-reviewed against SOW v1.1 (this change).
- [ ] Client review of prototype and SOW; client inputs (see decisions file).

## SOW Sprint 1 — Foundation and attendance (22-27 Dec)
- [ ] Package split (ADR-005), Expo Router (ADR-003). *(can start before 22 Dec)*
- [ ] Supabase adapter for `Services`; Auth phone + password (ADR-002); `provision-user`, `admin-user-ops`.
- [ ] Real TOTP MFA on web and mobile.
- [ ] Map picker on web; current-location capture on mobile.
- [ ] Migration 0006 (ADR-007) with policies and tests.
- [ ] `record_attendance` RPC: geofence, one retry, four outcomes, late flag, idempotency.
- [ ] Corrections: request, review, history. Attendance history + management filters.
- [ ] Recurring checklist: items, shared templates, assignment, generator, completion, history.
- [ ] Checkout blockers for checklist items + exception checkout.
- [ ] Mobile management screens: employees, workplaces, schedules, attendance review, checklist setup.
- [ ] Demo to Arpan on staging.

## SOW Sprint 2 — Tasks and management operations (28-30 Dec)
- [ ] One-time + recurring tasks, per-employee occurrences, six statuses, carry-forward, Due Today blockers.
- [ ] Per-task reminders, overdue repeats, follow-up prompts, escalation, safeguards; push tokens; `send-push`.
- [ ] Linked follow-up tasks.
- [ ] Daily reports + private attachments (bucket + policies + signed URLs).
- [ ] Approvals (tasks, reports, corrections, checkout exceptions).
- [ ] Monthly report + reconciliation tests.
- [ ] Remaining management screens on web and mobile.

## SOW Sprint 3 — Stabilisation and release (31 Dec-2 Jan)
- [ ] Full RLS/integration/device regression; Supabase advisors clean.
- [ ] Client UAT on staging against SOW 10.2; fixes.
- [ ] Production Supabase project, migrations, secrets; EAS production build; Netlify production.
- [ ] Handover: runbook, backup/restore, account ownership, support notes [11.3].

## Target deployment — 3 Jan 2027

## Later / change requests (not in first release)
iOS, offline capture, background location, overnight shifts, SMS/WhatsApp/email notifications, public store
publication, payroll, ratings, biometrics, AI/voice task creation.

## Definition of done
SOW acceptance test for the area passes on staging; RLS tests for new tables pass; loading/empty/error states;
audit history written; no secrets in clients; Android device check; reviewed PR merged.
