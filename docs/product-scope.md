# Product Scope — First Release

> Superseded where it differs by the SOW v1.1 and `architecture.md` v2; see `sow-traceability.md`.

## Roles and platforms
| Role | Web | Mobile |
|---|---|---|
| Admin | Yes | Yes |
| Super User | Yes | Yes |
| Employee | No | Yes |

Admin has overall configuration/access. Super User handles operations and approvals. Arpan Gupta is primary operational approver; Admin can review approval records.

## Authentication
- +91 phone number and password.
- Management MFA; TOTP preferred.
- Management creates employees with temporary/default password.
- Employee must change password on first login.
- Enforce +91 phone validation.

## Workplaces and attendance
- Management configures workplaces, coordinates and geofence radius. Default 200m; configurable.
- Employees may be assigned multiple workplaces.
- Foreground GPS only at check-in/check-out; no continuous background tracking.
- One GPS retry before fallback.
- Inside geofence: Verified.
- GPS unavailable: allow Unverified attendance and flag management review.
- Outside geofence: allow exception with mandatory reason and flag review.
- Permission denied: controlled exception with mandatory reason and flag review.
- Apply the same verification policy to check-in and check-out.
- Preserve actual timestamps, coordinates when available, accuracy and verification outcome.
- 10-minute grace period: 09:10 is on time for a 09:00 shift; after 09:10 is late.
- Missed attendance correction requires employee request and management decision; preserve original record and audit trail.
- Support shifts, employee schedules, weekly offs, holidays and special dates.

## Recurring checklist
- Recurring item checklist; no fixed six-item limit.
- Management configures shared and employee-specific recurring items.
- Each item has recurrence/frequency, assignment, optional target time and required/optional setting.
- Employees mark completion; save timestamp and actor.
- Generate dated occurrences; template edits must not rewrite history.
- Normal checkout is blocked if required daily checklist items remain incomplete. Exception path needs final confirmation.

## Tasks
- One-time ticket tasks and recurring tasks: daily, selected weekdays, weekly, monthly.
- Multiple assignees.
- Title, description, priority, optional deadline, instructions, approval requirement, reminders/follow-ups.
- Statuses (SOW 5.3): Open, In Progress, Submitted for Approval, Completed, Rejected / Changes Requested, Closed by Management.
- Track assignment, status history, comments, completion time and approvals.
- No-deadline tasks carry forward and never block checkout.
- Same-day deadline task blocks normal checkout if incomplete; exception checkout with reason.
- Future-deadline tasks do not block today's checkout.
- Previous-day overdue tasks do not automatically block checkout.
- Only designated tasks require approval.
- Management can create linked follow-up tasks and close/cancel tasks.
- Canceled tasks are reported separately, not as completed.
- Initial notification channels proposed: in-app and push; confirm exact timing/provider.

## Reports
- Daily work summary required; issues/blockers and remarks optional.
- Up to 5 JPG/JPEG/PNG/PDF files per report, max 10 MB each.
- Private Supabase Storage with permission-controlled access.
- Monthly employee report: assigned, completed on time, delayed, pending/open.
- No-deadline tasks are not delayed; recurring tasks count as individual occurrences.
- Management-cancelled tasks reported separately.

## Excluded from first release
Payroll, biometric attendance, continuous background GPS, voice AI task creation, advanced performance scoring/analytics, and public app-store listing unless separately agreed.
