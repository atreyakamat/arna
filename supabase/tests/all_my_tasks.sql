-- 0081: a person sees every task they have, and ticks a monthly one at any time in its month. Rolled back.
\ir fixtures.sql
set local session_replication_role = replica;
delete from public.attendance_events;
-- working every day, so a monthly date never moves back into the month before (1 Dec 2026 is not a Monday)
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
  select '00000000-0000-0000-0000-0000000000b3', w, '00000000-0000-0000-0000-0000000000d1', '2026-01-01'
    from unnest(array[0, 2, 3, 4, 5, 6]) w;
set local session_replication_role = origin;
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
  values ('00000000-0000-0000-0000-0000000000b3', (now() at time zone 'Asia/Kolkata')::date, false, '00000000-0000-0000-0000-0000000000d1')
  on conflict (employee_id, override_date) do update set is_off = false, shift_id = excluded.shift_id;

select test.login('00000000-0000-0000-0000-0000000000a3');
select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 12, null, 'all-tasks-key-001');
-- a monthly day well away from today, so it is not on today's list
select set_config('test.m', public.create_own_daily_task('Salary sheet', null, 'monthly',
  case when extract(day from now() at time zone 'Asia/Kolkata') < 15 then 28 else 1 end)::text, true);
select set_config('test.r', public.create_own_daily_task('Fix a tap', null, 'as_required')::text, true);
select set_config('test.d', public.create_own_daily_task('Office cash')::text, true);
-- each waits for a manager (0083); from here on test.m, .r and .d are the approved tasks
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select set_config('test.m', (public.decide_own_task(current_setting('test.m')::uuid, true)).item_id::text, true);
select set_config('test.r', (public.decide_own_task(current_setting('test.r')::uuid, true)).item_id::text, true);
select set_config('test.d', (public.decide_own_task(current_setting('test.d')::uuid, true)).item_id::text, true);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('M1 every task is listed, due or not',
  (select count(*) = 3 from public.my_all_tasks() where item_id in (current_setting('test.m')::uuid, current_setting('test.r')::uuid, current_setting('test.d')::uuid)));
select test.check('M2 a monthly task has this month''s date and is not done',
  (select done_at is null and date_trunc('month', due_date) = date_trunc('month', (now() at time zone 'Asia/Kolkata')::date)
     from public.my_all_tasks() where item_id = current_setting('test.m')::uuid));
select public.tick_my_task(current_setting('test.m')::uuid, true);
select public.tick_my_task(current_setting('test.m')::uuid, true);
select test.check('M3 ticked early, once, and shown as done for the month',
  (select done_at is not null and can_undo from public.my_all_tasks() where item_id = current_setting('test.m')::uuid)
  and (select count(*) = 1 from public.checklist_occurrences where item_id = current_setting('test.m')::uuid and status = 'completed'));
select public.tick_my_task(current_setting('test.m')::uuid, false);
select test.check('M4 it can be unticked the same day',
  (select done_at is null from public.my_all_tasks() where item_id = current_setting('test.m')::uuid));
select public.tick_my_task(current_setting('test.r')::uuid, true);
select test.check('M5 an as-required task can be marked done today',
  (select done_at is not null from public.my_all_tasks() where item_id = current_setting('test.r')::uuid));
select test.fails('M6 a daily task is ticked on today''s list, not here', $$select public.tick_my_task(current_setting('test.d')::uuid, true)$$, '22023');
select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.5, 73.8, 12, null, 'all-tasks-key-002');
select test.fails('M7 not after check-out', $$select public.tick_my_task(current_setting('test.m')::uuid, true)$$, '55000');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a4');
select test.fails('M8 someone else''s task cannot be ticked', $$select public.tick_my_task(current_setting('test.m')::uuid, true)$$, 'P0002');
select test.logout();
rollback;
