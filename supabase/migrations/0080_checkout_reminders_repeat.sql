-- 0080 (owner, 31 Dec 2026): people on fixed hours are reminded 1 hour, 45, 30 and 15 minutes before their shift ends
-- and at the end, then every 30 minutes while they are still checked in (the automatic check-out, 2 hours after the
-- end, stops it). Phone push is otherwise held outside work hours, so a fresh check-out reminder is let through.
create or replace function public.notify_shift_ending(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer;
begin
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select a.employee_id, w.title,
         case w.stage
           when 'before' then 'Your shift ends at ' || t.at || '. Tick what you have done and check out.'
           when 'end' then 'Tick what you have done, then check out.'
           else 'Your shift ended at ' || t.at || '. Tick what you have done and check out.' end,
         'shift_end', a.id, w.key || a.id
    from public.attendance_events a
    join public.profiles p on p.id = a.employee_id and p.is_active and p.role = 'employee'
    join public.employee_details d on d.employee_id = a.employee_id and d.schedule_mode = 'fixed'
    cross join lateral (
      select (a.ist_date + f.shift_end) at time zone 'Asia/Kolkata' as ends
        from public.attendance_events f
       where f.employee_id = a.employee_id and f.ist_date = a.ist_date and f.shift_end is not null
       order by f.occurred_at, f.seq limit 1) s
    cross join lateral (select to_char(s.ends at time zone 'Asia/Kolkata', 'FMHH12:MI AM') as at) t
    cross join lateral (select floor(extract(epoch from p_now - s.ends) / 1800)::int as half_hours) h
    join lateral (
      select * from (values
        ('before', 'Your shift ends in 1 hour',     'shift-end-60:', interval '-60 minutes', interval '-45 minutes'),
        ('before', 'Your shift ends in 45 minutes', 'shift-end-45:', interval '-45 minutes', interval '-30 minutes'),
        ('before', 'Your shift ends in 30 minutes', 'shift-end-30:', interval '-30 minutes', interval '-15 minutes'),
        ('before', 'Your shift ends in 15 minutes', 'shift-end-15:', interval '-15 minutes', interval '0'),
        ('end',    'Your shift is ending',          'shift-end:',    interval '0',           interval '30 minutes')
      ) v(stage, title, key, opens, closes)
       where p_now >= s.ends + v.opens and p_now < s.ends + v.closes
      union all
      select 'after', 'Please check your tasks and check out', 'shift-over-' || h.half_hours || ':', null, null
       where h.half_hours >= 1
    ) w on true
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

-- push: a check-out reminder made in the last 10 minutes goes out whatever the hour (older held ones are not revived)
do $patch$
declare
  fn record;
  src text;
  mark text;
begin
  for fn in select * from (values
      ('public.claim_push_batch()'::regprocedure, 'or public.in_work_window(x.recipient_id, now())',
       'or (x.kind = ''shift_end'' and x.created_at > now() - interval ''10 minutes'') or public.in_work_window(x.recipient_id, now())'),
      ('public.push_on_notify()'::regprocedure, 'or public.in_work_window(n.recipient_id, now())',
       'or n.kind = ''shift_end'' or public.in_work_window(n.recipient_id, now())')
    ) v(proc, find, put) loop
    src := pg_get_functiondef(fn.proc);
    if position(fn.find in src) = 0 then raise exception '0080: % is not as expected', fn.proc; end if;
    execute replace(src, fn.find, fn.put);
  end loop;
end $patch$;
