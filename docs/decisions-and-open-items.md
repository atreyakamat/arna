# Decisions and open items

## Confirmed (SOW v1.1 + client/owner decisions)
200 m default radius, max 1000 m; one GPS retry; 10-minute grace; Asia/Kolkata; +91 only; no fixed checklist
count; recurrence daily / selected weekdays / weekly / monthly; 5 attachments × 10 MB (JPG, PNG, PDF); Android
first; management on web + mobile, employees mobile only; online-only attendance with idempotency keys; no
overnight shifts in v1; schedule changes apply from tomorrow, history kept, actor recorded; Expo Push for Android.
Corrections and exceptions: decided by Admin or Super User; task/submission approvals: Super User primary, Admin
oversight (ADR-008). Employee picks the workplace at check-in, nearest in range pre-selected (ADR-008).

## Decided by Atreya on 16 Dec 2026
- Auth: zero cost, phone mapped to an internal login ID, no SMS (ADR-002). Not provisioned = cannot sign in.
- Password policy: at least 6 characters, uppercase, lowercase and a symbol. Temporary passwords are unique per
  employee and must be changed at first sign-in.
- Hosting: **Vercel** for the web dashboard (changed from Netlify on 21 Dec 2026 because the Netlify credits ran out; SOW 8.1 allows Vercel; Vercel's free Hobby plan is non-commercial, so a Pro team or another host is needed for live use); Android APK for everyone.
- Expo Router and the package split approved (ADR-003, ADR-005).
- Full first release demonstrable on 29 Dec 2026 (`sprint-plan.md`).
- Supabase is the backend; a free Firebase project only for Android push keys (ADR-009).
- Atreya owns production (Supabase, Netlify, EAS, Firebase).

## Client inputs [SOW 11.1] (staging uses fake test data until these arrive)
1. Employee list (names, +91 numbers), workplaces with addresses and coordinates, assignments, shifts.
2. Checklist items per employee with recurrence; recurring task definitions, priorities, due-time conventions.
3. Reminder/follow-up preferences per task; quiet hours confirmation (proposed 21:00-08:00 IST).
4. Daily report fields confirmation; which submissions need approval; named approvers.
5. Confirm the web host; optional Google Maps key for an in-app mobile map.
6. UAT participants and Android devices; branding assets.

## Commercial
Retainer and fast-track fee per SOW 11.4 are confirmed separately; "successfully delivered" for the fast-track fee
still needs a written definition.

## Decided by Atreya on 19 Dec 2026 (pay and task types change request)

Defaults Claude picked and Atreya approved ("build it with these picks"): rate per employee with a start date; paid hours from
actual check-in/check-out times; a missing check-out counts 0 until corrected; overtime at the same rate; approved leave unpaid;
₹200 for every penalty and incentive, one setting the Admin can change; a disputed penalty is decided by a manager other than the
one who raised it; incentives need no employee approval; "As required" = a saved duty a manager sends to someone's list for
today; monthly duties repeat every month and can be ticked early; a monthly due day off moves to the last working day before;
salary as CSV plus a PDF statement, and employees see their own finalised months; missed tasks never cut pay by themselves.

Open: Arpan's written OK on this change request (payroll is outside SOW v1.1).
