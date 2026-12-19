-- 0036 offline check-in [SOW 3.2]: with no mobile network the phone keeps the tap (time + GPS) and sends it later.
-- The server still decides everything. What it adds: the phone's time is moved onto the server clock by the gap seen
-- at sending, a big gap or a clock change is flagged for review, entries older than 3 days or older than the newest
-- one on record are refused (the manager adds those as corrections), and every such entry is marked as sent later.

alter table public.attendance_events
  add column recorded_offline boolean not null default false,
  add column device_captured_at timestamptz,
  add column clock_offset_seconds integer,
  add column received_at timestamptz not null default now();

-- History stays immutable: the new columns join the protected set (only review fields may change).
create or replace function public.attendance_immutable() returns trigger language plpgsql set search_path = '' as
$$
begin
  if tg_op = 'DELETE' then
    raise exception 'attendance_events cannot be deleted' using errcode = '42501';
  end if;
  if (new.employee_id, new.workplace_id, new.event_type, new.occurred_at, new.latitude, new.longitude,
      new.location_accuracy_m, new.distance_from_workplace_m, new.verification, new.exception_reason,
      new.idempotency_key, new.created_at, new.ist_date, new.is_late, new.shift_id, new.shift_start,
      new.shift_end, new.shift_grace_minutes, new.checkout_note, new.recorded_offline, new.device_captured_at,
      new.clock_offset_seconds, new.received_at)
     is distinct from
     (old.employee_id, old.workplace_id, old.event_type, old.occurred_at, old.latitude, old.longitude,
      old.location_accuracy_m, old.distance_from_workplace_m, old.verification, old.exception_reason,
      old.idempotency_key, old.created_at, old.ist_date, old.is_late, old.shift_id, old.shift_start,
      old.shift_end, old.shift_grace_minutes, old.checkout_note, old.recorded_offline, old.device_captured_at,
      old.clock_offset_seconds, old.received_at) then
    raise exception 'attendance_events are immutable; only review fields can change' using errcode = '42501';
  end if;
  return new;
end $$;

drop function public.record_attendance(uuid, public.attendance_event_type, text, double precision, double precision, double precision, text, text, text, text);

-- Copied from 0032; changes are marked 0036 or sit in the offline block.
create function public.record_attendance(
  p_workplace_id uuid,
  p_event_type public.attendance_event_type,
  p_gps_state text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_m double precision,
  p_reason text,
  p_idempotency_key text,
  p_exception_reason text default null,
  p_note text default null,
  p_captured_at timestamptz default null,
  p_device_now timestamptz default null,
  p_clock_changed boolean default false
) returns public.attendance_events
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  w public.workplaces;
  existing public.attendance_events;
  last_ev public.attendance_events;
  offline boolean := p_captured_at is not null;
  offset_s integer;
  clock_note text;
  late_min integer;
  at timestamptz := now();
  today date;
  verif public.attendance_verification;
  dist double precision;
  reason text := nullif(trim(coalesce(p_reason, '')), '');
  exc text := nullif(trim(coalesce(p_exception_reason, '')), '');
  nt text := case when p_event_type = 'check_out' then nullif(trim(coalesce(p_note, '')), '') end;
  sh public.shifts;
  sid uuid;
  late boolean := false;
  newhire boolean := false;
  blocked jsonb := '[]'::jsonb;
  blocked_tasks jsonb := '[]'::jsonb;
  row_out public.attendance_events;
begin
  if emp is null or not public.is_ready() then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if (select role from public.profiles where id = emp) <> 'employee' then
    raise exception 'Only employees record attendance' using errcode = '42501';
  end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) not between 8 and 100 then
    raise exception 'A request key of 8-100 characters is required' using errcode = '22023';
  end if;
  if p_gps_state not in ('ok', 'unavailable', 'denied') then
    raise exception 'Unknown GPS state' using errcode = '22023';
  end if;
  if (reason is not null and length(reason) > 500) or (exc is not null and length(exc) > 500)
     or (nt is not null and length(nt) > 1000) then
    raise exception 'Reason is too long' using errcode = '22023';
  end if;

  if offline and p_device_now is null then
    raise exception 'The phone''s current time is needed with a saved check-in' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(emp::text, 0));

  select * into existing from public.attendance_events
   where employee_id = emp and idempotency_key = p_idempotency_key;
  if found then return existing; end if;

  -- Offline (0036): the phone saved the tap and sends it later. Its time is moved onto the server clock by the gap
  -- between the phone clock and the server at the moment of sending, and anything odd is flagged for review.
  if offline then
    offset_s := round(extract(epoch from now() - p_device_now))::integer;
    at := p_captured_at + (now() - p_device_now);
    if abs(offset_s) > 300 then
      clock_note := format('Phone clock was %s min off (automatic)', round(abs(offset_s) / 60.0)::integer);
    end if;
    if coalesce(p_clock_changed, false) or p_captured_at > p_device_now + interval '1 minute' or at > now() then
      clock_note := concat_ws('; ', clock_note, 'Phone clock was changed (automatic)');
      at := least(at, now());
    end if;
    -- Sent long after it was taken: always flagged for review. The phone time can be typed in, so it is never trusted alone.
    late_min := round(extract(epoch from now() - at) / 60.0)::integer;
    if late_min > 10 then
      clock_note := concat_ws('; ', clock_note, 'Sent ' ||
        case when late_min < 120 then late_min || ' min'
             when late_min < 1440 then round(late_min / 60.0)::integer || ' h'
             else round(late_min / 1440.0)::integer || case when round(late_min / 1440.0)::integer = 1 then ' day' else ' days' end end
        || ' after it was taken (automatic)');
    end if;
    if at < now() - interval '3 days' then
      raise exception 'This was saved on the phone more than 3 days ago. Ask your manager to add it as a correction.'
        using errcode = '55000';
    end if;
    if exists (select 1 from public.attendance_events where employee_id = emp and occurred_at > at) then
      raise exception 'A newer check-in or check-out is already recorded. Ask your manager to add this one as a correction.'
        using errcode = '55000';
    end if;
  end if;
  today := (at at time zone 'Asia/Kolkata')::date;

  select * into w from public.workplaces where id = p_workplace_id and is_active;
  if not found or not exists (select 1 from public.employee_workplaces
                               where employee_id = emp and workplace_id = p_workplace_id) then
    raise exception 'You are not assigned to this workplace' using errcode = '42501';
  end if;

  select * into last_ev from public.attendance_events where employee_id = emp and ist_date = today
   order by seq desc limit 1;
  if p_event_type = 'check_in' then
    if found and last_ev.event_type = 'check_in' then
      raise exception 'Already checked in' using errcode = '23505';
    end if;
  else
    if not found or last_ev.event_type <> 'check_in' then
      raise exception 'No open check-in to close' using errcode = '55000';
    end if;
    if last_ev.workplace_id is distinct from p_workplace_id and last_ev.workplace_id is not null then
      raise exception 'Check out at the workplace you checked in to' using errcode = '55000';
    end if;
  end if;

  if p_gps_state = 'ok' then
    if p_latitude is null or p_longitude is null
       or p_latitude not between -90 and 90 or p_longitude not between -180 and 180
       or (p_accuracy_m is not null and (p_accuracy_m < 0 or p_accuracy_m > 100000)) then
      raise exception 'Invalid coordinates' using errcode = '22023';
    end if;
    dist := public.distance_m(p_latitude, p_longitude, w.latitude, w.longitude);
    verif := case when dist <= w.geofence_radius_m then 'verified' else 'outside_geofence' end;
  else
    p_latitude := null; p_longitude := null; p_accuracy_m := null; dist := null;
    verif := case p_gps_state when 'denied' then 'permission_denied' else 'unverified_gps_unavailable' end;
  end if;

  if verif <> 'verified' and (reason is null or length(reason) < 3) then
    raise exception 'A reason is required' using errcode = '23514';
  end if;

  -- Checkout blockers [4.2]: required checklist items still pending today, and required one-time tasks / follow-ups
  -- that are open and due today or earlier (or have no due date).
  if p_event_type = 'check_out' then
    perform public.generate_checklist_occurrences(emp, today);
    select coalesce(jsonb_agg(jsonb_build_object('type', 'checklist', 'id', id, 'title', title_snapshot)
                              order by title_snapshot, id), '[]'::jsonb)
      into blocked
      from public.checklist_occurrences
     where employee_id = emp and scheduled_date = today and required_snapshot and status = 'pending';
    select coalesce(jsonb_agg(jsonb_build_object('type', 'task', 'id', id, 'title', title) order by title, id), '[]'::jsonb)
      into blocked_tasks
      from public.assigned_items
     where assignee_id = emp and public.item_is_active(status) and is_required
       and (due_date = today or (due_date is null and (created_at at time zone 'Asia/Kolkata')::date = today));
    blocked := blocked || blocked_tasks;
    if jsonb_array_length(blocked) > 0 and offline and (exc is null or length(exc) < 3) then
      exc := 'Checked out while offline (automatic)';  -- the phone could not ask; the manager sees it as an exception
    end if;
    if jsonb_array_length(blocked) > 0 and (exc is null or length(exc) < 3) then
      raise exception 'Complete your required items first, or check out as an exception with a reason'
        using errcode = '55006', detail = blocked::text;
    end if;
  else
    exc := null;
  end if;

  if p_event_type = 'check_in'
     and not exists (select 1 from public.attendance_events
                      where employee_id = emp and ist_date = today and event_type = 'check_in') then
    sid := public.shift_for(emp, today);
    if sid is not null then
      select * into sh from public.shifts where id = sid;
      late := (at at time zone 'Asia/Kolkata') >
              (today + sh.start_time) + make_interval(mins => sh.grace_minutes);
    end if;
    if not exists (select 1 from public.attendance_events where employee_id = emp and event_type = 'check_in') then
      newhire := late or sid is null;
      if newhire then late := false; end if;
    end if;
  end if;

  insert into public.attendance_events(
    employee_id, workplace_id, event_type, occurred_at, ist_date, latitude, longitude, location_accuracy_m,
    distance_from_workplace_m, verification, exception_reason, review_required, idempotency_key,
    is_late, shift_id, shift_start, shift_end, shift_grace_minutes, checkout_note,
    recorded_offline, device_captured_at, clock_offset_seconds)
  values (
    emp, p_workplace_id, p_event_type, at, today, p_latitude, p_longitude, p_accuracy_m,
    dist, verif,
    case when verif <> 'verified' or newhire or clock_note is not null
         then nullif(concat_ws('; ', case when verif <> 'verified' then reason end,
                               case when newhire then 'New to the job (automatic)' end, clock_note), '') end,
    verif <> 'verified' or newhire or clock_note is not null, p_idempotency_key,
    late, sh.id, sh.start_time, sh.end_time, sh.grace_minutes, nt,
    offline, p_captured_at, offset_s)
  returning * into row_out;

  if jsonb_array_length(blocked) > 0 then
    insert into public.checkout_exceptions(attendance_event_id, employee_id, reason, blocked_items)
    values (row_out.id, emp, exc, blocked);
  end if;
  return row_out;
end $$;

revoke all on function public.record_attendance(uuid, public.attendance_event_type, text, double precision, double precision, double precision, text, text, text, text, timestamptz, timestamptz, boolean) from public, anon;
grant execute on function public.record_attendance(uuid, public.attendance_event_type, text, double precision, double precision, double precision, text, text, text, text, timestamptz, timestamptz, boolean) to authenticated;

-- ---------- reports: say when a day's check-in or check-out was sent later from the phone ----------
-- Copied from 0033 with one more column, sent_later. monthly_work_report reads work_day_rows by column name and is unchanged.
drop function public.daily_work_report(date);
drop function public.work_day_rows(date, date);

create function public.work_day_rows(p_from date, p_to date)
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
              when r.first_in is null then 'absent'
              when r.c_due + r.t_due = 0 then 'no_duties'
              when r.c_done + r.t_done = r.c_due + r.t_due then 'complete'
              when r.c_done + r.t_done = 0 then 'not_done'
              else 'partial' end
    from r
$$;
revoke all on function public.work_day_rows(date, date) from public, anon, authenticated;

create function public.daily_work_report(p_date date)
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
     order by case w.status when 'absent' then 0 when 'not_done' then 1 when 'partial' then 2 when 'complete' then 3 when 'no_duties' then 4 else 5 end,
              p.full_name;
end $$;
revoke all on function public.daily_work_report(date) from public, anon;
grant execute on function public.daily_work_report(date) to authenticated;
