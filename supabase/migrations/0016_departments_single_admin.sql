-- 1) Exactly one Admin account (the owner). Any number of Super Users share the same management access.
create unique index profiles_single_admin on public.profiles ((true)) where role = 'admin';

-- 2) Departments: a managed list. Management creates them while adding or editing a person.
create table public.departments (
  name text primary key check (char_length(btrim(name)) between 1 and 80 and name = btrim(name)),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index departments_name_ci on public.departments (lower(name));

-- keep what is already typed in the details
insert into public.departments(name) select distinct btrim(department) from public.employee_details
  where department is not null and btrim(department) <> '' on conflict do nothing;
update public.employee_details set department = btrim(department) where department is not null;
update public.employee_details set department = null where department = '';

alter table public.employee_details
  add constraint employee_details_department_fk foreign key (department) references public.departments(name)
  on update cascade on delete restrict;

alter table public.departments enable row level security;
create policy departments_select on public.departments for select to authenticated using (public.can_manage());
create policy departments_insert on public.departments for insert to authenticated with check (public.can_manage());
create policy departments_update on public.departments for update to authenticated using (public.can_manage()) with check (public.can_manage());
create policy departments_delete on public.departments for delete to authenticated using (public.can_manage());
grant select, insert, update, delete on public.departments to authenticated;

create or replace function public.audit_departments() returns trigger language plpgsql security definer set search_path = '' as
$$
begin
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, after_data, summary)
  values (public.current_profile_id(), 'department.' || lower(tg_op), 'department', null, case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end,
          format('Department %s: %s', lower(tg_op), coalesce(new.name, old.name)));
  return coalesce(new, old);
end $$;
revoke all on function public.audit_departments() from public, anon, authenticated;
create trigger departments_audit after insert or update or delete on public.departments for each row execute function public.audit_departments();
