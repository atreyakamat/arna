-- 0083 (owner, 1 Jan 2027): a daily, monthly or as-required task that staff add for themselves waits for an Admin or a
-- Super User to approve it. Until then it is only a request: it is kept apart from the checklists, so it is on no list,
-- is never something left undone, and is in no report or reminder. Staff can add, and nothing else: not change, take
-- back or delete. Tasks staff added before this stay as they are.
-- Apply this before the phone update and the web dashboard that use it. An app from before it still works: what it adds
-- waits too, and the manager's notice still opens that person.

create table public.own_task_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  title text not null check (length(trim(title)) between 1 and 120),
  instructions text check (length(instructions) <= 500),
  recurrence_rule jsonb not null check (public.checklist_recurrence_valid(recurrence_rule)
                                        and recurrence_rule ->> 'kind' in ('daily', 'monthly', 'as_required')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  decision_note text check (length(decision_note) <= 500),
  -- the checklist task that approving it made
  item_id uuid references public.checklist_items(id),
  constraint own_task_requests_decided check ((status = 'pending') = (decided_by is null and decided_at is null)),
  constraint own_task_requests_item check ((status = 'approved') = (item_id is not null))
);
create index own_task_requests_employee_idx on public.own_task_requests(employee_id, created_at desc);
create index own_task_requests_pending_idx on public.own_task_requests(created_at) where status = 'pending';
create index own_task_requests_decided_by_idx on public.own_task_requests(decided_by);
create index own_task_requests_item_idx on public.own_task_requests(item_id);
alter table public.own_task_requests enable row level security;
create policy own_task_requests_select_mgmt on public.own_task_requests for select to authenticated
  using ((select public.can_manage()));
create policy own_task_requests_select_own on public.own_task_requests for select to authenticated
  using (employee_id = (select public.current_profile_id()) and (select public.is_ready()));
-- read only: the two functions below are the only way in
revoke all on public.own_task_requests from anon, authenticated;
grant select on public.own_task_requests to authenticated;

create function public.own_task_kind_label(p_rule jsonb) returns text language sql immutable set search_path = '' as
$$ select case p_rule ->> 'kind' when 'as_required' then 'an as required' else 'a ' || (p_rule ->> 'kind') end $$;
revoke all on function public.own_task_kind_label(jsonb) from public, anon, authenticated;

-- Employee: ask for a task of their own. Same name and arguments as before (0076); it now returns the request's id.
create or replace function public.create_own_daily_task(p_title text, p_instructions text default null,
  p_kind text default 'daily', p_day integer default null)
returns uuid language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  t text := nullif(trim(coalesce(p_title, '')), '');
  instr text := nullif(trim(coalesce(p_instructions, '')), '');
  who text;
  rule jsonb;
  r public.own_task_requests;
begin
  select full_name into who from public.profiles where id = me and role = 'employee' and is_active;
  if not found or not public.is_ready() then
    raise exception 'Only employees add their own tasks' using errcode = '42501';
  end if;
  if t is null or length(t) > 120 then raise exception 'Write a title of up to 120 characters' using errcode = '22023'; end if;
  if length(instr) > 500 then raise exception 'Keep the details under 500 characters' using errcode = '22023'; end if;
  if p_kind is null or p_kind not in ('daily', 'monthly', 'as_required') then
    raise exception 'Choose daily, monthly or as required' using errcode = '22023';
  end if;
  if p_kind = 'monthly' and (p_day is null or p_day not between 1 and 31) then
    raise exception 'Choose a day of the month, 1 to 31' using errcode = '22023';
  end if;
  rule := case when p_kind = 'monthly' then jsonb_build_object('kind', p_kind, 'day', p_day) else jsonb_build_object('kind', p_kind) end;
  perform public.refuse_after_check_out(me);
  perform pg_advisory_xact_lock(hashtextextended(me::text, 1));
  -- a second tap, or a retry after the answer was lost
  if exists (select 1 from public.own_task_requests where employee_id = me and status = 'pending'
              and lower(title) = lower(t) and recurrence_rule ->> 'kind' = p_kind) then
    raise exception 'You already added this. It is waiting for approval.' using errcode = '55000';
  end if;
  if (select count(*) from public.checklist_assignments x join public.checklist_items y on y.id = x.item_id
       where x.employee_id = me and x.is_active and y.owner_id = me and y.created_by = me)
     + (select count(*) from public.own_task_requests where employee_id = me and status = 'pending') >= 50 then
    raise exception 'You already have 50 tasks of your own. Ask your manager to remove one.' using errcode = '55000';
  end if;
  insert into public.own_task_requests(employee_id, title, instructions, recurrence_rule)
  values (me, t, instr, rule) returning * into r;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'checklist.own_task_ask', 'own_task_request', r.id, format('Asked for %s task "%s"', public.own_task_kind_label(rule), t));
  perform public.notify_managers(who || ' wants to add ' || public.own_task_kind_label(rule) || ' task: ' || t,
    coalesce(left(instr, 200), 'Approve it or say no'), 'own_daily_task', me, 'ownask:' || r.id);
  return r.id;
end $$;
revoke all on function public.create_own_daily_task(text, text, text, integer) from public, anon;
grant execute on function public.create_own_daily_task(text, text, text, integer) to authenticated;

-- Admin or Super User: approve it, which puts it on the person's checklist, or say no with a reason.
create function public.decide_own_task(p_id uuid, p_approve boolean, p_note text default null)
returns public.own_task_requests language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  note text := nullif(trim(coalesce(p_note, '')), '');
  r public.own_task_requests;
  emp public.profiles;
  i public.checklist_items;
  a public.checklist_assignments;
  last public.attendance_event_type;
  starts date;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'Decision required' using errcode = '22023'; end if;
  if length(note) > 500 then raise exception 'The note is too long' using errcode = '22023'; end if;
  select * into r from public.own_task_requests where id = p_id;
  if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
  -- the same lock as every other change to this person's checklist, then the row as it is now
  perform pg_advisory_xact_lock(hashtextextended(r.employee_id::text, 1));
  select * into r from public.own_task_requests where id = p_id for update;
  if r.status <> 'pending' then raise exception 'Already decided' using errcode = '55000'; end if;
  if not p_approve and note is null then raise exception 'Say why it was not approved' using errcode = '22023'; end if;

  if p_approve then
    select * into emp from public.profiles where id = r.employee_id and role = 'employee' and is_active;
    if not found then raise exception 'Employee not found or inactive' using errcode = 'P0002'; end if;
    -- someone who has left for the day can no longer do it today, so it must not count as left undone
    select event_type into last from public.attendance_events where employee_id = r.employee_id and ist_date = today
     order by occurred_at desc, seq desc limit 1;
    starts := case when last = 'check_out' then today + 1 else today end;
    perform set_config('arna.task_change', '1', true);
    -- created_by stays the employee: it is their own task (0072)
    insert into public.checklist_items(title, instructions, recurrence_rule, is_required, status, created_by, owner_id, version)
    values (r.title, r.instructions, r.recurrence_rule, false, 'active', r.employee_id, r.employee_id, 1) returning * into i;
    insert into public.checklist_assignments(item_id, employee_id, starts_on) values (i.id, r.employee_id, starts) returning * into a;
    perform set_config('arna.task_change', '', true);
    perform public.log_checklist_change(r.employee_id, i.id, 'add', null, public.checklist_task_snapshot(i, a), starts);
    if starts = today then perform public.generate_checklist_occurrences(r.employee_id, today); end if;
  end if;

  update public.own_task_requests
     set status = case when p_approve then 'approved' else 'rejected' end, decided_by = me, decided_at = now(),
         decision_note = note, item_id = i.id
   where id = r.id returning * into r;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  values (r.employee_id, format(case when p_approve then 'Approved: %s' else 'Not approved: %s' end, r.title),
          coalesce(left(note, 200), case when starts > today then 'It is on your list from tomorrow' else 'It is on your list now' end),
          'own_task_decision', r.id, 'ownask:' || r.id || ':decided')
  on conflict (idempotency_key) do nothing;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  select me, case when p_approve then 'checklist.own_task_approve' else 'checklist.own_task_reject' end, 'own_task_request', r.id,
         format(case when p_approve then 'Approved "%s" for %s' else 'Said no to "%s" for %s' end, r.title, p.full_name)
    from public.profiles p where p.id = r.employee_id;
  return r;
end $$;
revoke all on function public.decide_own_task(uuid, boolean, text) from public, anon;
grant execute on function public.decide_own_task(uuid, boolean, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'own_task_requests') then
    alter publication supabase_realtime add table public.own_task_requests;
  end if;
end $$;
