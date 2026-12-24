-- 0060 (owner, 24 Dec 2026): each person has their own checklist.
--  * checklist_items.owner_id: a task written for one person (null = a shared duty). It can never be given to anyone else.
--  * save_person_task / remove_person_task: add, change or delete one person's task at any time. p_today also changes
--    today's list; otherwise the change starts tomorrow. Ticked lines and past days are never rewritten.
--  * editing a shared duty from one person's list gives that person their own copy; the others keep theirs.
--  * deleting a task that has not started yet no longer fails.

alter table public.checklist_items add column owner_id uuid references public.profiles(id);
create index checklist_items_owner_idx on public.checklist_items(owner_id) where owner_id is not null;

create or replace function public.guard_owned_checklist_item() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if exists (select 1 from public.checklist_items i where i.id = new.item_id and i.owner_id is not null and i.owner_id <> new.employee_id) then
    raise exception 'That task belongs to another person' using errcode = '55000';
  end if;
  return new;
end $$;
revoke all on function public.guard_owned_checklist_item() from public, anon, authenticated;
create trigger checklist_assignments_owner before insert or update of item_id, employee_id on public.checklist_assignments
  for each row execute function public.guard_owned_checklist_item();

create or replace function public.save_person_task(
  p_employee uuid, p_item uuid, p_title text, p_instructions text, p_recurrence jsonb, p_target_time time,
  p_required boolean, p_today boolean
) returns uuid
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  emp public.profiles;
  old public.checklist_items;
  a public.checklist_assignments;
  v_item uuid;
  instr text := nullif(trim(coalesce(p_instructions, '')), '');
  req boolean := coalesce(p_required, true);
  now_on boolean := coalesce(p_today, false);
  due boolean;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  select * into emp from public.profiles where id = p_employee and role = 'employee' and is_active;
  if not found then raise exception 'Employee not found or inactive' using errcode = 'P0002'; end if;
  if p_title is null or length(trim(p_title)) not between 1 and 120 then
    raise exception 'A title of 1-120 characters is required' using errcode = '22023';
  end if;
  if instr is not null and length(instr) > 500 then raise exception 'Instructions are too long' using errcode = '22023'; end if;
  if p_recurrence is null or not public.checklist_recurrence_valid(p_recurrence) or p_recurrence ->> 'kind' = 'as_required' then
    raise exception 'That repeat rule is not valid' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_employee::text, 1));

  if p_item is null then
    insert into public.checklist_items(title, instructions, recurrence_rule, target_time, is_required, status, created_by, owner_id)
    values (trim(p_title), instr, p_recurrence, p_target_time, req, 'active', me, p_employee)
    returning id into v_item;
    insert into public.checklist_assignments(item_id, employee_id, starts_on)
    values (v_item, p_employee, case when now_on then today else today + 1 end);
    if now_on then perform public.generate_checklist_occurrences(p_employee, today); end if;
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
    values (me, 'checklist.person_add', 'checklist_item', v_item, format('Added "%s" to %s', trim(p_title), emp.full_name));
    return v_item;
  end if;

  select * into a from public.checklist_assignments
   where item_id = p_item and employee_id = p_employee and is_active for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  select * into old from public.checklist_items where id = p_item for update;
  -- today's list is made with the old wording first, so "from tomorrow" keeps it
  perform public.generate_checklist_occurrences(p_employee, today);

  if old.owner_id = p_employee then
    v_item := old.id;
    update public.checklist_items set title = trim(p_title), instructions = instr, recurrence_rule = p_recurrence,
           target_time = p_target_time, is_required = req, status = 'active', version = version + 1
     where id = v_item;
  else
    insert into public.checklist_items(title, instructions, recurrence_rule, target_time, is_required, status, created_by, owner_id)
    values (trim(p_title), instr, p_recurrence, p_target_time, req, 'active', me, p_employee)
    returning id into v_item;
  end if;
  -- the same assignment row is kept, so a day can never hold the task twice
  update public.checklist_assignments set item_id = v_item, recurrence_override = null, target_time_override = null,
         required_override = null
   where id = a.id;

  if now_on then
    -- "due" follows the repeat rule only: whether they work today is left to generation (flexible hours included)
    due := case when p_recurrence ->> 'kind' = 'monthly' then public.checklist_due_for(p_employee, p_recurrence, today)
                else public.checklist_due(p_recurrence, today) end;
    if due and a.starts_on > today then
      update public.checklist_assignments set starts_on = today where id = a.id;
    end if;
    if due then
      update public.checklist_occurrences set item_id = v_item, title_snapshot = trim(p_title), required_snapshot = req,
             target_time_snapshot = p_target_time, status = 'pending',
             source = case when p_recurrence ->> 'kind' = 'monthly' then 'monthly' else 'schedule' end
       where assignment_id = a.id and employee_id = p_employee and scheduled_date = today and status <> 'completed';
      perform public.generate_checklist_occurrences(p_employee, today);
    else
      with w as (
        update public.checklist_occurrences set status = 'waived'
         where assignment_id = a.id and employee_id = p_employee and scheduled_date = today and status = 'pending'
        returning id)
      insert into public.checklist_completions(occurrence_id, actor_id, action) select id, me, 'waive' from w;
    end if;
  end if;

  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'checklist.person_edit', 'checklist_item', v_item, format('Changed "%s" for %s', trim(p_title), emp.full_name));
  return v_item;
end $$;

create or replace function public.remove_person_task(p_employee uuid, p_item uuid, p_today boolean) returns void
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  emp public.profiles;
  it public.checklist_items;
  a public.checklist_assignments;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  select * into emp from public.profiles where id = p_employee and role = 'employee';
  if not found then raise exception 'Employee not found or inactive' using errcode = 'P0002'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_employee::text, 1));
  select * into a from public.checklist_assignments
   where item_id = p_item and employee_id = p_employee and is_active for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  select * into it from public.checklist_items where id = p_item;
  if emp.is_active then perform public.generate_checklist_occurrences(p_employee, today); end if;
  -- ends_on stays empty for a task that never started, so it is never generated
  update public.checklist_assignments set is_active = false,
         ends_on = case when a.starts_on > today then null else today end
   where id = a.id;
  if coalesce(p_today, false) then
    with w as (
      update public.checklist_occurrences set status = 'waived'
       where assignment_id = a.id and employee_id = p_employee and scheduled_date = today and status = 'pending'
      returning id)
    insert into public.checklist_completions(occurrence_id, actor_id, action) select id, me, 'waive' from w;
  end if;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'checklist.person_remove', 'checklist_item', p_item, format('Deleted "%s" for %s', it.title, emp.full_name));
end $$;

revoke all on function public.save_person_task(uuid, uuid, text, text, jsonb, time, boolean, boolean),
  public.remove_person_task(uuid, uuid, boolean) from public, anon;
grant execute on function public.save_person_task(uuid, uuid, text, text, jsonb, time, boolean, boolean),
  public.remove_person_task(uuid, uuid, boolean) to authenticated;

-- copying duties: a person's own task is copied, never shared
create or replace function public.copy_checklist_assignments(p_from uuid, p_to uuid) returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  r record;
  v_item uuid;
  n integer := 0;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_from = p_to then raise exception 'Choose two different people' using errcode = '22023'; end if;
  if not exists (select 1 from public.profiles where id = p_from and role = 'employee')
     or not exists (select 1 from public.profiles where id = p_to and role = 'employee' and is_active) then
    raise exception 'Employee not found or inactive' using errcode = 'P0002';
  end if;
  for r in
    select a.item_id, a.recurrence_override, a.target_time_override, a.required_override,
           i.owner_id, i.title, i.instructions, i.recurrence_rule, i.target_time, i.is_required
      from public.checklist_assignments a join public.checklist_items i on i.id = a.item_id and i.status = 'active'
     where a.employee_id = p_from and a.is_active
  loop
    if exists (select 1 from public.checklist_assignments x join public.checklist_items i on i.id = x.item_id
                where x.employee_id = p_to and x.is_active
                  and (x.item_id = r.item_id or (r.owner_id is not null and i.owner_id = p_to and i.title = r.title))) then
      continue;
    end if;
    v_item := r.item_id;
    if r.owner_id is not null then
      insert into public.checklist_items(title, instructions, recurrence_rule, target_time, is_required, status, created_by, owner_id)
      values (r.title, r.instructions, r.recurrence_rule, r.target_time, r.is_required, 'active', me, p_to)
      returning id into v_item;
    end if;
    insert into public.checklist_assignments(item_id, employee_id, starts_on, recurrence_override, target_time_override, required_override)
    values (v_item, p_to, today + 1, r.recurrence_override, r.target_time_override, r.required_override);
    n := n + 1;
  end loop;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'checklist.copy', 'profile', p_to, format('Copied %s duties from another person (from tomorrow)', n));
  return n;
end $$;

-- unassigning a duty that has not started yet
create or replace function pg_temp.patch(fn regprocedure, pattern text, replacement text) returns void
language plpgsql as
$$
declare src text := pg_get_functiondef(fn);
begin
  if src !~ pattern then raise exception '0060: expected code not found in %', fn; end if;
  execute regexp_replace(src, pattern, replacement, 'g');
end $$;
select pg_temp.patch('public.set_checklist_assignment(uuid,uuid,boolean)',
  'is_active = false, ends_on = today', 'is_active = false, ends_on = case when starts_on > today then null else today end');
