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
- Hosting: **Cloudflare Workers** for the web dashboard (changed from Netlify on 21 Dec 2026 because the Netlify credits ran out; the SOW 8.1 host was open); Android APK for everyone.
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

## Decided by Atreya on 22 Dec 2026 (monthly statement and the audit log)

- **Half day by hours against their own roster.** A closed working day where the person worked **half their
  rostered hours or less** is a half day (4 hours of an 8-hour shift). Anything above half counts as a full
  day. A half day counts 0.5 present and 0.5 absent. This is `STATEMENT_RULES` in
  `packages/business-logic/src/statement.ts`, so the rule is one edit if Arpan wants it tighter.
- **Working more than the rostered hours changes nothing on the statement.** A day is a day; the extra hours
  stay in the existing overtime figures.
- **`L` means on leave** (leave that is not casual or sick, so unpaid leave).
- **Public holidays count as a paid day** inside "Working Days Considered".
- **PL and WFH columns removed.** The app tracks neither, so both were always zero.
- **People who have left**: not handled for now, by Atreya's instruction. The statement still leaves their days
  blank after their last check-in, since the app has no leaving date.
- **The audit log is the Admin's alone** (0049). It records what Super Users did, so a Super User reading it
  would be reading the record kept on them. Enforced in the database, not only hidden in the menu.
- **The monthly statement is for both the Admin and Super Users.**

Still open: Arpan's own confirmation of the half-day rule and what `L` should mean on his sheet.

## Full audit, 25 Dec 2026

- **Defaults follow the owner's rules:** a new workplace starts at 100 m and a new shift at 15 minutes grace (were 200 m
  and 10, from SOW v1.1). Existing workplaces and shifts keep their own values; managers can change either.
- **Taking back leave that has started** ends it on the last day already taken. Those days stay leave, paid or unpaid.
- **A manager needs the authenticator code** before the database returns anything beyond their own profile.
- **Tickets and written daily reports** can no longer be written through the database either. Old rows are kept.
- **Production is not used for now** (owner, 25 Dec): the staging project is the live system, on the free plan, so the
  nightly encrypted backup is the only backup. It needs its two secrets (docs/backup-setup.md).

## Salary by day and signed penalties, 31 Dec 2026 (owner; migration 0082)

- **A penalty comes off pay only when the employee signs for it.** They see the amount, the day and the reason, and type
  their own name. Who signed, when, and those exact words are kept and cannot be changed. If they refuse, a manager
  cancels it or asks again with a note; asking again takes nothing off. A month closes once every penalty in it is signed
  or cancelled. Incentives still count at once. Accept in an app from before this change is refused ("Update the app").
- **Salary is the sum of its days.** A day is worth the salary ÷ 30, 26 or the days in that month (Settings). Absent days,
  unpaid leave and days before joining take one day off each; paid leave and days off take nothing. A raise inside a
  month pays each part of the month at its own salary (it used to apply to the whole month).
- **Hours per person per day** (`team_hours`) are check-in to check-out, all sessions added, whatever the shift. With no
  check-out the day counts to the end of the shift, or to the last task ticked in the two hours after it.
- **Order of release:** the migration first, then the web dashboard, then the phone update.
- **Chosen by the owner, 1 Jan 2027:** a day's pay is the salary ÷ the days in that month (30 and 26 stay in Settings).
- **Chosen by the owner, 1 Jan 2027:** a half day is paid half. It is the same rule as HD on Arna's sheet: a closed
  working day with half the shift's paid hours or less. Not today (still running), not a day left open, and not the day
  the person's account was made, when the app could not see the morning. Arpan has not confirmed the rule yet.
- **Chosen by the owner, 1 Jan 2027:** the work area allows for the accuracy the phone reports, up to 50 m. At 100 m, a
  phone 102 m away and unsure by 27 m is inside; 234 m away and unsure by 100 m is not. Past records are not judged again.

## Tasks staff add wait for approval, 1 Jan 2027 (owner; migration 0083)

- **Staff can add daily, monthly and as-required tasks** from each of those tabs under My work. An Admin or any Super
  User approves each one, or says no with a reason. Before this, an added task was live at once and managers were told.
- **While it waits** it shows in the person's list as "Not approved yet". It cannot be ticked, is never missed, and is in
  no count, report or reminder to staff: it is a row in `own_task_requests`, not on the checklist.
- **Until someone decides**, every active Admin and Super User gets a notice each day at 10 AM IST for each waiting task,
  from the day after it was added (owner, 2 Jan 2027; migration 0084, job `arna-own-task-approvals`).
- **Approved**, it is a normal task from that day, or from the next day if the person has already checked out.
  **Refused**, it leaves the list and the person sees the reason for 7 days.
- **Staff only add.** They cannot change, take back or delete a task, waiting or approved. Managers can, once approved.
- **Left as they were:** one-time tasks staff add start at once, and tasks staff added before this need no approval.
- **Order of release:** the migration first, then the phone update and the web dashboard. Until a phone updates, what it
  adds waits too, but it cannot show the waiting task.

## Simpler for the client and Super Users, 2 Jan 2027 (built, not released; migration 0086)

- **Four tabs on the phone and the web:** Today, Tasks, People, Pay. Everything set once is behind the gear. Every old
  address still opens the right place, and nothing was removed.
- **Scorecard:** five numbers per person for the month and a colour. No single efficiency figure. Good and Watch levels
  are in Settings (migration 0086). Without it the starting levels apply and cannot be changed.
- **Salary sheet:** one Excel file, salaries first, the attendance behind it on the second sheet. The calculation did
  not change. On the phone it uses expo-file-system, which ships inside the expo package, so no new APK is needed.
- **Pay period:** the salary sheet, its Excel file, penalties and incentives, and the pay on a person's page follow the dates
  the Admin sets (docs/pay-period-dates.md). The scorecard, attendance and tasks stay by calendar month.
- **Public holidays:** since 0056 a holiday is an ordinary working day. The pages used to say holidays are paid; they now
  say what the database does. Open: should a public holiday be paid without leave?
