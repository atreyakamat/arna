-- 0029 Alert management when someone has not checked in.
-- For every active employee with a shift today (their weekly pattern or a day change, not a day off or holiday), once the shift
-- start plus the late-grace period has passed, and until the shift ends, and there is no check-in today (IST), every active Admin
-- and Super User gets one flagged notification. One per person per day (idempotency key). Leave shows up as a day-off change, so
-- people on approved leave are not reported. Runs every 5 minutes (pg_cron); the notification then goes out as push like the others.

create or replace function public.notify_missing_checkins(p_at timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  d date := (p_at at time zone 'Asia/Kolkata')::date;
  tm time := (p_at at time zone 'Asia/Kolkata')::time;
  dow integer := extract(dow from (p_at at time zone 'Asia/Kolkata'))::integer;
  r record;
  n integer := 0;
  made integer;
begin
  if exists (select 1 from public.holidays where holiday_date = d) then return 0; end if;
  for r in
    select p.id, p.full_name, s.name as shift_name, s.start_time
      from public.profiles p
      left join public.schedule_overrides o on o.employee_id = p.id and o.override_date = d
      join public.shifts s on s.id = coalesce(
             o.shift_id,
             (select es.shift_id from public.employee_schedules es
               where es.employee_id = p.id and es.weekday = dow
                 and es.valid_from <= d and (es.valid_to is null or es.valid_to >= d) limit 1))
     where p.is_active and p.role = 'employee' and coalesce(o.is_off, false) = false
       and tm >= s.start_time + make_interval(mins => s.grace_minutes) and tm <= s.end_time
       and not exists (select 1 from public.attendance_events e where e.employee_id = p.id and e.ist_date = d and e.event_type = 'check_in')
  loop
    insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, idempotency_key)
    select m.id, r.full_name || ' has not checked in',
           r.full_name || ' was due at ' || to_char(r.start_time, 'HH12:MI AM') || ' (' || r.shift_name || ') and has not checked in yet.',
           'no_checkin', r.id, true, 'nocheckin:' || r.id || ':' || d || ':' || m.id
      from public.profiles m where m.role in ('admin', 'super_user') and m.is_active
    on conflict (idempotency_key) do nothing;
    get diagnostics made = row_count;
    n := n + made;
  end loop;
  return n;
end $$;
revoke all on function public.notify_missing_checkins(timestamptz) from public, anon, authenticated;
grant execute on function public.notify_missing_checkins(timestamptz) to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'arna-no-checkin';
    perform cron.schedule('arna-no-checkin', '*/5 * * * *', 'select public.notify_missing_checkins()');
  end if;
end $$;
