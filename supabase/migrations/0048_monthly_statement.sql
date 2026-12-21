-- 0048 monthly salary statement (the Excel sheet Arna keeps by hand: one row per person, one column per day).
-- Read only. The database returns one row per person per date with the facts (kind of day, leave, hours, first
-- check-in); the day codes (P, WO, HD, A, CL, SL, L, H) and the totals are worked out in packages/business-logic
-- (statement.ts), so the rules can change without a migration.
--
-- Who is listed: every employee who is active, or who has attendance in the month (the same rule as salary_lines_for).
-- started:       date of joining, else the day the account was made. Days before it are blank on the sheet.
-- last_attended: the last day with a check-in up to the end of the month. Used only for people marked "left" or
--                inactive, because the app has no leaving date: days after their last check-in are blank.
-- workplace:     where the person checked in most in the month, else the one assigned first.

create or replace function public.monthly_statement(p_month date)
returns table(
  employee_id uuid, full_name text, employee_code text, job_title text, workplace_name text, started date,
  employment_status text, is_active boolean, last_attended date,
  work_date date, day_kind text, leave_type text, leave_paid boolean, paid_minutes integer, worked_minutes integer,
  first_in timestamptz, open_session boolean)
language plpgsql stable security definer set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date;
  m1 date;
  p record;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_month is null or date_trunc('month', p_month) > date_trunc('month', today)
     or date_trunc('month', p_month) < date_trunc('month', today) - interval '24 months' then
    raise exception 'Choose a month in the last two years' using errcode = '22023';
  end if;
  m0 := date_trunc('month', p_month)::date;
  m1 := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;

  for p in
    select pr.id, pr.full_name as name, dt.employee_code as code, dt.job_title as title, pr.is_active as active,
           coalesce(dt.employment_status, 'working') as status,
           coalesce(dt.joined_on, (pr.created_at at time zone 'Asia/Kolkata')::date) as started_on,
           (select max(a.ist_date) from public.attendance_events a where a.employee_id = pr.id and a.ist_date <= m1) as last_day,
           coalesce(
             (select w.name from public.attendance_events a join public.workplaces w on w.id = a.workplace_id
               where a.employee_id = pr.id and a.ist_date between m0 and m1 and a.workplace_id is not null
               group by w.id, w.name order by count(*) desc, w.name limit 1),
             (select w.name from public.employee_workplaces ew join public.workplaces w on w.id = ew.workplace_id
               where ew.employee_id = pr.id order by ew.assigned_at, w.name limit 1)) as place
      from public.profiles pr left join public.employee_details dt on dt.employee_id = pr.id
     where pr.role = 'employee'
       and (pr.is_active or exists (select 1 from public.attendance_events a where a.employee_id = pr.id and a.ist_date between m0 and m1))
     order by place nulls last, pr.full_name, pr.id
  loop
    return query
      select p.id, p.name, p.code, p.title, p.place, p.started_on, p.status, p.active, p.last_day,
             d.work_date, d.day_kind, d.leave_type, d.leave_paid, d.paid_minutes, d.worked_minutes, d.first_in, d.open_session
        from public.attendance_days(p.id, m0, m1) d
       order by d.work_date;
  end loop;
end $$;
revoke all on function public.monthly_statement(date) from public, anon;
grant execute on function public.monthly_statement(date) to authenticated;
