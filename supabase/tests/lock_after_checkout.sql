-- 0068 (owner, 26 Dec 2026): after check-out, unfinished tasks are locked until the next check-in. Rolled back.
\ir fixtures.sql

set local session_replication_role = replica;
delete from public.attendance_events;
set local session_replication_role = origin;
insert into public.employee_workplaces(employee_id, workplace_id)
  values ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000c1') on conflict do nothing;

create function test.tap(kind public.attendance_event_type, key text) returns public.attendance_events language sql as $$
  select public.record_attendance('00000000-0000-0000-0000-0000000000c1', kind, 'ok', 15.5 + random() / 100000, 73.8, 12, null, key) $$;

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select set_config('test.item', public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Check rooms', null,
  '{"kind":"daily"}'::jsonb, null, false, false, array['Hall', 'Kitchen'])::text, true);
select set_config('test.task', (select id::text from public.create_assigned_items('task', 'Deep clean', null,
  array['00000000-0000-0000-0000-0000000000b3']::uuid[], null, false, 'normal', false, array['Room 1'])), true);
select set_config('test.plain', (select id::text from public.create_assigned_items('task', 'Water plants', null,
  array['00000000-0000-0000-0000-0000000000b3']::uuid[], null, false)), true);
select set_config('test.info', (select id::text from public.create_assigned_items('info', 'New gate code', null,
  array['00000000-0000-0000-0000-0000000000b3']::uuid[], null, false)), true);
select test.logout();
insert into public.checklist_occurrences(assignment_id, item_id, employee_id, scheduled_date, title_snapshot, required_snapshot)
  select a.id, a.item_id, a.employee_id, (now() at time zone 'Asia/Kolkata')::date, 'Check rooms', false
    from public.checklist_assignments a where a.item_id = current_setting('test.item')::uuid;
select set_config('test.occ', (select id::text from public.checklist_occurrences where item_id = current_setting('test.item')::uuid), true);

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.tap('check_in', 'lock-0001-key');
select test.tap('check_out', 'lock-0002-key');
select test.fails('K1 a checklist task cannot be ticked after check-out',
  $$select public.complete_checklist_item(current_setting('test.occ')::uuid, true)$$, '55000');
select test.fails('K2 ...nor one of its subtasks',
  $$select public.tick_checklist_step(current_setting('test.occ')::uuid, 'Hall', true)$$, '55000');
select test.fails('K3 a given task cannot be finished',
  $$select public.complete_assigned_item(current_setting('test.plain')::uuid, null)$$, '55000');
select test.fails('K4 ...nor its subtasks ticked',
  $$select public.tick_assigned_step(current_setting('test.task')::uuid, 'Room 1', true)$$, '55000');
select test.fails('K5 ...nor started', $$select public.start_assigned_item(current_setting('test.plain')::uuid)$$, '55000');
select test.check('K6 information can still be marked as read',
  (select status = 'done' from public.complete_assigned_item(current_setting('test.info')::uuid, null)));
select test.tap('check_in', 'lock-0003-key');
select test.check('K7 checking in again reopens them',
  (select status = 'completed' from public.complete_checklist_item(current_setting('test.occ')::uuid, true)));
select test.check('K8 ...given tasks too',
  (select status = 'done' from public.complete_assigned_item(current_setting('test.plain')::uuid, null)));
select test.tap('check_out', 'lock-0004-key');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('K9 management can still close a task for someone who has left',
  (select status = 'done' from public.decide_assigned_item(current_setting('test.task')::uuid, true, null)));
select test.logout();
rollback;
