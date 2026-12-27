-- 0069 (owner, 27 Dec 2026): tasks need an open check-in, very short sessions are flagged, no unpaid break. Rolled back.
\ir fixtures.sql

set local session_replication_role = replica;
delete from public.attendance_events;
set local session_replication_role = origin;

create function test.tap(kind public.attendance_event_type, key text) returns public.attendance_events language sql as $$
  select public.record_attendance('00000000-0000-0000-0000-0000000000c1', kind, 'ok', 15.5 + random() / 100000, 73.8, 12, null, key) $$;

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select set_config('test.task', (select id::text from public.create_assigned_items('task', 'Water plants', null,
  array['00000000-0000-0000-0000-0000000000b3']::uuid[], null, false)), true);
select set_config('test.shift', (select id::text from public.shifts where id = '00000000-0000-0000-0000-0000000000d1'), true);
update public.shifts set break_minutes = 60 where id = current_setting('test.shift')::uuid;
select test.check('N1 a break sent through the app is not kept',
  (select break_minutes = 0 from public.shifts where id = current_setting('test.shift')::uuid));
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('N2 a task cannot be finished before checking in',
  $$select public.complete_assigned_item(current_setting('test.task')::uuid, null)$$, '55000');
select test.tap('check_in', 'gate-0001-key');
select test.check('N3 it can once checked in',
  (select status = 'done' from public.complete_assigned_item(current_setting('test.task')::uuid, null)));
select test.check('N4 a check-out seconds after the check-in is flagged',
  (select review_required and exception_reason like '%Very short session (automatic)%' from test.tap('check_out', 'gate-0002-key')));
select test.logout();

rollback;
