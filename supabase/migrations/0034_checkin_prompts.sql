-- 0034 Check-in prompts instead of reminders. Every 2 hours after a person checks in, and only inside their own shift hours
-- (each person has their own), they get one short prompt to open their list and tick what they have done. Nothing to
-- write. No prompt once they have checked out, outside their hours, or when nothing is left.
-- Fix: a shift starting before 00:15 wrapped round ("00:00 - 15 min" is 23:45), so it never counted as work time.
-- Shifts that run past midnight are counted too.
create or replace function public.in_work_window(p_profile uuid, p_at timestamptz default now()) returns boolean
language sql stable security definer set search_path = '' as
$$
  with t as (
    select (p_at at time zone 'Asia/Kolkata')::date as d,
           (p_at at time zone 'Asia/Kolkata')::time as tm,
           extract(dow from (p_at at time zone 'Asia/Kolkata'))::int as dow
  ), shift_today as (
    select s.start_time, s.end_time
      from t
      left join public.schedule_overrides o on o.employee_id = p_profile and o.override_date = t.d
      join public.shifts s on s.id = coalesce(
             o.shift_id,
             (select es.shift_id from public.employee_schedules es
               where es.employee_id = p_profile and es.weekday = t.dow
                 and es.valid_from <= t.d and (es.valid_to is null or es.valid_to >= t.d) limit 1))
     where coalesce(o.is_off, false) = false
  )
  select exists (select 1 from shift_today x, t
                  where case when x.end_time >= x.start_time
                             then (x.start_time < time '00:15' or t.tm >= x.start_time - interval '15 minutes') and t.tm <= x.end_time
                             else t.tm >= x.start_time - interval '15 minutes' or t.tm <= x.end_time end);
$$;
revoke all on function public.in_work_window(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.in_work_window(uuid, timestamptz) to service_role;

create or replace function public.create_due_reminders() returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  r record;
  things text[];
  n integer := 0;
  slot integer;
  made integer;
begin
  for r in
    select e.employee_id, e.id as checkin_id, e.occurred_at
      from public.attendance_events e
      join public.profiles p on p.id = e.employee_id and p.is_active and p.role = 'employee'
     where e.ist_date = today and e.event_type = 'check_in'
       and not exists (select 1 from public.attendance_events l
                        where l.employee_id = e.employee_id and l.ist_date = today and l.seq > e.seq)
       and e.occurred_at <= now() - interval '2 hours'
  loop
    continue when not public.in_work_window(r.employee_id, now());
    slot := floor(extract(epoch from (now() - r.occurred_at)) / 7200)::integer;
    perform public.generate_checklist_occurrences(r.employee_id, today);
    things := public.pending_things(r.employee_id, today);
    if cardinality(things) > 0 then
      insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
      values (r.employee_id,
              'Quick check-in: ' || case when cardinality(things) = 1 then '1 thing left' else cardinality(things) || ' things left' end,
              left('Open your list and tick what you have done. Left: ' || array_to_string(things[1:5], ', ')
                   || case when cardinality(things) > 5 then ' and ' || (cardinality(things) - 5) || ' more' else '' end, 300),
              'reminder', r.checkin_id, jsonb_build_object('count', cardinality(things), 'slot', slot),
              'reminder:' || r.checkin_id || ':' || slot)
      on conflict (idempotency_key) do nothing;
      get diagnostics made = row_count;
      n := n + made;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.create_due_reminders() from public, anon, authenticated;
