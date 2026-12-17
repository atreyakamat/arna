-- 0020: a new employee's very first check-in is allowed once and flagged "New to the job" (not counted late).
-- Also: the manager notification shows that note.

create or replace function public.record_attendance(
  p_workplace_id uuid,
  p_event_type public.attendance_event_type,
  p_gps_state text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_m double precision,
  p_reason text,
  p_idempotency_key text,
  p_exception_reason text default null
) returns public.attendance_events
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  w public.workplaces;
  existing public.attendance_events;
  last_ev public.attendance_events;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  verif public.attendance_verification;
  dist double precision;
  reason text := nullif(trim(coalesce(p_reason, '')), '');
  exc text := nullif(trim(coalesce(p_exception_reason, '')), '');
  sh public.shifts;
  sid uuid;
  late boolean := false;
  newhire boolean := false;
  blocked jsonb := '[]'::jsonb;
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
  if (reason is not null and length(reason) > 500) or (exc is not null and length(exc) > 500) then
    raise exception 'Reason is too long' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(emp::text, 0));

  select * into existing from public.attendance_events
   where employee_id = emp and idempotency_key = p_idempotency_key;
  if found then return existing; end if;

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

  -- Checkout blockers [4.2]: required checklist items still pending today.
  if p_event_type = 'check_out' then
    perform public.generate_checklist_occurrences(emp, today);
    select coalesce(jsonb_agg(jsonb_build_object('type', 'checklist', 'id', id, 'title', title_snapshot)
                              order by title_snapshot, id), '[]'::jsonb)
      into blocked
      from public.checklist_occurrences
     where employee_id = emp and scheduled_date = today and required_snapshot and status = 'pending';
    if jsonb_array_length(blocked) > 0 and (exc is null or length(exc) < 3) then
      raise exception 'Complete your required checklist items first, or check out as an exception with a reason'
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
      late := (now() at time zone 'Asia/Kolkata') >
              (today + sh.start_time) + make_interval(mins => sh.grace_minutes);
    end if;
    -- A person's very first check-in ever is never counted late and never blocked: when they were late or had no
    -- shift yet (duties and schedules start the day after they are added) it is allowed once and flagged for review.
    if not exists (select 1 from public.attendance_events where employee_id = emp and event_type = 'check_in') then
      newhire := late or sid is null;
      if newhire then late := false; end if;
    end if;
  end if;

  insert into public.attendance_events(
    employee_id, workplace_id, event_type, occurred_at, ist_date, latitude, longitude, location_accuracy_m,
    distance_from_workplace_m, verification, exception_reason, review_required, idempotency_key,
    is_late, shift_id, shift_start, shift_end, shift_grace_minutes)
  values (
    emp, p_workplace_id, p_event_type, now(), today, p_latitude, p_longitude, p_accuracy_m,
    dist, verif,
    case when verif <> 'verified' or newhire
         then nullif(concat_ws('; ', case when verif <> 'verified' then reason end,
                               case when newhire then 'New to the job (automatic)' end), '') end,
    verif <> 'verified' or newhire, p_idempotency_key,
    late, sh.id, sh.start_time, sh.end_time, sh.grace_minutes)
  returning * into row_out;

  if jsonb_array_length(blocked) > 0 then
    insert into public.checkout_exceptions(attendance_event_id, employee_id, reason, blocked_items)
    values (row_out.id, emp, exc, blocked);
  end if;
  return row_out;
end $$;

create or replace function public.notify_attendance() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare
  who text;
  place text;
  t text := to_char(new.occurred_at at time zone 'Asia/Kolkata', 'HH24:MI');
  verb text := case when new.event_type = 'check_in' then 'checked in' else 'checked out' end;
  flag text := null;
  body text;
begin
  if new.verification = 'manual_correction' then return new; end if; -- corrections are announced by their approval
  select full_name into who from public.profiles where id = new.employee_id;
  select name into place from public.workplaces where id = new.workplace_id;
  if new.verification = 'outside_geofence' then
    flag := format('Outside work area (%s m)', round(coalesce(new.distance_from_workplace_m, 0)));
  elsif new.verification in ('unverified_gps_unavailable', 'permission_denied') then
    flag := 'Location not confirmed';
  end if;
  if new.exception_reason like '%New to the job%' then
    flag := concat_ws(' · ', 'New to the job (first check-in)', flag);
  end if;
  if new.is_late then
    flag := concat_ws(' · ', format('Late (shift %s)', left(new.shift_start::text, 5)), flag);
  end if;
  body := concat_ws(' · ', t, place, flag);
  if new.exception_reason is not null and (new.verification <> 'verified' or new.exception_reason like '%New to the job%') then
    body := body || ' · “' || left(new.exception_reason, 200) || '”';
  end if;

  insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, payload, idempotency_key)
  select p.id, coalesce(who, 'Employee') || ' ' || verb, body, 'attendance', new.id, flag is not null,
         jsonb_build_object('employee_id', new.employee_id, 'event_type', new.event_type, 'verification', new.verification,
                            'is_late', new.is_late, 'ist_date', new.ist_date),
         'attendance:' || new.id || ':' || p.id
    from public.profiles p
   where p.role in ('admin', 'super_user') and p.is_active and p.id <> new.employee_id
  on conflict (idempotency_key) do nothing;
  return new;
end $$;
