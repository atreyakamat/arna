-- 0073 (owner, 28 Dec 2026): up to 31 Dec 2026 a task management adds or changes shows the same day.
-- From 1 Jan 2027 only the Admin's do; a Super User's start the next day. (Staff's own tasks already show at once.)

create or replace function public.task_starts_today(p_day date) returns boolean
language sql stable security definer set search_path = '' as
$$ select p_day <= date '2026-12-31' or public.is_admin() $$;
revoke all on function public.task_starts_today(date) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.save_person_task(p_employee uuid, p_item uuid, p_title text, p_instructions text, p_recurrence jsonb, p_target_time time without time zone, p_required boolean, p_first boolean DEFAULT false, p_steps text[] DEFAULT NULL::text[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  emp public.profiles;
  old public.checklist_items;
  neu public.checklist_items;
  a public.checklist_assignments;
  b public.checklist_assignments;
  before_v jsonb;
  starts date;
  instr text := nullif(trim(coalesce(p_instructions, '')), '');
  req boolean;
  st text[];
  instant boolean := public.task_starts_today((now() at time zone 'Asia/Kolkata')::date);
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  select * into emp from public.profiles where id = p_employee and role = 'employee' and is_active;
  if not found then raise exception 'Employee not found or inactive' using errcode = 'P0002'; end if;
  if p_title is null or length(trim(p_title)) not between 1 and 120 then
    raise exception 'A title of 1-120 characters is required' using errcode = '22023';
  end if;
  if instr is not null and length(instr) > 500 then raise exception 'Instructions are too long' using errcode = '22023'; end if;
  if p_recurrence is null or not public.checklist_recurrence_valid(p_recurrence) then
    raise exception 'That repeat rule is not valid' using errcode = '22023';
  end if;
  -- an "as required" task is never something left undone
  req := coalesce(p_required, true) and p_recurrence ->> 'kind' <> 'as_required';
  starts := case when p_item is null and (instant or (coalesce(p_first, false)
                  and (emp.created_at at time zone 'Asia/Kolkata')::date = today)) then today else today + 1 end;
  perform pg_advisory_xact_lock(hashtextextended(p_employee::text, 1));
  perform set_config('arna.task_change', '1', true);

  if p_item is not null then
    select * into a from public.checklist_assignments
     where item_id = p_item and employee_id = p_employee and is_active for update;
    if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
    select * into old from public.checklist_items where id = p_item for update;
    before_v := public.checklist_task_snapshot(old, a);
  end if;

  -- not sent (an app from before subtasks) means leave them as they are
  st := case when p_steps is null then coalesce(old.steps, '{}') else public.clean_steps(p_steps) end;

  if p_item is not null and old.owner_id = p_employee and a.starts_on > today then
    -- nobody has seen this version yet
    update public.checklist_items set title = trim(p_title), instructions = instr, recurrence_rule = p_recurrence,
           target_time = p_target_time, is_required = req, steps = st, status = 'active', version = version + 1
     where id = old.id returning * into neu;
    update public.checklist_assignments set recurrence_override = null, target_time_override = null, required_override = null
     where id = a.id returning * into b;
  else
    insert into public.checklist_items(title, instructions, recurrence_rule, target_time, is_required, status, created_by,
                                       owner_id, version, steps)
    values (trim(p_title), instr, p_recurrence, p_target_time, req, 'active', me, p_employee, coalesce(old.version, 0) + 1, st)
    returning * into neu;
    if p_item is not null then
      -- shown today too, unless today's line is already done: what was done stays as it was
      instant := instant and a.starts_on <= today and not exists (
        select 1 from public.checklist_occurrences o
         where o.assignment_id = a.id and o.scheduled_date = today and o.status = 'completed');
      -- the old version runs to yesterday or the end of today (one that never started is simply dropped)
      update public.checklist_assignments set is_active = false,
             ends_on = case when a.starts_on > today or (instant and a.starts_on = today) then null
                            when instant then today - 1 else today end
       where id = a.id;
      starts := greatest(case when instant then today else today + 1 end, a.starts_on);
    end if;
    insert into public.checklist_assignments(item_id, employee_id, starts_on) values (neu.id, p_employee, starts)
    returning * into b;
    if p_item is not null and instant then
      update public.checklist_occurrences
         set assignment_id = b.id, item_id = neu.id, title_snapshot = neu.title, required_snapshot = neu.is_required,
             target_time_snapshot = neu.target_time, instructions = neu.instructions, steps = neu.steps,
             status = case when p_recurrence ->> 'kind' = 'as_required'
                             or public.checklist_due_for(p_employee, p_recurrence, today) then status else 'waived' end
       where assignment_id = a.id and employee_id = p_employee and scheduled_date = today and status = 'pending';
    end if;
    -- a monthly task ticked early stays ticked
    update public.checklist_occurrences set assignment_id = b.id, item_id = neu.id
     where assignment_id = a.id and employee_id = p_employee and scheduled_date > today;
  end if;

  perform set_config('arna.task_change', '', true);
  perform public.log_checklist_change(p_employee, neu.id, case when p_item is null then 'add' else 'edit' end,
    before_v, public.checklist_task_snapshot(neu, b), starts);
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, case when p_item is null then 'checklist.person_add' else 'checklist.person_edit' end, 'checklist_item', neu.id,
          format(case when p_item is null then 'Added "%s" to %s' else 'Changed "%s" for %s' end, neu.title, emp.full_name));
  return neu.id;
end $function$;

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
           i.owner_id, i.title, i.instructions, i.recurrence_rule, i.target_time, i.is_required, i.steps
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
      insert into public.checklist_items(title, instructions, recurrence_rule, target_time, is_required, status, created_by, owner_id, steps)
      values (r.title, r.instructions, r.recurrence_rule, r.target_time, r.is_required, 'active', me, p_to, r.steps)
      returning id into v_item;
    end if;
    insert into public.checklist_assignments(item_id, employee_id, starts_on, recurrence_override, target_time_override, required_override)
    values (v_item, p_to, case when public.task_starts_today(today) then today else today + 1 end, r.recurrence_override, r.target_time_override, r.required_override);
    n := n + 1;
  end loop;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'checklist.copy', 'profile', p_to, format('Copied %s duties from another person', n));
  return n;
end $$;
