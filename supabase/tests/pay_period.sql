-- 0085 (owner, 2 Jan 2027): pay periods with their own dates, changed from the next period on, told to a test person only.
-- Rolled back. Emp One works every day of the week, 09:00-18:00; the period tested is the last finished one.
\ir fixtures.sql

-- ================= A. which period a day is in =================
select test.check('A1 before anybody changes it, pay runs by calendar month',
  (select bool_and(q.period_start = date_trunc('month', g)::date and q.period_end = (date_trunc('month', g) + interval '1 month')::date - 1
                   and q.full_days = q.period_end - q.period_start + 1)
     from generate_series('2024-01-01'::date, '2029-12-31'::date, interval '1 day') g cross join lateral public.pay_period_at(g::date) q));
update public.pay_cycles set start_day = 15 where effective_from = '2000-01-01';
select test.check('A2 from the 15th: 15 Dec to 14 Jan, 31 days',
  (select (period_start, period_end, full_days) = ('2026-12-15'::date, '2027-01-14'::date, 31) from public.pay_period_at('2026-12-15'))
  and (select (period_start, period_end) = ('2026-12-15'::date, '2027-01-14'::date) from public.pay_period_at('2027-01-14'))
  and (select (period_start, period_end) = ('2026-11-15'::date, '2026-12-14'::date) from public.pay_period_at('2026-12-14')));
select test.check('A3 15 Feb to 14 Mar has 28 days, 29 in a leap year',
  (select full_days = 28 from public.pay_period_at('2027-03-01')) and (select full_days = 29 from public.pay_period_at('2028-03-01')));
create function test.tiles(d1 date, d2 date) returns boolean language sql stable as $$
  -- every day is inside its period, and the day after a period is the first day of the next: nothing twice, nothing missed
  select bool_and(g::date between q.period_start and q.period_end
                  and (select x.period_start from public.pay_period_at(q.period_end + 1) x) = q.period_end + 1
                  and (q.period_start = '2000-01-01' or (select x.period_end from public.pay_period_at(q.period_start - 1) x) = q.period_start - 1)
                  and q.period_end - q.period_start + 1 <= q.full_days)
    from generate_series(d1, d2, interval '1 day') g cross join lateral public.pay_period_at(g::date) q $$;
select test.check('A4 no day is in two periods or in none', test.tiles('2024-01-01', '2029-12-31'));
create function test.tiles_for(day int, e date, next_day int) returns boolean language plpgsql as $$
declare ok boolean;
begin
  delete from public.pay_cycles where effective_from > '2000-01-01';
  update public.pay_cycles set start_day = day where effective_from = '2000-01-01';
  insert into public.pay_cycles(effective_from, start_day) values (e, next_day);
  ok := test.tiles(e - 35, e + 62);
  delete from public.pay_cycles where effective_from > '2000-01-01';
  return ok;
end $$;
select test.check('A5 ...nor around a change, from any of these days to any other, over February of a leap year too',
  (select bool_and(test.tiles_for(a, make_date(2028, m, a), b)) from unnest(array[1, 2, 14, 15, 28]) a, unnest(array[1, 2, 14, 15, 28]) b, unnest(array[1, 2, 3, 12]) m where a <> b));
update public.pay_cycles set start_day = 15 where effective_from = '2000-01-01';
insert into public.pay_cycles(effective_from, start_day) values ('2027-01-15', 1);
select test.check('A6 from the 15th to the 1st: one short period, 15 to 31 Jan, out of 31 days; then February',
  (select (period_start, period_end, full_days) = ('2027-01-15'::date, '2027-01-31'::date, 31) from public.pay_period_at('2027-01-20'))
  and (select (period_start, period_end, full_days) = ('2027-02-01'::date, '2027-02-28'::date, 28) from public.pay_period_at('2027-02-10'))
  and (select (period_start, period_end, full_days) = ('2026-12-15'::date, '2027-01-14'::date, 31) from public.pay_period_at('2027-01-14')));
select test.check('A7 the names people read', public.pay_period_label('2026-12-15', '2027-01-14') = '15 Dec 2026 to 14 Jan 2027'
  and public.pay_period_label('2026-12-01', '2026-12-31') = 'December 2026' and public.pay_period_label('2027-01-15', '2027-01-31') = '15 Jan 2027 to 31 Jan 2027');
select test.fails('A8 day 32 is refused', $$insert into public.pay_cycles(effective_from, start_day) values ('2027-05-01', 32)$$);
delete from public.pay_cycles where effective_from > '2000-01-01';
create function test.every_day(d int) returns boolean language plpgsql as $$
begin
  update public.pay_cycles set start_day = d where effective_from = '2000-01-01';
  return test.tiles('2027-12-01', '2028-06-30') and (select q.period_start = make_date(2028, 3, d) from public.pay_period_at(make_date(2028, 3, d)) q);
end $$;
select test.check('A9 any day from 1 to 31 can start a period, and no day is missed or counted twice', (select bool_and(test.every_day(d)) from generate_series(1, 31) d));
select test.check('A10 from the 31st: a month without it starts on its last day',
  test.every_day(31) and (select (period_start, period_end) = ('2028-02-29'::date, '2028-03-30'::date) from public.pay_period_at('2028-03-10'))
  and (select (period_start, period_end) = ('2028-04-30'::date, '2028-05-30'::date) from public.pay_period_at('2028-04-30')));
update public.pay_cycles set start_day = 15 where effective_from = '2000-01-01';
delete from public.pay_cycles where effective_from > '2000-01-01';

-- ================= B. salary from the 15th to the 14th =================
set local session_replication_role = replica;
delete from public.attendance_events where id is not null;
delete from public.employee_schedules where employee_id is not null;
delete from public.schedule_overrides where employee_id is not null;
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
  select '00000000-0000-0000-0000-0000000000b3', w, '00000000-0000-0000-0000-0000000000d1', '2020-01-01' from generate_series(0, 6) w;
update public.profiles set created_at = now() - interval '400 days' where created_at is not null;
set local session_replication_role = origin;
-- p0 to p1: the last period that is over, from the 15th
create temp table t as
  select q.*, (now() at time zone 'Asia/Kolkata')::date as today
    from public.pay_period_at((select period_start - 1 from public.pay_period_at((now() at time zone 'Asia/Kolkata')::date))) q;
grant select on t to authenticated;
create function test.come(d date) returns void language sql as $$
  insert into public.attendance_events(employee_id, workplace_id, event_type, verification, occurred_at, ist_date)
  select '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000c1', k::public.attendance_event_type, 'verified', (d + h::time) at time zone 'Asia/Kolkata', d
    from (values ('check_in', '09:00'), ('check_out', '18:00')) v(k, h) $$;
-- in every day but two: the first day of the period and a day in the next calendar month
select test.come(g::date) from t, generate_series(period_start + 1, period_end, interval '1 day') g where g::date <> t.period_end - 2;
create function test.line() returns setof public.salary_lines language sql stable security definer as $$
  select null::uuid, null::date, l.* from public.salary_lines_for((select period_start from t)) l where l.employee_id = '00000000-0000-0000-0000-0000000000b3' $$;
grant execute on function test.line() to authenticated;
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select public.set_pay_rate('00000000-0000-0000-0000-0000000000b3', 'monthly', 3000000, (select period_start from t));
select test.check('B1 one row for each day, the first on the 15th and the last on the 14th',
  (select count(*) = (select full_days from t) and min(work_date) = (select period_start from t) and max(work_date) = (select period_end from t)
          and extract(day from min(work_date)) = 15 and extract(day from max(work_date)) = 14
     from public.salary_by_day('00000000-0000-0000-0000-0000000000b3', (select period_start from t))));
select test.check('B2 the salary less two days, each the salary / the days of the period',
  (select l.day_basis = t.full_days and l.absent_days = 2 and l.total_paise = 3000000 - round(3000000 * 2.0 / t.full_days) from test.line() l, t));
select test.check('B3 any day of the period opens the same one',
  (select count(distinct (d.total_paise, d.days_present)) = 1 from t, generate_series(period_start, period_end, interval '1 day') g
     cross join lateral public.salary_draft(g::date) d where d.employee_id = '00000000-0000-0000-0000-0000000000b3'));
select public.raise_pay_adjustment('00000000-0000-0000-0000-0000000000b3', 'incentive', (select period_end from t), 'Last day', null, null, 10000);
select public.raise_pay_adjustment('00000000-0000-0000-0000-0000000000b3', 'incentive', (select period_end + 1 from t), 'Next period', null, null, 70000);
select test.check('B4 an incentive on the 14th is in this period, one on the 15th in the next',
  (select incentive_paise = 10000 from test.line())
  and (select incentive_paise = 70000 from public.salary_draft((select period_end + 1 from t)) where employee_id = '00000000-0000-0000-0000-0000000000b3'));
select test.check('B5 the Excel statement has the same days',
  (select count(*) = (select full_days from t) and min(work_date) = (select period_start from t) and max(work_date) = (select period_end from t)
     from public.monthly_statement((select period_end from t)) where employee_id = '00000000-0000-0000-0000-0000000000b3'));
select test.fails('B7 a period still running cannot be closed', $$select public.finalise_salary_month((select today from t))$$, '22023');
select test.fails('B8 nor one that has not begun', $$select * from public.salary_draft((select period_end + 400 from t))$$, '22023');
select public.finalise_salary_month((select period_end - 1 from t));
select test.check('B9 closed by any of its days; its first and last day stay on record',
  (select month = (select period_start from t) and period_end = (select period_end from t) from public.salary_runs where status = 'final'));
select test.fails('B10 the 14th is locked', $$select public.raise_pay_adjustment('00000000-0000-0000-0000-0000000000b3', 'incentive', (select period_end from t), 'Too late', null, null, 10000)$$, '55000');
select test.fails('B11 so is the 15th a month before', $$select public.raise_pay_adjustment('00000000-0000-0000-0000-0000000000b3', 'incentive', (select period_start from t), 'Too late', null, null, 10000)$$, '55000');
select test.check('B12 the 15th after it is open',
  (select status = 'given' from public.raise_pay_adjustment('00000000-0000-0000-0000-0000000000b3', 'incentive', (select period_end + 1 from t), 'In time', null, null, 10000)));
select test.fails('B13 no new salary inside a closed period', $$select public.set_pay_rate('00000000-0000-0000-0000-0000000000b3', 'monthly', 4000000, (select period_end from t))$$, '55000');
select test.check('B14 ...only after it', (select effective_from = (select period_end + 1 from t) from public.set_pay_rate('00000000-0000-0000-0000-0000000000b3', 'monthly', 4000000, (select period_end + 1 from t))));
select test.fails('B15 closing twice is refused', $$select public.finalise_salary_month((select period_start from t))$$, '55000');

-- ================= C. changing the dates =================
select test.logout();
select test.check('B6 the words staff sign for a penalty still name the calendar month, not the pay dates',
  (select public.penalty_statement(20000, period_end, 'Late') = format('I agree to this penalty of ₹200.00 for %s: "Late". It will be taken from my %s salary.',
     to_char(period_end, 'FMDD Mon YYYY'), to_char(period_end, 'FMMonth YYYY')) from t));
update public.profiles set is_active = true where id = '00000000-0000-0000-0000-0000000000b4';
create function test.all_notices() returns bigint language sql stable security definer as $$ select count(*) from public.notifications $$;
grant execute on function test.all_notices() to authenticated;
create temp table n0 as select count(*) c from public.notifications; grant select on n0 to authenticated;
create temp table r as select period_start, period_end from public.pay_period_at((select today from t)); grant select on r to authenticated;
select test.login('00000000-0000-0000-0000-0000000000a3', 'aal2');
select test.fails('C1 an employee cannot change them', $$select * from public.set_pay_cycle(1, (select period_end + 1 from r))$$, '42501');
select test.fails('C2 nor choose who is told', $$select public.set_pay_notice(true, null)$$, '42501');
select test.fails('C3 an employee cannot see the dates', $$select * from public.pay_period((select today from t))$$, '42501');
select test.check('C3b ...nor read them from the table', (select count(*) = 0 from public.pay_cycles));
select test.fails('C4 ...and not write them', $$update public.pay_cycles set start_day = 3$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal1');
select test.fails('C5 the Admin without the second step cannot', $$select * from public.set_pay_cycle(1, (select period_end + 1 from r))$$, '42501');
select test.fails('C5b ...nor choose who is told', $$select public.set_pay_notice(true, null)$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.fails('C6 day 32 is refused', $$select * from public.set_pay_cycle(32, (select period_end + 1 from r))$$, '22023');
select test.fails('C7 the same day is refused', $$select * from public.set_pay_cycle(15, (select period_end + 1 from r))$$, '55000');
select test.fails('C8 a screen showing old dates is refused', $$select * from public.set_pay_cycle(1, (select period_start from r))$$, '55000');
select test.check('C9 to the 1st, from the next period; nobody is told while no test person is chosen',
  (select period_start = (select period_end + 1 from r) and told = 0 from public.set_pay_cycle(1, (select period_end + 1 from r))));
select test.check('C10 ...really nobody', test.all_notices() = (select c from n0));
select test.check('C11 the running period keeps its dates',
  (select (p.period_start, p.period_end) = (r.period_start, r.period_end) and p.next_from = r.period_end + 1 and p.next_start_day = 1 and p.start_day = 15
     from r, public.pay_period((select today from t)) p));
select test.check('C12 the one after it is short, and the next is a whole calendar month',
  (select a.period_end = (date_trunc('month', r.period_end) + interval '1 month')::date - 1 and extract(day from b.period_start) = 1 and b.period_end - b.period_start + 1 = b.full_days
     from r, public.pay_period(r.period_end + 1) a, public.pay_period(a.period_end + 1) b));
select test.check('C13 the closed period has not moved', (select period_end = (select period_end from t) from public.salary_runs where status = 'final'));
select test.check('C14 a second thought replaces it', (select told = 0 from public.set_pay_cycle(10, (select period_end + 1 from r))));
select test.check('C14b ...so only one change is waiting', (select next_start_day = 10 from public.pay_period((select today from t))) and (select count(*) = 2 from public.pay_cycles));
select test.check('C15 the present day again takes it back', (select told = 0 from public.set_pay_cycle(15, (select period_end + 1 from r))));
select test.check('C15b ...and nothing waits any more', (select count(*) = 1 from public.pay_cycles) and (select next_from is null from public.pay_period((select today from t))));

-- starting now: the latest such day up to today
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.fails('C16 a day inside a closed period cannot start now', $$select * from public.set_pay_cycle(14, (select period_start - 1 from r))$$, '55000')
  from t where extract(day from today) <> 14;
select test.check('C17 starting now: today''s day of the month starts a period today',
  (select c.period_start = x.today and c.told = 0 from public.set_pay_cycle((select extract(day from today)::int from t), (select today from t)) c, t x))
  from t where extract(day from today) <> 15;
select test.check('C18 ...the one before it ends yesterday, and nothing is waiting',
  (select p.period_end = x.today - 1 and p.next_from is null from t x, public.pay_period(x.today - 1) p)
  and (select p.period_start = x.today from t x, public.pay_period(x.today) p))
  from t where extract(day from today) <> 15;
select test.check('C19 the closed period has still not moved', (select period_end = (select period_end from t) from public.salary_runs where status = 'final'));
select test.logout();
delete from public.pay_cycles where effective_from > '2000-01-01';

-- ================= D. who is told =================
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.fails('D0 a Super User cannot change the dates', $$select * from public.set_pay_cycle(1, (select period_end + 1 from r))$$, '42501');
select test.check('D0b ...but can see them', (select period_start = (select period_start from r) from public.pay_period((select today from t))));
select test.fails('D1 a Super User cannot turn notices on for everyone', $$select public.set_pay_notice(true, null)$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.fails('D2 a manager is not a test person', $$select public.set_pay_notice(false, '00000000-0000-0000-0000-0000000000b2')$$, 'P0002');
select test.check('D3 the Admin picks the test person', (select not notice_everyone and notice_test_person = '00000000-0000-0000-0000-0000000000b4' from public.set_pay_notice(false, '00000000-0000-0000-0000-0000000000b4')));
select test.check('D4 a change is told to one person', (select told = 1 from public.set_pay_cycle(1, (select period_end + 1 from r))));
select test.logout();
select test.check('D5 ...the test person, and no one else at all',
  (select count(*) = 1 and bool_and(recipient_id = '00000000-0000-0000-0000-0000000000b4') from public.notifications where kind = 'pay_period')
  and test.all_notices() = (select c from n0) + 1);
select test.check('D6 in plain words with both dates', (select title like 'Pay dates change from %' and body like 'The present pay period still ends on %. The next one is % to %.' from public.notifications where kind = 'pay_period'));
update public.profiles set is_active = false where id = '00000000-0000-0000-0000-0000000000b4';
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('D7 a test person who has left is not told, and nobody is told instead', (select told = 0 from public.set_pay_cycle(15, (select period_end + 1 from r))));
select public.set_pay_notice(true, null);
select test.logout();
create temp table want as select count(*) c from public.profiles where is_active and id <> '00000000-0000-0000-0000-0000000000b1';
grant select on want to authenticated;
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('D8 once notices are on, every other active person is told', (select told = (select c from want) from public.set_pay_cycle(20, (select period_end + 1 from r))));
select test.logout();

-- ================= E. the short period is paid for its share =================
delete from public.pay_cycles where effective_from > '2000-01-01';
delete from public.pay_rates where employee_id = '00000000-0000-0000-0000-0000000000b3' and effective_from > (select period_start from t);
-- as if, two periods ago, the day had been changed from the 15th to the 1st: the last finished period from the 15th becomes short
insert into public.pay_cycles(effective_from, start_day) select period_start, 1 from t;
select test.check('E1 15th to the end of the month, a day worth the salary / the days of that month',
  (select q.period_end - q.period_start + 1 < q.full_days and q.full_days = extract(day from q.period_end)
      and public.salary_month_paise('00000000-0000-0000-0000-0000000000b3', q.period_start) = round(3000000.0 * (q.period_end - q.period_start + 1) / q.full_days)
     from t, public.pay_period_at(t.period_start) q));
select test.check('E2 absent the whole short period, nothing is paid and nothing is taken twice',
  (select bool_and(l.total_paise >= 0 and l.base_paise + l.deduction_paise = public.salary_month_paise(l.employee_id, t.period_start)) from t, public.salary_lines_for(t.period_start) l where l.basis = 'monthly'));
rollback;
