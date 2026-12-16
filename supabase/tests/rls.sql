-- Row-level-security and integrity tests. Plain SQL (no pgTAP needed). Runs inside one transaction
-- that is rolled back, and aborts on the first failure. Run with: scripts/db.sh test
\set ON_ERROR_STOP on
begin;

create schema test;
grant usage on schema test to anon, authenticated;

create function test.check(name text, ok boolean) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAILED - %', name; end if;
  raise notice 'ok - %', name;
end $$;

-- run a statement and require it to fail (optionally with a given SQLSTATE)
create function test.fails(name text, stmt text, state text default null) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if state is not null and sqlstate <> state then
      raise exception 'FAILED - % (expected %, got % %)', name, state, sqlstate, sqlerrm;
    end if;
    raise notice 'ok - %', name;
    return;
  end;
  raise exception 'FAILED - % (statement succeeded)', name;
end $$;

-- run a statement and return how many rows it changed
create function test.affected(stmt text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end $$;

create function test.login(uid uuid, aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'aal', aal)::text, true);
  set local role authenticated;
end $$;
create function test.anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  set local role anon;
end $$;
create function test.logout() returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', '', true);
end $$;

-- ---------- fixtures (as superuser, bypassing RLS) ----------
-- auth ids a*, profile ids b*
insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin@t'), ('00000000-0000-0000-0000-0000000000a2', 'super@t'),
  ('00000000-0000-0000-0000-0000000000a3', 'e1@t'),    ('00000000-0000-0000-0000-0000000000a4', 'e2@t'),
  ('00000000-0000-0000-0000-0000000000a5', 'gone@t'),  ('00000000-0000-0000-0000-0000000000a6', 'new@t');
insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password, is_active) values
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', '+919000000001', 'Admin',    'admin',      false, true),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000a2', '+919000000002', 'Super',    'super_user', false, true),
  ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000a3', '+919000000003', 'Emp One',  'employee',   false, true),
  ('00000000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-0000000000a4', '+919000000004', 'Emp Two',  'employee',   false, true),
  ('00000000-0000-0000-0000-0000000000b5', '00000000-0000-0000-0000-0000000000a5', '+919000000005', 'Gone',     'employee',   false, false),
  ('00000000-0000-0000-0000-0000000000b6', '00000000-0000-0000-0000-0000000000a6', '+919000000006', 'Newbie',   'employee',   true,  true);
insert into public.workplaces(id, name, latitude, longitude) values
  ('00000000-0000-0000-0000-0000000000c1', 'W1', 15.5, 73.8), ('00000000-0000-0000-0000-0000000000c2', 'W2', 15.6, 73.9),
  ('00000000-0000-0000-0000-0000000000c3', 'W3 unassigned', 15.7, 74.0);
insert into public.employee_workplaces(employee_id, workplace_id) values
  ('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-0000000000c2'),
  ('00000000-0000-0000-0000-0000000000b5', '00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-0000000000b6', '00000000-0000-0000-0000-0000000000c1');
insert into public.shifts(id, name, start_time, end_time) values ('00000000-0000-0000-0000-0000000000d1', 'Day', '09:00', '18:00');
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from) values
  ('00000000-0000-0000-0000-0000000000b3', 1, '00000000-0000-0000-0000-0000000000d1', '2026-01-01'),
  ('00000000-0000-0000-0000-0000000000b4', 1, '00000000-0000-0000-0000-0000000000d1', '2026-01-01');
insert into public.holidays(holiday_date, name) values ('2026-01-26', 'Republic Day');
insert into public.schedule_overrides(employee_id, override_date, is_off) values
  ('00000000-0000-0000-0000-0000000000b3', '2026-02-02', true), ('00000000-0000-0000-0000-0000000000b4', '2026-02-02', true);
insert into public.audit_logs(actor_id, action, entity_type) values ('00000000-0000-0000-0000-0000000000b2', 'test.seed', 'profile');
insert into public.attendance_events(id, employee_id, event_type, verification, idempotency_key) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000b3', 'check_in', 'verified', 'k1');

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
select test.check('super user reads audit log', (select count(*) from public.audit_logs) >= 1);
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
  exists (select 1 from public.audit_logs where action = 'workplace.create'
    and actor_id = '00000000-0000-0000-0000-0000000000b2' and summary = 'Created workplace Audited (300 m)'));
select test.check('super user adds the holiday', test.affected($$insert into public.holidays(holiday_date, name) values ('2026-12-25', 'Christmas')$$) = 1);
select test.check('adding a holiday audits it',
  exists (select 1 from public.audit_logs where action = 'holiday.add' and summary like '%Christmas%2026-12-25'));
select test.check('weekly change returns the two new rows',
  (select count(*) from public.set_weekly_schedule('00000000-0000-0000-0000-0000000000b4',
     '[{"weekday":2,"shiftId":"00000000-0000-0000-0000-0000000000d1"},{"weekday":3,"shiftId":"00000000-0000-0000-0000-0000000000d1"}]'::jsonb,
     ((now() at time zone 'Asia/Kolkata')::date + 1))) = 2);
select test.check('weekly change closes the old row',
  (select count(*) from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b4'
       and valid_to = (now() at time zone 'Asia/Kolkata')::date) = 1);
select test.check('weekly change is audited once, with the actor',
  (select count(*) from public.audit_logs where action = 'schedule.set_weekly'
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
  and exists (select 1 from public.audit_logs where action = 'auth.password_changed'
              and entity_id = '00000000-0000-0000-0000-0000000000b6'));

-- ---------- 0007: employee_details ----------
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('super user saves details for an employee',
  test.affected($$insert into public.employee_details(employee_id, employee_code, job_title) values ('00000000-0000-0000-0000-0000000000b3', 'E-001', 'Cashier')$$) = 1);
select test.check('saving details is audited',
  exists (select 1 from public.audit_logs where action = 'employee.update_details' and entity_id = '00000000-0000-0000-0000-0000000000b3'));
select test.fails('duplicate employee code (any case) is rejected',
  $$insert into public.employee_details(employee_id, employee_code) values ('00000000-0000-0000-0000-0000000000b4', 'e-001')$$, '23505');
select test.fails('invalid employee code is rejected',
  $$insert into public.employee_details(employee_id, employee_code) values ('00000000-0000-0000-0000-0000000000b4', 'bad code!')$$, '23514');
select test.fails('super user cannot write details for a manager',
  $$insert into public.employee_details(employee_id, job_title) values ('00000000-0000-0000-0000-0000000000b1', 'Boss')$$, '42501');
select test.check('no delete policy: delete affects 0 rows',
  test.affected($$delete from public.employee_details where employee_id = '00000000-0000-0000-0000-0000000000b3'$$) = 0);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('admin can write details for a manager',
  test.affected($$insert into public.employee_details(employee_id, job_title) values ('00000000-0000-0000-0000-0000000000b2', 'Owner')$$) = 1);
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

-- ---------- 0008: only provisioned accounts can be created once an Admin exists ----------
select test.fails('self sign-up style insert (no provisioned marker) is rejected',
  $$insert into auth.users(id, email, raw_app_meta_data) values (gen_random_uuid(), 'attacker@x', '{"provider":"email"}')$$, '42501');
select test.fails('forged user_metadata does not help',
  $$insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values (gen_random_uuid(), 'attacker2@x', '{}', '{"arna_provisioned":"true"}')$$, '42501');
select test.check('provision-user style insert (service role marker) is accepted',
  test.affected($$insert into auth.users(id, email, raw_app_meta_data) values (gen_random_uuid(), 'ok@x', '{"arna_provisioned":true}')$$) = 1);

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
select test.check('verified check-in inside the fence; first check-in of the day is late for a 00:00 shift with no grace',
  (select verification = 'verified' and is_late and not review_required and distance_from_workplace_m < 5
          and shift_id = '00000000-0000-0000-0000-0000000000d2' and shift_start = '00:00' and shift_grace_minutes = 0
     from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.6, 73.9, 12, null, 'key-b4-0001')));
select test.check('a retried request (same key) returns the original and adds no row',
  (select (public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.6, 73.9, 12, null, 'key-b4-0001')).id)
   = (select id from public.attendance_events where idempotency_key = 'key-b4-0001')
  and (select count(*) from public.attendance_events where idempotency_key = 'key-b4-0001') = 1);
select test.fails('cannot check in twice in a row',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.6, 73.9, 12, null, 'key-b4-0002')$$, '23505');
select test.fails('outside the geofence needs a reason',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.7, 73.9, 12, null, 'key-b4-0003')$$, '23514');
select test.check('outside the fence with a reason is recorded as an exception for review',
  (select verification = 'outside_geofence' and review_required and exception_reason = 'Left for supplier'
          and distance_from_workplace_m > 10000 and event_type = 'check_out'
     from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.7, 73.9, 12, 'Left for supplier', 'key-b4-0004')));
select test.fails('cannot check out without an open check-in',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.6, 73.9, 12, null, 'key-b4-0005')$$, '55000');
select test.check('second check-in of the day is never flagged late',
  (select not is_late and shift_id is null from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.6, 73.9, 12, null, 'key-b4-0006')));
select test.fails('permission denied needs a reason',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'denied', null, null, null, '  ', 'key-b4-0007')$$, '23514');
select test.check('permission denied with a reason: unverified, no coordinates stored, flagged',
  (select verification = 'permission_denied' and latitude is null and longitude is null and review_required
     from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'denied', 15.6, 73.9, 5, 'Phone asked every time and I tapped no', 'key-b4-0008')));
select test.check('GPS unavailable with a reason is recorded as unverified',
  (select verification = 'unverified_gps_unavailable' and review_required
     from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'unavailable', null, null, null, 'No GPS signal in the basement', 'key-b4-0009')));
select test.fails('cannot check out at a workplace they were not checked in to / not assigned to',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.5, 73.8, 5, null, 'key-b4-0010')$$, '42501');
select test.fails('unassigned workplace is refused',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c3', 'check_in', 'ok', 15.7, 74.0, 5, null, 'key-b4-0011')$$, '42501');
select test.fails('unknown GPS state is rejected',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'maybe', null, null, null, 'x', 'key-b4-0012')$$, '22023');
select test.fails('too-short request key is rejected',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.6, 73.9, 1, null, 'short')$$, '22023');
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
     from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 5, null, 'key-b7-0001')));
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a8');
select test.check('day off by override: attendance still recorded, never late, no shift',
  (select not is_late and shift_id is null from public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 5, null, 'key-b8-0001')));
select test.logout();

update public.profiles set must_change_password = true where id = '00000000-0000-0000-0000-0000000000b6';
select test.login('00000000-0000-0000-0000-0000000000a6');
select test.fails('an employee who has not changed the first-login password cannot record attendance',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 5, null, 'key-b6-0001')$$, '42501');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.fails('management accounts do not record attendance',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 5, null, 'key-b2-0001')$$, '42501');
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
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 5, null, 'key-anon-0001')$$, '42501');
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
  (select count(*) from public.audit_logs where action in ('attendance.correction_requested', 'attendance.correction_approved', 'attendance.correction_rejected')) = 6);
select test.fails('unknown request id',
  $$select public.decide_correction(gen_random_uuid(), true, null)$$, 'P0002');
select test.check('management reviews a flagged event',
  (select reviewed_by = '00000000-0000-0000-0000-0000000000b2' and reviewed_at is not null
     from public.review_attendance((select id from public.attendance_events where idempotency_key = 'key-b4-0004'), 'Supplier run confirmed')));
select test.fails('reviewing twice is refused',
  $$select public.review_attendance((select id from public.attendance_events where idempotency_key = 'key-b4-0004'), null)$$, '55000');
select test.fails('a verified (unflagged) event has nothing to review',
  $$select public.review_attendance((select id from public.attendance_events where idempotency_key = 'key-b4-0001'), null)$$, '55000');
select test.check('a decided correction cannot be changed even by management (0 rows via RLS)',
  test.affected($$update public.attendance_corrections set decision_note = 'edited'$$) = 0);
select test.logout();

-- today's session is unaffected by the old-day correction: b4 is still checked in and can check out
select test.login('00000000-0000-0000-0000-0000000000a4');
select test.check('old-day correction does not change today''s open session',
  (select event_type = 'check_out' from public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'ok', 15.6, 73.9, 5, null, 'key-b4-0100')));
select test.logout();
select test.anon();
select test.fails('anon cannot request corrections',
  $$select public.request_correction(null, 'check_out', now() - interval '1 hour', 'anon try')$$, '42501');
select test.check('anon sees no corrections', (select count(*) from public.attendance_corrections) = 0);
select test.logout();

do $$ begin raise notice 'ALL RLS TESTS PASSED'; end $$;
rollback;
