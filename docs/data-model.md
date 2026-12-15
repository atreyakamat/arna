# Data Model

The SQL migration creates a starting set of tables:
- `profiles`: Auth-linked users and roles.
- `workplaces`, `employee_workplaces`: geofenced sites and assignments.
- `attendance_events`, `attendance_corrections`: immutable attendance and correction workflow.
- `checklist_templates`, `checklist_assignments`, `checklist_occurrences`: recurring checklist definitions and dated employee items.
- `tasks`, `task_assignees`, `task_occurrences`, `task_occurrence_assignees`, `task_events`: task definitions, assignments, dated instances and history.
- `daily_reports`, `report_attachments`: daily work reports and private file metadata.
- `notification_rules`, `notifications`: reminder configuration and delivery records.
- `audit_logs`: privileged action history.

The migration enables RLS but deliberately does not add permissive policies. Write and test role-aware policies before using the schema from clients. Confirm shared checklist scope, recurrence semantics, overnight shifts and notification rules before production.
