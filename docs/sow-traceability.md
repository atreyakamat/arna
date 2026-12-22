# SOW traceability (status on 16 Dec 2026)

Done = built and tested against the live database rules. Partial = UI/service built on the in-memory backend, or only
the database side exists. Not started = nothing yet. "Sprint" = SOW cycle that delivers it.

| SOW | Requirement | Status | Where / what is missing | Sprint |
|---|---|---|---|---|
| 1.2 | Roles; employees mobile-only, enforced by backend | Partial | RLS + aal2 live; web blocks employees; mobile management screens incomplete | 1 |
| 2.1 | Create/edit/deactivate employees, +91, workplaces, schedules, no user cap | Partial | Web + mobile UI on mock; needs `provision-user` Edge Function + adapter | 1 |
| 2.2 | Unique temp password, forced change, never stored | Partial | Flow + tests on mock; Edge Function + Auth pending (ADR-002) | 1 |
| 2.3 | +91 normalisation | Done | `normalisePhone`, DB check, ambiguous-input tests | 0 |
| 2.4 | Workplaces: map or coordinates, radius default 200, multi-assign | Partial | Coordinates + radius done; map picker missing (ADR-008) | 1 |
| 3.1 | Foreground check-in/out with server timestamp, accuracy, verification | Done (S1), device test pending | `record_attendance` RPC + tests (0009); mobile check-in screen | 1 |
| 3.2 | Four GPS outcomes, one retry, mandatory reason | Done (S1), device test pending | Outcomes + reason enforced in the RPC; one retry + reason prompt in the app | 1 |
| 3.3 | Shifts, weekly offs, holidays, overrides, 10-min grace, IST | Done | Live DB + UI + tests; late flag with shift snapshot in 0009 | 0-1 |
| 3.4 | Correction requests, review, traceable history | Done (S1) | 0010 RPCs + RLS tests; mobile request form; web + mobile decision inbox | 1 |
| 3.5 | Attendance history and management filters | Done (S1) | Employee History tab; web Attendance page with filters + review; mobile review | 1 |
| 4.1 | Employee-specific recurring checklist, shared templates, recurrence, prospective edits | Done in code; 0011 pending on staging | 0011, `ChecklistService`, web Checklists page, mobile Today checklist | 1 |
| 4.2 | Required items block checkout; exception checkout with reason | Done in code; 0011 pending on staging; device test pending | `record_attendance` (55006), `checkout_exceptions`, mobile blocked prompt, web Early check-outs | 1 |
| 5.1-5.3 | One-time and recurring tasks, per-employee occurrences, six statuses | Not started | Data model fix in 0006 (ADR-007) | 2 |
| 5.4 | Carry-forward and Due Today checkout rules | Not started | `checkout_blockers` | 2 |
| 5.5 | Per-task reminders, overdue repeats, follow-up, escalation, safeguards; in-app + Android push | Not started | ADR-006 | 2 |
| 5.6 | Linked follow-up tasks | Not started | `tasks.parent_task_id` | 2 |
| 6.1 | Daily reports, ≤5 files, 10 MB, JPG/PNG/PDF, private storage | Partial | Limits in schema + Zod; bucket, policies, UI missing | 2 |
| 6.2 | Approvals: Super User primary, Admin oversight, comments, notifications | Not started | `approval_requests/history` | 2 |
| 7.1 | Management dashboard on web and mobile | Partial | Web: employees, workplaces, schedules, audit. Mobile: employees, workplaces | 1-2 |
| 7.2 | Monthly report metrics | Not started | `monthly_report()` + reconciliation tests | 2 |
| 8.1 | Stack | Done | Matches; mobile navigation → Expo Router (ADR-003); host Cloudflare Workers (moved from Netlify 21 Dec) | 0 |
| 8.2 | Monorepo layout incl. validation and business-logic packages | Partial | Split per ADR-005 | 1 |
| 8.3 | Entity list | Partial | ADR-007 | 1-2 |
| 8.4 | Security list (RLS incl. storage, no service key in clients, MFA, no background GPS, audit) | Partial | DB done and tested on staging; storage policies, real MFA pending | 1-2 |
| 9 | Agile cadence, demos, daily updates | Ongoing | Draft PRs per increment; demo script per sprint | all |
| 10.2 | Acceptance on staging | Not started | Staging = current Supabase project | 3 |
| 11.1 | Client inputs | Waiting | See `decisions-and-open-items.md` | 0 |

## Change request, 19 Dec 2026: pay and task types (not in SOW v1.1)

Asked for by Atreya on 19 Dec 2026. The SOW says monthly reports are "not automatic employee ratings, salary calculations, or
payroll decisions" and `product-scope.md` lists payroll as out of scope unless separately agreed, so Arpan needs to OK this
in writing before it goes live. Plan: "Arna: salary, penalties and task types plan" (Claude Doc).

| Area | What | Where |
|---|---|---|
| Task types | Daily (recurring checklist), As required (sent by a manager for today), One-time (tasks and follow-ups), Monthly (deadline day; reminders once a day from 7 days before; can be ticked early; a due day off moves to the last working day before) | 0041, `ChecklistService.sendAsRequired/myUpcoming/completeEarly`, web Checklists, mobile Today checklist |
| Hourly rate | Per employee, with a start date; history kept; a change mid-month splits the month | 0042 `pay_rates`, web Pay > Hourly rates |
| Salary | Paid hours (check-in to check-out, to the minute; open check-ins count 0; approved corrections win) × rate + incentives − penalties; draft per month; Finalise freezes a finished month; Reopen needs a reason; CSV and PDF statements | 0042 `salary_draft`, `finalise_salary_month`, web Pay > Salary, mobile My pay |
| Penalties and incentives | One company amount (₹200; Admin can change it for new ones). Penalty: employee accepts or disputes; another manager settles a dispute. Incentive counts at once. Nothing is deleted; cancel needs a note | 0042 `pay_adjustments`, web Pay > Penalties and incentives, mobile My pay |
