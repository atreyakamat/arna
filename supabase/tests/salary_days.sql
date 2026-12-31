-- 0082 (owner, 31 Dec 2026): salary day by day, penalties only by signature, hours per person per day. Rolled back.
-- Last month, so the results do not depend on today. Emp One works every day of the week, 09:00-18:00.
\ir fixtures.sql

set local session_replication_role = replica;
delete from public.attendance_events where id is not null;
delete from public.employee_schedules where employee_id is not null;
delete from public.schedule_overrides where employee_id is not null;
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
  select e, w, '00000000-0000-0000-0000-0000000000d1', '2020-01-01'
    from generate_series(0, 6) w, unnest(array['00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b4']::uuid[]) e;
update public.profiles set created_at = now() - interval '400 days' where created_at is not null;
set local session_replication_role = origin;

create temp table m as select (date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '1 month')::date m0;
alter table m add dim int; update m set dim = extract(day from m0 + interval '1 month - 1 day') where dim is null;
grant select on m to authenticated, anon;
create function test.d(n int) returns date language sql stable as $$ select m0 + n - 1 from m $$;
create function test.punch(emp int, n int, t time, kind text, verif text default 'verified', why text default null) returns void language sql as $$
  insert into public.attendance_events(employee_id, workplace_id, event_type, verification, occurred_at, ist_date, exception_reason)
  values (('00000000-0000-0000-0000-0000000000b' || emp)::uuid, '00000000-0000-0000-0000-0000000000c1', kind::public.attendance_event_type,
          verif::public.attendance_verification, (test.d(n) + t) at time zone 'Asia/Kolkata', test.d(n), why) $$;
-- one person's day, one person's line
create function test.day(emp int, n int) returns record language sql stable as $$
  select r from public.salary_day_rows(('00000000-0000-0000-0000-0000000000b' || emp)::uuid, (select m0 from m)) r where r.work_date = test.d(n) $$;
create function test.kind(emp int, n int) returns text language sql stable as $$
  select r.kind from public.salary_day_rows(('00000000-0000-0000-0000-0000000000b' || emp)::uuid, (select m0 from m)) r where r.work_date = test.d(n) $$;
create function test.change(emp int, n int) returns bigint language sql stable as $$
  select r.change_paise from public.salary_day_rows(('00000000-0000-0000-0000-0000000000b' || emp)::uuid, (select m0 from m)) r where r.work_date = test.d(n) $$;
-- the line equals the sum of its days, whatever the case
create function test.adds_up(emp int) returns boolean language sql stable as $$
  select l.total_paise = case when l.basis = 'monthly' then l.base_paise + l.deduction_paise else 0 end
                         + (select sum(r.change_paise) from public.salary_day_rows(l.employee_id, (select m0 from m)) r) + l.incentive_paise - l.penalty_paise
    from public.salary_lines_for((select m0 from m)) l where l.employee_id = ('00000000-0000-0000-0000-0000000000b' || emp)::uuid $$;

-- Emp One: came in on days 1-20 (day 7 is a weekly off, day 8 an off day worked), leave on 21 (paid) and 22 (unpaid), absent after
insert into public.schedule_overrides(employee_id, override_date, is_off) values
  ('00000000-0000-0000-0000-0000000000b3', test.d(7), true), ('00000000-0000-0000-0000-0000000000b3', test.d(8), true);
insert into public.leave_requests(id, employee_id, start_date, end_date, reason, status, leave_type) values
  ('00000000-0000-0000-0000-00000000f001', '00000000-0000-0000-0000-0000000000b3', test.d(21), test.d(22), 'Family', 'approved', 'casual');
insert into public.schedule_overrides(employee_id, override_date, is_off, leave_request_id, leave_paid) values
  ('00000000-0000-0000-0000-0000000000b3', test.d(21), true, '00000000-0000-0000-0000-00000000f001', true),
  ('00000000-0000-0000-0000-0000000000b3', test.d(22), true, '00000000-0000-0000-0000-00000000f001', false);
select test.punch(3, n, '09:00', 'check_in'), test.punch(3, n, '18:00', 'check_out') from generate_series(1, 20) n where n <> 7;

-- ================= S. salary by day =================
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select public.set_pay_rate('00000000-0000-0000-0000-0000000000b3', 'monthly', 3000000, (select m0 from m));
select test.logout();
select test.check('S1 every day of the month has a row', (select count(*) = (select dim from m) from public.salary_day_rows('00000000-0000-0000-0000-0000000000b3', (select m0 from m))));
select test.check('S2 each day says what it was',
  array[test.kind(3, 1), test.kind(3, 7), test.kind(3, 8), test.kind(3, 21), test.kind(3, 22), test.kind(3, 23)]
  = array['worked', 'day_off', 'worked_off', 'paid_leave', 'unpaid_leave', 'absent']);
select test.check('S3 30,000 / 30: a worked day, a day off and paid leave take nothing, unpaid leave and absence take 1,000 each',
  array[test.change(3, 1), test.change(3, 7), test.change(3, 21), test.change(3, 22), test.change(3, 23)] = array[0, 0, 0, -100000, -100000]::bigint[]);
select test.check('S4 the month: salary less one unpaid leave day and every absent day',
  (select base_paise = 3000000 - 100000 * ((select dim from m) - 21) and unpaid_days = (select dim from m) - 21 and paid_leave_days = 1 and unpaid_leave_days = 1
     and absent_days = (select dim from m) - 22 from public.salary_lines_for((select m0 from m)) where employee_id = '00000000-0000-0000-0000-0000000000b3'));
select test.check('S5 the days add up to the total', test.adds_up(3));
-- the other setting: the days in the month. An amount that does not divide evenly still adds up to the paisa
update public.pay_settings set salary_day_basis = 0 where id;
update public.pay_rates set amount_paise = 2999999 where basis = 'monthly';
select test.check('S6 salary / days in the month: a day is worth salary / that month''s days',
  (select bool_and(day_paise = round(2999999.0 / (select dim from m))) from public.salary_day_rows('00000000-0000-0000-0000-0000000000b3', (select m0 from m))));
select test.check('S7 ...uneven paise are shared out and the days still add up', test.adds_up(3)
  and (select deduction_paise = round(2999999.0 * unpaid_days / (select dim from m)) from public.salary_lines_for((select m0 from m)) where employee_id = '00000000-0000-0000-0000-0000000000b3'));
-- absent all month: nothing is paid and nothing is owed
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select public.set_pay_rate('00000000-0000-0000-0000-0000000000b4', 'monthly', 3000000, (select m0 from m));
select test.logout();
select test.check('S8 absent every day of the month, by the days in the month: exactly 0', test.adds_up(4)
  and (select base_paise = 0 and total_paise = 0 from public.salary_lines_for((select m0 from m)) where employee_id = '00000000-0000-0000-0000-0000000000b4'));
update public.pay_settings set salary_day_basis = 26 where id;
select test.check('S9 with 26 days the deduction stops at the salary, never below 0', test.adds_up(4)
  and (select base_paise = 0 and total_paise = 0 from public.salary_lines_for((select m0 from m)) where employee_id = '00000000-0000-0000-0000-0000000000b4'));
update public.pay_settings set salary_day_basis = 30 where id;
update public.pay_rates set amount_paise = 3000000 where basis = 'monthly';
-- joining inside the month
insert into public.employee_details(employee_id, joined_on) values ('00000000-0000-0000-0000-0000000000b3', test.d(11))
  on conflict (employee_id) do update set joined_on = excluded.joined_on;
select test.check('S10 days before the date of joining are marked and unpaid', test.kind(3, 10) = 'before_start' and test.kind(3, 11) = 'worked'
  and test.change(3, 10) = -100000 and test.adds_up(3));
-- account made after joining: the days before it are not held against the person
update public.employee_details set joined_on = test.d(1) - 200 where employee_id = '00000000-0000-0000-0000-0000000000b4';
update public.profiles set created_at = (test.d(15) + time '10:00') at time zone 'Asia/Kolkata' where id = '00000000-0000-0000-0000-0000000000b4';
select test.check('S11 an old employee added to the app mid-month: earlier days are paid, not absent', test.kind(4, 14) = 'not_tracked' and test.change(4, 14) = 0
  and test.kind(4, 15) = 'absent' and test.adds_up(4));
update public.employee_details set joined_on = null where joined_on is not null;
update public.profiles set created_at = now() - interval '400 days' where id = '00000000-0000-0000-0000-0000000000b4';
-- a raise inside the month
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select public.set_pay_rate('00000000-0000-0000-0000-0000000000b3', 'monthly', 6000000, test.d(16));
select test.logout();
select test.check('S12 a raise from the 16th pays each part of the month at its own salary, and absence after it at the new day rate',
  (select base_paise + deduction_paise = round((3000000.0 * 15 + 6000000.0 * ((select dim from m) - 15)) / (select dim from m)) and rate_changes = 1
     from public.salary_lines_for((select m0 from m)) where employee_id = '00000000-0000-0000-0000-0000000000b3')
  and test.change(3, 23) = -200000 and test.adds_up(3));
delete from public.pay_rates where effective_from = test.d(16);
-- by the hour
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select public.set_pay_rate('00000000-0000-0000-0000-0000000000b4', 'hourly', 10001, (select m0 from m));
select test.logout();
select test.punch(4, 2, '09:00', 'check_in'), test.punch(4, 2, '09:20', 'check_out'), test.punch(4, 3, '09:00', 'check_in'), test.punch(4, 3, '09:20', 'check_out');
select test.check('S13 paid by the hour: each day adds its hours, and thirds of a rupee still add up', test.adds_up(4)
  and (select base_paise = round(10001 * 40 / 60.0) from public.salary_lines_for((select m0 from m)) where employee_id = '00000000-0000-0000-0000-0000000000b4')
  and test.change(4, 4) = 0 and test.change(4, 2) > 0);
select test.check('S14 this month: days still to come are marked and take nothing',
  (select bool_and(kind = 'upcoming' and change_paise = 0) is not false from public.salary_day_rows('00000000-0000-0000-0000-0000000000b3', (now() at time zone 'Asia/Kolkata')::date)
    where work_date > (now() at time zone 'Asia/Kolkata')::date)
  and (select kind = 'today' and change_paise = 0 from public.salary_day_rows('00000000-0000-0000-0000-0000000000b3', (now() at time zone 'Asia/Kolkata')::date)
        where work_date = (now() at time zone 'Asia/Kolkata')::date));

create function test.line() returns public.salary_lines language sql stable security definer as $$
  select null::uuid, null::date, l.* from public.salary_lines_for((select m0 from m)) l where l.employee_id = '00000000-0000-0000-0000-0000000000b3' $$;

create temp table pen(k text primary key, id uuid); grant all on pen to authenticated;
create temp table frozen as select * from public.salary_day_rows(null, current_date) limit 0; grant all on frozen to authenticated;
-- who may look
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('S15 an employee cannot open the day-by-day salary, even their own', $$select * from public.salary_by_day('00000000-0000-0000-0000-0000000000b3', (select m0 from m))$$, '42501');
select test.fails('S16 ...nor the working behind it', $$select * from public.salary_day_rows('00000000-0000-0000-0000-0000000000b4', (select m0 from m))$$, '42501');
select test.logout();
select test.anon();
select test.fails('S17 a stranger cannot', $$select * from public.salary_by_day('00000000-0000-0000-0000-0000000000b3', (select m0 from m))$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal1');
select test.fails('S18 a Super User without the second step cannot', $$select * from public.salary_by_day('00000000-0000-0000-0000-0000000000b3', (select m0 from m))$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('S19 a Super User can', (select count(*) = (select dim from m) from public.salary_by_day('00000000-0000-0000-0000-0000000000b3', (select m0 from m))));
select test.fails('S20 a Super User has no salary to show', $$select * from public.salary_by_day('00000000-0000-0000-0000-0000000000b2', (select m0 from m))$$, 'P0002');
select test.fails('S21 not a month to come', $$select * from public.salary_by_day('00000000-0000-0000-0000-0000000000b3', current_date + 62)$$, '22023');

-- ================= P. penalties need a signature =================
insert into pen select k, (public.raise_pay_adjustment('00000000-0000-0000-0000-0000000000b3', 'penalty', test.d(n), why, null, null, paise)).id
  from (values ('one', 3, 'Shop opened late', 20000), ('two', 4, 'Till left open', 30000), ('three', 5, 'Keys lost', 40000)) v(k, n, why, paise);
select test.check('P1 three penalties raised: none comes off', (test.line()).penalty_paise = 0 and (test.line()).pending_penalties = 3);
select test.fails('P2 a manager cannot sign for the employee', $$select public.sign_penalty((select id from pen where k = 'one'), 'Emp One', 20000, test.d(3), 'Shop opened late')$$, 'P0002');
select test.fails('P3 a manager cannot write a signature', $$insert into public.penalty_signatures(adjustment_id, employee_id, signed_name, amount_paise, work_date, reason, statement)
  values ((select id from pen where k = 'one'), '00000000-0000-0000-0000-0000000000b3', 'Emp One', 20000, test.d(3), 'x', 'x')$$, '42501');
select test.fails('P4 ...nor set the status', $$update public.pay_adjustments set status = 'accepted'$$, '42501');
select test.logout();
select test.fails('P5 even the database owner cannot mark it accepted without a signature', $$update public.pay_adjustments set status = 'accepted' where id = (select id from pen where k = 'one')$$, '42501');
select test.fails('P6 ...nor "upheld"', $$update public.pay_adjustments set status = 'upheld' where id = (select id from pen where k = 'one')$$, '42501');
select test.fails('P7 ...nor change the amount after it was sent', $$update public.pay_adjustments set amount_paise = 90000 where id = (select id from pen where k = 'one')$$, '42501');

select test.login('00000000-0000-0000-0000-0000000000a4');
select test.fails('P8 a colleague cannot sign it', $$select public.sign_penalty((select id from pen where k = 'one'), 'Emp Two', 20000, test.d(3), 'Shop opened late')$$, 'P0002');
select test.logout();
select test.anon();
select test.fails('P9 nor a stranger', $$select public.sign_penalty('00000000-0000-0000-0000-0000000000b3', 'Emp One', 20000, '2026-01-01', 'Shop opened late')$$, '42501');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('P10 no name, no signature', $$select public.sign_penalty((select id from pen where k = 'one'), '  ', 20000, test.d(3), 'Shop opened late')$$, '22023');
select test.fails('P11 somebody else''s name is refused', $$select public.sign_penalty((select id from pen where k = 'one'), 'Emp Two', 20000, test.d(3), 'Shop opened late')$$, '22023');
select test.fails('P12 a different amount from the one sent is refused', $$select public.sign_penalty((select id from pen where k = 'one'), 'Emp One', 10000, test.d(3), 'Shop opened late')$$, '22023');
select test.fails('P13 ...a different day', $$select public.sign_penalty((select id from pen where k = 'one'), 'Emp One', 20000, test.d(4), 'Shop opened late')$$, '22023');
select test.fails('P14 ...a different reason', $$select public.sign_penalty((select id from pen where k = 'one'), 'Emp One', 20000, test.d(3), 'Something else')$$, '22023');
select test.fails('P15 ...or nothing shown at all', $$select public.sign_penalty((select id from pen where k = 'one'), 'Emp One', null, null, null)$$, '22023');
select test.fails('P16 Accept in an older app is not a signature', $$select public.respond_penalty((select id from pen where k = 'one'), true, null)$$, '55000');
select test.check('P17 ...and it still waits', (select status = 'pending' from public.pay_adjustments where id = (select id from pen where k = 'one')));
select test.check('P18 signed with their own name (capitals and spaces do not matter)',
  (select status = 'accepted' and responded_at is not null from public.sign_penalty((select id from pen where k = 'one'), ' emp   ONE ', 20000, test.d(3), 'Shop opened late')));
select test.check('P19 the signature keeps who, when, how much, which day and why',
  (select employee_id = '00000000-0000-0000-0000-0000000000b3' and signed_name = 'emp ONE' and amount_paise = 20000 and work_date = test.d(3)
          and reason = 'Shop opened late' and signed_at = now() and statement like 'I agree to this penalty of ₹200.00 for %: "Shop opened late". It will be taken from my % salary.'
     from public.penalty_signatures where adjustment_id = (select id from pen where k = 'one')));
select test.fails('P20 signing twice is refused', $$select public.sign_penalty((select id from pen where k = 'one'), 'Emp One', 20000, test.d(3), 'Shop opened late')$$, '55000');
select test.fails('P21 a signed penalty cannot be refused afterwards', $$select public.respond_penalty((select id from pen where k = 'one'), false, 'Changed my mind')$$, '55000');
select test.fails('P22 the employee cannot change the signature', $$update public.penalty_signatures set amount_paise = 1$$, '42501');
select test.check('P23 only the signed one comes off', (test.line()).penalty_paise = 20000 and (test.line()).penalties = 1 and (test.line()).pending_penalties = 2);
select test.check('P24 refused with a reason', (select status = 'disputed' from public.respond_penalty((select id from pen where k = 'two'), false, 'I closed it at six')));
select test.fails('P25 a refused one is not signed by accident', $$select public.sign_penalty((select id from pen where k = 'two'), 'Emp One', 30000, test.d(4), 'Till left open')$$, '55000');
select test.logout();
select test.fails('P26 not even the database owner can rewrite a signature', $$update public.penalty_signatures set amount_paise = 1$$);
select test.fails('P27 ...or delete it', $$delete from public.penalty_signatures$$);
select test.check('P27b the words signed are the ones the phone shows (same text in salary.test.ts)',
  public.penalty_statement(1234550, '2026-12-05', 'Shop "A" opened late') = 'I agree to this penalty of ₹12345.50 for 5 Dec 2026: "Shop "A" opened late". It will be taken from my December 2026 salary.');
select test.check('P28 a refused penalty never comes off', (test.line()).penalty_paise = 20000);

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('P29 "uphold" only puts it to the person again', (select status = 'pending' from public.decide_penalty_dispute((select id from pen where k = 'two'), true, 'The camera shows seven')));
select test.check('P30 ...and still nothing comes off', (test.line()).penalty_paise = 20000 and (test.line()).pending_penalties = 2);
select test.fails('P31 the month cannot be closed while a penalty is unsigned', $$select public.finalise_salary_month((select m0 from m))$$, '55000');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('P32 the person sees the manager''s note', (select decision_note = 'The camera shows seven' from public.pay_adjustments where id = (select id from pen where k = 'two')));
select test.check('P33 they can refuse a second time', (select status = 'disputed' from public.respond_penalty((select id from pen where k = 'two'), false, 'That was not me')));
select test.logout();
select test.check('P34 managers hear about the second refusal too',
  (select count(*) = 2 from public.notifications where kind = 'pay_dispute' and entity_id = (select id from pen where k = 'two') and recipient_id = '00000000-0000-0000-0000-0000000000b1'));
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('P35 a manager cancels it', (select status = 'cancelled' from public.cancel_pay_adjustment((select id from pen where k = 'two'), 'Could not be shown')));
select public.raise_pay_adjustment('00000000-0000-0000-0000-0000000000b3', 'incentive', test.d(6), 'Stock count', null, null, 50000);
select test.logout();
select test.check('P36 an incentive counts at once, with no signature', (test.line()).incentive_paise = 50000);
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('P37 a cancelled penalty cannot be signed', $$select public.sign_penalty((select id from pen where k = 'two'), 'Emp One', 30000, test.d(4), 'Till left open')$$, '55000');
select test.check('P38 after being asked again and agreeing, it is their signature that counts it',
  (select status = 'accepted' from public.sign_penalty((select id from pen where k = 'three'), 'Emp One', 40000, test.d(5), 'Keys lost')));
select test.check('P39 the employee sees their own signatures', (select count(*) = 2 from public.penalty_signatures));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a4');
select test.check('P40 a colleague sees none', (select count(*) = 0 from public.penalty_signatures));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('P41 managers see them', (select count(*) = 2 from public.penalty_signatures));
select test.check('P42 a signed penalty can still be dropped in the person''s favour', (select status = 'cancelled' from public.cancel_pay_adjustment((select id from pen where k = 'three'), 'Keys were found')));
select test.check('P43 ...it no longer comes off, and the signature stays on record', (test.line()).penalty_paise = 20000 and (select count(*) = 2 from public.penalty_signatures));

-- ================= F. closing the month freezes its days =================
select public.finalise_salary_month((select m0 from m));
insert into frozen select * from public.salary_by_day('00000000-0000-0000-0000-0000000000b3', (select m0 from m));
select test.check('F1 the frozen days add up to the frozen total',
  (select l.total_paise = l.base_paise + l.deduction_paise + (select sum(change_paise) from frozen) + l.incentive_paise - l.penalty_paise
     from public.salary_lines l where l.employee_id = '00000000-0000-0000-0000-0000000000b3') and (select count(*) = (select dim from m) from frozen));
select test.logout();
select test.punch(3, 23, '09:00', 'check_in', 'manual_correction'), test.punch(3, 23, '18:00', 'check_out', 'manual_correction');
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('F2 a later correction does not move a closed month',
  (select kind = 'absent' and change_paise = -100000 from public.salary_by_day('00000000-0000-0000-0000-0000000000b3', (select m0 from m)) where work_date = test.d(23)));
select public.reopen_salary_month((select m0 from m), 'Correction for the 23rd');
select test.check('F3 reopened, the correction counts',
  (select kind = 'worked' and change_paise = 0 from public.salary_by_day('00000000-0000-0000-0000-0000000000b3', (select m0 from m)) where work_date = test.d(23)));
select test.fails('F4 frozen days cannot be changed', $$update public.salary_days set change_paise = 0$$, '42501');
select test.logout();
select test.fails('F5 ...not even by the database owner', $$update public.salary_days set change_paise = 0$$);
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('F6 an employee cannot read them', (select count(*) = 0 from public.salary_days));
select test.logout();

-- ================= H. hours per person per day =================
create function test.hours(emp int, n int) returns table(worked_minutes int, auto_out boolean, open_session boolean, open_since timestamptz, late_in boolean, last_out timestamptz)
  language sql stable as $$ select a.worked_minutes, a.auto_out, a.open_session, a.open_since, a.late_in, a.last_out
    from public.attendance_days(('00000000-0000-0000-0000-0000000000b' || emp)::uuid, test.d(n), test.d(n)) a $$;
insert into public.employee_details(employee_id, schedule_mode) values ('00000000-0000-0000-0000-0000000000b4', 'fixed') on conflict (employee_id) do update set schedule_mode = 'fixed';
-- came in early at 08:00, forgot to check out, touched nothing: counted to the end of the shift, not to the 20:00 close
select test.punch(4, 10, '08:00', 'check_in');
select public.auto_check_out((test.d(10) + time '19:59') at time zone 'Asia/Kolkata');
select test.check('H1 before the two hours are up the day stays open and counts nothing', (select open_session and worked_minutes = 0 and not auto_out
  and open_since = (test.d(10) + time '08:00') at time zone 'Asia/Kolkata' from test.hours(4, 10)));
select public.auto_check_out((test.d(10) + time '20:00') at time zone 'Asia/Kolkata');
select test.check('H2 closed at 20:00 with nothing opened or ticked: 08:00 to 18:00 is 10 hours, marked automatic',
  (select worked_minutes = 600 and auto_out and not open_session and open_since is null and last_out = (test.d(10) + time '18:00') at time zone 'Asia/Kolkata' from test.hours(4, 10)));
-- two sessions, the second forgotten
select test.punch(4, 11, '09:00', 'check_in'), test.punch(4, 11, '12:00', 'check_out'), test.punch(4, 11, '14:00', 'check_in');
select public.auto_check_out((test.d(11) + time '21:00') at time zone 'Asia/Kolkata');
select test.check('H3 several sessions add up, the forgotten one to shift end: 3 h + 4 h', (select worked_minutes = 420 and auto_out from test.hours(4, 11)));
-- ticked a task at 19:10
insert into public.checklist_items(id, title, recurrence_rule) values ('00000000-0000-0000-0000-00000000f101', 'Close', '{"kind":"daily"}');
insert into public.checklist_assignments(id, item_id, employee_id, starts_on) values ('00000000-0000-0000-0000-00000000f102', '00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-0000000000b4', test.d(1));
insert into public.checklist_occurrences(assignment_id, item_id, employee_id, scheduled_date, title_snapshot, required_snapshot, status, completed_at)
values ('00000000-0000-0000-0000-00000000f102', '00000000-0000-0000-0000-00000000f101', '00000000-0000-0000-0000-0000000000b4', test.d(12), 'Close', false, 'completed',
        (test.d(12) + time '19:10') at time zone 'Asia/Kolkata');
select test.punch(4, 12, '09:00', 'check_in');
select public.auto_check_out((test.d(12) + time '20:00') at time zone 'Asia/Kolkata');
select test.check('H4 a task ticked at 19:10 after the shift: counted to 19:10', (select worked_minutes = 610 and auto_out from test.hours(4, 12)));
-- a correction over the automatic check-out
select test.punch(4, 10, '19:00', 'check_out', 'manual_correction');
select test.check('H5 an approved correction replaces the automatic time and the mark', (select worked_minutes = 660 and not auto_out from test.hours(4, 10)));
select test.check('H6 an ordinary check-out is not marked automatic', (select not auto_out and worked_minutes = 540 from test.hours(3, 1)));
-- the first check-in ever
select test.punch(4, 14, '10:30', 'check_in', 'verified', 'New to the job (automatic)'), test.punch(4, 14, '18:00', 'check_out');
select test.check('H8 a first-ever check-in at 10:30 is not late on the day either', (select not late_in from test.hours(4, 14)));
select test.punch(4, 16, '10:30', 'check_in'), test.punch(4, 16, '18:00', 'check_out');
select test.check('H9 ...anybody else at 10:30 is', (select late_in from test.hours(4, 16)));

-- flexible hours: no shift to close against
set local session_replication_role = replica;
delete from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b4';
set local session_replication_role = origin;
update public.employee_details set schedule_mode = 'flexible' where employee_id = '00000000-0000-0000-0000-0000000000b4';
select test.punch(4, 17, '09:00', 'check_in');
select public.auto_check_out((test.d(17) + time '23:59') at time zone 'Asia/Kolkata');
select test.check('H7 flexible hours, no check-out: stays open and counts 0 until a manager corrects it', (select open_session and worked_minutes = 0 and not auto_out from test.hours(4, 17)));
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('H10 managers get everybody''s hours for a day in one call',
  (select count(*) = 3 and max(worked_minutes) filter (where full_name = 'Emp Two') = 660 and max(worked_minutes) filter (where full_name = 'Emp One') = 540
     from public.team_hours(test.d(10), test.d(10))));
select test.check('H11 ...or for a month', (select count(*) = 3 * (select dim from m) from public.team_hours((select m0 from m), test.d((select dim from m)))));
select test.fails('H12 at most 31 days', $$select * from public.team_hours((select m0 from m) - 1, (select m0 from m) + 40)$$, '22023');
select test.fails('H13 the last day cannot be before the first', $$select * from public.team_hours(test.d(5), test.d(4))$$, '22023');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('H14 an employee cannot', $$select * from public.team_hours(test.d(1), test.d(1))$$, '42501');
select test.logout();
select test.anon();
select test.fails('H15 nor a stranger', $$select * from public.team_hours('2026-12-01', '2026-12-01')$$, '42501');
select test.logout();
rollback;
