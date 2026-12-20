-- 0043 Working hours, leave types and salary (change request of 19 Dec 2026, not in SOW v1.1).
--  Hours, judged against each person's own shift for the day:
--   * shifts.break_minutes: the unpaid break (60 to start; none on a shift of 5 hours or less). Paid hours = shift
--     length - break (9 to 6 = 8 h).
--   * workplaces.grace_minutes: lateness grace per workplace (15 min for the existing ones). It replaces the shift's
--     grace for check-ins there; a workplace without one uses the shift's.
--   * Worked time = check-in to check-out sessions, minus whatever part of the break was not already taken out by
--     signing out, on days with more than 5 hours on site. Coming late and staying late to make up the hours is
--     flagged (late in, late out) and is never overtime. Overtime = time beyond the person's paid hours that day; all
--     work on a day off counts as overtime. A session never checked out counts 0 and is reported.
--  Leave: casual or sick. Casual needs 3 days notice, sick can start the same day. Approved days are paid while the
--  year's allowance lasts (pay_settings: 15 a year, one pool unless split), the rest are unpaid.
--  Salary for a month (until the owner sends his own formula):
--   * monthly: salary - (salary / day basis) x unpaid days. Unpaid days = absent working days + unpaid leave + days
--     before the person started. Paid leave, weekly offs and holidays are paid. Late days are flagged, never deducted.
--   * hourly: worked hours x the rate that applied that day.
--   * both: + incentives given - penalties accepted or upheld. Overtime is shown; a manager rewards it as an incentive.

-- ---------- 1. hours ----------
alter table public.shifts add column break_minutes smallint not null default 60 check (break_minutes between 0 and 240);
-- A shift of 5 hours or less has no break (the default 60 would not fit a short shift, and older apps do not send one).
create or replace function public.shifts_short_no_break() returns trigger language plpgsql set search_path = '' as
$$
begin
  if extract(epoch from (new.end_time - new.start_time)) / 60 <= 300 then new.break_minutes := 0; end if;
  return new;
end $$;
create trigger shifts_short_no_break before insert or update on public.shifts
  for each row execute function public.shifts_short_no_break();
update public.shifts set break_minutes = 0 where extract(epoch from (end_time - start_time)) / 60 <= 300;
alter table public.shifts add constraint shifts_break_shorter check (extract(epoch from (end_time - start_time)) / 60 > break_minutes);

-- null = use the shift's grace (older apps create workplaces without it; the web form starts new ones at 15)
alter table public.workplaces add column grace_minutes smallint check (grace_minutes between 0 and 60);
update public.workplaces set grace_minutes = 15;

-- The first check-in of the day is late after the shift start plus the WORKPLACE's grace (when it has one).
-- record_attendance worked it out with the shift's grace; this puts the workplace's in its place before the row is saved.
create or replace function public.attendance_workplace_grace() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare g smallint;
begin
  if new.event_type = 'check_in' and new.shift_id is not null and new.shift_start is not null and new.workplace_id is not null then
    select grace_minutes into g from public.workplaces where id = new.workplace_id;
    if g is not null and g is distinct from new.shift_grace_minutes then
      new.shift_grace_minutes := g;
      -- a first check-in ever is never late (record_attendance marks it "New to the job"); leave that alone
      if coalesce(new.exception_reason, '') not like '%New to the job%' then
        new.is_late := (new.occurred_at at time zone 'Asia/Kolkata') > (new.ist_date + new.shift_start) + make_interval(mins => g);
      end if;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.attendance_workplace_grace() from public, anon, authenticated;
create trigger attendance_events_workplace_grace before insert on public.attendance_events
  for each row execute function public.attendance_workplace_grace();

-- ---------- 2. leave types and balance ----------
alter table public.leave_requests
  add column leave_type text not null default 'casual' check (leave_type in ('casual', 'sick')),
  add column paid_days integer not null default 0,
  add column unpaid_days integer not null default 0;
alter table public.schedule_overrides add column leave_paid boolean;
-- leave approved before this change was all paid
update public.schedule_overrides set leave_paid = true where leave_request_id is not null and leave_paid is null;
update public.leave_requests r set paid_days = (select count(*) from public.schedule_overrides o where o.leave_request_id = r.id)
 where r.status = 'approved';

-- Paid days a year for one kind of leave. One shared pool unless both casual and sick are set.
create or replace function public.leave_allowance(p_type text) returns integer
language sql stable security definer set search_path = '' as
$$
  select case when s.casual_leave_days is not null and s.sick_leave_days is not null
              then case when p_type = 'sick' then s.sick_leave_days else s.casual_leave_days end
              else s.annual_leave_days end
    from public.pay_settings s where s.id
$$;
-- Paid leave days used in a calendar year (of that kind, when the allowance is split).
create or replace function public.leave_used(p_employee uuid, p_year integer, p_type text) returns integer
language sql stable security definer set search_path = '' as
$$
  select count(*)::int
    from public.schedule_overrides o join public.leave_requests r on r.id = o.leave_request_id and r.status = 'approved'
   where o.employee_id = p_employee and o.leave_paid and extract(year from o.override_date)::int = p_year
     and (r.leave_type = p_type
          or not exists (select 1 from public.pay_settings s where s.id and s.casual_leave_days is not null and s.sick_leave_days is not null))
$$;
revoke all on function public.leave_allowance(text), public.leave_used(uuid, integer, text) from public, anon, authenticated;

drop function public.request_leave(date, date, text);
create function public.request_leave(p_start date, p_end date, p_reason text, p_type text default 'casual')
returns public.leave_requests
language plpgsql security definer set search_path = '' as
$$
declare
  emp uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  why text := nullif(trim(coalesce(p_reason, '')), '');
  kind text := coalesce(p_type, 'casual');
  r public.leave_requests;
begin
  if emp is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if (select role from public.profiles where id = emp) <> 'employee' then
    raise exception 'Only employees ask for leave' using errcode = '42501';
  end if;
  if kind not in ('casual', 'sick') then raise exception 'Choose casual or sick leave' using errcode = '22023'; end if;
  if p_start is null or p_end is null then raise exception 'Choose the first and last day' using errcode = '22023'; end if;
  if p_end < p_start then raise exception 'The last day cannot be before the first day' using errcode = '22023'; end if;
  if kind = 'sick' and p_start < today then
    raise exception 'Sick leave can start today at the earliest' using errcode = '22023';
  end if;
  if kind = 'casual' and p_start < today + 3 then
    raise exception 'Casual leave needs at least 3 days notice: the first day can be % or later', to_char(today + 3, 'DD Mon YYYY')
      using errcode = '22023';
  end if;
  if p_end - p_start > 30 then raise exception 'Leave can be at most 31 days at a time' using errcode = '22023'; end if;
  if why is null or length(why) < 3 then raise exception 'Please say why' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(emp::text, 2));
  if exists (select 1 from public.leave_requests
              where employee_id = emp and status in ('pending', 'approved') and start_date <= p_end and end_date >= p_start) then
    raise exception 'You already have leave requested for some of these days' using errcode = '23505';
  end if;
  insert into public.leave_requests(employee_id, start_date, end_date, reason, leave_type) values (emp, p_start, p_end, why, kind)
  returning * into r;
  return r;
end $$;

-- Approving writes the day-off overrides for the working days ahead (sick leave: from its first day, skipping a day
-- already worked), each paid while the allowance for that year lasts.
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
  first_day date;
  paid boolean;
  n_paid integer := 0;
  n_unpaid integer := 0;
  yr integer := null;
  paid_in_yr integer := 0;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_approve is null then raise exception 'Decision required' using errcode = '22023'; end if;
  if note is not null and length(note) > 500 then raise exception 'The note is too long' using errcode = '22023'; end if;
  select * into r from public.leave_requests where id = p_id for update;
  if not found then raise exception 'Request not found' using errcode = 'P0002'; end if;
  if r.status <> 'pending' then raise exception 'Already decided' using errcode = '55000'; end if;
  if not p_approve and note is null then raise exception 'Say why it was rejected' using errcode = '22023'; end if;
  -- Sick leave is often approved after it starts, so its days count from its own first day (never before the request
  -- was made); casual leave only from tomorrow.
  first_day := case when r.leave_type = 'sick' then r.start_date else greatest(r.start_date, today + 1) end;
  if p_approve and r.end_date < first_day then
    raise exception 'These days have already passed' using errcode = '55000';
  end if;
  if p_approve and first_day < today then perform public.pay_lock_check(first_day); end if;
  perform pg_advisory_xact_lock(hashtextextended(r.employee_id::text, 2));
  if p_approve then
    for d in select g::date from generate_series(first_day, r.end_date, interval '1 day') g loop
      -- a day already worked stays a working day
      if public.shift_for(r.employee_id, d) is not null
         and not (d <= today and exists (select 1 from public.attendance_events e where e.employee_id = r.employee_id
                    and e.event_type = 'check_in' and (e.occurred_at at time zone 'Asia/Kolkata')::date = d)) then
        -- (this request is not approved yet, so its own days are counted here, per calendar year)
        if yr is distinct from extract(year from d)::int then yr := extract(year from d)::int; paid_in_yr := 0; end if;
        paid := public.leave_used(r.employee_id, yr, r.leave_type) + paid_in_yr < public.leave_allowance(r.leave_type);
        if paid then paid_in_yr := paid_in_yr + 1; end if;
        insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id, leave_request_id, leave_paid)
        values (r.employee_id, d, true, null, r.id, paid)
        on conflict (employee_id, override_date) do update
          set is_off = true, shift_id = null, leave_request_id = r.id, leave_paid = excluded.leave_paid;
        if paid then n_paid := n_paid + 1; else n_unpaid := n_unpaid + 1; end if;
      end if;
    end loop;
  end if;
  update public.leave_requests
     set status = case when p_approve then 'approved' else 'rejected' end, decided_by = me, decided_at = now(), decision_note = note,
         paid_days = n_paid, unpaid_days = n_unpaid
   where id = r.id returning * into r;
  return r;
end $$;

-- Withdrawing sick leave on a day not yet worked gives that day back as a working day too.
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
  delete from public.schedule_overrides o
   where o.leave_request_id = r.id
     and (o.override_date > today
          or (o.override_date = today and not exists (select 1 from public.attendance_events e where e.employee_id = r.employee_id
                and e.event_type = 'check_in' and (e.occurred_at at time zone 'Asia/Kolkata')::date = today)));
  return r;
end $$;
revoke all on function public.cancel_leave(uuid) from public, anon;
grant execute on function public.cancel_leave(uuid) to authenticated;

revoke all on function public.request_leave(date, date, text, text) from public, anon;
grant execute on function public.request_leave(date, date, text, text) to authenticated;

-- The notice names the kind of leave.
create or replace function public.notify_leave() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare who text; span text; kind text := case when new.leave_type = 'sick' then 'sick leave' else 'casual leave' end;
begin
  select full_name into who from public.profiles where id = new.employee_id;
  span := case when new.start_date = new.end_date then to_char(new.start_date, 'DD Mon') else to_char(new.start_date, 'DD Mon') || ' to ' || to_char(new.end_date, 'DD Mon') end;
  if tg_op = 'INSERT' then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, idempotency_key)
    select p.id, coalesce(who, 'Employee') || ' asked for ' || kind, span || ' · “' || left(new.reason, 200) || '”', 'leave_request', new.id,
           new.leave_type = 'sick' and new.start_date <= (now() at time zone 'Asia/Kolkata')::date + 1,
           'leave:' || new.id || ':new:' || p.id
      from public.profiles p where p.role in ('admin', 'super_user') and p.is_active
    on conflict (idempotency_key) do nothing;
  elsif old.status = 'pending' and new.status in ('approved', 'rejected') then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, idempotency_key)
    values (new.employee_id, case when new.status = 'approved' then 'Your ' || kind || ' was approved' else 'Your ' || kind || ' was not approved' end,
            span || case when new.status = 'approved' and new.unpaid_days > 0
                         then ' · ' || new.unpaid_days || case when new.unpaid_days = 1 then ' day is' else ' days are' end || ' unpaid (no leave left)'
                         else '' end
                 || coalesce(' · “' || left(new.decision_note, 200) || '”', ''), 'leave_decision', new.id, false,
            'leave:' || new.id || ':decided')
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;

-- Leave left this year. One row per kind when the allowance is split, else one row with leave_type 'any'.
create or replace function public.leave_balances_for(p_employee uuid, p_year integer)
returns table(leave_type text, allowance integer, used integer, remaining integer)
language plpgsql stable security definer set search_path = '' as
$$
declare split boolean;
begin
  select casual_leave_days is not null and sick_leave_days is not null into split from public.pay_settings where id;
  if split then
    return query select k, public.leave_allowance(k), public.leave_used(p_employee, p_year, k),
                        greatest(0, public.leave_allowance(k) - public.leave_used(p_employee, p_year, k))
                   from unnest(array['casual', 'sick']) k;
  else
    return query select 'any'::text, public.leave_allowance('casual'), public.leave_used(p_employee, p_year, 'casual'),
                        greatest(0, public.leave_allowance('casual') - public.leave_used(p_employee, p_year, 'casual'));
  end if;
end $$;
revoke all on function public.leave_balances_for(uuid, integer) from public, anon, authenticated;

create or replace function public.my_leave_balance()
returns table(leave_type text, allowance integer, used integer, remaining integer)
language plpgsql stable security definer set search_path = '' as
$$
begin
  if public.current_profile_id() is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  return query select * from public.leave_balances_for(public.current_profile_id(), extract(year from (now() at time zone 'Asia/Kolkata'))::int);
end $$;

create or replace function public.leave_balances(p_year integer)
returns table(employee_id uuid, leave_type text, allowance integer, used integer, remaining integer)
language plpgsql stable security definer set search_path = '' as
$$
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_year is null or p_year not between 2020 and 2100 then raise exception 'Choose a year' using errcode = '22023'; end if;
  return query select p.id, b.leave_type, b.allowance, b.used, b.remaining
                 from public.profiles p cross join lateral public.leave_balances_for(p.id, p_year) b
                where p.role = 'employee' and p.is_active
                order by p.full_name, p.id, b.leave_type;
end $$;
revoke all on function public.my_leave_balance(), public.leave_balances(integer) from public, anon;
grant execute on function public.my_leave_balance(), public.leave_balances(integer) to authenticated;

-- ---------- 3. one person's days ----------
-- One row per date: what kind of day it was (working / off / holiday / leave), the shift's paid minutes, the time
-- actually worked and the flags. Mirrors dayHours() in packages/business-logic/src/hours.ts.
-- Sessions are rebuilt in time order: a check-in opens one, a check-out closes it. An approved correction
-- (verification = manual_correction) wins over the original time it corrects.
create or replace function public.attendance_days(p_employee uuid, p_from date, p_to date)
returns table(work_date date, day_kind text, leave_type text, leave_paid boolean, paid_minutes integer,
              worked_minutes integer, first_in timestamptz, last_out timestamptz, late_in boolean, late_out boolean,
              short_minutes integer, overtime_minutes integer, open_session boolean)
language plpgsql stable security definer set search_path = '' as
$$
declare
  d date;
  sid uuid;
  sh public.shifts;
  ov record;
  ev record;
  grace integer;
  brk integer;
  is_open boolean; s_at timestamptz; s_corr boolean; e_at timestamptz; e_corr boolean; have_closed boolean;
  gross numeric; gaps numeric;
  net integer;
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception 'Choose a valid date range' using errcode = '22023';
  end if;
  for d in select g::date from generate_series(p_from, p_to, interval '1 day') g loop
    work_date := d; leave_type := null; leave_paid := null; paid_minutes := 0; late_in := false; late_out := false;
    short_minutes := 0; overtime_minutes := 0; first_in := null; last_out := null; sh := null; grace := null; brk := 0;

    select o.is_off, r.leave_type as lt, o.leave_paid as lp into ov
      from public.schedule_overrides o
      left join public.leave_requests r on r.id = o.leave_request_id and r.status = 'approved'
     where o.employee_id = p_employee and o.override_date = d;
    if found and ov.lt is not null then
      day_kind := 'leave'; leave_type := ov.lt; leave_paid := coalesce(ov.lp, true);
    elsif not found and exists (select 1 from public.holidays where holiday_date = d) then
      day_kind := 'holiday';
    else
      sid := public.shift_for(p_employee, d);
      if sid is null then day_kind := 'off';
      else
        day_kind := 'working';
        select * into sh from public.shifts where id = sid;
        brk := sh.break_minutes;
        paid_minutes := (extract(epoch from (sh.end_time - sh.start_time)) / 60)::int - brk;
      end if;
    end if;

    is_open := false; have_closed := false; s_corr := false; e_corr := false; gross := 0; gaps := 0;
    for ev in
      select a.event_type, a.occurred_at, a.verification = 'manual_correction' as corr, a.shift_grace_minutes
        from public.attendance_events a
       where a.employee_id = p_employee and a.ist_date = d
       order by a.occurred_at, a.seq
    loop
      if grace is null and ev.shift_grace_minutes is not null then grace := ev.shift_grace_minutes; end if;
      if ev.event_type = 'check_in' then
        if is_open then
          if ev.corr or not s_corr then s_at := ev.occurred_at; s_corr := ev.corr; end if;
        else
          if have_closed then
            gross := gross + extract(epoch from (e_at - s_at));
            gaps := gaps + greatest(0, extract(epoch from (ev.occurred_at - e_at)));
            last_out := e_at;
          end if;
          is_open := true; have_closed := false; s_at := ev.occurred_at; s_corr := ev.corr;
        end if;
      else
        if is_open then
          is_open := false; have_closed := true; e_at := ev.occurred_at; e_corr := ev.corr;
          if first_in is null then first_in := s_at; end if;
        elsif have_closed and (ev.corr or not e_corr) then
          e_at := ev.occurred_at; e_corr := ev.corr;
        end if;
      end if;
    end loop;
    if have_closed then gross := gross + extract(epoch from (e_at - s_at)); last_out := e_at; end if;
    if is_open and first_in is null then first_in := s_at; end if;
    open_session := is_open;

    -- the part of the break not already taken by signing out comes off, on days with more than 5 hours on site
    net := floor(gross / 60)::int;
    if net > 300 then net := net - greatest(0, brk - floor(gaps / 60)::int); end if;
    worked_minutes := greatest(0, net);

    if day_kind = 'working' then
      grace := coalesce(grace, sh.grace_minutes);
      if first_in is not null then
        late_in := (first_in at time zone 'Asia/Kolkata') > (d + sh.start_time) + make_interval(mins => grace);
        late_out := not is_open and last_out is not null
                    and (last_out at time zone 'Asia/Kolkata') > (d + sh.end_time) + make_interval(mins => grace);
        if not is_open and worked_minutes < paid_minutes - grace then short_minutes := paid_minutes - worked_minutes; end if;
      end if;
      overtime_minutes := greatest(0, worked_minutes - paid_minutes);
    else
      overtime_minutes := worked_minutes;
    end if;
    return next;
  end loop;
end $$;
revoke all on function public.attendance_days(uuid, date, date) from public, anon, authenticated;

-- Management: one person's days (the day-by-day report).
create or replace function public.employee_days(p_employee uuid, p_from date, p_to date)
returns table(work_date date, day_kind text, leave_type text, leave_paid boolean, paid_minutes integer,
              worked_minutes integer, first_in timestamptz, last_out timestamptz, late_in boolean, late_out boolean,
              short_minutes integer, overtime_minutes integer, open_session boolean)
language plpgsql stable security definer set search_path = '' as
$$
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_to - p_from > 92 then raise exception 'Choose a range of at most 92 days' using errcode = '22023'; end if;
  return query select * from public.attendance_days(p_employee, p_from, p_to);
end $$;
revoke all on function public.employee_days(uuid, date, date) from public, anon;
grant execute on function public.employee_days(uuid, date, date) to authenticated;

-- ---------- 4. salary ----------
-- Live lines for a month (up to today for the current month): every active employee, and anyone with attendance or
-- penalties/incentives in the month.
create or replace function public.salary_lines_for(p_month date)
returns table(employee_id uuid, full_name text, employee_code text, basis text, amount_paise integer, day_basis integer,
              days_present integer, absent_days integer, paid_leave_days integer, unpaid_leave_days integer, unpaid_days integer,
              late_days integer, worked_minutes integer, overtime_minutes integer, open_sessions integer,
              missing_rate_days integer, rate_changes integer, deduction_paise bigint, base_paise bigint,
              incentive_paise bigint, incentives integer, penalty_paise bigint, penalties integer, pending_penalties integer,
              total_paise bigint)
language plpgsql stable security definer set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  upto date := least((date_trunc('month', p_month) + interval '1 month - 1 day')::date, (now() at time zone 'Asia/Kolkata')::date);
  setting integer;
  p record;
  before_start integer;
  started date;
  tracked date;
  mismatch integer;
  line_basis text;
begin
  select salary_day_basis into setting from public.pay_settings where id;
  for p in
    -- started: the date of joining when it is set, else the day the account was made. Days before it are unpaid.
    -- tracked: no day before the account existed counts as absent (the app could not see it).
    select pr.id, pr.full_name, dt.employee_code,
           coalesce(dt.joined_on, (pr.created_at at time zone 'Asia/Kolkata')::date) as started,
           greatest(coalesce(dt.joined_on, (pr.created_at at time zone 'Asia/Kolkata')::date),
                    (pr.created_at at time zone 'Asia/Kolkata')::date) as tracked
      from public.profiles pr left join public.employee_details dt on dt.employee_id = pr.id
     where pr.role = 'employee'
       and (pr.is_active
            or exists (select 1 from public.attendance_events a where a.employee_id = pr.id and a.ist_date between m0 and m1)
            or exists (select 1 from public.pay_adjustments x where x.employee_id = pr.id and x.work_date between m0 and m1))
     order by pr.full_name, pr.id
  loop
    employee_id := p.id; full_name := p.full_name; employee_code := p.employee_code; started := p.started; tracked := p.tracked;
    day_basis := case when setting = 0 then (m1 - m0 + 1) else setting end;
    select r.basis, r.amount_paise into basis, amount_paise from public.pay_rates r
     where r.employee_id = p.id and r.effective_from <= upto order by r.effective_from desc limit 1;
    if not found then basis := null; amount_paise := null; end if;
    line_basis := basis;
    select count(*)::int into rate_changes from public.pay_rates r4
     where r4.employee_id = p.id and r4.effective_from > m0 and r4.effective_from <= upto;

    select count(*) filter (where dd.first_in is not null)::int,
           count(*) filter (where dd.day_kind = 'working' and dd.first_in is null and dd.work_date < today and dd.work_date >= tracked)::int,
           count(*) filter (where dd.day_kind = 'leave' and dd.leave_paid)::int,
           count(*) filter (where dd.day_kind = 'leave' and not dd.leave_paid)::int,
           count(*) filter (where dd.late_in)::int,
           coalesce(sum(dd.worked_minutes), 0)::int,
           coalesce(sum(dd.overtime_minutes), 0)::int,
           count(*) filter (where dd.open_session and dd.work_date < today)::int,
           count(*) filter (where dd.worked_minutes > 0 and r.amount_paise is null)::int,
           -- days whose own rate is on the other basis (monthly and hourly changed inside the month) are not paid by
           -- this line, so they are flagged with the days that have no rate
           count(*) filter (where dd.work_date >= started and r.basis is not null and r.basis is distinct from line_basis
                              and (line_basis = 'monthly' or dd.worked_minutes > 0))::int,
           coalesce(round(sum(dd.worked_minutes::numeric * r.amount_paise) filter (where r.basis = 'hourly') / 60.0), 0)::bigint
      into days_present, absent_days, paid_leave_days, unpaid_leave_days, late_days, worked_minutes, overtime_minutes,
           open_sessions, missing_rate_days, mismatch, base_paise
      from public.attendance_days(p.id, m0, upto) dd
      left join lateral (select r2.basis, r2.amount_paise from public.pay_rates r2
                          where r2.employee_id = p.id and r2.effective_from <= dd.work_date
                          order by r2.effective_from desc limit 1) r on true;
    before_start := greatest(0, least(started, upto + 1) - m0);
    unpaid_days := absent_days + unpaid_leave_days + before_start;
    if basis = 'monthly' then
      deduction_paise := least(amount_paise::bigint, round(amount_paise::numeric * unpaid_days / day_basis)::bigint);
      base_paise := amount_paise - deduction_paise;
      missing_rate_days := mismatch;
    else
      deduction_paise := 0;
      if basis is null then base_paise := 0; else missing_rate_days := missing_rate_days + mismatch; end if;
    end if;
    select coalesce(sum(x.amount_paise) filter (where x.kind = 'incentive' and x.status = 'given'), 0)::bigint,
           (count(*) filter (where x.kind = 'incentive' and x.status = 'given'))::int,
           coalesce(sum(x.amount_paise) filter (where x.kind = 'penalty' and x.status in ('accepted', 'upheld')), 0)::bigint,
           (count(*) filter (where x.kind = 'penalty' and x.status in ('accepted', 'upheld')))::int,
           (count(*) filter (where x.kind = 'penalty' and x.status in ('pending', 'disputed')))::int
      into incentive_paise, incentives, penalty_paise, penalties, pending_penalties
      from public.pay_adjustments x where x.employee_id = p.id and x.work_date between m0 and m1;
    total_paise := base_paise + incentive_paise - penalty_paise;
    return next;
  end loop;
end $$;
revoke all on function public.salary_lines_for(date) from public, anon, authenticated;

create or replace function public.salary_draft(p_month date)
returns table(employee_id uuid, full_name text, employee_code text, basis text, amount_paise integer, day_basis integer,
              days_present integer, absent_days integer, paid_leave_days integer, unpaid_leave_days integer, unpaid_days integer,
              late_days integer, worked_minutes integer, overtime_minutes integer, open_sessions integer,
              missing_rate_days integer, rate_changes integer, deduction_paise bigint, base_paise bigint,
              incentive_paise bigint, incentives integer, penalty_paise bigint, penalties integer, pending_penalties integer,
              total_paise bigint)
language plpgsql stable security definer set search_path = '' as
$$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_month is null or date_trunc('month', p_month) > date_trunc('month', today)
     or date_trunc('month', p_month) < date_trunc('month', today) - interval '24 months' then
    raise exception 'Choose a month in the last two years' using errcode = '22023';
  end if;
  return query select * from public.salary_lines_for(p_month);
end $$;

-- Management: freeze a finished month. Returns the run; its lines are the snapshot.
create or replace function public.finalise_salary_month(p_month date) returns public.salary_runs
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date := date_trunc('month', p_month)::date;
  r public.salary_runs;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_month is null or m0 >= date_trunc('month', today)::date then
    raise exception 'A month can be finalised once it is over' using errcode = '22023';
  end if;
  if m0 < date_trunc('month', today)::date - interval '24 months' then
    raise exception 'Choose a month in the last two years' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('salary:' || m0, 1));
  if public.salary_month_is_final(m0) then raise exception 'This month is already finalised' using errcode = '55000'; end if;
  -- once final, an employee can no longer answer a penalty, so every penalty must be settled first
  if exists (select 1 from public.pay_adjustments x where x.kind = 'penalty' and x.status in ('pending', 'disputed')
              and x.work_date between m0 and (m0 + interval '1 month - 1 day')::date) then
    raise exception 'Some penalties for this month are still waiting for an answer or a decision' using errcode = '55000';
  end if;
  insert into public.salary_runs(month, finalised_by) values (m0, me) returning * into r;
  insert into public.salary_lines(run_id, month, employee_id, full_name, employee_code, basis, amount_paise, day_basis,
                                  days_present, absent_days, paid_leave_days, unpaid_leave_days, unpaid_days, late_days,
                                  worked_minutes, overtime_minutes, open_sessions, missing_rate_days, rate_changes,
                                  deduction_paise, base_paise, incentive_paise, incentives, penalty_paise, penalties,
                                  pending_penalties, total_paise)
  select r.id, m0, l.employee_id, l.full_name, l.employee_code, l.basis, l.amount_paise, l.day_basis,
         l.days_present, l.absent_days, l.paid_leave_days, l.unpaid_leave_days, l.unpaid_days, l.late_days,
         l.worked_minutes, l.overtime_minutes, l.open_sessions, l.missing_rate_days, l.rate_changes,
         l.deduction_paise, l.base_paise, l.incentive_paise, l.incentives, l.penalty_paise, l.penalties,
         l.pending_penalties, l.total_paise
    from public.salary_lines_for(m0) l;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.finalised', 'salary_run', r.id, format('Finalised salary for %s', to_char(m0, 'FMMonth YYYY')));
  return r;
end $$;

revoke all on function public.salary_draft(date), public.finalise_salary_month(date) from public, anon;
grant execute on function public.salary_draft(date), public.finalise_salary_month(date) to authenticated;
