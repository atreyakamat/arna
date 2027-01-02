-- 0085 Pay period with its own dates (owner, 2 Jan 2027: "billing from 15th to 15th of every month, so the salary will work
-- like that", "add that option where you can change it", "the previous month cut will be done, and then it will start from
-- the next", "notify all the users ... for now, just inform the test employee").
--  1. A pay period starts on a chosen day of the month (1 to 31) and ends the day before the next one starts: from the
--     15th, 15 Dec to 14 Jan. Every day is in exactly one period, so no day is paid twice or missed. In a month without
--     that day (the 31st in April) the period starts on the month's last day.
--  2. Salary, its day rows, closing and locking, and the Excel statement all follow the period. A day's pay is the salary /
--     the days in that period. Everything that took a month still does: it means the period that day falls in.
--  3. Only the Admin changes the day (owner, 2 Jan 2027: "Super users are not allowed to do. Admin will only do it"), to
--     start now, with the period today is in, or after the running period ends. Where the old and new dates do not meet
--     there is one short period, paid for its share of a full one. A closed period is never touched.
--  4. A change is told to one chosen test person only, until the Admin turns notices on for everyone.
--  5. Staff do not see the dates (owner, 2 Jan 2027: "the employee should not be visible to it. Only the super user and I"):
--     only management can read them, and the words staff sign or are refused with still name the calendar month.
-- This migration changes no pay by itself: the day is 1 (calendar months) until somebody changes it.

-- ---------- 1. the cycle ----------
create table public.pay_cycles (
  effective_from date primary key,
  start_day smallint not null check (start_day between 1 and 31),
  set_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
insert into public.pay_cycles(effective_from, start_day) values ('2000-01-01', 1);
alter table public.pay_cycles enable row level security;
create policy pay_cycles_select on public.pay_cycles for select to authenticated using ((select public.can_manage()));
revoke all on public.pay_cycles from anon, authenticated;
grant select on public.pay_cycles to authenticated;

-- The chosen day in the month a date is in, or that month's last day when it has no such day.
create function public.pay_day_in(p_date date, p_day integer) returns date
language sql immutable set search_path = '' as
$$ select least(date_trunc('month', p_date)::date + (p_day - 1), (date_trunc('month', p_date) + interval '1 month')::date - 1) $$;
revoke all on function public.pay_day_in(date, integer) from public, anon, authenticated;

-- The period a day falls in. full_days is the length of a whole period of that cycle: the same as the period's own length,
-- except in the one short period after a change.
create function public.pay_period_at(p_date date)
returns table(period_start date, period_end date, full_days integer)
language sql stable security definer set search_path = '' as
$$
  select greatest(f.full_start, c.effective_from), least(f.full_end, n.next_from - 1), f.full_end - f.full_start + 1
    from (select effective_from, start_day from public.pay_cycles where effective_from <= p_date order by effective_from desc limit 1) c
    left join lateral (select min(x.effective_from) as next_from from public.pay_cycles x where x.effective_from > c.effective_from) n on true
    cross join lateral (select date_trunc('month', p_date)::date as m0) m
    cross join lateral (select case when public.pay_day_in(m.m0, c.start_day) <= p_date then m.m0 else (m.m0 - interval '1 month')::date end as m1) s
    cross join lateral (select public.pay_day_in(s.m1, c.start_day) as full_start,
                               public.pay_day_in((s.m1 + interval '1 month')::date, c.start_day) - 1 as full_end) f
$$;
revoke all on function public.pay_period_at(date) from public, anon, authenticated;

-- "December 2026" for a calendar month, otherwise "15 Dec 2026 to 14 Jan 2027". payPeriodTitle() in the apps says the same.
create function public.pay_period_label(p_start date, p_end date) returns text
language sql immutable set search_path = '' as
$$ select case when extract(day from p_start) = 1 and p_end = (p_start + interval '1 month')::date - 1 then to_char(p_start, 'FMMonth YYYY')
               else to_char(p_start, 'FMDD Mon YYYY') || ' to ' || to_char(p_end, 'FMDD Mon YYYY') end $$;
revoke all on function public.pay_period_label(date, date) from public, anon, authenticated;

-- Management: the period a day falls in, and the change that is waiting, if any.
create function public.pay_period(p_date date)
returns table(period_start date, period_end date, full_days integer, start_day integer, next_from date, next_start_day integer)
language plpgsql stable security definer set search_path = '' as
$$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_date is null or p_date not between today - 1100 and today + 400 then
    raise exception 'Choose a date in the last three years' using errcode = '22023';
  end if;
  return query
    select q.period_start, q.period_end, q.full_days,
           (select c.start_day::int from public.pay_cycles c where c.effective_from <= p_date order by c.effective_from desc limit 1),
           w.effective_from, w.start_day::int
      from public.pay_period_at(p_date) q
      left join lateral (select c.effective_from, c.start_day from public.pay_cycles c where c.effective_from > today order by c.effective_from limit 1) w on true;
end $$;
revoke all on function public.pay_period(date) from public, anon;
grant execute on function public.pay_period(date) to authenticated;

-- ---------- 2. closing and locking by period ----------
-- month stays the key of a closed period: its first day. period_end is kept with it, so a later change of dates cannot move it.
alter table public.salary_runs drop constraint salary_runs_month_check;
alter table public.salary_runs add column period_end date;
update public.salary_runs set period_end = (month + interval '1 month')::date - 1 where period_end is null;
alter table public.salary_runs alter column period_end set not null;
alter table public.salary_runs add constraint salary_runs_period check (period_end >= month and period_end - month <= 30);

create or replace function public.salary_month_is_final(d date) returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.salary_runs where d between month and period_end and status = 'final') $$;

create or replace function public.pay_lock_check(d date) returns void
language plpgsql stable security definer set search_path = '' as
$$
declare r public.salary_runs;
begin
  select * into r from public.salary_runs where d between month and period_end and status = 'final' limit 1;
  if found then
    raise exception 'Salary for % is finalised. Reopen it first.',
      case when public.can_manage() then public.pay_period_label(r.month, r.period_end) else to_char(d, 'FMMonth YYYY') end using errcode = '55000';
  end if;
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
   where p_month between month and period_end and status = 'final' returning * into r;
  if not found then raise exception 'This pay period is not finalised' using errcode = '55000'; end if;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.reopened', 'salary_run', r.id, format('Reopened salary for %s: %s', public.pay_period_label(r.month, r.period_end), left(why, 200)));
  return r;
end $$;

-- The salary functions of 0042, 0043, 0052 and 0082 keep their rules; only where a month begins and ends is replaced. Each
-- text must be there exactly as often as expected, or the migration stops.
create function pg_temp.swap(fn regprocedure, old text, new text, times int default 1) returns void language plpgsql as
$$
declare src text := pg_get_functiondef(fn); n int;
begin
  n := (length(src) - length(replace(src, old, ''))) / length(old);
  if n <> times then raise exception '0085: "%" is in % % times, not %', old, fn, n, times; end if;
  execute replace(src, old, new);
end $$;

do $patch$
declare
  first_day text := $q$date_trunc('month', p_month)::date$q$;
  last_day text := $q$(date_trunc('month', p_month) + interval '1 month - 1 day')::date$q$;
  starts text := '(select q.period_start from public.pay_period_at(p_month) q)';
  ends text := '(select q.period_end from public.pay_period_at(p_month) q)';
  too_far text := $q$date_trunc('month', p_month) > date_trunc('month', today)
     or date_trunc('month', p_month) < date_trunc('month', today) - interval '24 months'$q$;
  too_far_one_line text := $q$m0 > date_trunc('month', today) or m0 < date_trunc('month', today) - interval '24 months'$q$;
  f regprocedure;
begin
  -- the days
  f := 'public.salary_day_rows(uuid,date)';
  perform pg_temp.swap(f, last_day, ends, 2);
  perform pg_temp.swap(f, first_day, starts);
  perform pg_temp.swap(f, 'then m1 - m0 + 1 else', 'then (select q.full_days from public.pay_period_at(p_month) q) else');
  -- the salary for the period: a whole one is the full salary, the short one after a change is its share of it
  f := 'public.salary_month_paise(uuid,date)';
  perform pg_temp.swap(f, last_day, ends);
  perform pg_temp.swap(f, first_day, starts);
  perform pg_temp.swap(f, '/ (m1 - m0 + 1) into total', '/ (select q.full_days from public.pay_period_at(p_month) q) into total');
  -- the lines
  f := 'public.salary_lines_for(date)';
  perform pg_temp.swap(f, last_day, ends, 2);
  perform pg_temp.swap(f, first_day, starts);
  perform pg_temp.swap(f, 'then (m1 - m0 + 1) else', 'then (select q.full_days from public.pay_period_at(p_month) q) else');
  -- what a manager may open
  f := 'public.salary_draft(date)';
  perform pg_temp.swap(f, too_far, starts || $q$ > today
     or p_month < today - interval '25 months'$q$);
  f := 'public.salary_by_day(uuid,date)';
  perform pg_temp.swap(f, first_day, starts);
  perform pg_temp.swap(f, too_far_one_line, $q$m0 > today or p_month < today - interval '25 months'$q$);
  -- the Excel statement
  f := 'public.monthly_statement(date)';
  perform pg_temp.swap(f, too_far, starts || $q$ > today
     or p_month < today - interval '25 months'$q$);
  perform pg_temp.swap(f, last_day, ends);
  perform pg_temp.swap(f, first_day, starts);
  -- closing: once its last day is over
  f := 'public.finalise_salary_month(date)';
  perform pg_temp.swap(f, first_day, starts);
  perform pg_temp.swap(f, $q$m0 >= date_trunc('month', today)::date$q$, ends || ' >= today');
  perform pg_temp.swap(f, 'A month can be finalised once it is over', 'A pay period can be finalised once it is over');
  perform pg_temp.swap(f, $q$m0 < date_trunc('month', today)::date - interval '24 months'$q$, $q$p_month < today - interval '25 months'$q$);
  perform pg_temp.swap(f, 'This month is already finalised', 'This pay period is already finalised');
  perform pg_temp.swap(f, 'Some penalties for this month', 'Some penalties for this pay period');
  perform pg_temp.swap(f, $q$between m0 and (m0 + interval '1 month - 1 day')::date$q$, 'between m0 and ' || ends);
  perform pg_temp.swap(f, 'salary_runs(month, finalised_by) values (m0, me)', 'salary_runs(month, period_end, finalised_by) values (m0, ' || ends || ', me)');
  perform pg_temp.swap(f, $q$to_char(m0, 'FMMonth YYYY')$q$, 'public.pay_period_label(r.month, r.period_end)');
  -- a new salary cannot start inside a closed period
  f := 'public.set_pay_rate(uuid,text,integer,date)';
  perform pg_temp.swap(f, 'select max(month) into last_final', 'select max(period_end) into last_final');
  perform pg_temp.swap(f, $q$p_from <= (last_final + interval '1 month - 1 day')::date$q$, 'p_from <= last_final');
  perform pg_temp.swap(f, 'or reopen that month.', 'or reopen that period.');
  perform pg_temp.swap(f, $q$to_char(last_final, 'FMMonth YYYY')$q$, $q$to_char(last_final, 'FMDD Mon YYYY')$q$);
end $patch$;

-- ---------- 3. changing the dates, and who is told ----------
alter table public.pay_settings add column notice_everyone boolean not null default false;
alter table public.pay_settings add column notice_test_person uuid references public.profiles(id);

-- Admin only: choose the day pay periods start on. p_from is the first day on the new dates, as the screen showed it, and is
-- one of two dates; anything else means the screen is out of date, and nothing is changed.
--  * the latest such day up to today: the change starts now. The period before it ends the day before. Refused when a
--    closed pay period has any of those days.
--  * the day after the running period ends: the running period keeps its dates. Choosing the present day again takes back a
--    change that has not started.
-- Returns the first period on the new dates, and how many people were told.
create function public.set_pay_cycle(p_start_day integer, p_from date)
returns table(period_start date, period_end date, full_days integer, told integer)
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  running record;
  nxt record;
  starts date;
  since date;
  at_once boolean;
  current_day integer;
  waiting public.pay_cycles;
  everyone boolean;
  test_person uuid;
  heading text;
  words text;
  stamp text := extract(epoch from clock_timestamp())::text;
  n integer;
begin
  if not (public.is_admin() and public.can_manage()) then raise exception 'Only the Admin can change the pay dates' using errcode = '42501'; end if;
  if p_start_day is null or p_start_day not between 1 and 31 then
    raise exception 'Choose a day from 1 to 31' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pay-cycle', 1));
  select * into running from public.pay_period_at(today);
  since := public.pay_day_in(today, p_start_day);
  if since > today then since := public.pay_day_in((date_trunc('month', today) - interval '1 month')::date, p_start_day); end if;
  at_once := p_from is not distinct from since;
  starts := case when at_once then since else running.period_end + 1 end;
  if p_from is distinct from starts then
    raise exception 'The running pay period has changed. Open this page again and check the dates.' using errcode = '55000';
  end if;
  select c.start_day into current_day from public.pay_cycles c where c.effective_from <= today order by c.effective_from desc limit 1;
  select * into waiting from public.pay_cycles c where c.effective_from > today order by c.effective_from limit 1;
  if p_start_day = (case when at_once then current_day else coalesce(waiting.start_day, current_day) end) then
    raise exception 'Pay periods already start on that day' using errcode = '55000';
  end if;
  if at_once and exists (select 1 from public.salary_runs r where r.status = 'final' and r.period_end >= starts) then
    raise exception 'A closed pay period has days from % on. Start with the next period instead.', to_char(starts, 'FMDD Mon YYYY') using errcode = '55000';
  end if;
  delete from public.pay_cycles where effective_from > today or (at_once and effective_from >= starts);
  if p_start_day <> current_day then
    insert into public.pay_cycles(effective_from, start_day, set_by) values (starts, p_start_day, me);
  end if;
  select * into nxt from public.pay_period_at(starts);

  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'pay.cycle', 'pay_settings', null, case when p_start_day = current_day
    then format('Took back the change of pay dates: pay periods still start on day %s', current_day)
    else format('Pay periods start on day %s from %s (before: day %s)', p_start_day, to_char(starts, 'FMDD Mon YYYY'), current_day) end);

  heading := case when p_start_day = current_day then 'Pay dates stay as they are' when at_once then 'Pay dates have changed' else 'Pay dates change from ' || to_char(starts, 'FMDD Mon') end;
  words := case when at_once then format('Pay now runs from %s to %s. The period before it ended on %s.', to_char(nxt.period_start, 'FMDD Mon'),
                  to_char(nxt.period_end, 'FMDD Mon YYYY'), to_char(starts - 1, 'FMDD Mon'))
           else format(case when p_start_day = current_day then 'The change you were told about will not happen. After %s comes %s to %s.'
                       else 'The present pay period still ends on %s. The next one is %s to %s.' end,
                  to_char(running.period_end, 'FMDD Mon'), to_char(nxt.period_start, 'FMDD Mon'), to_char(nxt.period_end, 'FMDD Mon YYYY')) end;
  select s.notice_everyone, s.notice_test_person into everyone, test_person from public.pay_settings s where s.id;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select p.id, heading, words, 'pay_period', null, 'paycycle:' || stamp || ':' || p.id
    from public.profiles p
   where p.is_active and p.id <> me and (everyone or (p.id = test_person and p.role = 'employee'));
  get diagnostics n = row_count;
  return query select nxt.period_start, nxt.period_end, nxt.full_days, n;
end $$;
revoke all on function public.set_pay_cycle(integer, date) from public, anon;
grant execute on function public.set_pay_cycle(integer, date) to authenticated;

-- Admin only: whether a change of pay dates is told to everyone, or only to one test person (nobody, if none is chosen).
create function public.set_pay_notice(p_everyone boolean, p_test_person uuid) returns public.pay_settings
language plpgsql security definer set search_path = '' as
$$
declare s public.pay_settings;
begin
  if not (public.is_admin() and public.can_manage()) then raise exception 'Only the Admin can change who is told' using errcode = '42501'; end if;
  if p_everyone is null then raise exception 'Choose who is told' using errcode = '22023'; end if;
  if p_test_person is not null and not exists (select 1 from public.profiles where id = p_test_person and role = 'employee' and is_active) then
    raise exception 'Employee not found or inactive' using errcode = 'P0002';
  end if;
  update public.pay_settings set notice_everyone = p_everyone, notice_test_person = p_test_person,
         updated_by = public.current_profile_id(), updated_at = now() where id returning * into s;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (public.current_profile_id(), 'pay.notice', 'pay_settings', null, 'Changes of pay dates are told to ' || case when p_everyone then 'everyone'
    else coalesce((select full_name from public.profiles where id = p_test_person) || ' only', 'nobody') end);
  return s;
end $$;
revoke all on function public.set_pay_notice(boolean, uuid) from public, anon;
grant execute on function public.set_pay_notice(boolean, uuid) to authenticated;
