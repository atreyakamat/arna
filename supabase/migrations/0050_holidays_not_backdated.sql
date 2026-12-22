-- A holiday is not just a note on a calendar: public.attendance_days treats the day as 'holiday' instead of
-- 'working', so nobody is absent on it, and the monthly statement counts it as a paid day. That means a
-- manager could add a holiday on a day that has already passed and quietly turn someone's unpaid absence
-- into a paid day. Removing a past holiday does the same in reverse, and moving one does both.
--
-- So, for anyone calling through the API:
--   * a holiday on a day that has already passed can only be added, changed or removed by the Admin, who is
--     also the only person who can read the audit log and see that it happened.
-- Today and later stay open to Super Users: planning the year ahead is ordinary work.
--
-- Not covered here: the Admin backdating a holiday into a month whose salary is already final. The pay
-- functions refuse changes to a finalised month themselves, but they are not callable from a trigger without
-- opening pay_lock_check to clients, which is a wider hole than the one it would close.
--
-- service_role is untouched, so the nightly jobs and the restore path keep working.

-- Not SECURITY DEFINER on purpose: inside a definer function current_user is the function's owner, so the
-- "is this a client calling?" check below would never be true. public.protect_profile_columns (0003) is
-- written the same way, for the same reason. The helpers it calls are definer, so the reads still work.
create or replace function public.guard_holiday_changes() returns trigger
language plpgsql set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  d date;
begin
  if current_user not in ('anon', 'authenticated') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  -- An update can move a holiday, so both the day it was on and the day it is going to count.
  foreach d in array (
    case tg_op
      when 'INSERT' then array[new.holiday_date]
      when 'DELETE' then array[old.holiday_date]
      else array[old.holiday_date, new.holiday_date]
    end
  ) loop
    if d < today and not public.is_admin() then
      raise exception 'Only the Admin can change a holiday on a day that has passed (%)', to_char(d, 'DD Mon YYYY')
        using errcode = '42501';
    end if;
  end loop;

  return case when tg_op = 'DELETE' then old else new end;
end $$;

drop trigger if exists holidays_guard on public.holidays;
create trigger holidays_guard
  before insert or update or delete on public.holidays
  for each row execute function public.guard_holiday_changes();

-- A trigger function is called by the trigger, never by a client: nobody in the API needs to execute it.
-- (Security test A3 is what catches this if it is ever forgotten.)
revoke all on function public.guard_holiday_changes() from public, anon, authenticated;
