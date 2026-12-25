-- 0065 (phone test, 25 Dec 2026): a person with flexible hours is never late. Their weekly pattern is already refused
-- (0052), but a one-off day change could still give them a shift, and their check-in then counted as late.
-- A check-in by a flexible person is now saved with no shift, whatever any day change says. Past rows are untouched.
create or replace function public.attendance_flexible_never_late() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if new.event_type = 'check_in' and exists (
    select 1 from public.employee_details d where d.employee_id = new.employee_id and d.schedule_mode = 'flexible'
  ) then
    new.is_late := false;
    new.shift_id := null;
    new.shift_start := null;
    new.shift_end := null;
    new.shift_grace_minutes := null;
  end if;
  return new;
end $$;
revoke all on function public.attendance_flexible_never_late() from public, anon, authenticated;

-- Triggers run in name order: this one must come after attendance_events_workplace_grace, which can set "late".
create trigger attendance_events_zz_flexible before insert on public.attendance_events
  for each row execute function public.attendance_flexible_never_late();
