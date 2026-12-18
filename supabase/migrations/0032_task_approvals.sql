-- 0032 Task approvals (SOW 5.3). One-time tasks and follow-ups can need management's approval; the daily checklist never does.
--  States: open (given) -> accepted -> in_progress -> done. With approval: ... -> submitted -> done, or -> changes_requested
--          -> in_progress -> submitted again. Management can also mark any unfinished task done themselves (a Super User who
--          is happy with the work), or cancel it ("closed by management").
--  Every change of state is kept in assigned_item_events (who, when, from, to, note), which nobody can edit.
--  A task waiting for approval no longer blocks check-out: the employee has done their part.

alter table public.assigned_items drop constraint assigned_items_status_check;
alter table public.assigned_items add constraint assigned_items_status_check
  check (status in ('open', 'accepted', 'in_progress', 'submitted', 'changes_requested', 'done', 'cancelled'));
alter table public.assigned_items
  add column requires_approval boolean not null default false,
  add column submitted_at timestamptz,
  add column decided_by uuid references public.profiles(id),
  add column decided_at timestamptz,
  add column decision_note text check (decision_note is null or length(decision_note) <= 500),
  add constraint assigned_items_approval_kind check (kind <> 'info' or not requires_approval),
  add constraint assigned_items_submitted_has_time check (status <> 'submitted' or submitted_at is not null);

-- Unfinished and still the employee's to work on.
create or replace function public.item_is_active(p_status text) returns boolean
language sql immutable set search_path = '' as
$$ select p_status in ('open', 'accepted', 'in_progress', 'changes_requested') $$;

-- History of states. Written only by the trigger below.
create table public.assigned_item_events (
  id bigint generated always as identity primary key,
  item_id uuid not null references public.assigned_items(id) on delete cascade,
  actor_id uuid references public.profiles(id),
  from_status text,
  to_status text not null,
  note text,
  at timestamptz not null default now()
);
create index assigned_item_events_item on public.assigned_item_events(item_id, id);
alter table public.assigned_item_events enable row level security;
create policy assigned_item_events_select on public.assigned_item_events for select to authenticated using (
  public.can_manage()
  or exists (select 1 from public.assigned_items i where i.id = item_id and i.assignee_id = public.current_profile_id() and public.is_ready())
);
revoke insert, update, delete, truncate on public.assigned_item_events from anon, authenticated;
create trigger assigned_item_events_no_update before update or delete on public.assigned_item_events
  for each row execute function public.forbid_change();

create or replace function public.log_assigned_item_event() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into public.assigned_item_events(item_id, actor_id, from_status, to_status, note)
    values (new.id,
            case when tg_op = 'INSERT' then new.assigned_by else coalesce(public.current_profile_id(), new.decided_by) end,
            case when tg_op = 'INSERT' then null else old.status end,
            new.status,
            case new.status when 'submitted' then new.completed_note when 'done' then coalesce(new.decision_note, new.completed_note)
                            when 'changes_requested' then new.decision_note end);
  end if;
  return new;
end $$;
revoke all on function public.log_assigned_item_event() from public, anon, authenticated;
create trigger assigned_items_log_event after insert or update of status on public.assigned_items
  for each row execute function public.log_assigned_item_event();

-- Items that already exist start their history from creation (and finishing, if finished).
insert into public.assigned_item_events(item_id, actor_id, from_status, to_status, at)
  select id, assigned_by, null, 'open', created_at from public.assigned_items;
insert into public.assigned_item_events(item_id, actor_id, from_status, to_status, note, at)
  select id, case when status = 'done' then assignee_id end, 'open', status, completed_note, coalesce(completed_at, updated_at)
    from public.assigned_items where status <> 'open';

-- create: one more defaulted parameter. The 7-argument version is dropped so calls stay unambiguous.
drop function public.create_assigned_items(text, text, text, uuid[], date, boolean, text);
create or replace function public.create_assigned_items(
  p_kind text, p_title text, p_details text, p_assignees uuid[], p_due date, p_required boolean,
  p_priority text default 'normal', p_requires_approval boolean default false
) returns setof public.assigned_items
language plpgsql security definer set search_path = '' as
$$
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
      insert into public.assigned_items(kind, title, details, assignee_id, assigned_by, due_date, is_required, priority, requires_approval)
      select p_kind, t, d, a.id, me, p_due, req, coalesce(p_priority, 'normal'), appr from (select distinct unnest(p_assignees) as id) a
      returning *)
    select * from ins order by id;
  insert into public.audit_logs(actor_id, action, entity_type, summary)
  values (me, 'assigned_item.create', 'assigned_item',
          format('Gave %s "%s" to %s people%s', p_kind, t, cardinality(p_assignees), case when appr then ' (needs approval)' else '' end));
end $$;
revoke all on function public.create_assigned_items(text, text, text, uuid[], date, boolean, text, boolean) from public, anon;
grant execute on function public.create_assigned_items(text, text, text, uuid[], date, boolean, text, boolean) to authenticated;

-- Employee: "Accept" (seen it, will do it). Only from open.
create or replace function public.accept_assigned_item(p_id uuid) returns public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  x public.assigned_items;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into x from public.assigned_items where id = p_id and assignee_id = emp for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if x.kind = 'info' then raise exception 'Information is only read' using errcode = '22023'; end if;
  if x.status = 'open' then
    update public.assigned_items set status = 'accepted', updated_at = now() where id = x.id returning * into x;
  elsif x.status in ('cancelled') then
    raise exception 'This was cancelled by management' using errcode = '55000';
  end if;
  return x;
end $$;

-- Employee: "I'm working on it". From open or accepted, or after management asked for changes.
create or replace function public.start_assigned_item(p_id uuid) returns public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  x public.assigned_items;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into x from public.assigned_items where id = p_id and assignee_id = emp for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if x.kind = 'info' then raise exception 'Information is only read' using errcode = '22023'; end if;
  if x.status in ('open', 'accepted', 'changes_requested') then
    update public.assigned_items set status = 'in_progress', updated_at = now() where id = x.id returning * into x;
  elsif x.status <> 'in_progress' then
    raise exception 'This task is not open' using errcode = '55000';
  end if;
  return x;
end $$;

-- Employee: finish. Goes to management for approval when the task needs it, otherwise it is done.
create or replace function public.complete_assigned_item(p_id uuid, p_note text default null)
returns public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  n text := nullif(trim(coalesce(p_note, '')), '');
  x public.assigned_items;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if n is not null and length(n) > 500 then raise exception 'The note is too long' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(emp::text, 1));
  select * into x from public.assigned_items where id = p_id and assignee_id = emp for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if x.status = 'cancelled' then raise exception 'This was cancelled by management' using errcode = '55000'; end if;
  if public.item_is_active(x.status) then
    if x.requires_approval then
      update public.assigned_items set status = 'submitted', submitted_at = now(), completed_note = n, updated_at = now()
       where id = x.id returning * into x;
    else
      update public.assigned_items set status = 'done', completed_at = now(), completed_note = n, updated_at = now()
       where id = x.id returning * into x;
    end if;
  end if;
  return x;
end $$;

-- Management: approve, or ask for changes (a note saying what to change is required). Management may also mark an
-- unfinished task done directly (approve on a task that was not handed in); asking for changes needs a hand-in.
create or replace function public.decide_assigned_item(p_id uuid, p_approve boolean, p_note text default null)
returns public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  n text := nullif(trim(coalesce(p_note, '')), '');
  x public.assigned_items;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'Approve or ask for changes' using errcode = '22023'; end if;
  if n is not null and length(n) > 500 then raise exception 'The note is too long' using errcode = '22023'; end if;
  if not p_approve and n is null then raise exception 'Say what needs to change' using errcode = '22023'; end if;
  select * into x from public.assigned_items where id = p_id for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if x.kind = 'info' then raise exception 'Information is only read' using errcode = '22023'; end if;
  if not (x.status = 'submitted' or (p_approve and public.item_is_active(x.status))) then
    raise exception 'This task is not waiting for approval' using errcode = '55000';
  end if;
  if p_approve then
    -- completed_at is when the work was handed in, so "on time" is judged by the employee's work, not by the approval.
    update public.assigned_items set status = 'done', completed_at = coalesce(x.submitted_at, now()), decided_by = me, decided_at = now(),
           decision_note = n, updated_at = now() where id = x.id returning * into x;
  else
    update public.assigned_items set status = 'changes_requested', decided_by = me, decided_at = now(),
           decision_note = n, updated_at = now() where id = x.id returning * into x;
  end if;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, case when p_approve then 'assigned_item.approve' else 'assigned_item.changes' end, 'assigned_item', x.id,
          format('%s "%s"', case when p_approve then 'Approved' else 'Asked for changes on' end, x.title));
  return x;
end $$;

-- Management: close any unfinished item ("closed by management").
create or replace function public.cancel_assigned_item(p_id uuid) returns public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare x public.assigned_items;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  select * into x from public.assigned_items where id = p_id for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if x.status not in ('done', 'cancelled') then
    update public.assigned_items set status = 'cancelled', decided_by = public.current_profile_id(), decided_at = now(), updated_at = now()
     where id = x.id returning * into x;
  end if;
  return x;
end $$;

revoke all on function public.accept_assigned_item(uuid), public.start_assigned_item(uuid), public.complete_assigned_item(uuid, text),
  public.decide_assigned_item(uuid, boolean, text), public.cancel_assigned_item(uuid) from public, anon;
grant execute on function public.accept_assigned_item(uuid), public.start_assigned_item(uuid), public.complete_assigned_item(uuid, text),
  public.decide_assigned_item(uuid, boolean, text), public.cancel_assigned_item(uuid) to authenticated;

-- Notifications for every step that someone else needs to know about.
create or replace function public.notify_assigned_item() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare who text; label text; ev bigint;
begin
  label := case new.kind when 'task' then 'New task' when 'follow_up' then 'Follow-up' else 'For your information' end;
  if new.priority = 'high' then label := 'Urgent: ' || lower(label); end if;
  if tg_op = 'INSERT' then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
    values (new.assignee_id, label || ': ' || new.title,
            concat_ws(' · ', case when new.due_date is not null then 'Due ' || to_char(new.due_date, 'DD Mon') end,
                      case when new.requires_approval then 'Needs approval when done' end,
                      left(new.details, 200)),
            'assigned_item', new.id, jsonb_build_object('item_kind', new.kind), 'assigned:' || new.id || ':new')
    on conflict (idempotency_key) do nothing;
    return new;
  end if;
  if new.status is not distinct from old.status then return new; end if;
  -- each hand-in and each request for changes is its own message: key it on the history row (written by the
  -- assigned_items_log_event trigger, which runs first because triggers fire in name order)
  select max(id) into ev from public.assigned_item_events where item_id = new.id;
  select full_name into who from public.profiles where id = new.assignee_id;
  if new.status = 'submitted' then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
    values (new.assigned_by, coalesce(who, 'Employee') || ' asks for approval: ' || new.title,
            coalesce('“' || left(new.completed_note, 200) || '”', 'Ready for your approval'),
            'assigned_item_submitted', new.id, jsonb_build_object('item_kind', new.kind),
            'assigned:' || new.id || ':ev:' || ev)
    on conflict (idempotency_key) do nothing;
  elsif new.status = 'changes_requested' then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
    values (new.assignee_id, 'Changes needed: ' || new.title, left(new.decision_note, 300),
            'assigned_item_changes', new.id, jsonb_build_object('item_kind', new.kind),
            'assigned:' || new.id || ':ev:' || ev)
    on conflict (idempotency_key) do nothing;
  elsif new.status = 'done' and new.decided_by is not null and new.decided_by <> new.assignee_id then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
    values (new.assignee_id, case when old.status = 'submitted' then 'Approved: ' else 'Marked done by management: ' end || new.title, coalesce('“' || left(new.decision_note, 200) || '”', 'Well done'),
            'assigned_item_approved', new.id, jsonb_build_object('item_kind', new.kind), 'assigned:' || new.id || ':approved')
    on conflict (idempotency_key) do nothing;
  elsif new.status = 'done' and new.assigned_by <> new.assignee_id then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
    values (new.assigned_by,
            coalesce(who, 'Employee') || case when new.kind = 'info' then ' read: ' else ' finished: ' end || new.title,
            coalesce('“' || left(new.completed_note, 200) || '”', 'Done'),
            'assigned_item_done', new.id, jsonb_build_object('item_kind', new.kind), 'assigned:' || new.id || ':done')
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;

-- Things still to do (used by the check-in prompts): every unfinished state the employee still works on.
create or replace function public.pending_things(p_employee uuid, p_date date) returns text[]
language sql stable security definer set search_path = '' as
$$
  select coalesce(array_agg(t order by ord, t), '{}') from (
    select title_snapshot as t, 1 as ord from public.checklist_occurrences
     where employee_id = p_employee and scheduled_date = p_date and status = 'pending'
    union all
    select title, case when kind = 'info' then 3 else 2 end from public.assigned_items
     where assignee_id = p_employee and public.item_is_active(status) and (due_date is null or due_date <= p_date)
  ) x
$$;
revoke all on function public.pending_things(uuid, date) from public, anon, authenticated;

-- Copied from 0024 except the task blocker: every unfinished state counts, but only for tasks due today (or given today
-- without a date). Older unfinished tasks are carried forward and shown as not done; they no longer stop a check-out (SOW 5.4).
create or replace function public.record_attendance(
  p_workplace_id uuid,
  p_event_type public.attendance_event_type,
  p_gps_state text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_m double precision,
  p_reason text,
  p_idempotency_key text,
  p_exception_reason text default null,
  p_note text default null
) returns public.attendance_events
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  w public.workplaces;
  existing public.attendance_events;
  last_ev public.attendance_events;
  today date := (now() at time zone 'Asia/Kolkata')::date;
  verif public.attendance_verification;
  dist double precision;
  reason text := nullif(trim(coalesce(p_reason, '')), '');
  exc text := nullif(trim(coalesce(p_exception_reason, '')), '');
  nt text := case when p_event_type = 'check_out' then nullif(trim(coalesce(p_note, '')), '') end;
  sh public.shifts;
  sid uuid;
  late boolean := false;
  newhire boolean := false;
  blocked jsonb := '[]'::jsonb;
  blocked_tasks jsonb := '[]'::jsonb;
  row_out public.attendance_events;
begin
  if emp is null or not public.is_ready() then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if (select role from public.profiles where id = emp) <> 'employee' then
    raise exception 'Only employees record attendance' using errcode = '42501';
  end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) not between 8 and 100 then
    raise exception 'A request key of 8-100 characters is required' using errcode = '22023';
  end if;
  if p_gps_state not in ('ok', 'unavailable', 'denied') then
    raise exception 'Unknown GPS state' using errcode = '22023';
  end if;
  if (reason is not null and length(reason) > 500) or (exc is not null and length(exc) > 500)
     or (nt is not null and length(nt) > 1000) then
    raise exception 'Reason is too long' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(emp::text, 0));

  select * into existing from public.attendance_events
   where employee_id = emp and idempotency_key = p_idempotency_key;
  if found then return existing; end if;

  select * into w from public.workplaces where id = p_workplace_id and is_active;
  if not found or not exists (select 1 from public.employee_workplaces
                               where employee_id = emp and workplace_id = p_workplace_id) then
    raise exception 'You are not assigned to this workplace' using errcode = '42501';
  end if;

  select * into last_ev from public.attendance_events where employee_id = emp and ist_date = today
   order by seq desc limit 1;
  if p_event_type = 'check_in' then
    if found and last_ev.event_type = 'check_in' then
      raise exception 'Already checked in' using errcode = '23505';
    end if;
  else
    if not found or last_ev.event_type <> 'check_in' then
      raise exception 'No open check-in to close' using errcode = '55000';
    end if;
    if last_ev.workplace_id is distinct from p_workplace_id and last_ev.workplace_id is not null then
      raise exception 'Check out at the workplace you checked in to' using errcode = '55000';
    end if;
  end if;

  if p_gps_state = 'ok' then
    if p_latitude is null or p_longitude is null
       or p_latitude not between -90 and 90 or p_longitude not between -180 and 180
       or (p_accuracy_m is not null and (p_accuracy_m < 0 or p_accuracy_m > 100000)) then
      raise exception 'Invalid coordinates' using errcode = '22023';
    end if;
    dist := public.distance_m(p_latitude, p_longitude, w.latitude, w.longitude);
    verif := case when dist <= w.geofence_radius_m then 'verified' else 'outside_geofence' end;
  else
    p_latitude := null; p_longitude := null; p_accuracy_m := null; dist := null;
    verif := case p_gps_state when 'denied' then 'permission_denied' else 'unverified_gps_unavailable' end;
  end if;

  if verif <> 'verified' and (reason is null or length(reason) < 3) then
    raise exception 'A reason is required' using errcode = '23514';
  end if;

  -- Checkout blockers [4.2]: required checklist items still pending today, and required one-time tasks / follow-ups
  -- that are open and due today or earlier (or have no due date).
  if p_event_type = 'check_out' then
    perform public.generate_checklist_occurrences(emp, today);
    select coalesce(jsonb_agg(jsonb_build_object('type', 'checklist', 'id', id, 'title', title_snapshot)
                              order by title_snapshot, id), '[]'::jsonb)
      into blocked
      from public.checklist_occurrences
     where employee_id = emp and scheduled_date = today and required_snapshot and status = 'pending';
    select coalesce(jsonb_agg(jsonb_build_object('type', 'task', 'id', id, 'title', title) order by title, id), '[]'::jsonb)
      into blocked_tasks
      from public.assigned_items
     where assignee_id = emp and public.item_is_active(status) and is_required
       and (due_date = today or (due_date is null and (created_at at time zone 'Asia/Kolkata')::date = today));
    blocked := blocked || blocked_tasks;
    if jsonb_array_length(blocked) > 0 and (exc is null or length(exc) < 3) then
      raise exception 'Complete your required items first, or check out as an exception with a reason'
        using errcode = '55006', detail = blocked::text;
    end if;
  else
    exc := null;
  end if;

  if p_event_type = 'check_in'
     and not exists (select 1 from public.attendance_events
                      where employee_id = emp and ist_date = today and event_type = 'check_in') then
    sid := public.shift_for(emp, today);
    if sid is not null then
      select * into sh from public.shifts where id = sid;
      late := (now() at time zone 'Asia/Kolkata') >
              (today + sh.start_time) + make_interval(mins => sh.grace_minutes);
    end if;
    if not exists (select 1 from public.attendance_events where employee_id = emp and event_type = 'check_in') then
      newhire := late or sid is null;
      if newhire then late := false; end if;
    end if;
  end if;

  insert into public.attendance_events(
    employee_id, workplace_id, event_type, occurred_at, ist_date, latitude, longitude, location_accuracy_m,
    distance_from_workplace_m, verification, exception_reason, review_required, idempotency_key,
    is_late, shift_id, shift_start, shift_end, shift_grace_minutes, checkout_note)
  values (
    emp, p_workplace_id, p_event_type, now(), today, p_latitude, p_longitude, p_accuracy_m,
    dist, verif,
    case when verif <> 'verified' or newhire
         then nullif(concat_ws('; ', case when verif <> 'verified' then reason end,
                               case when newhire then 'New to the job (automatic)' end), '') end,
    verif <> 'verified' or newhire, p_idempotency_key,
    late, sh.id, sh.start_time, sh.end_time, sh.grace_minutes, nt)
  returning * into row_out;

  if jsonb_array_length(blocked) > 0 then
    insert into public.checkout_exceptions(attendance_event_id, employee_id, reason, blocked_items)
    values (row_out.id, emp, exc, blocked);
  end if;
  return row_out;
end $$;

-- Copied from 0030/0031 except the state checks.
create or replace function public.post_item_message(p_item_id uuid, p_body text) returns public.assigned_item_messages
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  it public.assigned_items;
  who text;
  b text := trim(coalesce(p_body, ''));
  m public.assigned_item_messages;
begin
  if me is null or not public.is_ready() then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into it from public.assigned_items where id = p_item_id;
  if not found then raise exception 'No such task' using errcode = 'P0002'; end if;
  if not (public.can_manage() or it.assignee_id = me) then raise exception 'Not your task' using errcode = '42501'; end if;
  if length(b) = 0 or length(b) > 1000 then raise exception 'Write a message of 1 to 1000 characters' using errcode = '22023'; end if;
  if it.status in ('done', 'cancelled') then raise exception 'This task is closed' using errcode = '55000'; end if;
  if (select count(*) from public.assigned_item_messages where item_id = p_item_id) >= 200 then
    raise exception 'This conversation is full' using errcode = '55000';
  end if;
  insert into public.assigned_item_messages(item_id, author_id, body) values (p_item_id, me, b) returning * into m;
  select full_name into who from public.profiles where id = me;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select case when me = it.assignee_id then it.assigned_by else it.assignee_id end,
         coalesce(who, 'Someone') || ' on: ' || it.title, left(b, 200), 'item_message', it.id, 'itemmsg:' || m.id
   where (case when me = it.assignee_id then it.assigned_by else it.assignee_id end) <> me
  on conflict (idempotency_key) do nothing;
  return m;
end $$;

create or replace function public.can_use_item_folder(p_path text) returns boolean
language plpgsql stable security definer set search_path = '' as
$$
declare
  it public.assigned_items;
  me uuid := public.current_profile_id();
begin
  if me is null or not public.is_ready() or p_path is null then return false; end if;
  if p_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' then return false; end if;
  select * into it from public.assigned_items where id = split_part(p_path, '/', 1)::uuid;
  if not found or not public.item_is_active(it.status) then return false; end if;
  return public.can_manage() or it.assignee_id = me;
end $$;

create or replace function public.register_task_photo(p_item_id uuid, p_path text, p_size integer, p_type text) returns public.task_photos
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  it public.assigned_items;
  r public.task_photos;
  ext text;
  want text;
begin
  if me is null or not public.is_ready() then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into it from public.assigned_items where id = p_item_id;
  if not found then raise exception 'No such task' using errcode = 'P0002'; end if;
  if not (public.can_manage() or it.assignee_id = me) then raise exception 'Not your task' using errcode = '42501'; end if;
  if p_size is null or p_size < 1 or p_size > 6291456 then raise exception 'A photo must be between 1 byte and 6 MB' using errcode = '22023'; end if;
  ext := lower(substring(coalesce(p_path, '') from '\.([a-z]+)$'));
  want := case p_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' end;
  if want is null or ext is distinct from want then
    raise exception 'Only JPEG, PNG or WebP photos' using errcode = '22023';
  end if;
  if p_path !~ ('^' || p_item_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') then
    raise exception 'The photo is not stored in this task''s folder' using errcode = '22023';
  end if;
  if not public.item_is_active(it.status) then raise exception 'This task is closed' using errcode = '55000'; end if;
  if (select count(*) from public.task_photos where item_id = p_item_id and expires_at > now()) >= 5 then
    raise exception 'At most 5 photos per task' using errcode = '55000';
  end if;
  insert into public.task_photos(item_id, uploader_id, path, size_bytes, content_type) values (p_item_id, me, p_path, p_size, p_type) returning * into r;
  return r;
end $$;

