-- 0028 Phone push only during the person's work hours.
-- Employees get a push only while today's shift is on (from 15 minutes before it starts until it ends, IST).
-- Outside that, the notification stays in the in-app list and is pushed when the next window opens
-- (held for up to 16 hours). Admin and Super Users are management and are always pushed (alerts, requests).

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
  select exists (select 1 from shift_today, t
                  where t.tm >= shift_today.start_time - interval '15 minutes' and t.tm <= shift_today.end_time);
$$;
revoke all on function public.in_work_window(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.in_work_window(uuid, timestamptz) to service_role;

create or replace function public.claim_push_batch()
returns table(notification_id uuid, title text, body text, kind text, entity_id uuid, tokens text[])
language plpgsql security definer set search_path = '' as
$$
begin
  return query
  with claimed as (
    update public.notifications n set sent_at = now()
     where n.id in (select x.id from public.notifications x
                     join public.profiles p on p.id = x.recipient_id
                     where x.sent_at is null and x.created_at > now() - interval '16 hours'
                       and (p.role in ('admin','super_user') or public.in_work_window(x.recipient_id, now()))
                     order by x.created_at limit 100 for update of x skip locked)
    returning n.id, n.recipient_id, n.title, n.body, n.kind, n.entity_id
  )
  select c.id, c.title, c.body, c.kind, c.entity_id,
         coalesce(array_agg(t.token) filter (where t.token is not null), '{}')
    from claimed c left join public.push_tokens t on t.profile_id = c.recipient_id
   group by c.id, c.title, c.body, c.kind, c.entity_id;
end $$;
revoke all on function public.claim_push_batch() from public, anon, authenticated;
grant execute on function public.claim_push_batch() to service_role;
