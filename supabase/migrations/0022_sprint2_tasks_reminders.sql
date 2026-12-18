-- 0022 Sprint 2: per-person recurring duties, one-time tasks / follow-ups / information, check-out gate, 2-hour reminders.
--
--  1. Each assignment of a recurring item to a person can carry its own repeat rule, target time and "required" flag
--     (null = use the item's own setting). Changes apply from tomorrow: today's list is generated first with the old values.
--  2. assigned_items: one-time tasks, follow-ups and information given by Admin / Super User to people (one row per person).
--  3. record_attendance: open REQUIRED tasks/follow-ups due today or earlier join the checklist items that block a
--     normal check-out; the employee completes them or gives a reason (recorded and flagged, never approved).
--  4. Reminders: every 2 hours after a check-in, a person with things still to do gets one in-app/push reminder.
--     create_due_reminders() is idempotent per person and 2-hour slot; scheduled with pg_cron where it exists.

-- ---------- 1. per-person overrides ----------
alter table public.checklist_assignments
  add column recurrence_override jsonb,
  add column target_time_override time,
  add column required_override boolean,
  add constraint checklist_assignments_recurrence_override_valid
    check (recurrence_override is null or public.checklist_recurrence_valid(recurrence_override));

create or replace function public.generate_checklist_occurrences(p_employee uuid, p_date date)
returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer;
begin
  if public.shift_for(p_employee, p_date) is null then return 0; end if;
  insert into public.checklist_occurrences(assignment_id, item_id, employee_id, scheduled_date, title_snapshot,
                                            required_snapshot, target_time_snapshot)
  select a.id, i.id, a.employee_id, p_date, i.title,
         coalesce(a.required_override, i.is_required),
         coalesce(a.target_time_override, i.target_time)
    from public.checklist_assignments a
    join public.checklist_items i on i.id = a.item_id
    join public.profiles p on p.id = a.employee_id and p.is_active
   where a.employee_id = p_employee and a.is_active and i.status = 'active'
     and a.starts_on <= p_date and (a.ends_on is null or a.ends_on >= p_date)
     and public.checklist_due(coalesce(a.recurrence_override, i.recurrence_rule), p_date)
  on conflict (assignment_id, employee_id, scheduled_date) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.generate_checklist_occurrences(uuid, date) from public, anon, authenticated;

-- Management: give one person an item with their own repeat rule / time / required flag (null = the item's setting).
-- Creates the assignment (from tomorrow) when the person does not have it yet.
create or replace function public.set_checklist_assignment_options(
  p_item uuid, p_employee uuid, p_rule jsonb, p_time time, p_required boolean
) returns void
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  it public.checklist_items;
  emp public.profiles;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_rule is not null and not public.checklist_recurrence_valid(p_rule) then
    raise exception 'That repeat rule is not valid' using errcode = '22023';
  end if;
  select * into it from public.checklist_items where id = p_item;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  select * into emp from public.profiles where id = p_employee and role = 'employee' and is_active;
  if not found then raise exception 'Employee not found or inactive' using errcode = 'P0002'; end if;
  -- freeze today's list with the old values so a change never rewrites today
  perform public.generate_checklist_occurrences(p_employee, today);
  if not exists (select 1 from public.checklist_assignments where item_id = p_item and employee_id = p_employee and is_active) then
    insert into public.checklist_assignments(item_id, employee_id, starts_on) values (p_item, p_employee, today + 1);
  end if;
  update public.checklist_assignments
     set recurrence_override = p_rule, target_time_override = p_time, required_override = p_required
   where item_id = p_item and employee_id = p_employee and is_active;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'checklist.assign_options', 'checklist_item', p_item,
          format('Set own repeat/time/required for "%s" on %s (from tomorrow)', it.title, emp.full_name));
end $$;

-- Management: give a person the same duties another person has (own settings included), from tomorrow.
create or replace function public.copy_checklist_assignments(p_from uuid, p_to uuid) returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  n integer;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_from = p_to then raise exception 'Choose two different people' using errcode = '22023'; end if;
  if not exists (select 1 from public.profiles where id = p_from and role = 'employee')
     or not exists (select 1 from public.profiles where id = p_to and role = 'employee' and is_active) then
    raise exception 'Employee not found or inactive' using errcode = 'P0002';
  end if;
  insert into public.checklist_assignments(item_id, employee_id, starts_on, recurrence_override, target_time_override, required_override)
  select a.item_id, p_to, today + 1, a.recurrence_override, a.target_time_override, a.required_override
    from public.checklist_assignments a join public.checklist_items i on i.id = a.item_id and i.status = 'active'
   where a.employee_id = p_from and a.is_active
  on conflict (item_id, employee_id) where is_active do nothing;
  get diagnostics n = row_count;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'checklist.copy', 'profile', p_to, format('Copied %s duties from another person (from tomorrow)', n));
  return n;
end $$;

-- ---------- 2. one-time tasks, follow-ups, information ----------
create table public.assigned_items (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('task', 'follow_up', 'info')),
  title text not null check (length(trim(title)) between 1 and 120),
  details text check (details is null or length(details) <= 1000),
  assignee_id uuid not null references public.profiles(id),
  assigned_by uuid not null references public.profiles(id),
  due_date date,
  is_required boolean not null default true,
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  completed_at timestamptz,
  completed_note text check (completed_note is null or length(completed_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind <> 'info' or is_required = false),
  check ((status = 'done') = (completed_at is not null))
);
create index assigned_items_assignee_idx on public.assigned_items(assignee_id, status, due_date);
create index assigned_items_created_idx on public.assigned_items(created_at desc);
alter table public.assigned_items enable row level security;
create policy assigned_items_select_mgmt on public.assigned_items for select to authenticated using (public.can_manage());
create policy assigned_items_select_own on public.assigned_items for select to authenticated
  using (assignee_id = public.current_profile_id() and public.is_ready());
revoke truncate on public.assigned_items from anon, authenticated;

-- Management: give the same item to one or more employees (one row each).
create or replace function public.create_assigned_items(
  p_kind text, p_title text, p_details text, p_assignees uuid[], p_due date, p_required boolean
) returns setof public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  t text := nullif(trim(coalesce(p_title, '')), '');
  d text := nullif(trim(coalesce(p_details, '')), '');
  req boolean;
  ids uuid[];
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_kind not in ('task', 'follow_up', 'info') then raise exception 'Unknown kind' using errcode = '22023'; end if;
  if t is null or length(t) > 120 then raise exception 'A title of 1-120 characters is required' using errcode = '22023'; end if;
  if d is not null and length(d) > 1000 then raise exception 'Details are too long' using errcode = '22023'; end if;
  if p_assignees is null or cardinality(p_assignees) = 0 or cardinality(p_assignees) > 200 then
    raise exception 'Choose 1-200 people' using errcode = '22023';
  end if;
  if p_due is not null and p_due < today then raise exception 'The due date cannot be in the past' using errcode = '22023'; end if;
  req := case when p_kind = 'info' then false else coalesce(p_required, true) end;
  if exists (select 1 from unnest(p_assignees) a(id)
              where not exists (select 1 from public.profiles p where p.id = a.id and p.role = 'employee' and p.is_active)) then
    raise exception 'Every person must be an active employee' using errcode = 'P0002';
  end if;
  return query
    with ins as (
      insert into public.assigned_items(kind, title, details, assignee_id, assigned_by, due_date, is_required)
      select p_kind, t, d, a.id, me, p_due, req from (select distinct unnest(p_assignees) as id) a
      returning *)
    select * from ins order by id;
  insert into public.audit_logs(actor_id, action, entity_type, summary)
  values (me, 'assigned_item.create', 'assigned_item', format('Gave %s "%s" to %s people', p_kind, t, cardinality(p_assignees)));
end $$;

-- The assignee finishes it (information: acknowledges it). A note is optional.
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
  if x.status = 'open' then
    update public.assigned_items set status = 'done', completed_at = now(), completed_note = n, updated_at = now()
     where id = x.id returning * into x;
  end if;
  return x;
end $$;

-- Management: take an open item back.
create or replace function public.cancel_assigned_item(p_id uuid) returns public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare x public.assigned_items;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  select * into x from public.assigned_items where id = p_id for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if x.status = 'open' then
    update public.assigned_items set status = 'cancelled', updated_at = now() where id = x.id returning * into x;
  end if;
  return x;
end $$;

revoke all on function public.set_checklist_assignment_options(uuid, uuid, jsonb, time, boolean),
  public.copy_checklist_assignments(uuid, uuid),
  public.create_assigned_items(text, text, text, uuid[], date, boolean),
  public.complete_assigned_item(uuid, text), public.cancel_assigned_item(uuid) from public, anon;
grant execute on function public.set_checklist_assignment_options(uuid, uuid, jsonb, time, boolean),
  public.copy_checklist_assignments(uuid, uuid),
  public.create_assigned_items(text, text, text, uuid[], date, boolean),
  public.complete_assigned_item(uuid, text), public.cancel_assigned_item(uuid) to authenticated;

-- notifications: the assignee hears about a new item; the giver hears when it is done
create or replace function public.notify_assigned_item() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare who text; label text;
begin
  label := case new.kind when 'task' then 'New task' when 'follow_up' then 'Follow-up' else 'For your information' end;
  if tg_op = 'INSERT' then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
    values (new.assignee_id, label || ': ' || new.title,
            concat_ws(' · ', case when new.due_date is not null then 'Due ' || to_char(new.due_date, 'DD Mon') end,
                      left(new.details, 200)),
            'assigned_item', new.id, jsonb_build_object('item_kind', new.kind), 'assigned:' || new.id || ':new')
    on conflict (idempotency_key) do nothing;
  elsif tg_op = 'UPDATE' and old.status = 'open' and new.status = 'done' and new.assigned_by <> new.assignee_id then
    select full_name into who from public.profiles where id = new.assignee_id;
    insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
    values (new.assigned_by,
            coalesce(who, 'Employee') || case when new.kind = 'info' then ' read: ' else ' finished: ' end || new.title,
            coalesce('“' || left(new.completed_note, 200) || '”', 'Done'),
            'assigned_item_done', new.id, jsonb_build_object('item_kind', new.kind), 'assigned:' || new.id || ':done')
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.notify_assigned_item() from public, anon, authenticated;
create trigger assigned_items_notify after insert or update on public.assigned_items
  for each row execute function public.notify_assigned_item();

-- ---------- 3. check-out gate ----------
-- Same function as 0020 with one more blocker source: open required assigned items due today or earlier.
create or replace function public.record_attendance(
  p_workplace_id uuid,
  p_event_type public.attendance_event_type,
  p_gps_state text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_m double precision,
  p_reason text,
  p_idempotency_key text,
  p_exception_reason text default null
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
  if (reason is not null and length(reason) > 500) or (exc is not null and length(exc) > 500) then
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
     where assignee_id = emp and status = 'open' and is_required and (due_date is null or due_date <= today);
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
    is_late, shift_id, shift_start, shift_end, shift_grace_minutes)
  values (
    emp, p_workplace_id, p_event_type, now(), today, p_latitude, p_longitude, p_accuracy_m,
    dist, verif,
    case when verif <> 'verified' or newhire
         then nullif(concat_ws('; ', case when verif <> 'verified' then reason end,
                               case when newhire then 'New to the job (automatic)' end), '') end,
    verif <> 'verified' or newhire, p_idempotency_key,
    late, sh.id, sh.start_time, sh.end_time, sh.grace_minutes)
  returning * into row_out;

  if jsonb_array_length(blocked) > 0 then
    insert into public.checkout_exceptions(attendance_event_id, employee_id, reason, blocked_items)
    values (row_out.id, emp, exc, blocked);
  end if;
  return row_out;
end $$;

-- ---------- 4. reminders ----------
-- Everything a person still has to do today: pending checklist items, open tasks/follow-ups due today or earlier,
-- unread information.
create or replace function public.pending_things(p_employee uuid, p_date date) returns text[]
language sql stable security definer set search_path = '' as
$$
  select coalesce(array_agg(t order by ord, t), '{}') from (
    select title_snapshot as t, 1 as ord from public.checklist_occurrences
     where employee_id = p_employee and scheduled_date = p_date and status = 'pending'
    union all
    select title, case when kind = 'info' then 3 else 2 end from public.assigned_items
     where assignee_id = p_employee and status = 'open' and (due_date is null or due_date <= p_date)
  ) x
$$;
revoke all on function public.pending_things(uuid, date) from public, anon, authenticated;

-- One reminder per person per 2-hour mark after they checked in (still checked in, still things to do).
-- The 2-hour mark is counted from the check-in, so the key is stable however often this runs.
create or replace function public.create_due_reminders() returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  r record;
  things text[];
  n integer := 0;
  slot integer;
  made integer;
begin
  for r in
    select e.employee_id, e.id as checkin_id, e.occurred_at
      from public.attendance_events e
      join public.profiles p on p.id = e.employee_id and p.is_active and p.role = 'employee'
     where e.ist_date = today and e.event_type = 'check_in'
       and not exists (select 1 from public.attendance_events l
                        where l.employee_id = e.employee_id and l.ist_date = today and l.seq > e.seq)
       and e.occurred_at <= now() - interval '2 hours'
  loop
    slot := floor(extract(epoch from (now() - r.occurred_at)) / 7200)::integer;
    perform public.generate_checklist_occurrences(r.employee_id, today);
    things := public.pending_things(r.employee_id, today);
    if cardinality(things) > 0 then
      insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
      values (r.employee_id,
              case when cardinality(things) = 1 then '1 thing still to do' else cardinality(things) || ' things still to do' end,
              left(array_to_string(things[1:5], ', ') || case when cardinality(things) > 5 then ' and ' || (cardinality(things) - 5) || ' more' else '' end, 300),
              'reminder', r.checkin_id, jsonb_build_object('count', cardinality(things), 'slot', slot),
              'reminder:' || r.checkin_id || ':' || slot)
      on conflict (idempotency_key) do nothing;
      get diagnostics made = row_count;
      n := n + made;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.create_due_reminders() from public, anon, authenticated;

-- Server-side push without any key stored in the database: Expo's push endpoint takes the tokens directly.
-- Uses pg_net where it exists (Supabase); local test databases skip the call. Returns how many notifications were claimed.
create or replace function public.dispatch_pending_push() returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  b record;
  msgs jsonb := '[]'::jsonb;
  n integer := 0;
begin
  for b in select * from public.claim_push_batch() loop
    n := n + 1;
    if b.tokens is not null and cardinality(b.tokens) > 0 then
      msgs := msgs || (select coalesce(jsonb_agg(jsonb_build_object(
                'to', tk, 'title', b.title, 'body', b.body, 'sound', 'default', 'priority', 'high',
                'channelId', case when b.kind = 'reminder' then 'reminders' else 'attendance' end,
                'data', jsonb_build_object('kind', b.kind, 'entityId', b.entity_id))), '[]'::jsonb)
                from unnest(b.tokens) tk);
    end if;
  end loop;
  if jsonb_array_length(msgs) > 0 and exists (select 1 from pg_namespace where nspname = 'net') then
    begin
      perform net.http_post(url := 'https://exp.host/--/api/v2/push/send', body := msgs,
                            headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb);
    exception when others then
      raise warning 'push dispatch failed: %', sqlerrm; -- the in-app list still has every notification
    end;
  end if;
  return n;
end $$;
revoke all on function public.dispatch_pending_push() from public, anon, authenticated;

-- Schedule both every 5 minutes where pg_cron is available (Supabase). Skipped on plain Postgres (local tests).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    if exists (select 1 from pg_available_extensions where name = 'pg_net') then
      create extension if not exists pg_net;
    end if;
    perform cron.unschedule(jobid) from cron.job where jobname in ('arna-reminders', 'arna-push');
    perform cron.schedule('arna-reminders', '*/5 * * * *', 'select public.create_due_reminders()');
    perform cron.schedule('arna-push', '* * * * *', 'select public.dispatch_pending_push()');
  end if;
end $$;

-- Live screens
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'assigned_items') then
    alter publication supabase_realtime add table public.assigned_items;
  end if;
end $$;
