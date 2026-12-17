-- 0011 recurring checklists, checkout blockers and exception checkout [SOW 4.1, 4.2].
--  * Items (shared or employee-specific) with a validated recurrence; assignments per employee.
--  * Occurrences are generated idempotently, ONLY for days the employee is scheduled to work (override > holiday >
--    weekly), with a snapshot of title/required/target time, so later edits never rewrite history.
--  * Completion is by RPC (own occurrence, today only), with a full complete/undo history.
--  * record_attendance blocks a normal check-out while required items are pending; an exception check-out needs
--    its own reason and is recorded in checkout_exceptions with a snapshot of what was blocking.

alter table public.checklist_templates rename to checklist_items;
alter table public.checklist_assignments rename column template_id to item_id;
alter table public.checklist_occurrences rename column template_id to item_id;

alter table public.checklist_items
  add column instructions text,
  add column status text not null default 'active' check (status in ('active', 'paused', 'inactive'));
update public.checklist_items set status = case when is_active then 'active' else 'inactive' end;
alter table public.checklist_items drop column is_active;

-- recurrence: {"kind":"daily"} | {"kind":"weekdays","days":[1,2,..]} | {"kind":"weekly","day":0-6} | {"kind":"monthly","day":1-31}
create or replace function public.checklist_recurrence_valid(r jsonb) returns boolean
language sql immutable set search_path = '' as
$$
  select case r ->> 'kind'
    when 'daily' then (select count(*) from jsonb_object_keys(r)) = 1
    when 'weekdays' then (select count(*) from jsonb_object_keys(r)) = 2
      and jsonb_typeof(r -> 'days') = 'array' and jsonb_array_length(r -> 'days') between 1 and 7
      and not exists (select 1 from jsonb_array_elements(r -> 'days') d
                      where jsonb_typeof(d) <> 'number' or (d #>> '{}') !~ '^[0-6]$')
      and (select count(distinct d) from jsonb_array_elements(r -> 'days') d) = jsonb_array_length(r -> 'days')
    when 'weekly' then (select count(*) from jsonb_object_keys(r)) = 2 and (r ->> 'day') ~ '^[0-6]$'
    when 'monthly' then (select count(*) from jsonb_object_keys(r)) = 2 and (r ->> 'day') ~ '^([1-9]|[12][0-9]|3[01])$'
    else false end
$$;

-- Is an item due on a date? Monthly day 31 falls on the last day of shorter months.
create or replace function public.checklist_due(r jsonb, d date) returns boolean
language sql immutable set search_path = '' as
$$
  select case r ->> 'kind'
    when 'daily' then true
    when 'weekdays' then (r -> 'days') @> to_jsonb(extract(dow from d)::int)
    when 'weekly' then (r ->> 'day')::int = extract(dow from d)::int
    when 'monthly' then (r ->> 'day')::int = extract(day from d)::int
      or ((r ->> 'day')::int > extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))::int
          and d = (date_trunc('month', d) + interval '1 month - 1 day')::date)
    else false end
$$;

alter table public.checklist_items
  add constraint checklist_items_recurrence_valid check (public.checklist_recurrence_valid(recurrence_rule)),
  add constraint checklist_items_title_len check (length(trim(title)) between 1 and 120),
  add constraint checklist_items_instructions_len check (instructions is null or length(instructions) <= 500);

alter table public.checklist_assignments alter column employee_id set not null;
create unique index checklist_assignments_one_active on public.checklist_assignments(item_id, employee_id) where is_active;
create index checklist_assignments_employee_idx on public.checklist_assignments(employee_id) where is_active;
create index checklist_occurrences_employee_date_idx on public.checklist_occurrences(employee_id, scheduled_date);

create table public.checklist_completions (
  id uuid primary key default gen_random_uuid(),
  occurrence_id uuid not null references public.checklist_occurrences(id),
  actor_id uuid not null references public.profiles(id),
  action text not null check (action in ('complete', 'undo', 'waive')),
  at timestamptz not null default now()
);
create index checklist_completions_occurrence_idx on public.checklist_completions(occurrence_id, at);
alter table public.checklist_completions enable row level security;
create trigger checklist_completions_immutable before update or delete on public.checklist_completions
  for each row execute function public.forbid_change();

create table public.checkout_exceptions (
  id uuid primary key default gen_random_uuid(),
  attendance_event_id uuid not null unique references public.attendance_events(id),
  employee_id uuid not null references public.profiles(id),
  reason text not null check (length(trim(reason)) between 3 and 500),
  blocked_items jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now()
);
create index checkout_exceptions_employee_idx on public.checkout_exceptions(employee_id, created_at desc);
alter table public.checkout_exceptions enable row level security;

-- ---------- policies (reads only; every write goes through the RPCs below) ----------
create policy checklist_items_select_mgmt on public.checklist_items for select to authenticated using (public.can_manage());
create policy checklist_assignments_select_mgmt on public.checklist_assignments for select to authenticated using (public.can_manage());
create policy checklist_assignments_select_own on public.checklist_assignments for select to authenticated
  using (employee_id = public.current_profile_id() and public.is_ready());
create policy checklist_occurrences_select_mgmt on public.checklist_occurrences for select to authenticated using (public.can_manage());
create policy checklist_occurrences_select_own on public.checklist_occurrences for select to authenticated
  using (employee_id = public.current_profile_id() and public.is_ready());
create policy checklist_completions_select_mgmt on public.checklist_completions for select to authenticated using (public.can_manage());
create policy checklist_completions_select_own on public.checklist_completions for select to authenticated
  using (actor_id = public.current_profile_id() and public.is_ready());
create policy checkout_exceptions_select_mgmt on public.checkout_exceptions for select to authenticated using (public.can_manage());
create policy checkout_exceptions_select_own on public.checkout_exceptions for select to authenticated
  using (employee_id = public.current_profile_id() and public.is_ready());

-- ---------- management: items and assignments ----------
create or replace function public.save_checklist_item(
  p_id uuid, p_title text, p_instructions text, p_recurrence jsonb, p_target_time time, p_required boolean, p_status text
) returns public.checklist_items
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  old public.checklist_items;
  row_out public.checklist_items;
  instr text := nullif(trim(coalesce(p_instructions, '')), '');
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_status not in ('active', 'paused', 'inactive') then raise exception 'Unknown status' using errcode = '22023'; end if;
  if p_recurrence is null or not public.checklist_recurrence_valid(p_recurrence) then
    raise exception 'Invalid recurrence' using errcode = '22023';
  end if;
  if p_title is null or length(trim(p_title)) not between 1 and 120 then
    raise exception 'A title of 1-120 characters is required' using errcode = '22023';
  end if;
  if instr is not null and length(instr) > 500 then raise exception 'Instructions are too long' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.checklist_items(title, instructions, recurrence_rule, target_time, is_required, status, created_by)
    values (trim(p_title), instr, p_recurrence, p_target_time, coalesce(p_required, true), p_status, me)
    returning * into row_out;
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
    values (me, 'checklist.item_create', 'checklist_item', row_out.id, format('Created checklist item "%s"', row_out.title));
  else
    select * into old from public.checklist_items where id = p_id for update;
    if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
    -- Edits apply from the next generated day. Existing occurrences keep their snapshot (history is never rewritten).
    update public.checklist_items set title = trim(p_title), instructions = instr, recurrence_rule = p_recurrence,
           target_time = p_target_time, is_required = coalesce(p_required, true), status = p_status,
           version = version + 1
     where id = p_id returning * into row_out;
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
    values (me, 'checklist.item_update', 'checklist_item', row_out.id,
            format('Updated checklist item "%s" (v%s, %s)', row_out.title, row_out.version, row_out.status));
  end if;
  return row_out;
end $$;

create or replace function public.set_checklist_assignment(p_item uuid, p_employee uuid, p_assigned boolean)
returns void
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  it public.checklist_items;
  emp public.profiles;
  waived int;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  select * into it from public.checklist_items where id = p_item;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  select * into emp from public.profiles where id = p_employee and role = 'employee' and is_active;
  if not found then raise exception 'Employee not found or inactive' using errcode = 'P0002'; end if;
  if p_assigned then
    insert into public.checklist_assignments(item_id, employee_id, starts_on)
    values (p_item, p_employee, today)
    on conflict (item_id, employee_id) where is_active do nothing;
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
    values (me, 'checklist.assign', 'checklist_item', p_item, format('Assigned "%s" to %s', it.title, emp.full_name));
  else
    update public.checklist_assignments set is_active = false, ends_on = today
     where item_id = p_item and employee_id = p_employee and is_active;
    -- an item taken away today should not still block today's check-out
    with w as (
      update public.checklist_occurrences set status = 'waived'
       where item_id = p_item and employee_id = p_employee and scheduled_date = today and status = 'pending'
      returning id)
    insert into public.checklist_completions(occurrence_id, actor_id, action) select id, me, 'waive' from w;
    insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
    values (me, 'checklist.unassign', 'checklist_item', p_item, format('Unassigned "%s" from %s', it.title, emp.full_name));
  end if;
end $$;

-- ---------- generation (idempotent) ----------
create or replace function public.generate_checklist_occurrences(p_employee uuid, p_date date)
returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer;
begin
  -- only days the employee is scheduled to work
  if public.shift_for(p_employee, p_date) is null then return 0; end if;
  insert into public.checklist_occurrences(assignment_id, item_id, employee_id, scheduled_date, title_snapshot,
                                            required_snapshot, target_time_snapshot)
  select a.id, i.id, a.employee_id, p_date, i.title, i.is_required, i.target_time
    from public.checklist_assignments a
    join public.checklist_items i on i.id = a.item_id
    join public.profiles p on p.id = a.employee_id and p.is_active
   where a.employee_id = p_employee and a.is_active and i.status = 'active'
     and a.starts_on <= p_date and (a.ends_on is null or a.ends_on >= p_date)
     and public.checklist_due(i.recurrence_rule, p_date)
  on conflict (assignment_id, employee_id, scheduled_date) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.generate_checklist_occurrences(uuid, date) from public, anon, authenticated;

-- management: make sure a day exists for everyone (also what the nightly job will call)
create or replace function public.ensure_checklist_day(p_date date) returns integer
language plpgsql security definer set search_path = '' as
$$
declare today date := (now() at time zone 'Asia/Kolkata')::date; e uuid; total integer := 0;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_date is null or p_date > today or p_date < today - 31 then
    raise exception 'The date must be within the last 31 days and not in the future' using errcode = '22023';
  end if;
  for e in select id from public.profiles where role = 'employee' and is_active loop
    total := total + public.generate_checklist_occurrences(e, p_date);
  end loop;
  return total;
end $$;

-- employee: today's list (generates it on first call)
create or replace function public.my_checklist() returns setof public.checklist_occurrences
language plpgsql security definer set search_path = '' as
$$
declare emp uuid := public.current_profile_id(); today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  perform public.generate_checklist_occurrences(emp, today);
  return query select * from public.checklist_occurrences
    where employee_id = emp and scheduled_date = today
    order by target_time_snapshot nulls last, title_snapshot, id;
end $$;

create or replace function public.complete_checklist_item(p_occurrence uuid, p_done boolean)
returns public.checklist_occurrences
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  o public.checklist_occurrences;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_done is null then raise exception 'Decision required' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(emp::text, 1));
  select * into o from public.checklist_occurrences where id = p_occurrence and employee_id = emp for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if o.scheduled_date <> today then raise exception 'Only today''s items can be changed' using errcode = '55000'; end if;
  if o.status = 'waived' then raise exception 'This item was waived by management' using errcode = '55000'; end if;
  if p_done and o.status = 'pending' then
    update public.checklist_occurrences set status = 'completed', completed_at = now(), completed_by = emp
     where id = o.id returning * into o;
    insert into public.checklist_completions(occurrence_id, actor_id, action) values (o.id, emp, 'complete');
  elsif not p_done and o.status = 'completed' then
    -- undoing is not allowed once the employee has checked out (latest event today is a check-out): the day was
    -- closed on the strength of that completion
    if (select event_type from public.attendance_events where employee_id = emp and ist_date = today
         order by seq desc limit 1) = 'check_out' then
      raise exception 'You have already checked out' using errcode = '55000';
    end if;
    update public.checklist_occurrences set status = 'pending', completed_at = null, completed_by = null
     where id = o.id returning * into o;
    insert into public.checklist_completions(occurrence_id, actor_id, action) values (o.id, emp, 'undo');
  end if; -- asking for the state it is already in changes nothing
  return o;
end $$;

-- ---------- attendance: checkout blockers and exception checkout ----------
drop function public.record_attendance(uuid, public.attendance_event_type, text, double precision, double precision,
                                       double precision, text, text);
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
  blocked jsonb := '[]'::jsonb;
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

  -- Checkout blockers [4.2]: required checklist items still pending today.
  if p_event_type = 'check_out' then
    perform public.generate_checklist_occurrences(emp, today);
    select coalesce(jsonb_agg(jsonb_build_object('type', 'checklist', 'id', id, 'title', title_snapshot)
                              order by title_snapshot, id), '[]'::jsonb)
      into blocked
      from public.checklist_occurrences
     where employee_id = emp and scheduled_date = today and required_snapshot and status = 'pending';
    if jsonb_array_length(blocked) > 0 and (exc is null or length(exc) < 3) then
      raise exception 'Complete your required checklist items first, or check out as an exception with a reason'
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
  end if;

  insert into public.attendance_events(
    employee_id, workplace_id, event_type, occurred_at, ist_date, latitude, longitude, location_accuracy_m,
    distance_from_workplace_m, verification, exception_reason, review_required, idempotency_key,
    is_late, shift_id, shift_start, shift_end, shift_grace_minutes)
  values (
    emp, p_workplace_id, p_event_type, now(), today, p_latitude, p_longitude, p_accuracy_m,
    dist, verif, case when verif <> 'verified' then reason end, verif <> 'verified', p_idempotency_key,
    late, sh.id, sh.start_time, sh.end_time, sh.grace_minutes)
  returning * into row_out;

  if jsonb_array_length(blocked) > 0 then
    insert into public.checkout_exceptions(attendance_event_id, employee_id, reason, blocked_items)
    values (row_out.id, emp, exc, blocked);
  end if;
  return row_out;
end $$;
revoke all on function public.record_attendance(uuid, public.attendance_event_type, text, double precision,
  double precision, double precision, text, text, text) from public, anon;
grant execute on function public.record_attendance(uuid, public.attendance_event_type, text, double precision,
  double precision, double precision, text, text, text) to authenticated;

revoke all on function public.save_checklist_item(uuid, text, text, jsonb, time, boolean, text) from public, anon;
revoke all on function public.set_checklist_assignment(uuid, uuid, boolean) from public, anon;
revoke all on function public.ensure_checklist_day(date) from public, anon;
revoke all on function public.my_checklist() from public, anon;
revoke all on function public.complete_checklist_item(uuid, boolean) from public, anon;
grant execute on function public.save_checklist_item(uuid, text, text, jsonb, time, boolean, text) to authenticated;
grant execute on function public.set_checklist_assignment(uuid, uuid, boolean) to authenticated;
grant execute on function public.ensure_checklist_day(date) to authenticated;
grant execute on function public.my_checklist() to authenticated;
grant execute on function public.complete_checklist_item(uuid, boolean) to authenticated;
