# Pay periods with their own dates (0085)

Arna pays from the 15th to the 14th, not by calendar month. The Admin can change the day.

- **Period:** starts on a chosen day of the month (1 to 31) and ends the day before the next one starts. In a month without that day it starts on the last day. Every day is in exactly one period.
- **A day's pay:** the monthly salary ÷ the days in that period, unless the setting says 30 or 26.
- **Changing the day:** the Admin only; a Super User sees the dates. It starts now, with the period today is in, or with the next period. Where the old and new dates do not meet there is one short period, paid for its share of a full one (15 to 31 Jan = 17 of 31 days). A closed period is never changed.
- **Who is told:** only the person chosen as the test person, until the Admin picks "Everyone". Nobody, if no one is chosen.
- **Who can see the dates:** managers only. Staff cannot read them, the words they sign for a penalty still name the calendar month, and their own salary statement keeps its month name.
- **Phone app:** the managers' Pay screen and person page name the real period too. Managers' phones get that only with the next phone update after this is merged; until then, close pay on the web. Staff screens show none of it, and the day is changed on the web only.
- **Follows the period:** salary, day-by-day salary, closing and reopening, locks, the Excel salary sheet, penalties and incentives lists.
- **Still by calendar month:** the scorecard, the work reports, All the numbers and the attendance on a person's page. Leave is still by year.

`p_month` in the salary functions, and `date` in `PayService`, mean any day of the period. `salary_runs.month` is a closed period's first day and `period_end` its last.

## Putting it live (each step needs the owner's word)

1. Apply `supabase/migrations/0085_pay_period_dates.sql`. It changes no pay: the day is 1 until somebody changes it.
2. Deploy the web dashboard. It also works before step 1, by calendar month, but the pay dates cannot be saved until then.
3. The Admin opens Settings (the gear), Leave, pay and scorecard rules, Pay dates, types 15 and keeps "Now". That makes the running period 15 Dec to 14 Jan. No SQL is needed.
