-- 0023 Leave requests (change request: not in SOW v1.1; asked for by the owner on 18 Dec 2026).
--  * An employee asks for leave: starts at least 3 days from today (IST), at most 31 days long, no overlap with another
--    pending/approved request of theirs.
--  * Any Admin or Super User approves or rejects (a rejection needs a note). An employee can withdraw a pending request;
--    management can also take back an approved one.
--  * Approved leave is a day off: the working days from tomorrow onward become day-off overrides (tagged with the request),
--    so schedules, checklists and lateness already treat them as off. Taking leave back removes only those overrides.

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  start_date date not null,
  end_date date not null,
  reason text not null check (length(trim(reason)) between 3 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  created_at timestamptz not null default now(),
  check (end_date >= start_date and end_date - start_date <= 30)
);
create index leave_requests_employee_idx on public.leave_requests(employee_id, start_date desc);
create index leave_requests_status_idx on public.leave_requests(status, start_date);
alter table public.leave_requests enable row level security;
create policy leave_select_mgmt on public.leave_requests for select to authenticated using (public.can_manage());
create policy leave_select_own on public.leave_requests for select to authenticated
  using (employee_id = public.current_profile_id() and public.is_ready());
revoke truncate on public.leave_requests from anon, authenticated;

alter table public.schedule_overrides add column leave_request_id uuid references public.leave_requests(id);

create or replace function public.request_leave(p_start date, p_end date, p_reason text)
returns public.leave_requests
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  why text := nullif(trim(coalesce(p_reason, '')), '');
  r public.leave_requests;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if (select role from public.profiles where id = emp) <> 'employee' then
    raise exception 'Only employees ask for leave' using errcode = '42501';
  end if;
  if p_start is null or p_end is null then raise exception 'Choose the first and last day' using errcode = '22023'; end if;
  if p_end < p_start then raise exception 'The last day cannot be before the first day' using errcode = '22023'; end if;
  if p_start < today + 3 then
    raise exception 'Leave needs at least 3 days notice: the first day can be % or later', to_char(today + 3, 'DD Mon YYYY')
      using errcode = '22023';
  end if;
  if p_end - p_start > 30 then raise exception 'Leave can be at most 31 days at a time' using errcode = '22023'; end if;
  if why is null or length(why) < 3 then raise exception 'Please say why' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(emp::text, 2));
  if exists (select 1 from public.leave_requests
              where employee_id = emp and status in ('pending', 'approved') and start_date <= p_end and end_date >= p_start) then
    raise exception 'You already have leave requested for some of these days' using errcode = '23505';
  end if;
  insert into public.leave_requests(employee_id, start_date, end_date, reason) values (emp, p_start, p_end, why)
  returning * into r;
  return r;
end $$;

-- Management: approve or reject. Approving writes the day-off overrides for the working days from tomorrow.
create or replace function public.decide_leave(p_id uuid, p_approve boolean, p_note text default null)
returns public.leave_requests
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  note text := nullif(trim(coalesce(p_note, '')), '');
  r public.leave_requests;
  d date;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'Decision required' using errcode = '22023'; end if;
  if note is not null and length(note) > 500 then raise exception 'The note is too long' using errcode = '22023'; end if;
  select * into r from public.leave_requests where id = p_id for update;
  if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
  if r.status <> 'pending' then raise exception 'Already decided' using errcode = '55000'; end if;
  if not p_approve and note is null then raise exception 'Say why it was rejected' using errcode = '22023'; end if;
  if p_approve and r.end_date <= today then
    raise exception 'These days have already passed' using errcode = '55000';
  end if;
  update public.leave_requests
     set status = case when p_approve then 'approved' else 'rejected' end, decided_by = me, decided_at = now(), decision_note = note
   where id = r.id returning * into r;
  if p_approve then
    for d in select g::date from generate_series(greatest(r.start_date, today + 1), r.end_date, interval '1 day') g loop
      if public.shift_for(r.employee_id, d) is not null then
        insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id, leave_request_id)
        values (r.employee_id, d, true, null, r.id)
        on conflict (employee_id, override_date) do update
          set is_off = true, shift_id = null, leave_request_id = r.id;
      end if;
    end loop;
  end if;
  return r;
end $$;

-- Take a request back: the employee withdraws their own pending (or not yet started approved) request; management can
-- take back any pending or approved one. Only the day-off overrides this leave created are removed (from tomorrow).
create or replace function public.cancel_leave(p_id uuid)
returns public.leave_requests
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  r public.leave_requests;
  mgmt boolean := public.can_manage();
begin
  if me is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into r from public.leave_requests where id = p_id for update;
  if not found or (not mgmt and r.employee_id <> me) then raise exception 'Request not found' using errcode = 'P0002'; end if;
  if r.status not in ('pending', 'approved') then raise exception 'This request is already closed' using errcode = '55000'; end if;
  if not mgmt and r.status = 'approved' and r.start_date <= today then
    raise exception 'This leave has already started: ask your manager' using errcode = '55000';
  end if;
  update public.leave_requests set status = 'cancelled', decided_by = case when mgmt then me else decided_by end,
         decided_at = case when mgmt then now() else decided_at end
   where id = r.id returning * into r;
  delete from public.schedule_overrides where leave_request_id = r.id and override_date > today;
  return r;
end $$;

revoke all on function public.request_leave(date, date, text), public.decide_leave(uuid, boolean, text), public.cancel_leave(uuid) from public, anon;
grant execute on function public.request_leave(date, date, text), public.decide_leave(uuid, boolean, text), public.cancel_leave(uuid) to authenticated;

-- notifications: management hears about a new request; the employee hears the decision
create or replace function public.notify_leave() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare who text; span text;
begin
  select full_name into who from public.profiles where id = new.employee_id;
  span := case when new.start_date = new.end_date then to_char(new.start_date, 'DD Mon') else to_char(new.start_date, 'DD Mon') || ' to ' || to_char(new.end_date, 'DD Mon') end;
  if tg_op = 'INSERT' then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, idempotency_key)
    select p.id, coalesce(who, 'Employee') || ' asked for leave', span || ' · “' || left(new.reason, 200) || '”', 'leave_request', new.id, false,
           'leave:' || new.id || ':new:' || p.id
      from public.profiles p where p.role in ('admin', 'super_user') and p.is_active
    on conflict (idempotency_key) do nothing;
  elsif old.status = 'pending' and new.status in ('approved', 'rejected') then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, idempotency_key)
    values (new.employee_id, case when new.status = 'approved' then 'Your leave was approved' else 'Your leave was not approved' end,
            span || coalesce(' · “' || left(new.decision_note, 200) || '”', ''), 'leave_decision', new.id, false,
            'leave:' || new.id || ':decided')
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.notify_leave() from public, anon, authenticated;
create trigger leave_requests_notify after insert or update on public.leave_requests
  for each row execute function public.notify_leave();

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'leave_requests') then
    alter publication supabase_realtime add table public.leave_requests;
  end if;
end $$;
