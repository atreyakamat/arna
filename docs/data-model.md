# Data model (v2, aligned to SOW 8.3)

All timestamps are `timestamptz` (UTC), shown in Asia/Kolkata. Dates that mean "a working day" are `date` in IST.
Every table has RLS. History tables are append-only.

## Live (migrations 0001-0005, applied to staging)
| SOW entity group [8.3] | Tables | Notes |
|---|---|---|
| profiles / employees | `profiles` | +91 check, role, `must_change_password`, `is_active`. Written only by Edge Functions. |
| workplaces / employee_workplaces | `workplaces`, `employee_workplaces` | Radius 1-1000 m, default 200. |
| shifts / employee_schedules | `shifts`, `employee_schedules`, `holidays`, `schedule_overrides` | No overlap (exclusion constraint); changes from tomorrow only; history never rewritten. |
| attendance_events / attendance_corrections | same names | Attendance immutable except review fields; idempotency per employee. |
| audit_events | `audit_logs` (renamed to `audit_events` in 0006) | Append-only even for superuser. |

## Planned in migration 0006 (ADR-007)
| SOW entity group | Tables | Key columns and rules |
|---|---|---|
| attendance (additions) | `attendance_events` + columns | `is_late`, `shift_id_snapshot`, `scheduled_start_at` (snapshot, so later schedule edits do not change history). `occurred_at` set by the server only. |
| recurring_checklist_items / checklist_assignments | `checklist_items` (renamed from `checklist_templates`), `checklist_assignments` | Item: title, instructions, recurrence (daily / weekdays[] / weekly(day) / monthly(day)), target_time, is_required, status active/paused/inactive, version. Shared template = one item assigned to many employees; employee-specific = assigned to one. No count limit [4.1]. |
| checklist_occurrences / checklist_completions | `checklist_occurrences`, `checklist_completions` | Occurrence per employee per due date with snapshots; completions table keeps every complete/undo with actor and time. |
| tasks / task_assignments | `tasks`, `task_assignments` | Title, description/instructions, priority, `due_at` (one-time), `requires_approval`, `is_checkout_blocker`, `parent_task_id` (linked follow-up task [5.6]). |
| recurring_task_rules / task_occurrences | `recurring_task_rules`, `task_occurrences` | **One occurrence per cycle per assigned employee** [5.2], with its own status, `due_at`, `completed_at`. Unique (task_id, employee_id, cycle_date). One-time tasks get one occurrence per assignee. |
| task status history | `task_events` | Every transition with actor, from/to, comment. |
| task_reminder_rules / task_followups / notifications | `task_reminder_rules`, `task_followups`, `notifications`, `push_tokens` | Typed rule rows (offset before/at/after due, overdue repeat interval + max count, follow-up prompt, recipients assignee/management/both, escalation after N minutes). Recurring rules are copied to each occurrence at generation [5.5]. `notifications` records channel, status (queued/sent/failed/read) and outcome. |
| daily_reports / report_attachments | same names | One report per employee per day; ≤5 attachments, JPG/PNG/PDF, ≤10 MB; storage path keyed by employee. |
| approval_requests / approval_history | same names | `subject_type` (task_occurrence, daily_report, attendance_correction, checkout_exception), status, assigned approver role; history rows for submit/approve/reject/request-changes/comment [6.2]. |
| checkout_exceptions | `checkout_exceptions` | Attendance event, mandatory reason, snapshot of blocking checklist items and tasks, review status [4.2, 5.4]. |

## Status values
- Task occurrence [5.3]: `open`, `in_progress`, `submitted_for_approval`, `completed`, `changes_requested`,
  `closed_by_management`. (`cancelled` is folded into `closed_by_management`.)
- Attendance verification [3.2]: `verified`, `unverified_gps_unavailable`, `permission_denied` (both shown as
  Unverified), `outside_geofence` (Exception), `manual_correction`.
- Approval: `pending`, `approved`, `rejected`, `changes_requested`.

## Monthly report definitions [7.2]
Per employee, per IST calendar month, counted per occurrence:
- Assigned: occurrences whose cycle date (or assignment date for one-time) falls in the month.
- Completed on time: `completed_at <= due_at`.
- Delayed: `completed_at > due_at`; no `due_at` means never delayed.
- Pending/Open: not completed and not closed at the month cut-off.
- Closed by management: shown separately, not counted as completed.
