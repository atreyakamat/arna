-- 0066 (owner, 25 Dec 2026): every task can have a description and subtasks.
--  * A person's checklist task and a task given by a manager both carry a list of subtasks; the employee ticks each one.
--  * A day's checklist line keeps its own copy of the description and subtasks, so later edits never change history.
--  * Apps from before this keep working: a subtask list they do not send is left as it is, and finishing the whole
--    task ticks all of its subtasks.

create or replace function public.clean_steps(p text[]) returns text[]
language plpgsql immutable set search_path = '' as
$$
declare out_steps text[] := '{}'; s text;
begin
  foreach s in array coalesce(p, '{}') loop
    s := trim(coalesce(s, ''));
    if s = '' or s = any(out_steps) then continue; end if;
    if length(s) > 120 then raise exception 'Keep each subtask under 120 characters' using errcode = '22023'; end if;
    out_steps := out_steps || s;
  end loop;
  if cardinality(out_steps) > 30 then raise exception 'A task can have up to 30 subtasks' using errcode = '22023'; end if;
  return out_steps;
end $$;
revoke all on function public.clean_steps(text[]) from public, anon, authenticated;

alter table public.checklist_items add column steps text[] not null default '{}';
alter table public.checklist_occurrences
  add column instructions text,
  add column steps text[] not null default '{}',
  add column steps_done text[] not null default '{}';
alter table public.assigned_items
  add column steps text[] not null default '{}',
  add column steps_done text[] not null default '{}';

-- today's lines that already exist get their description
update public.checklist_occurrences o set instructions = i.instructions
  from public.checklist_items i
 where i.id = o.item_id and o.scheduled_date >= (now() at time zone 'Asia/Kolkata')::date;

create or replace function public.copy_task_detail() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  select i.instructions, i.steps into new.instructions, new.steps from public.checklist_items i where i.id = new.item_id;
  new.steps := coalesce(new.steps, '{}');
  return new;
end $$;
revoke all on function public.copy_task_detail() from public, anon, authenticated;
create trigger checklist_occurrences_detail before insert on public.checklist_occurrences
  for each row execute function public.copy_task_detail();

-- the whole task finished or reopened carries its subtasks with it
create or replace function public.sync_steps_done() returns trigger
language plpgsql set search_path = '' as
$$
begin
  if new.status is distinct from old.status then
    if new.status in ('completed', 'done', 'submitted') then new.steps_done := new.steps;
    elsif old.status = 'completed' then new.steps_done := '{}';
    end if;
  end if;
  -- a removed subtask is no longer counted as ticked
  new.steps_done := array(select s from unnest(new.steps) s where s = any(new.steps_done));
  return new;
end $$;
revoke all on function public.sync_steps_done() from public, anon, authenticated;
create trigger checklist_occurrences_steps before update on public.checklist_occurrences
  for each row execute function public.sync_steps_done();
create trigger assigned_items_steps before update on public.assigned_items
  for each row execute function public.sync_steps_done();

-- tick one subtask of today's checklist; the last tick finishes the task
create or replace function public.tick_checklist_step(p_occurrence uuid, p_step text, p_done boolean)
returns public.checklist_occurrences
language plpgsql security definer set search_path = '' as
$$
declare o public.checklist_occurrences; done text[];
begin
  if p_done is null then raise exception 'Decision required' using errcode = '22023'; end if;
  -- the same owner, date and waived checks as ticking the whole task (asking for "done" on nothing changes nothing)
  select * into o from public.checklist_occurrences where id = p_occurrence and employee_id = public.current_profile_id();
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  o := public.complete_checklist_item(p_occurrence, o.status = 'completed');
  if not p_step = any(o.steps) then raise exception 'Item not found' using errcode = 'P0002'; end if;
  done := array(select s from unnest(o.steps) s where (s = p_step and p_done) or (s <> p_step and s = any(o.steps_done)));
  if o.status = 'completed' and not p_done then
    o := public.complete_checklist_item(p_occurrence, false); -- refused after check-out
  end if;
  update public.checklist_occurrences set steps_done = done where id = o.id returning * into o;
  if o.status = 'pending' and cardinality(o.steps_done) = cardinality(o.steps) then
    o := public.complete_checklist_item(p_occurrence, true);
  end if;
  return o;
end $$;
revoke all on function public.tick_checklist_step(uuid, text, boolean) from public, anon;
grant execute on function public.tick_checklist_step(uuid, text, boolean) to authenticated;

create or replace function public.tick_assigned_step(p_id uuid, p_step text, p_done boolean)
returns public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare x public.assigned_items;
begin
  if not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_done is null then raise exception 'Decision required' using errcode = '22023'; end if;
  select * into x from public.assigned_items where id = p_id and assignee_id = public.current_profile_id() for update;
  if not found or not coalesce(p_step = any(x.steps), false) then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if x.status not in ('open', 'accepted', 'in_progress', 'changes_requested') then
    raise exception 'This task can no longer be changed' using errcode = '55000';
  end if;
  update public.assigned_items set updated_at = now(),
         steps_done = array(select s from unnest(x.steps) s where (s = p_step and p_done) or (s <> p_step and s = any(x.steps_done)))
   where id = x.id returning * into x;
  return x;
end $$;
revoke all on function public.tick_assigned_step(uuid, text, boolean) from public, anon;
grant execute on function public.tick_assigned_step(uuid, text, boolean) to authenticated;

-- the change history shows subtasks too, and a copied task brings them along
create or replace function pg_temp.patch(fn regprocedure, pattern text, replacement text) returns void
language plpgsql as
$$
declare src text := pg_get_functiondef(fn);
begin
  if src !~ pattern then raise exception '0066: expected code not found in %', fn; end if;
  execute regexp_replace(src, pattern, replacement, 'g');
end $$;
select pg_temp.patch('public.checklist_task_snapshot(public.checklist_items,public.checklist_assignments)',
  '''instructions'', i\.instructions,', '''instructions'', i.instructions, ''steps'', to_jsonb(i.steps),');
select pg_temp.patch('public.copy_checklist_assignments(uuid,uuid)', 'i\.target_time, i\.is_required\s+from', 'i.target_time, i.is_required, i.steps from');
select pg_temp.patch('public.copy_checklist_assignments(uuid,uuid)', 'status, created_by, owner_id\)', 'status, created_by, owner_id, steps)');
select pg_temp.patch('public.copy_checklist_assignments(uuid,uuid)', '''active'', me, p_to\)', '''active'', me, p_to, r.steps)');

drop function public.save_person_task(uuid, uuid, text, text, jsonb, time, boolean, boolean);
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
  starts := case when p_item is null and coalesce(p_first, false)
                  and (emp.created_at at time zone 'Asia/Kolkata')::date = today then today else today + 1 end;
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
      -- the old version runs to the end of today (one that never started is simply dropped)
      update public.checklist_assignments set is_active = false,
             ends_on = case when a.starts_on > today then null else today end
       where id = a.id;
      starts := greatest(today + 1, a.starts_on);
    end if;
    insert into public.checklist_assignments(item_id, employee_id, starts_on) values (neu.id, p_employee, starts)
    returning * into b;
    -- a monthly task ticked early stays ticked
    update public.checklist_occurrences set assignment_id = b.id, item_id = neu.id
     where assignment_id = a.id and employee_id = p_employee and scheduled_date > today;
  end if;

  perform set_config('arna.task_change', '', true);
  perform public.log_checklist_change(p_employee, neu.id, case when p_item is null then 'add' else 'edit' end,
    before_v, public.checklist_task_snapshot(neu, b), case when p_item is null then starts else today + 1 end);
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, case when p_item is null then 'checklist.person_add' else 'checklist.person_edit' end, 'checklist_item', neu.id,
          format(case when p_item is null then 'Added "%s" to %s' else 'Changed "%s" for %s' end, neu.title, emp.full_name));
  return neu.id;
end $function$;
revoke all on function public.save_person_task(uuid, uuid, text, text, jsonb, time, boolean, boolean, text[]) from public, anon;
grant execute on function public.save_person_task(uuid, uuid, text, text, jsonb, time, boolean, boolean, text[]) to authenticated;

drop function public.create_assigned_items(text, text, text, uuid[], date, boolean, text, boolean);
CREATE OR REPLACE FUNCTION public.create_assigned_items(p_kind text, p_title text, p_details text, p_assignees uuid[], p_due date, p_required boolean, p_priority text DEFAULT 'normal'::text, p_requires_approval boolean DEFAULT false, p_steps text[] DEFAULT '{}'::text[])
 RETURNS SETOF assigned_items
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  t text := nullif(trim(coalesce(p_title, '')), '');
  d text := nullif(trim(coalesce(p_details, '')), '');
  req boolean;
  appr boolean;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_kind not in ('task', 'follow_up', 'info') then raise exception 'Unknown kind' using errcode = '22023'; end if;
  if coalesce(p_priority, 'normal') not in ('normal', 'high') then raise exception 'Unknown priority' using errcode = '22023'; end if;
  if t is null or length(t) > 120 then raise exception 'A title of 1-120 characters is required' using errcode = '22023'; end if;
  if d is not null and length(d) > 1000 then raise exception 'Details are too long' using errcode = '22023'; end if;
  if p_assignees is null or cardinality(p_assignees) = 0 or cardinality(p_assignees) > 200 then
    raise exception 'Choose 1-200 people' using errcode = '22023';
  end if;
  if p_due is not null and p_due < today then raise exception 'The due date cannot be in the past' using errcode = '22023'; end if;
  req := case when p_kind = 'info' then false else coalesce(p_required, true) end;
  appr := case when p_kind = 'info' then false else coalesce(p_requires_approval, false) end;
  if exists (select 1 from unnest(p_assignees) a(id)
              where not exists (select 1 from public.profiles p where p.id = a.id and p.role = 'employee' and p.is_active)) then
    raise exception 'Every person must be an active employee' using errcode = 'P0002';
  end if;
  return query
    with ins as (
      insert into public.assigned_items(kind, title, details, assignee_id, assigned_by, due_date, is_required, priority, requires_approval, steps)
      select p_kind, t, d, a.id, me, p_due, req, coalesce(p_priority, 'normal'), appr,
             case when p_kind = 'info' then '{}'::text[] else public.clean_steps(p_steps) end from (select distinct unnest(p_assignees) as id) a
      returning *)
    select * from ins order by id;
  insert into public.audit_logs(actor_id, action, entity_type, summary)
  values (me, 'assigned_item.create', 'assigned_item',
          format('Gave %s "%s" to %s people%s', p_kind, t, cardinality(p_assignees), case when appr then ' (needs approval)' else '' end));
end $function$;
revoke all on function public.create_assigned_items(text, text, text, uuid[], date, boolean, text, boolean, text[]) from public, anon;
grant execute on function public.create_assigned_items(text, text, text, uuid[], date, boolean, text, boolean, text[]) to authenticated;

drop function public.update_assigned_item(uuid, text, text, date, text, boolean);
CREATE OR REPLACE FUNCTION public.update_assigned_item(p_id uuid, p_title text, p_details text, p_due_date date, p_priority text, p_required boolean, p_steps text[] DEFAULT NULL::text[])
 RETURNS assigned_items
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  x public.assigned_items;
  t text := trim(coalesce(p_title, ''));
  d text := nullif(trim(coalesce(p_details, '')), '');
  req boolean;
  st text[];
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  select * into x from public.assigned_items where id = p_id for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if x.source_workplace_id is not null or x.status not in ('open', 'accepted', 'in_progress', 'changes_requested') then
    raise exception 'This task can no longer be changed' using errcode = '55000';
  end if;
  if length(t) = 0 or length(t) > 120 then raise exception 'Write a title of up to 120 characters' using errcode = '22023'; end if;
  if length(d) > 1000 then raise exception 'Keep the details under 1000 characters' using errcode = '22023'; end if;
  if p_priority is null or p_priority not in ('normal', 'high') then raise exception 'Priority is normal or high' using errcode = '22023'; end if;
  if p_due_date is distinct from x.due_date and p_due_date < (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'The deadline cannot be in the past' using errcode = '22023';
  end if;
  req := x.kind <> 'info' and coalesce(p_required, x.is_required);
  st := case when p_steps is null then x.steps when x.kind = 'info' then '{}'::text[] else public.clean_steps(p_steps) end;
  if (t, d, p_due_date, p_priority, req, st) is not distinct from (x.title, x.details, x.due_date, x.priority, x.is_required, x.steps) then
    return x;
  end if;
  update public.assigned_items set title = t, details = d, due_date = p_due_date, priority = p_priority, is_required = req, steps = st, updated_at = now()
   where id = x.id returning * into x;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
  values (x.assignee_id, 'Task changed: ' || x.title,
          concat_ws(' · ', case when x.due_date is not null then 'Due ' || to_char(x.due_date, 'DD Mon') end, left(x.details, 200)),
          'assigned_item', x.id, jsonb_build_object('item_kind', x.kind), 'assigned:' || x.id || ':edit:' || gen_random_uuid());
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (public.current_profile_id(), 'assigned_item.edit', 'assigned_item', x.id, format('Edited "%s"', x.title));
  return x;
end $function$;
revoke all on function public.update_assigned_item(uuid, text, text, date, text, boolean, text[]) from public, anon;
grant execute on function public.update_assigned_item(uuid, text, text, date, text, boolean, text[]) to authenticated;
