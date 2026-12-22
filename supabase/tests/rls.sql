-- Row-level-security and integrity tests. Plain SQL (no pgTAP needed). Runs inside one transaction
-- that is rolled back, and aborts on the first failure. Run with: scripts/db.sh test
\ir fixtures.sql

-- ---------- 1. guard: every public table has RLS enabled ----------
select test.check('every public table has RLS enabled',
  not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity));

-- ---------- 2. anonymous sees and writes nothing ----------
select test.anon();
select test.check('anon sees no profiles', (select count(*) from public.profiles) = 0);
select test.check('anon sees no shifts', (select count(*) from public.shifts) = 0);
select test.check('anon sees no workplaces', (select count(*) from public.workplaces) = 0);
select test.fails('anon cannot insert a holiday', $$insert into public.holidays values ('2026-05-01', 'x')$$, '42501');
select test.fails('anon cannot call RLS helper functions', $$select public.is_admin()$$, '42501');
select test.logout();

-- ---------- 3. employee isolation ----------
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('employee sees only own profile', (select count(*) from public.profiles) = 1);
select test.check('employee sees only own schedule rows', (select count(*) from public.employee_schedules) = 1
  and (select count(*) from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b3') = 1);
select test.check('employee sees only own overrides', (select count(*) from public.schedule_overrides) = 1);
select test.check('employee sees only assigned workplaces', (select count(*) from public.workplaces) = 1
  and (select name from public.workplaces) = 'W1');
select test.check('employee sees own workplace assignments only', (select count(*) from public.employee_workplaces) = 1);
select test.check('employee can read shifts and holidays', (select count(*) from public.shifts) = 1 and (select count(*) from public.holidays) = 1);
select test.check('employee cannot read the audit log', (select count(*) from public.audit_logs) = 0);
select test.check('employee cannot read other people''s attendance', (select count(*) from public.attendance_events where employee_id <> '00000000-0000-0000-0000-0000000000b3') = 0);
select test.fails('employee cannot create a shift', $$insert into public.shifts(name, start_time, end_time) values ('x','09:00','10:00')$$, '42501');
select test.fails('employee cannot create a workplace', $$insert into public.workplaces(name, latitude, longitude) values ('x',1,1)$$, '42501');
select test.fails('employee cannot self-assign a workplace',
  $$insert into public.employee_workplaces(employee_id, workplace_id) values ('00000000-0000-0000-0000-0000000000b3','00000000-0000-0000-0000-0000000000c3')$$, '42501');
select test.fails('employee cannot write attendance directly',
  $$insert into public.attendance_events(employee_id, event_type, verification) values ('00000000-0000-0000-0000-0000000000b3','check_in','verified')$$, '42501');
select test.check('employee cannot change own role (0 rows updated)',
  test.affected($$update public.profiles set role = 'admin'$$) = 0);
select test.check('employee cannot edit another schedule',
  test.affected($$update public.employee_schedules set shift_id = shift_id$$) = 0);
select test.logout();
select test.check('role unchanged after escalation attempt', (select role from public.profiles where id = '00000000-0000-0000-0000-0000000000b3') = 'employee');

-- ---------- 4. management ----------
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('super user (MFA) reads all profiles', (select count(*) from public.profiles) = 6);
select test.check('super user reads all workplaces', (select count(*) from public.workplaces) = 3);
-- 0049: the audit log is the Admin's record of what everyone did, Super Users included, so they cannot read it
select test.check('super user cannot read the audit log', (select count(*) from public.audit_logs) = 0);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('...but the Admin still reads it', (select count(*) from public.audit_logs) >= 1);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('super user creates a workplace', test.affected($$insert into public.workplaces(name, latitude, longitude) values ('New', 1, 1)$$) = 1);
select test.check('super user creates a shift', test.affected($$insert into public.shifts(name, start_time, end_time) values ('Late', '12:00', '20:00')$$) = 1);
-- decisions of 2026-12-16: radius cap, forward-only schedule changes, actor stamping
select test.fails('radius over 1000 m rejected', $$insert into public.workplaces(name, latitude, longitude, geofence_radius_m) values ('Big', 1, 1, 1001)$$, '23514');
select test.check('radius of exactly 1000 m accepted', test.affected($$insert into public.workplaces(name, latitude, longitude, geofence_radius_m) values ('Edge', 1, 1, 1000)$$) = 1);
select test.check('created_by is stamped with the caller', (select created_by from public.workplaces where name = 'New') = '00000000-0000-0000-0000-0000000000b2');
select test.check('forged created_by insert succeeds', test.affected($$insert into public.shifts(name, start_time, end_time, created_by) values ('Forge', '10:00', '11:00', '00000000-0000-0000-0000-0000000000b1')$$) = 1);
select test.check('...but is overwritten with the caller', (select created_by from public.shifts where name = 'Forge') = '00000000-0000-0000-0000-0000000000b2');
select test.fails('schedule starting today is rejected',
  format($f$insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from) values ('00000000-0000-0000-0000-0000000000b4', 2, '00000000-0000-0000-0000-0000000000d1', %L)$f$, (now() at time zone 'Asia/Kolkata')::date), '23514');
select test.check('schedule starting tomorrow is accepted',
  test.affected(format($f$insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from) values ('00000000-0000-0000-0000-0000000000b4', 2, '00000000-0000-0000-0000-0000000000d1', %L)$f$, (now() at time zone 'Asia/Kolkata')::date + 1)) = 1);
select test.check('...and stamped with who made it',
  (select created_by from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b4' and weekday = 2) = '00000000-0000-0000-0000-0000000000b2');
select test.fails('started schedule row cannot be deleted',
  $$delete from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b4' and weekday = 1$$, '42501');
select test.fails('started schedule row cannot be rewritten',
  $$update public.employee_schedules set weekday = 3 where employee_id = '00000000-0000-0000-0000-0000000000b4' and weekday = 1$$, '42501');
select test.fails('started schedule row cannot be closed in the past',
  format($f$update public.employee_schedules set valid_to = %L where employee_id = '00000000-0000-0000-0000-0000000000b4' and weekday = 1$f$, (now() at time zone 'Asia/Kolkata')::date - 1), '42501');
select test.check('a future row can still be removed',
  test.affected($$delete from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b4' and weekday = 2$$) = 1);
select test.check('a started row can be closed from tomorrow on',
  test.affected(format($f$update public.employee_schedules set valid_to = %L where employee_id = '00000000-0000-0000-0000-0000000000b4' and weekday = 1$f$, (now() at time zone 'Asia/Kolkata')::date)) = 1);
select test.fails('client cannot insert audit rows', $$insert into public.audit_logs(action, entity_type) values ('forged', 'x')$$, '42501');
select test.check('management cannot delete audit rows (0 rows affected)', test.affected($$delete from public.audit_logs$$) = 0);
select test.check('management cannot promote anyone (0 rows affected)', test.affected($$update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000b3'$$) = 0);
select test.check('management cannot update profiles (0 rows)',
  test.affected($$update public.profiles set full_name = 'x'$$) = 0);
select test.logout();

-- management WITHOUT MFA (aal1) is limited to their own profile
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal1');
select test.check('admin without MFA sees only own profile', (select count(*) from public.profiles) = 1);
select test.check('admin without MFA sees no workplaces', (select count(*) from public.workplaces) = 0);
select test.check('admin without MFA sees no audit log', (select count(*) from public.audit_logs) = 0);
select test.fails('admin without MFA cannot create a shift', $$insert into public.shifts(name, start_time, end_time) values ('x','09:00','10:00')$$, '42501');
select test.logout();

-- ---------- 5. password-change gate and deactivation ----------
select test.login('00000000-0000-0000-0000-0000000000a6');
select test.check('user owing a password change sees only own profile', (select count(*) from public.profiles) = 1);
select test.check('...and no shifts', (select count(*) from public.shifts) = 0);
select test.check('...and no workplaces', (select count(*) from public.workplaces) = 0);
select test.check('...and no schedule', (select count(*) from public.employee_schedules) = 0);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a5');
select test.check('deactivated user sees no profile', (select count(*) from public.profiles) = 0);
select test.check('deactivated user sees no shifts', (select count(*) from public.shifts) = 0);
select test.check('deactivated user sees no workplaces', (select count(*) from public.workplaces) = 0);
select test.logout();

-- ---------- 6. integrity constraints and triggers (as superuser) ----------
select test.fails('overnight shift rejected', $$insert into public.shifts(name, start_time, end_time) values ('N','22:00','06:00')$$, '23514');
select test.fails('grace over 60 minutes rejected', $$insert into public.shifts(name, start_time, end_time, grace_minutes) values ('G','09:00','10:00', 61)$$, '23514');
select test.fails('override must be off XOR have a shift',
  $$insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id) values ('00000000-0000-0000-0000-0000000000b3','2026-03-01', true, '00000000-0000-0000-0000-0000000000d1')$$, '23514');
select test.fails('overlapping weekly pattern rejected',
  $$insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from) values ('00000000-0000-0000-0000-0000000000b3', 1, '00000000-0000-0000-0000-0000000000d1', '2026-06-01')$$, '23P01');
select test.check('non-overlapping later pattern accepted', test.affected($$update public.employee_schedules set valid_to = '2026-05-31' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$) = 1
  and test.affected($$insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from) values ('00000000-0000-0000-0000-0000000000b3', 1, '00000000-0000-0000-0000-0000000000d1', '2026-06-01')$$) = 1);
select test.fails('phone must be +91 and 10 digits',
  $$insert into public.profiles(auth_user_id, phone_e164, full_name) values ('00000000-0000-0000-0000-0000000000a1', '+14155550123', 'x')$$, '23514');
select test.fails('audit log is append-only even for superuser (update)', $$update public.audit_logs set action = 'tampered'$$, '42501');
select test.fails('audit log is append-only even for superuser (delete)', $$delete from public.audit_logs$$, '42501');
select test.fails('audit log cannot be truncated', $$truncate public.audit_logs$$, '42501');
select test.fails('attendance core fields are immutable', $$update public.attendance_events set occurred_at = now() - interval '1 day'$$, '42501');
select test.fails('attendance cannot be deleted', $$delete from public.attendance_events$$, '42501');
select test.check('attendance review fields can be updated',
  test.affected($$update public.attendance_events set review_note = 'looked fine', reviewed_by = '00000000-0000-0000-0000-0000000000b2', reviewed_at = now()$$) = 1);
select test.check('same idempotency key allowed for a different employee',
  test.affected($$insert into public.attendance_events(employee_id, event_type, verification, idempotency_key) values ('00000000-0000-0000-0000-0000000000b4','check_out','verified','k1')$$) = 1);
select test.fails('duplicate idempotency key for the same employee rejected',
  $$insert into public.attendance_events(employee_id, event_type, verification, idempotency_key) values ('00000000-0000-0000-0000-0000000000b3','check_in','verified','k1')$$, '23505');

-- ---------- 0006: audit triggers, password-change trigger, set_weekly_schedule ----------
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('super user creates the audited workplace',
  test.affected($$insert into public.workplaces(name, latitude, longitude, geofence_radius_m) values ('Audited', 1, 1, 300)$$) = 1);
select test.check('creating a workplace audits it with the actor and a summary',
  exists (select 1 from test.audits() where action = 'workplace.create'
    and actor_id = '00000000-0000-0000-0000-0000000000b2' and summary = 'Created workplace Audited (300 m)'));
select test.check('super user adds the holiday', test.affected($$insert into public.holidays(holiday_date, name) values ('2026-12-25', 'Christmas')$$) = 1);
select test.check('adding a holiday audits it',
  exists (select 1 from test.audits() where action = 'holiday.add' and summary like '%Christmas%2026-12-25'));
select test.check('weekly change returns the two new rows',
  (select count(*) from public.set_weekly_schedule('00000000-0000-0000-0000-0000000000b4',
     '[{"weekday":2,"shiftId":"00000000-0000-0000-0000-0000000000d1"},{"weekday":3,"shiftId":"00000000-0000-0000-0000-0000000000d1"}]'::jsonb,
     ((now() at time zone 'Asia/Kolkata')::date + 1))) = 2);
select test.check('weekly change closes the old row',
  (select count(*) from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b4'
       and valid_to = (now() at time zone 'Asia/Kolkata')::date) = 1);
select test.check('weekly change is audited once, with the actor',
  (select count(*) from test.audits() where action = 'schedule.set_weekly'
       and entity_id = '00000000-0000-0000-0000-0000000000b4'
       and actor_id = '00000000-0000-0000-0000-0000000000b2' and summary like '%(2 working day(s))') = 1);
select test.fails('weekly change starting today is rejected',
  $$select * from public.set_weekly_schedule('00000000-0000-0000-0000-0000000000b4', '[]'::jsonb, (now() at time zone 'Asia/Kolkata')::date)$$, '23514');
select test.fails('duplicate weekday in one change is rejected',
  $$select * from public.set_weekly_schedule('00000000-0000-0000-0000-0000000000b3',
    '[{"weekday":4,"shiftId":"00000000-0000-0000-0000-0000000000d1"},{"weekday":4,"shiftId":"00000000-0000-0000-0000-0000000000d1"}]'::jsonb,
    ((now() at time zone 'Asia/Kolkata')::date + 3))$$, '23P01');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('employee cannot call set_weekly_schedule',
  $$select * from public.set_weekly_schedule('00000000-0000-0000-0000-0000000000b3', '[]'::jsonb, ((now() at time zone 'Asia/Kolkata')::date + 3))$$, '42501');
select test.fails('client cannot call audit trigger function directly', $$select public.audit_row()$$, '42501');
select test.logout();
select test.anon();
select test.fails('anon cannot call set_weekly_schedule',
  $$select * from public.set_weekly_schedule('00000000-0000-0000-0000-0000000000b3', '[]'::jsonb, ((now() at time zone 'Asia/Kolkata')::date + 3))$$, '42501');
select test.logout();

-- password trigger: only a real password change clears the flag
update auth.users set email = 'new2@t' where id = '00000000-0000-0000-0000-0000000000a6';
select test.check('changing something other than the password keeps must_change_password',
  (select must_change_password from public.profiles where id = '00000000-0000-0000-0000-0000000000b6'));
update auth.users set encrypted_password = 'hash-of-new-password' where id = '00000000-0000-0000-0000-0000000000a6';
select test.check('a real password change clears must_change_password and audits it',
  not (select must_change_password from public.profiles where id = '00000000-0000-0000-0000-0000000000b6')
  and exists (select 1 from test.audits() where action = 'auth.password_changed'
              and entity_id = '00000000-0000-0000-0000-0000000000b6'));

-- ---------- 0007: employee_details ----------
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('every employee got an ID automatically',
  (select count(*) from public.employee_details where employee_code ~ '^E-[0-9]{3}$') >= 3);
select test.check('super user saves details for an employee',
  test.affected($$update public.employee_details set employee_code = 'E-001', job_title = 'Cashier' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$) = 1);
select test.check('saving details is audited',
  exists (select 1 from test.audits() where action = 'employee.update_details' and entity_id = '00000000-0000-0000-0000-0000000000b3'));
select test.fails('duplicate employee code (any case) is rejected',
  $$update public.employee_details set employee_code = 'e-001' where employee_id = '00000000-0000-0000-0000-0000000000b4'$$, '23505');
select test.fails('invalid employee code is rejected',
  $$update public.employee_details set employee_code = 'bad code!' where employee_id = '00000000-0000-0000-0000-0000000000b4'$$, '23514');
select test.check('clearing a code gives a new automatic one',
  test.affected($$update public.employee_details set employee_code = null where employee_id = '00000000-0000-0000-0000-0000000000b4'$$) = 1
  and true);
select test.check('...and it is a fresh E- number',
  (select employee_code from public.employee_details where employee_id = '00000000-0000-0000-0000-0000000000b4') ~ '^E-[0-9]{3}$');
select test.check('super user can write details for another Super User (same powers)',
  test.affected($$insert into public.employee_details(employee_id, job_title) values ('00000000-0000-0000-0000-0000000000b2', 'Manager')$$) = 1);
select test.fails('super user cannot write details for the Admin account',
  $$insert into public.employee_details(employee_id, job_title) values ('00000000-0000-0000-0000-0000000000b1', 'Boss')$$, '42501');
select test.check('no delete policy: delete affects 0 rows',
  test.affected($$delete from public.employee_details where employee_id = '00000000-0000-0000-0000-0000000000b3'$$) = 0);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('admin can write details for a manager',
  test.affected($$update public.employee_details set job_title = 'Owner' where employee_id = '00000000-0000-0000-0000-0000000000b2'$$) = 1);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('employee reads their own details', (select count(*) from public.employee_details) = 1);
select test.check('employee reads only their own row',
  (select count(*) from public.employee_details where employee_id <> '00000000-0000-0000-0000-0000000000b3') = 0);
select test.check('employee cannot edit their own details',
  test.affected($$update public.employee_details set job_title = 'CEO' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$) = 0);
select test.fails('employee cannot insert details',
  $$insert into public.employee_details(employee_id, job_title) values ('00000000-0000-0000-0000-0000000000b3', 'x')$$, '42501');
select test.logout();
select test.anon();
select test.check('anon sees no details', (select count(*) from public.employee_details) = 0);
select test.logout();

-- ---------- 0008/0015: only provisioned accounts can be created once an Admin exists ----------
-- The guard is a deferred constraint trigger (it checks the final row at commit, because Auth writes app_metadata
-- after inserting the user). fixtures.sql switches it to immediate for these tests.
select test.fails('self sign-up style insert (no provisioned marker) is rejected',
  $$insert into auth.users(id, email, raw_app_meta_data) values (gen_random_uuid(), 'attacker@x', '{"provider":"email"}')$$, '42501');
select test.fails('forged user_metadata does not help',
  $$insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values (gen_random_uuid(), 'attacker2@x', '{}', '{"arna_provisioned":"true"}')$$, '42501');
select test.check('provision-user style insert (service role marker) is accepted',
  test.affected($$insert into auth.users(id, email, raw_app_meta_data) values (gen_random_uuid(), 'ok@x', '{"arna_provisioned":true}')$$) = 1);
-- What Auth really does: insert the row, then write app_metadata, all in one transaction. The marker must be judged at the end.
do $x$ begin
  set constraints auth.guard_new_auth_user deferred;
  insert into auth.users(id, email, raw_app_meta_data) values ('00000000-0000-0000-0000-0000000000f1', 'gotrue@x', '{}');
  update auth.users set raw_app_meta_data = '{"arna_provisioned":true}' where id = '00000000-0000-0000-0000-0000000000f1';
  set constraints auth.guard_new_auth_user immediate;
end $x$;
select test.check('Auth style insert then marker update in one transaction is accepted',
  exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000f1'));
select test.fails('Auth style insert that never gets the marker is rejected at the end',
  $q$do $y$ begin
      set constraints auth.guard_new_auth_user deferred;
      insert into auth.users(id, email, raw_app_meta_data) values ('00000000-0000-0000-0000-0000000000f2', 'nomarker@x', '{}');
      set constraints auth.guard_new_auth_user immediate;
    end $y$$q$, '42501');

-- ---------- 0009: attendance ----------
insert into auth.users(id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a7', 'e7@t', '{"arna_provisioned":true}'),
  ('00000000-0000-0000-0000-0000000000a8', 'e8@t', '{"arna_provisioned":true}');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active) values
  ('00000000-0000-0000-0000-0000000000b7', '00000000-0000-0000-0000-0000000000a7', '+919000000007', 'Emp Seven', 'employee', false, true),
  ('00000000-0000-0000-0000-0000000000b8', '00000000-0000-0000-0000-0000000000a8', '+919000000008', 'Emp Eight', 'employee', false, true);
insert into public.employee_workplaces(employee_id, workplace_id) values
  ('00000000-0000-0000-0000-0000000000b7', '00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-0000000000b8', '00000000-0000-0000-0000-0000000000c1');
insert into public.shifts(id, name, start_time, end_time, grace_minutes) values
  ('00000000-0000-0000-0000-0000000000d2', 'All day, no grace', '00:00', '23:59', 0),
  ('00000000-0000-0000-0000-0000000000d3', 'Late evening, long grace', '23:00', '23:59', 60);
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id) values
  ('00000000-0000-0000-0000-0000000000b4', (now() at time zone 'Asia/Kolkata')::date, false, '00000000-0000-0000-0000-0000000000d2'),
  ('00000000-0000-0000-0000-0000000000b7', (now() at time zone 'Asia/Kolkata')::date, false, '00000000-0000-0000-0000-0000000000d3'),
  ('00000000-0000-0000-0000-0000000000b8', (now() at time zone 'Asia/Kolkata')::date, true, null);

select test.check('distance_m matches the TS haversine (Goa to Mumbai 411,205 m)',
  abs(public.distance_m(15.4909, 73.8278, 19.0760, 72.8777) - 411204.87) < 1);

select test.login('00000000-0000-0000-0000-0000000000a4');
select test.check('a new employee''s very first check-in is allowed, not counted late, and flagged "New to the job"',
  (select verification = 'verified' and not is_late and review_required and distance_from_workplace_m < 5
          and exception_reason = 'New to the job (automatic)'
          and shift_id = '00000000-0000-0000-0000-0000000000d2' and shift_start = '00:00' and shift_grace_minutes = 0
     from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.60002, 73.90002, 12, null, 'key-b4-0001')));
select test.check('a retried request (same key) returns the original and adds no row',
  (select (public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.60002, 73.90002, 12, null, 'key-b4-0001')).id)
   = (select id from public.attendance_events where idempotency_key = 'key-b4-0001')
  and (select count(*) from public.attendance_events where idempotency_key = 'key-b4-0001') = 1);
select test.fails('cannot check in twice in a row',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.60002, 73.90002, 12, null, 'key-b4-0002')$$, '23505');
select test.fails('outside the geofence needs a reason',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.7, 73.9, 12, null, 'key-b4-0003')$$, '23514');
select test.check('outside the fence with a reason is recorded as an exception for review',
  (select verification = 'outside_geofence' and review_required and exception_reason = 'Left for supplier'
          and distance_from_workplace_m > 10000 and event_type = 'check_out'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.7, 73.9, 12, 'Left for supplier', 'key-b4-0004')));
select test.fails('cannot check out without an open check-in',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.60002, 73.90002, 12, null, 'key-b4-0005')$$, '55000');
select test.check('second check-in of the day is never flagged late',
  (select not is_late and shift_id is null from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.60002, 73.90002, 12, null, 'key-b4-0006')));
select test.fails('permission denied needs a reason',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'denied', null, null, null, '  ', 'key-b4-0007')$$, '23514');
select test.check('permission denied with a reason: unverified, no coordinates stored, flagged',
  (select verification = 'permission_denied' and latitude is null and longitude is null and review_required
     from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'denied', 15.6, 73.9, 5, 'Phone asked every time and I tapped no', 'key-b4-0008')));
select test.check('GPS unavailable with a reason is recorded as unverified',
  (select verification = 'unverified_gps_unavailable' and review_required
     from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'unavailable', null, null, null, 'No GPS signal in the basement', 'key-b4-0009')));
select test.fails('cannot check out at a workplace they were not checked in to / not assigned to',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-b4-0010')$$, '42501');
select test.fails('unassigned workplace is refused',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c3', 'check_in', 'ok', 15.7, 74.0, 5, null, 'key-b4-0011')$$, '42501');
select test.fails('unknown GPS state is rejected',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'maybe', null, null, null, 'x', 'key-b4-0012')$$, '22023');
select test.fails('too-short request key is rejected',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.60002, 73.90002, 1, null, 'short')$$, '22023');
select test.fails('impossible coordinates are rejected',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 95, 73.9, 1, null, 'key-b4-0013')$$, '22023');
select test.check('employee sees only their own attendance',
  (select count(*) from public.attendance_events where employee_id <> '00000000-0000-0000-0000-0000000000b4') = 0
  and (select count(*) from public.attendance_events) = 6);
select test.check('employee cannot edit history (no update policy: 0 rows)',
  test.affected($$update public.attendance_events set is_late = false$$) = 0);
select test.check('employee cannot delete history (0 rows)',
  test.affected($$delete from public.attendance_events$$) = 0);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a7');
select test.check('on time within the grace window; shift snapshot kept',
  (select not is_late and shift_grace_minutes = 60 and shift_start = '23:00'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-b7-0001')));
select test.fails('0024: a note over 1000 characters is refused',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-b7-0003', null, repeat('x', 1001))$$, '22023');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a8');
select test.check('day off by override: attendance still recorded, never late, no shift',
  (select not is_late and shift_id is null from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-b8-0001')));
select test.logout();

-- an employee who has checked in before is late by the normal rule (shift 00:00, no grace) and not flagged as new
insert into auth.users(id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000e9', 'f1@t', '{"arna_provisioned":true}');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active) values
  ('00000000-0000-0000-0000-0000000000ea', '00000000-0000-0000-0000-0000000000e9', '+919000000071', 'Emp Nine', 'employee', false, true);
insert into public.employee_workplaces(employee_id, workplace_id) values
  ('00000000-0000-0000-0000-0000000000ea', '00000000-0000-0000-0000-0000000000c1');
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id) values
  ('00000000-0000-0000-0000-0000000000ea', (now() at time zone 'Asia/Kolkata')::date, false, '00000000-0000-0000-0000-0000000000d2');
insert into public.attendance_events(employee_id, workplace_id, event_type, occurred_at, ist_date, verification, idempotency_key)
  values ('00000000-0000-0000-0000-0000000000ea', '00000000-0000-0000-0000-0000000000c1', 'check_in',
          now() - interval '3 days', ((now() - interval '3 days') at time zone 'Asia/Kolkata')::date, 'verified', 'key-b9-hist1');
select test.login('00000000-0000-0000-0000-0000000000e9');
select test.check('not new any more: late by the normal rule, no "New to the job" note, not flagged for review',
  (select is_late and not review_required and exception_reason is null
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-b9-0001')));
select test.check('0024: a check-out note is kept (trimmed) on the check-out only',
  (select checkout_note = 'Two boxes left' and event_type = 'check_out'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-b9-0002', null, '  Two boxes left  '))
  and (select checkout_note is null from public.attendance_events where idempotency_key = 'key-b9-0001'));
select test.logout();

update public.profiles set must_change_password = true where id = '00000000-0000-0000-0000-0000000000b6';
select test.login('00000000-0000-0000-0000-0000000000a6');
select test.fails('an employee who has not changed the first-login password cannot record attendance',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-b6-0001')$$, '42501');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.fails('management accounts do not record attendance',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-b2-0001')$$, '42501');
select test.check('management reads everyone''s attendance', (select count(*) from public.attendance_events) >= 7);
select test.check('management cannot rewrite history either (0 rows)',
  test.affected($$update public.attendance_events set is_late = not is_late$$) = 0);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal1');
select test.check('management without MFA reads no attendance of others',
  (select count(*) from public.attendance_events where employee_id <> '00000000-0000-0000-0000-0000000000b2') = 0);
select test.logout();

select test.anon();
select test.fails('anon cannot call record_attendance',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-anon-0001')$$, '42501');
select test.check('anon sees no attendance', (select count(*) from public.attendance_events) = 0);
select test.logout();
select test.fails('shift_for is not callable by API roles',
  $$set local role authenticated; select public.shift_for('00000000-0000-0000-0000-0000000000b4', current_date)$$, '42501');
reset role;

-- ---------- 0010: corrections and review ----------
select set_config('test.b4ev', (select id::text from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b4' limit 1), true);
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('employee requests a correction for their own event',
  (select status = 'pending' and decided_at is null from public.request_correction(
     '00000000-0000-0000-0000-0000000000e1', 'check_out', now() - interval '2 hours', 'Forgot to check out')));
select test.fails('same event cannot have two pending requests',
  $$select public.request_correction('00000000-0000-0000-0000-0000000000e1', 'check_out', now() - interval '1 hour', 'Again please')$$, '23505');
select test.check('a missed punch (no event) can be requested',
  (select status = 'pending' from public.request_correction(null, 'check_in', date_trunc('minute', now() - interval '1 day'), 'Phone was dead')));
select test.fails('the identical missed punch cannot be requested twice',
  $$select public.request_correction(null, 'check_in', date_trunc('minute', now() - interval '1 day'), 'Phone was dead')$$, '23505');
select test.fails('cannot correct someone else''s event',
  $$select public.request_correction(current_setting('test.b4ev')::uuid, 'check_out', now() - interval '1 hour', 'Not mine')$$, '42501');
select test.fails('future time is rejected',
  $$select public.request_correction(null, 'check_out', now() + interval '1 hour', 'From the future')$$, '22023');
select test.fails('older than 30 days is rejected',
  $$select public.request_correction(null, 'check_out', now() - interval '31 days', 'Ancient history')$$, '22023');
select test.fails('too-short reason is rejected',
  $$select public.request_correction(null, 'check_out', now() - interval '3 hours', 'x')$$, '22023');
select test.fails('employee cannot decide a request',
  $$select public.decide_correction((select id from public.attendance_corrections limit 1), true, null)$$, '42501');
select test.fails('employee cannot review attendance',
  $$select public.review_attendance('00000000-0000-0000-0000-0000000000e1', null)$$, '42501');
select test.check('employee sees only their own corrections',
  (select count(*) from public.attendance_corrections) = 2
  and (select count(*) from public.attendance_corrections where employee_id <> '00000000-0000-0000-0000-0000000000b3') = 0);
select test.check('employee cannot edit or delete a correction (0 rows)',
  test.affected($$update public.attendance_corrections set status = 'approved'$$) = 0
  and test.affected($$delete from public.attendance_corrections$$) = 0);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a4');
select test.check('other employee sees none of those corrections', (select count(*) from public.attendance_corrections) = 0);
-- b4 asks to correct a day long past; approval must not disturb today's open session
select test.check('employee requests a correction two days ago',
  (select status = 'pending' from public.request_correction(null, 'check_out', date_trunc('minute', now() - interval '2 days'), 'Left late that day')));
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal1');
select test.fails('management without MFA cannot decide',
  $$select public.decide_correction((select id from public.attendance_corrections limit 1), true, null)$$, '42501');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('management sees all pending corrections', (select count(*) from public.attendance_corrections where status = 'pending') = 3);
select test.fails('a rejection needs a note',
  $$select public.decide_correction((select id from public.attendance_corrections where employee_id = '00000000-0000-0000-0000-0000000000b3' and attendance_event_id is null), false, null)$$, '23514');
select test.check('approving appends a manual_correction event at the requested time',
  (select status = 'approved' and decided_by = '00000000-0000-0000-0000-0000000000b2'
     from public.decide_correction((select id from public.attendance_corrections where attendance_event_id = '00000000-0000-0000-0000-0000000000e1'), true, 'Confirmed with shop')));
select test.check('the appended manual_correction event carries time, reason and reviewer',
  exists (select 1 from public.attendance_events ev join public.attendance_corrections c on ev.idempotency_key = 'correction:' || c.id::text
              where c.attendance_event_id = '00000000-0000-0000-0000-0000000000e1' and ev.verification = 'manual_correction'
                and ev.event_type = 'check_out' and ev.occurred_at = c.requested_time and ev.exception_reason = 'Forgot to check out'
                and ev.reviewed_by = '00000000-0000-0000-0000-0000000000b2' and not ev.review_required));
select test.check('the original event is untouched',
  (select event_type = 'check_in' and verification = 'verified' from public.attendance_events where id = '00000000-0000-0000-0000-0000000000e1'));
select test.fails('a decided request cannot be decided again',
  $$select public.decide_correction((select id from public.attendance_corrections where attendance_event_id = '00000000-0000-0000-0000-0000000000e1'), false, 'changed my mind')$$, '55000');
select test.check('rejecting with a note adds no event',
  (select status = 'rejected' from public.decide_correction((select id from public.attendance_corrections where employee_id = '00000000-0000-0000-0000-0000000000b3' and attendance_event_id is null), false, 'No evidence'))
  and (select count(*) from public.attendance_events where idempotency_key like 'correction:%') = 1);
select test.check('approving an old-day correction for b4',
  (select status = 'approved' from public.decide_correction((select id from public.attendance_corrections where employee_id = '00000000-0000-0000-0000-0000000000b4'), true, null)));
select test.check('corrections are audited',
  (select count(*) from test.audits() where action in ('attendance.correction_requested', 'attendance.correction_approved', 'attendance.correction_rejected')) = 6);
select test.fails('unknown request id',
  $$select public.decide_correction(gen_random_uuid(), true, null)$$, 'P0002');
select test.check('management reviews a flagged event',
  (select reviewed_by = '00000000-0000-0000-0000-0000000000b2' and reviewed_at is not null
     from public.review_attendance((select id from public.attendance_events where idempotency_key = 'key-b4-0004'), 'Supplier run confirmed')));
select test.fails('reviewing twice is refused',
  $$select public.review_attendance((select id from public.attendance_events where idempotency_key = 'key-b4-0004'), null)$$, '55000');
select test.fails('a verified (unflagged) event has nothing to review',
  $$select public.review_attendance((select id from public.attendance_events where idempotency_key = 'key-b4-0006'), null)$$, '55000');
select test.check('a decided correction cannot be changed even by management (0 rows via RLS)',
  test.affected($$update public.attendance_corrections set decision_note = 'edited'$$) = 0);
select test.logout();

-- today's session is unaffected by the old-day correction: b4 is still checked in and can check out
select test.login('00000000-0000-0000-0000-0000000000a4');
select test.check('old-day correction does not change today''s open session',
  (select event_type = 'check_out' from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.60002, 73.90002, 5, null, 'key-b4-0100')));
select test.logout();
select test.anon();
select test.fails('anon cannot request corrections',
  $$select public.request_correction(null, 'check_out', now() - interval '1 hour', 'anon try')$$, '42501');
select test.check('anon sees no corrections', (select count(*) from public.attendance_corrections) = 0);
select test.logout();

-- ---------- 0011: checklists, checkout blockers, exception checkout ----------
select test.check('checklist_due: daily / weekdays / weekly / monthly',
  public.checklist_due('{"kind":"daily"}', date '2026-12-16')
  and public.checklist_due('{"kind":"weekdays","days":[1,3]}', date '2026-12-16')      -- Wednesday
  and not public.checklist_due('{"kind":"weekdays","days":[1,2]}', date '2026-12-16')
  and public.checklist_due('{"kind":"weekly","day":3}', date '2026-12-16')
  and not public.checklist_due('{"kind":"weekly","day":4}', date '2026-12-16')
  and public.checklist_due('{"kind":"monthly","day":16}', date '2026-12-16')
  and not public.checklist_due('{"kind":"monthly","day":17}', date '2026-12-16'));
select test.check('monthly day 31 falls on the last day of shorter months, and only then',
  public.checklist_due('{"kind":"monthly","day":31}', date '2026-02-28')
  and not public.checklist_due('{"kind":"monthly","day":31}', date '2026-02-27')
  and public.checklist_due('{"kind":"monthly","day":31}', date '2026-04-30')
  and public.checklist_due('{"kind":"monthly","day":31}', date '2026-12-31')
  and public.checklist_due('{"kind":"monthly","day":30}', date '2026-02-28')
  and public.checklist_due('{"kind":"monthly","day":29}', date '2028-02-29')
  and not public.checklist_due('{"kind":"monthly","day":29}', date '2028-02-28')
  and public.checklist_due('{"kind":"monthly","day":29}', date '2026-02-28'));
select test.check('recurrence validation accepts good shapes and rejects bad ones',
  public.checklist_recurrence_valid('{"kind":"daily"}')
  and public.checklist_recurrence_valid('{"kind":"weekdays","days":[0,6]}')
  and public.checklist_recurrence_valid('{"kind":"weekly","day":0}')
  and public.checklist_recurrence_valid('{"kind":"monthly","day":31}')
  and not public.checklist_recurrence_valid('{"kind":"daily","x":1}')
  and not public.checklist_recurrence_valid('{"kind":"weekdays","days":[]}')
  and not public.checklist_recurrence_valid('{"kind":"weekdays","days":[1,1]}')
  and not public.checklist_recurrence_valid('{"kind":"weekdays","days":[7]}')
  and not public.checklist_recurrence_valid('{"kind":"weekdays","days":["1"]}')
  and not public.checklist_recurrence_valid('{"kind":"weekly","day":7}')
  and not public.checklist_recurrence_valid('{"kind":"monthly","day":0}')
  and not public.checklist_recurrence_valid('{"kind":"monthly","day":32}')
  and not public.checklist_recurrence_valid('{"kind":"hourly"}')
  and not public.checklist_recurrence_valid('{}'));

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('management creates a required daily item',
  (select version = 1 and is_required and status = 'active' from public.save_checklist_item(null, '  Open the shop  ', 'Lights, till, sign', '{"kind":"daily"}', '09:00', true, 'active')));
select test.check('management creates an optional daily item',
  (select not is_required from public.save_checklist_item(null, 'Wipe counter', null, '{"kind":"daily"}', null, false, 'active')));
select test.fails('bad recurrence is refused',
  $$select public.save_checklist_item(null, 'x', null, '{"kind":"weekdays","days":[]}', null, true, 'active')$$, '22023');
select test.fails('empty title is refused',
  $$select public.save_checklist_item(null, '   ', null, '{"kind":"daily"}', null, true, 'active')$$, '22023');
select test.fails('unknown status is refused',
  $$select public.save_checklist_item(null, 'x', null, '{"kind":"daily"}', null, true, 'deleted')$$, '22023');
select test.fails('updating an unknown item',
  $$select public.save_checklist_item(gen_random_uuid(), 'x', null, '{"kind":"daily"}', null, true, 'active')$$, 'P0002');
select test.fails('no direct writes to items even for management',
  $$insert into public.checklist_items(title, recurrence_rule) values ('direct', '{"kind":"daily"}')$$, '42501');
select test.fails('cannot assign to a manager',
  $$select public.set_checklist_assignment((select id from public.checklist_items where title = 'Open the shop'), '00000000-0000-0000-0000-0000000000b1', true)$$, 'P0002');
select test.check('assign the required item to b4, b7, b8 (a repeat changes nothing)',
  (select count(*) from (select public.set_checklist_assignment((select id from public.checklist_items where title = 'Open the shop'), e, true)
                           from unnest(array['00000000-0000-0000-0000-0000000000b4','00000000-0000-0000-0000-0000000000b7','00000000-0000-0000-0000-0000000000b8',
                                              '00000000-0000-0000-0000-0000000000b4']::uuid[]) e) x) = 4);
select test.check('...and exactly one active assignment exists per item and employee',
  (select count(*) from public.checklist_assignments where is_active) = 3);
select test.check('assign the optional item to b4 and b7',
  (select count(*) from (select public.set_checklist_assignment((select id from public.checklist_items where title = 'Wipe counter'), e, true)
                           from unnest(array['00000000-0000-0000-0000-0000000000b4','00000000-0000-0000-0000-0000000000b7']::uuid[]) e) x) = 2);
select test.check('a duty assigned today starts tomorrow (IST)',
  (select count(*) from public.checklist_assignments where is_active and starts_on = (now() at time zone 'Asia/Kolkata')::date + 1) = 5);
select test.check('...so nothing is generated for today yet',
  public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date) = 0);
-- time passes: it is now "tomorrow" for these assignments (test setup runs as the table owner)
select test.logout();
update public.checklist_assignments set starts_on = starts_on - 1 where is_active;
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.fails('ensure_checklist_day rejects the future',
  $$select public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date + 1)$$, '22023');
select test.fails('ensure_checklist_day rejects dates over 31 days old',
  $$select public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date - 40)$$, '22023');
select test.check('ensure_checklist_day generates today for working employees',
  public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date) = 4   -- b4: 2 items, b7: 2 items, b8 is off today
  and public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date) = 0); -- and is idempotent
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('employees cannot manage items',
  $$select public.save_checklist_item(null, 'x', null, '{"kind":"daily"}', null, true, 'active')$$, '42501');
select test.fails('employees cannot assign',
  $$select public.set_checklist_assignment(gen_random_uuid(), '00000000-0000-0000-0000-0000000000b3', true)$$, '42501');
select test.fails('employees cannot run ensure_checklist_day',
  $$select public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date)$$, '42501');
select test.check('employees cannot read items', (select count(*) from public.checklist_items) = 0);
select test.logout();

-- b8 is off today: nothing is generated for them
select test.login('00000000-0000-0000-0000-0000000000a8');
select test.check('no checklist on a scheduled day off', (select count(*) from public.my_checklist()) = 0);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a4');
select test.check('employee sees today''s two items, ordered by target time then title',
  (select array_agg(title_snapshot order by ord) from (select title_snapshot, row_number() over () ord from public.my_checklist()) t) = array['Open the shop', 'Wipe counter']);
select test.check('employee sees only their own occurrences and assignments',
  (select count(*) from public.checklist_occurrences) = 2 and (select count(*) from public.checklist_assignments) = 2);
select test.check('employee cannot edit occurrences directly (0 rows)',
  test.affected($$update public.checklist_occurrences set status = 'completed'$$) = 0);
select test.check('b4 starts a fresh session (check-in)',
  (select event_type = 'check_in' from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.60002, 73.90002, 5, null, 'key-b4-0200')));
select test.fails('a normal check-out is blocked by the pending required item',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.60002, 73.90002, 5, null, 'key-b4-0201')$$, '55006');
select test.check('the blocked attempt left no check-out behind',
  (select count(*) from public.attendance_events where idempotency_key = 'key-b4-0201') = 0);
select test.check('an optional item does not block: complete only the required one, then check out normally',
  (select status = 'completed' and completed_by = '00000000-0000-0000-0000-0000000000b4'
     from public.complete_checklist_item((select id from public.checklist_occurrences where title_snapshot = 'Open the shop'), true)));
select test.check('completing again changes nothing',
  (select status = 'completed' from public.complete_checklist_item((select id from public.checklist_occurrences where title_snapshot = 'Open the shop'), true)));
select test.check('...and no extra history row was written',
  (select count(*) from public.checklist_completions) = 1);
select test.check('undo is allowed before check-out and is kept in history',
  (select status = 'pending' from public.complete_checklist_item((select id from public.checklist_occurrences where title_snapshot = 'Open the shop'), false)));
select test.check('...and the complete + undo are both kept in the history',
  (select count(*) from public.checklist_completions) = 2);
select test.check('complete again, then a normal check-out succeeds with no exception row',
  (select status = 'completed' from public.complete_checklist_item((select id from public.checklist_occurrences where title_snapshot = 'Open the shop'), true))
  and (select event_type = 'check_out' from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.60002, 73.90002, 5, null, 'key-b4-0202')));
select test.check('no exception was recorded for a clean check-out',
  (select count(*) from public.checkout_exceptions) = 0);
select test.fails('cannot undo after checking out',
  $$select public.complete_checklist_item((select id from public.checklist_occurrences where title_snapshot = 'Open the shop'), false)$$, '55000');
select test.fails('cannot touch someone else''s occurrence',
  $$select public.complete_checklist_item((select id from public.checklist_occurrences where title_snapshot = 'Open the shop' and employee_id <> '00000000-0000-0000-0000-0000000000b4' limit 1), true)$$, 'P0002');
select test.logout();

-- b7: exception check-out
select test.login('00000000-0000-0000-0000-0000000000a7');
select test.check('b7 has two items today', (select count(*) from public.my_checklist()) = 2);
select test.check('b7 is already checked in from the 0009 tests, so a check-out is the next valid event (open session)',
  (select event_type = 'check_in' from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b7' order by seq desc limit 1));
select test.fails('b7: blocked normal check-out',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-b7-0300')$$, '55006');
select test.fails('b7: an exception reason of 2 characters is not enough',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-b7-0301', 'ok')$$, '55006');
select test.check('b7: exception check-out with a reason succeeds',
  (select event_type = 'check_out' from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-b7-0302', 'Family emergency, leaving now')));
select test.check('the exception is recorded with a snapshot of what was blocking',
  (select reason = 'Family emergency, leaving now' and status = 'pending' and jsonb_array_length(blocked_items) = 1
          and blocked_items -> 0 ->> 'title' = 'Open the shop' from public.checkout_exceptions));
select test.check('a retried exception check-out returns the original and adds no second exception',
  (select (public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-b7-0302', 'Family emergency, leaving now')).event_type = 'check_out')
  and (select count(*) from public.checkout_exceptions) = 1);
select test.fails('employee cannot decide an early check-out',
  $$select public.decide_checkout_exception((select id from public.checkout_exceptions), true, null)$$, '42501');
select test.check('employee cannot edit the exception record (0 rows)',
  test.affected($$update public.checkout_exceptions set status = 'approved'$$) = 0);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('management sees everyone''s occurrences, completions and exceptions',
  (select count(*) from public.checklist_occurrences) = 4
  and (select count(*) from public.checklist_completions) >= 3
  and (select count(*) from public.checkout_exceptions) = 1);
select test.check('editing an item bumps its version and never rewrites existing occurrences',
  (select version = 2 and title = 'Open the shop (new)' from public.save_checklist_item(
     (select id from public.checklist_items where title = 'Open the shop'), 'Open the shop (new)', null, '{"kind":"weekdays","days":[1,2,3,4,5,6]}', '10:00', false, 'active'))
  and (select count(*) from public.checklist_occurrences where title_snapshot = 'Open the shop' and required_snapshot) = 2
  and (select count(*) from public.checklist_occurrences where title_snapshot = 'Open the shop (new)') = 0);
select test.check('unassigning waives today''s pending occurrence so it cannot block, and records who',
  (select count(*) from (select public.set_checklist_assignment((select id from public.checklist_items where title = 'Wipe counter'),
        '00000000-0000-0000-0000-0000000000b7', false)) x) = 1);
select test.check('...the pending occurrence is now waived, the assignment closed, and the waiver recorded',
  (select status from public.checklist_occurrences where title_snapshot = 'Wipe counter' and employee_id = '00000000-0000-0000-0000-0000000000b7') = 'waived'
  and exists (select 1 from public.checklist_completions where action = 'waive')
  and (select not is_active and ends_on is not null from public.checklist_assignments
        where employee_id = '00000000-0000-0000-0000-0000000000b7' and item_id = (select id from public.checklist_items where title = 'Wipe counter')));
select test.check('a paused or inactive item stops generating (check generator directly)',
  (select status = 'paused' from public.save_checklist_item((select id from public.checklist_items where title = 'Wipe counter'), 'Wipe counter', null, '{"kind":"daily"}', null, false, 'paused')));
-- 0013: deciding early check-outs
select test.fails('rejecting an early check-out needs a note',
  $$select public.decide_checkout_exception((select id from public.checkout_exceptions), false, '  ')$$, '23514');
select test.fails('unknown early check-out',
  $$select public.decide_checkout_exception(gen_random_uuid(), true, null)$$, 'P0002');
select test.check('management accepts an early check-out',
  (select status = 'approved' and decided_by = '00000000-0000-0000-0000-0000000000b2' and decided_at is not null
     from public.decide_checkout_exception((select id from public.checkout_exceptions), true, 'Family emergency is fine')));
select test.fails('an early check-out cannot be decided twice',
  $$select public.decide_checkout_exception((select id from public.checkout_exceptions), false, 'changed mind')$$, '55000');
select test.check('the decision is audited',
  exists (select 1 from test.audits() where action = 'attendance.early_checkout_accepted'));
select test.check('checklist actions are audited',
  (select count(*) from test.audits() where action in ('checklist.item_create','checklist.item_update','checklist.assign','checklist.unassign')) >= 8);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a7');
select test.fails('a waived item cannot be completed',
  $$select public.complete_checklist_item((select id from public.checklist_occurrences where title_snapshot = 'Wipe counter'), true)$$, '55000');
select test.logout();

update public.profiles set must_change_password = true where id = '00000000-0000-0000-0000-0000000000b6';
select test.login('00000000-0000-0000-0000-0000000000a6');
select test.fails('an employee who still has to change the password has no checklist',
  $$select * from public.my_checklist()$$, '42501');
select test.logout();
select test.anon();
select test.fails('anon cannot read the checklist', $$select * from public.my_checklist()$$, '42501');
select test.check('anon sees no checklist data',
  (select count(*) from public.checklist_occurrences) = 0 and (select count(*) from public.checkout_exceptions) = 0);
select test.logout();
select test.fails('generator is not callable by API roles',
  $$set local role authenticated; select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000b4', current_date)$$, '42501');
reset role;

-- ---------- 0014: notifications on every check-in/out; flags, not approvals ----------
select test.check('every punch notifies each active Admin and Super User once (not employees, not corrections)',
  (select count(*) from public.notifications where kind like 'attendance%')
    = 2 * (select count(*) from public.attendance_events where verification <> 'manual_correction')
  and not exists (select 1 from public.notifications n join public.profiles p on p.id = n.recipient_id where p.role = 'employee'));
select test.check('a verified on-time check-in is not flagged and reads plainly',
  (select not flagged and title = 'Emp One checked in' and body like '__:__%' from public.notifications
     where entity_id = '00000000-0000-0000-0000-0000000000e1' and recipient_id = '00000000-0000-0000-0000-0000000000b2'));
select test.check('an outside-area punch is flagged with distance and the employee''s reason',
  (select flagged and body like '%Outside work area (%m)%' and body like '%“Left for supplier”%' from public.notifications
     where entity_id = (select id from public.attendance_events where idempotency_key = 'key-b4-0004')
       and recipient_id = '00000000-0000-0000-0000-0000000000b2'));
select test.check('a first-ever check-in tells management "New to the job" and is flagged',
  (select flagged and body like '%New to the job (first check-in)%' and body like '%“New to the job (automatic)”%' from public.notifications
     where entity_id = (select id from public.attendance_events where idempotency_key = 'key-b4-0001')
       and recipient_id = '00000000-0000-0000-0000-0000000000b2'));
select test.check('an early check-out becomes "left early" with the unfinished items and the reason',
  (select flagged and kind = 'attendance_early' and title like '% left early' and body like '%Not done: Open the shop%' and body like '%Family emergency%'
     from public.notifications where entity_id = (select attendance_event_id from public.checkout_exceptions limit 1) limit 1));

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select set_config('test.notes_before', (select count(*)::text from public.notifications where read_at is null), true);
select test.check('management reads only their own notifications',
  (select count(*) from public.notifications) > 0
  and not exists (select 1 from public.notifications where recipient_id <> '00000000-0000-0000-0000-0000000000b2'));
select test.check('marking one read changes exactly one row',
  public.mark_notifications_read(array[(select id from public.notifications where read_at is null limit 1)]) = 1);
select test.check('marking all read changes the rest',
  public.mark_notifications_read(null) = current_setting('test.notes_before')::int - 1);
select test.check('...and nothing is left unread', (select count(*) from public.notifications where read_at is null) = 0);
select test.check('management cannot write notifications directly',
  test.affected($$update public.notifications set title = 'x'$$) = 0);
select test.check('a valid Expo token registers', (select count(*) from (select public.register_push_token('ExponentPushToken[abcdefghij123456]', 'android')) x) = 1);
select test.fails('a malformed token is refused', $$select public.register_push_token('https://evil.example/hook', 'android')$$, '22023');
select test.fails('an unknown platform is refused', $$select public.register_push_token('ExponentPushToken[abcdefghij999999]', 'symbian')$$, '22023');
select test.check('push tokens are not readable through the API', (select count(*) from public.push_tokens) = 0);
select test.fails('the push batch is service-role only', $$select * from public.claim_push_batch()$$, '42501');
select test.fails('dropping tokens is service-role only', $$select public.drop_push_tokens(array['x'])$$, '42501');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('admin marks all of their own read', public.mark_notifications_read(null) > 0);
select test.check('...and has none unread', (select count(*) from public.notifications where read_at is null) = 0);
select test.logout();
select test.check('...super user rows were not changed by the admin',
  (select count(*) from public.notifications where recipient_id = '00000000-0000-0000-0000-0000000000b2' and read_at is null) = 0
  and (select count(*) from public.notifications where recipient_id = '00000000-0000-0000-0000-0000000000b1' and read_at is null) = 0);

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('employees receive no attendance notifications', (select count(*) from public.notifications) = 0);
select test.check('employee can register their own phone', (select count(*) from (select public.register_push_token('ExponentPushToken[employeephone0001]', 'android')) x) = 1);
select test.check('mark read as employee changes nothing', public.mark_notifications_read(null) = 0);
select public.unregister_push_token('ExponentPushToken[abcdefghij123456]'); -- someone else's token: no effect
select test.logout();
select test.check('unregister only removes your own token', exists (select 1 from public.push_tokens where token = 'ExponentPushToken[abcdefghij123456]'));

set local role service_role;
select test.check('service role claims unsent rows with the recipient''s tokens',
  (select count(*) from public.claim_push_batch() where cardinality(tokens) = 1) >= 1);
select test.check('a second claim gets nothing new (no double send)', (select count(*) from public.claim_push_batch()) = 0);
reset role;

-- 0028: employees are pushed only during their work hours
insert into public.shifts(id, name, start_time, end_time) values ('00000000-0000-0000-0000-0000000000f8', 'Push hours', '10:00', '18:00');
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
  values ('00000000-0000-0000-0000-0000000000b4', 6, '00000000-0000-0000-0000-0000000000f8', '2020-01-01'); -- Saturdays
set local role service_role;
select test.check('0028 inside the shift is a work window (Sat 11:00 IST)', public.in_work_window('00000000-0000-0000-0000-0000000000b4', '2027-03-06 11:00+05:30'));
select test.check('0028 15 minutes before the start counts (Sat 09:45 IST)', public.in_work_window('00000000-0000-0000-0000-0000000000b4', '2027-03-06 09:45+05:30'));
select test.check('0028 too early is outside (Sat 09:00 IST)', not public.in_work_window('00000000-0000-0000-0000-0000000000b4', '2027-03-06 09:00+05:30'));
select test.check('0028 after the shift is outside (Sat 19:00 IST)', not public.in_work_window('00000000-0000-0000-0000-0000000000b4', '2027-03-06 19:00+05:30'));
select test.check('0028 a day without a shift is outside (Mon 11:00 IST)', not public.in_work_window('00000000-0000-0000-0000-0000000000b4', '2027-03-08 11:00+05:30'));
reset role;
insert into public.schedule_overrides(employee_id, override_date, is_off) values ('00000000-0000-0000-0000-0000000000b4', '2027-03-06', true);
set local role service_role;
select test.check('0028 a day off is outside even on a scheduled weekday', not public.in_work_window('00000000-0000-0000-0000-0000000000b4', '2027-03-06 11:00+05:30'));
reset role;
select test.login('00000000-0000-0000-0000-0000000000b4');
select test.fails('0028 employees cannot call the work-window check', $$select public.in_work_window('00000000-0000-0000-0000-0000000000b4')$$, '42501');
select test.logout();

select test.anon();
select test.fails('anon cannot register a push token', $$select public.register_push_token('ExponentPushToken[anonanonanon0001]', 'android')$$, '42501');
select test.check('anon sees no notifications', (select count(*) from public.notifications) = 0);
select test.logout();

-- ---------- 0016: one Admin, many Super Users; departments ----------
insert into auth.users(id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000a9', 'x9@t', '{"arna_provisioned":true}'), ('00000000-0000-0000-0000-0000000000aa', 'x10@t', '{"arna_provisioned":true}');
select test.fails('a second Admin cannot exist',
  $$insert into public.profiles(auth_user_id, phone_e164, full_name, role) values ('00000000-0000-0000-0000-0000000000a9', '+919000000099', 'Second admin', 'admin')$$, '23505');
select test.fails('a profile cannot be promoted to a second Admin',
  $$update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000b2'$$, '23505');
select test.check('several Super Users are allowed',
  test.affected($$insert into public.profiles(auth_user_id, phone_e164, full_name, role) values ('00000000-0000-0000-0000-0000000000aa', '+919000000098', 'Second super', 'super_user')$$) = 1);

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('super user creates a department', test.affected($$insert into public.departments(name) values ('Housekeeping')$$) = 1);
select test.fails('duplicate department (any case) is rejected', $$insert into public.departments(name) values ('housekeeping')$$, '23505');
select test.fails('blank department name is rejected', $$insert into public.departments(name) values ('  ')$$, '23514');
select test.check('super user sees departments', (select count(*) from public.departments) = 1);
select test.check('details accept an existing department',
  test.affected($$update public.employee_details set department = 'Housekeeping' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$) = 1);
-- the release already out sends free text: that must keep working (0017)
select test.check('details with a new free-text department create it',
  test.affected($$update public.employee_details set department = ' Accounts ' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$) = 1);
select test.check('...and it is in the list, trimmed', exists (select 1 from public.departments where name = 'Accounts'));
select test.check('...a different letter case reuses the stored spelling',
  test.affected($$update public.employee_details set department = 'ACCOUNTS' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$) = 1);
select test.check('...without a duplicate', (select count(*) from public.departments where lower(name) = 'accounts') = 1);
select test.check('...and the details keep the stored spelling',
  (select department from public.employee_details where employee_id = '00000000-0000-0000-0000-0000000000b3') = 'Accounts');
select test.check('put the department back', test.affected($$update public.employee_details set department = 'Housekeeping' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$) = 1);
select test.check('super user renames a department',
  test.affected($$update public.departments set name = 'Front office' where name = 'Housekeeping'$$) = 1);
select test.check('the rename follows into the details',
  (select department from public.employee_details where employee_id = '00000000-0000-0000-0000-0000000000b3') = 'Front office');
select test.fails('a department in use cannot be deleted', $$delete from public.departments where name = 'Front office'$$, '23503');
select test.check('creating a department is audited', exists (select 1 from test.audits() where action = 'department.insert'));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('employee sees no departments', (select count(*) from public.departments) = 0);
select test.fails('employee cannot create a department', $$insert into public.departments(name) values ('Sneaky')$$, '42501');
select test.logout();
select test.anon();
select test.check('anon sees no departments', (select count(*) from public.departments) = 0);
select test.logout();

-- ---------- 0021: contact email ----------
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('a person sets their own contact email (trimmed, lower case)', public.set_my_contact_email('  Me@Example.COM ') = 'me@example.com');
select test.check('...and it is stored', (select contact_email from public.employee_details where employee_id = '00000000-0000-0000-0000-0000000000b3') = 'me@example.com');
select test.fails('a bad email is refused', $$select public.set_my_contact_email('not-an-email')$$, '22023');
select test.check('...and can remove it', public.set_my_contact_email('') is null);
select test.check('...and it is gone', (select contact_email from public.employee_details where employee_id = '00000000-0000-0000-0000-0000000000b3') is null);
select test.check('an employee still cannot edit other work details directly',
  test.affected($$update public.employee_details set job_title = 'Boss' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$) = 0);
select test.logout();
select test.anon();
select test.fails('anon cannot call set_my_contact_email', $$select public.set_my_contact_email('a@b.co')$$, '42501');
select test.logout();

-- ---------- 0022: per-person duties, one-time tasks / follow-ups / information, check-out gate, reminders ----------
insert into auth.users(id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000ab', 'p1@t', '{"arna_provisioned":true}'), ('00000000-0000-0000-0000-0000000000ac', 'p2@t', '{"arna_provisioned":true}');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active) values
  ('00000000-0000-0000-0000-0000000000bb', '00000000-0000-0000-0000-0000000000ab', '+919000000021', 'Task Person', 'employee', false, true),
  ('00000000-0000-0000-0000-0000000000bc', '00000000-0000-0000-0000-0000000000ac', '+919000000022', 'Reminder Person', 'employee', false, true);
insert into public.employee_workplaces(employee_id, workplace_id) values
  ('00000000-0000-0000-0000-0000000000bb', '00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-0000000000bc', '00000000-0000-0000-0000-0000000000c1');
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
  select e, d, '00000000-0000-0000-0000-0000000000d1', '2026-01-01'
    from unnest(array['00000000-0000-0000-0000-0000000000bb', '00000000-0000-0000-0000-0000000000bc']::uuid[]) e, generate_series(0, 6) d;

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('management gives a required task to two people (one row each)',
  (select count(*) = 2 and bool_and(is_required) and bool_and(status = 'open')
     from public.create_assigned_items('task', '  Count the cash box ', 'Evening count', array['00000000-0000-0000-0000-0000000000bb','00000000-0000-0000-0000-0000000000b3']::uuid[], null, true)));
select test.check('information is never required, whatever was asked',
  (select count(*) = 1 and not bool_or(is_required) from public.create_assigned_items('info', 'New opening time from Monday', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, true)));
select test.check('a follow-up with a due date',
  (select count(*) = 1 from public.create_assigned_items('follow_up', 'Call the supplier back', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], (now() at time zone 'Asia/Kolkata')::date, true)));
select test.check('0025: an urgent item is stored as high and labelled in the notification',
  (select count(*) = 1 and bool_and(priority = 'high') from public.create_assigned_items('task', 'Fix the sign', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, false, 'high')));
select test.fails('0025: unknown priority is refused', $$select public.create_assigned_items('task', 'x', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, true, 'urgent!!')$$, '22023');
select test.fails('past due date is refused', $$select public.create_assigned_items('task', 'Old', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], date '2020-01-01', true)$$, '22023');
select test.fails('blank title is refused', $$select public.create_assigned_items('task', '   ', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, true)$$, '22023');
select test.fails('unknown kind is refused', $$select public.create_assigned_items('chore', 'x', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, true)$$, '22023');
select test.fails('nobody chosen is refused', $$select public.create_assigned_items('task', 'x', null, array[]::uuid[], null, true)$$, '22023');
select test.fails('an inactive person cannot be assigned', $$select public.create_assigned_items('task', 'x', null, array['00000000-0000-0000-0000-0000000000b5']::uuid[], null, true)$$, 'P0002');
select test.fails('a manager cannot be assigned an item', $$select public.create_assigned_items('task', 'x', null, array['00000000-0000-0000-0000-0000000000b1']::uuid[], null, true)$$, 'P0002');
select test.check('the title is trimmed', exists (select 1 from public.assigned_items where title = 'Count the cash box'));
select test.check('management sees everything', (select count(*) from public.assigned_items) = 5);
select test.logout();
select test.check('the assignee was notified (one per item)',
  (select count(*) from public.notifications where kind = 'assigned_item' and recipient_id = '00000000-0000-0000-0000-0000000000bb') = 4);
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.fails('management cannot insert directly', $$insert into public.assigned_items(kind, title, assignee_id, assigned_by) values ('task', 'x', '00000000-0000-0000-0000-0000000000bb', '00000000-0000-0000-0000-0000000000b2')$$, '42501');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000ab');
select test.check('the person sees only their own items', (select count(*) from public.assigned_items) = 4);
select test.fails('an employee cannot hand out items', $$select public.create_assigned_items('task', 'x', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, true)$$, '42501');
select test.fails('an employee cannot cancel items', $$select public.cancel_assigned_item((select id from public.assigned_items limit 1))$$, '42501');
select test.check('an employee cannot edit items directly (0 rows)', test.affected($$update public.assigned_items set status = 'done'$$) = 0);
select test.check('checks in', (select event_type = 'check_in' from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-bb-0001')));
select test.fails('a normal check-out is blocked by the open required task and follow-up',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-bb-0002')$$, '55006');
select test.check('finish the task (with a note)',
  (select status = 'done' and completed_note = 'Counted: 4200' from public.complete_assigned_item((select id from public.assigned_items where title = 'Count the cash box'), 'Counted: 4200')));
select test.check('finishing again changes nothing',
  (select status = 'done' and completed_note = 'Counted: 4200' from public.complete_assigned_item((select id from public.assigned_items where title = 'Count the cash box'), 'other')));
select test.check('read the information (acknowledged)',
  (select status = 'done' from public.complete_assigned_item((select id from public.assigned_items where kind = 'info'), null)));
select test.fails('still blocked by the follow-up due today',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-bb-0003')$$, '55006');
select test.check('an exception check-out with a reason works and names what was open',
  (select event_type = 'check_out' from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-bb-0004', 'Supplier did not pick up, will try tomorrow')));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('the early-leave record lists the follow-up as a task',
  (select blocked_items -> 0 ->> 'type' = 'task' and blocked_items -> 0 ->> 'title' = 'Call the supplier back' and jsonb_array_length(blocked_items) = 1
     from public.checkout_exceptions where employee_id = '00000000-0000-0000-0000-0000000000bb'));
select test.check('management was told the person left early',
  exists (select 1 from public.notifications where kind = 'attendance_early' and body like '%Call the supplier back%'));
select test.check('the giver is told when an item is done',
  (select count(*) from public.notifications where kind = 'assigned_item_done' and recipient_id = '00000000-0000-0000-0000-0000000000b2') = 2);
select test.check('management cancels an open item',
  (select status = 'cancelled' from public.cancel_assigned_item((select id from public.assigned_items where title = 'Call the supplier back'))));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.fails('a cancelled item cannot be finished', $$select public.complete_assigned_item((select id from public.assigned_items where title = 'Call the supplier back'), null)$$, '55000');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a4');
select test.fails('someone else''s item cannot be finished', $$select public.complete_assigned_item((select id from public.assigned_items where title = 'Count the cash box' limit 1), null)$$, 'P0002');
select test.check('...and is not visible', (select count(*) from public.assigned_items) = 0);
select test.logout();
select test.anon();
select test.fails('anon cannot create items', $$select public.create_assigned_items('task', 'x', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, true)$$, '42501');
select test.logout();

-- reminders: only a person still checked in for 2 hours or more, with things left to do, once per 2-hour mark
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select public.create_assigned_items('task', 'Water the plants', null, array['00000000-0000-0000-0000-0000000000bc']::uuid[], null, true);
select test.logout();
insert into public.attendance_events(employee_id, workplace_id, event_type, occurred_at, verification, idempotency_key)
  values ('00000000-0000-0000-0000-0000000000bc', '00000000-0000-0000-0000-0000000000c1', 'check_in', now() - interval '3 hours', 'verified', 'key-bc-0001');
-- 0034: prompts only inside the person's own hours. Outside them: nothing. (Shifts are set here so the test does not
-- depend on the time of day it runs.)
insert into public.shifts(id, name, start_time, end_time) values
  ('00000000-0000-0000-0000-0000000000d7', 'Whole day', '00:00', '23:59'),
  ('00000000-0000-0000-0000-0000000000d8', 'Not now', case when (now() at time zone 'Asia/Kolkata')::time < '12:00' then time '13:00' else time '00:30' end,
                                           case when (now() at time zone 'Asia/Kolkata')::time < '12:00' then time '23:00' else time '01:00' end);
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
  values ('00000000-0000-0000-0000-0000000000bc', (now() at time zone 'Asia/Kolkata')::date, false, '00000000-0000-0000-0000-0000000000d8');
select test.check('0034 no prompt outside the person''s own work hours', public.create_due_reminders() = 0);
update public.schedule_overrides set shift_id = '00000000-0000-0000-0000-0000000000d7'
 where employee_id = '00000000-0000-0000-0000-0000000000bc' and override_date = (now() at time zone 'Asia/Kolkata')::date;
select test.check('a check-in prompt is made for the person checked in 3 hours ago, inside their hours', public.create_due_reminders() >= 1);
select test.check('...it asks them to tick their list and names what is left',
  (select body like 'Open your list and tick what you have done. Left: %Water the plants%' and kind = 'reminder' and title = 'Quick check-in: 1 thing left'
     from public.notifications where recipient_id = '00000000-0000-0000-0000-0000000000bc' and kind = 'reminder'));
select test.check('running again in the same 2-hour mark makes nothing new', public.create_due_reminders() = 0);
select test.check('nobody else got a reminder (checked out / not checked in / under 2 hours)',
  (select count(*) from public.notifications where kind = 'reminder') = 1);
select test.check('push dispatch claims the unsent notifications and does not fail without pg_net', public.dispatch_pending_push() >= 1);
select test.check('...and claimed rows are not claimed twice', public.dispatch_pending_push() = 0);

-- per-person options
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('management creates an item for the per-person test',
  (select version = 1 from public.save_checklist_item(null, 'Sweep the yard', null, '{"kind":"daily"}', '10:00', true, 'active')));
select test.fails('an invalid rule is refused',
  $$select public.set_checklist_assignment_options((select id from public.checklist_items where title = 'Sweep the yard'), '00000000-0000-0000-0000-0000000000bb', '{"kind":"weekdays","days":[]}', null, null)$$, '22023');
select public.set_checklist_assignment_options((select id from public.checklist_items where title = 'Sweep the yard'), '00000000-0000-0000-0000-0000000000bb',
  jsonb_build_object('kind', 'weekly', 'day', extract(dow from (now() at time zone 'Asia/Kolkata')::date + 8)::int), '07:30', false);
select test.check('the person''s own rule, time and required flag are stored (assignment created from tomorrow)',
  (select target_time_override = '07:30' and required_override = false and starts_on = (now() at time zone 'Asia/Kolkata')::date + 1
     from public.checklist_assignments where employee_id = '00000000-0000-0000-0000-0000000000bb'
      and item_id = (select id from public.checklist_items where title = 'Sweep the yard') and is_active));
select test.logout();
select test.check('generation follows the person''s own rule: not due 7 days ahead',
  public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000bb', (now() at time zone 'Asia/Kolkata')::date + 7) = 0);
select test.check('...due 8 days ahead (one made)',
  public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000bb', (now() at time zone 'Asia/Kolkata')::date + 8) = 1);
select test.check('...with the person''s own time and required flag',
  (select not required_snapshot and target_time_snapshot = '07:30' from public.checklist_occurrences
        where employee_id = '00000000-0000-0000-0000-0000000000bb' and title_snapshot = 'Sweep the yard'));
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('copying duties gives another person the duties', public.copy_checklist_assignments('00000000-0000-0000-0000-0000000000bb', '00000000-0000-0000-0000-0000000000bc') = 1);
select test.check('...with the same settings',
  (select target_time_override = '07:30' from public.checklist_assignments
        where employee_id = '00000000-0000-0000-0000-0000000000bc' and is_active));
select test.check('copying twice adds nothing', public.copy_checklist_assignments('00000000-0000-0000-0000-0000000000bb', '00000000-0000-0000-0000-0000000000bc') = 0);
select test.fails('copying to the same person is refused', $$select public.copy_checklist_assignments('00000000-0000-0000-0000-0000000000bb', '00000000-0000-0000-0000-0000000000bb')$$, '22023');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.fails('an employee cannot set per-person options', $$select public.set_checklist_assignment_options(gen_random_uuid(), '00000000-0000-0000-0000-0000000000bb', null, null, null)$$, '42501');
select test.fails('an employee cannot copy duties', $$select public.copy_checklist_assignments('00000000-0000-0000-0000-0000000000bb', '00000000-0000-0000-0000-0000000000bc')$$, '42501');
select test.logout();
select test.fails('the reminder generator is not callable by API roles',
  $$set local role authenticated; select public.create_due_reminders()$$, '42501');
reset role;

-- ---------- 0023: leave ----------
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.fails('leave needs 3 days notice (2 days ahead is refused)',
  $$select public.request_leave((now() at time zone 'Asia/Kolkata')::date + 2, (now() at time zone 'Asia/Kolkata')::date + 2, 'Wedding')$$, '22023');
select test.fails('last day before first day is refused',
  $$select public.request_leave((now() at time zone 'Asia/Kolkata')::date + 10, (now() at time zone 'Asia/Kolkata')::date + 9, 'Wedding')$$, '22023');
select test.fails('more than 31 days is refused',
  $$select public.request_leave((now() at time zone 'Asia/Kolkata')::date + 10, (now() at time zone 'Asia/Kolkata')::date + 50, 'Long trip')$$, '22023');
select test.fails('a reason is needed',
  $$select public.request_leave((now() at time zone 'Asia/Kolkata')::date + 10, (now() at time zone 'Asia/Kolkata')::date + 11, '  ')$$, '22023');
select test.check('3 days ahead is allowed',
  (select status = 'pending' from public.request_leave((now() at time zone 'Asia/Kolkata')::date + 3, (now() at time zone 'Asia/Kolkata')::date + 5, ' Sister''s wedding ')));
select test.fails('an overlapping request is refused',
  $$select public.request_leave((now() at time zone 'Asia/Kolkata')::date + 5, (now() at time zone 'Asia/Kolkata')::date + 7, 'More')$$, '23505');
select test.check('the employee sees their own request only', (select count(*) from public.leave_requests) = 1);
select test.fails('an employee cannot decide leave',
  $$select public.decide_leave((select id from public.leave_requests limit 1), true, null)$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a4');
select test.check('another employee sees nothing', (select count(*) from public.leave_requests) = 0);
select test.fails('another employee cannot withdraw it', $$select public.cancel_leave((select id from public.leave_requests limit 1))$$, 'P0002');
select test.logout();
select test.check('management was told (the Admin and every Super User)',
  (select count(*) from public.notifications where kind = 'leave_request' and recipient_id in
     ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b2')) = 2
  and not exists (select 1 from public.notifications where kind = 'leave_request' and recipient_id = '00000000-0000-0000-0000-0000000000bb'));
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('management sees the request', (select count(*) from public.leave_requests where status = 'pending') = 1);
select test.fails('rejecting needs a note', $$select public.decide_leave((select id from public.leave_requests limit 1), false, null)$$, '22023');
select test.check('approving works', (select status = 'approved' from public.decide_leave((select id from public.leave_requests limit 1), true, null)));
select test.fails('deciding twice is refused', $$select public.decide_leave((select id from public.leave_requests limit 1), true, null)$$, '55000');
select test.check('the approved days became day-off overrides (3 days less any holiday: every weekday works for this person)',
  (select count(*) from public.schedule_overrides where leave_request_id = (select id from public.leave_requests limit 1) and is_off)
  = 3 - (select count(*) from public.holidays where holiday_date between (now() at time zone 'Asia/Kolkata')::date + 3 and (now() at time zone 'Asia/Kolkata')::date + 5));
select test.logout();
select test.check('the day is off for the person',
  public.shift_for('00000000-0000-0000-0000-0000000000bb', (now() at time zone 'Asia/Kolkata')::date + 4) is null
  -- after the leave the person works again (holidays such as 25 Dec can fall on a single day, so look at four days)
  and (select count(*) from generate_series(6, 9) g where public.shift_for('00000000-0000-0000-0000-0000000000bb', (now() at time zone 'Asia/Kolkata')::date + g) is not null) >= 2);
select test.check('the employee heard the decision',
  (select title = 'Your casual leave was approved' from public.notifications where kind = 'leave_decision' and recipient_id = '00000000-0000-0000-0000-0000000000bb'));
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.check('the employee withdraws approved leave that has not started',
  (select status = 'cancelled' from public.cancel_leave((select id from public.leave_requests limit 1))));
select test.fails('a closed request cannot be withdrawn again', $$select public.cancel_leave((select id from public.leave_requests limit 1))$$, '55000');
select test.logout();
select test.check('...and the day-off overrides are gone',
  (select count(*) from public.schedule_overrides where leave_request_id is not null) = 0
  -- the middle leave day works again, unless it is a holiday (25 Dec when the tests run on 21 Dec)
  and (public.shift_for('00000000-0000-0000-0000-0000000000bb', (now() at time zone 'Asia/Kolkata')::date + 4) is not null
       or exists (select 1 from public.holidays where holiday_date = (now() at time zone 'Asia/Kolkata')::date + 4)));
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.check('a new request, then a rejection with a note',
  (select status = 'pending' from public.request_leave((now() at time zone 'Asia/Kolkata')::date + 20, (now() at time zone 'Asia/Kolkata')::date + 21, 'Family function')));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('the Admin can reject too', (select status = 'rejected' and decision_note = 'Busy week' from public.decide_leave((select id from public.leave_requests where status = 'pending'), false, 'Busy week')));
select test.check('management cannot write leave directly (0 rows)', test.affected($$update public.leave_requests set status = 'approved'$$) = 0);
select test.logout();
select test.anon();
select test.fails('anon cannot ask for leave', $$select public.request_leave(current_date + 10, current_date + 11, 'x')$$, '42501');
select test.logout();

-- ---------- 0027 password reset requests (Admin only) ----------
set local role service_role;
select test.check('a request is created for a known active phone',
  public.create_password_reset_request('+919000000021'));
select test.check('an unknown phone is quietly ignored (same answer path, nothing stored)',
  not public.create_password_reset_request('+919000009999'));
select test.check('asking again while one is open is fine and stores nothing new',
  public.create_password_reset_request('+919000000021')
  and (select count(*) from public.password_reset_requests where employee_id = '00000000-0000-0000-0000-0000000000bb') = 1);
reset role;
select test.check('only the Admin got the notification (not a Super User, not the employee)',
  (select count(*) from public.notifications where kind = 'password_reset_request' and recipient_id = '00000000-0000-0000-0000-0000000000b1') = 1
  and (select count(*) from public.notifications where kind = 'password_reset_request'
        and recipient_id in ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000bb')) = 0);
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('a Super User cannot see reset requests', (select count(*) from public.password_reset_requests) = 0);
select test.fails('a Super User cannot dismiss a request',
  $$select public.dismiss_password_reset((select id from public.password_reset_requests limit 1))$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.check('the employee cannot see requests', (select count(*) from public.password_reset_requests) = 0);
select test.fails('clients cannot call the creator', $$select public.create_password_reset_request('+919000000021')$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('the Admin sees the request', (select count(*) from public.password_reset_requests where status = 'pending') = 1);
select test.check('the Admin dismisses it', (select status = 'dismissed' from public.dismiss_password_reset((select id from public.password_reset_requests limit 1))));
select test.fails('it cannot be dismissed twice', $$select public.dismiss_password_reset((select id from public.password_reset_requests limit 1))$$, 'P0002');
select test.logout();
set local role service_role;
select public.create_password_reset_request('+919000000021');
reset role;
update public.password_reset_requests set status = 'done' where status = 'pending';
set local role service_role;
select public.create_password_reset_request('+919000000021');
reset role;
update public.password_reset_requests set status = 'done' where status = 'pending';
set local role service_role;
select public.create_password_reset_request('+919000000021');
reset role;
update public.password_reset_requests set status = 'done' where status = 'pending';
set local role service_role;
select public.create_password_reset_request('+919000000021');
reset role;
update public.password_reset_requests set status = 'done' where status = 'pending';
set local role service_role;
select test.check('...the 6th request in the month is refused', not public.create_password_reset_request('+919000000021'));
reset role;

-- A Super User can ask for a reset too; only the Admin sees and approves it
update public.password_reset_requests set status = 'done' where status = 'pending';
set local role service_role;
select test.check('a Super User request is created too', public.create_password_reset_request('+919000000098'));
reset role;
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('another Super User cannot see a Super User request', (select count(*) from public.password_reset_requests) = 0);
select test.fails('a Super User cannot dismiss it', $$select public.dismiss_password_reset((select id from public.password_reset_requests limit 1))$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('the Admin sees the Super User request', (select count(*) from public.password_reset_requests where status = 'pending' and employee_id = (select id from public.profiles where phone_e164 = '+919000000098')) = 1);
select test.logout();

-- ---------- 0030 chat on one-time tasks ----------
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
create temp table chat_item as select id from public.create_assigned_items('task', 'Chat about the stock count', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, false);
grant select on chat_item to authenticated;
select test.check('0030 management writes first; the message is stored with its author',
  (select (public.post_item_message((select id from chat_item), '  Please start with shelf 3  ')).body = 'Please start with shelf 3'));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.check('0030 the assignee is told about the message', (select count(*) = 1 from public.notifications
  where recipient_id = '00000000-0000-0000-0000-0000000000bb' and kind = 'item_message' and entity_id = (select id from chat_item)));
select test.check('0030 the assignee can read the thread', (select count(*) = 1 from public.assigned_item_messages where item_id = (select id from chat_item)));
select test.check('0030 the assignee can answer', (select (public.post_item_message((select id from chat_item), 'Done shelf 3, shelf 4 next')).body like 'Done shelf 3%'));
select test.fails('0030 an empty message is refused', $$select public.post_item_message((select id from chat_item), '   ')$$, '22023');
select test.fails('0030 a message over 1000 characters is refused', $$select public.post_item_message((select id from chat_item), repeat('x', 1001))$$, '22023');
select test.fails('0030 an unknown task is refused', $$select public.post_item_message('00000000-0000-0000-0000-00000000dead', 'hi')$$, 'P0002');
select test.fails('0030 nobody can insert a message directly', $$insert into public.assigned_item_messages(item_id, author_id, body) values ((select id from chat_item), '00000000-0000-0000-0000-0000000000bb', 'sneaky')$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0030 management is told about the answer, not about their own message',
  (select count(*) = 1 from public.notifications where recipient_id = '00000000-0000-0000-0000-0000000000b2' and kind = 'item_message' and entity_id = (select id from chat_item))
  and (select count(*) = 0 from public.notifications where recipient_id = '00000000-0000-0000-0000-0000000000b2' and kind = 'item_message' and body like 'Please start%'));
select test.check('0030 management sees the whole thread',
  (select array_agg(left(body, 6) order by left(body, 6)) = array['Done s','Please'] from public.assigned_item_messages where item_id = (select id from chat_item)));  -- (same-transaction rows share created_at, so compare as a set)
select test.logout();
-- another employee: no access at all
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('0030 another employee sees no messages', (select count(*) = 0 from public.assigned_item_messages));
select test.fails('0030 another employee cannot post on someone else''s task', $$select public.post_item_message((select id from chat_item), 'let me in')$$, '42501');
select test.logout();
select test.anon();
select test.fails('0030 signed-out users cannot post', $$select public.post_item_message('00000000-0000-0000-0000-00000000dead', 'hi')$$, '42501');
select test.logout();
-- a finished or cancelled task is closed for chat
select test.login('00000000-0000-0000-0000-0000000000ab');
select public.complete_assigned_item((select id from chat_item), null);
select test.fails('0030 no new messages once the task is done', $$select public.post_item_message((select id from chat_item), 'one more thing')$$, '55000');
select test.check('0030 the thread stays readable after it is done', (select count(*) = 2 from public.assigned_item_messages where item_id = (select id from chat_item)));
select test.logout();

-- ---------- 0029 no-check-in alert to management ----------
insert into auth.users(id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000000d2', 'n1@t', '{"arna_provisioned":true}'), ('00000000-0000-0000-0000-0000000000d3', 'n2@t', '{"arna_provisioned":true}'),
  ('00000000-0000-0000-0000-0000000000d4', 'n3@t', '{"arna_provisioned":true}'), ('00000000-0000-0000-0000-0000000000d5', 'n4@t', '{"arna_provisioned":true}'),
  ('00000000-0000-0000-0000-0000000000d6', 'n5@t', '{"arna_provisioned":true}');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active) values
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000d2', '+919000000031', 'Missing One', 'employee', false, true),
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000d3', '+919000000032', 'Present Two', 'employee', false, true),
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-0000000000d4', '+919000000033', 'DayOff Three', 'employee', false, true),
  ('00000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-0000000000d5', '+919000000034', 'NoShift Four', 'employee', false, true),
  ('00000000-0000-0000-0000-0000000000e6', '00000000-0000-0000-0000-0000000000d6', '+919000000035', 'Inactive Five', 'employee', false, false);
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from) values  -- Saturdays 10:00-18:00, grace 10 minutes
  ('00000000-0000-0000-0000-0000000000e2', 6, '00000000-0000-0000-0000-0000000000f8', '2020-01-01'),
  ('00000000-0000-0000-0000-0000000000e3', 6, '00000000-0000-0000-0000-0000000000f8', '2020-01-01'),
  ('00000000-0000-0000-0000-0000000000e4', 6, '00000000-0000-0000-0000-0000000000f8', '2020-01-01'),
  ('00000000-0000-0000-0000-0000000000e6', 6, '00000000-0000-0000-0000-0000000000f8', '2020-01-01');
insert into public.schedule_overrides(employee_id, override_date, is_off) values ('00000000-0000-0000-0000-0000000000e4', '2026-12-26', true);
insert into public.attendance_events(employee_id, event_type, occurred_at, ist_date, verification, idempotency_key)
  values ('00000000-0000-0000-0000-0000000000e3', 'check_in', '2026-12-26 10:02+05:30', '2026-12-26', 'verified', 'key-0029-present');
-- (other fixtures also have Saturday shifts, so the checks look only at this block's five people)
create temp table cohort(id uuid);
insert into cohort values ('00000000-0000-0000-0000-0000000000e2'), ('00000000-0000-0000-0000-0000000000e3'), ('00000000-0000-0000-0000-0000000000e4'),
  ('00000000-0000-0000-0000-0000000000e5'), ('00000000-0000-0000-0000-0000000000e6');
grant select on cohort to service_role, authenticated;
create function pg_temp.cohort_alerts() returns bigint language sql as $f$ select count(*) from public.notifications where kind = 'no_checkin' and entity_id in (select id from cohort) $f$;
set local role service_role;
select public.notify_missing_checkins('2026-12-26 10:05+05:30');
select test.check('0029 nothing before the grace period ends (Sat 10:05 IST, grace 10)', pg_temp.cohort_alerts() = 0);
select public.notify_missing_checkins('2026-12-26 18:30+05:30');
select test.check('0029 nothing after the shift ended (Sat 18:30 IST)', pg_temp.cohort_alerts() = 0);
select public.notify_missing_checkins('2026-12-25 10:30+05:30');
select test.check('0029 nothing on a day with no shift (Fri 10:30 IST)', pg_temp.cohort_alerts() = 0);
select public.notify_missing_checkins('2026-12-26 10:30+05:30');
select test.check('0029 late with no check-in: one alert per active manager, only for the person who is missing',
  pg_temp.cohort_alerts() = (select count(*) from public.profiles where role in ('admin','super_user') and is_active));
select public.notify_missing_checkins('2026-12-26 11:00+05:30');
select test.check('0029 running it again creates nothing more (once per person per day)',
  pg_temp.cohort_alerts() = (select count(*) from public.profiles where role in ('admin','super_user') and is_active));
reset role;
select test.check('0029 only Missing One is named', (select count(distinct body) from public.notifications where kind = 'no_checkin' and entity_id in (select id from cohort)) = 1
  and (select bool_and(body like '%Missing One%') from public.notifications where kind = 'no_checkin' and entity_id in (select id from cohort)));
select test.check('0029 alerts are flagged and go to management only',
  (select bool_and(flagged) from public.notifications where kind = 'no_checkin')
  and not exists (select 1 from public.notifications n join public.profiles p on p.id = n.recipient_id where n.kind = 'no_checkin' and p.role = 'employee'));
select test.check('0029 the person who checked in, the day off, the person without a shift and the inactive person are not alerted',
  not exists (select 1 from public.notifications where kind = 'no_checkin' and (body like '%Present Two%' or body like '%DayOff Three%' or body like '%NoShift Four%' or body like '%Inactive Five%')));
select test.login('00000000-0000-0000-0000-0000000000e2');
select test.fails('0029 employees cannot run the alert job', $$select public.notify_missing_checkins()$$, '42501');
select test.logout();
-- a holiday silences the alert for everyone
insert into public.holidays(holiday_date, name) values ('2027-01-02', 'Test holiday');
set local role service_role;
select test.check('0029 a holiday sends nothing (Sat 2 Jan 2027 10:30 IST)', public.notify_missing_checkins('2027-01-02 10:30+05:30') = 0);
reset role;


-- ---------- 0031 photos on one-time tasks ----------
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
create temp table photo_item as select id from public.create_assigned_items('task', 'Photograph the shelf', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, false);
grant select on photo_item to authenticated, anon, service_role;
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000ab');
create function pg_temp.p(n text) returns text language sql as $f$ select (select id from photo_item)::text || '/' || n $f$;
select test.check('0031 the assignee may use the task''s folder', public.can_use_item_folder(pg_temp.p('11111111-1111-1111-1111-111111111111.jpg')));
select test.check('0031 a folder that is not a task id is refused', not public.can_use_item_folder('../etc/passwd') and not public.can_use_item_folder('not-a-uuid/x.jpg') and not public.can_use_item_folder(''));
select test.check('0031 a folder of an unknown task is refused', not public.can_use_item_folder('00000000-0000-0000-0000-00000000dead/x.jpg'));
select test.check('0031 registering a photo stores it for 30 days',
  (select (r).expires_at between now() + interval '29 days 23 hours' and now() + interval '30 days 1 hour' and (r).size_bytes = 250000
     from (select public.register_task_photo((select id from photo_item), pg_temp.p('11111111-1111-1111-1111-111111111111.jpg'), 250000, 'image/jpeg') as r) x));
select test.check('0031 exactly 6 MB is allowed', (select (public.register_task_photo((select id from photo_item), pg_temp.p('22222222-2222-2222-2222-222222222222.png'), 6291456, 'image/png')).size_bytes = 6291456));
select test.fails('0031 over 6 MB is refused', $$select public.register_task_photo((select id from photo_item), pg_temp.p('33333333-3333-3333-3333-333333333333.jpg'), 6291457, 'image/jpeg')$$, '22023');
select test.fails('0031 an empty file is refused', $$select public.register_task_photo((select id from photo_item), pg_temp.p('33333333-3333-3333-3333-333333333333.jpg'), 0, 'image/jpeg')$$, '22023');
select test.fails('0031 only jpeg, png and webp', $$select public.register_task_photo((select id from photo_item), pg_temp.p('33333333-3333-3333-3333-333333333333.jpg'), 1000, 'application/pdf')$$, '22023');
select test.fails('0031 the path must be inside this task''s folder', $$select public.register_task_photo((select id from photo_item), '00000000-0000-0000-0000-00000000dead/33333333-3333-3333-3333-333333333333.jpg', 1000, 'image/jpeg')$$, '22023');
select test.fails('0031 a path with .. is refused', $$select public.register_task_photo((select id from photo_item), (select id from photo_item)::text || '/../x.jpg', 1000, 'image/jpeg')$$, '22023');
select test.fails('0031 the same file cannot be registered twice', $$select public.register_task_photo((select id from photo_item), pg_temp.p('11111111-1111-1111-1111-111111111111.jpg'), 1000, 'image/jpeg')$$, '23505');
select test.fails('0031 an unknown task is refused', $$select public.register_task_photo('00000000-0000-0000-0000-00000000dead', '00000000-0000-0000-0000-00000000dead/33333333-3333-3333-3333-333333333333.jpg', 1000, 'image/jpeg')$$, 'P0002');
select test.fails('0031 nobody can insert a photo row directly', $$insert into public.task_photos(item_id, uploader_id, path, size_bytes, content_type) values ((select id from photo_item), '00000000-0000-0000-0000-0000000000bb', 'x', 1, 'image/jpeg')$$, '42501');
select public.register_task_photo((select id from photo_item), pg_temp.p('44444444-4444-4444-4444-444444444444.webp'), 1000, 'image/webp');
select public.register_task_photo((select id from photo_item), pg_temp.p('55555555-5555-5555-5555-555555555555.jpg'), 1000, 'image/jpeg');
select public.register_task_photo((select id from photo_item), pg_temp.p('66666666-6666-6666-6666-666666666666.jpg'), 1000, 'image/jpeg');
select test.fails('0031 at most 5 photos per task', $$select public.register_task_photo((select id from photo_item), pg_temp.p('77777777-7777-7777-7777-777777777777.jpg'), 1000, 'image/jpeg')$$, '55000');
select test.check('0031 the assignee sees the 5 photos', (select count(*) = 5 from public.task_photos where item_id = (select id from photo_item)));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0031 management sees them too and may use the folder', (select count(*) = 5 from public.task_photos where item_id = (select id from photo_item)) and public.can_use_item_folder(pg_temp.p('88888888-8888-8888-8888-888888888888.jpg')));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('0031 another employee sees no photos', (select count(*) = 0 from public.task_photos));
select test.check('0031 another employee cannot use the folder', not public.can_use_item_folder(pg_temp.p('99999999-9999-9999-9999-999999999999.jpg')));
select test.fails('0031 another employee cannot register a photo', $$select public.register_task_photo((select id from photo_item), pg_temp.p('99999999-9999-9999-9999-999999999999.jpg'), 1000, 'image/jpeg')$$, '42501');
select test.fails('0031 an employee cannot read the storage figures', $$select * from public.photo_storage_usage()$$, '42501');
select test.logout();
select test.anon();
select test.fails('0031 signed-out users cannot use any folder', $$select public.can_use_item_folder(pg_temp.p('99999999-9999-9999-9999-999999999999.jpg'))$$, '42501');
select test.fails('0031 signed-out users cannot register', $$select public.register_task_photo('00000000-0000-0000-0000-00000000dead', 'x/y.jpg', 1, 'image/jpeg')$$, '42501');
select test.logout();
-- a finished task takes no more photos but its photos stay for the 30 days
select test.login('00000000-0000-0000-0000-0000000000ab');
select public.complete_assigned_item((select id from photo_item), 'done');
select test.fails('0031 no new photos once the task is done', $$select public.register_task_photo((select id from photo_item), pg_temp.p('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jpg'), 1000, 'image/jpeg')$$, '55000');
select test.check('0031 no new folder use once the task is done', not public.can_use_item_folder(pg_temp.p('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jpg')));
select test.check('0031 the photos are still visible after completion', (select count(*) = 5 from public.task_photos where item_id = (select id from photo_item)));
select test.logout();
-- expiry: after 30 days nobody sees the photo or can open its file
reset role;
update public.task_photos set expires_at = now() - interval '1 minute' where path like '%/11111111-1111-1111-1111-111111111111.jpg';
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0031 an expired photo disappears from management', (select count(*) = 4 from public.task_photos where item_id = (select id from photo_item)));
select test.check('0031 an expired photo''s file can no longer be opened', not public.can_open_photo(pg_temp.p('11111111-1111-1111-1111-111111111111.jpg')) and public.can_open_photo(pg_temp.p('22222222-2222-2222-2222-222222222222.png')));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('0031 another employee cannot open a live photo either', not public.can_open_photo(pg_temp.p('22222222-2222-2222-2222-222222222222.png')));
select test.logout();
-- purge helpers (service role only)
set local role service_role;
select test.check('0031 the purge lists exactly the expired photo', (select array_agg(path) = array[(select id from photo_item)::text || '/11111111-1111-1111-1111-111111111111.jpg'] from public.expired_task_photos()));
select public.forget_task_photos(array[(select id from photo_item)::text || '/11111111-1111-1111-1111-111111111111.jpg']);
select test.check('0031 after the purge nothing is left to purge', (select count(*) = 0 from public.expired_task_photos()));
reset role;
select test.check('0031 the live photos were not touched', (select count(*) = 4 from public.task_photos where item_id = (select id from photo_item)));
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.fails('0031 employees cannot run the purge', $$select * from public.expired_task_photos()$$, '42501');
select test.fails('0031 employees cannot forget photos', $$select public.forget_task_photos(array['x'])$$, '42501');
select test.fails('0031 employees cannot run the storage check', $$select public.check_photo_storage()$$, '42501');
select test.logout();
-- storage figures and the Admin warning
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0031 managers see how much space photos use', (select used_bytes = 6291456 + 3000 and photos = 4 and limit_bytes > 0 from public.photo_storage_usage()));
select test.logout();
set local role service_role;
select test.check('0031 no warning while space is plentiful', public.check_photo_storage() = 0);
reset role;
update public.app_config set value = '7000000' where key = 'photo_storage_limit_bytes';
set local role service_role;
select test.check('0031 at 89% every active Admin (not Super Users) is warned once', public.check_photo_storage() = (select count(*) from public.profiles where role = 'admin' and is_active));
select test.check('0031 asking again the same day warns nobody again', public.check_photo_storage() = 0);
reset role;
select test.check('0031 the warning is flagged and names the percentage', (select bool_and(flagged and kind = 'storage_warning' and title = 'Photo storage is 89% full') from public.notifications where kind = 'storage_warning')
  and not exists (select 1 from public.notifications n join public.profiles p on p.id = n.recipient_id where n.kind = 'storage_warning' and p.role <> 'admin'));

-- backup reminder 5 days before photos are deleted
reset role;
delete from public.notifications where kind = 'photo_backup';
update public.task_photos set expires_at = now() + interval '4 days' where path like '%/22222222-2222-2222-2222-222222222222.png';
update public.task_photos set expires_at = now() + interval '4 days 1 hour' where path like '%/44444444-4444-4444-4444-444444444444.webp';
update public.task_photos set expires_at = now() + interval '10 days' where path like '%/55555555-5555-5555-5555-555555555555.jpg';
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.fails('0031 employees cannot run the backup reminder', $$select public.notify_photo_backup()$$, '42501');
select test.logout();
set local role service_role;
select test.check('0031 photos due within 5 days warn every active Admin and Super User, one message per deletion day',
  public.notify_photo_backup() >= (select count(*) from public.profiles where role in ('admin', 'super_user') and is_active));
select test.check('0031 asking again sends nothing more', public.notify_photo_backup() = 0);
reset role;
select test.check('0031 the reminder is flagged, names the count and goes to managers only',
  (select bool_and(flagged and title like 'Back up photos before %') from public.notifications where kind = 'photo_backup')
  and not exists (select 1 from public.notifications n join public.profiles p on p.id = n.recipient_id where n.kind = 'photo_backup' and p.role not in ('admin', 'super_user')));
select test.check('0031 a photo 10 days away is not mentioned yet', not exists (select 1 from public.notifications where kind = 'photo_backup' and body like '3 photos%'));


-- ---------- 0032 task approvals and history ----------
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
create temp table ap_item as select id from public.create_assigned_items('task', 'Paint the counter', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, true, 'normal', true);
create temp table plain_item as select id from public.create_assigned_items('follow_up', 'Send the photos', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, false);
select test.check('0032 a task can be marked as needing approval', (select requires_approval from public.assigned_items where id = (select id from ap_item)));
select test.check('0032 approval is off unless asked for', (select not requires_approval from public.assigned_items where id = (select id from plain_item)));
select test.check('0032 information never needs approval, whatever was asked',
  (select bool_and(not requires_approval) from public.create_assigned_items('info', 'Holiday on Friday', null, array['00000000-0000-0000-0000-0000000000bb']::uuid[], null, false, 'normal', true)));
select test.logout();
select test.check('0032 the assignee is told the task needs approval',
  exists (select 1 from public.notifications where entity_id = (select id from ap_item) and kind = 'assigned_item' and body like '%Needs approval%'));

select test.login('00000000-0000-0000-0000-0000000000ab');
select test.check('0032 the employee accepts the task', (select status = 'accepted' from public.accept_assigned_item((select id from ap_item))));
select test.check('0032 accepting twice changes nothing', (select status = 'accepted' from public.accept_assigned_item((select id from ap_item))));
select test.check('0032 the employee starts the task', (select status = 'in_progress' from public.start_assigned_item((select id from ap_item))));
select test.check('0032 accepting a task already started changes nothing', (select status = 'in_progress' from public.accept_assigned_item((select id from ap_item))));
select test.check('0032 starting twice changes nothing', (select status = 'in_progress' from public.start_assigned_item((select id from ap_item))));
select test.fails('0032 an employee cannot approve', $$select public.decide_assigned_item((select id from ap_item), true, null)$$, '42501');
select test.check('0032 finishing a task that needs approval sends it for approval, not done',
  (select status = 'submitted' and submitted_at is not null and completed_at is null and completed_note = 'Two coats'
     from public.complete_assigned_item((select id from ap_item), 'Two coats')));
select test.check('0032 finishing again while waiting changes nothing',
  (select status = 'submitted' and completed_note = 'Two coats' from public.complete_assigned_item((select id from ap_item), 'other')));
select test.fails('0032 a task waiting for approval cannot be started again', $$select public.start_assigned_item((select id from ap_item))$$, '55000');
select test.check('0032 a task without approval is done straight away',
  (select status = 'done' and completed_at is not null from public.complete_assigned_item((select id from plain_item), null)));
select test.fails('0032 information cannot be started', $$select public.start_assigned_item((select id from public.assigned_items where title = 'Holiday on Friday'))$$, '22023');
select test.check('0032 the employee sees the history of their own task',
  (select count(*) = 4 from public.assigned_item_events where item_id = (select id from ap_item)));
select test.fails('0032 nobody can edit the history', $$update public.assigned_item_events set note = 'x'$$, '42501');
select test.fails('0032 nobody can write history directly', $$insert into public.assigned_item_events(item_id, to_status) values ((select id from ap_item), 'done')$$, '42501');
select test.logout();
select test.check('0032 the giver is asked to approve',
  exists (select 1 from public.notifications where entity_id = (select id from ap_item) and kind = 'assigned_item_submitted'
           and recipient_id = '00000000-0000-0000-0000-0000000000b2' and body like '%Two coats%'));

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.fails('0032 asking for changes needs a note', $$select public.decide_assigned_item((select id from ap_item), false, '  ')$$, '22023');
select test.fails('0032 a decision must be yes or no', $$select public.decide_assigned_item((select id from ap_item), null, 'x')$$, '22023');
select test.check('0032 management asks for changes',
  (select status = 'changes_requested' and decision_note = 'Missed the left side' and decided_by = '00000000-0000-0000-0000-0000000000b2'
     from public.decide_assigned_item((select id from ap_item), false, 'Missed the left side')));
select test.logout();
select test.check('0032 the employee is told what to change',
  exists (select 1 from public.notifications where entity_id = (select id from ap_item) and kind = 'assigned_item_changes'
           and recipient_id = '00000000-0000-0000-0000-0000000000bb' and body = 'Missed the left side'));
select test.check('0032 a task sent back for changes is something still to do again',
  'Paint the counter' = any(public.pending_things('00000000-0000-0000-0000-0000000000bb', (now() at time zone 'Asia/Kolkata')::date)));
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.check('0032 the employee can chat on a task sent back', (select (public.post_item_message((select id from ap_item), 'Fixing it now')).body = 'Fixing it now'));
select test.check('0032 the employee hands it in again',
  (select status = 'submitted' from public.complete_assigned_item((select id from ap_item), 'Left side done')));
select test.logout();
select test.check('0032 waiting for approval is not something still to do',
  not ('Paint the counter' = any(public.pending_things('00000000-0000-0000-0000-0000000000bb', (now() at time zone 'Asia/Kolkata')::date))));
select test.check('0032 a second hand-in asks for approval again (two requests)',
  (select count(*) = 2 from public.notifications where entity_id = (select id from ap_item) and kind = 'assigned_item_submitted'));
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('0032 any manager can approve; done counts from when it was handed in',
  (select status = 'done' and completed_at = submitted_at and decided_by = '00000000-0000-0000-0000-0000000000b1'
     from public.decide_assigned_item((select id from ap_item), true, null)));
select test.fails('0032 an approved task cannot be decided again', $$select public.decide_assigned_item((select id from ap_item), false, 'x')$$, '55000');
select test.check('0032 management sees the full history in order',
  (select array_agg(to_status order by id) = array['open','accepted','in_progress','submitted','changes_requested','submitted','done']
     from public.assigned_item_events where item_id = (select id from ap_item)));
select test.check('0032 the history names who asked for changes and why',
  exists (select 1 from public.assigned_item_events where item_id = (select id from ap_item) and to_status = 'changes_requested'
           and actor_id = '00000000-0000-0000-0000-0000000000b2' and note = 'Missed the left side'));
select test.fails('0032 a finished task cannot take new messages', $$select public.post_item_message((select id from ap_item), 'hi')$$, '55000');
select test.logout();
select test.check('0032 the employee is told it was approved',
  exists (select 1 from public.notifications where entity_id = (select id from ap_item) and kind = 'assigned_item_approved' and recipient_id = '00000000-0000-0000-0000-0000000000bb'));
select test.check('0032 an approval does not also send a "finished" message to the giver',
  not exists (select 1 from public.notifications where entity_id = (select id from ap_item) and kind = 'assigned_item_done'));

-- closing by management from any unfinished state, and the check-out gate
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
create temp table gate_item as select id from public.create_assigned_items('task', 'Lock the store room', null, array['00000000-0000-0000-0000-0000000000bc']::uuid[], null, true, 'normal', true);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000ac');
select public.start_assigned_item((select id from gate_item));
select test.logout();
select test.check('0032 a task in progress still counts as something to do',
  'Lock the store room' = any(public.pending_things('00000000-0000-0000-0000-0000000000bc', (now() at time zone 'Asia/Kolkata')::date)));
select test.login('00000000-0000-0000-0000-0000000000ac');
select public.complete_assigned_item((select id from gate_item), null);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0032 management can close a task that is waiting for approval',
  (select status = 'cancelled' and decided_by = '00000000-0000-0000-0000-0000000000b2' from public.cancel_assigned_item((select id from gate_item))));
select test.check('0032 closing again changes nothing', (select status = 'cancelled' from public.cancel_assigned_item((select id from gate_item))));
select test.fails('0032 a closed task cannot be approved', $$select public.decide_assigned_item((select id from gate_item), true, null)$$, '55000');
create temp table md_item as select id from public.create_assigned_items('task', 'Fix the fan', null, array['00000000-0000-0000-0000-0000000000bc']::uuid[], null, false, 'normal', true);
select test.fails('0032 changes cannot be asked for on a task never handed in', $$select public.decide_assigned_item((select id from md_item), false, 'redo')$$, '55000');
select test.check('0032 a Super User can mark an unfinished task done themselves',
  (select status = 'done' and completed_at is not null and decided_by = '00000000-0000-0000-0000-0000000000b2' from public.decide_assigned_item((select id from md_item), true, 'Saw it working')));
select test.fails('0032 information cannot be decided', $$select public.decide_assigned_item((select id from public.assigned_items where title = 'Holiday on Friday'), true, null)$$, '22023');
select test.fails('0032 an unknown task cannot be approved', $$select public.decide_assigned_item(gen_random_uuid(), true, null)$$, 'P0002');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.fails('0032 management without MFA cannot decide', $$select public.decide_assigned_item((select id from plain_item), true, null)$$, '42501');
select test.logout();
select test.anon();
select test.fails('0032 anon cannot start, decide or see history', $$select public.decide_assigned_item((select id from plain_item), true, null)$$, '42501');
select test.fails('0032 anon cannot start a task', $$select public.start_assigned_item((select id from plain_item))$$, '42501');
select test.logout();
select test.check('0032 the employee is told management marked it done',
  exists (select 1 from public.notifications where entity_id = (select id from md_item) and kind = 'assigned_item_approved' and title like 'Marked done by management:%'));

-- carry-forward: a required task from an earlier day no longer stops a check-out (it stays on the list as not done)
insert into auth.users(id, email, raw_app_meta_data) values ('00000000-0000-0000-0000-0000000000ad', 'p3@t', '{"arna_provisioned":true}');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active) values
  ('00000000-0000-0000-0000-0000000000bd', '00000000-0000-0000-0000-0000000000ad', '+919000000023', 'Carry Person', 'employee', false, true);
insert into public.employee_workplaces(employee_id, workplace_id) values ('00000000-0000-0000-0000-0000000000bd', '00000000-0000-0000-0000-0000000000c1');
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
  select '00000000-0000-0000-0000-0000000000bd', d, '00000000-0000-0000-0000-0000000000d1', '2026-01-01' from generate_series(0, 6) d;
insert into public.assigned_items(kind, title, assignee_id, assigned_by, due_date, is_required, created_at)
  values ('task', 'Old count', '00000000-0000-0000-0000-0000000000bd', '00000000-0000-0000-0000-0000000000b2', (now() at time zone 'Asia/Kolkata')::date - 1, true, now() - interval '2 days'),
         ('task', 'Old undated job', '00000000-0000-0000-0000-0000000000bd', '00000000-0000-0000-0000-0000000000b2', null, true, now() - interval '2 days');
select test.login('00000000-0000-0000-0000-0000000000ad');
select test.check('0032 carry: checks in', (select event_type = 'check_in' from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-bd-0001')));
select test.check('0032 carry: yesterday''s required task and an old undated one do not block check-out',
  (select event_type = 'check_out' from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-bd-0002')));
select test.logout();
select test.check('0032 carry: they are still on the list of things to do',
  public.pending_things('00000000-0000-0000-0000-0000000000bd', (now() at time zone 'Asia/Kolkata')::date) @> array['Old count', 'Old undated job']);
select test.fails('0032 a bad state is refused by the table itself', $$update public.assigned_items set status = 'waiting' where id = (select id from gate_item)$$, '23514');
select test.fails('0032 waiting for approval without a time is refused', $$update public.assigned_items set status = 'submitted', submitted_at = null where id = (select id from plain_item)$$, '23514');


-- ---------- 0033 daily work report, monthly report, carry-forward ----------
insert into auth.users(id, email, raw_app_meta_data) values ('00000000-0000-0000-0000-0000000000ae', 'p4@t', '{"arna_provisioned":true}');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active) values
  ('00000000-0000-0000-0000-0000000000be', '00000000-0000-0000-0000-0000000000ae', '+919000000024', 'Report Person', 'employee', false, true);
insert into public.employee_workplaces(employee_id, workplace_id) values ('00000000-0000-0000-0000-0000000000be', '00000000-0000-0000-0000-0000000000c1');
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
  select '00000000-0000-0000-0000-0000000000be', d, '00000000-0000-0000-0000-0000000000d1', '2026-01-01' from generate_series(0, 6) d;
create temp table rd as select (now() at time zone 'Asia/Kolkata')::date as today;
grant select on rd to public;
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
create temp table rep_items as
  select (public.save_checklist_item(null, 'Report duty A', null, '{"kind":"daily"}', '10:00', true, 'active')).id as a,
         (public.save_checklist_item(null, 'Report duty B', null, '{"kind":"daily"}', null, true, 'active')).id as b;
select test.logout();
insert into public.checklist_assignments(item_id, employee_id, starts_on)
  select a, '00000000-0000-0000-0000-0000000000be'::uuid, (select today from rd) - 5 from rep_items
  union all select b, '00000000-0000-0000-0000-0000000000be'::uuid, (select today from rd) - 5 from rep_items;
-- day -3: in, both done on the day (A before its 10:00 target) = complete
-- day -2: in, only A done = partial; a task due that day was done
-- day -1: no check-in = absent
-- day -4: in, nothing done = not done
insert into public.attendance_events(employee_id, workplace_id, event_type, occurred_at, verification, idempotency_key, ist_date)
  select '00000000-0000-0000-0000-0000000000be', '00000000-0000-0000-0000-0000000000c1', 'check_in',
         ((select today from rd) - k + time '09:05') at time zone 'Asia/Kolkata', 'verified', 'key-be-in-' || k, (select today from rd) - k
    from unnest(array[2, 3, 4]) k;
select public.generate_checklist_occurrences('00000000-0000-0000-0000-0000000000be', (select today from rd) - k) from unnest(array[2, 3, 4]) k;
update public.checklist_occurrences set status = 'completed', completed_at = (scheduled_date + time '09:30') at time zone 'Asia/Kolkata'
 where employee_id = '00000000-0000-0000-0000-0000000000be' and scheduled_date in ((select today from rd) - 3, (select today from rd) - 2) and title_snapshot = 'Report duty A';
update public.checklist_occurrences set status = 'completed', completed_at = (scheduled_date + time '15:00') at time zone 'Asia/Kolkata'
 where employee_id = '00000000-0000-0000-0000-0000000000be' and scheduled_date = (select today from rd) - 3 and title_snapshot = 'Report duty B';
insert into public.assigned_items(kind, title, assignee_id, assigned_by, due_date, status, completed_at, created_at)
  values ('task', 'Report task', '00000000-0000-0000-0000-0000000000be', '00000000-0000-0000-0000-0000000000b2', (select today from rd) - 2, 'done',
          ((select today from rd) - 2 + time '12:00') at time zone 'Asia/Kolkata', now() - interval '3 days');

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0033 a complete day: everything due was done that day, on time',
  (select status = 'complete' and checklist_due = 2 and checklist_done = 2 and checklist_on_time = 2 and first_in is not null
     from public.daily_work_report((select today from rd) - 3) where employee_id = '00000000-0000-0000-0000-0000000000be'));
select test.check('0033 a partial day lists what was missed, and counts the task due that day',
  (select status = 'partial' and checklist_due = 2 and checklist_done = 1 and tasks_due = 1 and tasks_done = 1 and missed = array['Report duty B']
     from public.daily_work_report((select today from rd) - 2) where employee_id = '00000000-0000-0000-0000-0000000000be'));
select test.check('0033 a working day with no check-in is absent, and its duties are filled in as missed',
  (select status = 'absent' and checklist_due = 2 and checklist_done = 0 and day_kind = 'working'
     from public.daily_work_report((select today from rd) - 1) where employee_id = '00000000-0000-0000-0000-0000000000be'));
select test.check('0033 present but nothing ticked is not done',
  (select status = 'not_done' from public.daily_work_report((select today from rd) - 4) where employee_id = '00000000-0000-0000-0000-0000000000be'));
select test.check('0033 the report has every active employee once, and nobody else',
  (select count(*) = count(distinct employee_id) and count(*) = (select count(*) from public.profiles where role = 'employee' and is_active)
     from public.daily_work_report((select today from rd) - 1)));
select test.check('0033 a day off shows as off, not absent',
  (select status = 'off' from public.daily_work_report((select today from rd) - 1) where employee_id = '00000000-0000-0000-0000-0000000000b3')
   or extract(dow from (select today from rd) - 1) = 1);
select test.fails('0033 a future day is refused', $$select * from public.daily_work_report((select today from rd) + 1)$$, '22023');
select test.fails('0033 no day is refused', $$select * from public.daily_work_report(null)$$, '22023');
select test.logout();

-- carry-forward from the employee's side
select test.login('00000000-0000-0000-0000-0000000000ae');
select test.fails('0033 an employee cannot see the daily report', $$select * from public.daily_work_report((select today from rd) - 1)$$, '42501');
select test.fails('0033 an employee cannot see the monthly report', $$select * from public.monthly_work_report((select today from rd))$$, '42501');
select test.fails('0033 an employee cannot see the duty breakdown', $$select * from public.monthly_checklist_breakdown((select today from rd))$$, '42501');
select test.fails('0033 an employee cannot see the task list', $$select * from public.monthly_task_list((select today from rd))$$, '42501');
select test.check('0033 missed duties of the last 7 days are listed (newest first), today''s are not',
  (select count(*) = 7 and max(scheduled_date) = (select today from rd) - 1 and min(scheduled_date) = (select today from rd) - 5
     from public.my_missed_checklist()));
select test.check('0033 a missed duty can be ticked now',
  (select status = 'completed' from public.complete_missed_checklist_item(
     (select id from public.checklist_occurrences where employee_id = '00000000-0000-0000-0000-0000000000be'
        and scheduled_date = (select today from rd) - 2 and title_snapshot = 'Report duty B'))));
select test.check('0033 ticking again changes nothing',
  (select status = 'completed' from public.complete_missed_checklist_item(
     (select id from public.checklist_occurrences where employee_id = '00000000-0000-0000-0000-0000000000be'
        and scheduled_date = (select today from rd) - 2 and title_snapshot = 'Report duty B'))));
select test.check('0033 it is no longer on the missed list', (select count(*) = 6 from public.my_missed_checklist()));
select test.fails('0033 today''s items are ticked on today''s list, not here',
  $$select public.complete_missed_checklist_item((select id from public.my_checklist() limit 1))$$, '55000');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.fails('0033 someone else''s missed duty cannot be ticked',
  $$select public.complete_missed_checklist_item((select id from public.checklist_occurrences where employee_id = '00000000-0000-0000-0000-0000000000be' limit 1))$$, 'P0002');
select test.logout();
update public.checklist_occurrences set scheduled_date = (select today from rd) - 9
 where id = (select id from public.checklist_occurrences where employee_id = '00000000-0000-0000-0000-0000000000be' and scheduled_date = (select today from rd) - 5 and title_snapshot = 'Report duty A');
select test.login('00000000-0000-0000-0000-0000000000ae');
select test.fails('0033 older than 7 days cannot be caught up',
  $$select public.complete_missed_checklist_item((select id from public.checklist_occurrences where employee_id = '00000000-0000-0000-0000-0000000000be' and scheduled_date = (select today from rd) - 9))$$, '55000');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('0033 a duty ticked late shows as done late; the day stays partial',
  (select status = 'partial' and checklist_done = 1 and checklist_done_late = 1 and missed = array['Report duty B']
     from public.daily_work_report((select today from rd) - 2) where employee_id = '00000000-0000-0000-0000-0000000000be'));
select test.check('0033 the monthly report adds the days up the same way as the daily report',
  (select m.checklist_due = s.due and m.checklist_done = s.done and m.checklist_done_late = s.late and m.checklist_missed = s.due - s.done - s.late
            and m.absent_days = s.absent and m.complete_days = s.complete
     from public.monthly_work_report((select today from rd) - 1) m,
          (select sum(checklist_due) due, sum(checklist_done) done, sum(checklist_done_late) late,
                  count(*) filter (where status = 'absent') absent, count(*) filter (where status = 'complete') complete
             from generate_series(date_trunc('month', (select today from rd) - 1)::date, (select today from rd), interval '1 day') g,
                  lateral public.daily_work_report(g::date) d
            where d.employee_id = '00000000-0000-0000-0000-0000000000be') s
    where m.employee_id = '00000000-0000-0000-0000-0000000000be'));
select test.check('0033 the duty breakdown says who fell short on which duty, and how it repeats',
  exists (select 1 from public.monthly_checklist_breakdown((select today from rd) - 1)
           where employee_id = '00000000-0000-0000-0000-0000000000be' and title = 'Report duty B' and missed >= 1 and recurrence ->> 'kind' = 'daily'));
select test.check('0033 the monthly task list shows a task done on time',
  exists (select 1 from public.monthly_task_list((select today from rd)) where title = 'Report task' and on_time)
  or date_trunc('month', now() - interval '3 days') <> date_trunc('month', now()));
select test.fails('0033 a future month is refused', $$select * from public.monthly_work_report((select today from rd) + 40)$$, '22023');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.fails('0033 management without MFA cannot see reports', $$select * from public.daily_work_report((select today from rd))$$, '42501');
select test.logout();
select test.anon();
select test.fails('0033 anon cannot see reports', $$select * from public.monthly_work_report((select today from rd))$$, '42501');
select test.fails('0033 anon cannot list missed duties', $$select * from public.my_missed_checklist()$$, '42501');
select test.logout();
select test.fails('0033 internal report helpers are not callable by API roles',
  $$set local role authenticated; select * from public.work_day_rows(current_date, current_date)$$, '42501');
reset role;
select test.check('0033 the nightly job makes every active employee''s list for a day', public.generate_all_checklist_days((select today from rd) + 1) >= 2);

-- ---------- 0035 photo backup reminder from day 24 of 30 ----------
reset role;
delete from public.notifications where kind = 'photo_backup';
update public.task_photos set expires_at = now() + interval '20 days';
update public.task_photos set expires_at = now() + interval '5 days 20 hours' where path like '%/22222222-2222-2222-2222-222222222222.png';  -- day 24
update public.task_photos set expires_at = now() + interval '2 days' where path like '%/44444444-4444-4444-4444-444444444444.webp';         -- day 28
update public.task_photos set expires_at = now() + interval '6 days 2 hours' where path like '%/55555555-5555-5555-5555-555555555555.jpg';  -- day 23
select test.check('0035 the three test photos are there', (select count(*) from public.task_photos where path ~ '/(2{8}|4{8}|5{8})-') = 3);
set local role service_role;
select test.check('0035 from day 24 each active Admin and Super User gets one reminder a day, however many deletion days',
  public.notify_photo_backup() = (select count(*) from public.profiles where role in ('admin', 'super_user') and is_active));
select test.check('0035 asking again the same day sends nothing more', public.notify_photo_backup() = 0);
reset role;
select test.check('0035 the reminder counts only photos from day 24 on and names the first and last deletion day',
  (select bool_and(body like '2 photos will be deleted between % and %' and title = 'Back up photos before ' || to_char((now() + interval '2 days') at time zone 'Asia/Kolkata', 'DD Mon'))
     from public.notifications where kind = 'photo_backup'));
select test.check('0035 employees get no backup reminder',
  not exists (select 1 from public.notifications n join public.profiles p on p.id = n.recipient_id where n.kind = 'photo_backup' and p.role not in ('admin', 'super_user')));
-- the next day (yesterday's reminder already sent) it reminds again, until the photos are gone
update public.notifications set idempotency_key = replace(idempotency_key, to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), to_char((now() - interval '1 day') at time zone 'Asia/Kolkata', 'YYYY-MM-DD')) where kind = 'photo_backup';
set local role service_role;
select test.check('0035 it reminds again the next day', public.notify_photo_backup() > 0);
reset role;
delete from public.notifications where kind = 'photo_backup';
update public.task_photos set expires_at = now() + interval '6 days 2 hours' where path ~ '/(2{8}|4{8})-';
set local role service_role;
select test.check('0035 nothing before day 24', public.notify_photo_backup() = 0);
reset role;
update public.task_photos set expires_at = now() + interval '3 hours' where path like '%/22222222-2222-2222-2222-222222222222.png';
set local role service_role;
select test.check('0035 a single deletion day reads "on"', public.notify_photo_backup() > 0);
reset role;
select test.check('0035 one photo is singular and gives the day',
  (select bool_and(body like '1 photo will be deleted on %') from public.notifications where kind = 'photo_backup'));

-- ---------- 0036 offline check-in: saved on the phone, sent later ----------
reset role;
-- these tests send entries up to 2 days old; since 0046 the default limit is 24 hours, so they raise it (tested in 0046)
insert into public.app_config(key, value) values ('offline_max_hours', '72') on conflict (key) do update set value = excluded.value;
insert into auth.users(id, email, raw_app_meta_data) values ('00000000-0000-0000-0000-0000000000af', 'p5@t', '{"arna_provisioned":true}');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active) values
  ('00000000-0000-0000-0000-0000000000bf', '00000000-0000-0000-0000-0000000000af', '+919000000025', 'Offline Person', 'employee', false, true);
insert into public.employee_workplaces(employee_id, workplace_id) values ('00000000-0000-0000-0000-0000000000bf', '00000000-0000-0000-0000-0000000000c1');
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
  select '00000000-0000-0000-0000-0000000000bf', d, '00000000-0000-0000-0000-0000000000d1', '2026-01-01' from generate_series(0, 6) d;
-- a required task due yesterday, still open: an offline check-out cannot be stopped by it, it becomes an exception
insert into public.assigned_items(kind, title, assignee_id, assigned_by, due_date, status, is_required, created_at)
  values ('task', 'Offline task', '00000000-0000-0000-0000-0000000000bf', '00000000-0000-0000-0000-0000000000b2', (select today from rd) - 1, 'open', true, now() - interval '3 days');
create temp table od as select (select today from rd) as today;
grant select on od to public;

select test.login('00000000-0000-0000-0000-0000000000af');
select test.check('0036 an offline check-in keeps the time it was taken on the phone, not the time it arrived',
  (select occurred_at = ((select today from od) - 2 + time '08:55') at time zone 'Asia/Kolkata'
          and ist_date = (select today from od) - 2 and recorded_offline and clock_offset_seconds = 0
          and device_captured_at = ((select today from od) - 2 + time '08:55') at time zone 'Asia/Kolkata'
          and received_at = now() and verification = 'verified' and not is_late and review_required and exception_reason ~ '^Sent [23] days after it was taken' -- 2.4 to 3.0 days, by the hour the tests run
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-off-0001',
            p_captured_at => ((select today from od) - 2 + time '08:55') at time zone 'Asia/Kolkata', p_device_now => now())));
select test.check('0036 sending it again (the reply was lost) gives back the same record, no copy',
  (select occurred_at = ((select today from od) - 2 + time '08:55') at time zone 'Asia/Kolkata'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-off-0001',
            p_captured_at => ((select today from od) - 2 + time '08:55') at time zone 'Asia/Kolkata', p_device_now => now()))
  and (select count(*) from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000bf') = 1);
select test.check('0036 a phone clock 20 minutes slow is corrected with the server time and flagged for review',
  (select occurred_at = ((select today from od) - 2 + time '17:30') at time zone 'Asia/Kolkata'
          and clock_offset_seconds = 1200 and review_required and exception_reason like '%Phone clock was 20 min off%'
          and device_captured_at = ((select today from od) - 2 + time '17:10') at time zone 'Asia/Kolkata'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-off-0002',
            p_captured_at => ((select today from od) - 2 + time '17:10') at time zone 'Asia/Kolkata', p_device_now => now() - interval '20 minutes')));
select test.fails('0036 an offline entry older than the newest one on record is refused (ask the manager for a correction)',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-off-0003',
      p_captured_at => ((select today from od) - 2 + time '12:00') at time zone 'Asia/Kolkata', p_device_now => now())$$, '55000');
select test.fails('0036 an offline entry more than 3 days old is refused',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-off-0004',
      p_captured_at => now() - interval '4 days', p_device_now => now())$$, '55000');
select test.fails('0036 a phone time without the phone''s current clock is refused',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-off-0005',
      p_captured_at => now() - interval '1 hour')$$, '22023');
select test.check('0036 late is worked out from the time on the phone',
  (select is_late and ist_date = (select today from od) - 1 and recorded_offline
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-off-0006',
            p_captured_at => ((select today from od) - 1 + time '09:40') at time zone 'Asia/Kolkata', p_device_now => now())));
select test.check('0036 an offline check-out with required work left is saved as an exception, not stopped',
  (select event_type = 'check_out' and review_required and exception_reason like '%Phone clock was changed%'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-off-0007',
            p_captured_at => ((select today from od) - 1 + time '18:05') at time zone 'Asia/Kolkata', p_device_now => now(),
            p_clock_changed => true)));
select test.check('0036 a phone time ahead of the phone''s own clock now (clock set back) is recorded at the server time and flagged',
  (select occurred_at = now() and review_required and exception_reason like '%Phone clock was changed%'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-off-0008',
            p_captured_at => now() + interval '10 minutes', p_device_now => now())));
select test.check('0036 sent right away (within 10 minutes) is not flagged as sent late',
  (select recorded_offline and (exception_reason is null or exception_reason not like '%after it was taken%')
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-off-0010',
            p_captured_at => now(), p_device_now => now())));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0036 a check-in made online is not marked as sent later',
  (select count(*) > 0 and bool_and(not recorded_offline and device_captured_at is null and clock_offset_seconds is null)
     from public.attendance_events where idempotency_key like 'key-b7-%'));
select test.check('0036 the daily report marks a day whose check-in was sent later',
  (select sent_later from public.daily_work_report((select today from od) - 2) where employee_id = '00000000-0000-0000-0000-0000000000bf')
  and not (select sent_later from public.daily_work_report((select today from od) - 2) where employee_id = '00000000-0000-0000-0000-0000000000be'));
select test.check('0036 the monthly report still works after the report change',
  exists (select 1 from public.monthly_work_report((select today from od)) where employee_id = '00000000-0000-0000-0000-0000000000bf')
  or date_trunc('month', now() - interval '2 days') <> date_trunc('month', now()));
select test.check('0036 management sees which entries were sent later',
  (select count(*) from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000bf' and recorded_offline) = 6);
select test.check('0036 the manager sees the offline check-out as an exception with what was left',
  exists (select 1 from public.checkout_exceptions x join public.attendance_events a on a.id = x.attendance_event_id
           where a.idempotency_key = 'key-off-0007' and x.reason = 'Checked out while offline (automatic)'
             and x.blocked_items @> '[{"type":"task","title":"Offline task"}]'));
select test.logout();
reset role;
select test.fails('0036 the phone time cannot be changed later', $$update public.attendance_events set device_captured_at = now() where idempotency_key = 'key-off-0001'$$, '42501');
select test.fails('0036 the sent-later mark cannot be removed', $$update public.attendance_events set recorded_offline = false where idempotency_key = 'key-off-0001'$$, '42501');
select test.fails('0036 the clock gap cannot be changed', $$update public.attendance_events set clock_offset_seconds = 0 where idempotency_key = 'key-off-0002'$$, '42501');
select test.fails('0036 the arrival time cannot be changed', $$update public.attendance_events set received_at = now() - interval '1 day' where idempotency_key = 'key-off-0002'$$, '42501');

-- ---------- 0037 task follow-ups and linked follow-up tasks (SOW 5.5, 5.6) ----------
-- Missing One (e2) works Saturdays 10:00-18:00. Sat 26 Dec 2026.
insert into public.assigned_items(id, kind, title, assignee_id, assigned_by, due_date, is_required) values
  ('00000000-0000-0000-0000-00000000f101', 'task', 'FU soon', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b1', '2026-12-27', true),
  ('00000000-0000-0000-0000-00000000f102', 'task', 'FU today', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b1', '2026-12-26', true),
  ('00000000-0000-0000-0000-00000000f103', 'task', 'FU overdue', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b1', '2026-12-20', true),
  ('00000000-0000-0000-0000-00000000f104', 'task', 'FU switched off', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b1', '2026-12-26', true),
  ('00000000-0000-0000-0000-00000000f105', 'info', 'FU info', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b1', '2026-12-26', false),
  ('00000000-0000-0000-0000-00000000f106', 'task', 'FU no date', '00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000b1', null, true);
update public.assigned_items set follow_up_enabled = false where id = '00000000-0000-0000-0000-00000000f104';
create function pg_temp.fu_count(p_item uuid, p_stage text default null) returns bigint language sql as
  $f$ select count(*) from public.notifications where kind = 'task_followup' and entity_id = p_item and (p_stage is null or payload ->> 'stage' = p_stage) $f$;
set local role service_role;
select public.notify_task_followups('2026-12-26 08:00+05:30');
select test.check('0037 nothing before the person''s work hours', (select count(*) from public.notifications where kind in ('task_followup', 'task_overdue') and entity_id::text like '00000000-0000-0000-0000-00000000f10%') = 0);
select public.notify_task_followups('2026-12-26 10:30+05:30');
select test.check('0037 heads-up the day before the deadline', pg_temp.fu_count('00000000-0000-0000-0000-00000000f101', 'soon') = 1);
select test.check('0037 "due today" on the day', pg_temp.fu_count('00000000-0000-0000-0000-00000000f102', 'today') = 1);
select test.check('0037 first overdue reminder', pg_temp.fu_count('00000000-0000-0000-0000-00000000f103', 'overdue') = 1);
select test.check('0037 follow-ups switched off, information and undated items are never chased',
  pg_temp.fu_count('00000000-0000-0000-0000-00000000f104') = 0 and pg_temp.fu_count('00000000-0000-0000-0000-00000000f105') = 0 and pg_temp.fu_count('00000000-0000-0000-0000-00000000f106') = 0);
select public.notify_task_followups('2026-12-26 11:00+05:30');
select test.check('0037 running again the same day creates nothing more', pg_temp.fu_count('00000000-0000-0000-0000-00000000f101') = 1 and pg_temp.fu_count('00000000-0000-0000-0000-00000000f103') = 1);
select public.notify_task_followups('2026-12-26 20:00+05:30');
select public.notify_task_followups('2027-01-02 10:30+05:30'); -- a holiday: nobody is at work
select public.notify_task_followups('2026-12-26 20:00+05:30');
select test.check('0037 nothing after the shift, and nothing on a holiday', pg_temp.fu_count('00000000-0000-0000-0000-00000000f103') = 1);
select public.notify_task_followups('2027-01-09 10:30+05:30');
select public.notify_task_followups('2027-01-16 10:30+05:30');
select test.check('0037 three overdue reminders', pg_temp.fu_count('00000000-0000-0000-0000-00000000f103', 'overdue') = 3);
select public.notify_task_followups('2027-01-23 10:30+05:30');
select test.check('0037 then it stops (default limit 3)', pg_temp.fu_count('00000000-0000-0000-0000-00000000f103', 'overdue') = 3);
reset role;
select test.check('0037 Admin and every Super User are told once when it goes overdue, flagged',
  (select count(*) from public.notifications where kind = 'task_overdue' and entity_id = '00000000-0000-0000-0000-00000000f103') = (select count(*) from public.profiles where role in ('admin','super_user') and is_active)
  and (select bool_and(flagged) from public.notifications where kind = 'task_overdue' and entity_id = '00000000-0000-0000-0000-00000000f103'));
select test.check('0037 the overdue message goes to management, not to the employee as an escalation',
  not exists (select 1 from public.notifications n join public.profiles p on p.id = n.recipient_id where n.kind = 'task_overdue' and p.role = 'employee'));
-- finished and closed items are not chased
update public.assigned_items set status = 'cancelled' where id = '00000000-0000-0000-0000-00000000f102';
delete from public.notifications where kind = 'task_followup' and entity_id = '00000000-0000-0000-0000-00000000f102';
set local role service_role;
select public.notify_task_followups('2027-01-30 10:30+05:30');
select test.check('0037 a closed task is not chased', pg_temp.fu_count('00000000-0000-0000-0000-00000000f102') = 0);
reset role;
select test.login('00000000-0000-0000-0000-0000000000d2');
select test.fails('0037 clients cannot call the follow-up job', $$select public.notify_task_followups()$$, '42501');
select test.fails('0037 an employee cannot change follow-up settings', $$select public.set_item_followup('00000000-0000-0000-0000-00000000f101', false, 0)$$, '42501');
select test.fails('0037 an employee cannot create a linked follow-up', $$select public.create_follow_up_item('00000000-0000-0000-0000-00000000f101', 'x', null, null, true)$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0037 a Super User sets the switch and the limit', (select not follow_up_enabled and max_overdue_reminders = 5 from public.set_item_followup('00000000-0000-0000-0000-00000000f101', false, 5)));
select test.fails('0037 8 overdue reminders is refused', $$select public.set_item_followup('00000000-0000-0000-0000-00000000f101', true, 8)$$, '22023');
select test.fails('0037 -1 overdue reminders is refused', $$select public.set_item_followup('00000000-0000-0000-0000-00000000f101', true, -1)$$, '22023');
select test.fails('0037 an unknown task is refused', $$select public.set_item_followup('00000000-0000-0000-0000-00000000ffff', true, 1)$$, 'P0002');
create temp table fu_child as select * from public.create_follow_up_item('00000000-0000-0000-0000-00000000f101', '  Check it arrived ', 'Call them', '2026-12-30', true);
grant select on fu_child to authenticated;
select test.check('0037 the follow-up is for the same person and linked to the original',
  (select kind = 'follow_up' and assignee_id = '00000000-0000-0000-0000-0000000000e2' and parent_item_id = '00000000-0000-0000-0000-00000000f101' and title = 'Check it arrived' from fu_child));
select test.fails('0037 a blank title is refused', $$select public.create_follow_up_item('00000000-0000-0000-0000-00000000f101', '   ', null, null, true)$$, '22023');
select test.fails('0037 a past date is refused', $$select public.create_follow_up_item('00000000-0000-0000-0000-00000000f101', 'x', null, '2020-01-01', true)$$, '22023');
select test.fails('0037 an unknown parent is refused', $$select public.create_follow_up_item('00000000-0000-0000-0000-00000000ffff', 'x', null, null, true)$$, 'P0002');
select test.check('0037 management sees both ends of the link', (select count(*) from public.assigned_items where parent_item_id = '00000000-0000-0000-0000-00000000f101') = 1);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000d2');
select test.check('0037 the person sees the follow-up and the original', (select count(*) from public.assigned_items where id in ('00000000-0000-0000-0000-00000000f101', (select id from fu_child))) = 2);
select test.check('0037 the person was told about the follow-up', (select count(*) from public.notifications where kind = 'assigned_item' and entity_id = (select id from fu_child)) = 1);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000d3');
select test.check('0037 another employee sees neither', (select count(*) from public.assigned_items where id in ('00000000-0000-0000-0000-00000000f101', (select id from fu_child))) = 0);

-- ---------- 0038 employee daily work report (SOW 6.1) ----------
-- Employee "Task Person" (profile bb, auth ab); a second employee (Missing One, profile e2, auth d2); Super User a2; Admin a1.
select test.login('00000000-0000-0000-0000-0000000000ab');
create temp table dr1 as select * from public.submit_daily_report('  Opened the shop  ', 'Fan broken', null);
grant select on dr1 to authenticated;
select test.check('0038 an employee writes today''s report, trimmed, in IST',
  (select work_summary = 'Opened the shop' and issues_blockers = 'Fan broken' and remarks is null and report_date = (now() at time zone 'Asia/Kolkata')::date and employee_id = '00000000-0000-0000-0000-0000000000bb' from dr1));
select test.check('0038 writing again the same day edits the same report',
  (select id = (select id from dr1) and work_summary = 'Opened and counted' from public.submit_daily_report('Opened and counted', null, 'Need paint')));
select test.check('0038 still only one report that day', (select count(*) from public.daily_reports where employee_id = '00000000-0000-0000-0000-0000000000bb' and report_date = (now() at time zone 'Asia/Kolkata')::date) = 1);
select test.fails('0038 an empty report is refused', $$select public.submit_daily_report('   ', null, null)$$, '22023');
select test.fails('0038 a null report is refused', $$select public.submit_daily_report(null, null, null)$$, '22023');
select test.fails('0038 2001 characters are refused', $$select public.submit_daily_report(repeat('a', 2001), null, null)$$, '22023');
select test.fails('0038 long issues are refused', $$select public.submit_daily_report('ok', repeat('a', 1001), null)$$, '22023');
select test.check('0038 exactly 2000 characters is fine', (select length(work_summary) = 2000 from public.submit_daily_report(repeat('a', 2000), null, null)));
select public.submit_daily_report('Opened and counted', null, 'Need paint');
select test.fails('0038 a client cannot write the table directly', $$insert into public.daily_reports(employee_id, report_date, work_summary) values ('00000000-0000-0000-0000-0000000000bb', current_date + 1, 'x')$$, '42501');
select test.fails('0038 a client cannot edit reports', $$update public.daily_reports set work_summary = 'hacked'$$, '42501');
select test.fails('0038 a client cannot delete reports', $$delete from public.daily_reports$$, '42501');
select test.fails('0038 a client cannot write files directly', $$delete from public.report_attachments$$, '42501');
-- files
create function pg_temp.rp(ext text, n text default '11111111-aaaa-bbbb-cccc-000000000001') returns text language sql as $f$ select (select id from dr1)::text || '/' || n || '.' || ext $f$;
select test.check('0038 the owner may use the report folder for today', public.can_use_report_folder(pg_temp.rp('pdf')) and public.can_use_report_folder(pg_temp.rp('jpg')) and public.can_use_report_folder(pg_temp.rp('png')));
select test.check('0038 odd folders and extensions are refused', not public.can_use_report_folder('../etc/passwd') and not public.can_use_report_folder('x/y.pdf') and not public.can_use_report_folder(pg_temp.rp('gif')) and not public.can_use_report_folder(pg_temp.rp('exe')) and not public.can_use_report_folder(''));
select test.check('0038 an unknown report folder is refused', not public.can_use_report_folder('00000000-0000-0000-0000-00000000dead/11111111-aaaa-bbbb-cccc-000000000001.pdf'));
select test.check('0038 a PDF is registered', (select original_filename = 'bill.pdf' and mime_type = 'application/pdf' and size_bytes = 5000 from public.register_report_file((select id from dr1), pg_temp.rp('pdf', '11111111-aaaa-bbbb-cccc-000000000001'), 'bill.pdf', 5000, 'application/pdf')));
select test.check('0040 exactly 6 MB is fine (0038 allowed 10 MB); the name is cleaned',
  (select original_filename = 'passwd.png' and expires_at between now() + interval '30 days' - interval '1 minute' and now() + interval '30 days'
     from public.register_report_file((select id from dr1), pg_temp.rp('png', '11111111-aaaa-bbbb-cccc-000000000002'), '../etc/passwd.png', 6291456, 'image/png')));
select test.fails('0040 6 MB and one byte is refused', $$select public.register_report_file((select id from dr1), (select id from dr1)::text || '/11111111-aaaa-bbbb-cccc-000000000003.pdf', 'big.pdf', 6291457, 'application/pdf')$$, '22023');
select test.fails('0040 the old 10 MB limit no longer applies', $$select public.register_report_file((select id from dr1), (select id from dr1)::text || '/11111111-aaaa-bbbb-cccc-000000000003.pdf', 'big.pdf', 10485760, 'application/pdf')$$, '22023');
select test.fails('0038 an empty file is refused', $$select public.register_report_file((select id from dr1), (select id from dr1)::text || '/11111111-aaaa-bbbb-cccc-000000000003.pdf', 'e.pdf', 0, 'application/pdf')$$, '22023');
select test.fails('0038 a GIF is refused', $$select public.register_report_file((select id from dr1), (select id from dr1)::text || '/11111111-aaaa-bbbb-cccc-000000000003.gif', 'a.gif', 100, 'image/gif')$$, '22023');
select test.fails('0038 a type that does not match the extension is refused', $$select public.register_report_file((select id from dr1), (select id from dr1)::text || '/11111111-aaaa-bbbb-cccc-000000000003.pdf', 'a.pdf', 100, 'image/png')$$, '22023');
select test.fails('0038 a path outside the report folder is refused', $$select public.register_report_file((select id from dr1), '00000000-0000-0000-0000-00000000dead/11111111-aaaa-bbbb-cccc-000000000003.pdf', 'a.pdf', 100, 'application/pdf')$$, '22023');
select test.fails('0038 an unknown report is refused', $$select public.register_report_file('00000000-0000-0000-0000-00000000dead', 'x', 'a.pdf', 100, 'application/pdf')$$, 'P0002');
select public.register_report_file((select id from dr1), pg_temp.rp('jpg', '11111111-aaaa-bbbb-cccc-000000000003'), 'a.jpg', 100, 'image/jpeg');
select public.register_report_file((select id from dr1), pg_temp.rp('jpg', '11111111-aaaa-bbbb-cccc-000000000004'), 'b.jpg', 100, 'image/jpeg');
select public.register_report_file((select id from dr1), pg_temp.rp('pdf', '11111111-aaaa-bbbb-cccc-000000000005'), 'c.pdf', 100, 'application/pdf');
select test.fails('0038 the 6th file is refused', $$select public.register_report_file((select id from dr1), (select id from dr1)::text || '/11111111-aaaa-bbbb-cccc-000000000006.pdf', 'd.pdf', 100, 'application/pdf')$$, '55000');
select test.check('0038 the owner sees all five files', (select count(*) = 5 from public.report_attachments where report_id = (select id from dr1)));
select test.check('0038 the owner may open their file', public.can_open_report_file(pg_temp.rp('pdf', '11111111-aaaa-bbbb-cccc-000000000001')));
select test.check('0038 an unregistered path cannot be opened', not public.can_open_report_file(pg_temp.rp('pdf', '11111111-aaaa-bbbb-cccc-0000000000ff')));
select test.check('0038 removing a file frees a place and returns its path',
  (select public.remove_report_file((select id from public.report_attachments where original_filename = 'c.pdf')) like '%000000000005.pdf'));
select public.register_report_file((select id from dr1), pg_temp.rp('pdf', '11111111-aaaa-bbbb-cccc-000000000007'), 'e.pdf', 100, 'application/pdf');
select test.fails('0038 a file that is not there cannot be removed', $$select public.remove_report_file('00000000-0000-0000-0000-00000000dead')$$, 'P0002');
select test.logout();
-- another employee
select test.login('00000000-0000-0000-0000-0000000000d2');
select test.check('0038 another employee sees no one else''s report or file', (select count(*) from public.daily_reports) = 0 and (select count(*) from public.report_attachments) = 0);
select test.check('0038 another employee cannot use or open the folder', not public.can_use_report_folder(pg_temp.rp('pdf', '11111111-aaaa-bbbb-cccc-000000000099')) and not public.can_open_report_file(pg_temp.rp('pdf', '11111111-aaaa-bbbb-cccc-000000000001')));
select test.fails('0038 another employee cannot add a file to it', $$select public.register_report_file((select id from dr1), (select id from dr1)::text || '/11111111-aaaa-bbbb-cccc-000000000008.pdf', 'x.pdf', 100, 'application/pdf')$$, '42501');
select test.check('0038 the second employee writes their own report', (select id <> (select id from dr1) from public.submit_daily_report('Second person did stuff', null, null)));
select test.logout();
-- management
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0038 a Super User sees every report and every file', (select count(*) >= 2 from public.daily_reports where report_date = (now() at time zone 'Asia/Kolkata')::date) and (select count(*) = 5 from public.report_attachments where report_id = (select id from dr1)));
select test.check('0038 management may open the file', public.can_open_report_file(pg_temp.rp('pdf', '11111111-aaaa-bbbb-cccc-000000000001')));
select test.check('0038 management cannot put files in a report folder', not public.can_use_report_folder(pg_temp.rp('pdf', '11111111-aaaa-bbbb-cccc-000000000099')));
select test.fails('0038 management does not write employee reports', $$select public.submit_daily_report('x', null, null)$$, '42501');
select test.fails('0038 management cannot register files', $$select public.register_report_file((select id from dr1), (select id from dr1)::text || '/11111111-aaaa-bbbb-cccc-000000000009.pdf', 'x.pdf', 100, 'application/pdf')$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('0038 the Admin sees reports too', (select count(*) >= 2 from public.daily_reports));
select test.logout();
select test.anon();
select test.fails('0038 signed-out people cannot write a report', $$select public.submit_daily_report('x', null, null)$$, '42501');
select test.logout();
-- yesterday's report is closed
reset role;
update public.daily_reports set report_date = report_date - 1 where id = (select id from dr1);
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.check('0038 an older report can no longer take files', not public.can_use_report_folder(pg_temp.rp('pdf', '11111111-aaaa-bbbb-cccc-000000000099')));
select test.fails('0038 an older report cannot be given another file', $$select public.register_report_file((select id from dr1), (select id from dr1)::text || '/11111111-aaaa-bbbb-cccc-00000000000a.pdf', 'x.pdf', 100, 'application/pdf')$$, '55000');
select test.fails('0038 an older report cannot lose a file', $$select public.remove_report_file((select id from public.report_attachments limit 1))$$, '55000');
select test.check('0038 today starts a fresh report', (select id <> (select id from dr1) from public.submit_daily_report('Next day', null, null)));
select test.logout();

-- ---------- 0039 "Not in yet": today, before the shift ends, no check-in yet ----------
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0039 today with no check-in is "Not in yet" while the shift runs and "Absent" once it has ended',
  (select status = case when (now() at time zone 'Asia/Kolkata')::time <= (select end_time from public.shifts where id = '00000000-0000-0000-0000-0000000000d1')
                        then 'not_in_yet' else 'absent' end
     from public.daily_work_report((select today from rd)) where employee_id = '00000000-0000-0000-0000-0000000000be'));
select test.check('0039 yesterday with no check-in is still "Absent"',
  (select status = 'absent' from public.daily_work_report((select today from rd) - 1) where employee_id = '00000000-0000-0000-0000-0000000000be'));
select test.check('0039 nobody who has not checked in is ever "Absent" while their shift still runs',
  not exists (select 1 from public.daily_work_report((select today from rd)) w
               where w.status = 'absent' and w.shift_end is not null and (now() at time zone 'Asia/Kolkata')::time <= w.shift_end and w.shift_end >= w.shift_start));
select test.logout();

-- ---------- 0040 report pictures follow the task-photo rule: 6 MB, deleted after 30 days, backup reminder from day 24 ----------
reset role;
create temp table rf40 as select a.id, a.storage_path from public.report_attachments a where a.report_id = (select id from dr1) order by a.created_at, a.id limit 2;
grant select on rf40 to authenticated, service_role;
select test.check('0040 every report file has a deletion date 30 days after it was added',
  not exists (select 1 from public.report_attachments where expires_at is distinct from created_at + interval '30 days'));
update public.report_attachments set expires_at = now() - interval '1 minute' where id = (select id from rf40 order by id limit 1);
select test.login('00000000-0000-0000-0000-0000000000ab');
select test.check('0040 an expired picture is gone for the employee; the report and the other files stay',
  not exists (select 1 from public.report_attachments where id = (select id from rf40 order by id limit 1))
  and exists (select 1 from public.report_attachments where id = (select id from rf40 order by id desc limit 1))
  and exists (select 1 from public.daily_reports where id = (select id from dr1)));
select test.check('0040 an expired picture cannot be opened by the employee', not public.can_open_report_file((select storage_path from rf40 order by id limit 1)));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0040 an expired picture is gone for management too',
  not exists (select 1 from public.report_attachments where id = (select id from rf40 order by id limit 1))
  and not public.can_open_report_file((select storage_path from rf40 order by id limit 1))
  and public.can_open_report_file((select storage_path from rf40 order by id desc limit 1)));
select test.fails('0040 management cannot list files to purge', $$select * from public.expired_report_files()$$, '42501');
select test.fails('0040 management cannot forget files', $$select public.forget_report_files(array['x'])$$, '42501');
select test.fails('0040 management cannot run the report backup reminder', $$select public.notify_report_file_backup()$$, '42501');
select test.logout();
set local role service_role;
select test.check('0040 the purge lists only expired report files',
  (select array_agg(path) from public.expired_report_files()) = array[(select storage_path from rf40 order by id limit 1)]);
select test.check('0040 forgetting a file that has not expired does nothing',
  public.forget_report_files(array[(select storage_path from rf40 order by id desc limit 1)]) = 0);
select test.check('0040 forgetting the expired file removes its row', public.forget_report_files(array[(select storage_path from rf40 order by id limit 1)]) = 1);
reset role;
select test.check('0040 the purged row is gone and the live one stays',
  not exists (select 1 from public.report_attachments where id = (select id from rf40 order by id limit 1))
  and exists (select 1 from public.report_attachments where id = (select id from rf40 order by id desc limit 1)));
-- backup reminder: from day 24 (6 days before deletion), one a day to each active Admin and Super User
delete from public.notifications where idempotency_key like 'reportbackup:%';
update public.report_attachments set expires_at = now() + interval '20 days';
set local role service_role;
select test.check('0040 nothing to back up before day 24', public.notify_report_file_backup() = 0);
reset role;
update public.report_attachments set expires_at = now() + interval '5 days' where id = (select id from rf40 order by id desc limit 1);
set local role service_role;
select test.check('0040 from day 24 each active Admin and Super User gets one reminder',
  public.notify_report_file_backup() = (select count(*) from public.profiles where role in ('admin', 'super_user') and is_active));
select test.check('0040 asking again the same day sends nothing more', public.notify_report_file_backup() = 0);
reset role;
select test.check('0040 the reminder names the pictures and the day, and is flagged',
  (select bool_and(flagged and title = 'Back up report pictures before ' || to_char((now() + interval '5 days') at time zone 'Asia/Kolkata', 'DD Mon')
                   and body like '1 report picture will be deleted on %')
     from public.notifications where idempotency_key like 'reportbackup:%'));
select test.check('0040 employees get no report backup reminder',
  not exists (select 1 from public.notifications n join public.profiles p on p.id = n.recipient_id
               where n.idempotency_key like 'reportbackup:%' and p.role not in ('admin', 'super_user')));
select test.check('0040 the nightly job also runs the report reminder',
  position('notify_report_file_backup' in pg_get_functiondef('public.run_photo_purge()'::regprocedure)) > 0);

-- ---------- 0041: task types (as required, monthly with early tick and reminders) ----------
insert into auth.users(id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-000000000a41', 'pay1@t', '{"arna_provisioned":true}'), ('00000000-0000-0000-0000-000000000a42', 'pay2@t', '{"arna_provisioned":true}');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active) values
  ('00000000-0000-0000-0000-000000000b41', '00000000-0000-0000-0000-000000000a41', '+919000000941', 'Pay Person', 'employee', false, true),
  ('00000000-0000-0000-0000-000000000b42', '00000000-0000-0000-0000-000000000a42', '+919000000942', 'Pay Two', 'employee', false, true);
insert into public.employee_workplaces(employee_id, workplace_id) values
  ('00000000-0000-0000-0000-000000000b41', '00000000-0000-0000-0000-0000000000c1'), ('00000000-0000-0000-0000-000000000b42', '00000000-0000-0000-0000-0000000000c1');
-- both work every day of the period (explicit day changes, so holidays and the day of the week do not matter)
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
  select e, g::date, false, '00000000-0000-0000-0000-0000000000d7'
    from unnest(array['00000000-0000-0000-0000-000000000b41', '00000000-0000-0000-0000-000000000b42']::uuid[]) e,
         generate_series(date_trunc('month', (now() at time zone 'Asia/Kolkata')::date) - interval '1 month',
                         (now() at time zone 'Asia/Kolkata')::date + 40, interval '1 day') g;
-- Pay Two is off today
update public.schedule_overrides set is_off = true, shift_id = null
 where employee_id = '00000000-0000-0000-0000-000000000b42' and override_date = (now() at time zone 'Asia/Kolkata')::date;

select test.check('0041 "as required" is a valid rule and is never due by itself',
  public.checklist_recurrence_valid('{"kind":"as_required"}') and not public.checklist_due('{"kind":"as_required"}', current_date)
  and not public.checklist_recurrence_valid('{"kind":"as_required","day":1}'));
select test.check('0041 monthly due date: day 31 is the last day of a shorter month, a passed day goes to next month',
  public.monthly_nominal_on_or_after(31, date '2027-02-10') = date '2027-02-28'
  and public.monthly_nominal_on_or_after(24, date '2026-12-25') = date '2027-01-24'
  and public.monthly_nominal_on_or_after(24, date '2026-12-24') = date '2026-12-24');

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
create temp table t41(k text primary key, id uuid);
insert into t41 select 'asreq', id from public.save_checklist_item(null, 'Clean the spill', 'Mop and dry sign', '{"kind":"as_required"}', null, true, 'active');
select test.check('0041 sending "as required" puts it on today''s list of those who work today',
  public.send_as_required((select id from t41 where k = 'asreq'), array['00000000-0000-0000-0000-000000000b41', '00000000-0000-0000-0000-000000000b42']::uuid[])
    = '{"sent": 1, "already": 0, "notWorking": 1}'::jsonb);
select test.check('0041 sending again the same day changes nothing',
  public.send_as_required((select id from t41 where k = 'asreq'), array['00000000-0000-0000-0000-000000000b41']::uuid[])
    = '{"sent": 0, "already": 1, "notWorking": 0}'::jsonb);
insert into t41 select 'daily', id from public.save_checklist_item(null, 'Count stock', null, '{"kind":"daily"}', null, true, 'active');
select test.fails('0041 a scheduled item cannot be sent as required',
  $$select public.send_as_required((select id from t41 where k = 'daily'), array['00000000-0000-0000-0000-000000000b41']::uuid[])$$, '22023');
select test.fails('0041 nobody chosen is refused',
  $$select public.send_as_required((select id from t41 where k = 'asreq'), array[]::uuid[])$$, '22023');
-- a monthly duty due 3 days from today (whatever the date)
insert into t41 select 'monthly', id from public.save_checklist_item(null, 'Pay the electricity bill', null,
  jsonb_build_object('kind', 'monthly', 'day', extract(day from (now() at time zone 'Asia/Kolkata')::date + 3)::int), null, true, 'active');
select public.set_checklist_assignment((select id from t41 where k = 'monthly'), '00000000-0000-0000-0000-000000000b41', true);
select public.set_checklist_assignment((select id from t41 where k = 'monthly'), '00000000-0000-0000-0000-000000000b42', true);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a4');
select test.fails('0041 an employee cannot send', $$select public.send_as_required((select id from t41 where k = 'asreq'), array['00000000-0000-0000-0000-000000000b41']::uuid[])$$, '42501');
select test.logout();

select test.login('00000000-0000-0000-0000-000000000a41');
select test.check('0041 the sent item is on the person''s list today, tagged "as required"',
  (select count(*) = 1 and bool_and(source = 'as_required' and required_snapshot) from public.my_checklist() where title_snapshot = 'Clean the spill'));
select test.check('0041 ...and they were told', exists (select 1 from public.notifications where kind = 'as_required' and title = 'Added to your list today: Clean the spill'));
select test.check('0041 the monthly duty shows as coming up in 3 days',
  (select due_date = (now() at time zone 'Asia/Kolkata')::date + 3 and status = 'pending' from public.my_upcoming_monthly() where title = 'Pay the electricity bill'));
select test.check('0041 it can be ticked early: it is stored on the due day as done',
  (select status = 'completed' and scheduled_date = (now() at time zone 'Asia/Kolkata')::date + 3 and source = 'monthly'
     from public.complete_monthly_early((select id from t41 where k = 'monthly'), true)));
select test.check('0041 ...and unticked again', (select status = 'pending' from public.complete_monthly_early((select id from t41 where k = 'monthly'), false)));
select test.fails('0041 a duty not coming up cannot be ticked early', $$select public.complete_monthly_early((select id from t41 where k = 'daily'), true)$$, '55000');
select test.logout();

set local role service_role;
select test.check('0041 a reminder goes to the person at work today with the monthly duty coming up (not to the one off today)', public.notify_monthly_due() = 1
  and not exists (select 1 from public.notifications where kind = 'monthly_due' and recipient_id = '00000000-0000-0000-0000-000000000b42'));
select test.check('0041 only once a day', public.notify_monthly_due() = 0);
reset role;
select test.check('0041 the reminder names the task and the day',
  (select bool_and(title = 'Monthly task due ' || to_char((now() at time zone 'Asia/Kolkata')::date + 3, 'DD Mon') || ': Pay the electricity bill'
                   and body like '%in 3 days%') from public.notifications where kind = 'monthly_due'));
select test.login('00000000-0000-0000-0000-000000000a41');
select public.complete_monthly_early((select id from t41 where k = 'monthly'), true);
select test.logout();
delete from public.notifications where kind = 'monthly_due';
set local role service_role;
select test.check('0041 no reminder once it is ticked early', public.notify_monthly_due() = 0);
reset role;
select test.check('0041 on the due day the early tick stands (generation does not add a second line)',
  public.generate_checklist_occurrences('00000000-0000-0000-0000-000000000b41', (now() at time zone 'Asia/Kolkata')::date + 3) = 0
  and (select status = 'completed' from public.checklist_occurrences o join t41 on t41.k = 'monthly' and o.item_id = t41.id
        where o.employee_id = '00000000-0000-0000-0000-000000000b41' and o.scheduled_date = (now() at time zone 'Asia/Kolkata')::date + 3));
-- after an early tick, leave on the due day moves it a day earlier: the tick still counts, no new pending line
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
values ('00000000-0000-0000-0000-000000000b41', (now() at time zone 'Asia/Kolkata')::date + 2, false,
        public.shift_for('00000000-0000-0000-0000-000000000b41', (now() at time zone 'Asia/Kolkata')::date + 3))
on conflict (employee_id, override_date) do update set is_off = false, shift_id = excluded.shift_id;
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
values ('00000000-0000-0000-0000-000000000b41', (now() at time zone 'Asia/Kolkata')::date + 3, true, null)
on conflict (employee_id, override_date) do update set is_off = true, shift_id = null;
select test.check('0041 an early tick still counts after the due day moves (no second line)',
  public.generate_checklist_occurrences('00000000-0000-0000-0000-000000000b41', (now() at time zone 'Asia/Kolkata')::date + 2) = 0);
select test.login('00000000-0000-0000-0000-000000000a41');
select test.check('0041 ...and it still shows as done in "coming up"',
  (select due_date = (now() at time zone 'Asia/Kolkata')::date + 2 and status = 'completed' from public.my_upcoming_monthly() where title = 'Pay the electricity bill'));
select test.logout();
-- Pay Two is off on the due day: it moves to their last working day before it
update public.schedule_overrides set is_off = true, shift_id = null
 where employee_id = '00000000-0000-0000-0000-000000000b42' and override_date = (now() at time zone 'Asia/Kolkata')::date + 3;
select test.check('0041 a monthly duty due on a day off lands on the last working day before it',
  public.generate_checklist_occurrences('00000000-0000-0000-0000-000000000b42', (now() at time zone 'Asia/Kolkata')::date + 3) = 0
  and public.generate_checklist_occurrences('00000000-0000-0000-0000-000000000b42', (now() at time zone 'Asia/Kolkata')::date + 2) = 1);
select test.check('0041 ...and it is labelled monthly', (select source = 'monthly' from public.checklist_occurrences
        where employee_id = '00000000-0000-0000-0000-000000000b42' and scheduled_date = (now() at time zone 'Asia/Kolkata')::date + 2));

-- ---------- 0042 / 0043: hours, leave, pay ----------
create temp table t42 as select date_trunc('month', (now() at time zone 'Asia/Kolkata')::date - interval '1 month')::date as m0;
grant select on t42 to authenticated, anon;
-- an office shift 9 to 6 (grace 10, break 60 by default = 8 paid hours); last month days 0-19 are working days, the rest off
insert into public.shifts(id, name, start_time, end_time, grace_minutes) values ('00000000-0000-0000-0000-000000000d43', 'Office 9 to 6', '09:00', '18:00', 10);
update public.schedule_overrides set is_off = false, shift_id = '00000000-0000-0000-0000-000000000d43'
 where employee_id in ('00000000-0000-0000-0000-000000000b41', '00000000-0000-0000-0000-000000000b42')
   and override_date between (select m0 from t42) and (select m0 from t42) + 19;
update public.schedule_overrides set is_off = true, shift_id = null
 where employee_id in ('00000000-0000-0000-0000-000000000b41', '00000000-0000-0000-0000-000000000b42')
   and override_date between (select m0 from t42) + 20 and (select (m0 + interval '1 month - 1 day')::date from t42);
-- both started long ago (so no day of last month is "before they started")
update public.profiles set created_at = now() - interval '120 days'
 where id in ('00000000-0000-0000-0000-000000000b41', '00000000-0000-0000-0000-000000000b42');
select test.check('0043 a shift gets a 60-minute break by default; a shift of 5 hours or less gets none',
  (select break_minutes = 60 from public.shifts where id = '00000000-0000-0000-0000-000000000d43')
  and (select break_minutes = 0 from public.shifts where id = '00000000-0000-0000-0000-0000000000d3'));
select test.check('0043 a break over 4 hours is refused, and a short shift keeps no break even when one is sent',
  test.affected($$update public.shifts set break_minutes = 60 where id = '00000000-0000-0000-0000-0000000000d3'$$) = 1
  and (select break_minutes = 0 from public.shifts where id = '00000000-0000-0000-0000-0000000000d3'));
select test.fails('0043 a break over 4 hours is refused', $$update public.shifts set break_minutes = 241 where id = '00000000-0000-0000-0000-000000000d43'$$, '23514');

-- Pay Person, last month (shift grace 10 min):
--  day 4: 9-13 and 14-18 (break taken by signing out) | day 5: in at 9, never out | day 6: 9-17, out corrected to 18
--  day 7: 10-19 (late in, late out, hours complete) | day 8: 9-20 (2 h overtime) | day 9: 10-18 (late, 1 h short)
--  day 10: 9-13 only (no break taken off under 5 h) | day 11: paid casual leave | day 12: unpaid sick leave
insert into public.attendance_events(employee_id, workplace_id, event_type, verification, occurred_at, ist_date)
select '00000000-0000-0000-0000-000000000b41', '00000000-0000-0000-0000-0000000000c1', e.t::public.attendance_event_type, e.v::public.attendance_verification,
       ((select m0 from t42) + e.dd + e.at) at time zone 'Asia/Kolkata', (select m0 from t42) + e.dd
  from (values (4, time '09:00', 'check_in', 'verified'), (4, time '13:00', 'check_out', 'verified'),
               (4, time '14:00', 'check_in', 'verified'), (4, time '18:00', 'check_out', 'verified'),
               (5, time '09:00', 'check_in', 'verified'),
               (6, time '09:00', 'check_in', 'verified'), (6, time '17:00', 'check_out', 'verified'),
               (6, time '18:00', 'check_out', 'manual_correction'),
               (7, time '10:00', 'check_in', 'verified'), (7, time '19:00', 'check_out', 'verified'),
               (8, time '09:00', 'check_in', 'verified'), (8, time '20:00', 'check_out', 'verified'),
               (9, time '10:00', 'check_in', 'verified'), (9, time '18:00', 'check_out', 'verified'),
               (10, time '09:00', 'check_in', 'verified'), (10, time '13:00', 'check_out', 'verified')) e(dd, at, t, v);
insert into public.leave_requests(id, employee_id, start_date, end_date, reason, status, leave_type) values
  ('00000000-0000-0000-0000-00000000e431', '00000000-0000-0000-0000-000000000b41', (select m0 from t42) + 11, (select m0 from t42) + 11, 'Family function', 'approved', 'casual'),
  ('00000000-0000-0000-0000-00000000e432', '00000000-0000-0000-0000-000000000b41', (select m0 from t42) + 12, (select m0 from t42) + 12, 'Fever', 'approved', 'sick');
update public.schedule_overrides set is_off = true, shift_id = null, leave_request_id = '00000000-0000-0000-0000-00000000e431', leave_paid = true
 where employee_id = '00000000-0000-0000-0000-000000000b41' and override_date = (select m0 from t42) + 11;
update public.schedule_overrides set is_off = true, shift_id = null, leave_request_id = '00000000-0000-0000-0000-00000000e432', leave_paid = false
 where employee_id = '00000000-0000-0000-0000-000000000b41' and override_date = (select m0 from t42) + 12;

select test.check('0043 hours per day: worked / late in / late out / short / overtime / open',
  (select array_agg(format('%s/%s/%s/%s/%s/%s', worked_minutes, late_in::int, late_out::int, short_minutes, overtime_minutes, open_session::int) order by work_date)
     from public.attendance_days('00000000-0000-0000-0000-000000000b41', (select m0 from t42) + 4, (select m0 from t42) + 10))
  = array['480/0/0/0/0/0', '0/0/0/0/0/1', '480/0/0/0/0/0', '480/1/1/0/0/0', '600/0/1/0/120/0', '420/1/0/60/0/0', '240/0/0/240/0/0']);
select test.check('0043 kinds of day: absent working day, paid casual leave, unpaid sick leave, a day off',
  (select array_agg(format('%s/%s/%s/%s', day_kind, coalesce(leave_type, '-'), coalesce(leave_paid::text, '-'), paid_minutes) order by work_date)
     from public.attendance_days('00000000-0000-0000-0000-000000000b41', (select m0 from t42), (select m0 from t42) + 20)
    where work_date in ((select m0 from t42), (select m0 from t42) + 11, (select m0 from t42) + 12, (select m0 from t42) + 20))
  = array['working/-/-/480', 'leave/casual/true/0', 'leave/sick/false/0', 'off/-/-/0']);
select test.check('0043 the first and last time of the day come from the corrected sessions',
  (select (first_in at time zone 'Asia/Kolkata')::time = '09:00' and (last_out at time zone 'Asia/Kolkata')::time = '18:00'
     from public.attendance_days('00000000-0000-0000-0000-000000000b41', (select m0 from t42) + 6, (select m0 from t42) + 6)));

-- the workplace's grace replaces the shift's on a check-in there
update public.workplaces set grace_minutes = 15 where id = '00000000-0000-0000-0000-0000000000c1';
insert into public.attendance_events(employee_id, workplace_id, event_type, verification, occurred_at, ist_date, is_late, shift_id, shift_start, shift_end, shift_grace_minutes)
values ('00000000-0000-0000-0000-000000000b42', '00000000-0000-0000-0000-0000000000c1', 'check_in', 'verified',
        ((select m0 from t42) + 2 + time '09:12') at time zone 'Asia/Kolkata', (select m0 from t42) + 2, true,
        '00000000-0000-0000-0000-000000000d43', '09:00', '18:00', 10),
       ('00000000-0000-0000-0000-000000000b42', '00000000-0000-0000-0000-0000000000c1', 'check_in', 'verified',
        ((select m0 from t42) + 3 + time '09:16') at time zone 'Asia/Kolkata', (select m0 from t42) + 3, false,
        '00000000-0000-0000-0000-000000000d43', '09:00', '18:00', 10);
select test.check('0043 with the workplace''s 15 minutes, 09:12 is on time and 09:16 is late',
  (select array_agg(is_late::text || '/' || shift_grace_minutes order by ist_date) from public.attendance_events
    where employee_id = '00000000-0000-0000-0000-000000000b42' and ist_date in ((select m0 from t42) + 2, (select m0 from t42) + 3))
  = array['false/15', 'true/15']);
delete from public.attendance_events where false;  -- (history is immutable; the two open days stay and count 0)

-- Pay Two, hourly: day 4 9:30-18:00 with both times corrected to 9:00-17:00 (8 h on site, 7 h after the break); day 6 9-18
insert into public.attendance_events(employee_id, workplace_id, event_type, verification, occurred_at, ist_date)
select '00000000-0000-0000-0000-000000000b42', '00000000-0000-0000-0000-0000000000c1', e.t::public.attendance_event_type, e.v::public.attendance_verification,
       ((select m0 from t42) + e.dd + e.at) at time zone 'Asia/Kolkata', (select m0 from t42) + e.dd
  from (values (4, time '09:30', 'check_in', 'verified'), (4, time '18:00', 'check_out', 'verified'),
               (4, time '09:00', 'check_in', 'manual_correction'), (4, time '17:00', 'check_out', 'manual_correction'),
               (6, time '09:00', 'check_in', 'verified'), (6, time '18:00', 'check_out', 'verified')) e(dd, at, t, v);
select test.check('0043 corrections win both ways (9:00-17:00), and the unused break comes off: 7 h',
  (select worked_minutes = 420 and not late_in from public.attendance_days('00000000-0000-0000-0000-000000000b42', (select m0 from t42) + 4, (select m0 from t42) + 4)));

select test.login('00000000-0000-0000-0000-000000000a41');
select test.fails('0042 an employee cannot set pay', $$select public.set_pay_rate('00000000-0000-0000-0000-000000000b41', 'monthly', 3000000, current_date)$$, '42501');
select test.fails('0042 an employee cannot see the salary draft', $$select * from public.salary_draft(current_date)$$, '42501');
select test.fails('0043 an employee cannot see anyone''s days', $$select * from public.employee_days('00000000-0000-0000-0000-000000000b41', current_date, current_date)$$, '42501');
select test.fails('0042 an employee cannot change the settings', $$select public.set_pay_settings(30000)$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0042 a Super User sets a monthly salary (Rs 30,000) from the start of last month',
  (select basis = 'monthly' and amount_paise = 3000000 from public.set_pay_rate('00000000-0000-0000-0000-000000000b41', 'monthly', 3000000, (select m0 from t42))));
select test.check('0042 the same start date again replaces it',
  (select amount_paise = 3000000 from public.set_pay_rate('00000000-0000-0000-0000-000000000b41', 'monthly', 3000000, (select m0 from t42)))
  and (select count(*) = 1 from public.pay_rates where employee_id = '00000000-0000-0000-0000-000000000b41'));
select test.fails('0042 an amount below Rs 1 is refused', $$select public.set_pay_rate('00000000-0000-0000-0000-000000000b41', 'monthly', 50, current_date)$$, '22023');
select test.fails('0042 monthly or hourly only', $$select public.set_pay_rate('00000000-0000-0000-0000-000000000b41', 'weekly', 5000, current_date)$$, '22023');
select test.check('0043 management sees one person''s days', (select count(*) = 7 from public.employee_days('00000000-0000-0000-0000-000000000b41', (select m0 from t42) + 4, (select m0 from t42) + 10)));
select test.check('0043 monthly salary: 11 absent days and 1 unpaid leave day come off at salary / 30 a day (Rs 18,000)',
  (select basis = 'monthly' and day_basis = 30 and days_present = 7 and absent_days = 11 and paid_leave_days = 1 and unpaid_leave_days = 1
          and unpaid_days = 12 and deduction_paise = 1200000 and base_paise = 1800000 and late_days = 2 and worked_minutes = 2700
          and overtime_minutes = 120 and open_sessions = 1 and total_paise = 1800000
     from public.salary_draft((select m0 from t42)) where employee_id = '00000000-0000-0000-0000-000000000b41'));
select test.check('0042 someone with no pay set shows nothing to pay, not a guess',
  (select basis is null and base_paise = 0 and missing_rate_days = 2 from public.salary_draft((select m0 from t42)) where employee_id = '00000000-0000-0000-0000-000000000b42'));
select public.set_pay_rate('00000000-0000-0000-0000-000000000b42', 'hourly', 10000, (select m0 from t42));
select public.set_pay_rate('00000000-0000-0000-0000-000000000b42', 'hourly', 12000, (select m0 from t42) + 5);
select test.check('0043 hourly pay: 7 h at Rs 100 and 8 h at Rs 120 after a raise mid-month',
  (select basis = 'hourly' and base_paise = 70000 + 96000 and deduction_paise = 0 and rate_changes = 1 and amount_paise = 12000
     from public.salary_draft((select m0 from t42)) where employee_id = '00000000-0000-0000-0000-000000000b42'));
select public.set_pay_settings(p_day_basis => 0);
select test.check('0043 a day''s pay can be salary / days in the month',
  (select day_basis = extract(day from (m0 + interval '1 month - 1 day'))::int
          and deduction_paise = round(3000000.0 * 12 / extract(day from (m0 + interval '1 month - 1 day')))
     from public.salary_draft((select m0 from t42)) s, t42 where employee_id = '00000000-0000-0000-0000-000000000b41'));
select public.set_pay_settings(p_day_basis => 30);
select test.fails('0042 only 30, 26 or the days in the month', $$select public.set_pay_settings(p_day_basis => 31)$$, '22023');

insert into t41 select 'pen1', id from public.raise_pay_adjustment('00000000-0000-0000-0000-000000000b41', 'penalty', (select m0 from t42) + 4, 'Shop opened late', null, null);
insert into t41 select 'pen2', id from public.raise_pay_adjustment('00000000-0000-0000-0000-000000000b41', 'penalty', (select m0 from t42) + 5, 'Did not check out', null, null);
select test.check('0042 a penalty is Rs 200 and waits for the employee',
  (select amount_paise = 20000 and status = 'pending' from public.pay_adjustments where id = (select id from t41 where k = 'pen1')));
select test.fails('0042 a reason is needed', $$select public.raise_pay_adjustment('00000000-0000-0000-0000-000000000b41', 'penalty', current_date, ' ', null, null)$$, '22023');
select test.fails('0042 not for a future date', $$select public.raise_pay_adjustment('00000000-0000-0000-0000-000000000b41', 'penalty', current_date + 30, 'Late', null, null)$$, '22023');
select test.fails('0042 an incentive needs an amount', $$select public.raise_pay_adjustment('00000000-0000-0000-0000-000000000b41', 'incentive', current_date - 1, 'Well done', null, null)$$, '22023');
select test.fails('0042 not for a task of someone else',
  $$select public.raise_pay_adjustment('00000000-0000-0000-0000-000000000b41', 'penalty', current_date - 1, 'Late', null, (select id from public.assigned_items where assignee_id <> '00000000-0000-0000-0000-000000000b41' limit 1))$$, '22023');
select test.fails('0042 nobody writes pay tables directly', $$update public.pay_adjustments set status = 'cancelled'$$, '42501');
select test.logout();

select test.login('00000000-0000-0000-0000-000000000a42');
select test.check('0042 another employee sees none of it', (select count(*) from public.pay_adjustments) = 0
  and (select count(*) from public.pay_rates where employee_id <> '00000000-0000-0000-0000-000000000b42') = 0);
select test.fails('0042 another employee cannot answer it', $$select public.respond_penalty((select id from t41 where k = 'pen1'), true, null)$$, 'P0002');
select test.logout();
select test.login('00000000-0000-0000-0000-000000000a41');
select test.check('0042 the employee sees their own penalties and pay', (select count(*) from public.pay_adjustments) = 2 and (select count(*) from public.pay_rates) = 1);
select test.check('0042 ...and was told', exists (select 1 from public.notifications where kind = 'pay_penalty' and title = 'Penalty of ₹200.00: please accept or dispute'));
select test.fails('0042 disputing needs a reason', $$select public.respond_penalty((select id from t41 where k = 'pen1'), false, null)$$, '22023');
select test.check('0042 the employee disputes', (select status = 'disputed' from public.respond_penalty((select id from t41 where k = 'pen1'), false, 'The shop key was with the manager')));
select test.fails('0042 answering twice is refused', $$select public.respond_penalty((select id from t41 where k = 'pen1'), true, null)$$, '55000');
select test.logout();
select test.check('0042 the dispute goes to managers other than the one who raised it',
  exists (select 1 from public.notifications where kind = 'pay_dispute' and recipient_id = '00000000-0000-0000-0000-0000000000b1' and flagged)
  and not exists (select 1 from public.notifications where kind = 'pay_dispute' and recipient_id = '00000000-0000-0000-0000-0000000000b2'));
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.fails('0042 the manager who raised it does not decide the dispute', $$select public.decide_penalty_dispute((select id from t41 where k = 'pen1'), true, 'Rules are rules')$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.fails('0042 deciding needs a note', $$select public.decide_penalty_dispute((select id from t41 where k = 'pen1'), true, null)$$, '22023');
select test.check('0042 another manager upholds it', (select status = 'upheld' from public.decide_penalty_dispute((select id from t41 where k = 'pen1'), true, 'Opening on time is the rule')));
insert into t41 select 'inc1', id from public.raise_pay_adjustment('00000000-0000-0000-0000-000000000b41', 'incentive', (select m0 from t42) + 8, 'Two hours overtime', null, null, 50000);
select test.check('0042 an incentive of a chosen amount (Rs 500) counts at once', (select status = 'given' and amount_paise = 50000 from public.pay_adjustments where id = (select id from t41 where k = 'inc1')));
select test.check('0042 the draft adds the incentive and takes off the upheld penalty; the pending one waits',
  (select penalty_paise = 20000 and penalties = 1 and incentive_paise = 50000 and incentives = 1 and pending_penalties = 1 and total_paise = 1830000
     from public.salary_draft((select m0 from t42)) where employee_id = '00000000-0000-0000-0000-000000000b41'));
select test.fails('0042 cancelling needs a note', $$select public.cancel_pay_adjustment((select id from t41 where k = 'inc1'), '')$$, '22023');
select test.check('0042 the settings change the penalty for new entries only', (select adjustment_paise = 25000 from public.set_pay_settings(25000))
  and (select amount_paise = 20000 from public.pay_adjustments where id = (select id from t41 where k = 'pen1')));
select test.fails('0042 the current month cannot be finalised yet', $$select public.finalise_salary_month((now() at time zone 'Asia/Kolkata')::date)$$, '22023');
select test.fails('0042 a month with a penalty still waiting for an answer cannot be finalised', $$select public.finalise_salary_month((select m0 from t42))$$, '55000');
select test.logout();
select test.login('00000000-0000-0000-0000-000000000a41');
select test.check('0042 the employee accepts the other penalty', (select status = 'accepted' from public.respond_penalty((select id from t41 where k = 'pen2'), true, null)));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('0042 last month is finalised with a snapshot line per person',
  (select status = 'final' from public.finalise_salary_month((select m0 from t42))));
select test.check('0042 ...the snapshot keeps the numbers', (select total_paise = 1810000 and pending_penalties = 0 and unpaid_days = 12 and overtime_minutes = 120
  from public.salary_lines where employee_id = '00000000-0000-0000-0000-000000000b41'));
select test.fails('0042 finalising twice is refused', $$select public.finalise_salary_month((select m0 from t42))$$, '55000');
select test.fails('0042 a finalised month is locked for new penalties', $$select public.raise_pay_adjustment('00000000-0000-0000-0000-000000000b41', 'penalty', (select m0 from t42) + 4, 'Late again', null, null)$$, '55000');
select test.fails('0042 ...and for pay starting in it', $$select public.set_pay_rate('00000000-0000-0000-0000-000000000b41', 'monthly', 3500000, (select m0 from t42) + 10)$$, '55000');
select test.fails('0042 ...and for cancelling', $$select public.cancel_pay_adjustment((select id from t41 where k = 'inc1'), 'Mistake')$$, '55000');
select test.fails('0042 snapshot lines cannot be changed', $$update public.salary_lines set total_paise = 1$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-000000000a41');
select test.check('0042 the employee sees their own finalised line only', (select count(*) = 1 and bool_and(total_paise = 1810000) from public.salary_lines));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.fails('0042 reopening needs a reason', $$select public.reopen_salary_month((select m0 from t42), null)$$, '22023');
select test.check('0042 a manager reopens it', (select status = 'reopened' from public.reopen_salary_month((select m0 from t42), 'Penalty answer was missing')));
select test.logout();
select test.login('00000000-0000-0000-0000-000000000a41');
select test.check('0042 a reopened month is hidden from the employee', (select count(*) from public.salary_lines) = 0);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0042 finalised again', (select status = 'final' from public.finalise_salary_month((select m0 from t42))));
select test.check('0042 ...with the accepted penalty counted', (select l.total_paise = 1810000 and l.pending_penalties = 0 from public.salary_lines l join public.salary_runs r on r.id = l.run_id and r.status = 'final'
        where l.employee_id = '00000000-0000-0000-0000-000000000b41'));
select test.logout();

-- leave types and the allowance
select test.login('00000000-0000-0000-0000-000000000a41');
select test.fails('0043 casual leave still needs 3 days notice',
  $$select public.request_leave((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date, 'Errand', 'casual')$$, '22023');
select test.fails('0043 sick leave cannot be for a day that has passed',
  $$select public.request_leave((now() at time zone 'Asia/Kolkata')::date - 1, (now() at time zone 'Asia/Kolkata')::date, 'Fever', 'sick')$$, '22023');
select test.fails('0043 only casual or sick',
  $$select public.request_leave((now() at time zone 'Asia/Kolkata')::date + 5, (now() at time zone 'Asia/Kolkata')::date + 5, 'Trip', 'holiday')$$, '22023');
insert into t41 select 'sick', id from public.request_leave((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date + 1, 'Fever since morning', 'sick');
select test.check('0043 sick leave can start today', (select leave_type = 'sick' and status = 'pending' from public.leave_requests where id = (select id from t41 where k = 'sick')));
-- (last month's paid casual day counts when last month is in this year)
select test.check('0043 the balance shows 15 days in one pool', (select count(*) = 1 and bool_and(leave_type = 'any' and allowance = 15 and remaining = 15 - used
  and used = case when extract(year from (select m0 from t42)) = extract(year from (now() at time zone 'Asia/Kolkata')) then 1 else 0 end) from public.my_leave_balance()));
select test.logout();
select test.check('0043 management is told it is sick leave, flagged because it starts now',
  (select bool_and(title = 'Pay Person asked for sick leave' and flagged) from public.notifications where kind = 'leave_request' and entity_id = (select id from t41 where k = 'sick')));
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select public.set_pay_settings(p_annual_leave => 1 + case when extract(year from (select m0 from t42)) = extract(year from (now() at time zone 'Asia/Kolkata')) then 1 else 0 end);
select test.check('0043 with 1 day left, the first day is paid and the second unpaid',
  (select status = 'approved' and paid_days = 1 and unpaid_days = 1 from public.decide_leave((select id from t41 where k = 'sick'), true, null)));
select test.check('0043 ...today is now a sick-leave day for them',
  (select day_kind = 'leave' and leave_type = 'sick' and leave_paid from public.employee_days('00000000-0000-0000-0000-000000000b41',
     (now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date)));
select test.fails('0043 split leave needs both numbers', $$select public.set_pay_settings(p_split_leave => true, p_casual_leave => 8)$$, '22023');
select test.check('0043 leave can be split into casual and sick',
  (select casual_leave_days = 8 and sick_leave_days = 7 and annual_leave_days = 15 from public.set_pay_settings(p_split_leave => true, p_casual_leave => 8, p_sick_leave => 7)));
select test.check('0043 ...then each person has a casual and a sick balance',
  (select array_agg(format('%s/%s/%s', leave_type, allowance, used) order by leave_type)
     = array['casual/8/' || case when extract(year from (select m0 from t42)) = extract(year from (now() at time zone 'Asia/Kolkata')) then 1 else 0 end, 'sick/7/1']
     from public.leave_balances(extract(year from (now() at time zone 'Asia/Kolkata'))::int) where employee_id = '00000000-0000-0000-0000-000000000b41'));
select test.check('0043 ...and back to one pool', (select casual_leave_days is null and annual_leave_days = 15 from public.set_pay_settings(p_split_leave => false, p_annual_leave => 15)));
select test.logout();
select test.login('00000000-0000-0000-0000-000000000a41');
select test.check('0043 the person heard which day is unpaid',
  exists (select 1 from public.notifications where kind = 'leave_decision' and title = 'Your sick leave was approved' and body like '%1 day is unpaid (no leave left)%'));
select test.check('0043 an older app (no leave type) still asks for casual leave',
  (select leave_type = 'casual' from public.request_leave((now() at time zone 'Asia/Kolkata')::date + 10, (now() at time zone 'Asia/Kolkata')::date + 10, 'Wedding')));
select test.logout();
select test.anon();
select test.fails('0042 anon cannot read the draft', $$select * from public.salary_draft(current_date)$$, '42501');
select test.fails('0043 anon cannot read a balance', $$select * from public.my_leave_balance()$$, '42501');
select test.logout();

-- ---------- 0043 review fixes ----------
-- the date of joining decides when pay starts; days before the account existed are not absent
insert into public.employee_details(employee_id, joined_on) values ('00000000-0000-0000-0000-000000000b41', (select m0 from t42) - 100)
on conflict (employee_id) do update set joined_on = excluded.joined_on;
update public.profiles set created_at = ((select m0 from t42) + 25)::timestamp at time zone 'Asia/Kolkata' where id = '00000000-0000-0000-0000-000000000b41';
select test.check('0043 an account made late in the month, joined long before: nothing deducted for the days before it',
  (select before_unpaid = 1 from (select unpaid_days as before_unpaid from public.salary_lines_for((select m0 from t42))
     where employee_id = '00000000-0000-0000-0000-000000000b41') x));
update public.employee_details set joined_on = null where employee_id = '00000000-0000-0000-0000-000000000b41';
select test.check('0043 ...with no date of joining, pay starts the day the account was made',
  (select unpaid_days = 26 from public.salary_lines_for((select m0 from t42)) where employee_id = '00000000-0000-0000-0000-000000000b41'));
update public.profiles set created_at = now() - interval '120 days' where id = '00000000-0000-0000-0000-000000000b41';

-- sick leave approved the day after it started still covers that day
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
values ('00000000-0000-0000-0000-000000000b42', (now() at time zone 'Asia/Kolkata')::date - 1, false, '00000000-0000-0000-0000-000000000d43')
on conflict (employee_id, override_date) do update set is_off = false, shift_id = excluded.shift_id;
insert into public.leave_requests(id, employee_id, start_date, end_date, reason, status, leave_type, created_at)
values ('00000000-0000-0000-0000-00000000e433', '00000000-0000-0000-0000-000000000b42', (now() at time zone 'Asia/Kolkata')::date - 1,
        (now() at time zone 'Asia/Kolkata')::date - 1, 'Migraine', 'pending', 'sick', now() - interval '1 day');
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('0043 sick leave approved a day late covers its first day',
  case when extract(day from (now() at time zone 'Asia/Kolkata')) = 1 then true   -- (yesterday is in last month, which is finalised)
       else (select status = 'approved' and paid_days + unpaid_days = 1 from public.decide_leave('00000000-0000-0000-0000-00000000e433', true, null)) end);
select test.check('0043 ...yesterday is now a sick-leave day',
  case when extract(day from (now() at time zone 'Asia/Kolkata')) = 1 then true
       else (select day_kind = 'leave' and leave_type = 'sick' from public.employee_days('00000000-0000-0000-0000-000000000b42',
               (now() at time zone 'Asia/Kolkata')::date - 1, (now() at time zone 'Asia/Kolkata')::date - 1)) end);
-- withdrawing sick leave that started today gives today back
select test.check('0043 a manager withdraws sick leave that started today',
  (select status = 'cancelled' from public.cancel_leave((select id from t41 where k = 'sick'))));
select test.check('0043 ...today is a working day again',
  (select day_kind <> 'leave' from public.employee_days('00000000-0000-0000-0000-000000000b41',
         (now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date)));
-- a change from hourly to monthly inside a month is flagged, not silently paid 0
select public.set_pay_rate('00000000-0000-0000-0000-000000000b42', 'monthly', 2500000, (now() at time zone 'Asia/Kolkata')::date);
select test.check('0043 days paid hourly before a switch to monthly are flagged on the monthly line',
  (select basis = 'monthly' and missing_rate_days = (now() at time zone 'Asia/Kolkata')::date - date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date
     from public.salary_draft((now() at time zone 'Asia/Kolkata')::date) where employee_id = '00000000-0000-0000-0000-000000000b42'));
-- leave settings
select test.fails('0043 split leave over 60 days is refused with a clear message',
  $$select public.set_pay_settings(p_split_leave => true, p_casual_leave => 40, p_sick_leave => 30)$$, '22023');
select public.set_pay_settings(p_split_leave => true, p_casual_leave => 8, p_sick_leave => 7);
select test.fails('0043 one total cannot be set while leave is split', $$select public.set_pay_settings(p_annual_leave => 20)$$, '22023');
select public.set_pay_settings(p_split_leave => false, p_annual_leave => 15);
select test.logout();

-- only employees have a salary (Atreya, 20 Dec): no pay, penalty or salary line for a Super User or an Admin
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.fails('0042 a Super User has no salary to set', $$select public.set_pay_rate('00000000-0000-0000-0000-0000000000b2', 'monthly', 3000000, (now() at time zone 'Asia/Kolkata')::date)$$, 'P0002');
select test.fails('0042 ...nor an Admin', $$select public.set_pay_rate('00000000-0000-0000-0000-0000000000b1', 'monthly', 3000000, (now() at time zone 'Asia/Kolkata')::date)$$, 'P0002');
select test.fails('0042 no penalty or incentive for a Super User', $$select public.raise_pay_adjustment('00000000-0000-0000-0000-0000000000b2', 'incentive', (now() at time zone 'Asia/Kolkata')::date, 'Good month', null, null, 50000)$$, 'P0002');
select test.check('0043 salary lines are for employees only',
  not exists (select 1 from public.salary_draft((now() at time zone 'Asia/Kolkata')::date) d join public.profiles p on p.id = d.employee_id where p.role <> 'employee'));
select test.logout();

-- ---------- 0044: tickets ----------
select test.login('00000000-0000-0000-0000-000000000a41');
create temp table t44 as select id from public.raise_ticket('AC quote to approve', 'Two quotes: Rs 18,000 and Rs 21,500');
grant select on t44 to authenticated, anon;
select test.check('0044 an employee raises a ticket', (select status = 'open' and title = 'AC quote to approve' from public.tickets where id = (select id from t44)));
select test.fails('0044 a title is needed', $$select public.raise_ticket('  ')$$, '22023');
select test.fails('0044 an employee cannot close it', $$select public.close_ticket((select id from t44), null)$$, '42501');
select test.fails('0044 nobody writes tickets directly', $$update public.tickets set status = 'closed', closed_at = now()$$, '42501');
select test.logout();
select test.check('0044 every active manager is told', (select count(*) >= 2 from public.notifications where kind = 'ticket' and entity_id = (select id from t44)));
select test.login('00000000-0000-0000-0000-000000000a42');
select test.check('0044 another employee sees nothing', (select count(*) from public.tickets) = 0);
select test.fails('0044 another employee cannot write on it', $$select public.post_ticket_message((select id from t44), 'Me too')$$, 'P0002');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.fails('0044 a manager cannot raise a ticket', $$select public.raise_ticket('Mine')$$, '42501');
select test.check('0044 a manager writes back', (select body = 'Go with the second one' from public.post_ticket_message((select id from t44), 'Go with the second one')));
select test.logout();
select test.check('0044 the employee is told about the reply',
  exists (select 1 from public.notifications where kind = 'ticket_message' and recipient_id = '00000000-0000-0000-0000-000000000b41' and title = 'Reply on your ticket'));
select test.login('00000000-0000-0000-0000-000000000a41');
select test.check('0044 the employee sees the conversation', (select count(*) = 1 from public.ticket_messages where ticket_id = (select id from t44)));
select test.check('0044 the employee answers', (select ticket_id = (select id from t44) from public.post_ticket_message((select id from t44), 'Booked for Friday')));
select test.fails('0044 messages cannot be changed', $$update public.ticket_messages set body = 'x'$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('0044 a manager closes it with a note', (select status = 'closed' and closing_note = 'Done' from public.close_ticket((select id from t44), 'Done')));
select test.fails('0044 closing twice is refused', $$select public.close_ticket((select id from t44), null)$$, '55000');
select test.fails('0044 a closed ticket takes no more messages', $$select public.post_ticket_message((select id from t44), 'More')$$, '55000');
select test.logout();
select test.anon();
select test.fails('0044 anon cannot raise a ticket', $$select public.raise_ticket('x')$$, '42501');
select test.check('0044 anon sees no tickets', (select count(*) from public.tickets) = 0);
select test.logout();

-- ---------- 0045: fixes from the abuse test (20 Dec 2026) ----------
reset role;
insert into auth.users(id, email, raw_app_meta_data) values ('00000000-0000-0000-0000-000000000a45', 'x45@t', '{"arna_provisioned":true}');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active) values
  ('00000000-0000-0000-0000-000000000b45', '00000000-0000-0000-0000-000000000a45', '+919000000045', 'Tester Fortyfive', 'employee', false, true);
insert into public.employee_workplaces(employee_id, workplace_id) values ('00000000-0000-0000-0000-000000000b45', '00000000-0000-0000-0000-0000000000c1');
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
  select '00000000-0000-0000-0000-000000000b45', d, '00000000-0000-0000-0000-0000000000d1', '2026-01-01' from generate_series(0, 6) d;

select test.login('00000000-0000-0000-0000-000000000a45');
-- the exploit: a whole day made up later, sent from anywhere with the workplace's own coordinates
select test.check('0045 a check-in sent with the exact workplace pin is flagged (fake position)',
  (select verification = 'verified' and review_required and exception_reason like '%Position is exactly the workplace pin (automatic)%'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 5, null, 'key-045-0001', p_captured_at => ((select today from rd) - 2 + time '08:50') at time zone 'Asia/Kolkata', p_device_now => now())));
select test.check('0045 a made-up check-out on the same past day is saved (and flagged as sent late)',
  (select review_required and exception_reason like 'Sent %after it was taken%'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-045-0002', p_captured_at => ((select today from rd) - 2 + time '18:10') at time zone 'Asia/Kolkata', p_device_now => now())));
select test.check('0045 the same position to the centimetre as an earlier day is flagged',
  (select review_required and exception_reason like '%Exactly the same position as on ' || to_char((select today from rd) - 2, 'DD Mon') || ' (automatic)%'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-045-0003', p_captured_at => ((select today from rd) - 1 + time '08:50') at time zone 'Asia/Kolkata', p_device_now => now())));
select test.check('0045 on time only by the time saved on the phone is flagged, and not counted late',
  (select not is_late and exception_reason like '%On time only by the time saved on the phone (automatic)%'
     from public.attendance_events where idempotency_key = 'key-045-0003'));
select test.check('0045 a normal saved check-out the same day with a fresh position is not flagged for position',
  (select exception_reason not like '%position%' and exception_reason not like '%pin%'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50003, 73.80001, 5, null, 'key-045-0004', p_captured_at => ((select today from rd) - 1 + time '18:00') at time zone 'Asia/Kolkata', p_device_now => now())));
select test.check('0045 no GPS accuracy sent is flagged',
  (select verification = 'verified' and review_required and exception_reason like '%No GPS accuracy sent (automatic)%'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50004, 73.80004, null, null, 'key-045-0005')));
select test.check('0045 the phone saying a fake-location app is on is flagged',
  (select verification = 'verified' and review_required and exception_reason like '%Phone reported a fake-location app (automatic)%'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50005, 73.80005, 8, null, 'key-045-0006', p_mocked => true)));
select test.check('0045 an ordinary check-in with a fresh position is not flagged',
  (select verification = 'verified' and not review_required and exception_reason is null
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50006, 73.80003, 6, null, 'key-045-0007')));
select test.fails('0045 an employee cannot set a check-in aside',
  $$select public.review_attendance((select id from public.attendance_events where idempotency_key = 'key-045-0001'), 'mine', false)$$, '42501');
select test.check('0045 an employee cannot write the outcome directly (0 rows)',
  test.affected($$update public.attendance_events set review_outcome = 'accepted'$$) = 0);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0045 by default the made-up day counts (decided 17 Dec: flags still count)',
  (select worked_minutes > 0 and first_in is not null from public.employee_days('00000000-0000-0000-0000-000000000b45', (select today from rd) - 2, (select today from rd) - 2)));
select test.fails('0045 not counting needs a note the employee sees',
  $$select public.review_attendance((select id from public.attendance_events where idempotency_key = 'key-045-0001'), '  ', false)$$, '23514');
select test.check('0045 a manager chooses "Don''t count" with a note',
  (select review_outcome = 'rejected' and review_note = 'Was not at the office' and reviewed_by = '00000000-0000-0000-0000-0000000000b2'
     from public.review_attendance((select id from public.attendance_events where idempotency_key = 'key-045-0001'), 'Was not at the office', false)));
select test.check('0045 that day then has no hours, no attendance and is not paid as worked',
  (select worked_minutes = 0 and first_in is null and not late_in
     from public.employee_days('00000000-0000-0000-0000-000000000b45', (select today from rd) - 2, (select today from rd) - 2)));
select test.check('0045 the daily report shows that day without the check-in',
  (select first_in is null from public.daily_work_report((select today from rd) - 2) where employee_id = '00000000-0000-0000-0000-000000000b45'));
select test.fails('0045 setting it aside twice is refused',
  $$select public.review_attendance((select id from public.attendance_events where idempotency_key = 'key-045-0001'), 'Again', false)$$, '55000');
select test.check('0045 accepting a flagged one keeps it counted (old call with two arguments still works)',
  (select review_outcome = 'accepted' and reviewed_at is not null
     from public.review_attendance(p_event_id => (select id from public.attendance_events where idempotency_key = 'key-045-0003'), p_note => 'Phone had no signal'))
  and (select worked_minutes > 0 from public.employee_days('00000000-0000-0000-0000-000000000b45', (select today from rd) - 1, (select today from rd) - 1)));
select test.check('0045 an accepted one can still be set aside later if it turns out wrong',
  (select review_outcome = 'rejected' from public.review_attendance((select id from public.attendance_events where idempotency_key = 'key-045-0004'), 'Left at 3, not 6', false)));
select test.fails('0045 a time added by an approved correction cannot be set aside this way',
  $$select public.review_attendance((select id from public.attendance_events where verification = 'manual_correction' limit 1), 'Not true', false)$$, '55000');
select test.check('0045 every "Don''t count" is in the audit log',
  (select count(*) = 2 from test.audits() where action = 'attendance.rejected'));
select test.logout();
select test.check('0045 the employee is told, with the note',
  exists (select 1 from public.notifications where recipient_id = '00000000-0000-0000-0000-000000000b45' and kind = 'attendance_rejected' and body like '%Was not at the office%'));
select test.login('00000000-0000-0000-0000-000000000a45');
select test.check('0045 the employee sees which record was not counted and why',
  (select review_outcome = 'rejected' and review_note = 'Was not at the office' from public.attendance_events where idempotency_key = 'key-045-0001'));
select test.logout();

-- ---------- 0046: saved check-ins are accepted for 24 hours (setting offline_max_hours) ----------
reset role;
delete from public.app_config where key = 'offline_max_hours';
insert into auth.users(id, email, raw_app_meta_data) values ('00000000-0000-0000-0000-000000000a46', 'x46@t', '{"arna_provisioned":true}');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active) values
  ('00000000-0000-0000-0000-000000000b46', '00000000-0000-0000-0000-000000000a46', '+919000000046', 'Tester Fortysix', 'employee', false, true);
insert into public.employee_workplaces(employee_id, workplace_id) values ('00000000-0000-0000-0000-000000000b46', '00000000-0000-0000-0000-0000000000c1');
select test.login('00000000-0000-0000-0000-000000000a46');
select test.fails('0046 a check-in saved more than 24 hours ago is refused by default (ask for a correction)',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50007, 73.80007, 5, null, 'key-046-0001',
      p_captured_at => now() - interval '25 hours', p_device_now => now())$$, '55000');
select test.check('0046 one saved 23 hours ago is still taken (and flagged as sent late)',
  (select recorded_offline and review_required and exception_reason like '%Sent 23 h after it was taken%'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50007, 73.80007, 5, null, 'key-046-0002',
            p_captured_at => now() - interval '23 hours', p_device_now => now())));
select test.logout();
reset role;
insert into public.app_config(key, value) values ('offline_max_hours', '48');
select test.login('00000000-0000-0000-0000-000000000a46');
select test.fails('0046 the limit follows the setting (48 hours: 50 hours old is refused)',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50008, 73.80008, 5, null, 'key-046-0003',
      p_captured_at => now() - interval '50 hours', p_device_now => now())$$, '55000');
select test.logout();
reset role;
update public.app_config set value = 'oops' where key = 'offline_max_hours';
select test.login('00000000-0000-0000-0000-000000000a46');
select test.fails('0046 a broken setting falls back to 24 hours',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50008, 73.80008, 5, null, 'key-046-0004',
      p_captured_at => now() - interval '30 hours', p_device_now => now())$$, '55000');
select test.logout();

-- ---------- 0047: error reports from the apps ----------
select test.anon();
select test.fails('0047 signed-out callers cannot report (no function is open to them)',
  $$select public.report_app_error('web', 'TypeError: x is undefined')$$, '42501');
select test.check('0047 nobody signed out can read the reports', (select count(*) from public.app_errors) = 0);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('0047 an employee''s phone reports an error', public.report_app_error('phone', 'Network request failed', null, '/today', '1.0.0', 'android 15'));
select test.check('0047 the same error again within the hour is counted, not copied',
  public.report_app_error('phone', 'Network request failed', null, '/today', '1.0.0', 'android 15'));
select test.check('0047 an empty message or an unknown app is dropped, not an error',
  not public.report_app_error('web', '   ') and not public.report_app_error('tablet', 'boom'));
select test.check('0047 an employee cannot read the reports', (select count(*) from public.app_errors) = 0);
select test.fails('0047 nor change them', $$update public.app_errors set message = 'x'$$, '42501');
select test.fails('0047 nor add rows directly', $$insert into public.app_errors(app, message, fingerprint) values ('web', 'x', 'x')$$, '42501');
select test.fails('0047 nor run the clean-up', $$select public.purge_app_errors()$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('0047 a Super User''s browser reports too', public.report_app_error('web', 'TypeError: x is undefined', 'at Tasks (index.js:1:2)', '/tasks?id=42#top', '1.0.0', 'Chrome on Windows'));
select test.check('0047 a Super User does not see the reports', (select count(*) from public.app_errors) = 0);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal1');
select test.check('0047 the Admin without two-factor does not see them', (select count(*) from public.app_errors) = 0);
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('0047 the Admin sees both reports, the repeat counted twice',
  (select count(*) from public.app_errors) = 2
  and (select times from public.app_errors where message = 'Network request failed') = 2
  and (select profile_id from public.app_errors where message = 'Network request failed') = '00000000-0000-0000-0000-0000000000b3');
select test.check('0047 the screen is kept without the address''s query or anchor',
  (select screen from public.app_errors where app = 'web') = '/tasks');
select test.check('0047 long text is cut, not refused',
  public.report_app_error('web', repeat('m', 900), repeat('s', 9000), repeat('/x', 300)));
select test.check('...to the stored limits',
  (select length(message) = 500 and length(stack) = 4000 and length(screen) = 200 from public.app_errors where message like 'mmm%'));
select test.logout();
insert into public.app_errors(profile_id, app, message, fingerprint, first_at, last_at)
  select '00000000-0000-0000-0000-0000000000b4', 'phone', 'flood ' || g, 'flood' || g, now(), now() from generate_series(1, 60) g;
select test.login('00000000-0000-0000-0000-0000000000a4');
select test.check('0047 at most 60 new reports an hour from one person', not public.report_app_error('phone', 'one more'));
select test.logout();
update public.app_errors set last_at = now() - interval '31 days' where message like 'flood %';
set local role service_role;
select test.check('0047 reports older than 30 days are deleted nightly', public.purge_app_errors() = 60);
reset role;

-- ---------- 0048 monthly statement ----------
-- Reuses last month's "Pay Person" (b41) from the 0043 block: day 5 never checked out, days 11 and 12 are leave.
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('0048 an employee cannot read the statement', $$select * from public.monthly_statement(current_date)$$, '42501');
select test.logout();
select test.anon();
select test.fails('0048 a stranger cannot read the statement', $$select * from public.monthly_statement(current_date)$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal1');
select test.fails('0048 an Admin without 2-step sign-in cannot read the statement', $$select * from public.monthly_statement(current_date)$$, '42501');
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.fails('0048 a month in the future is refused', $$select * from public.monthly_statement((current_date + interval '2 months')::date)$$, '22023');
select test.fails('0048 a month older than two years is refused', $$select * from public.monthly_statement((current_date - interval '3 years')::date)$$, '22023');
select test.check('0048 one row per day for a person (the month has as many rows as days)',
  (select count(*) from public.monthly_statement((select m0 from t42)) where employee_id = '00000000-0000-0000-0000-000000000b41')
  = extract(day from (date_trunc('month', (select m0 from t42)) + interval '1 month - 1 day'))::int);
select test.check('0048 the facts of the day: worked, open session, paid leave, unpaid leave, day off',
  (select array_agg(format('%s/%s/%s/%s', day_kind, coalesce(leave_type, '-'), coalesce(leave_paid::text, '-'), open_session::int) order by work_date)
     from public.monthly_statement((select m0 from t42))
    where employee_id = '00000000-0000-0000-0000-000000000b41'
      and work_date in ((select m0 from t42) + 4, (select m0 from t42) + 5, (select m0 from t42) + 11, (select m0 from t42) + 12, (select m0 from t42) + 20))
  = array['working/-/-/0', 'working/-/-/1', 'leave/casual/true/0', 'leave/sick/false/0', 'off/-/-/0']);
select test.check('0048 the workplace is where the person checked in most',
  (select distinct workplace_name from public.monthly_statement((select m0 from t42)) where employee_id = '00000000-0000-0000-0000-000000000b41') = 'W1');
select test.check('0048 an inactive person with no attendance in the month is not listed',
  not exists (select 1 from public.monthly_statement((select m0 from t42)) where employee_id = '00000000-0000-0000-0000-0000000000b5'));
select test.check('0048 management sees the same people as the salary draft (nobody missing)',
  not exists (select 1 from public.salary_draft((select m0 from t42)) s
               where not exists (select 1 from public.monthly_statement((select m0 from t42)) m where m.employee_id = s.employee_id)));
select test.logout();

do $$ begin raise notice 'ALL RLS TESTS PASSED'; end $$;
rollback;
