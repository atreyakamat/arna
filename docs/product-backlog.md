# Product backlog (Sprint 2 and later)

# Sprint 2 summary (18 Dec 2026)

Status: Sprint 1 closed. Sprint 2 is **planned, not started**. Atreya's manual test results drive the order.

## Order of work

1. **Fix first (manual-test findings M1 to M22).** Grouped:
   - Rules: M2 new-employee first check-in (flag "New to the job", once), M1 per-person task sets, M20 leave (scope check).
   - Dates and phone numbers: M7 calendar pickers and 30-day joining rule, M8 fixed +91 and tolerant typing.
   - Account: M9 change and forgot password, M10 password needs a number.
   - Phone behaviour: M11 permission re-check, M12 setup screen, M13 "duties start tomorrow" message, M3 error and screen reverting.
   - Screens: M14 live indicator at every width, M15 shift edit/delete and holiday edit, M16 export, M17 import role check, M18 Sunday verify, M19 inline workplace/shift creation, M21 person-page save buttons.
   - M6 voice dictation compatibility, M22 staging cleanup.
2. **Original Sprint 2 must-haves** (below): one-time tasks with deadlines, correction-request notifications, simpler phone UI, check-out update.
3. **Then should-haves**, then Sprint 3 release items.

## Decisions Atreya must make before the related work starts

| # | Decision | Blocks |
| --- | --- | --- |
| 1 | Password reset: manager-issued only plus a "forgot password" instruction screen now, or email reset through Supabase Auth (needs an email field and an email sender) | M9 |
| 2 | Does the 30-day joining-date limit apply to new accounts only, with an Admin override for older staff | M7 |
| 3 | Is leave in the SOW, or a change request | M20 |
| 4 | OK to delete test data on staging (department "asdasd", workplace "New", shift "Asdasdas", item with a stray quote, test employees) | M22 |
| 5 | Export problem: which export, which range, what was wrong | M16 |
| 6 | Screenshots for anything still unclear; confirm which role and APK build testers used | M12, M17, M18 |
| 7 | Super User may create departments on the phone: **yes (decided 17 Dec)** | done |

## Audit still to do (before or at the start of Sprint 2)

Atreya expects more changes remain. A second full audit is planned, covering: every screen at phone width, every date,
phone and text field, plain-language errors (no regex or database text anywhere), permission and role behaviour per
screen, empty-state messages, test-data names in lists, and the first-day experience of a new employee end to end.
Findings are added here as M23 onward. No Sprint 2 feature work starts until Atreya says go.

## Not verified yet (carry into Sprint 2 testing)

Push notifications on a real phone (Firebase credentials in Expo not confirmed), real GPS at the site, Realtime with a
real session, and the first full run of the APK workflow. Automated tests exist for the rules; the browser and
emulator test plan (web first, step-numbered rule tests, phone emulator last) is queued after the fixes.

---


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

Round 2 (Atreya and Nidhi, 17 Dec, with screenshots). Role used for each test is not always stated: "verify" means
check against the newest build and the right account (Admin, Super User, Employee) before changing code.

M7. **Phone: date of joining is typed text and the error is raw.** Screenshot: "2026/02/2026" gave "Invalid string:
    must match pattern /^\d{4}-\d{2}-\d{2}$/. Invalid calendar date." This is the "error when completing" in M3.
    Every date on web and phone becomes a calendar picker (no typing). Date of joining: not more than 30 days back and
    not in the future, for new accounts. Errors are plain words (never a regex or a database message). Needs a decision:
    the 30-day limit applies when creating an account; staff who joined earlier need an override (Admin) or the limit
    is skipped when editing and when importing existing staff. Tests: every date field rejects bad input in words.
M8. **Phone numbers: employee types only the 10 digits.** The +91 is fixed and added automatically. If +91, 91 or a
    leading 0 is typed, it is recognised and removed, then sent as +91 plus 10 digits. Applies to sign-in, add person,
    and both imports. Nidhi: "numbers accepted 10 digits without +91" (confirm what was expected: today 10 digits
    already work; the aim is a visible fixed +91 and tolerant typing).
M9. **Forgot password and change password.** There is no change password or forgot password option after first sign-in
    (Profile and sign-in). Atreya: reset by email through Supabase Auth. Decision needed: accounts use an internal
    login ID, not a real email. Options: (a) keep manager-issued reset only and add a "Forgot password? Ask your
    manager" screen plus Change password in Profile; (b) store an optional email per person and send reset links
    through Supabase Auth (needs an email sender/SMTP set up and an email field in the creation flow). Start with
    Change password in Profile and (a) now; (b) after the decision. Note the free plan limits email sending.
M10. **Password rule: a number is not required.** Require at least one number on the server and in the app, and show
     the rule list before typing so it matches (the server and the screen must agree).
M11. **Location permission shows "allowed" after it is turned off in phone settings.** The app must re-check the real
     permission when it comes back to the foreground and on the Set up your phone and Profile screens. Same check for
     notifications. Test on a device.
M12. **"Set up your phone" screen not found by one tester (employee build).** Verify on the newest APK; it should
     appear once after first sign-in. If an older build was used, no code change. Also make the "Phone permissions"
     button in Profile easy to find.
M13. **Empty checklist on day one reads like a fault** ("no work item found"). Expected today, because duties start
     tomorrow. Show "Your duties start tomorrow" with the date, and the same for the schedule.
M14. **Live indicator not visible on the web (tester).** Cause found: the indicator is hidden below the medium screen width (`hidden md:inline-flex`),
     so it never shows in a phone browser. Show it at every width and give it clear states (Live, Reconnecting, Offline).
M15. **Shifts: edit and delete. Holidays: edit.** Today shifts can only be created, holidays only added and removed.
     Deleting a shift in use by a schedule must be blocked with a plain message (or require choosing another).
M16. **Export does not export results correctly** (needs steps: which export, which date range, what was wrong or
     missing). Reproduce, fix, add a test that the CSV matches what is on screen.
M17. **Imports shown to the wrong role.** Tester saw the holiday/people import boxes while testing as Super User, and
     for holidays "disabled, only enabled for admins". Verify which account was used: Super User must not see either
     import, Admin must see both enabled. Fix if either is wrong.
M18. **Sunday in work days on the phone** (reported 4:02 pm as missing). The newest build shows Sunday on the person
     page and the add flows (screenshots), default Off. Verify on a fresh install; if still missing anywhere,
     fix. Keep the test that every weekday control lists all seven days.
M19. **Create and edit workplaces and shifts inside the person flow, like departments.** In the add-person pop-up and
     phone flow, "+ New" for a workplace and a shift, as already done for departments. Super User and Admin both.
M20. **Leave application with 3 days notice.** Employee applies for leave at least 3 days before; management
     approves or rejects; approved leave counts as a day off, not absent. This was not in the Sprint 1 scope; check it
     against the SOW (v1.1, 15 Dec) and treat it as a change request if it is not there.
M21. **Person page: two save buttons are confusing** ("Save details" for work details, "Save work days" for the
     week; duties and workplaces save on tap). Make it obvious what each button saves, show "Saved" next to each
     section, and keep the "from tomorrow" note. (M5.)
M22. **Housekeeping on staging (needs Atreya's OK to delete):** test data left behind: department "asdasd", workplace
     "New", shift "Asdasdas", checklist item with a stray quote ("Clean the counter), test employees. Clean before the
     demo and before the production project is seeded.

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
15. Production web (Cloudflare Workers) pointed at the production project; backups and basic monitoring.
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

# Status and follow-ups (18 Dec 2026)

Tags: **[BUG]** something that is wrong, **[ISSUE]** an enhancement worth doing. Every item has a short status.

## Manual-test findings M1 to M21: status
All of M1 to M21 are fixed on PR #29 and checked by unit tests and database tests (not yet run on a device). M6 (voice) needs
no build. M12, M17, M18 still need Atreya's screenshots or role details. Nothing is "ready" until it has run on the new APK.

## From the 17 Dec 16:06 screenshots
- [BUG] After "Account created" the phone showed "Work details not saved (Invalid string: must match pattern YYYY-MM-DD)".
  Cause: a free-text joining date. Fixed in #29 by the calendar date picker (no future dates). Re-check on the new APK.
- [BUG] Joining date accepted "2026/02/2026". Same fix.
- [BUG] "Work days" list: the Sunday row sits under the bottom bar and the long shift label wraps badly. Re-check on the
  new APK; a 7-row grid with day names on the left is the planned layout.
- [ISSUE] One "Save" for the whole person page. Today there are "Save details" and "Save work days" (see M21).
- [ISSUE] Test shift "Asdasdas" is still used by real testers' schedules. Rename it instead of deleting.

## Done in the Sprint 2 follow-ups (branch feat/sprint-2-followups)
- Optional note at check-out (migration 0024). Management sees it in Attendance.
- Password reset limit: 5 per person per calendar month (edge function and in-memory adapter).

## New ISSUE items (enhancements)
- [ISSUE] Generated avatars from the person's name (no photos stored).
- [ISSUE] Tasks: priority, deadline with overdue highlighting, notes, roomy layout.
- [DONE] Password reset by Admin approval (replaces email reset): Forgot password on sign-in, request goes to the Admin only, Admin generates a new one-time code, data and history stay, max 5 per month. Super Users cannot reset passwords. (migration 0027, edge functions on staging)
- [DONE] Phone push only during the person's work hours (migration 0028); management always pushed.
- [DROPPED] Leaked-password (breached password) check: Supabase Pro feature, the app is to stay free.
- [ISSUE] "Send test notification" button for management to prove push works on a phone.
- [ISSUE] Mark an employee as test data and hide or archive them, instead of leaving them in lists (M22).
- [ISSUE] Show remaining password resets for the month on the person page.
- [ISSUE] Management dashboard card: overdue tasks and follow-ups.

## New BUG items to check
- [BUG] None open that is known and unfixed. Anything found on the new APK goes here with a screenshot.

## Brand: "Arna One" identity (added 18 Dec 2026, from Atreya)
Source pack kept in `docs/brand/` (logos, icons, favicons, backgrounds, `brand-tokens.css`, `brand-guidelines.txt`).
- Palette: Ivory #F8F6F2, Arna Gold #D4AF7A, Charcoal #2B2B2B, Onyx #0B0B0B. Inter (headings SemiBold, body Regular, buttons Medium).
- Themes: dark = Onyx surfaces, Ivory text, Gold accents. Light = Ivory surfaces, Onyx text, Gold accents. Gold only for actions and highlights.
- [ISSUE] Apply the brand with the dark/light mode work (#42): theme tokens for web and phone, app icon, favicon, splash, sign-in logo.
- [BUG] In the pack, `logos/light/arna-one-horizontal-light.png` draws the symbol's "A" and people in ivory on an ivory
  background, so they almost vanish (only the gold swoosh and ticks show). The dark versions are fine. Needs a light-surface
  version of the symbol (Onyx strokes).
- [ISSUE] The logos are PNG exports. Recreate the symbol as a clean SVG before release (needed for crisp app icon, splash, favicon).
- [ISSUE] Gold #D4AF7A on Ivory has low contrast for text (about 2:1). Use gold for fills and accents, and a darker gold
  (for example #9A7440) or Onyx for gold-coloured text on light surfaces.
- [ISSUE] Improve the symbol: it is detailed (A, ladder lines, clipboard, people, swoosh) and will not read at 16 to 32 px.
  Design a simplified small-size mark for favicon and notification icon.


## Photos on tasks (built 18 Dec, needs migration 0031 on staging + new APK)
- DONE (tested locally): private bucket `task-photos`, 6 MB cap, max 5 photos per task, JPEG/PNG/WebP, auto-removed after 30 days (Admins and Super Users get a backup reminder 5 days before) (expired photos vanish at once; daily purge deletes files), Admin warning at 80% of storage, web upload (task chat panel), phone camera or gallery (expo-image-picker, quality lowered on the phone).
- TO VERIFY ON STAGING: upload/open through real Storage policies, purge function, cron, Admin warning, camera on a real phone.
- LATER: attach photos to a check-out note; web banner for storage usage.
