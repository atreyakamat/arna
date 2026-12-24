-- Arna Workforce :: 0061 fixes from the full audit of 25 Dec 2026.
-- Every function keeps its name and arguments, so the current web and phone apps work before and after this runs.
create or replace function pg_temp.patch(fn regprocedure, pattern text, replacement text) returns void
language plpgsql as
$$
declare src text := pg_get_functiondef(fn);
begin
  if src !~ pattern then raise exception '0061: expected code not found in %', fn; end if;
  execute regexp_replace(src, pattern, replacement, 'g');
end $$;

-- 1. A correction is saved after the fact, so "the newest row" is not "the latest time". Approving a check-in correction
--    for someone who had already left made the day look open: the automatic check-out then paid them to shift end.
select pg_temp.patch('public.auto_check_out(timestamptz)',
  'and l\.ist_date = a\.ist_date and l\.seq > a\.seq\)',
  'and l.ist_date = a.ist_date and (l.occurred_at, l.seq) > (a.occurred_at, a.seq))');
select pg_temp.patch('public.auto_check_out(timestamptz)',
  'and l\.ist_date = r\.ist_date and l\.seq > r\.seq\)',
  'and l.ist_date = r.ist_date and (l.occurred_at, l.seq) > (r.occurred_at, r.seq))');
select pg_temp.patch('public.notify_shift_ending(timestamptz)',
  'and l\.ist_date = a\.ist_date and l\.seq > a\.seq\)',
  'and l.ist_date = a.ist_date and (l.occurred_at, l.seq) > (a.occurred_at, a.seq))');
select pg_temp.patch('public.create_due_reminders()',
  'and l\.ist_date = today and l\.seq > e\.seq\)',
  'and l.ist_date = today and (l.occurred_at, l.seq) > (e.occurred_at, e.seq))');
select pg_temp.patch('public.record_attendance(uuid,public.attendance_event_type,text,double precision,double precision,double precision,text,text,text,text,timestamptz,timestamptz,boolean,boolean)',
  '(into last_ev from public\.attendance_events where employee_id = emp and ist_date = today\s+order by )seq desc',
  '\1occurred_at desc, seq desc');
select pg_temp.patch('public.in_work_window(uuid,timestamptz)', 'order by a\.seq desc', 'order by a.occurred_at desc, a.seq desc');
select pg_temp.patch('public.complete_checklist_item(uuid,boolean)', 'order by seq desc', 'order by occurred_at desc, seq desc');

-- 2. A manager's password without the authenticator code opened their notifications (staff names, times, reasons) and
--    could sign a phone up for their alerts. "Ready" now includes the second step for management.
create or replace function public.is_ready() returns boolean
language sql stable security definer set search_path = '' as
$$ select public.current_profile_id() is not null and public.password_ok() and (not public.is_management() or public.is_aal2()) $$;

-- 3. Taking back leave that has started turned the days already taken into ordinary days off: unpaid leave became paid,
--    paid leave returned to the balance. Those days now stay leave, and the leave ends on the last of them.
create or replace function public.cancel_leave(p_id uuid) returns public.leave_requests
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  r public.leave_requests;
  mgmt boolean := public.can_manage();
  last_taken date;
  removed integer;
begin
  if me is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into r from public.leave_requests where id = p_id for update;
  if not found or (not mgmt and r.employee_id <> me) then raise exception 'Request not found' using errcode = 'P0002'; end if;
  if r.status not in ('pending', 'approved') then raise exception 'This request is already closed' using errcode = '55000'; end if;
  if not mgmt and r.status = 'approved' and r.start_date <= today then
    raise exception 'This leave has already started: ask your manager' using errcode = '55000';
  end if;
  delete from public.schedule_overrides o
   where o.leave_request_id = r.id
     and (o.override_date > today
          or (o.override_date = today and not exists (select 1 from public.attendance_events e where e.employee_id = r.employee_id
                and e.event_type = 'check_in' and (e.occurred_at at time zone 'Asia/Kolkata')::date = today)));
  get diagnostics removed = row_count;
  select max(override_date) into last_taken from public.schedule_overrides where leave_request_id = r.id;
  if last_taken is not null then
    if removed = 0 then raise exception 'These days have already been taken' using errcode = '55000'; end if;
    update public.leave_requests set end_date = last_taken, decided_by = me, decided_at = now(),
           paid_days = (select count(*) from public.schedule_overrides where leave_request_id = r.id and leave_paid),
           unpaid_days = (select count(*) from public.schedule_overrides where leave_request_id = r.id and leave_paid is false)
     where id = r.id returning * into r;
  else
    update public.leave_requests set status = 'cancelled', decided_by = case when mgmt then me else decided_by end,
           decided_at = case when mgmt then now() else decided_at end
     where id = r.id returning * into r;
  end if;
  return r;
end $$;

-- the person was never told when a manager took back approved leave
create or replace function public.notify_leave_taken_back() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare kind text := case when new.leave_type = 'sick' then 'sick leave' else 'casual leave' end;
begin
  if coalesce(public.current_profile_id(), new.employee_id) = new.employee_id then return new; end if;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  values (new.employee_id, 'Your ' || kind || case when new.status = 'cancelled' then ' was taken back' else ' was shortened' end,
          case when new.status = 'cancelled'
               then to_char(old.start_date, 'DD Mon') || case when old.end_date > old.start_date then ' to ' || to_char(old.end_date, 'DD Mon') else '' end
                    || '. These are working days again. Ask your manager if this is wrong.'
               else 'It now ends on ' || to_char(new.end_date, 'DD Mon') || '. The days after it are working days again.' end,
          'leave_decision', new.id, 'leave:' || new.id || ':back:' || new.end_date || ':' || new.status)
  on conflict (idempotency_key) do nothing;
  return new;
end $$;
revoke all on function public.notify_leave_taken_back() from public, anon, authenticated;
create trigger leave_requests_taken_back after update on public.leave_requests
  for each row when (old.status = 'approved' and (new.status = 'cancelled' or new.end_date < old.end_date))
  execute function public.notify_leave_taken_back();

-- 4. Corrections: a finalised month stays closed (as leave and reviews already do), and both sides are told.
select pg_temp.patch('public.decide_correction(uuid,boolean,text)',
  '(You cannot decide your own request'' using errcode = ''42501''; end if;)',
  E'\\1\n  if p_approve then perform public.pay_lock_check((c.requested_time at time zone ''Asia/Kolkata'')::date); end if;');

create or replace function public.notify_correction() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare
  who text;
  what text := replace(new.requested_event_type::text, '_', '-') || ' at ' || to_char(new.requested_time at time zone 'Asia/Kolkata', 'DD Mon HH24:MI');
begin
  if tg_op = 'INSERT' then
    select full_name into who from public.profiles where id = new.employee_id;
    insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, idempotency_key)
    select p.id, coalesce(who, 'Employee') || ' asked for a correction', what || ' · “' || left(new.reason, 200) || '”',
           'correction_request', new.id, true, 'correction:' || new.id || ':new:' || p.id
      from public.profiles p where p.role in ('admin', 'super_user') and p.is_active
    on conflict (idempotency_key) do nothing;
  elsif old.status = 'pending' and new.status in ('approved', 'rejected') then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
    values (new.employee_id, 'Your correction was ' || case when new.status = 'approved' then 'approved' else 'not approved' end,
            what || coalesce(' · “' || left(new.decision_note, 200) || '”', ''), 'correction_decision', new.id, 'correction:' || new.id || ':decided')
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.notify_correction() from public, anon, authenticated;
create trigger attendance_corrections_notify after insert or update on public.attendance_corrections
  for each row execute function public.notify_correction();

-- 5. "Send today" skipped everyone on flexible hours, because they have no shift.
select pg_temp.patch('public.send_as_required(uuid,uuid[])',
  'if public\.shift_for\(e, today\) is null then',
  'if public.shift_for(e, today) is null and not exists (select 1 from public.employee_details d where d.employee_id = e and d.schedule_mode = ''flexible'') then');

-- 6. A photo uploaded but never attached (the connection dropped in between) stayed in storage for good. The nightly
--    clean-up now takes it after a day.
create or replace function public.expired_task_photos() returns table(path text)
language plpgsql stable security definer set search_path = '' as
$$
begin
  return query select p.path from public.task_photos p where p.expires_at <= now() order by p.expires_at limit 500;
  if to_regclass('storage.objects') is not null then
    return query execute
      'select o.name::text from storage.objects o
        where o.bucket_id = ''task-photos'' and o.created_at < now() - interval ''1 day''
          and not exists (select 1 from public.task_photos p where p.path = o.name) order by o.created_at limit 200';
  end if;
end $$;
revoke all on function public.expired_task_photos() from public, anon, authenticated;
grant execute on function public.expired_task_photos() to service_role;

-- 7. Tickets and written daily reports were removed from the apps on 23 Dec but could still be written by calling the
--    database directly. Nothing is deleted: old rows stay and management can still read them.
revoke execute on function public.raise_ticket(text, text), public.post_ticket_message(uuid, text),
  public.submit_daily_report(text, text, text), public.register_report_file(uuid, text, text, integer, text),
  public.remove_report_file(uuid) from public, anon, authenticated;

-- 8. "Has not checked in" used the shift's grace even where the workplace allows more, so managers were alerted about
--    people who were still on time.
select pg_temp.patch('public.notify_missing_checkins(timestamptz)',
  'tm >= s\.start_time \+ make_interval\(mins => s\.grace_minutes\)',
  'tm >= s.start_time + make_interval(mins => coalesce((select max(coalesce(w.grace_minutes, s.grace_minutes)) from public.employee_workplaces ew join public.workplaces w on w.id = ew.workplace_id and w.is_active where ew.employee_id = p.id), s.grace_minutes))');
