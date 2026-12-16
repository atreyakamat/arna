-- Security: role helpers, row-level-security policies and integrity triggers.
-- Design rules (docs/rls-plan.md, docs/architecture):
--  * Clients never write profiles or audit_logs; trusted Edge Functions (service_role) do.
--  * Management access needs MFA (JWT aal2). Until MFA is enrolled they can only read their own profile.
--  * While must_change_password is true, a user can read only their own profile.
--  * Deactivated users (is_active = false) have no access at all.
--  * Tables without policies (attendance, checklists, tasks, reports, notifications...) stay deny-all
--    for clients until their sprint.

-- ---------- helpers (SECURITY DEFINER so they can read profiles without recursing into RLS) ----------
create or replace function public.current_profile_id() returns uuid
language sql stable security definer set search_path = '' as
$$ select id from public.profiles where auth_user_id = auth.uid() and is_active $$;

create or replace function public.current_app_role() returns public.app_role
language sql stable security definer set search_path = '' as
$$ select role from public.profiles where auth_user_id = auth.uid() and is_active $$;

create or replace function public.is_management() returns boolean
language sql stable security definer set search_path = '' as
$$ select coalesce(public.current_app_role() in ('admin', 'super_user'), false) $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as
$$ select coalesce(public.current_app_role() = 'admin', false) $$;

create or replace function public.is_aal2() returns boolean
language sql stable set search_path = '' as
$$ select coalesce(auth.jwt() ->> 'aal', '') = 'aal2' $$;

-- true unless the signed-in user still has to change their temporary password
create or replace function public.password_ok() returns boolean
language sql stable security definer set search_path = '' as
$$ select not exists (select 1 from public.profiles where auth_user_id = auth.uid() and must_change_password) $$;

-- management, MFA-verified, password already changed
create or replace function public.can_manage() returns boolean
language sql stable security definer set search_path = '' as
$$ select public.is_management() and public.is_aal2() and public.password_ok() $$;

-- any active, signed-in user who has completed the first-login password change
create or replace function public.is_ready() returns boolean
language sql stable security definer set search_path = '' as
$$ select public.current_profile_id() is not null and public.password_ok() $$;

revoke all on function public.current_profile_id(), public.current_app_role(), public.is_management(),
  public.is_admin(), public.is_aal2(), public.password_ok(), public.can_manage(), public.is_ready() from public;
grant execute on function public.current_profile_id(), public.current_app_role(), public.is_management(),
  public.is_admin(), public.is_aal2(), public.password_ok(), public.can_manage(), public.is_ready()
  to authenticated, service_role;

-- ---------- policies (all for role authenticated; anon gets nothing) ----------
-- profiles: read-only for clients
create policy profiles_select_own on public.profiles for select to authenticated
  using (auth_user_id = auth.uid() and is_active);
create policy profiles_select_management on public.profiles for select to authenticated
  using (public.can_manage());

-- workplaces
create policy workplaces_select_management on public.workplaces for select to authenticated
  using (public.can_manage());
create policy workplaces_select_assigned on public.workplaces for select to authenticated
  using (is_active and public.is_ready() and exists (
    select 1 from public.employee_workplaces ew
    where ew.workplace_id = workplaces.id and ew.employee_id = public.current_profile_id()));
create policy workplaces_insert on public.workplaces for insert to authenticated with check (public.can_manage());
create policy workplaces_update on public.workplaces for update to authenticated
  using (public.can_manage()) with check (public.can_manage());

-- employee_workplaces
create policy ew_select_own on public.employee_workplaces for select to authenticated
  using (employee_id = public.current_profile_id() and public.password_ok());
create policy ew_select_management on public.employee_workplaces for select to authenticated
  using (public.can_manage());
create policy ew_insert on public.employee_workplaces for insert to authenticated with check (public.can_manage());
create policy ew_delete on public.employee_workplaces for delete to authenticated using (public.can_manage());

-- shifts (everyone ready can read; management writes; shifts are deactivated, never deleted)
create policy shifts_select on public.shifts for select to authenticated using (public.is_ready());
create policy shifts_insert on public.shifts for insert to authenticated with check (public.can_manage());
create policy shifts_update on public.shifts for update to authenticated
  using (public.can_manage()) with check (public.can_manage());

-- employee_schedules
create policy sched_select_own on public.employee_schedules for select to authenticated
  using (employee_id = public.current_profile_id() and public.password_ok());
create policy sched_select_management on public.employee_schedules for select to authenticated
  using (public.can_manage());
create policy sched_insert on public.employee_schedules for insert to authenticated with check (public.can_manage());
create policy sched_update on public.employee_schedules for update to authenticated
  using (public.can_manage()) with check (public.can_manage());
create policy sched_delete on public.employee_schedules for delete to authenticated using (public.can_manage());

-- holidays
create policy holidays_select on public.holidays for select to authenticated using (public.is_ready());
create policy holidays_insert on public.holidays for insert to authenticated with check (public.can_manage());
create policy holidays_update on public.holidays for update to authenticated
  using (public.can_manage()) with check (public.can_manage());
create policy holidays_delete on public.holidays for delete to authenticated using (public.can_manage());

-- schedule_overrides
create policy overrides_select_own on public.schedule_overrides for select to authenticated
  using (employee_id = public.current_profile_id() and public.password_ok());
create policy overrides_select_management on public.schedule_overrides for select to authenticated
  using (public.can_manage());
create policy overrides_insert on public.schedule_overrides for insert to authenticated with check (public.can_manage());
create policy overrides_update on public.schedule_overrides for update to authenticated
  using (public.can_manage()) with check (public.can_manage());
create policy overrides_delete on public.schedule_overrides for delete to authenticated using (public.can_manage());

-- audit_logs: management read-only; inserts come from service_role only
create policy audit_select on public.audit_logs for select to authenticated using (public.can_manage());

-- ---------- integrity triggers ----------
create or replace function public.set_updated_at() returns trigger language plpgsql as
$$ begin new.updated_at = now(); return new; end $$;
create trigger profiles_updated_at before update on public.profiles for each row execute function public.set_updated_at();
create trigger tasks_updated_at before update on public.tasks for each row execute function public.set_updated_at();

-- Defence in depth: even if a policy were added by mistake, client roles can never alter identity columns.
create or replace function public.protect_profile_columns() returns trigger language plpgsql as
$$
begin
  if current_user in ('anon', 'authenticated') then
    raise exception 'profiles are managed by trusted server functions only' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger profiles_protect before update on public.profiles for each row execute function public.protect_profile_columns();

-- Audit log is append-only for everyone, including privileged roles.
create or replace function public.forbid_change() returns trigger language plpgsql as
$$ begin raise exception '% is append-only', tg_table_name using errcode = '42501'; end $$;
create trigger audit_logs_no_update before update or delete on public.audit_logs for each row execute function public.forbid_change();
create trigger audit_logs_no_truncate before truncate on public.audit_logs for each statement execute function public.forbid_change();

-- Attendance history is immutable. Only review fields may change; corrections are separate rows.
create or replace function public.attendance_immutable() returns trigger language plpgsql as
$$
begin
  if tg_op = 'DELETE' then
    raise exception 'attendance_events cannot be deleted' using errcode = '42501';
  end if;
  if (new.employee_id, new.workplace_id, new.event_type, new.occurred_at, new.latitude, new.longitude,
      new.location_accuracy_m, new.distance_from_workplace_m, new.verification, new.exception_reason,
      new.idempotency_key, new.created_at)
     is distinct from
     (old.employee_id, old.workplace_id, old.event_type, old.occurred_at, old.latitude, old.longitude,
      old.location_accuracy_m, old.distance_from_workplace_m, old.verification, old.exception_reason,
      old.idempotency_key, old.created_at) then
    raise exception 'attendance_events are immutable; only review fields can change' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger attendance_events_immutable before update or delete on public.attendance_events
  for each row execute function public.attendance_immutable();

-- The idempotency key must be unique per employee, not globally (otherwise two employees collide).
alter table public.attendance_events drop constraint attendance_events_idempotency_key_key;
alter table public.attendance_events add constraint attendance_events_employee_idem unique (employee_id, idempotency_key);
