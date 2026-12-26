-- 0067 (owner, 26 Dec 2026): more than one check-in a day is allowed and flagged. Rolled back. Run by scripts/db.sh test.
\ir fixtures.sql

set local session_replication_role = replica;
delete from public.attendance_events;
set local session_replication_role = origin;
insert into public.employee_workplaces(employee_id, workplace_id)
  values ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000c1') on conflict do nothing;

create function test.tap(kind public.attendance_event_type, key text) returns public.attendance_events language sql as $$
  select public.record_attendance('00000000-0000-0000-0000-0000000000c1', kind, 'ok', 15.5 + random() / 100000, 73.8, 12, null, key) $$;

select test.login('00000000-0000-0000-0000-0000000000a3');
create temp table t1 as select * from test.tap('check_in', 'rep-0001-key');
create temp table t2 as select * from test.tap('check_out', 'rep-0002-key');
create temp table t3 as select * from test.tap('check_in', 'rep-0003-key');
create temp table t4 as select * from test.tap('check_out', 'rep-0004-key');
select test.check('M1 the first pair is not flagged as a repeat',
  (select coalesce(exception_reason, '') not like '%More than once%' from t1)
  and (select coalesce(exception_reason, '') not like '%More than once%' from t2));
select test.check('M2 a second check-in the same day is saved and flagged',
  (select review_required and exception_reason like '%More than once today (automatic)%' from t3));
select test.check('M3 so is the second check-out',
  (select review_required and exception_reason like '%More than once today (automatic)%' from t4));
select test.fails('M4 still no two check-ins in a row',
  $$select test.tap('check_in', 'rep-0005-key'), test.tap('check_in', 'rep-0006-key')$$, '23505');
select test.logout();

rollback;
