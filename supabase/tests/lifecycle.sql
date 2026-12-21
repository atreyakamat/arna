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
  and exists (select 1 from public.audit_logs where action = 'auth.password_changed' and entity_id = '00000000-0000-0000-0000-0000000000b7'));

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

do $$ begin raise notice 'ALL LIFECYCLE TESTS PASSED'; end $$;
rollback;
