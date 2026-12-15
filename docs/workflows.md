# Core Workflows

## Employee onboarding
Management creates employee with +91 phone and temporary password → Auth/profile created → employee signs in → forced password change → management assigns workplaces, shift and checklist items.

## Attendance
Employee selects workplace → app obtains foreground GPS → one retry if needed → evaluate geofence → save verified/unverified/exception event → evaluate late grace period and checkout blockers → management reviews flagged events.

## Checklist
Server generates due occurrences idempotently → employee sees assigned items → marks complete → timestamp/actor saved → checkout checks required daily items.

## Tasks
Management creates one-time or recurring task → assigns one or more employees → recurrence process creates dated occurrences → employee updates status/submits → designated reviewer approves or requests changes → all events retained → management may create follow-up or close/cancel.

## Daily report
Employee submits work summary and optional issues/remarks → uploads up to five permitted files → management views authorized report → monthly report aggregates task occurrences.

## Checkout blockers
- Required incomplete daily checklist items: block normal checkout.
- Incomplete task due today: block normal checkout; exception with reason.
- Future deadline: no block.
- Previous-day overdue: no automatic block.
- No-deadline task: no block.
