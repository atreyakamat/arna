-- 0062: bad input and cheating attempts found by the hard test round (25 Dec 2026). Rolled back. Run by scripts/db.sh test.
\ir fixtures.sql
set local session_replication_role = replica;
delete from public.attendance_events;
set local session_replication_role = origin;
update auth.users set email = '919000000003@phone.arna.internal' where id = '00000000-0000-0000-0000-0000000000a3';

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('X1 a position 50 km uncertain is saved and flagged',
  (select review_required and exception_reason like '%too rough%'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5001, 73.8001, 50000, null, 'abuse-0001')));
select test.check('X2 a repeat of the same check-in returns it',
  (select event_type = 'check_in'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5001, 73.8001, 50000, null, 'abuse-0001')));
select test.check('X3 check-out sent with the check-in''s key really checks out',
  (select event_type = 'check_out' and exception_reason = 'Very short session (automatic)'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.5002, 73.8002, 12, null, 'abuse-0001')));
select test.check('X4 and repeating that check-out adds nothing',
  (select event_type = 'check_out'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.5002, 73.8002, 12, null, 'abuse-0001')));
select test.logout();
select test.check('X5 one check-in and one check-out exist',
  (select count(*) = 2 from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b3'));
select test.fails('X6 a sign-in ID cannot be changed',
  $$update auth.users set email = '919999999999@phone.arna.internal' where id = '00000000-0000-0000-0000-0000000000a3'$$, '42501');

select test.login('00000000-0000-0000-0000-0000000000a4');
select test.fails('X7 a position that is not a number is refused',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 'NaN', 73.9, 5, null, 'abuse-0002')$$, '22023');
select test.fails('X8 an infinite accuracy is refused',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.6, 73.9, 'Infinity', null, 'abuse-0003')$$, '22023');
select test.fails('X9 attendance cannot be written directly',
  $$insert into public.attendance_events(employee_id, event_type, occurred_at, ist_date, verification, idempotency_key)
    values ('00000000-0000-0000-0000-0000000000b4', 'check_in', now(), current_date, 'verified', 'direct-0001')$$, '42501');
select test.check('X10 nobody else''s attendance is visible',
  (select count(*) = 0 from public.attendance_events where employee_id <> '00000000-0000-0000-0000-0000000000b4'));
select test.check('X11 an ordinary 30 m reading is not flagged for being rough',
  (select coalesce(exception_reason, '') not like '%too rough%'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.6001, 73.9001, 30, null, 'abuse-0004')));
select test.logout();

\echo 'ALL ABUSE TESTS PASSED'
rollback;
