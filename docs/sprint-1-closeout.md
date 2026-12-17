# Sprint 1 close-out (attendance)

> **Final state (17 Dec 2026, end of Sprint 1).** Numbers below the divider are from earlier in the day; these are final.
> - Automated: web 65, business-logic 125, services 194, shared 6, validation 39. Database: RLS 751 + security 195 checks, concurrency, app-to-schema contract (353 references). CI green.
> - Staging has migrations 0001 to 0019 and Edge Functions provision-user v3, admin-user-ops v2, push-dispatch v1.
> - Added since the first close-out: live dashboards, permissions up front, equal Super User/Admin powers (the single Admin account is protected), auto employee IDs, one creation pop-up (web) / flow (phone), schedules and duties effective next day, department picker, Admin-only holiday CSV and people JSON import (web), and phone screens for Shifts, Holidays/day changes and the Audit log.
> - Found and fixed in the last audit: the web sign-in page showed demo credentials even when connected to the real system (now only in demo mode, with a banner).
> - Still needs a human on real devices (anything found goes to the Sprint 2 backlog and is fixed first): the manual test script in `docs/sprint-1-test-guide.pdf`.
> - Known and accepted: Supabase advisors report only intended items (internal functions check roles inside; leaked-password protection needs a paid plan; Sprint 2 tables have RLS and no policies yet, so they are closed).

---

Date: 17 Dec 2026. Scope: attendance, checklists, notifications, web + phone UI.

## First workplace recorded

| Field | Value |
| --- | --- |
| Name | Arna Luxury Living |
| Source | Google Maps pin shared by the owner (`maps.app.goo.gl/h56t32bscW2cTVNJ7`) |
| Latitude / longitude | 15.5932542 / 73.7742848 |
| Geofence | 200 m (the default; adjustable per workplace up to 1000 m) |
| Where | **Staging** project only (`ophcgeaqvpsvfsyxauaj`) |

The production project (created before 3 Jan 2027) starts empty. Re-enter this workplace there
(Workplaces screen on web or phone, as Super User). It is tracked in Sprint 3 deployment.

A map pin is usually the building's centre or entrance, not the exact spot staff stand. Walk the
fence on site once (inside, edge, outside) and widen or narrow the radius if needed.

## Robustness checks run (all green)

- `npm run check`: web 46, business-logic 123, services 157, shared 6, validation 39.
- Real-site geofence tests (`packages/business-logic/src/site.test.ts`): on the pin, 50/150/190 m verified;
  210 m to 5 km outside, flagged, reason required; swapped lat/lng caught; no GPS never verified.
- Server vs client distance: staging `distance_m` for 0/150/190/210/1000 m matches the app and the 200 m boundary.
- Database suites (`scripts/db.sh test`): RLS and security (exploit) suites pass on migrations 0001 to 0014.
- Concurrency (`scripts/concurrency.sh`): parallel check-ins create no duplicates.
- Black-box probe of staging with the public key only: all anon probes pass.
- CI on main: check, database, SonarCloud green.

## Staging end-to-end (17 Dec, rolled back, nothing left behind)

Ran the real `record_attendance` on staging as the staging employee (signed-in claims, role `authenticated`),
inside a transaction that was rolled back. All 12 behaviours below matched the rules:

- Outside the fence with no reason is refused ("A reason is required"); with a reason it is saved, counted, flagged, reason kept (305 m).
- Retrying the same request key returns the same row (no duplicate).
- Double check-in, and check-out with no open check-in, are refused.
- Latitude 91, accuracy 500 km, unknown GPS state, a 600-character reason and a too-short request key are refused.
- A second session the same day after check-out is allowed and is not marked late again.
- Management gets one notification per check-in/out; flagged ones are marked and carry place, distance and the reason; the employee gets none.

Findings: the staging employee is not yet assigned to the new workplace (assign it on web, Employees, before the
phone test). Management on the phone signs in with the MFA code, as on web.

## Not covered by automated tests (do on the phones)

1. Install the APK; Super User on phone A, employee on phone B.
2. Check in inside the fence: no flag; check in outside: flagged and counted, reason kept.
3. Phone A gets a push for every check-in and check-out, and the Activity tab shows it.
4. Deny location on phone B: check-in works, shows "No GPS signal", flagged.

## Sprint 2 (not started)

- One-time task assignment by management (needs a migration and approval).
- Reminders and nightly checklist generation (pg_cron needs approval to install the extension).
- Reports and exports.
- Decide breached-password check (Edge Function vs paid plan) before 3 Jan.
- Optional: apply correction requests automatically instead of approval.

## Found by running the app (17 Dec, before the phone test)

The APK had never been opened on a device. Running the exported app in a browser and auditing the build found:

1. No screen for `/`, so the phone showed "Unmatched Route" on launch. Fixed (`app/index.tsx`).
2. Blank screen after sign-in (redirect dropped while the role guards switched). Fixed and re-tested for both roles.
3. EAS builds do not see the GitHub workflow's env, so the APK silently ran on built-in demo data. The public
   Supabase URL and key are now in `eas.json` (development, preview), guarded by a test. Sign-in shows a red
   "Demo mode: not connected" banner if a build is ever not connected.
4. "Missed days" counted from the 1st of the month, so a new employee showed 14 missed days. Statistics now start
   from the day the account was created.
5. A web test depended on the time of day (fixed earlier, PR #23).
6. The bottom tab bar was squashed under the Android system bar (taskbar and navigation buttons on a tablet). It now grows with the system bar. See docs/product-backlog.md for what moves to Sprint 2.

Also verified: all 16 database selects and 3 joined lookups in the app match the staging schema.
Employee tabs on the phone: Home, Attendance, Workplaces, Profile. Management: Overview, Activity, Requests, Reports, More.
