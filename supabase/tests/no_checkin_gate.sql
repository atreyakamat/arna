-- For test files about other task rules: they tick tasks without first checking in, so the 0069 "check in first"
-- half of the gate is switched off for this transaction only (rolled back with it). The check-out lock (0068) stays.
-- The full gate is tested in checkin_gate.sql.
create or replace function public.refuse_after_check_out(p_employee uuid) returns void
language plpgsql stable security definer set search_path = '' as
$$
begin
  if p_employee is distinct from public.current_profile_id() then return; end if;
  if (select event_type from public.attendance_events
       where employee_id = p_employee and ist_date = (now() at time zone 'Asia/Kolkata')::date
       order by occurred_at desc, seq desc limit 1) = 'check_out' then
    raise exception 'You have checked out. Check in again to update your tasks.' using errcode = '55000';
  end if;
end $$;
