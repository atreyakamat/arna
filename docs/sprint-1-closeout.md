# Sprint 1 close-out (attendance)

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
