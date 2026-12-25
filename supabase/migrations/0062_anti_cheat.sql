-- Arna Workforce :: 0062 gaps found by the hard test round of 25 Dec 2026.
-- Function names and arguments are unchanged, so the current web and phone apps work before and after this runs.
create or replace function pg_temp.patch(fn regprocedure, old text, new text) returns void
language plpgsql as
$$
declare src text := pg_get_functiondef(fn);
begin
  if position(old in src) = 0 then raise exception '0062: expected code not found in %: %', fn, old; end if;
  execute replace(src, old, new);
end $$;

-- 1. A phone that lost the reply to a check-in kept its request key and sent it again with "Check out". The server
--    answered with the old check-in, so the person saw success and was never checked out. A key now only repeats the
--    same action.
select pg_temp.patch(
  'public.record_attendance(uuid,public.attendance_event_type,text,double precision,double precision,double precision,text,text,text,text,timestamptz,timestamptz,boolean,boolean)',
  'if found then return existing; end if;',
  $q$if found then
    if existing.event_type = p_event_type then return existing; end if;
    p_idempotency_key := left(p_idempotency_key, 80) || ':' || p_event_type::text;
    select * into existing from public.attendance_events where employee_id = emp and idempotency_key = p_idempotency_key;
    if found then return existing; end if;
  end if;$q$);

-- 2. A position that could be kilometres out ("approximate location", cell towers) counted as inside the area with no
--    flag. It still counts, and a manager now sees it.
select pg_temp.patch(
  'public.record_attendance(uuid,public.attendance_event_type,text,double precision,double precision,double precision,text,text,text,text,timestamptz,timestamptz,boolean,boolean)',
  'if dist < 1 then',
  $q$if p_accuracy_m > greatest(200, w.geofence_radius_m) then
      clock_note := concat_ws('; ', clock_note, 'Location too rough to confirm: could be ' || round(p_accuracy_m)::integer || ' m out (automatic)');
    end if;
    if dist < 1 then$q$);

-- 3. The internal sign-in ID is made from the phone number. A person could change their own through the sign-in
--    service, locking themselves out or taking the ID a new starter will need.
create or replace function public.guard_login_id() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if old.email like '%@phone.arna.internal' and new.email is distinct from old.email then
    raise exception 'The sign-in ID cannot be changed' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.guard_login_id() from public, anon, authenticated;
drop trigger if exists guard_login_id on auth.users;
create trigger guard_login_id before update of email on auth.users
  for each row execute function public.guard_login_id();
