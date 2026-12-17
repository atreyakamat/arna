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
