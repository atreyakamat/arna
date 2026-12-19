-- 0042 Penalties, incentives and pay settings (change request of 19 Dec 2026; the SOW lists payroll as out of scope
-- unless separately agreed). Arna prepares the numbers; it never pays anyone. Money is whole paise.
--  * pay_settings: one row. The default penalty amount (Rs 200), how a day's pay is worked out (salary / 30 days, 26
--    days, or the days in the month) and the leave allowance (15 days a year, one shared pool unless split).
--  * pay_rates: per employee, with a start date: a monthly salary (the default) or an hourly rate. History is kept.
--  * pay_adjustments: penalties and incentives. A manager types the amount or takes a quick amount; a penalty starts at
--    the setting (Rs 200).
--      penalty: pending -> accepted | disputed -> upheld | cancelled (by a manager other than the one who raised it).
--      incentive: given (counts at once, no approval). Any of them can be cancelled with a note. Nothing is deleted.
--  * salary_runs / salary_lines: Finalise freezes a finished month as a snapshot (the calculation is in 0043). Rates and
--    adjustments inside a finalised month are locked until someone reopens it with a reason.

create table public.pay_settings (
  id boolean primary key default true check (id),
  adjustment_paise integer not null default 20000 check (adjustment_paise between 100 and 10000000),
  -- a day's pay = monthly salary / this many days; 0 = the number of days in that month
  salary_day_basis smallint not null default 30 check (salary_day_basis in (0, 26, 30)),
  -- paid leave a calendar year; split into casual and sick only when both of those are set
  annual_leave_days smallint not null default 15 check (annual_leave_days between 0 and 60),
  casual_leave_days smallint check (casual_leave_days between 0 and 60),
  sick_leave_days smallint check (sick_leave_days between 0 and 60),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);
insert into public.pay_settings default values;
alter table public.pay_settings enable row level security;
create policy pay_settings_select on public.pay_settings for select to authenticated using (public.is_ready());

create table public.pay_rates (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  basis text not null default 'monthly' check (basis in ('monthly', 'hourly')),
  -- the monthly salary, or the rate for one hour
  amount_paise integer not null check (amount_paise between 100 and 100000000),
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
  basis text,
  amount_paise integer,
  day_basis integer not null,
  days_present integer not null,
  absent_days integer not null,
  paid_leave_days integer not null,
  unpaid_leave_days integer not null,
  unpaid_days integer not null,
  late_days integer not null,
  worked_minutes integer not null,
  overtime_minutes integer not null,
  open_sessions integer not null,
  missing_rate_days integer not null,
  rate_changes integer not null,
  deduction_paise bigint not null,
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

-- ---------- management API ----------
-- Management: a monthly salary or an hourly rate from a date. The same start date again replaces it.
create or replace function public.set_pay_rate(p_employee uuid, p_basis text, p_amount_paise integer, p_from date)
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
  if p_basis is null or p_basis not in ('monthly', 'hourly') then raise exception 'Choose monthly or hourly' using errcode = '22023'; end if;
  if p_amount_paise is null or p_amount_paise not between 100 and 100000000 then
    raise exception 'Enter an amount between ₹1 and ₹10,00,000' using errcode = '22023';
  end if;
  if p_from is null or p_from > today + 366 or p_from < today - 730 then
    raise exception 'Choose a start date within two years back and one year ahead' using errcode = '22023';
  end if;
  select * into emp from public.profiles where id = p_employee and role = 'employee';
  if not found then raise exception 'Employee not found' using errcode = 'P0002'; end if;
  select max(month) into last_final from public.salary_runs where status = 'final';
  if last_final is not null and p_from <= (last_final + interval '1 month - 1 day')::date then
    raise exception 'Salary up to % is finalised. Start the new pay after it, or reopen that month.', to_char(last_final, 'FMMonth YYYY')
      using errcode = '55000';
  end if;
  insert into public.pay_rates(employee_id, basis, amount_paise, effective_from, set_by)
  values (p_employee, p_basis, p_amount_paise, p_from, me)
  on conflict (employee_id, effective_from) do update
    set basis = excluded.basis, amount_paise = excluded.amount_paise, set_by = excluded.set_by, updated_at = now()
  returning * into r;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.rate_set', 'profile', p_employee,
          format('%s for %s set to ₹%s from %s', case when p_basis = 'monthly' then 'Monthly salary' else 'Hourly rate' end,
                 emp.full_name, to_char(p_amount_paise / 100.0, 'FM99999990.00'), to_char(p_from, 'DD Mon YYYY')));
  return r;
end $$;

-- Management: the pay and leave settings. Each argument left null keeps what is there.
create or replace function public.set_pay_settings(p_penalty_paise integer default null, p_day_basis integer default null,
                                                   p_annual_leave integer default null, p_casual_leave integer default null,
                                                   p_sick_leave integer default null, p_split_leave boolean default null)
returns public.pay_settings
language plpgsql security definer set search_path = '' as
$$
declare s public.pay_settings;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_penalty_paise is not null and p_penalty_paise not between 100 and 10000000 then
    raise exception 'Enter a penalty between ₹1 and ₹1,00,000' using errcode = '22023';
  end if;
  if p_day_basis is not null and p_day_basis not in (0, 26, 30) then
    raise exception 'A day''s pay is the salary divided by 30, 26 or the days in the month' using errcode = '22023';
  end if;
  if coalesce(p_annual_leave, 0) not between 0 and 60 or coalesce(p_casual_leave, 0) not between 0 and 60
     or coalesce(p_sick_leave, 0) not between 0 and 60 then
    raise exception 'Leave days must be between 0 and 60' using errcode = '22023';
  end if;
  if p_split_leave and (p_casual_leave is null or p_sick_leave is null) then
    raise exception 'Give the casual and the sick days' using errcode = '22023';
  end if;
  if p_split_leave and p_casual_leave + p_sick_leave > 60 then
    raise exception 'Casual and sick leave together must be 60 days or fewer' using errcode = '22023';
  end if;
  if p_split_leave is null and p_annual_leave is not null
     and exists (select 1 from public.pay_settings where id and casual_leave_days is not null and sick_leave_days is not null) then
    raise exception 'Leave is split into casual and sick: change those, or stop splitting it' using errcode = '22023';
  end if;
  update public.pay_settings
     set adjustment_paise = coalesce(p_penalty_paise, adjustment_paise),
         salary_day_basis = coalesce(p_day_basis, salary_day_basis),
         annual_leave_days = case when p_split_leave then p_casual_leave + p_sick_leave else coalesce(p_annual_leave, annual_leave_days) end,
         casual_leave_days = case when p_split_leave then p_casual_leave when p_split_leave = false then null else casual_leave_days end,
         sick_leave_days = case when p_split_leave then p_sick_leave when p_split_leave = false then null else sick_leave_days end,
         updated_by = public.current_profile_id(), updated_at = now()
   where id returning * into s;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (public.current_profile_id(), 'pay.settings', 'pay_settings', null,
          format('Pay settings: penalty ₹%s, day''s pay = salary / %s, leave %s', to_char(s.adjustment_paise / 100.0, 'FM9999990.00'),
                 case when s.salary_day_basis = 0 then 'days in the month' else s.salary_day_basis::text end,
                 case when s.casual_leave_days is not null and s.sick_leave_days is not null
                      then s.casual_leave_days || ' casual + ' || s.sick_leave_days || ' sick'
                      else s.annual_leave_days || ' days (casual or sick)' end));
  return s;
end $$;

create or replace function public.raise_pay_adjustment(p_employee uuid, p_kind text, p_date date, p_reason text,
                                                       p_occurrence uuid default null, p_item uuid default null,
                                                       p_amount_paise integer default null)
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
  if p_amount_paise is not null and p_amount_paise not between 100 and 10000000 then
    raise exception 'Enter an amount between ₹1 and ₹1,00,000' using errcode = '22023';
  end if;
  -- an incentive needs an amount (typed or a quick amount); a penalty starts at the setting
  if p_kind = 'incentive' and p_amount_paise is null then raise exception 'Choose or type the amount' using errcode = '22023'; end if;
  select coalesce(p_amount_paise, adjustment_paise) into amount from public.pay_settings where id;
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

revoke all on function public.set_pay_rate(uuid, text, integer, date),
  public.set_pay_settings(integer, integer, integer, integer, integer, boolean),
  public.raise_pay_adjustment(uuid, text, date, text, uuid, uuid, integer), public.respond_penalty(uuid, boolean, text),
  public.decide_penalty_dispute(uuid, boolean, text), public.cancel_pay_adjustment(uuid, text),
  public.reopen_salary_month(date, text) from public, anon;
grant execute on function public.set_pay_rate(uuid, text, integer, date),
  public.set_pay_settings(integer, integer, integer, integer, integer, boolean),
  public.raise_pay_adjustment(uuid, text, date, text, uuid, uuid, integer), public.respond_penalty(uuid, boolean, text),
  public.decide_penalty_dispute(uuid, boolean, text), public.cancel_pay_adjustment(uuid, text),
  public.reopen_salary_month(date, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pay_adjustments') then
    alter publication supabase_realtime add table public.pay_adjustments;
  end if;
end $$;
