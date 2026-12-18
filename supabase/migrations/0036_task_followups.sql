-- 0036 SOW 5.5 and 5.6: follow-ups on one-time tasks, and linked follow-up tasks.
--  * Every task with a deadline is chased, inside the assignee's own shift hours only: a heads-up the day before, "due
--    today", then up to N overdue reminders (0 to 7, default 3, set per task), at most 5 follow-up messages a person a
--    day. Admin and Super User get one flagged message when a task goes overdue. Per-task switch to turn it all off.
--  * A follow-up task can be created from any task: same person, linked to the original (visible from both records).
-- Runs every 5 minutes (pg_cron); the notification then goes out as push like the others.

alter table public.assigned_items
  add column parent_item_id uuid references public.assigned_items(id),
  add column follow_up_enabled boolean not null default true,
  add column max_overdue_reminders smallint not null default 3 check (max_overdue_reminders between 0 and 7);
create index assigned_items_parent_idx on public.assigned_items(parent_item_id) where parent_item_id is not null;

-- Work hours must follow the same day rule as attendance (override > holiday > weekly pattern): on a holiday nobody is
-- at work. 0034 read the weekly pattern directly and missed holidays.
create or replace function public.in_work_window(p_profile uuid, p_at timestamptz default now()) returns boolean
language sql stable security definer set search_path = '' as
$$
  select exists (
    select 1
      from public.shifts s
     where s.id = public.shift_for(p_profile, (p_at at time zone 'Asia/Kolkata')::date)
       and case when s.end_time >= s.start_time
                then (s.start_time < time '00:15' or (p_at at time zone 'Asia/Kolkata')::time >= s.start_time - interval '15 minutes')
                     and (p_at at time zone 'Asia/Kolkata')::time <= s.end_time
                else (p_at at time zone 'Asia/Kolkata')::time >= s.start_time - interval '15 minutes'
                     or (p_at at time zone 'Asia/Kolkata')::time <= s.end_time end);
$$;
revoke all on function public.in_work_window(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.in_work_window(uuid, timestamptz) to service_role;

-- Management: switch follow-ups on or off for one task and choose how many overdue reminders it gets.
create or replace function public.set_item_followup(p_id uuid, p_enabled boolean, p_max_overdue integer)
returns public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare x public.assigned_items;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_enabled is null or p_max_overdue is null or p_max_overdue not between 0 and 7 then
    raise exception 'Use 0 to 7 overdue reminders' using errcode = '22023';
  end if;
  update public.assigned_items set follow_up_enabled = p_enabled, max_overdue_reminders = p_max_overdue, updated_at = now()
   where id = p_id returning * into x;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (public.current_profile_id(), 'assigned_item.followup', 'assigned_item', x.id,
          format('Follow-ups %s for "%s" (overdue reminders: %s)', case when p_enabled then 'on' else 'off' end, x.title, p_max_overdue));
  return x;
end $$;

-- Management: a follow-up task for the same person, linked to the original task.
create or replace function public.create_follow_up_item(p_parent uuid, p_title text, p_details text, p_due date, p_required boolean)
returns public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  t text := nullif(trim(coalesce(p_title, '')), '');
  d text := nullif(trim(coalesce(p_details, '')), '');
  par public.assigned_items;
  x public.assigned_items;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if t is null or length(t) > 120 then raise exception 'A title of 1-120 characters is required' using errcode = '22023'; end if;
  if d is not null and length(d) > 1000 then raise exception 'Details are too long' using errcode = '22023'; end if;
  if p_due is not null and p_due < today then raise exception 'The due date cannot be in the past' using errcode = '22023'; end if;
  select * into par from public.assigned_items where id = p_parent;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.profiles p where p.id = par.assignee_id and p.role = 'employee' and p.is_active) then
    raise exception 'The person is no longer active' using errcode = 'P0002';
  end if;
  insert into public.assigned_items(kind, title, details, assignee_id, assigned_by, due_date, is_required, priority, parent_item_id)
  values ('follow_up', t, d, par.assignee_id, me, p_due, coalesce(p_required, true), par.priority, par.id)
  returning * into x;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'assigned_item.follow_up', 'assigned_item', x.id, format('Follow-up "%s" linked to "%s"', t, par.title));
  return x;
end $$;

revoke all on function public.set_item_followup(uuid, boolean, integer), public.create_follow_up_item(uuid, text, text, date, boolean) from public, anon;
grant execute on function public.set_item_followup(uuid, boolean, integer), public.create_follow_up_item(uuid, text, text, date, boolean) to authenticated;

create or replace function public.notify_task_followups(p_at timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  d date := (p_at at time zone 'Asia/Kolkata')::date;
  r record;
  stage text;
  left_days integer;
  sent_overdue integer;
  sent_today integer;
  n integer := 0;
  made integer;
begin
  for r in
    select i.id, i.title, i.due_date, i.assignee_id, i.max_overdue_reminders, p.full_name
      from public.assigned_items i
      join public.profiles p on p.id = i.assignee_id and p.is_active and p.role = 'employee'
     where i.kind <> 'info' and i.due_date is not null and i.follow_up_enabled and public.item_is_active(i.status)
       and public.in_work_window(i.assignee_id, p_at)
     order by (i.priority = 'high') desc, i.created_at, i.id
  loop
    left_days := r.due_date - d;
    stage := case when left_days = 1 then 'soon' when left_days = 0 then 'today' when left_days < 0 then 'overdue' end;
    if stage = 'overdue' then
      select count(*) into sent_overdue from public.notifications
       where recipient_id = r.assignee_id and kind = 'task_followup' and entity_id = r.id and payload ->> 'stage' = 'overdue';
      if sent_overdue >= r.max_overdue_reminders then stage := null; end if;
    end if;
    if stage is not null then
      select count(*) into sent_today from public.notifications
       where recipient_id = r.assignee_id and kind = 'task_followup' and (created_at at time zone 'Asia/Kolkata')::date = d;
      if sent_today < 5 then
        insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
        values (r.assignee_id,
                case stage when 'soon' then 'Due tomorrow: ' when 'today' then 'Due today: ' else 'Overdue: ' end || r.title,
                case stage when 'overdue' then format('"%s" was due %s. Open it and finish it, or write why not.', r.title, to_char(r.due_date, 'DD Mon'))
                           else format('"%s" is due %s.', r.title, to_char(r.due_date, 'DD Mon')) end,
                'task_followup', r.id, jsonb_build_object('stage', stage), 'taskfu:' || r.id || ':' || stage || ':' || d)
        on conflict (idempotency_key) do nothing;
        get diagnostics made = row_count;
        n := n + made;
      end if;
    end if;
    if left_days < 0 then
      insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, idempotency_key)
      select m.id, 'Overdue: ' || r.title,
             format('%s has not finished "%s" (due %s).', r.full_name, r.title, to_char(r.due_date, 'DD Mon')),
             'task_overdue', r.id, true, 'taskesc:' || r.id || ':' || m.id
        from public.profiles m where m.role in ('admin', 'super_user') and m.is_active
      on conflict (idempotency_key) do nothing;
      get diagnostics made = row_count;
      n := n + made;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.notify_task_followups(timestamptz) from public, anon, authenticated;
grant execute on function public.notify_task_followups(timestamptz) to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'arna-task-followups';
    perform cron.schedule('arna-task-followups', '*/5 * * * *', 'select public.notify_task_followups()');
  end if;
end $$;
