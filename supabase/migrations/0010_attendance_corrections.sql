-- 0010 attendance corrections and review [SOW 3.4, 3.5].
--  * Employees request a correction (RPC); Admin or Super User approves or rejects (RPC).
--  * Approving appends a new 'manual_correction' event. The original event is never edited.
--  * review_attendance marks an exception as reviewed (the only change allowed on an event).
--  * record_attendance is re-created so only TODAY's events decide the open session.

create or replace function public.record_attendance(
  p_workplace_id uuid,
  p_event_type public.attendance_event_type,
  p_gps_state text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_m double precision,
  p_reason text,
  p_idempotency_key text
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
  sh public.shifts;
  sid uuid;
  late boolean := false;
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
  if reason is not null and length(reason) > 500 then
    raise exception 'Reason is too long' using errcode = '22023';
  end if;

  -- one request at a time per employee: makes the session checks and the retry check race-free
  perform pg_advisory_xact_lock(hashtextextended(emp::text, 0));

  select * into existing from public.attendance_events
   where employee_id = emp and idempotency_key = p_idempotency_key;
  if found then return existing; end if; -- a retried request returns the original result

  select * into w from public.workplaces where id = p_workplace_id and is_active;
  if not found or not exists (select 1 from public.employee_workplaces
                               where employee_id = emp and workplace_id = p_workplace_id) then
    raise exception 'You are not assigned to this workplace' using errcode = '42501';
  end if;

  -- Only today's events decide the session state, so an approved correction for another day can never
  -- change whether the employee is checked in right now.
  select * into last_ev from public.attendance_events where employee_id = emp and ist_date = today
   order by seq desc limit 1;
  -- A session is open only on the day it started (no overnight shifts); older ones never block a new day.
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

  -- every outcome except a verified one needs a reason, and the record is flagged for management review
  if verif <> 'verified' and (reason is null or length(reason) < 3) then
    raise exception 'A reason is required' using errcode = '23514';
  end if;

  -- Late flag: first check-in of the IST day only, against the shift in force today, with the grace snapshot.
  if p_event_type = 'check_in'
     and not exists (select 1 from public.attendance_events
                      where employee_id = emp and ist_date = today and event_type = 'check_in') then
    sid := public.shift_for(emp, today);
    if sid is not null then
      select * into sh from public.shifts where id = sid;
      late := (now() at time zone 'Asia/Kolkata') >
              (today + sh.start_time) + make_interval(mins => sh.grace_minutes);
    end if;
  end if;

  insert into public.attendance_events(
    employee_id, workplace_id, event_type, occurred_at, ist_date, latitude, longitude, location_accuracy_m,
    distance_from_workplace_m, verification, exception_reason, review_required, idempotency_key,
    is_late, shift_id, shift_start, shift_end, shift_grace_minutes)
  values (
    emp, p_workplace_id, p_event_type, now(), today, p_latitude, p_longitude, p_accuracy_m,
    dist, verif, case when verif <> 'verified' then reason end, verif <> 'verified', p_idempotency_key,
    late, sh.id, sh.start_time, sh.end_time, sh.grace_minutes)
  returning * into row_out;
  return row_out;
end $$;

-- one pending request per event, and one per identical "missed punch", so a double tap cannot duplicate
create unique index attendance_corrections_one_pending_event
  on public.attendance_corrections(employee_id, attendance_event_id)
  where status = 'pending' and attendance_event_id is not null;
create unique index attendance_corrections_one_pending_missed
  on public.attendance_corrections(employee_id, requested_event_type, requested_time)
  where status = 'pending' and attendance_event_id is null;
alter table public.attendance_corrections
  add constraint attendance_corrections_reason_len check (length(trim(reason)) between 3 and 500),
  add constraint attendance_corrections_note_len check (decision_note is null or length(decision_note) <= 500),
  add constraint attendance_corrections_decided check ((status = 'pending') = (decided_at is null));

-- Decided corrections are history: nothing may change them afterwards.
create or replace function public.corrections_guard() returns trigger language plpgsql set search_path = '' as
$$
begin
  if tg_op = 'DELETE' then raise exception 'corrections cannot be deleted' using errcode = '42501'; end if;
  if old.status <> 'pending' then raise exception 'a decided correction cannot change' using errcode = '42501'; end if;
  return new;
end $$;
create trigger attendance_corrections_guard before update or delete on public.attendance_corrections
  for each row execute function public.corrections_guard();

create or replace function public.request_correction(
  p_event_id uuid, p_event_type public.attendance_event_type, p_requested_time timestamptz, p_reason text
) returns public.attendance_corrections
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  reason text := trim(coalesce(p_reason, ''));
  ev public.attendance_events;
  row_out public.attendance_corrections;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if (select role from public.profiles where id = emp) <> 'employee' then
    raise exception 'Only employees request corrections' using errcode = '42501';
  end if;
  if length(reason) not between 3 and 500 then raise exception 'A reason of 3-500 characters is required' using errcode = '22023'; end if;
  if p_requested_time is null or p_requested_time > now() + interval '5 minutes'
     or p_requested_time < now() - interval '30 days' then
    raise exception 'The time must be within the last 30 days and not in the future' using errcode = '22023';
  end if;
  if p_event_id is not null then
    select * into ev from public.attendance_events where id = p_event_id and employee_id = emp;
    if not found then raise exception 'That record is not yours' using errcode = '42501'; end if;
  end if;
  if (select count(*) from public.attendance_corrections where employee_id = emp and status = 'pending') >= 10 then
    raise exception 'You already have 10 requests waiting' using errcode = '55000';
  end if;
  begin
    insert into public.attendance_corrections(employee_id, attendance_event_id, requested_event_type, requested_time, reason)
    values (emp, p_event_id, p_event_type, p_requested_time, reason) returning * into row_out;
  exception when unique_violation then
    raise exception 'You already asked for this correction' using errcode = '23505';
  end;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (emp, 'attendance.correction_requested', 'attendance_correction', row_out.id,
          format('Requested %s at %s', p_event_type, to_char(p_requested_time at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI')));
  return row_out;
end $$;

create or replace function public.decide_correction(p_id uuid, p_approve boolean, p_note text)
returns public.attendance_corrections
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  c public.attendance_corrections;
  ev public.attendance_events;
  note text := nullif(trim(coalesce(p_note, '')), '');
  wp uuid;
  new_ev uuid;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'Decision required' using errcode = '22023'; end if;
  if note is not null and length(note) > 500 then raise exception 'Note is too long' using errcode = '22023'; end if;
  if not p_approve and note is null then raise exception 'Say why it was rejected' using errcode = '23514'; end if;

  select * into c from public.attendance_corrections where id = p_id for update;
  if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
  if c.status <> 'pending' then raise exception 'Already decided' using errcode = '55000'; end if;
  if c.employee_id = me then raise exception 'You cannot decide your own request' using errcode = '42501'; end if;

  if p_approve then
    if c.attendance_event_id is not null then
      select * into ev from public.attendance_events where id = c.attendance_event_id;
      wp := ev.workplace_id;
    else
      select workplace_id into wp from public.employee_workplaces where employee_id = c.employee_id
       order by assigned_at limit 1;
    end if;
    insert into public.attendance_events(
      employee_id, workplace_id, event_type, occurred_at, ist_date, verification, exception_reason, review_required,
      reviewed_at, reviewed_by, review_note, idempotency_key)
    values (
      c.employee_id, wp, c.requested_event_type, c.requested_time, (c.requested_time at time zone 'Asia/Kolkata')::date,
      'manual_correction', c.reason, false, now(), me, note, 'correction:' || c.id::text)
    returning id into new_ev;
  end if;

  update public.attendance_corrections
     set status = case when p_approve then 'approved' else 'rejected' end, decision_note = note,
         decided_by = me, decided_at = now()
   where id = p_id returning * into c;

  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, case when p_approve then 'attendance.correction_approved' else 'attendance.correction_rejected' end,
          'attendance_correction', c.id,
          format('%s %s correction for %s', case when p_approve then 'Approved' else 'Rejected' end, c.requested_event_type,
                 (select full_name from public.profiles where id = c.employee_id)));
  return c;
end $$;

create or replace function public.review_attendance(p_event_id uuid, p_note text)
returns public.attendance_events
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  note text := nullif(trim(coalesce(p_note, '')), '');
  row_out public.attendance_events;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if note is not null and length(note) > 500 then raise exception 'Note is too long' using errcode = '22023'; end if;
  update public.attendance_events set reviewed_at = now(), reviewed_by = me, review_note = note
   where id = p_event_id and review_required and reviewed_at is null
  returning * into row_out;
  if not found then raise exception 'Nothing to review (unknown, not flagged, or already reviewed)' using errcode = '55000'; end if;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'attendance.reviewed', 'attendance_event', row_out.id,
          format('Reviewed %s of %s', row_out.verification, (select full_name from public.profiles where id = row_out.employee_id)));
  return row_out;
end $$;

revoke all on function public.request_correction(uuid, public.attendance_event_type, timestamptz, text) from public, anon;
revoke all on function public.decide_correction(uuid, boolean, text) from public, anon;
revoke all on function public.review_attendance(uuid, text) from public, anon;
grant execute on function public.request_correction(uuid, public.attendance_event_type, timestamptz, text) to authenticated;
grant execute on function public.decide_correction(uuid, boolean, text) to authenticated;
grant execute on function public.review_attendance(uuid, text) to authenticated;

create policy corrections_select_own on public.attendance_corrections for select to authenticated
  using (employee_id = public.current_profile_id() and public.is_ready());
create policy corrections_select_mgmt on public.attendance_corrections for select to authenticated
  using (public.can_manage());
