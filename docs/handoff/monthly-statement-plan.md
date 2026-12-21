# Plan: monthly salary statement (not built yet)

## Goal

Management downloads one Excel file per month. The file looks like the sheet that Arna keeps by hand today
("Employee Salary Statement - November 2026"). The app fills it from attendance and leave data. It needs **no pay
amounts**: the owner does not know each person's pay yet.

## The sheet Arna keeps today (layout only)

- Row 1: `ARNA LUXURY LIVING PRIVATE LIMITED` (blue fill, bold, centred across all columns).
- Row 2: `Employee Salary Statement - <Month YYYY>` (green fill, bold, centred).
- Row 3: `Sr. No` | `Name of the Employee` | `Date` | `1` … `30/31` | totals headers.
- Row 4: (blank) | (blank) | `Days` | weekday letter for each date (`S M T W T F S`).
- One block per workplace. The first block is the office (no title row). The next block has a title row with the
  workplace name (`Morii`). Staff at Siolim and Parra sit in the Morii block, with the site in the job title.
- Column C holds the job title (for example `Accounts`, `Housekeeping - Parra`).
- Day codes in the sheet: `P` present, `WO` weekly off, `HD` half day, `A` absent, `L` (see open questions),
  blank = not employed that day. Red fill marks absence or days after leaving. Yellow fill marks `HD`.
- Totals columns: `Present Days`, `Weekly Offs`, `WFH`, `Absent Leaves`, `Leaves CL`, `Leaves SL`, `Leaves PL`,
  `Total Days`, `Working Days Considered`.
- In the sheet, `Working Days Considered = Present Days + Weekly Offs`. Salary = monthly pay × Working Days
  Considered ÷ Total Days.

The photo of the sheet holds staff names, so it is **not** in the repo. Ask the owner for it if needed.

## What the app already has

- `public.attendance_days(employee, from, to)` (migration 0043, patched in 0045): one row per date with `day_kind`
  (`working` / `off` / `holiday` / `leave`), `leave_type` (`casual` / `sick`), `leave_paid`, `paid_minutes` (shift
  length), `worked_minutes`, `first_in`, `open_session`. It is internal (no grant).
- `public.salary_lines_for(month)` / `salary_draft(month)`: monthly totals per employee. It shows how to pick the
  employees and the start date (`employee_details.joined_on`, else the account creation date).
- `employee_details`: `employee_code`, `job_title`, `joined_on`, `employment_status` (`working` / `on_leave` / `left`).
  There is **no leaving date**.
- `employee_workplaces`: many-to-many link between people and workplaces.
- The Pay → Salary page (`apps/web/src/pages/performance/Money.tsx`, `Salary()`) already has a month picker and a
  "Download CSV" button.
- No half-day rule, no WFH, no PL (leave is casual + sick only).

## Day code rules (proposed)

Apply the rules in this order for each employee and date:

| # | Condition | Code | Fill |
|---|---|---|---|
| 1 | Date is before the start date | blank | none |
| 2 | Date is after today | blank | none |
| 3 | `day_kind = 'leave'`, paid, casual | `CL` | light orange |
| 4 | `day_kind = 'leave'`, paid, sick | `SL` | light orange |
| 5 | `day_kind = 'leave'`, unpaid | `L` | light red |
| 6 | `first_in` is set and `worked_minutes < paid_minutes / 2` and the session is closed, on a working day | `HD` | yellow |
| 7 | `first_in` is set | `P` | none |
| 8 | `day_kind = 'off'` | `WO` | none |
| 9 | `day_kind = 'holiday'` | `H` | light green |
| 10 | `day_kind = 'working'`, no check-in | `A` | red |

Totals per employee:

- `Present Days` = count(`P`) + 0.5 × count(`HD`).
- `Weekly Offs` = count(`WO`).
- `WFH` = 0 (not tracked).
- `Absent Leaves` = count(`A`) + count(`L`) + 0.5 × count(`HD`).
- `Leaves CL` = count(`CL`). `Leaves SL` = count(`SL`). `Leaves PL` = 0 (not tracked).
- `Total Days` = days in the month.
- `Working Days Considered` = `Present Days` + `Weekly Offs` + `CL` + `SL` + count(`H`).

## Build steps

1. **Migration `supabase/migrations/0048_monthly_statement.sql`**: new function
   `public.monthly_statement(p_month date)`. `security definer`, `set search_path = ''`, `stable`. Refuse when
   `not public.can_manage()` (errcode `42501`). Allow months in the last 24 months, not in the future (same check as
   `salary_draft`). Pick employees the same way as `salary_lines_for`. Return one row per employee per date:
   `employee_id, full_name, employee_code, job_title, workplace_id, workplace_name, started, employment_status,
   work_date, day_kind, leave_type, leave_paid, paid_minutes, worked_minutes, first_in, open_session`.
   Workplace = the workplace with the most check-ins in the month, else the earliest `employee_workplaces.assigned_at`.
   `revoke all … from public, anon`; `grant execute … to authenticated`. Read only: no writes.
2. **Business logic `packages/business-logic/src/statement.ts`**: pure functions `statementDayCode(day, ctx)` and
   `statementTotals(codes, daysInMonth)`. Export them from the package index. Add `statement.test.ts` with one test
   per rule in the table and the edge cases (half day on a weekly off, open session, day of joining, 28/29/30/31-day
   months).
3. **Service `packages/services/src/supabase.ts`**: `monthlyStatement(month)` calls `rpc('monthly_statement',
   { p_month })` and groups rows by employee. Add the types in `types.ts`. Run `node scripts/contract-check.mjs`.
4. **Excel file**: add `exceljs` (MIT) to `apps/web` and load it with a dynamic `import()` so the main bundle does not
   grow. New file `apps/web/src/lib/statementXlsx.ts` builds the workbook: the title rows, the blocks per workplace,
   fills, thin borders, frozen panes at C5, landscape, fit to one page wide. File name
   `arna-salary-statement-YYYY-MM.xlsx`. Pin the `exceljs` version exactly and run `npm run check:deps`.
5. **UI**: on Pay → Salary, add the button **Download monthly statement** next to "Download CSV". It uses the month
   that the page already shows. Show an error toast when the call fails.
6. **Tests**: business-logic tests (step 2); a web test that the button calls the service with the right month; an
   SQL test in `supabase/tests/security.sql` that an employee cannot call `monthly_statement`. Run `npm run check`
   and `npm run db:test`.
7. **Deploy**: open a draft PR based on `main`. After the owner says yes, apply 0048 to **staging** only and download
   a statement for the current month. Apply it to **production** only after go-live and only with the owner's yes,
   one migration at a time.

## Open questions (ask the owner or Arpan before step 7)

1. **Half day**: is a half day worth 0.5 or 1? Is "less than half the shift" the right rule? (The November sheet
   counts it both ways.)
2. **`L` in the November sheet**: does it mean leave without pay, or that the person left the job? If it means
   "left", the app needs a leaving date (`employee_details.left_on`) to show it.
3. **Pay**: should `salary_lines_for` also count a half day as 0.5? If yes, pay and statement must change together.
4. **PL and WFH**: does Arna use privilege leave or work from home? If not, drop the columns.
5. **Grouping**: keep Siolim and Parra staff in the Morii block, or give each site its own block?
6. **Work on a weekly off**: show `P` (and count it as present), or keep `WO`?
