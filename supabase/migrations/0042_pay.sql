-- 0042 Pay (change request of 19 Dec 2026; the SOW lists payroll as out of scope unless separately agreed).
-- Arna prepares the numbers; it never pays anyone. Money is whole paise.
--  * pay_rates: an hourly rate per employee with a start date. History is kept; a change mid-month splits the month.
--  * pay_adjustments: penalties and incentives, each the company amount (pay_settings, ₹200 to start).
--      penalty: pending -> accepted | disputed -> upheld | cancelled (by a manager other than the one who raised it).
--      incentive: given (counts at once, no approval). Any of them can be cancelled with a note. Nothing is deleted.
--  * Salary for a month = paid hours x rate + incentives - penalties. Paid hours: each check-in to check-out session to
--    the minute (attendance_day_minutes). A session never closed counts 0 and is reported, so a manager fixes it with an
--    attendance correction. Leave is unpaid (no attendance), overtime is the same rate, lateness is just time not worked.
--  * salary_runs / salary_lines: Finalise freezes a finished month as a snapshot. Rates and adjustments inside a
--    finalised month are locked until someone reopens it with a reason. Employees see only their own finalised lines.

create table public.pay_settings (
  id boolean primary key default true check (id),
  adjustment_paise integer not null default 20000 check (adjustment_paise between 100 and 10000000),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);
insert into public.pay_settings default values;
alter table public.pay_settings enable row level security;
create policy pay_settings_select on public.pay_settings for select to authenticated using (public.is_ready());

create table public.pay_rates (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  rate_paise integer not null check (rate_paise between 100 and 10000000),
  effective_from date not null,
  set_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pay_rates_one_per_day unique (employee_id, effective_from)
);
alter table public.pay_rates enable row level security;
create policy pay_rates_select_mgmt on public.pay_rates for select to authenticated using (public.can_manage());
create policy pay_rates_select_own on public.pay_rates for select to authenticated
  using (employee_id = public.current_profile_id() and public.is_ready());

create table public.pay_adjustments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  kind text not null check (kind in ('penalty', 'incentive')),
  amount_paise integer not null check (amount_paise > 0),
  work_date date not null,
  reason text not null check (length(trim(reason)) between 3 and 500),
  occurrence_id uuid references public.checklist_occurrences(id),
  item_id uuid references public.assigned_items(id),
  status text not null,
  raised_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  dispute_reason text check (dispute_reason is null or length(trim(dispute_reason)) between 3 and 500),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  decision_note text check (decision_note is null or length(decision_note) <= 500),
  constraint pay_adjustments_status check (
    (kind = 'incentive' and status in ('given', 'cancelled'))
    or (kind = 'penalty' and status in ('pending', 'accepted', 'disputed', 'upheld', 'cancelled')))
);
create index pay_adjustments_employee_idx on public.pay_adjustments(employee_id, work_date desc);
create index pay_adjustments_date_idx on public.pay_adjustments(work_date);
alter table public.pay_adjustments enable row level security;
create policy pay_adjustments_select_mgmt on public.pay_adjustments for select to authenticated using (public.can_manage());
create policy pay_adjustments_select_own on public.pay_adjustments for select to authenticated
  using (employee_id = public.current_profile_id() and public.is_ready());

create table public.salary_runs (
  id uuid primary key default gen_random_uuid(),
  month date not null check (month = date_trunc('month', month)::date),
  status text not null default 'final' check (status in ('final', 'reopened')),
  finalised_by uuid not null references public.profiles(id),
  finalised_at timestamptz not null default now(),
  reopened_by uuid references public.profiles(id),
  reopened_at timestamptz,
  reopen_reason text check (reopen_reason is null or length(trim(reopen_reason)) between 3 and 500)
);
create unique index salary_runs_one_final on public.salary_runs(month) where status = 'final';
alter table public.salary_runs enable row level security;
create policy salary_runs_select_mgmt on public.salary_runs for select to authenticated using (public.can_manage());
-- everyone signed in may see which months are final (no amounts in it): the salary_lines policy below needs it
create policy salary_runs_select_final on public.salary_runs for select to authenticated using (status = 'final' and public.is_ready());

create table public.salary_lines (
  run_id uuid not null references public.salary_runs(id),
  month date not null,
  employee_id uuid not null references public.profiles(id),
  full_name text not null,
  employee_code text,
  days_present integer not null,
  worked_minutes integer not null,
  open_sessions integer not null,
  missing_rate_days integer not null,
  rate_paise integer,
  rate_changes integer not null,
  base_paise bigint not null,
  incentive_paise bigint not null,
  incentives integer not null,
  penalty_paise bigint not null,
  penalties integer not null,
  pending_penalties integer not null,
  total_paise bigint not null,
  primary key (run_id, employee_id)
);
alter table public.salary_lines enable row level security;
create policy salary_lines_select_mgmt on public.salary_lines for select to authenticated using (public.can_manage());
create policy salary_lines_select_own on public.salary_lines for select to authenticated
  using (employee_id = public.current_profile_id() and public.is_ready()
         and exists (select 1 from public.salary_runs r where r.id = run_id and r.status = 'final'));
create trigger salary_lines_immutable before update or delete on public.salary_lines
  for each row execute function public.forbid_change();

revoke insert, update, delete, truncate on public.pay_settings, public.pay_rates, public.pay_adjustments,
  public.salary_runs, public.salary_lines from anon, authenticated;

-- ---------- helpers ----------
create or replace function public.salary_month_is_final(d date) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.salary_runs where month = date_trunc('month', d)::date and status = 'final') $$;
revoke all on function public.salary_month_is_final(date) from public, anon, authenticated;

create or replace function public.pay_lock_check(d date) returns void
language plpgsql stable security definer set search_path = '' as
$$
begin
  if public.salary_month_is_final(d) then
    raise exception 'Salary for % is finalised. Reopen it first.', to_char(d, 'FMMonth YYYY') using errcode = '55000';
  end if;
end $$;
revoke all on function public.pay_lock_check(date) from public, anon, authenticated;

-- Paid minutes per day from attendance. Sessions are rebuilt in time order: a check-in opens one, a check-out closes it.
-- An approved correction (verification = manual_correction) wins over the original time it corrects: a second check-in
-- while open, or a second check-out right after a close, replaces the time only when it is a correction (or the one
-- standing is not). A session still open at the end of the day counts 0 and is reported in open_sessions.
create or replace function public.attendance_day_minutes(p_employee uuid, p_from date, p_to date)
returns table(work_date date, minutes integer, open_sessions integer)
language plpgsql stable security definer set search_path = '' as
$$
declare
  ev record;
  cur date := null;
  is_open boolean := false;
  s_at timestamptz; s_corr boolean := false;
  e_at timestamptz; e_corr boolean := false;
  have_closed boolean := false;
  total numeric := 0;
begin
  for ev in
    select a.ist_date, a.event_type, a.occurred_at, a.verification = 'manual_correction' as corr
      from public.attendance_events a
     where a.employee_id = p_employee and a.ist_date between p_from and p_to
     order by a.ist_date, a.occurred_at, a.seq
  loop
    if cur is distinct from ev.ist_date then
      if cur is not null then
        if have_closed then total := total + extract(epoch from (e_at - s_at)) / 60; end if;
        work_date := cur; minutes := floor(total)::int; open_sessions := case when is_open then 1 else 0 end;
        return next;
      end if;
      cur := ev.ist_date; is_open := false; have_closed := false; total := 0; s_corr := false; e_corr := false;
    end if;
    if ev.event_type = 'check_in' then
      if is_open then
        if ev.corr or not s_corr then s_at := ev.occurred_at; s_corr := ev.corr; end if;
      else
        if have_closed then total := total + extract(epoch from (e_at - s_at)) / 60; end if;
        is_open := true; have_closed := false; s_at := ev.occurred_at; s_corr := ev.corr;
      end if;
    else
      if is_open then
        is_open := false; have_closed := true; e_at := ev.occurred_at; e_corr := ev.corr;
      elsif have_closed and (ev.corr or not e_corr) then
        e_at := ev.occurred_at; e_corr := ev.corr;
      end if;
    end if;
  end loop;
  if cur is not null then
    if have_closed then total := total + extract(epoch from (e_at - s_at)) / 60; end if;
    work_date := cur; minutes := floor(total)::int; open_sessions := case when is_open then 1 else 0 end;
    return next;
  end if;
end $$;
revoke all on function public.attendance_day_minutes(uuid, date, date) from public, anon, authenticated;

-- Live salary lines for a month (up to today for the current month). Everyone with the employee role who is active,
-- or who has attendance or penalties/incentives in the month.
create or replace function public.salary_lines_for(p_month date)
returns table(employee_id uuid, full_name text, employee_code text, days_present integer, worked_minutes integer,
              open_sessions integer, missing_rate_days integer, rate_paise integer, rate_changes integer, base_paise bigint,
              incentive_paise bigint, incentives integer, penalty_paise bigint, penalties integer, pending_penalties integer,
              total_paise bigint)
language plpgsql stable security definer set search_path = '' as
$$
declare
  m0 date := date_trunc('month', p_month)::date;
  m1 date := least((date_trunc('month', p_month) + interval '1 month - 1 day')::date, (now() at time zone 'Asia/Kolkata')::date);
  p record;
begin
  for p in
    select pr.id, pr.full_name, d.employee_code
      from public.profiles pr left join public.employee_details d on d.employee_id = pr.id
     where pr.role = 'employee'
       and (pr.is_active
            or exists (select 1 from public.attendance_events a where a.employee_id = pr.id and a.ist_date between m0 and m1)
            or exists (select 1 from public.pay_adjustments x where x.employee_id = pr.id and x.work_date between m0 and m1))
     order by pr.full_name, pr.id
  loop
    employee_id := p.id; full_name := p.full_name; employee_code := p.employee_code;
    select count(*) filter (where dm.minutes > 0 or dm.open_sessions > 0)::int,
           coalesce(sum(dm.minutes), 0)::int,
           coalesce(sum(dm.open_sessions), 0)::int,
           (count(*) filter (where dm.minutes > 0 and r.rate_paise is null))::int,
           coalesce(round(sum(dm.minutes * r.rate_paise) / 60.0), 0)::bigint
      into days_present, worked_minutes, open_sessions, missing_rate_days, base_paise
      from public.attendance_day_minutes(p.id, m0, m1) dm
      left join lateral (select pr2.rate_paise from public.pay_rates pr2
                          where pr2.employee_id = p.id and pr2.effective_from <= dm.work_date
                          order by pr2.effective_from desc limit 1) r on true;
    select pr3.rate_paise into rate_paise from public.pay_rates pr3
     where pr3.employee_id = p.id and pr3.effective_from <= m1 order by pr3.effective_from desc limit 1;
    if not found then rate_paise := null; end if;
    select count(*)::int into rate_changes from public.pay_rates pr4
     where pr4.employee_id = p.id and pr4.effective_from > m0 and pr4.effective_from <= m1;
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

-- ---------- management API ----------
create or replace function public.salary_draft(p_month date)
returns table(employee_id uuid, full_name text, employee_code text, days_present integer, worked_minutes integer,
              open_sessions integer, missing_rate_days integer, rate_paise integer, rate_changes integer, base_paise bigint,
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

create or replace function public.set_pay_rate(p_employee uuid, p_rate_paise integer, p_from date)
returns public.pay_rates
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  emp public.profiles;
  last_final date;
  r public.pay_rates;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_rate_paise is null or p_rate_paise not between 100 and 10000000 then
    raise exception 'Enter an hourly rate between ₹1 and ₹1,00,000' using errcode = '22023';
  end if;
  if p_from is null or p_from > today + 366 or p_from < today - 730 then
    raise exception 'Choose a start date within two years back and one year ahead' using errcode = '22023';
  end if;
  select * into emp from public.profiles where id = p_employee and role = 'employee';
  if not found then raise exception 'Employee not found' using errcode = 'P0002'; end if;
  select max(month) into last_final from public.salary_runs where status = 'final';
  if last_final is not null and p_from <= (last_final + interval '1 month - 1 day')::date then
    raise exception 'Salary up to % is finalised. Start the new rate after it, or reopen that month.', to_char(last_final, 'FMMonth YYYY')
      using errcode = '55000';
  end if;
  insert into public.pay_rates(employee_id, rate_paise, effective_from, set_by)
  values (p_employee, p_rate_paise, p_from, me)
  on conflict (employee_id, effective_from) do update set rate_paise = excluded.rate_paise, set_by = excluded.set_by, updated_at = now()
  returning * into r;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.rate_set', 'profile', p_employee,
          format('Hourly rate for %s set to ₹%s from %s', emp.full_name, to_char(p_rate_paise / 100.0, 'FM9999990.00'), to_char(p_from, 'DD Mon YYYY')));
  return r;
end $$;

create or replace function public.set_pay_adjustment_amount(p_paise integer) returns public.pay_settings
language plpgsql security definer set search_path = '' as
$$
declare s public.pay_settings;
begin
  if not (public.can_manage() and public.is_admin()) then raise exception 'Only the Admin can change this' using errcode = '42501'; end if;
  if p_paise is null or p_paise not between 100 and 10000000 then
    raise exception 'Enter an amount between ₹1 and ₹1,00,000' using errcode = '22023';
  end if;
  update public.pay_settings set adjustment_paise = p_paise, updated_by = public.current_profile_id(), updated_at = now()
   where id returning * into s;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (public.current_profile_id(), 'pay.amount_set', 'pay_settings', null,
          format('Penalty and incentive amount set to ₹%s (new entries only)', to_char(p_paise / 100.0, 'FM9999990.00')));
  return s;
end $$;

create or replace function public.raise_pay_adjustment(p_employee uuid, p_kind text, p_date date, p_reason text,
                                                       p_occurrence uuid default null, p_item uuid default null)
returns public.pay_adjustments
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  why text := nullif(trim(coalesce(p_reason, '')), '');
  emp public.profiles;
  amount integer;
  x public.pay_adjustments;
  rupees text;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_kind not in ('penalty', 'incentive') then raise exception 'Unknown kind' using errcode = '22023'; end if;
  if why is null or length(why) not between 3 and 500 then raise exception 'Write a reason (3-500 characters)' using errcode = '22023'; end if;
  if p_date is null or p_date > today or p_date < today - 62 then
    raise exception 'The date must be within the last 62 days and not in the future' using errcode = '22023';
  end if;
  select * into emp from public.profiles where id = p_employee and role = 'employee' and is_active;
  if not found then raise exception 'Employee not found or inactive' using errcode = 'P0002'; end if;
  if p_employee = me then raise exception 'You cannot do this for yourself' using errcode = '42501'; end if;
  perform public.pay_lock_check(p_date);
  if p_occurrence is not null and not exists (select 1 from public.checklist_occurrences where id = p_occurrence and employee_id = p_employee) then
    raise exception 'That duty is not this person''s' using errcode = '22023';
  end if;
  if p_item is not null and not exists (select 1 from public.assigned_items where id = p_item and assignee_id = p_employee) then
    raise exception 'That task is not this person''s' using errcode = '22023';
  end if;
  select adjustment_paise into amount from public.pay_settings where id;
  insert into public.pay_adjustments(employee_id, kind, amount_paise, work_date, reason, occurrence_id, item_id, status, raised_by)
  values (p_employee, p_kind, amount, p_date, why, p_occurrence, p_item, case when p_kind = 'penalty' then 'pending' else 'given' end, me)
  returning * into x;
  rupees := '₹' || to_char(amount / 100.0, 'FM9999990.00');
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  values (p_employee,
          case when p_kind = 'penalty' then 'Penalty of ' || rupees || ': please accept or dispute' else 'Incentive of ' || rupees end,
          format('%s · %s', to_char(p_date, 'DD Mon'), left(why, 200)),
          'pay_' || p_kind, x.id, 'pay:' || x.id || ':new')
  on conflict (idempotency_key) do nothing;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.' || p_kind, 'pay_adjustment', x.id, format('%s of %s for %s on %s: %s',
          initcap(p_kind), rupees, emp.full_name, to_char(p_date, 'DD Mon YYYY'), left(why, 200)));
  return x;
end $$;

-- Employee: accept a penalty, or dispute it with a reason.
create or replace function public.respond_penalty(p_id uuid, p_accept boolean, p_reason text default null)
returns public.pay_adjustments
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  why text := nullif(trim(coalesce(p_reason, '')), '');
  x public.pay_adjustments;
  who text;
begin
  if me is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_accept is null then raise exception 'Decision required' using errcode = '22023'; end if;
  select * into x from public.pay_adjustments where id = p_id and employee_id = me and kind = 'penalty' for update;
  if not found then raise exception 'Penalty not found' using errcode = 'P0002'; end if;
  if x.status <> 'pending' then raise exception 'You have already answered this' using errcode = '55000'; end if;
  perform public.pay_lock_check(x.work_date);
  if not p_accept and (why is null or length(why) not between 3 and 500) then
    raise exception 'Say why you dispute it (3-500 characters)' using errcode = '22023';
  end if;
  update public.pay_adjustments
     set status = case when p_accept then 'accepted' else 'disputed' end, responded_at = now(),
         dispute_reason = case when p_accept then null else why end
   where id = x.id returning * into x;
  if not p_accept then
    select full_name into who from public.profiles where id = me;
    -- every active manager except the one who raised it decides; if nobody else is left, the one who raised it
    insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, idempotency_key)
    select m.id, coalesce(who, 'Employee') || ' disputes a penalty', format('%s · "%s"', to_char(x.work_date, 'DD Mon'), left(why, 200)),
           'pay_dispute', x.id, true, 'pay:' || x.id || ':dispute:' || m.id
      from public.profiles m
     where m.role in ('admin', 'super_user') and m.is_active
       and (m.id <> x.raised_by or not exists (select 1 from public.profiles o where o.role in ('admin', 'super_user') and o.is_active and o.id <> x.raised_by))
    on conflict (idempotency_key) do nothing;
  end if;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, case when p_accept then 'pay.penalty_accepted' else 'pay.penalty_disputed' end, 'pay_adjustment', x.id,
          case when p_accept then 'Accepted a penalty' else 'Disputed a penalty: ' || left(why, 200) end);
  return x;
end $$;

-- Management: settle a disputed penalty. Not the one who raised it, unless no other manager is active.
create or replace function public.decide_penalty_dispute(p_id uuid, p_uphold boolean, p_note text)
returns public.pay_adjustments
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  note text := nullif(trim(coalesce(p_note, '')), '');
  x public.pay_adjustments;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_uphold is null then raise exception 'Decision required' using errcode = '22023'; end if;
  if note is null or length(note) not between 3 and 500 then raise exception 'Write a note (3-500 characters)' using errcode = '22023'; end if;
  select * into x from public.pay_adjustments where id = p_id and kind = 'penalty' for update;
  if not found then raise exception 'Penalty not found' using errcode = 'P0002'; end if;
  if x.status <> 'disputed' then raise exception 'Only a disputed penalty can be decided' using errcode = '55000'; end if;
  if x.raised_by = me and exists (select 1 from public.profiles o where o.role in ('admin', 'super_user') and o.is_active and o.id <> me) then
    raise exception 'Another manager decides, because you raised this penalty' using errcode = '42501';
  end if;
  perform public.pay_lock_check(x.work_date);
  update public.pay_adjustments
     set status = case when p_uphold then 'upheld' else 'cancelled' end, decided_by = me, decided_at = now(), decision_note = note
   where id = x.id returning * into x;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  values (x.employee_id, case when p_uphold then 'Your penalty dispute was not accepted' else 'Your penalty was cancelled' end,
          format('%s · %s', to_char(x.work_date, 'DD Mon'), left(note, 200)), 'pay_decision', x.id, 'pay:' || x.id || ':decided')
  on conflict (idempotency_key) do nothing;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, case when p_uphold then 'pay.dispute_upheld' else 'pay.dispute_cancelled' end, 'pay_adjustment', x.id,
          (case when p_uphold then 'Upheld a disputed penalty: ' else 'Cancelled a disputed penalty: ' end) || left(note, 200));
  return x;
end $$;

-- Management: cancel a penalty or incentive that was a mistake. Kept, with the note.
create or replace function public.cancel_pay_adjustment(p_id uuid, p_note text)
returns public.pay_adjustments
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  note text := nullif(trim(coalesce(p_note, '')), '');
  x public.pay_adjustments;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if note is null or length(note) not between 3 and 500 then raise exception 'Write a note (3-500 characters)' using errcode = '22023'; end if;
  select * into x from public.pay_adjustments where id = p_id for update;
  if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
  if x.status = 'cancelled' then raise exception 'Already cancelled' using errcode = '55000'; end if;
  perform public.pay_lock_check(x.work_date);
  update public.pay_adjustments set status = 'cancelled', decided_by = me, decided_at = now(), decision_note = note
   where id = x.id returning * into x;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  values (x.employee_id, 'Your ' || x.kind || ' was cancelled', format('%s · %s', to_char(x.work_date, 'DD Mon'), left(note, 200)),
          'pay_decision', x.id, 'pay:' || x.id || ':cancelled')
  on conflict (idempotency_key) do nothing;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.cancelled', 'pay_adjustment', x.id, format('Cancelled a %s: %s', x.kind, left(note, 200)));
  return x;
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
  insert into public.salary_runs(month, finalised_by) values (m0, me) returning * into r;
  insert into public.salary_lines(run_id, month, employee_id, full_name, employee_code, days_present, worked_minutes, open_sessions,
                                  missing_rate_days, rate_paise, rate_changes, base_paise, incentive_paise, incentives,
                                  penalty_paise, penalties, pending_penalties, total_paise)
  select r.id, m0, l.employee_id, l.full_name, l.employee_code, l.days_present, l.worked_minutes, l.open_sessions,
         l.missing_rate_days, l.rate_paise, l.rate_changes, l.base_paise, l.incentive_paise, l.incentives,
         l.penalty_paise, l.penalties, l.pending_penalties, l.total_paise
    from public.salary_lines_for(m0) l;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.finalised', 'salary_run', r.id, format('Finalised salary for %s', to_char(m0, 'FMMonth YYYY')));
  return r;
end $$;

create or replace function public.reopen_salary_month(p_month date, p_reason text) returns public.salary_runs
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  why text := nullif(trim(coalesce(p_reason, '')), '');
  r public.salary_runs;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if why is null or length(why) not between 3 and 500 then raise exception 'Write a reason (3-500 characters)' using errcode = '22023'; end if;
  update public.salary_runs set status = 'reopened', reopened_by = me, reopened_at = now(), reopen_reason = why
   where month = date_trunc('month', p_month)::date and status = 'final' returning * into r;
  if not found then raise exception 'This month is not finalised' using errcode = '55000'; end if;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.reopened', 'salary_run', r.id, format('Reopened salary for %s: %s', to_char(r.month, 'FMMonth YYYY'), left(why, 200)));
  return r;
end $$;

revoke all on function public.salary_draft(date), public.set_pay_rate(uuid, integer, date), public.set_pay_adjustment_amount(integer),
  public.raise_pay_adjustment(uuid, text, date, text, uuid, uuid), public.respond_penalty(uuid, boolean, text),
  public.decide_penalty_dispute(uuid, boolean, text), public.cancel_pay_adjustment(uuid, text),
  public.finalise_salary_month(date), public.reopen_salary_month(date, text) from public, anon;
grant execute on function public.salary_draft(date), public.set_pay_rate(uuid, integer, date), public.set_pay_adjustment_amount(integer),
  public.raise_pay_adjustment(uuid, text, date, text, uuid, uuid), public.respond_penalty(uuid, boolean, text),
  public.decide_penalty_dispute(uuid, boolean, text), public.cancel_pay_adjustment(uuid, text),
  public.finalise_salary_month(date), public.reopen_salary_month(date, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pay_adjustments') then
    alter publication supabase_realtime add table public.pay_adjustments;
  end if;
end $$;
