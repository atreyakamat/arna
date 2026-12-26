-- 0067 (owner, 26 Dec 2026): attendance rules.
--  * A check-in or check-out is refused when the phone does not share its position (permission refused).
--  * A person may check in and out more than once a day; every repeat is flagged for management.
--  * Check-in and check-out times are never corrected: no new requests and no decisions. Old ones are kept as history.

create or replace function pg_temp.patch(fn text, pattern text, replacement text) returns void
language plpgsql as
$$
declare f regprocedure; src text;
begin
  select oid::regprocedure into strict f from pg_proc where pronamespace = 'public'::regnamespace and proname = fn;
  src := pg_get_functiondef(f);
  if src !~ pattern then raise exception '0067: expected code not found in %: %', fn, pattern; end if;
  execute regexp_replace(src, pattern, replacement);
end $$;

-- one check-in a day is over
select pg_temp.patch('record_attendance',
  '\s+if found then\s+raise exception ''You have already checked out today[^;]*;\s+end if;', '');
-- no position, no record (after the retry check, so a repeated send of a saved tap still succeeds)
select pg_temp.patch('record_attendance',
  '(\n\s*if offline and p_event_type = ''check_out'' then)',
  E'\n  if p_gps_state = ''denied'' then\n    raise exception ''Not saved. Check your phone settings and try again.'' using errcode = ''55000'';\n  end if;\n\\1');
-- every repeat is flagged
select pg_temp.patch('record_attendance',
  '(\n\s*if length\(reason\) < 3 then reason := null; end if;)',
  E'\n  if exists (select 1 from public.attendance_events\n              where employee_id = emp and ist_date = today and event_type = p_event_type) then\n    clock_note := concat_ws(''; '', clock_note, ''More than once today (automatic)'');\n  end if;\n\\1');
select pg_temp.patch('record_attendance', 'Ask your manager to add it as a correction\.', 'Please tell your manager.');
select pg_temp.patch('record_attendance', 'Ask your manager to add this one as a correction\.', 'Please tell your manager.');

create or replace function public.request_correction(
  p_event_id uuid, p_event_type public.attendance_event_type, p_requested_time timestamptz, p_reason text)
returns public.attendance_corrections
language plpgsql security definer set search_path = '' as
$$
begin
  raise exception 'Check-in and check-out times cannot be changed' using errcode = '55000';
end $$;

create or replace function public.decide_correction(p_id uuid, p_approve boolean, p_note text)
returns public.attendance_corrections
language plpgsql security definer set search_path = '' as
$$
begin
  raise exception 'Check-in and check-out times cannot be changed' using errcode = '55000';
end $$;
