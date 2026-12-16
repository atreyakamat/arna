-- Work details for an employee (employee code, job title, department, joining date, status).
-- Kept in its own table so `profiles` (identity, role, access) stays writable by trusted functions only.
-- Management edits through RLS; the employee can read their own; every change is audited.

create table public.employee_details (
  employee_id uuid primary key references public.profiles(id) on delete restrict,
  employee_code text check (employee_code ~ '^[A-Za-z0-9._-]{1,30}$'),
  job_title text check (char_length(job_title) <= 80),
  department text check (char_length(department) <= 80),
  joined_on date,
  employment_status text not null default 'working' check (employment_status in ('working', 'on_leave', 'left')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index employee_details_code_uniq on public.employee_details (lower(employee_code)) where employee_code is not null;
create trigger employee_details_updated_at before update on public.employee_details for each row execute function public.set_updated_at();

alter table public.employee_details enable row level security;

-- A Super User may only manage employees; an Admin may manage everyone.
create or replace function public.can_manage_profile(target uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select public.can_manage() and (public.is_admin() or exists (select 1 from public.profiles where id = target and role = 'employee')) $$;
revoke all on function public.can_manage_profile(uuid) from public, anon;
grant execute on function public.can_manage_profile(uuid) to authenticated;

create policy details_select_own on public.employee_details for select to authenticated
  using (employee_id = (select public.current_profile_id()) and public.is_ready());
create policy details_select_management on public.employee_details for select to authenticated
  using (public.can_manage());
create policy details_insert on public.employee_details for insert to authenticated
  with check (public.can_manage_profile(employee_id));
create policy details_update on public.employee_details for update to authenticated
  using (public.can_manage_profile(employee_id)) with check (public.can_manage_profile(employee_id));
-- no delete policy: details are kept (set the status to "left" instead)

create or replace function public.audit_details() returns trigger language plpgsql security definer set search_path = '' as
$$
declare emp text;
begin
  select full_name into emp from public.profiles where id = new.employee_id;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, after_data, summary)
  values (public.current_profile_id(), 'employee.update_details', 'profile', new.employee_id, to_jsonb(new),
          format('Updated work details for %s', coalesce(emp, '?')));
  return new;
end $$;
revoke all on function public.audit_details() from public, anon, authenticated;
create trigger employee_details_audit after insert or update on public.employee_details for each row execute function public.audit_details();
