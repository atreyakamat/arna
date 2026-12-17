# UX plan: easy to use, easy to read

Goal (from the product owner, 17 Dec): the app should be simple for employees and instantly readable for the Super User, for attendance now and for tasks next.

## Principles
1. **One screen, one job.** Employee home = "am I checked in, what is left to do today". Nothing else competes with the check-in button.
2. **Answers before records.** Show the summary first (hours today, on time, 2 items left), the raw punches second.
3. **Colour never works alone.** Every status has a word and a colour (Working, Late, Not in yet, Day off).
4. **Big targets, plain words.** Check-in button is full width and 56 px tall; checklist rows are at least 48 px; no jargon ("Forgot to check in or out?" instead of "Request correction").
5. **Management sees exceptions, not everything.** The Super User opens to counts and a short list of people who need attention first.
6. **Safe by default.** Anything a person can undo is undoable; anything final says so.

## Done in Sprint 1
| Area | Change |
|---|---|
| Employee home | Status badge (Checked in / Checked out / Not checked in), hours today, first-in time, green Check in / red Check out button, location progress text |
| Checklist | Progress bar, plain "X items left before you can check out", big tick targets |
| Blocked check-out | Clear list of what is left, one clear alternative (exception with reason) |
| Employee history | One card per day: Today / Yesterday / Mon 14 Dec, hours worked, On time / Late / Manager will review, punches as a timeline, friendly request status |
| Super User, web | Attendance opens on **Today**: Working now, Not in yet, Late, Exceptions to review, Correction requests; one row per employee sorted by who needs attention first; shortcut buttons to review or decide |
| Super User, mobile | Same Today tiles and list at the top of Attendance; Checklists tab with assignment switches |
| Logic | `summarizeDay`, `formatDuration`, `dayLabel`, `groupByDate`, `loadTeamToday` (unit tested, shared by web and mobile) |

## Working-day rule (confirmed by the product owner)
Monday to Saturday are working days, Sunday is off. Checklists and "Not in yet" follow the schedule, so they never appear on Sundays or holidays. Anyone who works on a day off is shown by what they did.

## Sprint 2 acceptance criteria for task management (SOW section 5)
- Employee "My tasks" is a single list grouped Today / Overdue / Later, each row shows title, due time, and one primary action (Start, Done, Add proof). Maximum two taps to complete a simple task.
- Overdue and approval-pending states have text labels, not colour only.
- Super User task board: counts (Open, Overdue, Waiting for approval) first, then a list sorted by what needs a decision; approve or reject from the list without opening each task.
- Same empty-state, loading and error patterns as Sprint 1 screens; same Badge/StatTile/ProgressBar components.
- Every list screen has a test for its empty state and its busiest state.

## Checks to run with real users (before the demo on 29 Dec)
1. Hand the phone to an employee with no instructions: can they check in within 20 seconds?
2. Ask the Super User: "who has not come in yet?" Time to answer under 10 seconds.
3. Ask an employee to find yesterday's hours and to report a missed check-out.
4. Text size at the largest system setting: no cut-off text on Today and History.
