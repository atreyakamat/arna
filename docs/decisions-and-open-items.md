# Decisions and open items

## Confirmed (SOW v1.1 + client/owner decisions)
200 m default radius, max 1000 m; one GPS retry; 10-minute grace; Asia/Kolkata; +91 only; no fixed checklist
count; recurrence daily / selected weekdays / weekly / monthly; 5 attachments × 10 MB (JPG, PNG, PDF); Android
first; management on web + mobile, employees mobile only; online-only attendance with idempotency keys; no
overnight shifts in v1; schedule changes apply from tomorrow, history kept, actor recorded; Expo Push for Android.
Corrections and exceptions: decided by Admin or Super User; task/submission approvals: Super User primary, Admin
oversight (ADR-008). Employee picks the workplace at check-in, nearest in range pre-selected (ADR-008).

## Needs a decision from Atreya
1. Auth mode if Phone provider needs an SMS account: option A or B in ADR-002.
2. Web host: Netlify (recommended) or Vercel.
3. Approve ADR-003 (Expo Router) and ADR-005 (package split) before Sprint 1 starts.

## Client inputs needed now [SOW 11.1] (block Sprint 1-2)
1. Employee list (names, +91 numbers), workplaces with addresses and coordinates, assignments, shifts.
2. Checklist items per employee with recurrence; recurring task definitions, priorities, due-time conventions.
3. Reminder/follow-up preferences per task; quiet hours confirmation (proposed 21:00-08:00 IST).
4. Daily report fields confirmation; which submissions need approval; named approvers.
5. Accounts: Supabase org ownership for production, Expo/EAS account, Firebase project (FCM v1 key), web host,
   optional Google Maps key for an in-app mobile map.
6. UAT participants and Android devices; branding assets.

## Commercial
Retainer and fast-track fee per SOW 11.4 are confirmed separately; "successfully delivered" for the fast-track fee
still needs a written definition.
