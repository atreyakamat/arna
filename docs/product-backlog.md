# Product backlog (Sprint 2 and later)

Owner: Atreya Kamat. Collected at the Sprint 1 review, 17 Dec 2026. Target: demo 29 Dec, deploy 3 Jan 2027.
Order is priority. "Needs answer" items are questions for Atreya before building.

## Sprint 1 review: where we are

Built and tested: attendance (check-in/out with GPS fence, flag-and-count, corrections with approval), checklists,
management notifications (in-app now, phone push once the Expo setup is done), web dashboard, phone app for
employees and management, security and exploit test suites, first workplace recorded (staging).

Still to confirm on the phone (Atreya): a real check-in inside and outside the fence, the in-app Activity list,
corrections, and the tab bar fix below. Push needs the Expo-built APK.

Found in review and fixed in Sprint 1: no start screen (Unmatched Route), blank screen after sign-in, APK ran on demo
data, new employees showed "missed days", a time-of-day dependent test, tab bar squashed under the Android system bar.

## Sprint 2 first: found in manual testing (17 Dec, Atreya)

Fix these before the other Sprint 2 items. Items marked "needs screenshot" are written down as reported; the exact
screen and steps are confirmed from the screenshots before any change is made.

M1. **Every employee has a different set of tasks.** Each person works in their own domain. Per-person repeat rule and
    target time on an assignment (falling back to the item's default), duty sets / copy duties from another person,
    assign one item to many people at once, one view of a person's full duty list on web and phone, and the People JSON
    import accepts a per-person rule. Existing rules stay: changes apply from the next day, past days keep their
    snapshot, required duties still block check-out.
M2. **New employee can check in on the first day, once, even though the schedule starts tomorrow or the shift
    time (for example 9 AM) has passed.** The check-in is allowed, counted and flagged with an automatic reason
    "New to the job". It happens only once per person (the first ever check-in); every later case follows the normal
    rules. Acceptance: add a person after the shift start, sign in as them, check in: allowed, flagged "New to the
    job", management sees the reason; a second late day is flagged late as usual. Needs a rule in the database
    (migration, shown to Atreya before it is applied) and tests for the once-only behaviour. Also check the existing
    Sprint 2 item 1 acceptance ("a new employee can check in the same day"), which conflicts with
    "schedules start tomorrow" today.
M3. **Error shown when completing something, then the app goes back to an earlier screen** (needs screenshot: which
    screen, which action, exact message; likely the checklist or check-out flow on the phone). Reproduce, fix, add a
    regression test so the error never shows and the user stays where they are.
M4. **Sunday is not shown in a view** (needs screenshot: which screen). The weekday order is Monday to Sunday; confirm
    Sunday appears everywhere work days or the week are listed (web schedules, phone person page, add person, weekly
    views) and add a test that every weekday control lists all seven days.
M5. **Wording on the work days and details screens is confusing** (needs screenshot): the screen mentions "work days"
    and "save details" in a way that is unclear. Decide one clear flow: what is saved by which button, and say
    "from tomorrow" where it applies.
M6. **Voice dictation compatibility** (requirement, not a feature): standard multiline text fields for reasons,
    remarks, comments, reports and instructions; unsent drafts survive navigation; no voice assistant, recording or
    speech backend. Details in the Sprint 2 notes (17 Dec); test on Android and desktop with Wispr Flow.

## Sprint 2 (must have)

1. **Add person on the phone, in one flow** (Super User and Admin). Name, phone, role (Admin only can pick role),
   workplace (preselected), work days (Mon to Sat default), shift, and a starting set of daily duties from the
   checklist. Temporary password shown once with Copy and Share. Acceptance: a new employee can check in the same day
   without any other setup.
2. **Person page on the phone.** Edit details (job title, department, code, joined on), workplaces, work days and shift,
   daily duties; reset password, deactivate and reactivate, Admin only: reset MFA. Everything editable later.
3. **One-time tasks with a deadline and follow-up.** Management gives a task to one or more employees: title, details,
   deadline, priority. Employee marks it done (note, optionally a photo). Shows overdue, due today, done. A follow-up
   reminder before and after the deadline, and management sees status per person. The task tables already exist in the
   database; needs the rules (RPCs and policies), screens on phone and web, and notifications.
4. **Notify management when an employee sends a correction request** (in-app and push, tap opens Requests), and tell
   the employee the decision. Requests keep approval (decided 17 Dec).
5. **Simpler phone UI.** Atreya: the UI is not simple enough. Fewer words, one main action per screen, bigger buttons,
   plain labels. Needs answer: which screens feel the most confusing (send screenshots), then a design pass.
6. **Check-out update.** Atreya mentioned an update at check-out. Needs answer: what should happen or show at
   check-out (checklist progress, a summary of the day, a note to management)?

## Sprint 2 (should have)

7. Nightly checklist generation (pg_cron; needs approval to install the extension) and reminders.
8. Alert when someone has not checked in by a set time (for example 09:15).
9. Notification quiet hours (no night-time pushes).
10. Reports and exports (CSV, printable summary) for the client.
11. Employees get notifications too: correction decided, new duty or task assigned.
12. Breached-password check before 3 Jan (Edge Function check, or the paid plan feature). Decide.

## Release and operations (Sprint 3)

13. Production Supabase project owned by Atreya: apply migrations, then a seed script (workplace Arna Luxury Living,
    a test employee). Seed only when Atreya says the whole app is ready.
14. First real run of the Android APK workflow (Expo token, Firebase file, FCM key), then the push test on two phones.
    Release signing key and how the APK is handed to staff.
15. Production web (Netlify) pointed at the production project; backups and basic monitoring.
16. Check that the phone session survives app restarts with MFA (secure storage has a small value limit on some devices).

## Decided, closed

- Location exceptions, late arrivals and early check-outs count as attendance, are flagged, reason kept, no approval.
- Correction requests keep approval.
- Dropped: walk-the-fence tool, phone-test tracker.


## Web vs phone parity (17 Dec, after Sprint 1)

| Operation | Web | Phone (management) |
| --- | --- | --- |
| Live "Today" board (tiles, who is in by department, live activity) | Yes | Yes (Overview) |
| Screens refresh by themselves (live feed + 30 s safety poll), no pull-down | Yes | Yes |
| Add person with work details, department, workplaces | Yes (workplaces: edit person) | Yes, one flow |
| Create a department while adding/editing | Yes | Yes |
| Person page: details, workplaces, work days, reset password, deactivate, reset 2-step | Yes (work days on Schedules) | Yes |
| Phone permissions asked up front, with a safe "no" | n/a | Yes (Set up your phone) |
| Workplaces: create/edit, geofence | Yes | Yes (More, Workplaces) |
| Checklists: create/assign | Yes | Yes (More, Checklists) |
| Shifts: create | Yes | Yes (More, Shifts) |
| Holidays and one-off schedule changes | Yes | Yes (More, Holidays and day changes) |
| Audit log | Yes | Yes (More, Audit log, latest 200) |
| Holiday CSV import (Admin only: check, then import) | Yes | No (web only) |
| Bulk people import from JSON (Admin only: check, then create; passwords shown once) | Yes | No (web only) |
| Insights (date range, CSV) | Yes | Reports tab (no CSV) |

Not verified: Realtime delivery on staging with a real signed-in session (needs a phone/browser session; the 30 s poll covers it
if the live connection is down).
