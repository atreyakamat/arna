-- 0078 (owner, 29 Dec 2026): people on fixed hours are reminded 30 and 15 minutes before their shift ends, while they
-- are still checked in. The reminder at shift end (0053, 0070) stays. The same 5-minute job sends all three, so the
-- schedule is unchanged.
create or replace function public.notify_shift_ending(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer;
begin
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select a.employee_id, w.title,
         case when w.early then 'Your shift ends at ' || to_char(s.ends at time zone 'Asia/Kolkata', 'FMHH12:MI AM')
                                 || '. Tick what you have done and check out.'
              else 'Tick what you have done, then check out.' end,
         'shift_end', a.id, w.key || a.id
    from public.attendance_events a
    join public.profiles p on p.id = a.employee_id and p.is_active and p.role = 'employee'
    join public.employee_details d on d.employee_id = a.employee_id and d.schedule_mode = 'fixed'
    cross join lateral (
      select (a.ist_date + f.shift_end) at time zone 'Asia/Kolkata' as ends
        from public.attendance_events f
       where f.employee_id = a.employee_id and f.ist_date = a.ist_date and f.shift_end is not null
       order by f.occurred_at, f.seq limit 1) s
    join (values
      ('Your shift ends in 30 minutes', 'shift-end-30:', true,  interval '-30 minutes', interval '-15 minutes'),
      ('Your shift ends in 15 minutes', 'shift-end-15:', true,  interval '-15 minutes', interval '0'),
      ('Your shift is ending',          'shift-end:',    false, interval '0',           interval '30 minutes')
    ) w(title, key, early, opens, closes) on p_now >= s.ends + w.opens and p_now < s.ends + w.closes
   where a.event_type = 'check_in'
     and a.ist_date = (p_now at time zone 'Asia/Kolkata')::date
     and a.occurred_at < s.ends
     and not exists (select 1 from public.attendance_events l
                      where l.employee_id = a.employee_id and l.ist_date = a.ist_date and (l.occurred_at, l.seq) > (a.occurred_at, a.seq))
  on conflict (idempotency_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.notify_shift_ending(timestamptz) from public, anon, authenticated;
