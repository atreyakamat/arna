-- 0033 Daily work report, monthly report, carry-forward of missed duties, nightly duty lists.
--  * The daily work report is worked out from what people actually did (attendance, checklist ticks, tasks), not typed in.
--    Only an Admin or Super User can see it. One row per active employee per day.
--  * Day status: off / leave / holiday (no shift), absent (shift but no check-in), no_duties (present, nothing due),
--    complete (everything due was done that day), partial (some), not_done (none).
--    A duty ticked later (carried forward) shows as "done late" and does not make that day complete.
--  * The monthly report adds the days up per person, plus one-time tasks and follow-ups given that month, and a per-duty
--    breakdown (who fell short on which duty, and how often it repeats).
--  * Carry-forward: an employee sees duties they did not tick in the last 7 days and can tick them now (counted late).
--  * Every day's duty lists are made just after midnight IST, so a day nobody opened the app still counts.

-- ---------- nightly duty lists ----------
create or replace function public.generate_all_checklist_days(p_date date) returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer := 0; e uuid;
begin
  for e in select id from public.profiles where role = 'employee' and is_active loop
    n := n + public.generate_checklist_occurrences(e, p_date);
  end loop;
  return n;
end $$;
revoke all on function public.generate_all_checklist_days(date) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'arna-duty-lists';
    -- 18:31 UTC = 00:01 IST
    perform cron.schedule('arna-duty-lists', '31 18 * * *',
      $job$select public.generate_all_checklist_days((now() at time zone 'Asia/Kolkata')::date)$job$);
  end if;
end $$;

-- ---------- carry-forward ----------
create or replace function public.my_missed_checklist() returns setof public.checklist_occurrences
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  d date;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  for d in select g::date from generate_series(today - 7, today - 1, interval '1 day') g loop
    perform public.generate_checklist_occurrences(emp, d);
  end loop;
  return query select * from public.checklist_occurrences
    where employee_id = emp and status = 'pending' and scheduled_date between today - 7 and today - 1
    order by scheduled_date desc, target_time_snapshot nulls last, title_snapshot, id;
end $$;

create or replace function public.complete_missed_checklist_item(p_occurrence uuid) returns public.checklist_occurrences
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  o public.checklist_occurrences;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(emp::text, 1));
  select * into o from public.checklist_occurrences where id = p_occurrence and employee_id = emp for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if o.scheduled_date >= today then raise exception 'Use today''s list for today''s items' using errcode = '55000'; end if;
  if o.scheduled_date < today - 7 then raise exception 'Only the last 7 days can be caught up' using errcode = '55000'; end if;
  if o.status = 'waived' then raise exception 'This item was waived by management' using errcode = '55000'; end if;
  if o.status = 'pending' then
    update public.checklist_occurrences set status = 'completed', completed_at = now(), completed_by = emp
     where id = o.id returning * into o;
    insert into public.checklist_completions(occurrence_id, actor_id, action) values (o.id, emp, 'complete');
  end if;
  return o;
end $$;
revoke all on function public.my_missed_checklist(), public.complete_missed_checklist_item(uuid) from public, anon;
grant execute on function public.my_missed_checklist(), public.complete_missed_checklist_item(uuid) to authenticated;

-- ---------- one row per employee per day (internal; the reports below gate access) ----------
create or replace function public.work_day_rows(p_from date, p_to date)
returns table(
  employee_id uuid, report_date date, shift_name text, shift_start time, shift_end time, day_kind text,
  first_in timestamptz, last_out timestamptz, is_late boolean, checkout_note text,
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
           att.first_in, att.last_out, coalesce(att.late, false) as late, att.note,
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
               (array_agg(a.checkout_note order by a.seq desc) filter (where a.event_type = 'check_out' and a.checkout_note is not null))[1] as note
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
  select r.emp, r.d, r.shift_name, r.start_time, r.end_time, r.day_kind, r.first_in, r.last_out, r.late, r.note,
         r.c_due, r.c_done, r.c_late, r.c_on_time, r.t_due, r.t_done, r.missed,
         case when r.first_in is null and r.day_kind <> 'working' then r.day_kind
              when r.first_in is null then 'absent'
              when r.c_due + r.t_due = 0 then 'no_duties'
              when r.c_done + r.t_done = r.c_due + r.t_due then 'complete'
              when r.c_done + r.t_done = 0 then 'not_done'
              else 'partial' end
    from r
$$;
revoke all on function public.work_day_rows(date, date) from public, anon, authenticated;

-- Make the duty lists for past days that nobody opened (within the last 62 days), so a skipped day counts as missed.
create or replace function public.fill_checklist_days(p_from date, p_to date) returns void
language plpgsql security definer set search_path = '' as
$$
declare d date; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for d in select g::date from generate_series(greatest(p_from, today - 62), least(p_to, today), interval '1 day') g loop
    perform public.generate_all_checklist_days(d);
  end loop;
end $$;
revoke all on function public.fill_checklist_days(date, date) from public, anon, authenticated;

-- ---------- daily work report (Admin and Super User only) ----------
create or replace function public.daily_work_report(p_date date)
returns table(
  employee_id uuid, full_name text, employee_code text, department text,
  shift_name text, shift_start time, shift_end time, day_kind text,
  first_in timestamptz, last_out timestamptz, is_late boolean, checkout_note text,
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
           w.shift_name, w.shift_start, w.shift_end, w.day_kind, w.first_in, w.last_out, w.is_late, w.checkout_note,
           w.checklist_due, w.checklist_done, w.checklist_done_late, w.checklist_on_time, w.tasks_due, w.tasks_done, w.missed, w.status
      from public.work_day_rows(p_date, p_date) w
      join public.profiles p on p.id = w.employee_id
      left join public.employee_details ed on ed.employee_id = w.employee_id
     order by case w.status when 'absent' then 0 when 'not_done' then 1 when 'partial' then 2 when 'complete' then 3 when 'no_duties' then 4 else 5 end,
              p.full_name;
end $$;

-- ---------- monthly report (Admin and Super User only) ----------
create or replace function public.monthly_work_report(p_month date)
returns table(
  employee_id uuid, full_name text, employee_code text, department text,
  working_days integer, present_days integer, late_days integer, absent_days integer,
  complete_days integer, partial_days integer, not_done_days integer,
  checklist_due integer, checklist_done integer, checklist_done_late integer, checklist_on_time integer, checklist_missed integer,
  tasks_given integer, follow_ups_given integer, info_given integer,
  done_on_time integer, done_late integer, still_open integer, awaiting_approval integer, closed_by_management integer)
language plpgsql security definer set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_month is null or m0 > today or m0 < (date_trunc('month', today) - interval '12 months')::date then
    raise exception 'Choose a month in the last year' using errcode = '22023';
  end if;
  perform public.fill_checklist_days(m0, least(m1, today));
  return query
    with w as (select * from public.work_day_rows(m0, least(m1, today))),
    days as (
      select w.employee_id as emp,
             count(*) filter (where w.day_kind = 'working')::int as working,
             count(*) filter (where w.first_in is not null)::int as present,
             count(*) filter (where w.is_late)::int as late,
             count(*) filter (where w.status = 'absent')::int as absent,
             count(*) filter (where w.status = 'complete')::int as complete,
             count(*) filter (where w.status = 'partial')::int as partial,
             count(*) filter (where w.status = 'not_done')::int as not_done,
             sum(w.checklist_due)::int as c_due, sum(w.checklist_done)::int as c_done, sum(w.checklist_done_late)::int as c_late,
             sum(w.checklist_on_time)::int as c_on_time
        from w group by w.employee_id
    ), items as (
      select i.assignee_id as emp,
             count(*) filter (where i.kind = 'task')::int as tasks,
             count(*) filter (where i.kind = 'follow_up')::int as follow_ups,
             count(*) filter (where i.kind = 'info')::int as info,
             count(*) filter (where i.kind <> 'info' and i.status = 'done'
                                and (i.due_date is null or (i.completed_at at time zone 'Asia/Kolkata')::date <= i.due_date))::int as on_time,
             count(*) filter (where i.kind <> 'info' and i.status = 'done' and i.due_date is not null
                                and (i.completed_at at time zone 'Asia/Kolkata')::date > i.due_date)::int as late,
             count(*) filter (where i.kind <> 'info' and public.item_is_active(i.status))::int as open,
             count(*) filter (where i.status = 'submitted')::int as waiting,
             count(*) filter (where i.status = 'cancelled')::int as closed
        from public.assigned_items i
       where (i.created_at at time zone 'Asia/Kolkata')::date between m0 and m1
       group by i.assignee_id
    )
    select p.id, p.full_name, ed.employee_code, ed.department,
           coalesce(d.working, 0), coalesce(d.present, 0), coalesce(d.late, 0), coalesce(d.absent, 0),
           coalesce(d.complete, 0), coalesce(d.partial, 0), coalesce(d.not_done, 0),
           coalesce(d.c_due, 0), coalesce(d.c_done, 0), coalesce(d.c_late, 0), coalesce(d.c_on_time, 0),
           coalesce(d.c_due - d.c_done - d.c_late, 0),
           coalesce(it.tasks, 0), coalesce(it.follow_ups, 0), coalesce(it.info, 0),
           coalesce(it.on_time, 0), coalesce(it.late, 0), coalesce(it.open, 0), coalesce(it.waiting, 0), coalesce(it.closed, 0)
      from public.profiles p
      left join days d on d.emp = p.id
      left join items it on it.emp = p.id
      left join public.employee_details ed on ed.employee_id = p.id
     where p.role = 'employee' and (p.is_active or it.emp is not null)
     order by p.full_name;
end $$;

-- Per person and duty: how often it was due, done on the day, done late, missed, and how it repeats.
create or replace function public.monthly_checklist_breakdown(p_month date)
returns table(employee_id uuid, full_name text, item_id uuid, title text, recurrence jsonb, is_required boolean,
              due integer, done integer, done_late integer, missed integer)
language plpgsql security definer set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_month is null or m0 > today or m0 < (date_trunc('month', today) - interval '12 months')::date then
    raise exception 'Choose a month in the last year' using errcode = '22023';
  end if;
  perform public.fill_checklist_days(m0, least(m1, today));
  return query
    select o.employee_id, p.full_name, o.item_id, max(o.title_snapshot),
           (select coalesce(a.recurrence_override, ci.recurrence_rule) from public.checklist_assignments a
              join public.checklist_items ci on ci.id = a.item_id
             where a.item_id = o.item_id and a.employee_id = o.employee_id
             order by a.is_active desc, a.starts_on desc limit 1),
           bool_or(o.required_snapshot),
           count(*)::int,
           count(*) filter (where o.status = 'completed' and (o.completed_at at time zone 'Asia/Kolkata')::date <= o.scheduled_date)::int,
           count(*) filter (where o.status = 'completed' and (o.completed_at at time zone 'Asia/Kolkata')::date > o.scheduled_date)::int,
           count(*) filter (where o.status = 'pending')::int
      from public.checklist_occurrences o
      join public.profiles p on p.id = o.employee_id
     where o.scheduled_date between m0 and least(m1, today) and o.status <> 'waived'
     group by o.employee_id, p.full_name, o.item_id
     order by p.full_name, count(*) filter (where o.status = 'pending') desc, max(o.title_snapshot);
end $$;

-- One-time tasks and follow-ups given in the month, for the "who fell short" list.
create or replace function public.monthly_task_list(p_month date)
returns table(id uuid, employee_id uuid, full_name text, kind text, title text, due_date date, status text,
              requires_approval boolean, completed_at timestamptz, on_time boolean)
language plpgsql security definer set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_month is null or m0 > today or m0 < (date_trunc('month', today) - interval '12 months')::date then
    raise exception 'Choose a month in the last year' using errcode = '22023';
  end if;
  return query
    select i.id, i.assignee_id, p.full_name, i.kind, i.title, i.due_date, i.status, i.requires_approval, i.completed_at,
           case when i.status <> 'done' then null
                else i.due_date is null or (i.completed_at at time zone 'Asia/Kolkata')::date <= i.due_date end
      from public.assigned_items i join public.profiles p on p.id = i.assignee_id
     where i.kind <> 'info' and (i.created_at at time zone 'Asia/Kolkata')::date between m0 and m1
     order by p.full_name, i.created_at;
end $$;

revoke all on function public.daily_work_report(date), public.monthly_work_report(date),
  public.monthly_checklist_breakdown(date), public.monthly_task_list(date) from public, anon;
grant execute on function public.daily_work_report(date), public.monthly_work_report(date),
  public.monthly_checklist_breakdown(date), public.monthly_task_list(date) to authenticated;
