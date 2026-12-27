-- 0069 (owner, 27 Dec 2026):
--  * Tasks can be changed only while checked in (0068 locked them after check-out; now before check-in too).
--  * A check-out within 5 minutes of the check-in is flagged.
--  * No unpaid break: existing shifts have none, and none can be set through the app.

create or replace function public.refuse_after_check_out(p_employee uuid) returns void
language plpgsql stable security definer set search_path = '' as
$$
declare last public.attendance_event_type;
begin
  if p_employee is distinct from public.current_profile_id() then return; end if;
  select event_type into last from public.attendance_events
   where employee_id = p_employee and ist_date = (now() at time zone 'Asia/Kolkata')::date
   order by occurred_at desc, seq desc limit 1;
  if last is null then
    raise exception 'Check in first to update your tasks.' using errcode = '55000';
  elsif last = 'check_out' then
    raise exception 'You have checked out. Check in again to update your tasks.' using errcode = '55000';
  end if;
end $$;
revoke all on function public.refuse_after_check_out(uuid) from public, anon, authenticated;

create or replace function pg_temp.patch(fn text, pattern text, replacement text) returns void
language plpgsql as
$$
declare f regprocedure; src text;
begin
  select oid::regprocedure into strict f from pg_proc where pronamespace = 'public'::regnamespace and proname = fn;
  src := pg_get_functiondef(f);
  if src !~ pattern then raise exception '0069: expected code not found in %: %', fn, pattern; end if;
  execute regexp_replace(src, pattern, replacement);
end $$;

select pg_temp.patch('record_attendance',
  '(\n\s*if length\(reason\) < 3 then reason := null; end if;)',
  E'\n  if p_event_type = ''check_out'' and last_ev.occurred_at > now() - interval ''5 minutes'' then\n    clock_note := concat_ws(''; '', clock_note, ''Very short session (automatic)'');\n  end if;\n\\1');

-- through the app a shift never has a break; runs before shifts_guard_times so an old app sending 60 is not refused
create or replace function public.shifts_no_break() returns trigger
language plpgsql set search_path = '' as
$$
begin
  if current_user in ('anon', 'authenticated') then new.break_minutes := 0; end if;
  return new;
end $$;
revoke all on function public.shifts_no_break() from public, anon, authenticated;
create trigger shifts_a_no_break before insert or update on public.shifts
  for each row execute function public.shifts_no_break();
alter table public.shifts alter column break_minutes set default 0;
update public.shifts set break_minutes = 0 where break_minutes <> 0;
