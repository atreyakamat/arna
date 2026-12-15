# Development Backlog

## Sprint 0 — Foundation
- [ ] Private monorepo, branch protection, CI.
- [ ] React/Vite web and Expo mobile scaffolds.
- [ ] Shared TypeScript package and lint/test scripts.
- [ ] Development Supabase project and initial migration.
- [ ] RLS policy plan and environment validation.

## Sprint 1 — Identity and setup
- [ ] Profiles, roles, phone/password auth.
- [ ] First-login password change and management MFA.
- [ ] Role-based navigation on web and mobile.
- [ ] Employee management.
- [ ] Workplace setup and employee-workplace assignment.
- [ ] Shifts and employee schedules.

## Sprint 2 — Attendance
- [ ] Foreground GPS and one retry.
- [ ] Geofence evaluation and exception reason.
- [ ] Check-in/out session rules and idempotency.
- [ ] 10-minute grace period.
- [ ] Checkout blocker evaluation.
- [ ] Management exception review and correction workflow.

## Sprint 3 — Checklists
- [ ] Shared and employee-specific recurring templates.
- [ ] Recurrence generator and dated occurrences.
- [ ] Employee checklist UI and completion audit.
- [ ] Required-item checkout blocking.
- [ ] Historical template version protection.

## Sprint 4 — Tasks
- [ ] One-time tasks and multiple assignees.
- [ ] Daily/selected weekday/weekly/monthly recurrence.
- [ ] Occurrence generator and task event history.
- [ ] Approval workflow, comments and follow-up tasks.
- [ ] Per-task reminders and notification settings.
- [ ] Same-day deadline checkout blocker.

## Sprint 5 — Reports and release
- [ ] Daily reports and private attachments.
- [ ] Monthly employee-wise reporting.
- [ ] RLS, integration, device and regression tests.
- [ ] Arpan/employee UAT.
- [ ] Android private APK/managed testing distribution.
- [ ] Backup/restore, deployment and handover docs.

## Definition of Done
Acceptance criteria pass; RLS tests pass; loading/empty/error states exist; audit history is saved; no client secrets; Android testing completed; reviewed PR merged.
