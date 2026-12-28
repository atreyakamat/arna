-- 0075 (owner, 28 Dec 2026): no waiting on a manager's task changes. A Super User's show the same day, like the
-- Admin's, and a delete takes the task off today's list at once (the app shows it as removed).

create or replace function public.task_starts_today(p_day date) returns boolean
language sql stable security definer set search_path = '' as
$$ select p_day <= date '2026-12-31' or public.can_manage() $$;

create or replace function public.remove_person_task(p_employee uuid, p_item uuid) returns void
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  emp public.profiles;
  it public.checklist_items;
  a public.checklist_assignments;
  done boolean;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  select * into emp from public.profiles where id = p_employee and role = 'employee';
  if not found then raise exception 'Employee not found or inactive' using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_employee::text, 1));
  select * into a from public.checklist_assignments
   where item_id = p_item and employee_id = p_employee and is_active for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  select * into it from public.checklist_items where id = p_item;
  perform set_config('arna.task_change', '1', true);
  done := exists (select 1 from public.checklist_occurrences o
                   where o.assignment_id = a.id and o.scheduled_date = today and o.status = 'completed');
  -- off today's list at once, unless already done; one given today or later is simply never generated
  update public.checklist_assignments set is_active = false,
         ends_on = case when a.starts_on > today then null when done then today
                        when a.starts_on = today then null else today - 1 end
   where id = a.id;
  update public.checklist_occurrences set status = 'waived'
   where assignment_id = a.id and employee_id = p_employee and scheduled_date = today and status = 'pending';
  perform set_config('arna.task_change', '', true);
  perform public.log_checklist_change(p_employee, p_item, 'delete', public.checklist_task_snapshot(it, a), null, case when done then today + 1 else today end);
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'checklist.person_remove', 'checklist_item', p_item, format('Deleted "%s" for %s', it.title, emp.full_name));
end $$;
