-- Support for the real (Supabase) Services adapter.
--  * audit_logs gets a human-readable summary; entries are written by database triggers so a client
--    can never forge or skip one (actor comes from the JWT, not from the request).
--  * must_change_password is cleared by the database when the Auth password really changes, not by a
--    client call that could simply claim it. Admin resets set the flag again after changing the password.
--  * set_weekly_schedule() applies a weekly-pattern change in one transaction.

alter table public.audit_logs add column summary text;

-- ---------- audit triggers ----------
create or replace function public.audit_row() returns trigger language plpgsql security definer set search_path = '' as
$$
declare
  actor uuid := public.current_profile_id();
  r jsonb := to_jsonb(coalesce(new, old));
  etype text; eid uuid; act text; msg text;
  emp text; wp text;
begin
  case tg_table_name
    when 'workplaces' then
      etype := 'workplace'; eid := (r ->> 'id')::uuid;
      act := case tg_op when 'INSERT' then 'workplace.create' else 'workplace.update' end;
      msg := format('%s workplace %s (%s m%s)', case tg_op when 'INSERT' then 'Created' else 'Updated' end,
        r ->> 'name', r ->> 'geofence_radius_m', case when (r ->> 'is_active')::boolean then '' else ', inactive' end);
    when 'employee_workplaces' then
      etype := 'workplace'; eid := (r ->> 'workplace_id')::uuid;
      select full_name into emp from public.profiles where id = (r ->> 'employee_id')::uuid;
      select name into wp from public.workplaces where id = eid;
      act := case tg_op when 'INSERT' then 'workplace.assign' else 'workplace.unassign' end;
      msg := format('%s %s %s %s', case tg_op when 'INSERT' then 'Assigned' else 'Unassigned' end,
        coalesce(emp, '?'), case tg_op when 'INSERT' then 'to' else 'from' end, coalesce(wp, '?'));
    when 'shifts' then
      etype := 'shift'; eid := (r ->> 'id')::uuid;
      act := case tg_op when 'INSERT' then 'shift.create' else 'shift.update' end;
      msg := format('%s shift %s %s-%s', case tg_op when 'INSERT' then 'Created' else 'Updated' end,
        r ->> 'name', left(r ->> 'start_time', 5), left(r ->> 'end_time', 5));
    when 'holidays' then
      etype := 'holiday';
      act := case tg_op when 'INSERT' then 'holiday.add' when 'UPDATE' then 'holiday.update' else 'holiday.remove' end;
      msg := format('%s holiday %s on %s', case tg_op when 'INSERT' then 'Added' when 'UPDATE' then 'Updated' else 'Removed' end,
        r ->> 'name', r ->> 'holiday_date');
    when 'schedule_overrides' then
      etype := 'profile'; eid := (r ->> 'employee_id')::uuid;
      select full_name into emp from public.profiles where id = eid;
      act := case tg_op when 'DELETE' then 'schedule.remove_override' else 'schedule.set_override' end;
      msg := case when tg_op = 'DELETE' then format('%s: removed change for %s', coalesce(emp, '?'), r ->> 'override_date')
                  else format('%s: %s %s', coalesce(emp, '?'), r ->> 'override_date',
                    case when (r ->> 'is_off')::boolean then 'day off' else 'works a different shift' end) end;
    else
      return coalesce(new, old);
  end case;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, after_data, summary)
  values (actor, act, etype, eid, case when tg_op = 'DELETE' then null else r end, msg);
  return coalesce(new, old);
end $$;

create trigger workplaces_audit after insert or update on public.workplaces for each row execute function public.audit_row();
create trigger employee_workplaces_audit after insert or delete on public.employee_workplaces for each row execute function public.audit_row();
create trigger shifts_audit after insert or update on public.shifts for each row execute function public.audit_row();
create trigger holidays_audit after insert or update or delete on public.holidays for each row execute function public.audit_row();
create trigger schedule_overrides_audit after insert or update or delete on public.schedule_overrides for each row execute function public.audit_row();

-- One audit entry per weekly-pattern change (statement level), however many weekday rows it adds.
create or replace function public.audit_schedule_stmt() returns trigger language plpgsql security definer set search_path = '' as
$$
begin
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  select public.current_profile_id(), 'schedule.set_weekly', 'profile', n.employee_id,
         format('Set weekly pattern for %s from %s (%s working day(s))', coalesce(p.full_name, '?'), min(n.valid_from), count(*))
  from new_rows n left join public.profiles p on p.id = n.employee_id
  group by n.employee_id, p.full_name;
  return null;
end $$;
create trigger employee_schedules_audit after insert on public.employee_schedules
  referencing new table as new_rows for each statement execute function public.audit_schedule_stmt();

revoke all on function public.audit_row(), public.audit_schedule_stmt() from public, anon, authenticated;

-- ---------- first-login password change ----------
-- Fires only when the Auth password itself changes. A reset by an Admin sets the flag again afterwards.
create or replace function public.on_password_changed() returns trigger language plpgsql security definer set search_path = '' as
$$
declare pid uuid;
begin
  update public.profiles set must_change_password = false
   where auth_user_id = new.id and must_change_password returning id into pid;
  if pid is not null then
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
    values (pid, 'auth.password_changed', 'profile', pid, 'Changed password');
  end if;
  return new;
end $$;
revoke all on function public.on_password_changed() from public, anon, authenticated;

create trigger on_auth_password_changed after update of encrypted_password on auth.users
  for each row when (old.encrypted_password is distinct from new.encrypted_password)
  execute function public.on_password_changed();

-- ---------- weekly schedule change in one transaction ----------
-- SECURITY INVOKER: RLS and the history guard from 0005 still apply to every statement below.
create or replace function public.set_weekly_schedule(p_employee uuid, p_entries jsonb, p_valid_from date)
returns setof public.employee_schedules language plpgsql security invoker set search_path = '' as
$$
begin
  if not public.can_manage() then
    raise exception 'management only' using errcode = '42501';
  end if;
  if p_valid_from <= (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'a schedule change takes effect from tomorrow at the earliest' using errcode = '23514';
  end if;
  delete from public.employee_schedules where employee_id = p_employee and valid_from >= p_valid_from;
  update public.employee_schedules set valid_to = p_valid_from - 1
   where employee_id = p_employee and valid_from < p_valid_from and (valid_to is null or valid_to >= p_valid_from);
  return query
    insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
    select p_employee, (e ->> 'weekday')::smallint, (e ->> 'shiftId')::uuid, p_valid_from
    from jsonb_array_elements(p_entries) e
    returning *;
end $$;
revoke all on function public.set_weekly_schedule(uuid, jsonb, date) from public, anon;
grant execute on function public.set_weekly_schedule(uuid, jsonb, date) to authenticated;
