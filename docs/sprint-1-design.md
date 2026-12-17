# Sprint 1 design review: attendance and checklists

## 1. Requirements
Functional (SOW 3.1 to 3.5, 4.1, 4.2): GPS check-in/out with geofence and reasons; late flag with grace; history; correction requests with approval; management review of exceptions; per-employee recurring checklists; required items block check-out unless an exception reason is given.

Non-functional and constraints:
- Truth lives on the server; the phone only gathers a location fix. Records are append-only.
- Roughly 20 to 50 employees, a few punches and a few checklist items per person per day.
- Zero extra cost: Supabase free tier, no paid services. Online-only punches with safe retry.
- IST everywhere, no overnight shifts. One developer, 3 Jan production date.

## 2. High-level design
```
Phone (Expo)                 Supabase
 Check-in screen ──GPS fix──► RPC record_attendance ──► attendance_events (append-only)
 Today checklist ───────────► RPC my_checklist / complete_checklist_item
                              (all rules, distances, late flag, blockers computed in SQL)
Web (manager) ─────────────► RPC save_checklist_item / set_checklist_assignment /
                              ensure_checklist_day / decide_correction / review_attendance
                              RLS: reads only; no direct writes on any of these tables
```
Data flow for a check-out: phone sends location + a per-tap idempotency key → function takes a per-employee lock → checks session state (today's events only) → computes distance and outcome → generates today's checklist if needed → blocks with errcode 55006 and the item list, or inserts the event (and an exception row when a reason was given).

## 3. Deep dive
Data model (all in `public`): `attendance_events` (immutable; `seq` identity for ordering; snapshots of shift start/end/grace), `attendance_corrections` (one pending per event or per missed punch; decided rows immutable), `checklist_items` (versioned), `checklist_assignments` (one active per item and employee), `checklist_occurrences` (snapshot of title, required, target time; unique per assignment and date), `checklist_completions` (complete/undo/waive history, immutable), `checkout_exceptions` (one per check-out event).

API: RPCs are the only write path. Errors use fixed codes: 42501 forbidden, 22023 invalid, 23505 duplicate, 23514 missing reason, 55000 not allowed now, 55006 checklist blocked, P0002 not found. The service layer maps these to `ServiceError` codes and keeps the plain-language message.

Error handling and retry: a retry with the same key returns the original record. The mobile screen keeps the key until success or cancel, so a flaky network can never create two punches.

Caching/queues: none needed. No push or background work in Sprint 1.

## 4. Scale and reliability
Load estimate (50 employees): about 200 punches and 500 checklist rows a day, well under 1 000 writes a day. A year is about 250 000 rows, trivial for Postgres. Indexes needed later: the 29 unindexed foreign keys flagged by the advisor, starting with `attendance_events(employee_id, ist_date)` and `checklist_occurrences(employee_id, scheduled_date)` before reports in Sprint 2.

Failure modes:
| Failure | Effect | Handling |
|---|---|---|
| No network | Punch refused, nothing stored | Clear message; safe retry later (known limitation, agreed: online only) |
| GPS off/denied/poor | Cannot verify | Reason required, record flagged for review |
| Double tap / retry | Would duplicate | Idempotency key + per-employee lock |
| Nobody opens the app on a working day | No checklist rows for that day | Generated lazily on app open and on check-out; management can generate any of the last 31 days. Nightly generation planned (below) |
| Item edited mid-day | History would change | Occurrences snapshot; edits apply to the next generated day |
| Supabase free project pauses after inactivity | App down | Keep-alive via the nightly job; production project on a paid tier is the client's decision |

Monitoring: Supabase advisors and logs reviewed at each sprint close; add an alert for repeated 55006/42501 spikes only if abuse is seen.

## 5. Nightly generation (planned for Sprint 2)
`pg_cron` is available on the project but not installed. Plan: install the extension, schedule 00:05 IST daily to call `generate_checklist_occurrences` for every active employee for the new day, and a 21:00 IST reminder job reading pending required items (feeds Expo push). It is idempotent, so the lazy path and the nightly path can both run safely. Needs the user's approval to install the extension on staging and later on the production project.

## 6. Trade-offs
| Decision | Gain | Cost |
|---|---|---|
| Rules in SQL RPCs, not in the app | One source of truth, cannot be bypassed by a modified app, tested in one place | Rules exist twice (SQL and the in-memory adapter); parity tests keep them aligned |
| Append-only records and correction events | Full audit trail | More rows, reports must read the latest correction |
| Lazy generation first, cron later | Ships now, no extension needed | Past days with nobody opening the app need the manual "Generate this day" until cron lands |
| Checklists only on scheduled working days | Fewer false blockers | Items for non-working days need a product decision (ask Arpan at the demo) |
| Exception check-out with reason, no approval blocking | Employee is never stuck at the door | Manager sees it after the fact; approve/reject flow is Sprint 2 |
| Online only | Simple, no sync conflicts | Employees in dead zones cannot punch; reason-based correction covers it |
| Service role never on devices | Secrets stay safe | Account creation only via the server function |

## 7. What to revisit as the system grows
- Offline queue with client timestamps (needs server-side skew checks).
- Partition or archive `attendance_events` past roughly 2 million rows.
- Replace lazy generation fully with cron; add the missing indexes before reports.
- Exception approvals, reminders and reports (Sprint 2).
- Per-workplace time zones if the client leaves Goa.
