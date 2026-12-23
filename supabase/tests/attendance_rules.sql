-- 0053 (owner, 23 Dec 2026): quiet GPS, one check-in a day, check-out never blocked, automatic check-out two hours
-- after the shift for fixed schedules, and shift reminders. Rolled back. Run by scripts/db.sh test.
\ir fixtures.sql

-- the shared fixtures give b3 a check-in today; start these rules from a clean day
set local session_replication_role = replica;
delete from public.attendance_events;
set local session_replication_role = origin;

insert into public.employee_workplaces(employee_id, workplace_id) values
  ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-0000000000c1') on conflict do nothing;
insert into public.shifts(id, name, start_time, end_time, grace_minutes) values
  ('00000000-0000-0000-0000-00000000d953', 'Nine to six', '09:00', '18:00', 10);
-- today and four earlier days are working days for both
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
  select e, (now() at time zone 'Asia/Kolkata')::date - n, false, '00000000-0000-0000-0000-00000000d953'
    from unnest(array['00000000-0000-0000-0000-0000000000b3','00000000-0000-0000-0000-0000000000b4']::uuid[]) e,
         generate_series(0, 5) n
  on conflict (employee_id, override_date) do update set is_off = false, shift_id = excluded.shift_id;

create function test.day(n int) returns date language sql as $$ select (now() at time zone 'Asia/Kolkata')::date - n $$;
create function test.at(n int, t time) returns timestamptz language sql as $$ select (test.day(n) + t) at time zone 'Asia/Kolkata' $$;
create function test.came_in(emp uuid, n int, t time) returns void language sql as $$
  insert into public.attendance_events(employee_id, workplace_id, event_type, occurred_at, ist_date, verification,
    idempotency_key, shift_id, shift_start, shift_end, shift_grace_minutes)
  values (emp, '00000000-0000-0000-0000-0000000000c1', 'check_in', test.at(n, t), test.day(n), 'verified',
    'in-' || emp || n, '00000000-0000-0000-0000-00000000d953', '09:00', '18:00', 10) $$;
create function test.out_of(emp uuid, n int) returns public.attendance_events language sql as $$
  select * from public.attendance_events where employee_id = emp and ist_date = test.day(n) and event_type = 'check_out' $$;

-- one required duty for b3
insert into public.checklist_items(id, title, recurrence_rule, is_required, status)
  values ('00000000-0000-0000-0000-00000000f953', 'Close the till', '{"kind":"daily"}', true, 'active');
insert into public.checklist_assignments(item_id, employee_id, starts_on)
  values ('00000000-0000-0000-0000-00000000f953', '00000000-0000-0000-0000-0000000000b3', test.day(10));

-- not new to the job
select test.came_in('00000000-0000-0000-0000-0000000000b3', 9, '09:00');

-- ---------- a day from the phone ----------
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('R1 outside the area needs no reason; saved and flagged',
  (select verification = 'outside_geofence' and review_required and exception_reason is null
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.7, 73.9, 12, null, 'r53-0001')));
select test.logout();
select test.check('N1 a fixed-schedule check-in sends the person their tasks for today',
  (select count(*) = 1 from public.notifications where recipient_id = '00000000-0000-0000-0000-0000000000b3'
     and kind = 'shift_start' and title = 'Your tasks for today' and body like '%Close the till%'));
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('R4 check-out goes through with a required task still open, with location off and no reason',
  (select event_type = 'check_out' and verification = 'permission_denied' and review_required
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'denied', null, null, null, null, 'r53-0002')));
select test.fails('R3 no second check-in on the same day',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 5, null, 'r53-0003')$$, '23505');
select test.check('R3b a retry of the first check-in still returns it',
  (select (public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.7, 73.9, 12, null, 'r53-0001')).event_type = 'check_in'));
select test.fails('A9 an employee cannot run the automatic check-out', $$select public.auto_check_out(now())$$, '42501');
select test.fails('A9 an employee cannot run the shift-ending reminder', $$select public.notify_shift_ending(now())$$, '42501');
select test.logout();
select test.anon();
select test.fails('A9 anon cannot run the automatic check-out', $$select public.auto_check_out(now())$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.fails('A9 nor can the Admin', $$select public.auto_check_out(now())$$, '42501');
select test.logout();
select test.check('R4b the unfinished task is recorded for review',
  (select count(*) = 1 and min(reason) = 'Tasks not completed (automatic)' and min(blocked_items -> 0 ->> 'title') = 'Close the till'
     from public.checkout_exceptions where employee_id = '00000000-0000-0000-0000-0000000000b3'));
select test.check('R5 management is told what was not done, flagged',
  exists (select 1 from public.notifications where recipient_id = '00000000-0000-0000-0000-0000000000b1'
             and flagged and title like '%tasks not done%' and body like '%Close the till%'));

-- ---------- automatic check-out: shift 09:00-18:00, past days ----------
select test.came_in('00000000-0000-0000-0000-0000000000b4', 1, '10:00');
select public.auto_check_out(test.at(1, '19:59'));
select test.check('A1 nothing before 20:00', test.out_of('00000000-0000-0000-0000-0000000000b4', 1) is null);
select public.auto_check_out(test.at(1, '20:00'));
select test.check('A2 closed at 20:00, recorded as 18:00, flagged automatic',
  (select occurred_at = test.at(1, '18:00') and verification = 'automatic' and review_required
          and exception_reason = 'Checked out automatically (no check-out by 20:00)'
     from test.out_of('00000000-0000-0000-0000-0000000000b4', 1)));
select public.auto_check_out(test.at(1, '21:00'));
select test.check('A8 running again adds nothing',
  (select count(*) from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b4' and ist_date = test.day(1)) = 2);
select test.check('A2b management is told it was automatic',
  exists (select 1 from public.notifications where recipient_id = '00000000-0000-0000-0000-0000000000b2'
             and flagged and title = 'Emp Two was checked out automatically'));

select test.came_in('00000000-0000-0000-0000-0000000000b3', 2, '09:00');
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b3', test.day(2));
update public.checklist_occurrences set status = 'completed', completed_at = test.at(2, '19:15'),
       completed_by = employee_id where employee_id = '00000000-0000-0000-0000-0000000000b3' and scheduled_date = test.day(2);
select public.auto_check_out(test.at(2, '20:05'));
select test.check('A3 a task ticked at 19:15 is the recorded check-out time',
  (select occurred_at = test.at(2, '19:15') from test.out_of('00000000-0000-0000-0000-0000000000b3', 2)));

select test.came_in('00000000-0000-0000-0000-0000000000b3', 3, '09:00');
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b3', test.day(3));
update public.checklist_occurrences set status = 'completed', completed_at = test.at(3, '22:00'),
       completed_by = employee_id where employee_id = '00000000-0000-0000-0000-0000000000b3' and scheduled_date = test.day(3);
select public.auto_check_out(test.at(3, '22:30'));
select test.check('A4 activity after 20:00 does not move the time',
  (select occurred_at = test.at(3, '18:00') from test.out_of('00000000-0000-0000-0000-0000000000b3', 3)));

select test.came_in('00000000-0000-0000-0000-0000000000b3', 4, '09:00');
select public.auto_check_out(test.at(4, '20:00'));
select test.check('A10 unfinished tasks are recorded on an automatic check-out too',
  exists (select 1 from public.checkout_exceptions c
            where c.attendance_event_id = (test.out_of('00000000-0000-0000-0000-0000000000b3', 4)).id));

select test.came_in('00000000-0000-0000-0000-0000000000b4', 2, '19:30');
select public.auto_check_out(test.at(2, '20:00'));
select test.check('A5 someone who arrived at 19:30 is not closed at 20:00', test.out_of('00000000-0000-0000-0000-0000000000b4', 2) is null);
select public.auto_check_out(test.at(2, '21:30'));
select test.check('A5b ...but two hours after arriving, recorded as their arrival time',
  (select occurred_at = test.at(2, '19:30') from test.out_of('00000000-0000-0000-0000-0000000000b4', 2)));

-- ---------- shift-ending reminder ----------
select test.came_in('00000000-0000-0000-0000-0000000000b4', 0, '09:00');
select public.notify_shift_ending(test.at(0, '17:59'));
select test.check('N2 nothing before the shift ends',
  not exists (select 1 from public.notifications where recipient_id = '00000000-0000-0000-0000-0000000000b4' and title = 'Your shift is ending'));
select public.notify_shift_ending(test.at(0, '18:00'));
select public.notify_shift_ending(test.at(0, '18:05'));
select test.check('N2b one reminder at shift end; none for someone already checked out',
  (select count(*) from public.notifications where title = 'Your shift is ending') = 1);

-- ---------- flexible people get none of this ----------
delete from public.schedule_overrides where employee_id = '00000000-0000-0000-0000-0000000000b4';
delete from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b4';
update public.employee_details set schedule_mode = 'flexible' where employee_id = '00000000-0000-0000-0000-0000000000b4';
select test.came_in('00000000-0000-0000-0000-0000000000b4', 5, '09:00');
select public.auto_check_out(test.at(5, '23:00'));
select test.check('A6 flexible: never checked out automatically', test.out_of('00000000-0000-0000-0000-0000000000b4', 5) is null);
delete from public.notifications where title = 'Your shift is ending';
select public.notify_shift_ending(test.at(0, '18:00'));
select test.check('N4 flexible: no shift-ending reminder',
  not exists (select 1 from public.notifications where title = 'Your shift is ending'));

-- ---------- 0055: flexible people are pushed while checked in, and reminded every 2 hours ----------
-- b4 is flexible from here on. The check-in is made 3 hours old relative to now, whatever the hour the tests run.
set local session_replication_role = replica;
delete from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b4' and ist_date = test.day(0);
set local session_replication_role = origin;
insert into public.checklist_assignments(item_id, employee_id, starts_on)
  values ('00000000-0000-0000-0000-00000000f953', '00000000-0000-0000-0000-0000000000b4', test.day(1));
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b4', test.day(0));
select test.check('P0 flexible: no daily tasks on a day they have not checked in',
  not exists (select 1 from public.checklist_occurrences where employee_id = '00000000-0000-0000-0000-0000000000b4' and item_id = '00000000-0000-0000-0000-00000000f953' and scheduled_date = test.day(0)));
select test.check('P1 flexible, not checked in: not pushed now', not public.in_work_window('00000000-0000-0000-0000-0000000000b4'));
insert into public.attendance_events(employee_id, workplace_id, event_type, occurred_at, ist_date, verification, idempotency_key)
  values ('00000000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-0000000000c1', 'check_in', now() - interval '3 hours', test.day(0), 'verified', 'flex-in-today');
select test.check('P2 flexible and checked in: pushed', public.in_work_window('00000000-0000-0000-0000-0000000000b4'));
select public.create_due_reminders();
select test.check('P3 flexible: reminded of what is left after 2 hours',
  exists (select 1 from public.notifications where recipient_id = '00000000-0000-0000-0000-0000000000b4' and kind = 'reminder'));
insert into public.attendance_events(employee_id, workplace_id, event_type, occurred_at, ist_date, verification, idempotency_key)
  values ('00000000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-0000000000c1', 'check_out', now(), test.day(0), 'verified', 'flex-out-today');
select test.check('P4 flexible, checked out: not pushed any more', not public.in_work_window('00000000-0000-0000-0000-0000000000b4'));

-- ---------- 0056: as-required, task chat, next-day removal, holidays ----------
-- b3 works today: give an explicit day change so the weekday does not matter.
set local session_replication_role = replica;
delete from public.schedule_overrides where employee_id = '00000000-0000-0000-0000-0000000000b3' and override_date = test.day(0);
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id) values ('00000000-0000-0000-0000-0000000000b3', test.day(0), false, '00000000-0000-0000-0000-0000000000d1');
delete from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b3' and ist_date = test.day(0);
delete from public.checklist_occurrences where employee_id = '00000000-0000-0000-0000-0000000000b3' and scheduled_date = test.day(0);
set local session_replication_role = origin;
insert into public.checklist_items(id, title, recurrence_rule, is_required, status, created_by)
  values ('00000000-0000-0000-0000-00000000f956', 'Spill cleanup', '{"kind":"as_required"}', true, 'active', '00000000-0000-0000-0000-0000000000b2'),
         ('00000000-0000-0000-0000-00000000f957', 'Daily sweep', '{"kind":"daily"}', true, 'active', '00000000-0000-0000-0000-0000000000b2');
insert into public.checklist_assignments(item_id, employee_id, starts_on) values ('00000000-0000-0000-0000-00000000f957', '00000000-0000-0000-0000-0000000000b3', test.day(0) - 3);
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select public.send_as_required('00000000-0000-0000-0000-00000000f956', array['00000000-0000-0000-0000-0000000000b3']::uuid[]);
select test.logout();
select test.check('R1 an as-required item is never required, even when its duty is marked required',
  (select source = 'as_required' and not required_snapshot from public.checklist_occurrences where item_id = '00000000-0000-0000-0000-00000000f956' and scheduled_date = test.day(0)));
select test.check('R2 it does not count at check-out',
  public.open_required_items('00000000-0000-0000-0000-0000000000b3', test.day(0))::text not like '%Spill cleanup%');
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('R3 it is not in the daily report as due or missed',
  (select not ('Spill cleanup' = any(missed)) from public.daily_work_report(test.day(0)) where employee_id = '00000000-0000-0000-0000-0000000000b3'));
select test.check('R4 an unticked one is not missed in the monthly report',
  not exists (select 1 from public.monthly_checklist_breakdown(date_trunc('month', test.day(0))::date) m where to_jsonb(m)::text like '%Spill cleanup%'));

-- removal and edits start tomorrow
select public.set_checklist_assignment('00000000-0000-0000-0000-00000000f957', '00000000-0000-0000-0000-0000000000b3', false);
select test.logout();
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b3', test.day(0));
select test.check('D1 a duty removed today is still on today''s list, not waived',
  (select status = 'pending' from public.checklist_occurrences where item_id = '00000000-0000-0000-0000-00000000f957' and employee_id = '00000000-0000-0000-0000-0000000000b3' and scheduled_date = test.day(0)));
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b3', test.day(-1));
select test.check('D2 and gone from tomorrow',
  not exists (select 1 from public.checklist_occurrences where item_id = '00000000-0000-0000-0000-00000000f957' and employee_id = '00000000-0000-0000-0000-0000000000b3' and scheduled_date = test.day(-1)));
insert into public.checklist_assignments(item_id, employee_id, starts_on) values ('00000000-0000-0000-0000-00000000f957', '00000000-0000-0000-0000-0000000000b4', test.day(0) - 3);
set local session_replication_role = replica;
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id) values ('00000000-0000-0000-0000-0000000000b4', test.day(0), false, '00000000-0000-0000-0000-0000000000d1') on conflict do nothing;
delete from public.checklist_occurrences where item_id = '00000000-0000-0000-0000-00000000f957' and employee_id = '00000000-0000-0000-0000-0000000000b4';
set local session_replication_role = origin;
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select public.save_checklist_item('00000000-0000-0000-0000-00000000f957', 'Daily sweep and mop', null, '{"kind":"daily"}', null, true, 'active');
select test.logout();
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b4', test.day(0));
select test.check('D3 a duty edited today keeps its old wording today',
  (select title_snapshot = 'Daily sweep' from public.checklist_occurrences where item_id = '00000000-0000-0000-0000-00000000f957' and employee_id = '00000000-0000-0000-0000-0000000000b4' and scheduled_date = test.day(0)));

-- messages and photos stay open after the task is done
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
create temp table c56 as select id from public.create_assigned_items('task', 'Check the pump', null, array['00000000-0000-0000-0000-0000000000b3']::uuid[], null, false, 'normal', false);
select test.logout();
grant select on c56 to authenticated;
select test.login('00000000-0000-0000-0000-0000000000a3');
select public.complete_assigned_item((select id from c56), 'done');
select test.check('C1 the employee can still message a finished task', (select (public.post_item_message((select id from c56), 'The pump leaks again')).body = 'The pump leaks again'));
select test.check('C2 and add a photo to it',
  (select (public.register_task_photo((select id from c56), (select id from c56)::text || '/11111111-1111-1111-1111-111111111111.jpg', 1000, 'image/jpeg')).item_id = (select id from c56)));
select test.logout();
select test.check('C3 the manager is notified of the message and of the photo',
  (select count(*) from public.notifications where entity_id = (select id from c56) and recipient_id = '00000000-0000-0000-0000-0000000000b2' and kind = 'item_message') = 2);
set local session_replication_role = replica;
update public.assigned_items set status = 'cancelled', completed_at = null where id = (select id from c56);
set local session_replication_role = origin;
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('C4 a cancelled task takes no messages', $$select public.post_item_message((select id from c56), 'hello')$$, '55000');
select test.logout();

-- holidays
delete from public.notifications where kind = 'holiday';
insert into public.holidays(holiday_date, name) values (test.day(-9), 'Test festival');
select test.check('H1 people are told about a new holiday',
  exists (select 1 from public.notifications where recipient_id = '00000000-0000-0000-0000-0000000000b3' and kind = 'holiday' and title like '%Test festival%'));
set local session_replication_role = replica;
delete from public.schedule_overrides where employee_id = '00000000-0000-0000-0000-0000000000b3' and override_date = test.day(-9);
set local session_replication_role = origin;
delete from public.holidays where holiday_date = test.day(0);
select test.check('H2 a holiday is a normal working day',
  public.shift_for('00000000-0000-0000-0000-0000000000b3', test.day(-9)) is not distinct from
  (select shift_id from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b3' and weekday = extract(dow from test.day(-9))::int and valid_from <= test.day(-9) and (valid_to is null or valid_to >= test.day(-9)) order by valid_from desc limit 1));
select test.check('H3 attendance never calls a day a holiday',
  not exists (select 1 from public.attendance_days('00000000-0000-0000-0000-0000000000b3', test.day(-8), test.day(-10)) where day_kind = 'holiday'));

\echo ALL ATTENDANCE RULE CHECKS PASSED
rollback;
