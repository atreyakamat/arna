# Sprint 1 demo script (Review 1, Wed 24 Dec)

Prep (morning): 0011 applied to staging; APK installed on one phone; one Super User and two employees exist; one workplace; Mon-Sat shift; Sunday off.

| # | Show | Expected | SOW |
|---|---|---|---|
| 1 | Employee opens app | Today: status "Not checked in", big green button | 3.1 |
| 2 | Check in at the workplace | "Verified", hours counter starts; late badge only after grace | 3.1, 3.2 |
| 3 | Check in 300 m away | Reason prompt, then recorded as exception | 3.2 |
| 4 | Refuse location / GPS off | Reason prompt, recorded unverified | 3.2 |
| 5 | Airplane mode, tap, then back online, tap | One record only | 3.3 |
| 6 | Super User on web: Attendance > Today | Counts, who is in, who is not in yet, flags | 3.5 |
| 7 | Review an exception | Marked reviewed with time and name | 3.5 |
| 8 | Employee: History > "Forgot to check in or out?" | Request sent; Super User approves; new "manual correction" record, original kept | 3.4 |
| 9 | Super User: create checklist item, assign to employee | Employee sees it on Today | 4.1 |
| 10 | Employee taps Check out with a required item pending | Blocked list; finish item, check out succeeds | 4.2 |
| 11 | Repeat, use "Check out as an exception" with reason | Succeeds; Super User sees it under Early check-outs | 4.2 |
| 12 | Open the app on a Sunday (or change nothing) | No checklist, shown as Day off | 2.x |

Ask Arpan: should exception check-outs need approval later (planned Sprint 2)? Should reminders go at a fixed time or relative to shift end?
