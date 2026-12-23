-- 0055 (owner, 23 Dec 2026): flexible-hours people get the two-hourly reminder too.
-- They have no shift, so until now no phone push and no daily checklist ever reached them. Daily duties now appear on
-- the days they check in (never on other days, so nothing is counted as missed when they did not come). Their work window is: checked in today, not yet out.
create or replace function public.in_work_window(p_profile uuid, p_at timestamptz default now()) returns boolean
language sql stable security definer set search_path = '' as
$$
  select exists (
    select 1
      from public.shifts s
     where s.id = public.shift_for(p_profile, (p_at at time zone 'Asia/Kolkata')::date)
       and case when s.end_time >= s.start_time
                then (s.start_time < time '00:15' or (p_at at time zone 'Asia/Kolkata')::time >= s.start_time - interval '15 minutes')
                     and (p_at at time zone 'Asia/Kolkata')::time <= s.end_time
                else (p_at at time zone 'Asia/Kolkata')::time >= s.start_time - interval '15 minutes'
                     or (p_at at time zone 'Asia/Kolkata')::time <= s.end_time end)
  or exists (
    select 1
      from public.employee_details d
     where d.employee_id = p_profile and d.schedule_mode = 'flexible'
       and (select a.event_type from public.attendance_events a
             where a.employee_id = p_profile and a.ist_date = (p_at at time zone 'Asia/Kolkata')::date
             order by a.seq desc limit 1) = 'check_in');
$$;
revoke all on function public.in_work_window(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.in_work_window(uuid, timestamptz) to service_role;

-- take out the fixed-only join that 0053 added to the reminders
do $patch$
declare
  src text;
  joined constant text := $q$
      join public.employee_details d on d.employee_id = e.employee_id and d.schedule_mode = 'fixed'$q$;
begin
  select pg_get_functiondef('public.create_due_reminders()'::regprocedure) into src;
  if position(joined in src) = 0 then
    raise exception '0055: the fixed-only join was not found';
  end if;
  execute replace(src, joined, '');
end $patch$;

do $patch$
declare
  src text;
  old constant text := 'if public.shift_for(p_employee, p_date) is null then return 0; end if;';
begin
  select pg_get_functiondef('public.generate_checklist_occurrences(uuid,date)'::regprocedure) into src;
  if position(old in src) = 0 then
    raise exception '0055: the shift guard was not found';
  end if;
  execute replace(src, old, $q$if public.shift_for(p_employee, p_date) is null and not exists (
       select 1 from public.employee_details d
         join public.attendance_events a on a.employee_id = d.employee_id and a.ist_date = p_date and a.event_type = 'check_in'
        where d.employee_id = p_employee and d.schedule_mode = 'flexible') then
    return 0;
  end if;$q$);
end $patch$;
