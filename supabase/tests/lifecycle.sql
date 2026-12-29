-- One person's whole life in the database: add -> first sign-in -> normal use -> abuse attempts -> deactivate -> clean up.
-- Plain SQL, one transaction, rolled back. Run by scripts/db.sh test (after rls.sql and security.sql).
-- The same steps, done by hand on staging with real accounts, are in docs/go-live-checklist-31-dec.md (part B).
\ir fixtures.sql

-- ids used here: auth ...a7 / profile ...b7 is the new person; ...a3 / ...b3 is another employee (the "victim").
-- Other fixtures: admin a1/b1, super user a2/b2, workplace c1 (near 15.5, 73.8), c2 (not assigned to the new person).

-- ================= 1. ADD (what provision-user does, with the service role) =================
insert into auth.users(id, email, raw_app_meta_data)
  values ('00000000-0000-0000-0000-0000000000a7', 'life@t', '{"arna_provisioned":true}');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password)
  values ('00000000-0000-0000-0000-0000000000b7', '00000000-0000-0000-0000-0000000000a7', '+919000000007', 'Life Tester', 'employee', true);
-- a profile row creates its (empty) job record by itself; fill it in
update public.employee_details set employee_code = 'LIFE-7', job_title = 'Tester', joined_on = current_date
 where employee_id = '00000000-0000-0000-0000-0000000000b7';
insert into public.employee_workplaces(employee_id, workplace_id)
  values ('00000000-0000-0000-0000-0000000000b7', '00000000-0000-0000-0000-0000000000c1');

select test.check('L1 the new person exists and must change the password',
  (select must_change_password and is_active and role = 'employee' from public.profiles where id = '00000000-0000-0000-0000-0000000000b7'));
select test.fails('L2 a second account with the same phone number is refused',
  $$insert into public.profiles(auth_user_id, phone_e164, full_name, role) values ('00000000-0000-0000-0000-0000000000a6', '+919000000007', 'Twin', 'employee')$$, '23505');
select test.fails('L3 a second person with the same employee code is refused (any case)',
  $$update public.employee_details set employee_code = 'life-7' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$, '23505');

-- ================= 2. FIRST SIGN-IN: the password gate =================
select test.login('00000000-0000-0000-0000-0000000000a7');
select test.check('L4 before the new password the person sees only their own profile', (select count(*) from public.profiles) = 1);
select test.check('L5 ...and no workplace, shift or schedule', (select count(*) from public.workplaces) + (select count(*) from public.shifts) = 0);
select test.fails('L6 ...and cannot check in yet',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 10, null, 'life-0000')$$, '42501');
select test.check('L7 the person cannot switch the password gate off by hand (0 rows)',
  test.affected($$update public.profiles set must_change_password = false where id = '00000000-0000-0000-0000-0000000000b7'$$) = 0);
select test.logout();

-- Auth changing the password fires the trigger that clears the flag and writes the audit row.
update auth.users set encrypted_password = 'changed' where id = '00000000-0000-0000-0000-0000000000a7';
select test.check('L8 changing the password clears the gate and is audited',
  not (select must_change_password from public.profiles where id = '00000000-0000-0000-0000-0000000000b7')
  and exists (select 1 from test.audits() where action = 'auth.password_changed' and entity_id = '00000000-0000-0000-0000-0000000000b7'));

-- ================= 3. NORMAL USE =================
select test.login('00000000-0000-0000-0000-0000000000a7');
select test.check('L9 now the person sees only their own workplace', (select count(*) from public.workplaces) = 1);
select test.check('L10 check-in at the workplace works',
  (select event_type = 'check_in' from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 10, null, 'life-0001')));
select test.check('L11 a retried tap (same key) adds no second row',
  (select count(*) from public.attendance_events where idempotency_key = 'life-0001') = 1
  and (select (public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 10, null, 'life-0001')).id)
      = (select id from public.attendance_events where idempotency_key = 'life-0001'));
-- text typed by a person is stored as text, never run
select test.check('L12 check-out with an SQL-looking note stores it literally',
  (select checkout_note = $n$x'); drop table public.profiles; --$n$
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.5, 73.8, 10, null, 'life-0002',
                                   p_note => $n$x'); drop table public.profiles; --$n$)));
select test.check('L13 ...and the profiles table is still there', to_regclass('public.profiles') is not null);
select test.logout();

-- ================= 4. ABUSE ATTEMPTS by this person (an employee) =================
select test.login('00000000-0000-0000-0000-0000000000a7');
select test.check('L14 cannot make themselves Admin (0 rows)', test.affected($$update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000b7'$$) = 0);
select test.check('L15 cannot make themselves Super User (0 rows)', test.affected($$update public.profiles set role = 'super_user' where id = '00000000-0000-0000-0000-0000000000b7'$$) = 0);
select test.check('L16 cannot change own phone, name or active flag (0 rows)',
  test.affected($$update public.profiles set phone_e164 = '+919999999999', full_name = 'Boss', is_active = true where id = '00000000-0000-0000-0000-0000000000b7'$$) = 0);
select test.check('L17 cannot change own job record (0 rows)', test.affected($$update public.employee_details set employment_status = 'working', job_title = 'Owner'$$) = 0);
select test.fails('L18 cannot create a profile for someone else',
  $$insert into public.profiles(auth_user_id, phone_e164, full_name, role) values ('00000000-0000-0000-0000-0000000000a6', '+919000000088', 'Ghost', 'employee')$$, '42501');
select test.check('L19 cannot read other people''s profiles', (select count(*) from public.profiles where id <> '00000000-0000-0000-0000-0000000000b7') = 0);
select test.check('L20 cannot read other people''s attendance', (select count(*) from public.attendance_events where employee_id <> '00000000-0000-0000-0000-0000000000b7') = 0);
select test.check('L21 cannot read the audit log, pay, reset requests or app errors',
  (select count(*) from public.audit_logs) + (select count(*) from public.pay_rates) + (select count(*) from public.pay_adjustments)
  + (select count(*) from public.password_reset_requests) + (select count(*) from public.app_errors) = 0);
select test.check('L22 cannot read other people''s notifications or push tokens',
  (select count(*) from public.notifications where recipient_id <> '00000000-0000-0000-0000-0000000000b7') + (select count(*) from public.push_tokens where profile_id <> '00000000-0000-0000-0000-0000000000b7') = 0);
select test.fails('L23 cannot write an attendance row directly',
  $$insert into public.attendance_events(employee_id, event_type, verification) values ('00000000-0000-0000-0000-0000000000b7', 'check_in', 'verified')$$, '42501');
select test.fails('L24 cannot write attendance for someone else through the function',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.6, 73.9, 10, null, 'life-0003')$$, '42501');
select test.check('L25 cannot rewrite history (0 rows)',
  test.affected($$update public.attendance_events set occurred_at = occurred_at - interval '3 hours' where employee_id = '00000000-0000-0000-0000-0000000000b7'$$) = 0);
select test.check('L26 cannot delete history (0 rows), and both rows are still there',
  test.affected($$delete from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b7'$$) = 0
  and (select count(*) from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b7') = 2);
select test.fails('L27 cannot set pay', $$select public.set_pay_rate('00000000-0000-0000-0000-0000000000b7', 'monthly', 9999900, current_date)$$, '42501');
select test.fails('L28 cannot see the salary draft', $$select * from public.salary_draft(current_date)$$, '42501');
select test.fails('L29 cannot hand out work',
  $$select public.create_assigned_items('task', 'x', null, array['00000000-0000-0000-0000-0000000000b3']::uuid[], null, true)$$, '42501');
select test.fails('L30 cannot change a weekly schedule',
  $$select * from public.set_weekly_schedule('00000000-0000-0000-0000-0000000000b7', '[]'::jsonb, current_date + 2)$$, '42501');
select test.fails('L31 cannot start the nightly jobs by hand', $$select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b7', current_date)$$, '42501');
select test.logout();

-- Nobody signed in at all
select test.anon();
select test.check('L32 a stranger sees none of this person''s data',
  (select count(*) from public.profiles) + (select count(*) from public.attendance_events) + (select count(*) from public.employee_details) = 0);
select test.fails('L33 a stranger cannot check in',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 10, null, 'life-9999')$$, '42501');
select test.logout();

-- Management cannot be abused either: a Super User cannot touch the single Admin or create a second one
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('L34 a Super User cannot demote or edit the Admin (0 rows)',
  test.affected($$update public.profiles set role = 'employee', is_active = false where role = 'admin'$$) = 0);
select test.logout();

-- ================= 5. DEACTIVATE (what admin-user-ops set_active does) =================
update public.profiles set is_active = false where id = '00000000-0000-0000-0000-0000000000b7';
update public.employee_details set employment_status = 'left' where employee_id = '00000000-0000-0000-0000-0000000000b7';

select test.login('00000000-0000-0000-0000-0000000000a7');
select test.check('L35 a deactivated person sees nothing', (select count(*) from public.profiles) + (select count(*) from public.workplaces) + (select count(*) from public.attendance_events) = 0);
select test.fails('L36 ...and cannot check in',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 10, null, 'life-0004')$$, '42501');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('L37 their history is kept for management', (select count(*) from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b7') = 2);
select test.fails('L38 an inactive person cannot be given new work',
  $$select public.create_assigned_items('task', 'x', null, array['00000000-0000-0000-0000-0000000000b7']::uuid[], null, true)$$, 'P0002');
select test.logout();

select test.fails('L39 the profile cannot be deleted while history exists', $$delete from public.profiles where id = '00000000-0000-0000-0000-0000000000b7'$$, '23503');
select test.fails('L40 the sign-in cannot be deleted while the profile exists', $$delete from auth.users where id = '00000000-0000-0000-0000-0000000000a7'$$, '23503');

-- reactivation brings access back (a person can return)
update public.profiles set is_active = true where id = '00000000-0000-0000-0000-0000000000b7';
select test.login('00000000-0000-0000-0000-0000000000a7');
select test.check('L41 a reactivated person sees their own profile again', (select count(*) from public.profiles) = 1);
select test.logout();


-- ================= 6. ONE PERSON'S OWN CHECKLIST (0060) =================
delete from public.schedule_overrides where employee_id in ('00000000-0000-0000-0000-0000000000b7', '00000000-0000-0000-0000-0000000000b3') and override_date = (now() at time zone 'Asia/Kolkata')::date;
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
  values ('00000000-0000-0000-0000-0000000000b7', (now() at time zone 'Asia/Kolkata')::date, false, '00000000-0000-0000-0000-0000000000d1'),
         ('00000000-0000-0000-0000-0000000000b3', (now() at time zone 'Asia/Kolkata')::date, false, '00000000-0000-0000-0000-0000000000d1');
create temp table pt(k text primary key, id uuid) on commit drop;
grant all on pt to authenticated;

-- these cases are about next-day starts (from 1 Jan 2027 for a Super User), so switch the 0073 window off; rolled back
create or replace function public.task_starts_today(p_day date) returns boolean language sql stable set search_path = '' as $$ select false $$;
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
-- b7 was made today in this test, so their first tasks can start today
insert into pt values ('mine', public.save_person_task('00000000-0000-0000-0000-0000000000b7', null, 'Water plants', null, '{"kind":"daily"}', null, true, true));
insert into pt values ('later', public.save_person_task('00000000-0000-0000-0000-0000000000b7', null, 'From tomorrow', null, '{"kind":"daily"}', null, true));
insert into pt values ('asreq', public.save_person_task('00000000-0000-0000-0000-0000000000b7', null, 'Spill', null, '{"kind":"as_required"}', null, true));
select public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date);
select test.check('P1 a new person''s first task is on today; a later one is not',
  (select count(*) filter (where title_snapshot = 'Water plants') = 1 and count(*) filter (where title_snapshot in ('From tomorrow', 'Spill')) = 0
     from public.checklist_occurrences where employee_id = '00000000-0000-0000-0000-0000000000b7' and scheduled_date = (now() at time zone 'Asia/Kolkata')::date));
select test.fails('P2 one person''s task cannot be given to someone else',
  format($$select public.set_checklist_assignment(%L, %L, true)$$, (select id from pt where k = 'mine'), '00000000-0000-0000-0000-0000000000b3'), '55000');
insert into pt values ('mine2', public.save_person_task('00000000-0000-0000-0000-0000000000b7', (select id from pt where k = 'mine'), 'Water all plants', null, '{"kind":"daily"}', '10:00', false));
select public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date);
select test.check('P3 an edit leaves today''s line and adds no second one',
  (select count(*) = 1 and bool_and(title_snapshot = 'Water plants' and not required_snapshot) from public.checklist_occurrences
    where employee_id = '00000000-0000-0000-0000-0000000000b7' and scheduled_date = (now() at time zone 'Asia/Kolkata')::date and title_snapshot like 'Water%'));
select test.check('P4 ...and the new version starts tomorrow',
  (select starts_on = (now() at time zone 'Asia/Kolkata')::date + 1 from public.checklist_assignments
    where item_id = (select id from pt where k = 'mine2') and is_active));
select public.remove_person_task('00000000-0000-0000-0000-0000000000b7', (select id from pt where k = 'later'));
select test.check('P5 deleting a task that has not started works and it never appears',
  (select not is_active and ends_on is null from public.checklist_assignments where item_id = (select id from pt where k = 'later')));
select test.check('P6 every change is recorded with old and new',
  (select count(*) from public.checklist_changes where employee_id = '00000000-0000-0000-0000-0000000000b7') = 5
  and exists (select 1 from public.checklist_changes where action = 'edit' and before ->> 'title' = 'Water plants'
               and after ->> 'title' = 'Water all plants' and actor_id = '00000000-0000-0000-0000-0000000000b2'));
select test.fails('P10 the record cannot be changed', $$delete from public.checklist_changes$$);

-- a shared duty edited for one person leaves the other's alone
insert into pt select 'shared', (public.save_checklist_item(null, 'Shared duty', null, '{"kind":"daily"}', null, true, 'active')).id;
select public.set_checklist_assignment((select id from pt where k = 'shared'), '00000000-0000-0000-0000-0000000000b7', true);
select public.set_checklist_assignment((select id from pt where k = 'shared'), '00000000-0000-0000-0000-0000000000b3', true);
insert into pt values ('fork', public.save_person_task('00000000-0000-0000-0000-0000000000b7', (select id from pt where k = 'shared'), 'My own duty', null, '{"kind":"daily"}', null, true));
select test.check('P7 editing a shared duty for one person copies it for them only',
  (select title from public.checklist_items where id = (select id from pt where k = 'shared')) = 'Shared duty'
  and (select item_id from public.checklist_assignments where employee_id = '00000000-0000-0000-0000-0000000000b3' and is_active and item_id = (select id from pt where k = 'shared')) is not null
  and (select owner_id from public.checklist_items where id = (select id from pt where k = 'fork')) = '00000000-0000-0000-0000-0000000000b7');
insert into pt values ('copied', null);
select public.copy_checklist_assignments('00000000-0000-0000-0000-0000000000b7', '00000000-0000-0000-0000-0000000000b3');
select test.check('P8 copying duties gives the other person their own copy',
  exists (select 1 from public.checklist_items where title = 'My own duty' and owner_id = '00000000-0000-0000-0000-0000000000b3'));
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a7');
select test.fails('P9 an employee cannot add or delete their own tasks',
  $$select public.save_person_task('00000000-0000-0000-0000-0000000000b7', null, 'x', null, '{"kind":"daily"}', null, true)$$, '42501');
select test.check('P11 an employee cannot read the record', (select count(*) from public.checklist_changes) = 0);
select test.logout();
-- ================= 7. THE MONTHLY TASK DAY (the 15th) =================
-- the 15th of next month, a working day for b7
create temp table md(d date) on commit drop;
insert into md values ((date_trunc('month', (now() at time zone 'Asia/Kolkata')::date) + interval '1 month 14 days')::date);
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
  select '00000000-0000-0000-0000-0000000000b7', d + k, false, '00000000-0000-0000-0000-0000000000d1' from md, generate_series(0, 5) k
  on conflict (employee_id, override_date) do update set is_off = false, shift_id = excluded.shift_id;
grant all on pt, md to authenticated;
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
insert into pt values ('m3', public.save_person_task('00000000-0000-0000-0000-0000000000b7', null, 'Third', null, '{"kind":"monthly","day":3}', null, true));
insert into pt values ('m15', public.save_person_task('00000000-0000-0000-0000-0000000000b7', null, 'Fifteenth', null, '{"kind":"monthly","day":15}', null, true));
insert into pt values ('m20', public.save_person_task('00000000-0000-0000-0000-0000000000b7', null, 'Twentieth', null, '{"kind":"monthly","day":20}', null, true));
select test.logout();
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b7', d) from md;
select test.check('M1 on the 15th every monthly task is listed',
  (select count(*) from public.checklist_occurrences o, md where o.employee_id = '00000000-0000-0000-0000-0000000000b7' and o.scheduled_date = md.d
    and o.title_snapshot in ('Third', 'Fifteenth', 'Twentieth')) = 3);
select test.check('M2 the 15th one is required; the others are optional extras',
  (select bool_and(case when title_snapshot = 'Fifteenth' then required_snapshot and not extra else extra and not required_snapshot end)
     from public.checklist_occurrences o, md where o.employee_id = '00000000-0000-0000-0000-0000000000b7' and o.scheduled_date = md.d
      and o.title_snapshot in ('Third', 'Fifteenth', 'Twentieth')));
update public.checklist_occurrences o set status = 'completed', completed_at = now(), completed_by = '00000000-0000-0000-0000-0000000000b7'
  from md where o.employee_id = '00000000-0000-0000-0000-0000000000b7' and o.scheduled_date = md.d and o.title_snapshot = 'Twentieth';
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b7', d + 5) from md;
select test.check('M3 ticked on the 15th, it is not listed again on the 20th',
  not exists (select 1 from public.checklist_occurrences o, md where o.employee_id = '00000000-0000-0000-0000-0000000000b7' and o.scheduled_date = md.d + 5
               and o.title_snapshot = 'Twentieth'));
-- off on the 15th: the extra lines move to the first working day after it (0063)
create temp table md2(d date) on commit drop;
insert into md2 values ((date_trunc('month', (now() at time zone 'Asia/Kolkata')::date) + interval '2 months 14 days')::date);
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
  select '00000000-0000-0000-0000-0000000000b7', d + k, k = 0, case when k = 0 then null else '00000000-0000-0000-0000-0000000000d1'::uuid end
    from md2, generate_series(0, 3) k
  on conflict (employee_id, override_date) do update set is_off = excluded.is_off, shift_id = excluded.shift_id;
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b7', d) from md2;
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b7', d + 1) from md2;
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b7', d + 2) from md2;
select test.check('M4 off on the 15th: nothing is listed that day',
  not exists (select 1 from public.checklist_occurrences o, md2 where o.employee_id = '00000000-0000-0000-0000-0000000000b7' and o.scheduled_date = md2.d));
select test.check('M5 the monthly tasks show as optional extras on the first working day after the 15th',
  (select count(*) from public.checklist_occurrences o, md2 where o.employee_id = '00000000-0000-0000-0000-0000000000b7' and o.scheduled_date = md2.d + 1
    and o.title_snapshot in ('Third', 'Twentieth') and o.extra and not o.required_snapshot) = 2);
select test.check('M6 ...and only that day, not again the day after',
  not exists (select 1 from public.checklist_occurrences o, md2 where o.employee_id = '00000000-0000-0000-0000-0000000000b7' and o.scheduled_date = md2.d + 2
               and o.extra));
-- working on the 15th: no second set of extras later that month
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b7', d + 1) from md;
select test.check('M7 someone who worked on the 15th gets no extras on the 16th',
  not exists (select 1 from public.checklist_occurrences o, md where o.employee_id = '00000000-0000-0000-0000-0000000000b7' and o.scheduled_date = md.d + 1
               and o.extra));
-- ================= 8. ADD, EDIT, DELETE: double taps and the last task =================
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
insert into pt values ('e1', public.save_person_task('00000000-0000-0000-0000-0000000000b7', null, 'Tap', null, '{"kind":"daily"}', null, true));
insert into pt values ('e2', public.save_person_task('00000000-0000-0000-0000-0000000000b7', (select id from pt where k = 'e1'), 'Tap twice', null, '{"kind":"daily"}', null, true));
-- a task that has not started yet is changed in place, so saving the same edit again must not add a copy
select public.save_person_task('00000000-0000-0000-0000-0000000000b7', (select id from pt where k = 'e2'), 'Tap twice', null, '{"kind":"daily"}', null, true);
select test.check('D1 the same edit sent twice leaves one task',
  (select count(*) from public.checklist_assignments x join public.checklist_items i on i.id = x.item_id
    where x.employee_id = '00000000-0000-0000-0000-0000000000b7' and x.is_active and i.title like 'Tap%') = 1);
select public.remove_person_task('00000000-0000-0000-0000-0000000000b7', (select id from pt where k = 'e2'));
select test.fails('D2 the same delete sent twice is refused',
  format($$select public.remove_person_task('00000000-0000-0000-0000-0000000000b7', %L)$$, (select id from pt where k = 'e2')), 'P0002');
select public.remove_person_task('00000000-0000-0000-0000-0000000000b7', a.item_id)
  from (select item_id from public.checklist_assignments where employee_id = '00000000-0000-0000-0000-0000000000b7' and is_active) a;
select test.check('D3 every task, the last one too, can be deleted',
  not exists (select 1 from public.checklist_assignments where employee_id = '00000000-0000-0000-0000-0000000000b7' and is_active));
select test.logout();
do $$ begin raise notice 'ALL LIFECYCLE TESTS PASSED'; end $$;
rollback;
