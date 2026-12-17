# Attendance UI analysis (employee, Super User, Admin)

Method: a heuristic review of the shipped screens against the user's goals, plus the numbers the dashboard now produces. Not yet checked on a real phone; the device script in `docs/sprint-1-test-strategy.md` section 4 and the checks at the end of this page confirm it.

## 1. What each person needs to answer in under 10 seconds
| Person | Question | Where the answer is now | Verdict |
|---|---|---|---|
| Employee | Am I checked in? How long today? | Today screen: status badge, hours today, first-in time | Direct |
| Employee | Did I get marked late? Why? | Today shows "Late"; History shows On time / Late per day | Direct, reason for lateness is the shift start plus grace and is not spelled out (open item) |
| Employee | How am I doing this month? | History: "This month" card with days attended, on-time %, missed days, average day | New today |
| Employee | I forgot to check out | History: "Forgot to check in or out?" | Direct |
| Super User | Who is not in yet? | Dashboard shows range stats; Attendance > Today lists who is not in yet, sorted first | Direct |
| Super User | Who is often late or absent this month? | Dashboard: Needs attention, sortable table, filters | New today |
| Super User | What needs my decision? | Attendance > Today shortcut buttons (exceptions, corrections), Checklists > Early check-outs | Direct, but three places; a single "Inbox" count in the navigation is the next step |
| Admin | Export for payroll | Dashboard: Download CSV (formula-safe) | New today |

## 2. Findings and what was done
| # | Finding | Severity | Action |
|---|---|---|---|
| 1 | Raw event lists made people add up hours themselves | High | Day cards with hours and badges; dashboard totals |
| 2 | Status relied on colour in places | Medium | Every badge and tile carries text; chart has per-bar text equivalents |
| 3 | Management landed on Employees, not on "how is attendance going" | Medium | Dashboard is now the landing page |
| 4 | Filters were only on the raw records table | Medium | Dashboard filters: presets, date range, employee, workplace, problems-only; filters live in the URL so a view can be bookmarked or shared |
| 5 | "Absent" had no definition, so numbers could not be trusted | High | Defined below and tested |
| 6 | Free-plan password protection gap | Medium | ADR-010 |
| 7 | Late reason not shown to employee | Low | Open: show "Shift starts 09:00, grace until 09:10" on a late day |
| 8 | Management needs to open three screens for decisions | Medium | Open: one inbox count |

## 3. Metric definitions (what the numbers mean)
- **Scheduled day**: the employee's schedule says working (override first, then holiday, then weekly). Sunday off is only the default; anyone can be scheduled on Sunday.
- **Present**: scheduled and at least one check-in.
- **Absent**: scheduled, the day is over, no check-in. Today with no check-in yet is **pending**, never absent.
- **Extra**: checked in on a day they were not scheduled. Hours count, attendance rate does not.
- **Late**: the first check-in of the day was after shift start plus grace (set by the server when the punch was recorded).
- **Attendance %** = present / scheduled days that are over or have a punch. **On time %** = (present - late) / present.
- **Exceptions to review**: punches outside the area or without GPS that nobody has marked reviewed yet.
- Ranges are limited to 92 days; data is read in 7-day chunks so a large team stays under the API's 1000-row page limit.

## 4. Known limits
- No corrections-aware "who forgot to check out" yet: an open check-in from a past day appears as present with 0 hours.
- One shift per day. Split shifts and overnight shifts are out of scope for v1.
- Leave and approved absences do not exist until Sprint 2, so planned leave shows as absent.
- With more than about 60 employees the table needs paging.

## 5. Checks with real users (add to the 29 Dec demo prep)
1. Super User: "Who was late most this week?" under 15 seconds from the Dashboard.
2. Employee: "How many days did you miss this month?" under 10 seconds.
3. Admin: export last month and open it in Excel without warnings.

## Close-out, 17 Dec 2026: Stitch direction applied

Source: the Stitch "Workforce Management System" export (17 HTML screens). Taken from it:
- Tokens: indigo primary `#3949AB`, teal for management identity, status colours with soft backgrounds
  (green / amber / red), monospaced times and distances, 20 px rounded cards, pill buttons, icon tab bar.
- Employee home: greeting, status badge, "On time until 09:10", shift box, one big check-in button,
  checklist progress, coming week. Workplace choice as radio cards.
- Management mobile: Overview (one "waiting for your decision" banner + tiles + who is in),
  Approvals (segmented: Location / Corrections / Left early, Reject + Approve with a note), Reports (same
  numbers and filters as the web Dashboard), Team, More.

Left out on purpose (no meaning in the product, or not attendance):
- The "Foreground GPS Verification State" chip row (Verified / Acquiring / ...): that was a design-state
  switcher, not something a user chooses. The app shows the real outcome after the punch instead.
- Raw coordinates on the employee screen: replaced by "48 m from Shop · GPS ±12 m".
- Tasks, daily reports, notifications, dark-mode toggle: later sprints.

Copy rewritten so every label says what it means: "Exception: outside area" -> "Outside work area";
"To review / exception days" -> "GPS not confirmed / days with a location exception"; "Mark reviewed" ->
"Accept reason"; "Late" now explains itself ("Shift starts 09:00; check-in was allowed until 09:10.").

New behaviour: early check-outs (left with required checklist items open) can now be accepted or rejected
(migration 0013, `decide_checkout_exception`), and one "waiting for your decision" count drives the web nav
badge, the web Today tile, the mobile Overview banner and the Approvals tab badge (`loadReviewQueue`).

## Decision 17 Dec 2026 (owner): flag and count, do not approve

- Outside the work area, location not confirmed, late, and left early with required checklist items open:
  the record **counts**, the employee's reason is kept, and it is **flagged** for management and the client.
  Nobody approves it. Web: Attendance → Flagged (date range, employee, CSV). Mobile: Activity → Flagged.
- Correction requests still need approval, because approving adds a corrected time to the record.
- Management is notified of every check-in and check-out (in-app Activity list + phone push, migration 0014,
  Edge Function `push-dispatch`; setup in `docs/push-setup.md`).
- 0013 (`decide_checkout_exception`) and `review_attendance` stay in the database but the UI no longer uses
  them; nothing depends on their status.
