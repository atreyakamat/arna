# Sprint 2 manual test list (for the next testing phase)

Testers: Atreya, Nidhi. Staging Supabase. Tick each line; write what you saw if it fails (screenshot + which account).
Accounts: Admin, Super User, Employee (use real new ones; the old staging test people can be ignored).
Needs the **new APK** (camera/gallery, dark mode, push routing) and the latest web deploy.

## A. Automatic checks already green (no need to repeat by hand)
Web 98, business rules 125, services 278, validation 50, shared 50, database 1200+ lines of access tests, security tests, 20-way concurrency test, 478 table/column references.

## B. Sign-in and passwords
- [ ] Forgot password on phone and web: Admin gets a "Password requests" item; Super User does **not**.
- [ ] Admin generates a new code from the request; the employee signs in with it and must choose a new password.
- [ ] Employee asks 6 times in a month: 6th is quietly ignored (5/month).
- [ ] Super User cannot reset anyone's password (button missing on web and phone).

## C. One-time tasks (Admin and Super User give, employees do)
- [ ] Give a task to 1 person and to 3 people (notes, importance, deadline). Each person gets a push **only inside their work hours**.
- [ ] Employee marks done with a note; manager sees it done and is notified.
- [ ] Manager cancels; employee no longer sees it.
- [ ] **Chat:** manager and employee exchange messages (web and phone). Tapping the notification opens that task's chat. Closed task: no new messages. 200-message limit.
- [ ] **Photos:** employee adds a photo with camera and from gallery; manager opens it on web. 6th photo refused; a 7 MB file refused with a plain message; a PDF refused.
- [ ] Photo shows "removed automatically after 30 days"; Admin and Super User get "Back up photos before <date>" 5 days ahead.
- [ ] Another employee cannot see or open someone else's task photos.

## D. Recurring duties and checklists
- [ ] Super User creates/edits a recurring duty for one person: takes effect **next day** (IST), not today.
- [ ] Checklist items appear on the employee's phone the next morning; tick, untick, note.
- [ ] Check-out with unfinished items asks for a note.

## E. Attendance
- [ ] Check in / out inside and outside the geofence: outside is counted and flagged, no approval needed.
- [ ] Late and early check-out flagged and counted.
- [ ] Correction request needs manager approval (kept).
- [ ] No-check-in alert reaches Admin and Super User after start time + 10 min grace; not on day off, holiday or approved leave.

## F. Team view and dashboard
- [ ] Today board: working / not in / done / **on leave** (approved leave) / day off (weekly off). Holiday shows as off.
- [ ] 7-day tiles and per-person table add up with the Attendance page.
- [ ] The "Live" time in the header moves every 30 seconds or when something changes.
- [ ] Change something on the phone: web updates by itself within ~30 s (instantly if Realtime is on; check Realtime here).

## G. Leave
- [ ] Employee requests leave with 3 days' notice; manager approves/rejects with a reason; approved leave shows "On leave".

## H. Appearance (new)
- [ ] First launch asks which theme; choice is remembered after closing the app and reloading the web page.
- [ ] Web header button and Profile → Appearance on phone cycle Match my device / Light / Dark.
- [ ] Every screen readable in dark mode (no white boxes, no unreadable text). Note any screen that is wrong.

## I. Push
- [ ] Employee is not pushed outside work hours; management always is.
- [ ] Tapping a push opens the right screen (task, chat, password requests, activity).

## J. Storage (Admin)
- [ ] Admin gets "Photo storage is N% full" at 80% (staging: lower `photo_storage_limit_bytes` in `app_config` to test).
- [ ] After 30 days, files are gone from Storage and the register (purge runs 02:00 IST).
