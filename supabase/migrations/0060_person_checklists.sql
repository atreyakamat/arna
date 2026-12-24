-- 0060 (owner, 24 Dec 2026): each person has their own checklist.
--  * checklist_items.owner_id: a task written for one person (null = a shared duty). It can never be given to anyone else.
--  * save_person_task / remove_person_task: add, change or delete one person's task. Changes start the next day; today's
--    list is never altered. p_first (only on the day the account is made) puts a new person's first tasks on from today.
--  * a changed task becomes a new version from tomorrow; the old one runs out today, so history stays as it was.
--  * checklist_changes: who changed whose checklist, when, old and new. Management can read it; nobody can edit it.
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

create table public.checklist_changes (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  item_id uuid not null references public.checklist_items(id),
  actor_id uuid references public.profiles(id),
  action text not null check (action in ('add', 'edit', 'delete')),
  before jsonb,
  after jsonb,
  effective_on date not null,
  at timestamptz not null default clock_timestamp()
);
create index checklist_changes_employee_idx on public.checklist_changes(employee_id, at desc);
alter table public.checklist_changes enable row level security;
revoke all on public.checklist_changes from anon, authenticated;
grant select on public.checklist_changes to authenticated;
create policy checklist_changes_select_mgmt on public.checklist_changes for select to authenticated using ((select public.can_manage()));
create trigger checklist_changes_immutable before update or delete on public.checklist_changes
  for each row execute function public.forbid_change();

-- what a task says for one person (their own settings win over the item's)
create or replace function public.checklist_task_snapshot(i public.checklist_items, a public.checklist_assignments) returns jsonb
language sql immutable set search_path = '' as
$$
  select jsonb_build_object('title', i.title, 'instructions', i.instructions,
    'recurrence', coalesce(a.recurrence_override, i.recurrence_rule),
    'targetTime', left(coalesce(a.target_time_override, i.target_time)::text, 5),
    'isRequired', coalesce(a.required_override, i.is_required),
    'status', i.status)
$$;
revoke all on function public.checklist_task_snapshot(public.checklist_items, public.checklist_assignments) from public, anon, authenticated;

create or replace function public.log_checklist_change(
  p_employee uuid, p_item uuid, p_action text, p_before jsonb, p_after jsonb, p_effective date
) returns void
language sql security definer set search_path = '' as
$$
  insert into public.checklist_changes(employee_id, item_id, actor_id, action, before, after, effective_on)
  values (p_employee, p_item, public.current_profile_id(), p_action, p_before, p_after, p_effective)
$$;
revoke all on function public.log_checklist_change(uuid, uuid, text, jsonb, jsonb, date) from public, anon, authenticated;

-- changes made the other ways (shared duties, own settings, copying) are recorded too
create or replace function public.record_assignment_change() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  i public.checklist_items;
begin
  if coalesce(current_setting('arna.task_change', true), '') = '1' then return new; end if;
  select * into i from public.checklist_items where id = new.item_id;
  if tg_op = 'INSERT' then
    perform public.log_checklist_change(new.employee_id, new.item_id, 'add', null, public.checklist_task_snapshot(i, new), new.starts_on);
  elsif old.is_active and not new.is_active then
    perform public.log_checklist_change(new.employee_id, new.item_id, 'delete', public.checklist_task_snapshot(i, old), null, today + 1);
  elsif (old.recurrence_override, old.target_time_override, old.required_override)
        is distinct from (new.recurrence_override, new.target_time_override, new.required_override) then
    perform public.log_checklist_change(new.employee_id, new.item_id, 'edit',
      public.checklist_task_snapshot(i, old), public.checklist_task_snapshot(i, new), today + 1);
  end if;
  return new;
end $$;
revoke all on function public.record_assignment_change() from public, anon, authenticated;
create trigger checklist_assignments_record after insert or update on public.checklist_assignments
  for each row execute function public.record_assignment_change();

create or replace function public.record_item_change() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if (old.title, old.instructions, old.recurrence_rule, old.target_time, old.is_required, old.status)
     is not distinct from (new.title, new.instructions, new.recurrence_rule, new.target_time, new.is_required, new.status)
     or coalesce(current_setting('arna.task_change', true), '') = '1' then
    return new;
  end if;
  perform public.log_checklist_change(a.employee_id, new.id, 'edit', public.checklist_task_snapshot(old, a),
            public.checklist_task_snapshot(new, a), (now() at time zone 'Asia/Kolkata')::date + 1)
     from public.checklist_assignments a where a.item_id = new.id and a.is_active;
  return new;
end $$;
revoke all on function public.record_item_change() from public, anon, authenticated;
create trigger checklist_items_record after update on public.checklist_items
  for each row execute function public.record_item_change();

create or replace function public.save_person_task(
  p_employee uuid, p_item uuid, p_title text, p_instructions text, p_recurrence jsonb, p_target_time time,
  p_required boolean, p_first boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as
$$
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

  if p_item is not null and old.owner_id = p_employee and a.starts_on > today then
    -- nobody has seen this version yet
    update public.checklist_items set title = trim(p_title), instructions = instr, recurrence_rule = p_recurrence,
           target_time = p_target_time, is_required = req, status = 'active', version = version + 1
     where id = old.id returning * into neu;
    update public.checklist_assignments set recurrence_override = null, target_time_override = null, required_override = null
     where id = a.id returning * into b;
  else
    insert into public.checklist_items(title, instructions, recurrence_rule, target_time, is_required, status, created_by,
                                       owner_id, version)
    values (trim(p_title), instr, p_recurrence, p_target_time, req, 'active', me, p_employee, coalesce(old.version, 0) + 1)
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
end $$;

create or replace function public.remove_person_task(p_employee uuid, p_item uuid) returns void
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
  perform set_config('arna.task_change', '1', true);
  -- it stays on today's list; ends_on stays empty for a task that never started, so it is never generated
  update public.checklist_assignments set is_active = false,
         ends_on = case when a.starts_on > today then null else today end
   where id = a.id;
  perform set_config('arna.task_change', '', true);
  perform public.log_checklist_change(p_employee, p_item, 'delete', public.checklist_task_snapshot(it, a), null, today + 1);
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'checklist.person_remove', 'checklist_item', p_item, format('Deleted "%s" for %s', it.title, emp.full_name));
end $$;

revoke all on function public.save_person_task(uuid, uuid, text, text, jsonb, time, boolean, boolean),
  public.remove_person_task(uuid, uuid) from public, anon;
grant execute on function public.save_person_task(uuid, uuid, text, text, jsonb, time, boolean, boolean),
  public.remove_person_task(uuid, uuid) to authenticated;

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
-- the "coming up" box for monthly tasks follows the same next-day rule for a person's own tasks
select pg_temp.patch('public.upcoming_monthly_for(uuid,date)',
  'and a\.is_active',
  'and (a.is_active or (i.owner_id is not null and a.ends_on = p_today)) and (i.owner_id is null or a.starts_on <= p_today)');
select pg_temp.patch('public.upcoming_monthly_for(uuid,date)',
  'e\.ends_on is null or e\.ends_on >= e\.due', 'e.ends_on is null or e.ends_on >= e.due or e.ends_on = p_today');

-- ---------- the monthly task day ----------
-- On the 15th every monthly task shows in the daily list, as well as on its own day. A task whose own day is not the 15th
-- gets an extra line then: optional, never counted as missed (it is an "as required" line underneath), and not made when
-- this month's duty is already ticked. Ticked on the 15th, it also covers a due day later the same month.
alter table public.checklist_occurrences add column extra boolean not null default false;

create or replace function public.generate_checklist_occurrences(p_employee uuid, p_date date)
returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer; m integer := 0;
begin
  if public.shift_for(p_employee, p_date) is null and not exists (
       select 1 from public.employee_details d
         join public.attendance_events a on a.employee_id = d.employee_id and a.ist_date = p_date and a.event_type = 'check_in'
        where d.employee_id = p_employee and d.schedule_mode = 'flexible') then
    return 0;
  end if;
  insert into public.checklist_occurrences(assignment_id, item_id, employee_id, scheduled_date, title_snapshot,
                                            required_snapshot, target_time_snapshot, source)
  select a.id, i.id, a.employee_id, p_date, i.title,
         coalesce(a.required_override, i.is_required),
         coalesce(a.target_time_override, i.target_time),
         case when coalesce(a.recurrence_override, i.recurrence_rule) ->> 'kind' = 'monthly' then 'monthly' else 'schedule' end
    from public.checklist_assignments a
    join public.checklist_items i on i.id = a.item_id
    join public.profiles p on p.id = a.employee_id and p.is_active
   where a.employee_id = p_employee and (a.is_active or a.ends_on >= p_date) and i.status = 'active'
     and a.starts_on <= p_date and (a.ends_on is null or a.ends_on >= p_date)
     and public.checklist_due_for(p_employee, coalesce(a.recurrence_override, i.recurrence_rule), p_date)
     -- a monthly duty already on another day of the same due window (ticked early, then leave moved the due day), or
     -- ticked on the monthly task day earlier that month, is not made again
     and not (coalesce(a.recurrence_override, i.recurrence_rule) ->> 'kind' = 'monthly' and exists (
           select 1 from public.checklist_occurrences o, lateral (select public.monthly_nominal_on_or_after(
                    (coalesce(a.recurrence_override, i.recurrence_rule) ->> 'day')::int, p_date) as nominal) n
            where o.assignment_id = a.id and o.employee_id = a.employee_id and o.scheduled_date <> p_date
              and (not o.extra or o.status = 'completed')
              and (o.scheduled_date between n.nominal - 7 and n.nominal
                   or (o.extra and o.scheduled_date <= n.nominal
                       and date_trunc('month', o.scheduled_date) = date_trunc('month', n.nominal)))))
  on conflict (assignment_id, employee_id, scheduled_date) do nothing;
  get diagnostics n = row_count;

  if extract(day from p_date) = 15 then
    insert into public.checklist_occurrences(assignment_id, item_id, employee_id, scheduled_date, title_snapshot,
                                              required_snapshot, target_time_snapshot, source, extra)
    select a.id, i.id, a.employee_id, p_date, i.title, false, coalesce(a.target_time_override, i.target_time), 'as_required', true
      from public.checklist_assignments a
      join public.checklist_items i on i.id = a.item_id
      join public.profiles p on p.id = a.employee_id and p.is_active
     where a.employee_id = p_employee and (a.is_active or a.ends_on >= p_date) and i.status = 'active'
       and a.starts_on <= p_date and (a.ends_on is null or a.ends_on >= p_date)
       and coalesce(a.recurrence_override, i.recurrence_rule) ->> 'kind' = 'monthly'
       and not exists (select 1 from public.checklist_occurrences o
                        where o.assignment_id = a.id and o.status = 'completed'
                          and date_trunc('month', o.scheduled_date) = date_trunc('month', p_date))
    on conflict (assignment_id, employee_id, scheduled_date) do nothing;
    get diagnostics m = row_count;
  end if;
  return n + m;
end $$;
revoke all on function public.generate_checklist_occurrences(uuid, date) from public, anon, authenticated;

select pg_temp.patch('public.upcoming_monthly_for(uuid,date)',
  'o2\.scheduled_date between e\.nominal - 7 and e\.nominal',
  '(not o2.extra or o2.status = ''completed'') and (o2.scheduled_date between e.nominal - 7 and e.nominal or (o2.extra and o2.scheduled_date <= e.nominal and date_trunc(''month'', o2.scheduled_date) = date_trunc(''month'', e.nominal)))');
