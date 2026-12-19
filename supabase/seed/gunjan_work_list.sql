-- Gunjan's real work list (office, Accounts and Admin), from "Gunjan Work list Report 16.12.2026" that Atreya sent on
-- 19 Dec 2026. Run with the service role (Supabase SQL editor) on staging or production. Safe to run again: an item whose
-- title is already there is left alone, and the assignment step only adds what is missing.
--  * Daily checklist (14): the 11 daily rows, plus bills filing, Google Drive filing and physical office files, which the
--    sheet lists under "As required" but marks Daily.
--  * As required (2): password records (the task only; no password is ever kept in Arna) and staff joining, exit and
--    handover. A manager sends them to someone's list for the day when needed.
--  * Monthly (7): office Wi-Fi on the 20th, corporate mobile on the 15th, accounts mobile recharge on the 12th, P&L on
--    the 5th (the sheet says 5th or 7th, to be confirmed). Property Wi-Fi, OTA commission reconciliation and Parra meter
--    readings have no day in the sheet, so they fall on the last day of the month (day 31 = the last day).
--  * One-time with a deadline: Parra Villa C by 18 Feb 2027 and Villa D by 8 Feb 2027. The Siolim row ("45 days") has
--    no date yet, so it is left out until it does.
--  None of them blocks check-out (is_required = false): Arna tracks done, done late and missed for each.

-- 1. the items
insert into public.checklist_items(title, instructions, recurrence_rule, is_required, status)
select v.title, v.instructions, v.rule::jsonb, false, 'active'
  from (values
    ('Office cash', 'Accounts. Update daily cash receipts, payments and closing balance. Check the cash balance and report any difference.', '{"kind":"daily"}'),
    ('Day book: Morjim', 'Accounts. Prepare and maintain the daily day book for Morjim by the Sea.', '{"kind":"daily"}'),
    ('Attendance sheet', 'Admin. Maintain staff attendance and check reporting-in and reporting-out times against WhatsApp updates.', '{"kind":"daily"}'),
    ('Revenue sheet: Morjim', 'Accounts. Update the property''s daily revenue sheet and circulate the report.', '{"kind":"daily"}'),
    ('Bank statement reconciliation', 'Accounts. Match bank transactions with accounting entries and highlight any unmatched entries.', '{"kind":"daily"}'),
    ('Credit vendor bills and outstanding dues', 'Accounts. Update credit bills, vendor balances, pending dues and payment follow-ups.', '{"kind":"daily"}'),
    ('Reservation advance payment verification', 'Accounts. Check booking advance payments against bank credits, payment proof and booking records.', '{"kind":"daily"}'),
    ('Outstanding guest payments', 'Accounts. Track pending guest balances for upcoming check-ins and coordinate collection with the reservations team.', '{"kind":"daily"}'),
    ('Petpooja F&B sales entries', 'Accounts. Enter daily food and beverage sales from Petpooja.', '{"kind":"daily"}'),
    ('Petpooja F&B purchase entries', 'Accounts. Enter daily food and beverage purchases in Petpooja with supporting bills and stock details.', '{"kind":"daily"}'),
    ('Daily revenue reporting: all properties', 'Accounts. Make sure daily revenue reports are received and updated for all operational properties (Siolim, Morjim, Parra, Mukteshwar), and circulate them.', '{"kind":"daily"}'),
    ('Property bills documentation and filing', 'Accounts. File property-wise bills with supporting documents and payment references.', '{"kind":"daily"}'),
    ('Google Drive documentation', 'Admin. Organise property contracts, HR documents, IDs and other company records in properly labelled folders with suitable access.', '{"kind":"daily"}'),
    ('Physical office documentation', 'Admin. Maintain centralised, labelled and indexed physical office files, apart from property bill files.', '{"kind":"daily"}'),
    ('Password records', 'Admin. Keep the restricted-access record of company logins up to date when something changes. Never write a password in Arna.', '{"kind":"as_required"}'),
    ('Employee joining, exit and handover', 'Admin. Maintain joining and exit records, access handover and access-removal checklists.', '{"kind":"as_required"}'),
    ('Office Wi-Fi', 'Admin. Monitor the office Wi-Fi connection, bills, renewals and service issues. Due on the 20th.', '{"kind":"monthly","day":20}'),
    ('Office corporate mobile connection', 'Admin. Monitor the corporate mobile connection, billing and service continuity. Due on the 15th.', '{"kind":"monthly","day":15}'),
    ('Office accounts mobile recharge', 'Admin. Track mobile recharge validity and renew before expiry. Due on the 12th.', '{"kind":"monthly","day":12}'),
    ('Property-wise profit and loss (P&L)', 'Accounts. Prepare and share the monthly P&L statement for each property. Target date the 5th (5th or 7th, to be confirmed).', '{"kind":"monthly","day":5}'),
    ('Property Wi-Fi connections', 'Admin. Track Wi-Fi connections for all properties, payments, renewals and service issues.', '{"kind":"monthly","day":31}'),
    ('OTA commission reconciliation', 'Accounts. Reconcile commissions payable to Airbnb, MakeMyTrip and Booking.com with booking records.', '{"kind":"monthly","day":31}'),
    ('Parra common electricity meter readings', 'Admin. Record and keep the common electricity meter readings at Edgewater Bungalows.', '{"kind":"monthly","day":31}')
  ) v(title, instructions, rule)
 where not exists (select 1 from public.checklist_items i where lower(i.title) = lower(v.title));

-- 2. give them to Gunjan once Gunjan is in Arna (an active employee whose name starts with "Gunjan"), from today
do $$
declare
  emp uuid;
  boss uuid;
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select id into emp from public.profiles where role = 'employee' and is_active and full_name ilike 'gunjan%' order by created_at limit 1;
  if emp is null then raise notice 'Gunjan is not in Arna yet: items created, nothing assigned'; return; end if;
  insert into public.checklist_assignments(item_id, employee_id, starts_on, is_active)
  select i.id, emp, today, true
    from public.checklist_items i
   where i.title in ('Office cash', 'Day book: Morjim', 'Attendance sheet', 'Revenue sheet: Morjim', 'Bank statement reconciliation',
                     'Credit vendor bills and outstanding dues', 'Reservation advance payment verification', 'Outstanding guest payments',
                     'Petpooja F&B sales entries', 'Petpooja F&B purchase entries', 'Daily revenue reporting: all properties',
                     'Property bills documentation and filing', 'Google Drive documentation', 'Physical office documentation',
                     'Office Wi-Fi', 'Office corporate mobile connection', 'Office accounts mobile recharge', 'Property-wise profit and loss (P&L)',
                     'Property Wi-Fi connections', 'OTA commission reconciliation', 'Parra common electricity meter readings')
     and not exists (select 1 from public.checklist_assignments a where a.item_id = i.id and a.employee_id = emp and a.is_active);
  -- the two one-time deadlines, given by the Admin
  select id into boss from public.profiles where role = 'admin' and is_active limit 1;
  insert into public.assigned_items(kind, title, details, assignee_id, assigned_by, due_date, is_required)
  select 'task', v.title, v.details, emp, boss, v.due, false
    from (values ('Parra Villa C', 'Admin. 65-day deadline from the work list: due 18 Feb 2027.', date '2027-02-18'),
                 ('Parra Villa D', 'Admin. 70-day deadline from the work list: due 8 Feb 2027.', date '2027-02-08')) v(title, details, due)
   where boss is not null
     and not exists (select 1 from public.assigned_items x where x.assignee_id = emp and x.title = v.title and x.status not in ('done', 'cancelled'));
  raise notice 'Assigned Gunjan''s work list';
end $$;
