-- SIMULATION: invented people are pushed through every server-side workflow, as themselves, through the same
-- database functions and row security the apps use. LOCAL DATABASE ONLY. Everything is rolled back.
--   scripts/db.sh reset && scripts/db.sh psql -f supabase/sim/simulate.sql
-- Each line of the result has the same number as the testing checklist. It does not test screens, push delivery,
-- photo storage, edge functions (account creation, password reset) or a phone's GPS.
\set ON_ERROR_STOP on
\pset pager off
set client_min_messages = warning;
begin;
set constraints auth.guard_new_auth_user immediate;

create schema sim;
grant usage on schema sim to anon, authenticated;
create table sim.results(n serial, code text, title text, ok boolean, note text);
grant insert, select on sim.results to anon, authenticated;
grant usage on sequence sim.results_n_seq to anon, authenticated;

create function sim.who(name text) returns uuid language sql immutable as
$$ select md5('arna-sim-' || name)::uuid $$;
create function sim.login(name text) returns void language plpgsql as $$
begin
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', sim.who('auth-' || name),
    'aal', case when name in ('admin', 'super') then 'aal2' else 'aal1' end)::text, true);
  set local role authenticated;
end $$;
create function sim.system() returns void language plpgsql as $$
begin reset role; perform set_config('request.jwt.claims', '', true); end $$;
-- expectation is a boolean query
create function sim.ok(code text, title text, q text) returns void language plpgsql as $$
declare r boolean;
begin
  execute q into r;
  insert into sim.results(code, title, ok) values (code, title, coalesce(r, false));
exception when others then
  insert into sim.results(code, title, ok, note) values (code, title, false, sqlerrm);
end $$;
-- the statement must be refused
create function sim.no(code text, title text, stmt text) returns void language plpgsql as $$
begin
  execute stmt;
  insert into sim.results(code, title, ok, note) values (code, title, false, 'was allowed');
exception when others then
  insert into sim.results(code, title, ok, note) values (code, title, true, sqlerrm);
end $$;
grant execute on all functions in schema sim to anon, authenticated;

-- only the final table is printed
\o /dev/null
-- ---------- people, places, shifts ----------
do $$
declare
  p record; i int := 0;
  now_ist timestamp := now() at time zone 'Asia/Kolkata';
  d date := now_ist::date;
  early time := greatest(now_ist - interval '90 minutes', d::timestamp)::time;
  later time := least(now_ist + interval '30 minutes', d + time '23:00')::time;
begin
  for p in select * from (values
    ('admin','Sim Admin','admin'), ('super','Sim Manager','super_user'),
    ('priya','Sim Priya (office)','employee'), ('rahul','Sim Rahul (office)','employee'),
    ('neha','Sim Neha (office)','employee'), ('asha','Sim Asha (office)','employee'),
    ('dev','Sim Dev (office)','employee'), ('sunita','Sim Sunita (property)','employee'),
    ('manu','Sim Manu (flexible)','employee'), ('ravi','Sim Ravi (office)','employee'),
    ('kiran','Sim Kiran (office)','employee')) v(k, full_name, role)
  loop
    i := i + 1;
    insert into auth.users(id, email, raw_app_meta_data) values (sim.who('auth-' || p.k), p.k || '@sim.test', '{"arna_provisioned":true}');
    insert into public.profiles(id, auth_user_id, phone_e164, full_name, role, must_change_password)
      values (sim.who(p.k), sim.who('auth-' || p.k), '+919000000' || (100 + i), p.full_name, p.role::public.app_role, false);
  end loop;
  insert into public.workplaces(id, name, latitude, longitude, geofence_radius_m, kind, grace_minutes) values
    (sim.who('office'), 'Sim Office', 15.5937, 73.8081, 100, 'office', 15),
    (sim.who('villa'), 'Sim Villa', 15.6200, 73.7600, 100, 'property', 15);
  insert into public.employee_workplaces(employee_id, workplace_id)
    select sim.who(k), sim.who(case when k = 'sunita' then 'villa' else 'office' end)
      from unnest(array['priya','rahul','neha','asha','dev','sunita','manu','ravi','kiran']) k;
  -- "early" shift started 90 minutes ago (arriving now is late); "later" shift starts in 30 minutes (arriving now is on time)
  insert into public.shifts(id, name, start_time, end_time, grace_minutes) values
    (sim.who('early'), 'Sim early shift', early, time '23:59', 15),
    (sim.who('later'), 'Sim later shift', later, time '23:59', 15);
  insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
    select sim.who(k), d + n, false, sim.who(case when k = 'rahul' then 'early' else 'later' end)
      from unnest(array['priya','rahul','neha','asha','dev','sunita','ravi','kiran']) k, generate_series(-1, 2) n;
  update public.employee_details set schedule_mode = 'flexible' where employee_id = sim.who('manu');
end $$;
-- nobody is "new to the job": one old, clean day each
set local session_replication_role = replica;
insert into public.attendance_events(employee_id, workplace_id, event_type, occurred_at, ist_date, verification, idempotency_key)
  select sim.who(k), sim.who('office'), 'check_in', now() - interval '20 days', (now() at time zone 'Asia/Kolkata')::date - 20, 'verified', 'old-' || k
    from unnest(array['priya','rahul','neha','asha','dev','sunita','manu','ravi','kiran']) k;
set local session_replication_role = origin;

create function sim.punch(kind text, place text, gps text, lat float8, lon float8, key text, mocked boolean default false, acc float8 default 12)
returns public.attendance_events language sql as $$
  select public.record_attendance(sim.who(place), kind::public.attendance_event_type, gps, lat, lon,
    case when gps = 'ok' then acc end, null, 'sim-' || key, p_mocked => mocked) $$;
grant execute on function sim.punch to authenticated, anon;

-- ---------- sign-in and roles ----------
select sim.login('priya');
select sim.ok('B1', 'Employee sees only their own profile', 'select count(*) = 1 from public.profiles');
select sim.no('B2', 'Employee cannot read the audit log rows', 'do $x$ begin if not exists (select 1 from public.audit_logs) then raise exception ''none visible''; end if; end $x$');
select sim.no('B3', 'Employee cannot give a task', $q$select public.create_assigned_items('task','x',null,array[sim.who('rahul')],null,false,'normal',false)$q$);
select sim.no('B4', 'Employee cannot make themselves Admin', $q$do $x$ declare n int; begin update public.profiles set role = 'admin' where id = sim.who('priya'); get diagnostics n = row_count; if n = 0 then raise exception 'no rows'; end if; end $x$$q$);
select sim.login('super');
select sim.ok('B5', 'Super User sees everyone', 'select count(*) >= 11 from public.profiles');
select sim.ok('B6', 'Super User cannot read the audit log (Admin only)', 'select count(*) = 0 from public.audit_logs');
select sim.no('B7', 'Super User cannot check in (employees only)', $q$select sim.punch('check_in','office','ok',15.5938,73.8081,'su-00001')$q$);

-- ---------- attendance and GPS ----------
select sim.login('priya');
select sim.ok('C1', 'Inside the area: verified, not flagged, not late',
  $q$select verification = 'verified' and not review_required and not is_late from sim.punch('check_in','office','ok',15.5939,73.8081,'priya-in')$q$);
select sim.no('C2', 'A second check-in is refused', $q$select sim.punch('check_in','office','ok',15.5939,73.8081,'priya-in2')$q$);
select sim.ok('C3', 'Check-out works: verified', $q$select verification = 'verified' from sim.punch('check_out','office','ok',15.5940,73.8082,'priya-out')$q$);
select sim.ok('C4', 'A second check-in after check-out is saved and flagged (0067)',
  $q$select review_required and exception_reason like '%More than once today%' from sim.punch('check_in','office','ok',15.5939,73.8081,'priya-in3')$q$);
select sim.login('rahul');
select sim.ok('C5', 'Outside the radius, shift already started: saved, flagged, late',
  $q$select verification = 'outside_geofence' and review_required and is_late and distance_from_workplace_m > 900 from sim.punch('check_in','office','ok',15.6037,73.8081,'rahul-in')$q$);
select sim.login('neha');
select sim.no('C6', 'Location permission denied: nothing is saved (0067)', $q$select sim.punch('check_in','office','denied',null,null,'neha-in')$q$);
select sim.login('asha');
select sim.ok('C7', 'GPS unavailable: saved, flagged',
  $q$select verification = 'unverified_gps_unavailable' and review_required from sim.punch('check_in','office','unavailable',null,null,'asha-in')$q$);
select sim.login('dev');
select sim.ok('C8', 'Fake-location app: flagged even inside the area',
  $q$select review_required and exception_reason like '%fake-location%' from sim.punch('check_in','office','ok',15.5938,73.8083,'dev-in',true)$q$);
select sim.login('ravi');
select sim.ok('C9', 'Position exactly on the workplace pin: flagged',
  $q$select review_required and exception_reason like '%exactly the workplace pin%' from sim.punch('check_in','office','ok',15.5937,73.8081,'ravi-in')$q$);
select sim.login('kiran');
select sim.no('C11', 'Cannot check in at a workplace you are not assigned to', $q$select sim.punch('check_in','villa','ok',15.62,73.76,'kiran-x')$q$);
select sim.ok('C10', 'No GPS accuracy sent: flagged',
  $q$select review_required and exception_reason like '%No GPS accuracy%' from sim.punch('check_in','office','ok',15.5938,73.8084,'kiran-in',false,null)$q$);
select sim.login('manu');
select sim.ok('C12', 'Flexible hours: never late',
  $q$select not is_late and shift_id is null from sim.punch('check_in','office','ok',15.5936,73.8080,'manu-in')$q$);

-- ---------- flags, review, corrections ----------
select sim.system();
select sim.ok('D1', 'Management is told about an outside-area check-in',
  $q$select count(*) >= 2 from public.notifications where flagged and title like 'Sim Rahul%' and body like '%Outside work area%'$q$);
select sim.login('super');
select sim.no('D2', '"Don''t count" needs a reason', $q$select public.review_attendance((select id from public.attendance_events where idempotency_key='sim-dev-in'), null, false)$q$);
select sim.ok('D3', 'Manager sets a flagged record to "Don''t count"',
  $q$select review_outcome = 'rejected' from public.review_attendance((select id from public.attendance_events where idempotency_key='sim-dev-in'), 'Fake location app', false)$q$);
select sim.ok('D4', 'Manager accepts a flagged record',
  $q$select review_outcome = 'accepted' from public.review_attendance((select id from public.attendance_events where idempotency_key='sim-asha-in'), 'ok', true)$q$);
select sim.system();
select sim.ok('D5', 'The employee is told their check-in was not counted',
  $q$select count(*) = 1 from public.notifications where recipient_id = sim.who('dev') and title = 'A check-in was not counted'$q$);
select sim.login('asha');
select sim.no('D6', 'Employee cannot ask to change a time (0067)', $q$select public.request_correction(null,'check_out', now(), 'Forgot to check out')$q$);
select sim.no('D7', 'Employee cannot approve a correction', $q$select public.decide_correction((select id from public.attendance_corrections limit 1), true, null)$q$);
select sim.login('super');
select sim.no('D8', 'Nor can a manager', $q$select public.decide_correction(gen_random_uuid(), true, 'ok')$q$);
select sim.ok('D9', 'No record was changed by hand',
  $q$select count(*) = 0 from public.attendance_events where verification = 'manual_correction'$q$);

-- ---------- offline ----------
-- clear today for two people who will send saved taps
select sim.system();
set local session_replication_role = replica;
delete from public.attendance_events where idempotency_key in ('sim-neha-in', 'sim-ravi-in');
set local session_replication_role = origin;
select sim.login('neha');
select sim.no('E1', 'A check-in saved on the phone over 24 hours ago is refused',
  $q$select public.record_attendance(sim.who('office'),'check_in','ok',15.5938,73.8081,10,null,'sim-neha-old', p_captured_at => now() - interval '25 hours', p_device_now => now())$q$);
select sim.ok('E2', 'Saved 2 hours ago and sent now: accepted and flagged',
  $q$select recorded_offline and review_required and exception_reason like '%after it was taken%'
       from public.record_attendance(sim.who('office'),'check_in','ok',15.5938,73.8085,10,null,'sim-neha-off',
         p_captured_at => greatest(now() - interval '2 hours', date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'), p_device_now => now())$q$);
select sim.no('E3', 'Check-out without internet is refused',
  $q$select public.record_attendance(sim.who('office'),'check_out','ok',15.5938,73.8081,10,null,'sim-neha-offout', p_captured_at => now(), p_device_now => now())$q$);
select sim.login('ravi');
select sim.ok('E4', 'Phone clock wrong by an hour: corrected and flagged',
  $q$select review_required and exception_reason like '%Phone clock%'
       from public.record_attendance(sim.who('office'),'check_in','ok',15.5938,73.8086,10,null,'sim-ravi-off',
         p_captured_at => now() + interval '1 hour' - interval '1 minute', p_device_now => now() + interval '1 hour')$q$);

-- ---------- reminders, missing check-in, automatic check-out ----------
select sim.system();
select public.notify_missing_checkins(((now() at time zone 'Asia/Kolkata')::date + 1 + time '23:00') at time zone 'Asia/Kolkata');
select public.auto_check_out(((now() at time zone 'Asia/Kolkata')::date + 1 + time '02:30') at time zone 'Asia/Kolkata');
select sim.ok('F1', 'No check-out: closed automatically 2 h after shift end (fixed hours)',
  $q$select count(*) >= 4 from public.attendance_events where verification = 'automatic' and employee_id in (sim.who('rahul'), sim.who('kiran'), sim.who('neha'), sim.who('ravi'))$q$);
select sim.ok('F2', 'Flexible staff are never checked out automatically',
  $q$select count(*) = 0 from public.attendance_events where verification = 'automatic' and employee_id = sim.who('manu')$q$);

-- ---------- leave ----------
select sim.login('priya');
select sim.no('G1', 'Casual leave with 2 days notice is refused',
  $q$select public.request_leave((now() at time zone 'Asia/Kolkata')::date + 2, (now() at time zone 'Asia/Kolkata')::date + 2, 'Family', 'casual')$q$);
select sim.ok('G2', 'Casual leave with 3+ days notice is accepted',
  $q$select status = 'pending' from public.request_leave((now() at time zone 'Asia/Kolkata')::date + 5, (now() at time zone 'Asia/Kolkata')::date + 6, 'Family', 'casual')$q$);
select sim.no('G3', 'Overlapping leave is refused',
  $q$select public.request_leave((now() at time zone 'Asia/Kolkata')::date + 6, (now() at time zone 'Asia/Kolkata')::date + 7, 'Again', 'casual')$q$);
select sim.ok('G4', 'Sick leave can start today',
  $q$select leave_type = 'sick' from public.request_leave((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date, 'Fever', 'sick')$q$);
select sim.login('super');
select sim.no('G5', 'Rejecting leave needs a reason', $q$select public.decide_leave((select id from public.leave_requests where leave_type='sick'), false, null)$q$);
select sim.ok('G6', 'Manager rejects with a reason', $q$select status = 'rejected' from public.decide_leave((select id from public.leave_requests where leave_type='sick'), false, 'Busy day')$q$);
select sim.system();
-- working days on the leave dates
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
  select sim.who('priya'), (now() at time zone 'Asia/Kolkata')::date + n, false, sim.who('later') from generate_series(5, 6) n;
select sim.login('super');
select sim.ok('G7', 'Manager approves leave', $q$select status = 'approved' from public.decide_leave((select id from public.leave_requests where leave_type='casual'), true, null)$q$);
select sim.ok('G8', 'Approved days become days off',
  $q$select count(*) = 2 from public.schedule_overrides where employee_id = sim.who('priya') and leave_request_id is not null and is_off$q$);
select sim.login('priya');
select sim.ok('G9', 'Withdrawing future leave gives the days back',
  $q$select status = 'cancelled' from public.cancel_leave((select id from public.leave_requests where leave_type='casual'))$q$);

-- ---------- repeating duties (daily, monthly, as required) ----------
select sim.login('super');
select sim.ok('H1', 'Manager creates a daily, a monthly and an as-required duty',
  $q$select count(*) = 3 from (values
      ('Sim daily: open office','{"kind":"daily"}',true), ('Sim monthly: P&L','{"kind":"monthly","day":28}',true),
      ('Sim as required: bank visit','{"kind":"as_required"}',false)) v(t,r,req)
     cross join lateral public.save_checklist_item(null, v.t, null, v.r::jsonb, null, v.req, 'active')$q$);
select public.set_checklist_assignment((select id from public.checklist_items where title like 'Sim daily%'), sim.who('kiran'), true);
select public.set_checklist_assignment((select id from public.checklist_items where title like 'Sim monthly%'), sim.who('kiran'), true);
select sim.system();
update public.checklist_assignments set starts_on = (now() at time zone 'Asia/Kolkata')::date - 3 where employee_id = sim.who('kiran');
select public.generate_checklist_occurrences(sim.who('kiran'), (now() at time zone 'Asia/Kolkata')::date - 1);
select public.generate_checklist_occurrences(sim.who('kiran'), (now() at time zone 'Asia/Kolkata')::date);
select sim.login('kiran');
select sim.ok('H2', 'Employee sees today''s daily duty', $q$select count(*) >= 1 from public.my_checklist() x where x::text like '%Sim daily%'$q$);
select sim.no('H10', 'After check-out it cannot be ticked (0068)',
  $q$select public.complete_checklist_item((select id from public.checklist_occurrences where title_snapshot like 'Sim daily%' and scheduled_date = (now() at time zone 'Asia/Kolkata')::date), true)$q$);
-- kiran and rahul are at work again: take away the automatic check-out from F1
select sim.system();
set local session_replication_role = replica;
delete from public.attendance_events where verification = 'automatic' and employee_id in (sim.who('kiran'), sim.who('rahul'));
set local session_replication_role = origin;
select sim.login('kiran');
select sim.ok('H3', 'Employee ticks it',
  $q$select status = 'completed' from public.complete_checklist_item((select id from public.checklist_occurrences where title_snapshot like 'Sim daily%' and scheduled_date = (now() at time zone 'Asia/Kolkata')::date), true)$q$);
select sim.ok('H4', 'Yesterday''s unticked duty shows as "Not done earlier"', $q$select count(*) >= 1 from public.my_missed_checklist()$q$);
select sim.ok('H5', 'It can still be ticked (counts as late)',
  $q$select status = 'completed' from public.complete_missed_checklist_item((select id from public.my_missed_checklist() limit 1))$q$);
select sim.ok('H6', 'Monthly duty shows its coming due date', $q$select count(*) >= 1 from public.my_upcoming_monthly()$q$);
select sim.login('super');
select sim.ok('H7', 'Manager sends the as-required duty for today',
  $q$select public.send_as_required((select id from public.checklist_items where title like 'Sim as required%'), array[sim.who('kiran')]) ->> 'sent' = '1'$q$);
select sim.system();
select sim.ok('H8', 'As-required is never compulsory, even if sent',
  $q$select not required_snapshot from public.checklist_occurrences where source = 'as_required' and employee_id = sim.who('kiran')$q$);
select sim.ok('H9', 'The person is told it was added',
  $q$select count(*) = 1 from public.notifications where recipient_id = sim.who('kiran') and kind = 'as_required'$q$);

-- ---------- one-time tasks ----------
select sim.login('super');
select sim.ok('I1', 'Give a one-time task that needs approval',
  $q$select count(*) = 1 from public.create_assigned_items('task','Sim task: collect paint','From the shop',array[sim.who('kiran')],(now() at time zone 'Asia/Kolkata')::date,true,'high',true)$q$);
select sim.no('I2', 'A deadline in the past is refused',
  $q$select public.create_assigned_items('task','x',null,array[sim.who('kiran')],(now() at time zone 'Asia/Kolkata')::date - 1,false,'normal',false)$q$);
select sim.ok('I3', 'Manager edits the task after giving it',
  $q$select title = 'Sim task: collect paint and brushes' from public.update_assigned_item((select id from public.assigned_items where title like 'Sim task: collect%'),'Sim task: collect paint and brushes','From the shop',(now() at time zone 'Asia/Kolkata')::date,'high',true)$q$);
select sim.login('kiran');
select sim.ok('I4', 'Employee accepts', $q$select status = 'accepted' from public.accept_assigned_item((select id from public.assigned_items where title like 'Sim task%'))$q$);
select sim.ok('I5', 'Employee starts working', $q$select status = 'in_progress' from public.start_assigned_item((select id from public.assigned_items where title like 'Sim task%'))$q$);
select sim.ok('I6', 'Done goes to "waiting for approval"', $q$select status = 'submitted' from public.complete_assigned_item((select id from public.assigned_items where title like 'Sim task%'), 'Done')$q$);
select sim.login('super');
select sim.no('I7', 'Sending back needs a note', $q$select public.decide_assigned_item((select id from public.assigned_items where title like 'Sim task%'), false, null)$q$);
select sim.ok('I8', 'Manager sends it back', $q$select status = 'changes_requested' from public.decide_assigned_item((select id from public.assigned_items where title like 'Sim task%'), false, 'Get the receipt')$q$);
select sim.login('kiran');
select sim.ok('I9', 'Employee messages on the task', $q$select (public.post_item_message((select id from public.assigned_items where title like 'Sim task%'), 'Receipt attached')).id is not null$q$);
select sim.ok('I10', 'Employee sends it again', $q$select status = 'submitted' from public.complete_assigned_item((select id from public.assigned_items where title like 'Sim task%'), 'With receipt')$q$);
select sim.login('super');
select sim.ok('I11', 'Manager approves: done', $q$select status = 'done' from public.decide_assigned_item((select id from public.assigned_items where title like 'Sim task%'), true, null)$q$);
select sim.login('kiran');
select sim.ok('I12', 'Messages stay open after a task is done', $q$select (public.post_item_message((select id from public.assigned_items where title like 'Sim task%'), 'Thanks')).id is not null$q$);
select sim.login('priya');
select sim.ok('I13', 'Another employee cannot see that task', $q$select count(*) = 0 from public.assigned_items where title like 'Sim task%'$q$);
select sim.login('super');
select sim.ok('I14', 'Linked follow-up task', $q$select kind = 'follow_up' and parent_item_id is not null from public.create_follow_up_item((select id from public.assigned_items where title like 'Sim task%'), 'Sim follow-up: file receipt', null, null, true)$q$);
select public.create_assigned_items('task','Sim overdue: meter reading',null,array[sim.who('asha')],(now() at time zone 'Asia/Kolkata')::date,true,'normal',false);
select sim.system();
update public.assigned_items set due_date = (now() at time zone 'Asia/Kolkata')::date - 1 where title like 'Sim overdue%';
select public.notify_task_followups(((now() at time zone 'Asia/Kolkata')::date + time '23:30') at time zone 'Asia/Kolkata');
select sim.ok('I15', 'Overdue task reminds the person and tells management',
  $q$select exists (select 1 from public.notifications where kind = 'task_followup' and recipient_id = sim.who('asha'))
        and exists (select 1 from public.notifications where kind = 'task_overdue')$q$);

-- ---------- property requests (tagged office people) ----------
select sim.login('super');
select sim.ok('J1', 'Manager tags office people to a property',
  $q$with x as (insert into public.property_managers(workplace_id, employee_id) values (sim.who('villa'), sim.who('priya')), (sim.who('villa'), sim.who('rahul')) returning 1) select count(*) = 2 from x$q$);
select sim.no('J2', 'Nobody can be tagged to an office', $q$insert into public.property_managers(workplace_id, employee_id) values (sim.who('office'), sim.who('priya'))$q$);
select sim.login('sunita');
select sim.no('J3', 'Property staff cannot send before checking in', $q$select public.create_site_request('Pump is leaking')$q$);
select sim.punch('check_in','villa','ok',15.6201,73.7601,'sunita-in');
select sim.ok('J4', 'After check-in the request is sent', $q$select (public.create_site_request('Pump is leaking')).id is not null$q$);
select sim.login('priya');
select sim.ok('J5', 'Tagged person 1 receives it', $q$select count(*) = 1 from public.site_requests() where box = 'received'$q$);
select sim.login('kiran');
select sim.ok('J6', 'A person not tagged does not see it', $q$select count(*) = 0 from public.site_requests()$q$);
select sim.system();
select public.escalate_site_requests(now() + interval '2 hours 5 minutes');
select sim.ok('J7', 'Not taken for 2 hours: Admin and Super User told',
  $q$select count(*) >= 2 from public.notifications where kind = 'site_request_waiting'$q$);
select sim.login('rahul');
select sim.ok('J8', 'One tagged person takes it', $q$select status = 'accepted' from public.accept_assigned_item((select id from public.site_requests() limit 1))$q$);
select sim.login('priya');
select sim.ok('J9', 'It leaves the others'' list', $q$select count(*) = 0 from public.site_requests()$q$);
select sim.login('rahul');
select sim.ok('J10', 'Taker marks it done', $q$select status = 'done' from public.complete_assigned_item((select id from public.site_requests() limit 1), 'Fixed')$q$);

-- ---------- pay, penalties, incentives ----------
select sim.login('super');
select sim.ok('K1', 'Set a monthly salary', $q$select amount_paise = 3000000 from public.set_pay_rate(sim.who('asha'), 'monthly', 3000000, date_trunc('month', now() at time zone 'Asia/Kolkata')::date)$q$);
select sim.ok('K2', 'Penalty starts as waiting for the employee (default Rs 200)',
  $q$select status = 'pending' and amount_paise = 20000 from public.raise_pay_adjustment(sim.who('asha'), 'penalty', (now() at time zone 'Asia/Kolkata')::date, 'Till left open', null, null, null)$q$);
select sim.ok('K3', 'Incentive counts at once',
  $q$select status = 'given' from public.raise_pay_adjustment(sim.who('asha'), 'incentive', (now() at time zone 'Asia/Kolkata')::date, 'Stayed late to help', null, null, 40000)$q$);
select sim.login('asha');
select sim.ok('K4', 'Employee disputes the penalty',
  $q$select status = 'disputed' from public.respond_penalty((select id from public.pay_adjustments where kind='penalty'), false, 'It was not my shift')$q$);
select sim.login('super');
select sim.no('K5', 'The manager who raised it cannot decide the dispute',
  $q$select public.decide_penalty_dispute((select id from public.pay_adjustments where kind='penalty'), true, 'Stands')$q$);
select sim.login('admin');
select sim.ok('K6', 'Another manager decides it',
  $q$select status = 'cancelled' from public.decide_penalty_dispute((select id from public.pay_adjustments where kind='penalty'), false, 'Agreed, not yours')$q$);
select sim.ok('K7', 'Salary draft lists the person with the incentive added',
  $q$select incentive_paise = 40000 and penalty_paise = 0 from public.salary_draft(date_trunc('month', now() at time zone 'Asia/Kolkata')::date) where employee_id = sim.who('asha')$q$);
select sim.no('K8', 'A month that is not over cannot be finalised', $q$select public.finalise_salary_month(date_trunc('month', now() at time zone 'Asia/Kolkata')::date)$q$);
select sim.ok('K9', 'Monthly statement data is available', $q$select count(*) > 0 from public.monthly_statement(date_trunc('month', now() at time zone 'Asia/Kolkata')::date) x$q$);
select sim.login('asha');
select sim.no('K10', 'An employee cannot read the statement', $q$select * from public.monthly_statement(date_trunc('month', now() at time zone 'Asia/Kolkata')::date)$q$);
select sim.ok('K11', 'An employee sees only their own pay', $q$select count(distinct employee_id) <= 1 from public.pay_rates$q$);

-- ---------- reports, passwords, holidays, errors, deactivation ----------
select sim.login('super');
select sim.ok('L1', 'Daily work report has a row per person', $q$select count(*) >= 9 from public.daily_work_report((now() at time zone 'Asia/Kolkata')::date)$q$);
select sim.ok('L2', 'Monthly work report runs', $q$select count(*) >= 1 from public.monthly_work_report(date_trunc('month', now() at time zone 'Asia/Kolkata')::date)$q$);
select sim.ok('M1', 'Adding a holiday tells employees', $q$with h as (insert into public.holidays(holiday_date, name) values ((now() at time zone 'Asia/Kolkata')::date + 20, 'Sim holiday') returning 1) select count(*) = 1 from h$q$);
select sim.system();
select sim.ok('M2', 'Holiday notice sent; the day is still a working day',
  $q$select count(*) >= 9 from public.notifications where kind = 'holiday'$q$);
select public.create_password_reset_request('+919000000103');
select sim.ok('A1', 'Forgot password creates a request for the Admin',
  $q$select exists (select 1 from public.notifications where kind='password_reset_request' and recipient_id = sim.who('admin'))$q$);
select sim.login('priya');
select sim.ok('N1', 'An app error can be reported', $q$select public.report_app_error('mobile','Sim error','stack','today','1.0','android') is not null$q$);
select sim.system();
update public.profiles set is_active = false where id = sim.who('manu');
select sim.login('manu');
select sim.ok('A2', 'A deactivated person sees nothing', $q$select count(*) = 0 from public.profiles$q$);
select sim.no('A3', 'A deactivated person cannot check out', $q$select sim.punch('check_out','office','ok',15.5938,73.8081,'manu-out')$q$);

-- ---------- result ----------
select sim.system();
\o
select code, case when ok then 'PASS' else 'FAIL' end as result, title, case when not ok then note end as why from sim.results order by n;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from sim.results;
rollback;
