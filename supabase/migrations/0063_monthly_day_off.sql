-- 0063: the monthly task day for someone who is off on the 15th.
-- On the 15th every monthly task not yet ticked that month is listed as an optional extra (0060). Someone whose 15th is a
-- weekly day off, a holiday or leave never saw them, because no list is made on a day off. They now get those extra
-- lines on their first working day after the 15th, in the same month. Nothing else about the list changes.

create or replace function public.generate_checklist_occurrences(p_employee uuid, p_date date)
returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer; m integer := 0; monthly_day boolean;
begin
  if public.shift_for(p_employee, p_date) is null and not exists (
       select 1 from public.employee_details d
         join public.attendance_events a on a.employee_id = d.employee_id and a.ist_date = p_date and a.event_type = 'check_in'
        where d.employee_id = p_employee and d.schedule_mode = 'flexible') then
    return 0;
  end if;
  insert into public.checklist_occurrences(assignment_id, item_id, employee_id, scheduled_date, title_snapshot,
                                            required_snapshot, target_time_snapshot, source)
  select a.id, i.id, a.employee_id, p_date, i.title,
         coalesce(a.required_override, i.is_required),
         coalesce(a.target_time_override, i.target_time),
         case when coalesce(a.recurrence_override, i.recurrence_rule) ->> 'kind' = 'monthly' then 'monthly' else 'schedule' end
    from public.checklist_assignments a
    join public.checklist_items i on i.id = a.item_id
    join public.profiles p on p.id = a.employee_id and p.is_active
   where a.employee_id = p_employee and (a.is_active or a.ends_on >= p_date) and i.status = 'active'
     and a.starts_on <= p_date and (a.ends_on is null or a.ends_on >= p_date)
     and public.checklist_due_for(p_employee, coalesce(a.recurrence_override, i.recurrence_rule), p_date)
     -- a monthly duty already on another day of the same due window (ticked early, then leave moved the due day), or
     -- ticked on the monthly task day earlier that month, is not made again
     and not (coalesce(a.recurrence_override, i.recurrence_rule) ->> 'kind' = 'monthly' and exists (
           select 1 from public.checklist_occurrences o, lateral (select public.monthly_nominal_on_or_after(
                    (coalesce(a.recurrence_override, i.recurrence_rule) ->> 'day')::int, p_date) as nominal) n
            where o.assignment_id = a.id and o.employee_id = a.employee_id and o.scheduled_date <> p_date
              and (not o.extra or o.status = 'completed')
              and (o.scheduled_date between n.nominal - 7 and n.nominal
                   or (o.extra and o.scheduled_date <= n.nominal
                       and date_trunc('month', o.scheduled_date) = date_trunc('month', n.nominal)))))
  on conflict (assignment_id, employee_id, scheduled_date) do nothing;
  get diagnostics n = row_count;

  -- The monthly task day is the 15th. Someone off on the 15th (weekly day off, holiday, leave) gets it on their first
  -- working day after it, the same month (0063).
  monthly_day := extract(day from p_date) = 15 or (extract(day from p_date) > 15 and not exists (
    select 1 from generate_series(date_trunc('month', p_date)::date + 14, p_date - 1, interval '1 day') g(d)
     where public.shift_for(p_employee, g.d::date) is not null
        or exists (select 1 from public.attendance_events ae
                    where ae.employee_id = p_employee and ae.ist_date = g.d::date and ae.event_type = 'check_in')));
  if monthly_day then
    insert into public.checklist_occurrences(assignment_id, item_id, employee_id, scheduled_date, title_snapshot,
                                              required_snapshot, target_time_snapshot, source, extra)
    select a.id, i.id, a.employee_id, p_date, i.title, false, coalesce(a.target_time_override, i.target_time), 'as_required', true
      from public.checklist_assignments a
      join public.checklist_items i on i.id = a.item_id
      join public.profiles p on p.id = a.employee_id and p.is_active
     where a.employee_id = p_employee and (a.is_active or a.ends_on >= p_date) and i.status = 'active'
       and a.starts_on <= p_date and (a.ends_on is null or a.ends_on >= p_date)
       and coalesce(a.recurrence_override, i.recurrence_rule) ->> 'kind' = 'monthly'
       and not exists (select 1 from public.checklist_occurrences o
                        where o.assignment_id = a.id and o.status = 'completed'
                          and date_trunc('month', o.scheduled_date) = date_trunc('month', p_date))
       -- one extra line a month at most (0063)
       and not exists (select 1 from public.checklist_occurrences o
                        where o.assignment_id = a.id and o.employee_id = a.employee_id and o.extra
                          and date_trunc('month', o.scheduled_date) = date_trunc('month', p_date))
    on conflict (assignment_id, employee_id, scheduled_date) do nothing;
    get diagnostics m = row_count;
  end if;
  return n + m;
end $$;
revoke all on function public.generate_checklist_occurrences(uuid, date) from public, anon, authenticated;
