-- 0070 (28 Dec 2026 go-live check): the "Your shift is ending" reminder reaches someone who checked out and in again.
-- Only the first check-in of a day carries the shift times. Since 0067 a person may check in more than once a day
-- (lunch, an errand), and whoever came back got no reminder. The day's own shift end is used for every check-in.
create or replace function public.notify_shift_ending(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer;
begin
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select a.employee_id, 'Your shift is ending',
         'Tick what you have done, then check out.', 'shift_end', a.id, 'shift-end:' || a.id
    from public.attendance_events a
    join public.profiles p on p.id = a.employee_id and p.is_active and p.role = 'employee'
    join public.employee_details d on d.employee_id = a.employee_id and d.schedule_mode = 'fixed'
    cross join lateral (
      select (a.ist_date + f.shift_end) at time zone 'Asia/Kolkata' as ends
        from public.attendance_events f
       where f.employee_id = a.employee_id and f.ist_date = a.ist_date and f.shift_end is not null
       order by f.occurred_at, f.seq limit 1) s
   where a.event_type = 'check_in'
     and a.ist_date = (p_now at time zone 'Asia/Kolkata')::date
     and p_now >= s.ends and p_now < s.ends + interval '30 minutes'
     and a.occurred_at < s.ends
     and not exists (select 1 from public.attendance_events l
                      where l.employee_id = a.employee_id and l.ist_date = a.ist_date and (l.occurred_at, l.seq) > (a.occurred_at, a.seq))
  on conflict (idempotency_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.notify_shift_ending(timestamptz) from public, anon, authenticated;
