-- public.attendance_days works out a past day's paid minutes from the shift row as it stands *now*
-- (0043, "paid_minutes := end_time - start_time - break"). Shifts are not versioned, so editing the times of
-- a shift that people have already worked rewrites what every one of those days was measured against: a full
-- day can become a half day, or the other way round, and the monthly statement moves with it.
--
-- So, for anyone calling through the API: once a shift is in force (some employee's schedule points at it from
-- today or earlier), only the Admin may change its times. Everyone in management can still:
--   * rename it,
--   * create a new shift and move people onto it from tomorrow, which is how a real change of hours is
--     recorded anyway, and which leaves the worked days already behind it untouched.
--
-- service_role is untouched, so the nightly jobs and the restore path keep working.

-- Not SECURITY DEFINER on purpose: inside a definer function current_user is the function's owner, so the
-- "is this a client calling?" check below would never be true. public.protect_profile_columns (0003) is
-- written the same way, for the same reason. The helpers it calls are definer, so the reads still work.
create or replace function public.guard_shift_times() returns trigger
language plpgsql set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if current_user not in ('anon', 'authenticated') then return new; end if;
  if new.start_time = old.start_time and new.end_time = old.end_time
     and new.break_minutes is not distinct from old.break_minutes then
    return new; -- a rename, or anything else that does not move the hours
  end if;
  if public.is_admin() then return new; end if;
  if exists (
    select 1 from public.employee_schedules es
     where es.shift_id = old.id and es.valid_from <= today
  ) then
    raise exception 'People have already worked this shift, so only the Admin can change its hours. Make a new shift and move them onto it from tomorrow.'
      using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists shifts_guard_times on public.shifts;
create trigger shifts_guard_times
  before update on public.shifts
  for each row execute function public.guard_shift_times();

-- A trigger function is called by the trigger, never by a client (security test A3 catches this if forgotten).
revoke all on function public.guard_shift_times() from public, anon, authenticated;
