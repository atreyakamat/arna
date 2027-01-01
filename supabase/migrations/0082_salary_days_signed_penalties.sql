-- 0082 Salary day by day, penalties only by signature, hours per person per day (owner, 31 Dec 2026).
--  1. Penalties: only a penalty the employee has SIGNED comes off pay. Signing keeps, for good, who signed, when, and the
--     amount, day and reason they were shown. A manager cannot impose one: "uphold" now only asks the person again. An
--     unsigned penalty (waiting, refused, or answered in an older app) counts for nothing. Incentives still count at once.
--     A month can be closed once each of its penalties is signed or cancelled.
--  2. Salary by day: salary_day_rows() gives every day of the month its kind and what it adds or takes, and
--     salary_lines_for() is now the sum of those rows, so the total can be followed line by line. Finalising freezes the
--     days with the lines. A raise inside a month pays each part of the month at its own salary.
--  3. Hours: attendance_days() also says when a check-out was automatic and since when a session is open; team_hours()
--     gives managers everyone's hours for any days in one call. A first-ever check-in is no longer "late" on the day.
--  4. Owner's choices of 1 Jan 2027: a day's pay is the salary / the days in that month; a half day is paid half; the
--     work area allows for how unsure the phone says its position is, up to 50 m.
-- Apply this before deploying the web dashboard that uses it.

-- ---------- 1. signed penalties ----------
create table public.penalty_signatures (
  adjustment_id uuid primary key references public.pay_adjustments(id),
  employee_id uuid not null references public.profiles(id),
  signed_name text not null check (length(trim(signed_name)) between 2 and 200),
  amount_paise integer not null check (amount_paise > 0),
  work_date date not null,
  reason text not null,
  -- the words they agreed to
  statement text not null,
  signed_at timestamptz not null default now()
);
create index penalty_signatures_employee_idx on public.penalty_signatures(employee_id);
alter table public.penalty_signatures enable row level security;
create policy penalty_signatures_select_mgmt on public.penalty_signatures for select to authenticated
  using ((select public.can_manage()));
create policy penalty_signatures_select_own on public.penalty_signatures for select to authenticated
  using (employee_id = (select public.current_profile_id()) and (select public.is_ready()));
revoke all on public.penalty_signatures from anon, authenticated;
grant select on public.penalty_signatures to authenticated;
create trigger penalty_signatures_immutable before update or delete on public.penalty_signatures
  for each row execute function public.forbid_change();

create function public.penalty_is_signed(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.penalty_signatures where adjustment_id = p_id) $$;
revoke all on function public.penalty_is_signed(uuid) from public, anon, authenticated;

-- The exact words a person signs. penaltyStatement() in packages/business-logic shows the same ones on the phone.
create function public.penalty_statement(p_paise integer, p_date date, p_reason text) returns text
language sql stable set search_path = '' as
$$ select format('I agree to this penalty of ₹%s for %s: "%s". It will be taken from my %s salary.', to_char(p_paise / 100.0, 'FM9999990.00'),
                 to_char(p_date, 'FMDD Mon YYYY'), p_reason, to_char(p_date, 'FMMonth YYYY')) $$;
revoke all on function public.penalty_statement(integer, date, text) from public, anon, authenticated;

-- Answers given before signing existed: put them back to the person, in months that are not closed.
with back as (
  update public.pay_adjustments x set status = 'pending'
   where x.kind = 'penalty' and x.status in ('accepted', 'upheld') and not public.salary_month_is_final(x.work_date)
  returning x.id, x.employee_id, x.amount_paise, x.work_date, x.reason)
insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
select employee_id, 'Penalty of ₹' || to_char(amount_paise / 100.0, 'FM9999990.00') || ': sign it if you agree',
       format('%s · %s', to_char(work_date, 'DD Mon'), left(reason, 200)), 'pay_penalty', id, 'pay:' || id || ':sign'
  from back
on conflict (idempotency_key) do nothing;

-- What was raised never changes, and "accepted" always has a signature behind it, whoever writes the row.
create function public.pay_adjustments_guard() returns trigger language plpgsql security definer set search_path = '' as
$$
begin
  if (new.employee_id, new.kind, new.amount_paise, new.work_date, new.reason, new.raised_by, new.created_at)
     is distinct from (old.employee_id, old.kind, old.amount_paise, old.work_date, old.reason, old.raised_by, old.created_at) then
    raise exception 'A penalty or incentive cannot be edited. Cancel it and give a new one.' using errcode = '42501';
  end if;
  if new.kind = 'penalty' and new.status is distinct from old.status and new.status in ('accepted', 'upheld')
     and not public.penalty_is_signed(new.id) then
    raise exception 'Only the employee''s signature accepts a penalty' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function public.pay_adjustments_guard() from public, anon, authenticated;
create trigger pay_adjustments_guard before update on public.pay_adjustments
  for each row execute function public.pay_adjustments_guard();

-- Employee: sign for a penalty. The app sends back the amount, day and reason it showed; anything else is refused, so
-- nobody signs for something they did not see. The name typed must be their own.
create function public.sign_penalty(p_id uuid, p_signed_name text, p_amount_paise integer, p_work_date date, p_reason text)
returns public.pay_adjustments
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  typed text := regexp_replace(trim(coalesce(p_signed_name, '')), '\s+', ' ', 'g');
  own text;
  x public.pay_adjustments;
begin
  if me is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into x from public.pay_adjustments where id = p_id and employee_id = me and kind = 'penalty' for update;
  if not found then raise exception 'Penalty not found' using errcode = 'P0002'; end if;
  if public.penalty_is_signed(x.id) then raise exception 'You have already signed this' using errcode = '55000'; end if;
  if x.status = 'cancelled' then raise exception 'This penalty was cancelled' using errcode = '55000'; end if;
  if x.status = 'disputed' then raise exception 'You have already answered this' using errcode = '55000'; end if;
  perform public.pay_lock_check(x.work_date);
  if (p_amount_paise, p_work_date, p_reason) is distinct from (x.amount_paise, x.work_date, x.reason) then
    raise exception 'This is not what was sent to you. Open it again and check it before you sign.' using errcode = '22023';
  end if;
  select regexp_replace(trim(full_name), '\s+', ' ', 'g') into own from public.profiles where id = me;
  if typed = '' or lower(typed) <> lower(own) then
    raise exception 'Type your full name as it is in the app: %', own using errcode = '22023';
  end if;
  insert into public.penalty_signatures(adjustment_id, employee_id, signed_name, amount_paise, work_date, reason, statement)
  values (x.id, me, typed, x.amount_paise, x.work_date, x.reason,
          public.penalty_statement(x.amount_paise, x.work_date, x.reason));
  update public.pay_adjustments set status = 'accepted', responded_at = now() where id = x.id returning * into x;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.penalty_signed', 'pay_adjustment', x.id,
          format('Signed for a penalty of ₹%s on %s', to_char(x.amount_paise / 100.0, 'FM9999990.00'), to_char(x.work_date, 'DD Mon YYYY')));
  return x;
end $$;
revoke all on function public.sign_penalty(uuid, text, integer, date, text) from public, anon;
grant execute on function public.sign_penalty(uuid, text, integer, date, text) to authenticated;

-- Employee: refuse a penalty, with a reason. (Accepting is sign_penalty.)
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
  -- an app from before signing existed: tapping Accept is not a signature
  if p_accept then raise exception 'Update the app, then sign for this penalty.' using errcode = '55000'; end if;
  perform public.pay_lock_check(x.work_date);
  if (why is null or length(why) not between 3 and 500) then
    raise exception 'Say why you dispute it (3-500 characters)' using errcode = '22023';
  end if;
  update public.pay_adjustments
     set status = 'disputed', responded_at = now(), dispute_reason = why
   where id = x.id returning * into x;
  select full_name into who from public.profiles where id = me;
  -- every active manager except the one who raised it decides; if nobody else is left, the one who raised it
  insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, idempotency_key)
  select m.id, coalesce(who, 'Employee') || ' disputes a penalty', format('%s · "%s"', to_char(x.work_date, 'DD Mon'), left(why, 200)),
         'pay_dispute', x.id, true, 'pay:' || x.id || ':dispute:' || m.id || ':' || extract(epoch from clock_timestamp())
    from public.profiles m
   where m.role in ('admin', 'super_user') and m.is_active
     and (m.id <> x.raised_by or not exists (select 1 from public.profiles o where o.role in ('admin', 'super_user') and o.is_active and o.id <> x.raised_by))
  on conflict (idempotency_key) do nothing;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.penalty_disputed', 'pay_adjustment', x.id,
          'Disputed a penalty: ' || left(why, 200));
  return x;
end $$;

-- Management: answer a disputed penalty. It is cancelled, or put to the person again with the note (p_uphold): it still
-- counts only if they then sign. Not the one who raised it, unless no other manager is active.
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
     set status = case when p_uphold then 'pending' else 'cancelled' end, decided_by = me, decided_at = now(), decision_note = note
   where id = x.id returning * into x;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  values (x.employee_id, case when p_uphold then 'Your manager answered about a penalty' else 'Your penalty was cancelled' end,
          format('%s · %s', to_char(x.work_date, 'DD Mon'), left(note, 200)), 'pay_decision', x.id, 'pay:' || x.id || ':decided:' || extract(epoch from clock_timestamp()))
  on conflict (idempotency_key) do nothing;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, case when p_uphold then 'pay.dispute_asked_again' else 'pay.dispute_cancelled' end, 'pay_adjustment', x.id,
          (case when p_uphold then 'Asked again about a disputed penalty: ' else 'Cancelled a disputed penalty: ' end) || left(note, 200));
  return x;
end $$;

-- (only the notice changed)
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
          case when p_kind = 'penalty' then 'Penalty of ' || rupees || ': sign it if you agree' else 'Incentive of ' || rupees end,
          format('%s · %s', to_char(p_date, 'DD Mon'), left(why, 200)),
          'pay_' || p_kind, x.id, 'pay:' || x.id || ':new')
  on conflict (idempotency_key) do nothing;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.' || p_kind, 'pay_adjustment', x.id, format('%s of %s for %s on %s: %s',
          initcap(p_kind), rupees, emp.full_name, to_char(p_date, 'DD Mon YYYY'), left(why, 200)));
  return x;
end $$;

-- ---------- 2. hours: automatic check-outs marked, open since ----------
drop function public.employee_days(uuid, date, date);
drop function public.attendance_days(uuid, date, date);
create function public.attendance_days(p_employee uuid, p_from date, p_to date)
 RETURNS TABLE(work_date date, day_kind text, leave_type text, leave_paid boolean, paid_minutes integer, worked_minutes integer, first_in timestamp with time zone, last_out timestamp with time zone, late_in boolean, late_out boolean, short_minutes integer, overtime_minutes integer, open_session boolean,
              auto_out boolean, open_since timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d date;
  sid uuid;
  sh public.shifts;
  ov record;
  ev record;
  grace integer;
  brk integer;
  is_open boolean; newcomer boolean; e_auto boolean; s_at timestamptz; s_corr boolean; e_at timestamptz; e_corr boolean; have_closed boolean;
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
    newcomer := false; e_auto := false; auto_out := false; open_since := null;
    for ev in
      select a.event_type, a.occurred_at, a.verification = 'manual_correction' as corr, a.shift_grace_minutes,
             a.verification = 'automatic' as auto, coalesce(a.exception_reason, '') like '%New to the job%' as first_ever
        from public.attendance_events a
       where a.employee_id = p_employee and a.ist_date = d and a.review_outcome is distinct from 'rejected'
       order by a.occurred_at, a.seq
    loop
      if grace is null and ev.shift_grace_minutes is not null then grace := ev.shift_grace_minutes; end if;
      if ev.first_ever then newcomer := true; end if;
      if ev.event_type = 'check_in' then
        if is_open then
          if ev.corr or not s_corr then s_at := ev.occurred_at; s_corr := ev.corr; end if;
        else
          if have_closed then
            gross := gross + extract(epoch from (e_at - s_at));
            gaps := gaps + greatest(0, extract(epoch from (ev.occurred_at - e_at)));
            last_out := e_at;
            auto_out := auto_out or e_auto;
          end if;
          is_open := true; have_closed := false; s_at := ev.occurred_at; s_corr := ev.corr;
        end if;
      else
        if is_open then
          is_open := false; have_closed := true; e_at := ev.occurred_at; e_corr := ev.corr; e_auto := ev.auto;
          if first_in is null then first_in := s_at; end if;
        elsif have_closed and (ev.corr or not e_corr) then
          e_at := ev.occurred_at; e_corr := ev.corr; e_auto := ev.auto;
        end if;
      end if;
    end loop;
    if have_closed then gross := gross + extract(epoch from (e_at - s_at)); last_out := e_at; auto_out := auto_out or e_auto; end if;
    if is_open and first_in is null then first_in := s_at; end if;
    open_session := is_open;
    if is_open then open_since := s_at; end if;

    -- the part of the break not already taken by signing out comes off, on days with more than 5 hours on site
    net := floor(gross / 60)::int;
    if net > 300 then net := net - greatest(0, brk - floor(gaps / 60)::int); end if;
    worked_minutes := greatest(0, net);

    if day_kind = 'working' then
      grace := coalesce(grace, sh.grace_minutes);
      if first_in is not null then
        -- a person's very first check-in is never late (record_attendance marks it); the day now says the same
        late_in := not newcomer and (first_in at time zone 'Asia/Kolkata') > (d + sh.start_time) + make_interval(mins => grace);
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
end $function$;
revoke all on function public.attendance_days(uuid, date, date) from public, anon, authenticated;

create function public.employee_days(p_employee uuid, p_from date, p_to date)
returns table(work_date date, day_kind text, leave_type text, leave_paid boolean, paid_minutes integer,
              worked_minutes integer, first_in timestamptz, last_out timestamptz, late_in boolean, late_out boolean,
              short_minutes integer, overtime_minutes integer, open_session boolean, auto_out boolean, open_since timestamptz)
language plpgsql stable security definer set search_path = '' as
$$
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_to - p_from > 92 then raise exception 'Choose a range of at most 92 days' using errcode = '22023'; end if;
  return query select * from public.attendance_days(p_employee, p_from, p_to);
end $$;
revoke all on function public.employee_days(uuid, date, date) from public, anon;
grant execute on function public.employee_days(uuid, date, date) to authenticated;

-- Management: everyone's hours for each day of a range (at most 31 days). Active employees, and anyone who was in.
create function public.team_hours(p_from date, p_to date)
returns table(employee_id uuid, full_name text, work_date date, day_kind text, leave_type text, leave_paid boolean, paid_minutes integer,
              worked_minutes integer, first_in timestamptz, last_out timestamptz, late_in boolean, late_out boolean,
              short_minutes integer, overtime_minutes integer, open_session boolean, auto_out boolean, open_since timestamptz)
language plpgsql stable security definer set search_path = '' as
$$
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 30 then
    raise exception 'Choose a range of at most 31 days' using errcode = '22023';
  end if;
  return query
    select p.id, p.full_name, d.*
      from public.profiles p cross join lateral public.attendance_days(p.id, p_from, p_to) d
     where p.role = 'employee'
       and (p.is_active or exists (select 1 from public.attendance_events a where a.employee_id = p.id and a.ist_date between p_from and p_to))
     order by p.full_name, p.id, d.work_date;
end $$;
revoke all on function public.team_hours(date, date) from public, anon;
grant execute on function public.team_hours(date, date) to authenticated;

-- ---------- 3. salary day by day ----------
-- One row for every day of the month. kind:
--   before_start  before the person started (unpaid)          absent       working day, never came in (unpaid)
--   worked        a working day they came in                   paid_leave / unpaid_leave   approved leave
--   half_day      a closed working day with half the shift's paid hours or less: half a day comes off a monthly salary.
--                 The same rule as HD on the monthly sheet (STATEMENT_RULES). Not today, which is still running, and not
--                 the day the account was made, when the app could not see the whole day.
--   worked_off    came in on a day off                         day_off      weekly off (paid in a monthly salary)
--   not_tracked   a working day before their account existed (not counted against them)
--   today         a working day, not in yet                    upcoming     still to come
-- day_paise: what one day is worth; change_paise: what this day adds to pay (hourly) or takes from it (monthly).
-- Whole paise are shared out so that the days always add up to the exact total.
create function public.salary_day_rows(p_employee uuid, p_month date)
returns table(work_date date, kind text, leave_type text, basis text, rate_paise integer, day_paise bigint, change_paise bigint,
              worked_minutes integer, overtime_minutes integer, first_in timestamptz, last_out timestamptz, late_in boolean,
              open_session boolean, auto_out boolean)
language plpgsql stable security definer set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  upto date := least((date_trunc('month', p_month) + interval '1 month - 1 day')::date, (now() at time zone 'Asia/Kolkata')::date);
  created date;
  started date;
  tracked date;
  divisor integer;
  line_basis text;
  line_paise integer;
  month_paise bigint;
  running numeric := 0;
  given bigint := 0;
  now_total bigint;
  d record;
begin
  select (pr.created_at at time zone 'Asia/Kolkata')::date, coalesce(dt.joined_on, (pr.created_at at time zone 'Asia/Kolkata')::date)
    into created, started
    from public.profiles pr left join public.employee_details dt on dt.employee_id = pr.id where pr.id = p_employee;
  tracked := greatest(started, created);
  select case when s.salary_day_basis = 0 then m1 - m0 + 1 else s.salary_day_basis end into divisor from public.pay_settings s where s.id;
  select r.basis, r.amount_paise into line_basis, line_paise from public.pay_rates r
   where r.employee_id = p_employee and r.effective_from <= upto order by r.effective_from desc limit 1;
  month_paise := public.salary_month_paise(p_employee, m0);

  for d in
    select g::date as day, a.*, r.basis as own_basis, r.amount_paise as own_paise,
           -- a monthly salary set after the month began also covers the days before it
           coalesce(case when r.basis = 'monthly' then r.amount_paise end, f.amount_paise, line_paise) as month_rate
      from generate_series(m0, m1, interval '1 day') g
      left join public.attendance_days(p_employee, m0, upto) a on a.work_date = g::date
      left join lateral (select r2.basis, r2.amount_paise from public.pay_rates r2
                          where r2.employee_id = p_employee and r2.effective_from <= least(g::date, upto)
                          order by r2.effective_from desc limit 1) r on true
      left join lateral (select r3.amount_paise from public.pay_rates r3
                          where r3.employee_id = p_employee and r3.basis = 'monthly' and r3.effective_from > g::date and r3.effective_from <= upto
                          order by r3.effective_from limit 1) f on true
     order by g
  loop
    work_date := d.day; leave_type := d.leave_type; basis := d.own_basis; worked_minutes := coalesce(d.worked_minutes, 0);
    overtime_minutes := coalesce(d.overtime_minutes, 0); first_in := d.first_in; last_out := d.last_out;
    late_in := coalesce(d.late_in, false); open_session := coalesce(d.open_session, false); auto_out := coalesce(d.auto_out, false);
    kind := case
      when d.day > upto then case when d.day < started then 'before_start' else 'upcoming' end
      when d.day < started then 'before_start'
      when d.day_kind = 'leave' then case when d.leave_paid then 'paid_leave' else 'unpaid_leave' end
      when d.first_in is not null and d.day_kind <> 'working' then 'worked_off'
      when d.first_in is not null then case
        when d.day < today and d.day > created and not open_session and d.paid_minutes > 0 and worked_minutes * 2 <= d.paid_minutes then 'half_day'
        else 'worked' end
      when d.day_kind <> 'working' then 'day_off'
      when d.day < tracked then 'not_tracked'
      when d.day >= today then 'today'
      else 'absent' end;
    change_paise := 0;
    if line_basis = 'monthly' then
      rate_paise := d.month_rate;
      day_paise := round(rate_paise::numeric / divisor);
      if d.day <= upto and kind in ('before_start', 'absent', 'unpaid_leave', 'half_day') then
        -- counted in halves and divided once, so nothing is lost to rounding on the way
        running := running + rate_paise::numeric * case when kind = 'half_day' then 1 else 2 end;
        now_total := least(month_paise, round(running / (2 * divisor))::bigint);
        change_paise := given - now_total;
        given := now_total;
      end if;
    else
      rate_paise := d.own_paise;
      if d.own_basis = 'hourly' then
        running := running + worked_minutes::numeric * d.own_paise / 60;
        change_paise := round(running)::bigint - given;
        given := round(running)::bigint;
      end if;
      day_paise := change_paise;
    end if;
    return next;
  end loop;
end $$;

-- The monthly salary before anything comes off. With a raise inside the month, each day of the month counts at the
-- salary that applied that day.
create function public.salary_month_paise(p_employee uuid, p_month date) returns bigint
language plpgsql stable security definer set search_path = '' as
$$
declare
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  upto date := least(m1, (now() at time zone 'Asia/Kolkata')::date);
  last_basis text;
  last_paise integer;
  total numeric;
begin
  select r.basis, r.amount_paise into last_basis, last_paise from public.pay_rates r
   where r.employee_id = p_employee and r.effective_from <= upto order by r.effective_from desc limit 1;
  if last_basis is distinct from 'monthly' then return 0; end if;
  select sum(coalesce(case when r.basis = 'monthly' then r.amount_paise end, f.amount_paise, last_paise)::numeric) / (m1 - m0 + 1) into total
    from generate_series(m0, m1, interval '1 day') g
    left join lateral (select r2.basis, r2.amount_paise from public.pay_rates r2
                        where r2.employee_id = p_employee and r2.effective_from <= least(g::date, upto)
                        order by r2.effective_from desc limit 1) r on true
    left join lateral (select r3.amount_paise from public.pay_rates r3
                        where r3.employee_id = p_employee and r3.basis = 'monthly' and r3.effective_from > g::date and r3.effective_from <= upto
                        order by r3.effective_from limit 1) f on true;
  return round(total)::bigint;
end $$;
revoke all on function public.salary_day_rows(uuid, date), public.salary_month_paise(uuid, date) from public, anon, authenticated;

-- both gain half_days
alter table public.salary_lines add column half_days integer not null default 0;
drop function public.salary_draft(date);
drop function public.salary_lines_for(date);
create FUNCTION public.salary_lines_for(p_month date)
 RETURNS TABLE(employee_id uuid, full_name text, employee_code text, basis text, amount_paise integer, day_basis integer, days_present integer, absent_days integer, paid_leave_days integer, unpaid_leave_days integer, unpaid_days integer, late_days integer, worked_minutes integer, overtime_minutes integer, open_sessions integer, missing_rate_days integer, rate_changes integer, deduction_paise bigint, base_paise bigint, incentive_paise bigint, incentives integer, penalty_paise bigint, penalties integer, pending_penalties integer, total_paise bigint, half_days integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  upto date := least((date_trunc('month', p_month) + interval '1 month - 1 day')::date, (now() at time zone 'Asia/Kolkata')::date);
  setting integer;
  p record;
  moved bigint;
begin
  select salary_day_basis into setting from public.pay_settings where id;
  for p in
    select pr.id, pr.full_name, dt.employee_code
      from public.profiles pr left join public.employee_details dt on dt.employee_id = pr.id
     where pr.role = 'employee'
       and (pr.is_active
            or exists (select 1 from public.attendance_events a where a.employee_id = pr.id and a.ist_date between m0 and m1)
            or exists (select 1 from public.pay_adjustments x where x.employee_id = pr.id and x.work_date between m0 and m1))
     order by pr.full_name, pr.id
  loop
    employee_id := p.id; full_name := p.full_name; employee_code := p.employee_code;
    day_basis := case when setting = 0 then (m1 - m0 + 1) else setting end;
    select r.basis, r.amount_paise into basis, amount_paise from public.pay_rates r
     where r.employee_id = p.id and r.effective_from <= upto order by r.effective_from desc limit 1;
    if not found then basis := null; amount_paise := null; end if;
    select count(*)::int into rate_changes from public.pay_rates r4
     where r4.employee_id = p.id and r4.effective_from > m0 and r4.effective_from <= upto;

    select count(*) filter (where dd.first_in is not null)::int,
           count(*) filter (where dd.kind = 'absent')::int,
           count(*) filter (where dd.kind = 'paid_leave')::int,
           count(*) filter (where dd.kind = 'unpaid_leave')::int,
           count(*) filter (where dd.kind in ('absent', 'unpaid_leave', 'before_start') and dd.work_date <= upto)::int,
           count(*) filter (where dd.late_in)::int,
           sum(dd.worked_minutes)::int,
           sum(dd.overtime_minutes)::int,
           count(*) filter (where dd.open_session and dd.work_date < today)::int,
           -- days this line does not pay: worked with no pay set, or on the other basis (monthly and hourly changed inside the month)
           count(*) filter (where dd.work_date <= upto and (
             (salary_lines_for.basis is distinct from 'monthly' and dd.worked_minutes > 0 and dd.basis is null)
             or (dd.kind <> 'before_start' and dd.basis is distinct from salary_lines_for.basis and dd.basis is not null
                 and (salary_lines_for.basis = 'monthly' or dd.worked_minutes > 0))))::int,
           sum(dd.change_paise)::bigint,
           count(*) filter (where dd.kind = 'half_day')::int
      into days_present, absent_days, paid_leave_days, unpaid_leave_days, unpaid_days, late_days, worked_minutes, overtime_minutes,
           open_sessions, missing_rate_days, moved, half_days
      from public.salary_day_rows(p.id, m0) dd;
    if basis = 'monthly' then
      deduction_paise := -moved;
      base_paise := public.salary_month_paise(p.id, m0) + moved;
    else
      deduction_paise := 0;
      base_paise := moved;
    end if;
    select coalesce(sum(x.amount_paise) filter (where x.kind = 'incentive' and x.status = 'given'), 0)::bigint,
           (count(*) filter (where x.kind = 'incentive' and x.status = 'given'))::int,
           coalesce(sum(x.amount_paise) filter (where x.kind = 'penalty' and x.status = 'accepted' and public.penalty_is_signed(x.id)), 0)::bigint,
           (count(*) filter (where x.kind = 'penalty' and x.status = 'accepted' and public.penalty_is_signed(x.id)))::int,
           (count(*) filter (where x.kind = 'penalty' and x.status <> 'cancelled' and not public.penalty_is_signed(x.id)))::int
      into incentive_paise, incentives, penalty_paise, penalties, pending_penalties
      from public.pay_adjustments x where x.employee_id = p.id and x.work_date between m0 and m1;
    total_paise := base_paise + incentive_paise - penalty_paise;
    return next;
  end loop;
end $function$;
revoke all on function public.salary_lines_for(date) from public, anon, authenticated;

create function public.salary_draft(p_month date)
returns table(employee_id uuid, full_name text, employee_code text, basis text, amount_paise integer, day_basis integer,
              days_present integer, absent_days integer, paid_leave_days integer, unpaid_leave_days integer, unpaid_days integer,
              late_days integer, worked_minutes integer, overtime_minutes integer, open_sessions integer,
              missing_rate_days integer, rate_changes integer, deduction_paise bigint, base_paise bigint,
              incentive_paise bigint, incentives integer, penalty_paise bigint, penalties integer, pending_penalties integer,
              total_paise bigint, half_days integer)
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
revoke all on function public.salary_draft(date) from public, anon;
grant execute on function public.salary_draft(date) to authenticated;

-- the days of a finalised month, frozen with its lines
create table public.salary_days (
  run_id uuid not null references public.salary_runs(id),
  employee_id uuid not null references public.profiles(id),
  work_date date not null,
  kind text not null,
  leave_type text,
  basis text,
  rate_paise integer,
  day_paise bigint,
  change_paise bigint not null,
  worked_minutes integer not null,
  overtime_minutes integer not null,
  first_in timestamptz,
  last_out timestamptz,
  late_in boolean not null,
  open_session boolean not null,
  auto_out boolean not null,
  primary key (run_id, employee_id, work_date)
);
create index salary_days_employee_idx on public.salary_days(employee_id);
alter table public.salary_days enable row level security;
create policy salary_days_select_mgmt on public.salary_days for select to authenticated using ((select public.can_manage()));
revoke all on public.salary_days from anon, authenticated;
grant select on public.salary_days to authenticated;
create trigger salary_days_immutable before update or delete on public.salary_days
  for each row execute function public.forbid_change();

create or replace FUNCTION public.finalise_salary_month(p_month date)
 RETURNS salary_runs
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  if exists (select 1 from public.pay_adjustments x where x.kind = 'penalty' and x.status <> 'cancelled'
              and not public.penalty_is_signed(x.id)
              and x.work_date between m0 and (m0 + interval '1 month - 1 day')::date) then
    raise exception 'Some penalties for this month are not signed. Ask the person to sign, or cancel them.' using errcode = '55000';
  end if;
  insert into public.salary_runs(month, finalised_by) values (m0, me) returning * into r;
  insert into public.salary_lines(run_id, month, employee_id, full_name, employee_code, basis, amount_paise, day_basis,
                                  days_present, absent_days, paid_leave_days, unpaid_leave_days, unpaid_days, late_days,
                                  worked_minutes, overtime_minutes, open_sessions, missing_rate_days, rate_changes,
                                  deduction_paise, base_paise, incentive_paise, incentives, penalty_paise, penalties,
                                  pending_penalties, total_paise, half_days)
  select r.id, m0, l.employee_id, l.full_name, l.employee_code, l.basis, l.amount_paise, l.day_basis,
         l.days_present, l.absent_days, l.paid_leave_days, l.unpaid_leave_days, l.unpaid_days, l.late_days,
         l.worked_minutes, l.overtime_minutes, l.open_sessions, l.missing_rate_days, l.rate_changes,
         l.deduction_paise, l.base_paise, l.incentive_paise, l.incentives, l.penalty_paise, l.penalties,
         l.pending_penalties, l.total_paise, l.half_days
    from public.salary_lines_for(m0) l;
  insert into public.salary_days(run_id, employee_id, work_date, kind, leave_type, basis, rate_paise, day_paise, change_paise,
                                 worked_minutes, overtime_minutes, first_in, last_out, late_in, open_session, auto_out)
  select r.id, l.employee_id, d.work_date, d.kind, d.leave_type, d.basis, d.rate_paise, d.day_paise, d.change_paise,
         d.worked_minutes, d.overtime_minutes, d.first_in, d.last_out, d.late_in, d.open_session, d.auto_out
    from public.salary_lines l cross join lateral public.salary_day_rows(l.employee_id, m0) d
   where l.run_id = r.id;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.finalised', 'salary_run', r.id, format('Finalised salary for %s', to_char(m0, 'FMMonth YYYY')));
  return r;
end $function$
;

-- Management: one person's month, day by day. A finalised month gives the frozen days, any other the live ones.
create function public.salary_by_day(p_employee uuid, p_month date)
returns table(work_date date, kind text, leave_type text, basis text, rate_paise integer, day_paise bigint, change_paise bigint,
              worked_minutes integer, overtime_minutes integer, first_in timestamptz, last_out timestamptz, late_in boolean,
              open_session boolean, auto_out boolean)
language plpgsql stable security definer set search_path = '' as
$$
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date := date_trunc('month', p_month)::date;
  run uuid;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_month is null or m0 > date_trunc('month', today) or m0 < date_trunc('month', today) - interval '24 months' then
    raise exception 'Choose a month in the last two years' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_employee and role = 'employee') then
    raise exception 'Employee not found' using errcode = 'P0002';
  end if;
  select id into run from public.salary_runs where month = m0 and status = 'final';
  if run is not null then
    return query select s.work_date, s.kind, s.leave_type, s.basis, s.rate_paise, s.day_paise, s.change_paise, s.worked_minutes,
                        s.overtime_minutes, s.first_in, s.last_out, s.late_in, s.open_session, s.auto_out
                   from public.salary_days s where s.run_id = run and s.employee_id = p_employee order by s.work_date;
  else
    return query select * from public.salary_day_rows(p_employee, m0);
  end if;
end $$;
revoke all on function public.salary_by_day(uuid, date) from public, anon;
grant execute on function public.salary_by_day(uuid, date) to authenticated;

-- ---------- 4. the owner's choices of 1 Jan 2027 ----------
-- a day's pay is the salary / the days in that month (closed months keep the figure they were closed with)
alter table public.pay_settings alter column salary_day_basis set default 0;
with changed as (update public.pay_settings set salary_day_basis = 0, updated_at = now() where id and salary_day_basis <> 0 returning 1)
insert into public.audit_logs(action, entity_type, summary)
select 'pay.settings', 'pay_settings', 'A day''s pay is now the salary divided by the days in the month (owner, 1 Jan 2027)' from changed;

-- The work area allows for the accuracy the phone reports, up to 50 m: 102 m away and unsure by 27 m is inside a 100 m
-- area; 234 m away and unsure by 100 m is not. The distance and accuracy are kept as they came, and signs of a faked or
-- very rough position are still flagged. Past records are not judged again.
do $patch$
declare
  fn regprocedure := 'public.record_attendance(uuid,public.attendance_event_type,text,double precision,double precision,double precision,text,text,text,text,timestamptz,timestamptz,boolean,boolean)';
  src text := pg_get_functiondef(fn);
  old text := 'dist <= w.geofence_radius_m then';
begin
  if (length(src) - length(replace(src, old, ''))) / length(old) <> 1 then
    raise exception '0082: expected exactly one distance check in record_attendance';
  end if;
  execute replace(src, old, 'dist <= w.geofence_radius_m + least(coalesce(p_accuracy_m, 0), 50) then');
end $patch$;
