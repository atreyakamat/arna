-- 0081 (owner, 31 Dec 2026): a person sees every task they have, whenever it is due, and can tick a monthly task at any
-- time in its month (it is then done for that month) or mark an "as required" one done today.

create function public.my_all_tasks()
returns table(item_id uuid, title text, instructions text, recurrence jsonb, due_date date, done_at timestamptz, can_undo boolean)
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date := date_trunc('month', (now() at time zone 'Asia/Kolkata')::date)::date;
  m1 date := (date_trunc('month', (now() at time zone 'Asia/Kolkata')::date) + interval '1 month - 1 day')::date;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  return query
    with t as (
      select a.id as aid, i.id as iid, i.title, i.instructions, coalesce(a.recurrence_override, i.recurrence_rule) as rule
        from public.checklist_assignments a
        join public.checklist_items i on i.id = a.item_id and i.status = 'active'
       where a.employee_id = emp and a.is_active and a.starts_on <= today and (a.ends_on is null or a.ends_on >= today)
    ), n as (
      select t.*, case when t.rule ->> 'kind' = 'monthly' then m0 + least((t.rule ->> 'day')::int, extract(day from m1)::int) - 1 end as nominal
        from t
    )
    select n.iid, n.title, n.instructions, n.rule,
           case when n.nominal is not null then coalesce(public.monthly_effective_due(emp, n.nominal), n.nominal) end,
           o.completed_at,
           coalesce((o.completed_at at time zone 'Asia/Kolkata')::date = today, false)
      from n
      left join lateral (
        select c.completed_at from public.checklist_occurrences c
         where c.assignment_id = n.aid and c.employee_id = emp and c.status = 'completed'
           and case n.rule ->> 'kind' when 'monthly' then c.scheduled_date between least(m0, coalesce(public.monthly_effective_due(emp, n.nominal), m0)) and m1 else c.scheduled_date = today end
         order by c.completed_at desc limit 1) o on true
     order by 5 nulls last, n.title, n.iid;
end $$;

create function public.tick_my_task(p_item uuid, p_done boolean) returns void
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date := date_trunc('month', (now() at time zone 'Asia/Kolkata')::date)::date;
  m1 date := (date_trunc('month', (now() at time zone 'Asia/Kolkata')::date) + interval '1 month - 1 day')::date;
  a public.checklist_assignments;
  i public.checklist_items;
  o public.checklist_occurrences;
  kind text;
  due date;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_done is null then raise exception 'Decision required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(emp::text, 1));
  select * into a from public.checklist_assignments
   where item_id = p_item and employee_id = emp and is_active and starts_on <= today and (ends_on is null or ends_on >= today);
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  select * into i from public.checklist_items where id = p_item and status = 'active';
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  kind := coalesce(a.recurrence_override, i.recurrence_rule) ->> 'kind';
  if kind not in ('monthly', 'as_required') then
    raise exception 'Tick this task on today''s list' using errcode = '22023';
  end if;
  if kind = 'monthly' then
    due := m0 + least((coalesce(a.recurrence_override, i.recurrence_rule) ->> 'day')::int, extract(day from m1)::int) - 1;
    due := coalesce(public.monthly_effective_due(emp, due), due);
  end if;

  -- this month's (or today's) line: a finished one first, then the due-day line before an extra reminder line
  select * into o from public.checklist_occurrences
   where assignment_id = a.id and employee_id = emp
     and case when kind = 'monthly' then scheduled_date between least(m0, due) and m1 else scheduled_date = today end
   order by (status = 'completed') desc, extra, scheduled_date desc limit 1 for update;

  if p_done then
    if o.id is not null and o.status = 'completed' then return; end if;
    if o.status = 'waived' then raise exception 'This item was waived by management' using errcode = '55000'; end if;
    if o.id is null then
      insert into public.checklist_occurrences(assignment_id, item_id, employee_id, scheduled_date, title_snapshot, required_snapshot,
                                               target_time_snapshot, source, extra, instructions, steps, steps_done,
                                               status, completed_at, completed_by)
      values (a.id, i.id, emp, case when kind = 'monthly' and due >= today then due else today end, i.title,
              -- a line made after its day, or for an "as required" task, is never something left undone
              kind = 'monthly' and due >= today, coalesce(a.target_time_override, i.target_time), kind,
              kind = 'monthly' and due < today, i.instructions, i.steps, i.steps, 'completed', now(), emp)
      returning * into o;
    else
      update public.checklist_occurrences set status = 'completed', completed_at = now(), completed_by = emp, steps_done = steps
       where id = o.id returning * into o;
    end if;
    insert into public.checklist_completions(occurrence_id, actor_id, action) values (o.id, emp, 'complete');
  else
    if o.id is null or o.status <> 'completed' then return; end if;
    if (o.completed_at at time zone 'Asia/Kolkata')::date <> today then
      raise exception 'Only a tick made today can be removed' using errcode = '55000';
    end if;
    update public.checklist_occurrences set status = 'pending', completed_at = null, completed_by = null, steps_done = '{}'
     where id = o.id;
    insert into public.checklist_completions(occurrence_id, actor_id, action) values (o.id, emp, 'undo');
  end if;
end $$;

revoke all on function public.my_all_tasks(), public.tick_my_task(uuid, boolean) from public, anon;
grant execute on function public.my_all_tasks(), public.tick_my_task(uuid, boolean) to authenticated;
