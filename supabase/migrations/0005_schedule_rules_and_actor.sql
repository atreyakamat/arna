-- Decisions confirmed on 2026-12-16:
--  * geofence radius is at most 1 km
--  * schedule changes carry forward from tomorrow; earlier days are never rewritten
--  * every management write records who made it (stamped by the database, cannot be forged by a client)

alter table public.workplaces add constraint workplaces_radius_max check (geofence_radius_m <= 1000);

-- Stamp the acting profile on rows written by signed-in clients. Trusted server roles keep whatever they set.
create or replace function public.stamp_actor() returns trigger language plpgsql set search_path = '' as
$$
begin
  if current_user in ('anon', 'authenticated') then
    if tg_table_name = 'employee_workplaces' then
      new.assigned_by := public.current_profile_id();
    else
      new.created_by := public.current_profile_id();
    end if;
  end if;
  return new;
end $$;

create trigger workplaces_stamp before insert on public.workplaces for each row execute function public.stamp_actor();
create trigger employee_workplaces_stamp before insert on public.employee_workplaces for each row execute function public.stamp_actor();
create trigger shifts_stamp before insert on public.shifts for each row execute function public.stamp_actor();
create trigger employee_schedules_stamp before insert on public.employee_schedules for each row execute function public.stamp_actor();
create trigger holidays_stamp before insert on public.holidays for each row execute function public.stamp_actor();
create trigger schedule_overrides_stamp before insert on public.schedule_overrides for each row execute function public.stamp_actor();

-- Weekly pattern history: clients may only add rows starting tomorrow or later, and may only change or
-- remove rows that have not started. The one allowed edit to a started row is closing it (valid_to >= today).
create or replace function public.guard_schedule_history() returns trigger language plpgsql set search_path = '' as
$$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if current_user not in ('anon', 'authenticated') then
    return coalesce(new, old);
  end if;
  if tg_op = 'INSERT' then
    if new.valid_from <= today then
      raise exception 'a schedule change takes effect from tomorrow at the earliest' using errcode = '23514';
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    if old.valid_from <= today then
      raise exception 'schedule history cannot be deleted' using errcode = '42501';
    end if;
    return old;
  end if;
  -- UPDATE
  if old.valid_from > today then
    if new.valid_from <= today then
      raise exception 'a schedule change takes effect from tomorrow at the earliest' using errcode = '23514';
    end if;
    return new;
  end if;
  if (new.employee_id, new.weekday, new.shift_id, new.valid_from)
       is distinct from (old.employee_id, old.weekday, old.shift_id, old.valid_from)
     or new.valid_to is null or new.valid_to < today then
    raise exception 'schedule history cannot be rewritten' using errcode = '42501';
  end if;
  return new;
end $$;

create trigger employee_schedules_history before insert or update or delete on public.employee_schedules
  for each row execute function public.guard_schedule_history();
