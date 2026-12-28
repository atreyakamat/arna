-- 0071: staff add their own tasks, cannot change or delete them; management is told and can. Rolled back.
\ir fixtures.sql

set local session_replication_role = replica;
delete from public.attendance_events;
set local session_replication_role = origin;

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('O1 not before check-in', $$select public.create_own_task('Fix the gate')$$, '55000');
select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 12, null, 'own-task-key-0001');
select set_config('test.task', (public.create_own_task('Fix the gate', 'Hinge is loose')).id::text, true);
select test.check('O2 added for themselves and not required',
  (select assignee_id = assigned_by and not is_required from public.assigned_items where id = current_setting('test.task')::uuid));
select test.fails('O3 cannot delete it', $$select public.cancel_assigned_item(current_setting('test.task')::uuid)$$, '42501');
select test.fails('O4 cannot edit it',
  $$select public.update_assigned_item(current_setting('test.task')::uuid, 'x', null, null, 'normal', false)$$, '42501');
select test.check('O5 they are not told about their own task',
  (select count(*) = 0 from public.notifications where entity_id = current_setting('test.task')::uuid));
select set_config('test.done', (public.create_own_task('Water the plants')).id::text, true);
select public.post_item_message(current_setting('test.done')::uuid, 'Hose is broken');
select test.check('O9 can finish it',
  (select status = 'done' from public.complete_assigned_item(current_setting('test.done')::uuid, 'All watered')));
select test.logout();

select test.check('O10 management hears the message and the finish',
  (select count(*) filter (where kind = 'item_message') > 0 and count(*) filter (where kind = 'assigned_item_done') > 0
     from public.notifications where entity_id = current_setting('test.done')::uuid));
select test.check('O6 management is told',
  (select count(*) > 0 from public.notifications where entity_id = current_setting('test.task')::uuid and title like '% added a task: Fix the gate'));
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('O7 management can edit it',
  (select title = 'Fix the back gate' from public.update_assigned_item(current_setting('test.task')::uuid, 'Fix the back gate', null, null, 'normal', false)));
select test.check('O8 management can delete it',
  (select status = 'cancelled' from public.cancel_assigned_item(current_setting('test.task')::uuid)));
select test.logout();

rollback;
