-- 0052 two kinds of employee: fixed schedule, or flexible hours.
--
--   fixed     follows a shift. Late, short, absent and "on track" are measured against it. This is everyone today.
--   flexible  a manager or reservations: no schedule, clocks in and out when they like, and Arna records the hours.
--             Never late, never absent (nothing was expected), and the statement counts the days they worked.
--
-- It is set when the person is added. Changing it later rewrites how every past day reads (a fixed person turned flexible
-- has every absence blanked; a flexible person turned fixed has absences invented), the same hole 0051 closed for shift
-- hours. So once a person has a schedule in force or any attendance, only the Admin can change it. And the two can never
-- disagree: a flexible person cannot be given a schedule, and nobody becomes flexible while a schedule is in force.

alter table public.employee_details
  add column schedule_mode text not null default 'fixed' check (schedule_mode in ('fixed', 'flexible'));

-- Not SECURITY DEFINER on purpose, for the reason given in 0050/0051: inside a definer function current_user is the owner,
-- so the "is this a client calling?" check would never be true. The reads it makes are allowed to management by RLS.
create or replace function public.guard_schedule_mode() returns trigger
language plpgsql set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if new.schedule_mode is not distinct from old.schedule_mode then return new; end if;

  -- true for everyone, the service role included: the two must never disagree
  if new.schedule_mode = 'flexible' and exists (
    select 1 from public.employee_schedules s
     where s.employee_id = old.employee_id and (s.valid_to is null or s.valid_to >= today)
  ) then
    raise exception 'Remove their schedule first: a person with flexible hours has none' using errcode = '23514';
  end if;

  if current_user not in ('anon', 'authenticated') then return new; end if;
  if public.is_admin() then return new; end if;
  if exists (select 1 from public.attendance_events a where a.employee_id = old.employee_id)
     or exists (select 1 from public.employee_schedules s where s.employee_id = old.employee_id and s.valid_from <= today) then
    raise exception 'This person already has attendance or a schedule, so only the Admin can change how they work' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists employee_details_guard_mode on public.employee_details;
create trigger employee_details_guard_mode
  before update on public.employee_details
  for each row execute function public.guard_schedule_mode();
revoke all on function public.guard_schedule_mode() from public, anon, authenticated;

create or replace function public.guard_schedule_for_flexible() returns trigger
language plpgsql set search_path = '' as
$$
begin
  if exists (select 1 from public.employee_details d where d.employee_id = new.employee_id and d.schedule_mode = 'flexible') then
    raise exception 'This person has flexible hours. Switch them to a fixed schedule before giving them one' using errcode = '23514';
  end if;
  return new;
end $$;

drop trigger if exists employee_schedules_guard_flexible on public.employee_schedules;
create trigger employee_schedules_guard_flexible
  before insert or update on public.employee_schedules
  for each row execute function public.guard_schedule_for_flexible();
revoke all on function public.guard_schedule_for_flexible() from public, anon, authenticated;

-- The statement says who is flexible, so the day codes follow the mode (statement.ts).
drop function if exists public.monthly_statement(date);
create function public.monthly_statement(p_month date)
returns table(
  employee_id uuid, full_name text, employee_code text, job_title text, workplace_name text, started date,
  employment_status text, is_active boolean, last_attended date, schedule_mode text,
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
           coalesce(dt.schedule_mode, 'fixed') as mode,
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
      select p.id, p.name, p.code, p.title, p.place, p.started_on, p.status, p.active, p.last_day, p.mode,
             d.work_date, d.day_kind, d.leave_type, d.leave_paid, d.paid_minutes, d.worked_minutes, d.first_in, d.open_session
        from public.attendance_days(p.id, m0, m1) d
       order by d.work_date;
  end loop;
end $$;
revoke all on function public.monthly_statement(date) from public, anon;
grant execute on function public.monthly_statement(date) to authenticated;
