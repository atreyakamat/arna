-- 0009 attendance: record_attendance RPC, late flag with shift snapshot, read policies [SOW 3.1-3.3, 3.5].
-- Design (ADR-004/007): employees never write attendance_events directly. The RPC runs as the table owner and
-- decides everything that matters on the server: time, distance, outcome, lateness, session rules.

alter table public.attendance_events
  add column ist_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  add column is_late boolean not null default false,
  add column shift_id uuid references public.shifts(id),
  add column shift_start time,
  add column shift_end time,
  add column shift_grace_minutes integer,
  -- strict arrival order per insert; the clock alone can tie or skew, and session rules need the true last event
  add column seq bigint generated always as identity;

-- History stays immutable: the new columns are part of the protected set (only review fields may change).
create or replace function public.attendance_immutable() returns trigger language plpgsql set search_path = '' as
$$
begin
  if tg_op = 'DELETE' then
    raise exception 'attendance_events cannot be deleted' using errcode = '42501';
  end if;
  if (new.employee_id, new.workplace_id, new.event_type, new.occurred_at, new.latitude, new.longitude,
      new.location_accuracy_m, new.distance_from_workplace_m, new.verification, new.exception_reason,
      new.idempotency_key, new.created_at, new.ist_date, new.is_late, new.shift_id, new.shift_start,
      new.shift_end, new.shift_grace_minutes)
     is distinct from
     (old.employee_id, old.workplace_id, old.event_type, old.occurred_at, old.latitude, old.longitude,
      old.location_accuracy_m, old.distance_from_workplace_m, old.verification, old.exception_reason,
      old.idempotency_key, old.created_at, old.ist_date, old.is_late, old.shift_id, old.shift_start,
      old.shift_end, old.shift_grace_minutes) then
    raise exception 'attendance_events are immutable; only review fields can change' using errcode = '42501';
  end if;
  return new;
end $$;

create index attendance_ist_date_idx on public.attendance_events(ist_date, employee_id);
create index attendance_workplace_idx on public.attendance_events(workplace_id);

-- Great-circle distance in metres. Must match packages/business-logic distanceMetres (R = 6,371,000 m).
create or replace function public.distance_m(lat1 double precision, lon1 double precision,
                                             lat2 double precision, lon2 double precision)
returns double precision language sql immutable parallel safe set search_path = '' as
$$
  select 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lon2 - lon1) / 2), 2))))
$$;

-- Employee's shift for a calendar date: override > holiday > weekly pattern (same rule as resolveDay in TS).
-- Internal helper: not granted to API roles; only the definer RPCs call it.
create or replace function public.shift_for(p_employee uuid, p_date date)
returns uuid language plpgsql stable security definer set search_path = '' as
$$
declare o record; sid uuid;
begin
  select is_off, shift_id into o from public.schedule_overrides
   where employee_id = p_employee and override_date = p_date;
  if found then return case when o.is_off then null else o.shift_id end; end if;
  if exists (select 1 from public.holidays where holiday_date = p_date) then return null; end if;
  select shift_id into sid from public.employee_schedules
   where employee_id = p_employee and weekday = extract(dow from p_date)::int
     and valid_from <= p_date and (valid_to is null or p_date <= valid_to)
   order by valid_from desc limit 1;
  return sid;
end $$;
revoke all on function public.shift_for(uuid, date) from public, anon, authenticated;

-- gps_state is what the phone observed: 'ok' (coordinates supplied), 'unavailable' (GPS off / no fix after
-- the one retry), 'denied' (permission refused). The four outcomes [3.2] follow from it.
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

  select * into last_ev from public.attendance_events where employee_id = emp
   order by seq desc limit 1;
  -- A session is open only on the day it started (no overnight shifts); older ones never block a new day.
  if p_event_type = 'check_in' then
    if found and last_ev.event_type = 'check_in' and last_ev.ist_date = today then
      raise exception 'Already checked in' using errcode = '23505';
    end if;
  else
    if not found or last_ev.event_type <> 'check_in' or last_ev.ist_date <> today then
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
revoke all on function public.record_attendance(uuid, public.attendance_event_type, text, double precision,
  double precision, double precision, text, text) from public, anon;
grant execute on function public.record_attendance(uuid, public.attendance_event_type, text, double precision,
  double precision, double precision, text, text) to authenticated;

-- Reads: employees see their own history, management sees everyone [3.5]. No write policies on purpose.
create policy attendance_select_own on public.attendance_events for select to authenticated
  using (employee_id = public.current_profile_id() and public.is_ready());
create policy attendance_select_mgmt on public.attendance_events for select to authenticated
  using (public.can_manage());
