-- 1) Super Users and the Admin have the same powers. The one protected thing is the Admin account itself
--    (the owner): only the Admin can change that.
create or replace function public.can_manage_profile(target uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select public.can_manage() and (public.is_admin() or exists (select 1 from public.profiles where id = target and role <> 'admin')) $$;

-- 2) Employee IDs are made automatically (E-001, E-002 ...) unless someone types their own.
create sequence public.employee_code_seq;
create or replace function public.next_employee_code() returns text language plpgsql security definer set search_path = '' as
$$
declare c text;
begin
  loop
    c := 'E-' || lpad(nextval('public.employee_code_seq')::text, 3, '0');
    exit when not exists (select 1 from public.employee_details where lower(employee_code) = lower(c));
  end loop;
  return c;
end $$;
revoke all on function public.next_employee_code() from public, anon, authenticated;

create or replace function public.fill_employee_code() returns trigger language plpgsql security definer set search_path = '' as
$$
begin
  if new.employee_code is null or btrim(new.employee_code) = '' then new.employee_code := public.next_employee_code(); end if;
  return new;
end $$;
revoke all on function public.fill_employee_code() from public, anon, authenticated;
create trigger employee_details_code before insert or update of employee_code on public.employee_details
  for each row execute function public.fill_employee_code();

-- every employee has a details row (and so an ID) from the moment the account exists
create or replace function public.profile_details_row() returns trigger language plpgsql security definer set search_path = '' as
$$
begin
  if new.role = 'employee' then
    insert into public.employee_details(employee_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end $$;
revoke all on function public.profile_details_row() from public, anon, authenticated;
create trigger profiles_details_row after insert on public.profiles for each row execute function public.profile_details_row();

-- people already there get an ID too
insert into public.employee_details(employee_id) select id from public.profiles where role = 'employee' on conflict do nothing;
update public.employee_details d set employee_code = public.next_employee_code()
  where d.employee_code is null and exists (select 1 from public.profiles p where p.id = d.employee_id and p.role = 'employee');

-- 3) A duty assigned today starts tomorrow (IST), so nobody's day changes under them.
create or replace function public.set_checklist_assignment(p_item uuid, p_employee uuid, p_assigned boolean)
returns void
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  it public.checklist_items;
  emp public.profiles;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  select * into it from public.checklist_items where id = p_item;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  select * into emp from public.profiles where id = p_employee and role = 'employee' and is_active;
  if not found then raise exception 'Employee not found or inactive' using errcode = 'P0002'; end if;
  if p_assigned then
    insert into public.checklist_assignments(item_id, employee_id, starts_on)
    values (p_item, p_employee, today + 1)
    on conflict (item_id, employee_id) where is_active do nothing;
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
    values (me, 'checklist.assign', 'checklist_item', p_item, format('Assigned "%s" to %s (from tomorrow)', it.title, emp.full_name));
  else
    update public.checklist_assignments set is_active = false, ends_on = today
     where item_id = p_item and employee_id = p_employee and is_active;
    -- an item taken away today should not still block today's check-out
    with w as (
      update public.checklist_occurrences set status = 'waived'
       where item_id = p_item and employee_id = p_employee and scheduled_date = today and status = 'pending'
      returning id)
    insert into public.checklist_completions(occurrence_id, actor_id, action) select id, me, 'waive' from w;
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
    values (me, 'checklist.unassign', 'checklist_item', p_item, format('Unassigned "%s" from %s', it.title, emp.full_name));
  end if;
end $$;
