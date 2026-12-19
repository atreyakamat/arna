-- 0039: "Not in yet". Today, while a person's shift is still running and they have not checked in, the work report shows
-- "Not in yet" instead of "Absent". When the shift has ended without a check-in it becomes "Absent". Past days are unchanged.
-- work_day_rows is the one source for the daily and the monthly report, so the monthly absent count never counts a day that is still going.
-- Copied from 0036 with one changed branch (status). daily_work_report only gets a new sort position.

create or replace function public.work_day_rows(p_from date, p_to date)
returns table(
  employee_id uuid, report_date date, shift_name text, shift_start time, shift_end time, day_kind text,
  first_in timestamptz, last_out timestamptz, is_late boolean, checkout_note text, sent_later boolean,
  checklist_due integer, checklist_done integer, checklist_done_late integer, checklist_on_time integer,
  tasks_due integer, tasks_done integer, missed text[], status text)
language sql stable security definer set search_path = '' as
$$
  with days as (select g::date as d from generate_series(p_from, p_to, interval '1 day') g),
  base as (
    select p.id as emp, days.d, public.shift_for(p.id, days.d) as sid
      from public.profiles p cross join days
     where p.role = 'employee' and p.is_active
  ), r as (
    select b.emp, b.d, s.name as shift_name, s.start_time, s.end_time,
           case when b.sid is not null then 'working'
                when o.leave_request_id is not null then 'leave'
                when h.holiday_date is not null then 'holiday' else 'off' end as day_kind,
           att.first_in, att.last_out, coalesce(att.late, false) as late, att.note, coalesce(att.sent_later, false) as sent_later,
           coalesce(c.due, 0)::int as c_due, coalesce(c.done, 0)::int as c_done, coalesce(c.done_late, 0)::int as c_late,
           coalesce(c.on_time, 0)::int as c_on_time,
           coalesce(t.due, 0)::int as t_due, coalesce(t.done, 0)::int as t_done,
           coalesce(c.missed, '{}') || coalesce(t.missed, '{}') as missed
      from base b
      left join public.shifts s on s.id = b.sid
      left join public.schedule_overrides o on o.employee_id = b.emp and o.override_date = b.d
      left join public.holidays h on h.holiday_date = b.d
      left join lateral (
        select min(a.occurred_at) filter (where a.event_type = 'check_in') as first_in,
               max(a.occurred_at) filter (where a.event_type = 'check_out') as last_out,
               bool_or(a.is_late) filter (where a.event_type = 'check_in') as late,
               (array_agg(a.checkout_note order by a.seq desc) filter (where a.event_type = 'check_out' and a.checkout_note is not null))[1] as note,
               bool_or(a.recorded_offline) as sent_later
          from public.attendance_events a where a.employee_id = b.emp and a.ist_date = b.d
      ) att on true
      left join lateral (
        select count(*) filter (where x.status <> 'waived') as due,
               count(*) filter (where x.status = 'completed' and (x.completed_at at time zone 'Asia/Kolkata')::date <= b.d) as done,
               count(*) filter (where x.status = 'completed' and (x.completed_at at time zone 'Asia/Kolkata')::date > b.d) as done_late,
               count(*) filter (where x.status = 'completed' and (x.completed_at at time zone 'Asia/Kolkata')::date <= b.d
                                  and (x.target_time_snapshot is null or (x.completed_at at time zone 'Asia/Kolkata')::time <= x.target_time_snapshot)) as on_time,
               array_agg(x.title_snapshot order by x.title_snapshot)
                 filter (where x.status = 'pending' or (x.status = 'completed' and (x.completed_at at time zone 'Asia/Kolkata')::date > b.d)) as missed
          from public.checklist_occurrences x where x.employee_id = b.emp and x.scheduled_date = b.d
      ) c on true
      left join lateral (
        select count(*) as due,
               count(*) filter (where (i.status = 'done' and (i.completed_at at time zone 'Asia/Kolkata')::date <= b.d)
                                   or (i.status = 'submitted' and (i.submitted_at at time zone 'Asia/Kolkata')::date <= b.d)) as done,
               array_agg(i.title order by i.title)
                 filter (where not ((i.status = 'done' and (i.completed_at at time zone 'Asia/Kolkata')::date <= b.d)
                                 or (i.status = 'submitted' and (i.submitted_at at time zone 'Asia/Kolkata')::date <= b.d))) as missed
          from public.assigned_items i
         where i.assignee_id = b.emp and i.kind <> 'info' and i.status <> 'cancelled' and i.due_date = b.d
      ) t on true
  )
  select r.emp, r.d, r.shift_name, r.start_time, r.end_time, r.day_kind, r.first_in, r.last_out, r.late, r.note, r.sent_later,
         r.c_due, r.c_done, r.c_late, r.c_on_time, r.t_due, r.t_done, r.missed,
         case when r.first_in is null and r.day_kind <> 'working' then r.day_kind
              when r.first_in is null then
                case when r.d = (now() at time zone 'Asia/Kolkata')::date and r.end_time is not null
                          and (r.end_time < r.start_time or (now() at time zone 'Asia/Kolkata')::time <= r.end_time)
                     then 'not_in_yet' else 'absent' end
              when r.c_due + r.t_due = 0 then 'no_duties'
              when r.c_done + r.t_done = r.c_due + r.t_due then 'complete'
              when r.c_done + r.t_done = 0 then 'not_done'
              else 'partial' end
    from r
$$;
revoke all on function public.work_day_rows(date, date) from public, anon, authenticated;

create or replace function public.daily_work_report(p_date date)
returns table(
  employee_id uuid, full_name text, employee_code text, department text,
  shift_name text, shift_start time, shift_end time, day_kind text,
  first_in timestamptz, last_out timestamptz, is_late boolean, checkout_note text, sent_later boolean,
  checklist_due integer, checklist_done integer, checklist_done_late integer, checklist_on_time integer,
  tasks_due integer, tasks_done integer, missed text[], status text)
language plpgsql security definer set search_path = '' as
$$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_date is null or p_date > today or p_date < today - 366 then
    raise exception 'Choose a day in the last year, up to today' using errcode = '22023';
  end if;
  perform public.fill_checklist_days(p_date, p_date);
  return query
    select w.employee_id, p.full_name, ed.employee_code, ed.department,
           w.shift_name, w.shift_start, w.shift_end, w.day_kind, w.first_in, w.last_out, w.is_late, w.checkout_note, w.sent_later,
           w.checklist_due, w.checklist_done, w.checklist_done_late, w.checklist_on_time, w.tasks_due, w.tasks_done, w.missed, w.status
      from public.work_day_rows(p_date, p_date) w
      join public.profiles p on p.id = w.employee_id
      left join public.employee_details ed on ed.employee_id = w.employee_id
     order by case w.status when 'absent' then 0 when 'not_in_yet' then 1 when 'not_done' then 2 when 'partial' then 3
                            when 'complete' then 4 when 'no_duties' then 5 else 6 end,
              p.full_name;
end $$;
revoke all on function public.daily_work_report(date) from public, anon;
grant execute on function public.daily_work_report(date) to authenticated;
