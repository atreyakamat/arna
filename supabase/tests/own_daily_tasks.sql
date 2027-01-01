-- 0083 (was 0072, 0076): staff add daily, monthly and as-required tasks for themselves; each waits for an Admin or Super User. Rolled back.
\ir fixtures.sql

set local session_replication_role = replica;
delete from public.attendance_events;
set local session_replication_role = origin;

-- the shared fixtures make b3 work Mondays only: today is a working day here, whatever day the tests run
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
  values ('00000000-0000-0000-0000-0000000000b3', (now() at time zone 'Asia/Kolkata')::date, false, '00000000-0000-0000-0000-0000000000d1')
  on conflict (employee_id, override_date) do update set is_off = false, shift_id = excluded.shift_id;

create function test.footprint() returns text language sql security definer as $$
  select concat_ws(',', (select count(*) from public.checklist_items), (select count(*) from public.checklist_assignments),
                        (select count(*) from public.checklist_occurrences), (select count(*) from public.checklist_changes)) $$;
grant execute on function test.footprint() to authenticated;
select set_config('test.before', test.footprint(), true);

-- ---------- adding ----------
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('D1 not before check-in', $$select public.create_own_daily_task('Water the plants')$$, '55000');
select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 12, null, 'own-daily-key-001');
select set_config('test.d', public.create_own_daily_task('Water the plants', 'Front and back')::text, true); -- as an older app sends it
select set_config('test.m', public.create_own_daily_task('Pay the Wi-Fi', null, 'monthly',
  extract(day from now() at time zone 'Asia/Kolkata')::int)::text, true);
select set_config('test.r', public.create_own_daily_task('Fix a tap', null, 'as_required')::text, true);
select set_config('test.no', public.create_own_daily_task('Long lunch')::text, true);
select test.fails('D2 monthly needs a day', $$select public.create_own_daily_task('No day', null, 'monthly')$$, '22023');
select test.fails('D3 no day 32', $$select public.create_own_daily_task('Odd day', null, 'monthly', 32)$$, '22023');
select test.fails('D4 no other kind', $$select public.create_own_daily_task('Odd', null, 'weekly', 2)$$, '22023');
select test.fails('D5 a title is needed', $$select public.create_own_daily_task('   ')$$, '22023');
select test.fails('D6 the same one twice (a second tap) is refused', $$select public.create_own_daily_task(' water THE plants ')$$, '55000');
select test.check('D7 the same words on another list are fine', public.create_own_daily_task('Water the plants', null, 'as_required') is not null);

-- ---------- waiting: nothing but a request ----------
select test.check('W1 they see their own requests, waiting',
  (select count(*) = 5 and bool_and(status = 'pending' and decided_by is null and item_id is null) from public.own_task_requests));
select test.check('W2 nothing waiting is on any list of theirs',
  (select count(*) = 0 from public.my_checklist() where title_snapshot in ('Water the plants', 'Pay the Wi-Fi', 'Fix a tap', 'Long lunch'))
  and (select count(*) = 0 from public.my_all_tasks() where title in ('Water the plants', 'Pay the Wi-Fi', 'Fix a tap', 'Long lunch')));
select test.check('W3 the checklists have not changed at all', test.footprint() = current_setting('test.before'));
select test.fails('W4 a waiting task cannot be ticked', $$select public.tick_my_task(current_setting('test.r')::uuid, true)$$, 'P0002');

-- ---------- staff can add and nothing else ----------
select test.fails('E1 an employee cannot approve, not even their own', $$select public.decide_own_task(current_setting('test.d')::uuid, true)$$, '42501');
select test.fails('E2 or refuse', $$select public.decide_own_task(current_setting('test.d')::uuid, false, 'no')$$, '42501');
select test.fails('E3 or approve it in the table', $$update public.own_task_requests set status = 'approved'$$, '42501');
select test.fails('E4 or delete it', $$delete from public.own_task_requests$$, '42501');
select test.fails('E5 or write one in directly', $$insert into public.own_task_requests(employee_id, title, recurrence_rule) values ('00000000-0000-0000-0000-0000000000b3', 'x', '{"kind":"daily"}')$$, '42501');
select test.fails('E6 or put it straight on the checklist',
  $$insert into public.checklist_items(title, recurrence_rule, created_by, owner_id) values ('x', '{"kind":"daily"}', '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b3')$$, '42501');
select test.fails('E7 or use the manager''s way in',
  $$select public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'x', null, '{"kind":"daily"}', null, true)$$, '42501');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a4');
select test.check('E8 another employee sees none of it', (select count(*) = 0 from public.own_task_requests));
select test.fails('E9 and cannot decide it', $$select public.decide_own_task(current_setting('test.d')::uuid, true)$$, '42501');
select test.logout();
select test.anon();
select test.fails('E10 nor can anyone who is signed out', $$select public.decide_own_task(current_setting('test.d')::uuid, true)$$, '42501');
select test.fails('E11 or read it', $$select count(*) from public.own_task_requests$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal1');
select test.check('E12 a Super User without the second sign-in step sees none', (select count(*) = 0 from public.own_task_requests));
select test.fails('E13 and decides none', $$select public.decide_own_task(current_setting('test.d')::uuid, true)$$, '42501');
select test.logout();

select test.check('N1 every active manager is told, pointing at the person',
  (select count(*) = 2 from public.notifications where kind = 'own_daily_task' and entity_id = '00000000-0000-0000-0000-0000000000b3'
      and title = 'Emp One wants to add a daily task: Water the plants' and body = 'Front and back'));
select test.check('N2 in words that fit the kind',
  exists (select 1 from public.notifications where title = 'Emp One wants to add an as required task: Fix a tap')
  and exists (select 1 from public.notifications where title = 'Emp One wants to add a monthly task: Pay the Wi-Fi'));

-- ---------- approving ----------
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('A1 management sees what waits', (select count(*) = 5 from public.own_task_requests where status = 'pending'));
select test.fails('A2 yes or no is needed', $$select public.decide_own_task(current_setting('test.d')::uuid, null)$$, '22023');
select test.fails('A3 a no needs a reason', $$select public.decide_own_task(current_setting('test.no')::uuid, false, '  ')$$, '22023');
select test.fails('A4 an unknown request', $$select public.decide_own_task(gen_random_uuid(), true)$$, 'P0002');
select test.fails('A5 management cannot write the table either', $$update public.own_task_requests set status = 'approved'$$, '42501');
select test.check('A6 a Super User approves',
  (select status = 'approved' and decided_by = '00000000-0000-0000-0000-0000000000b2' and decided_at is not null and item_id is not null
     from public.decide_own_task(current_setting('test.d')::uuid, true)));
select test.fails('A7 once only', $$select public.decide_own_task(current_setting('test.d')::uuid, true)$$, '55000');
select test.fails('A8 and not turned round afterwards', $$select public.decide_own_task(current_setting('test.d')::uuid, false, 'changed my mind')$$, '55000');
select test.check('A9 says no, with the reason', (select status = 'rejected' and item_id is null and decision_note = 'Not a task'
  from public.decide_own_task(current_setting('test.no')::uuid, false, 'Not a task')));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select public.decide_own_task(current_setting('test.m')::uuid, true);
select public.decide_own_task(current_setting('test.r')::uuid, true, 'Good idea');
select test.logout();

select test.check('A10 approved tasks are theirs, of the kind they chose; as required is never something left undone (0079)',
  (select bool_and(i.owner_id = r.employee_id and i.created_by = r.employee_id and i.title = r.title and i.recurrence_rule = r.recurrence_rule
                   and i.is_required = (i.recurrence_rule ->> 'kind' <> 'as_required')) and count(*) = 3
     from public.own_task_requests r join public.checklist_items i on i.id = r.item_id));
select test.check('A11 the change history says who approved it',
  (select actor_id = '00000000-0000-0000-0000-0000000000b2' and action = 'add' from public.checklist_changes
    where item_id = (select item_id from public.own_task_requests where id = current_setting('test.d')::uuid)));
select test.check('A12 the person is told both ways',
  exists (select 1 from public.notifications where kind = 'own_task_decision' and recipient_id = '00000000-0000-0000-0000-0000000000b3'
           and title = 'Approved: Water the plants' and body = 'It is on your list now')
  and exists (select 1 from public.notifications where title = 'Not approved: Long lunch' and body = 'Not a task'));
select test.check('A13 the audit log keeps the ask, the yes and the no',
  (select count(*) filter (where action = 'checklist.own_task_ask') = 5 and count(*) filter (where action = 'checklist.own_task_approve') = 3
      and count(*) filter (where action = 'checklist.own_task_reject') = 1 from public.audit_logs));

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('A14 daily and monthly are on today''s list, the refused one is nowhere',
  (select count(*) filter (where title_snapshot = 'Water the plants') = 1 and count(*) filter (where title_snapshot = 'Pay the Wi-Fi') = 1
      and count(*) filter (where title_snapshot = 'Long lunch') = 0 from public.my_checklist())
  and (select count(*) = 3 from public.my_all_tasks() where title in ('Water the plants', 'Pay the Wi-Fi', 'Fix a tap', 'Long lunch')));
select public.complete_checklist_item((select id from public.my_checklist() where title_snapshot = 'Water the plants'), true);
select test.check('A15 and can be ticked', (select status = 'completed' from public.my_checklist() where title_snapshot = 'Water the plants'));
select test.fails('A16 an approved task cannot be deleted by them either',
  $$select public.remove_person_task('00000000-0000-0000-0000-0000000000b3', (select item_id from public.own_task_requests where id = current_setting('test.d')::uuid))$$, '42501');
select test.fails('A17 or changed', $$select public.save_person_task('00000000-0000-0000-0000-0000000000b3',
  (select item_id from public.own_task_requests where id = current_setting('test.d')::uuid), 'x', null, '{"kind":"daily"}', null, true)$$, '42501');
select test.check('A18 a refused one can be asked again', public.create_own_daily_task('Long lunch') is not null);

-- ---------- someone who has left for the day ----------
select set_config('test.late', public.create_own_daily_task('Lock the store')::text, true);
select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.5, 73.8, 12, null, 'own-daily-key-002');
select test.fails('L1 not after check-out', $$select public.create_own_daily_task('Too late')$$, '55000');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select public.decide_own_task(current_setting('test.late')::uuid, true);
select test.logout();
select test.check('L2 approved after they left: starts tomorrow, so today has nothing left undone',
  (select a.starts_on = (now() at time zone 'Asia/Kolkata')::date + 1
      and not exists (select 1 from public.checklist_occurrences o where o.item_id = r.item_id)
     from public.own_task_requests r join public.checklist_assignments a on a.item_id = r.item_id where r.id = current_setting('test.late')::uuid)
  and exists (select 1 from public.notifications where title = 'Approved: Lock the store' and body = 'It is on your list from tomorrow'));

-- ---------- management keeps the last word, and the limits ----------
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select public.remove_person_task('00000000-0000-0000-0000-0000000000b3', (select item_id from public.own_task_requests where id = current_setting('test.r')::uuid));
select test.check('M1 management can delete an approved one',
  (select not is_active from public.checklist_assignments where item_id = (select item_id from public.own_task_requests where id = current_setting('test.r')::uuid)));
select test.logout();

insert into public.own_task_requests(employee_id, title, recurrence_rule)
  select '00000000-0000-0000-0000-0000000000b4', 'Waiting ' || g, '{"kind":"daily"}' from generate_series(1, 50) g;
select test.login('00000000-0000-0000-0000-0000000000a4');
select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.6, 73.9, 12, null, 'own-daily-key-003');
select test.fails('M2 waiting ones count towards the 50', $$select public.create_own_daily_task('One more')$$, '55000');
select test.logout();
update public.profiles set is_active = false where id = '00000000-0000-0000-0000-0000000000b4';
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.fails('M3 nothing is approved for someone deactivated',
  $$select public.decide_own_task((select id from public.own_task_requests where employee_id = '00000000-0000-0000-0000-0000000000b4' limit 1), true)$$, 'P0002');
select test.check('M4 but it can still be refused',
  (select status = 'rejected' from public.decide_own_task((select id from public.own_task_requests where employee_id = '00000000-0000-0000-0000-0000000000b4' limit 1), false, 'Left')));
select test.logout();

select test.fails('M5 no status without who and when', $$update public.own_task_requests set status = 'approved' where status = 'pending'$$, '23514');

rollback;
