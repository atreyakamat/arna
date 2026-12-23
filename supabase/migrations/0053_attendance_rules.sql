-- 0053 (owner, 23 Dec 2026):
--  * outside the work area / no location: recorded and flagged silently; no reason is asked;
--  * one check-in per day;
--  * check-out is never blocked; required tasks still open are recorded for review;
--  * fixed schedules: automatic check-out two hours after the shift ends (and at least two hours after arriving),
--    recorded as the last task activity in that window, otherwise the shift end;
--  * fixed schedules: "your tasks for today" at check-in and "your shift is ending" at shift end.
-- Flexible people get neither the automatic check-out nor the reminders.

alter type public.attendance_verification add value if not exists 'automatic';

-- ---------- what was still open ----------
create or replace function public.open_required_items(p_employee uuid, p_date date) returns jsonb
language plpgsql security definer set search_path = '' as
$$
declare a jsonb; b jsonb;
begin
  perform public.generate_checklist_occurrences(p_employee, p_date);
  select coalesce(jsonb_agg(jsonb_build_object('type', 'checklist', 'id', id, 'title', title_snapshot)
                            order by title_snapshot, id), '[]'::jsonb)
    into a
    from public.checklist_occurrences
   where employee_id = p_employee and scheduled_date = p_date and required_snapshot and status = 'pending';
  select coalesce(jsonb_agg(jsonb_build_object('type', 'task', 'id', id, 'title', title) order by title, id), '[]'::jsonb)
    into b
    from public.assigned_items
   where assignee_id = p_employee and public.item_is_active(status) and is_required
     and (due_date = p_date or (due_date is null and (created_at at time zone 'Asia/Kolkata')::date = p_date));
  return a || b;
end $$;
revoke all on function public.open_required_items(uuid, date) from public, anon, authenticated;

-- ---------- record_attendance: patch the three rules in place ----------
create function pg_temp.patch(src text, old text, new text) returns text language plpgsql as $f$
begin
  if position(old in src) = 0 then raise exception '0053: text to replace not found: %', left(old, 80); end if;
  return replace(src, old, new);
end $f$;

do $patch$
declare src text;
begin
  select pg_get_functiondef(oid) into src from pg_proc
   where proname = 'record_attendance' and pronamespace = 'public'::regnamespace;
  src := pg_temp.patch(src, $q$      raise exception 'Already checked in' using errcode = '23505';
    end if;$q$, $q$      raise exception 'Already checked in' using errcode = '23505';
    end if;
    if found then
      raise exception 'You have already checked out today. Ask your manager if this is wrong.' using errcode = '23505';
    end if;$q$);
  src := pg_temp.patch(src, $q$  if verif <> 'verified' and (reason is null or length(reason) < 3) then
    raise exception 'A reason is required' using errcode = '23514';
  end if;$q$, $q$  if length(reason) < 3 then reason := null; end if;$q$);
  -- replace the whole blocking section (found by its code, not by a comment: staging's copy has no comments)
  if position($q$  if p_event_type = 'check_out' then
    perform public.generate_checklist_occurrences$q$ in src) = 0 then
    raise exception '0053: the blocking section was not found';
  end if;
  src := substr(src, 1, position($q$  if p_event_type = 'check_out' then
    perform public.generate_checklist_occurrences$q$ in src) - 1)
         || $q$  if p_event_type = 'check_out' then
    blocked := public.open_required_items(emp, today);
    if exc is null or length(exc) < 3 then
      exc := case when offline then 'Checked out while offline (automatic)' else 'Tasks not completed (automatic)' end;
    end if;
  else
    exc := null;
  end if;

$q$ || substr(src, position($q$  if p_event_type = 'check_in'
     and not exists$q$ in src));
  execute src;
end $patch$;

-- ---------- automatic check-out ----------
create or replace function public.auto_check_out(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  r record;
  sh public.shifts;
  s_end timestamptz;
  deadline timestamptz;
  t_end time;
  last_activity timestamptz;
  ev_id uuid;
  blocked jsonb;
  n integer := 0;
begin
  for r in
    select a.* from public.attendance_events a
      join public.profiles p on p.id = a.employee_id and p.role = 'employee'
      join public.employee_details d on d.employee_id = a.employee_id and d.schedule_mode = 'fixed'
     where a.event_type = 'check_in'
       and a.ist_date between (p_now at time zone 'Asia/Kolkata')::date - 7 and (p_now at time zone 'Asia/Kolkata')::date
       and not exists (select 1 from public.attendance_events l
                        where l.employee_id = a.employee_id and l.ist_date = a.ist_date and l.seq > a.seq)
  loop
    perform pg_advisory_xact_lock(hashtextextended(r.employee_id::text, 0));
    continue when exists (select 1 from public.attendance_events l
                           where l.employee_id = r.employee_id and l.ist_date = r.ist_date and l.seq > r.seq);
    t_end := r.shift_end;
    if t_end is null then
      select * into sh from public.shifts where id = public.shift_for(r.employee_id, r.ist_date);
      t_end := sh.end_time;
    end if;
    continue when t_end is null; -- came in on a day off: nothing to close it against
    s_end := (r.ist_date + t_end) at time zone 'Asia/Kolkata';
    deadline := greatest(s_end, r.occurred_at) + interval '2 hours';
    continue when p_now < deadline;

    select max(x.at) into last_activity from (
      select completed_at as at from public.checklist_occurrences where employee_id = r.employee_id and scheduled_date = r.ist_date
      union all select at from public.assigned_item_events where actor_id = r.employee_id
      union all select created_at from public.assigned_item_messages where author_id = r.employee_id
      union all select created_at from public.task_photos where uploader_id = r.employee_id
    ) x where x.at between greatest(s_end, r.occurred_at) and deadline;

    blocked := public.open_required_items(r.employee_id, r.ist_date);
    insert into public.attendance_events(employee_id, workplace_id, event_type, occurred_at, ist_date, verification,
                                         exception_reason, review_required, idempotency_key)
    values (r.employee_id, r.workplace_id, 'check_out', coalesce(last_activity, greatest(s_end, r.occurred_at)), r.ist_date,
            'automatic',
            'Checked out automatically (no check-out by ' || to_char(deadline at time zone 'Asia/Kolkata', 'HH24:MI') || ')',
            true, 'auto:' || r.id)
    on conflict do nothing
    returning id into ev_id;
    continue when ev_id is null;
    if jsonb_array_length(blocked) > 0 then
      insert into public.checkout_exceptions(attendance_event_id, employee_id, reason, blocked_items)
      values (ev_id, r.employee_id, 'Tasks not completed (automatic)', blocked);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.auto_check_out(timestamptz) from public, anon, authenticated;

-- ---------- reminders ----------
create or replace function public.notify_shift_start() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare things text[];
begin
  if new.verification in ('manual_correction', 'automatic') or new.shift_id is null
     or new.ist_date <> (now() at time zone 'Asia/Kolkata')::date -- an old saved check-in reminds nobody
     or not exists (select 1 from public.employee_details where employee_id = new.employee_id and schedule_mode = 'fixed') then
    return new;
  end if;
  perform public.generate_checklist_occurrences(new.employee_id, new.ist_date);
  things := public.pending_things(new.employee_id, new.ist_date);
  if cardinality(things) > 0 then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
    values (new.employee_id, 'Your tasks for today', left(array_to_string(things, ', '), 300),
            'shift_start', new.id, 'shift-start:' || new.id)
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;
create trigger attendance_events_shift_start after insert on public.attendance_events
  for each row when (new.event_type = 'check_in') execute function public.notify_shift_start();

create or replace function public.notify_shift_ending(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer;
begin
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select a.employee_id, 'Your shift is ending',
         'Tick what you have done, then check out.', 'shift_end', a.id, 'shift-end:' || a.id
    from public.attendance_events a
    join public.profiles p on p.id = a.employee_id and p.is_active and p.role = 'employee'
    join public.employee_details d on d.employee_id = a.employee_id and d.schedule_mode = 'fixed'
   where a.event_type = 'check_in' and a.shift_end is not null
     and a.ist_date = (p_now at time zone 'Asia/Kolkata')::date
     and p_now >= (a.ist_date + a.shift_end) at time zone 'Asia/Kolkata'
     and p_now < ((a.ist_date + a.shift_end) at time zone 'Asia/Kolkata') + interval '30 minutes'
     and not exists (select 1 from public.attendance_events l
                      where l.employee_id = a.employee_id and l.ist_date = a.ist_date and l.seq > a.seq)
  on conflict (idempotency_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.notify_shift_start(), public.notify_shift_ending(timestamptz) from public, anon, authenticated;

-- ---------- two-hourly reminders: fixed schedules only ----------
do $patch$
declare src text;
begin
  select pg_get_functiondef('public.create_due_reminders()'::regprocedure) into src;
  src := pg_temp.patch(src, $q$p.role = 'employee'$q$,
    $q$p.role = 'employee'
      join public.employee_details d on d.employee_id = e.employee_id and d.schedule_mode = 'fixed'$q$);
  execute src;
end $patch$;

-- ---------- what management reads ----------
do $patch$
declare src text;
begin
  select pg_get_functiondef('public.notify_attendance()'::regprocedure) into src;
  src := pg_temp.patch(src, $q$  if new.verification = 'outside_geofence' then$q$, $q$  if new.verification = 'automatic' then
    flag := 'No check-out; recorded as ' || t;
    verb := 'was checked out automatically';
  elsif new.verification = 'outside_geofence' then$q$);
  execute src;
  select pg_get_functiondef('public.notify_early_checkout()'::regprocedure) into src;
  src := pg_temp.patch(src, $q$' left early'$q$, $q$' checked out with tasks not done'$q$);
  execute src;
end $patch$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname in ('arna-auto-checkout', 'arna-shift-ending');
    perform cron.schedule('arna-auto-checkout', '*/5 * * * *', 'select public.auto_check_out()');
    perform cron.schedule('arna-shift-ending', '*/5 * * * *', 'select public.notify_shift_ending()');
  end if;
end $$;
