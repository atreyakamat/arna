-- Shared helpers (test.check/fails/affected/login/anon/logout) and fixtures. Included with \ir by rls.sql and security.sql.
-- Expects an open transaction; everything is rolled back by the caller.
\set ON_ERROR_STOP on
begin;
-- The sign-up guard (0015) is a deferred constraint trigger; the tests never commit, so check every statement at once.
set constraints auth.guard_new_auth_user immediate;

create schema test;
grant usage on schema test to anon, authenticated, service_role;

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
-- long-standing people: 0074 treats someone added today differently (see new_staff.sql)
update public.profiles set created_at = now() - interval '30 days';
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


-- Reading the audit log is the Admin's alone (0049), but most tests check that something *was* audited while
-- signed in as whoever did it. This reads the rows past RLS, so those checks stay about auditing rather than
-- about who may look. Who may look is tested on its own, in section 4 of rls.sql.
create function test.audits() returns setof public.audit_logs
  language sql security definer set search_path = '' as $$ select * from public.audit_logs $$;

-- "This must change nothing", whichever way the database says no: some attempts are refused loudly (a trigger
-- raises), others quietly (RLS matches no row). Both are fine; changing the data is not. Give it the statement
-- to attempt and an expression that reads the value it must not move.
create function test.cannot_change(stmt text, probe text) returns boolean language plpgsql as $$
declare before_v text; after_v text;
begin
  execute 'select (' || probe || ')::text' into before_v;
  begin
    execute stmt;
  exception when others then null; -- refused loudly; the probe below is what decides
  end;
  execute 'select (' || probe || ')::text' into after_v;
  return before_v is not distinct from after_v;
end $$;

-- One check-in a day (0053): to start another session for the same person, move what they did today into the past.
create sequence test.days_back start 40;
create function test.new_day(emp uuid) returns void language plpgsql security definer as $$
declare k int := nextval('test.days_back');
begin
  set local session_replication_role = replica;
  update public.attendance_events set ist_date = ist_date - k, occurred_at = occurred_at - make_interval(days => k)
   where employee_id = emp and ist_date = (now() at time zone 'Asia/Kolkata')::date;
  set local session_replication_role = origin;
end $$;
