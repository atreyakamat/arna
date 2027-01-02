-- Exploit / abuse tests (black-box from the API roles' point of view plus structural audits).
-- Run by scripts/db.sh test after rls.sql. One transaction, rolled back.
\ir fixtures.sql
\ir no_checkin_gate.sql

-- statement must either error or change zero rows
create function test.cannot(name text, stmt text) returns void language plpgsql as $$
declare n bigint;
begin
  begin
    execute stmt; get diagnostics n = row_count;
  exception when others then raise notice 'ok - %', name; return; end;
  if n <> 0 then raise exception 'FAILED - % (changed % rows)', name, n; end if;
  raise notice 'ok - %', name;
end $$;

-- ================= A. structural audits (catch a future migration that opens a hole) =================
select test.check('A1 every public table has RLS enabled',
  not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
              where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity));

-- A rule that calls these bare is re-run for every row read (0059: a year of records then takes tens of seconds).
select test.check('A1b access rules ask who is signed in once per query, not once per row',
  not exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and regexp_replace(coalesce(qual, '') || ' ' || coalesce(with_check, ''),
             'SELECT (auth\.)?(can_manage|current_profile_id|is_ready|password_ok|is_admin|uid)\(\) AS', '', 'g')
           ~ '\m(can_manage|current_profile_id|is_ready|password_ok|is_admin|uid)\(\)'));

select test.check('A2 every SECURITY DEFINER function pins search_path',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.prosecdef
                and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')));

select test.check('A3 anon can execute no SECURITY DEFINER function',
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute')));

-- snapshot of the callable API surface: a new RPC must be added here on purpose (and reviewed)
select test.check('A4 callable SECURITY DEFINER surface is exactly the reviewed list',
  (select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef and has_function_privilege('authenticated', p.oid, 'execute')
      and p.proname not in ('can_manage','can_manage_profile','current_app_role','current_profile_id','is_admin','is_management','is_ready','password_ok','shift_for'))
  = array['accept_assigned_item','can_open_photo','can_open_report_file','can_see_item','can_use_item_folder','can_use_report_folder','cancel_assigned_item','cancel_leave','cancel_pay_adjustment','close_ticket','complete_assigned_item','complete_checklist_item','complete_missed_checklist_item','complete_monthly_early','copy_checklist_assignments','create_assigned_items','create_follow_up_item','create_own_daily_task','create_own_task','create_site_request','daily_work_report','decide_assigned_item','decide_checkout_exception','decide_correction','decide_leave','decide_own_task','decide_penalty_dispute','dismiss_password_reset','employee_days','ensure_checklist_day','finalise_salary_month','leave_balances','mark_notifications_read','monthly_checklist_breakdown','monthly_statement','monthly_task_list','monthly_work_report','my_all_tasks','my_checklist','my_leave_balance','my_missed_checklist','my_request_site','my_upcoming_monthly','pay_period','photo_storage_usage','post_item_message','raise_pay_adjustment','record_attendance','register_push_token','register_task_photo','remove_person_task','reopen_salary_month','report_app_error','request_correction','request_leave','respond_penalty','review_attendance','salary_by_day','salary_draft','save_checklist_item','save_person_task','send_as_required','set_checklist_assignment','set_checklist_assignment_options','set_item_followup','set_my_contact_email','set_pay_cycle','set_pay_notice','set_pay_rate','set_pay_settings','set_scorecard_levels','sign_penalty','site_requests','start_assigned_item','team_hours','tick_assigned_step','tick_checklist_step','tick_my_task','unregister_push_token','update_assigned_item']);

select test.check('A5b push dispatch functions and notification triggers are not callable by API roles',
  not has_function_privilege('authenticated', 'public.claim_push_batch()', 'execute')
  and not has_function_privilege('authenticated', 'public.drop_push_tokens(text[])', 'execute')
  and not has_function_privilege('anon', 'public.claim_push_batch()', 'execute')
  and not exists (select 1 from unnest(array['public.dispatch_pending_push()', 'public.post_push_queue()', 'public.settle_push()',
      'public.retry_push(bigint[],text)', 'public.push_on_notify()']) f
    where has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute')));
select test.check('A5 the nightly generator is not callable by API roles',
  not has_function_privilege('authenticated', 'public.generate_checklist_occurrences(uuid,date)', 'execute')
  and not has_function_privilege('anon', 'public.generate_checklist_occurrences(uuid,date)', 'execute'));

select test.check('A6 every write policy is limited to management helpers',
  not exists (select 1 from pg_policies
              where schemaname = 'public' and cmd in ('INSERT','UPDATE','DELETE','ALL')
                and coalesce(qual,'') || coalesce(with_check,'') !~ '(can_manage|is_management|is_admin)'));

select test.check('A7 anon has no write privilege on any public table',
  not exists (select 1 from information_schema.role_table_grants
              where table_schema = 'public' and grantee = 'anon' and privilege_type in ('INSERT','UPDATE','DELETE','TRUNCATE')));

select test.check('A8 nobody in the API can TRUNCATE (RLS does not cover it)',
  not exists (select 1 from information_schema.role_table_grants
              where table_schema = 'public' and grantee in ('anon','authenticated') and privilege_type = 'TRUNCATE'));

-- ================= B. blanket write attempts on every table =================
create function test.blanket_write(uid uuid, aal text) returns table(tbl text, deleted bigint, updated bigint) language plpgsql as $$
declare t record; col text; n bigint;
begin
  perform test.login(uid, aal);
  for t in select c.relname from pg_class c join pg_namespace s on s.oid = c.relnamespace
            where s.nspname = 'public' and c.relkind = 'r' order by 1 loop
    n := 0; tbl := t.relname; deleted := 0; updated := 0;
    begin execute format('delete from public.%I', t.relname); get diagnostics n = row_count; deleted := n;
    exception when insufficient_privilege or others then deleted := 0; end;
    select column_name into col from information_schema.columns where table_schema='public' and table_name=t.relname order by ordinal_position limit 1;
    begin execute format('update public.%I set %I = %I', t.relname, col, col); get diagnostics n = row_count; updated := n;
    exception when others then updated := 0; end;
    return next;
  end loop;
  reset role;
end $$;

-- an employee (and an admin who has not done MFA) must change nothing anywhere
select test.check('B1 employee cannot delete or update a single row in any table',
  (select coalesce(sum(deleted + updated), 0) from test.blanket_write('00000000-0000-0000-0000-0000000000a3', 'aal1')) = 0);
select test.check('B2 admin without MFA cannot delete or update a single row in any table',
  (select coalesce(sum(deleted + updated), 0) from test.blanket_write('00000000-0000-0000-0000-0000000000a1', 'aal1')) = 0);
select test.check('B3 anon cannot delete or update a single row in any table',
  (select coalesce(sum(deleted + updated), 0) from (select * from (select test.anon()) x, lateral test.blanket_write('00000000-0000-0000-0000-0000000000a9', 'aal1')) y) = 0);

-- ================= C. immutability even for the strongest caller =================
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.cannot('C1 admin+MFA cannot edit an attendance event', $$update public.attendance_events set verification = 'unverified'$$);
select test.cannot('C2 admin+MFA cannot delete an attendance event', $$delete from public.attendance_events$$);
select test.cannot('C3 admin+MFA cannot edit the audit log', $$update public.audit_logs set action = 'x'$$);
select test.cannot('C4 admin+MFA cannot delete the audit log', $$delete from public.audit_logs$$);
select test.fails('C5 admin+MFA cannot forge an attendance event',
  $$insert into public.attendance_events(employee_id, event_type, verification) values ('00000000-0000-0000-0000-0000000000b3','check_in','verified')$$);
select test.logout();

-- ================= D. forged identity =================
-- a client can send any JWT claims text only if it holds the signing key; the DB must still not honour
-- claim fields that are not supposed to carry authority.
select set_config('request.jwt.claims', json_build_object('sub','00000000-0000-0000-0000-0000000000a3','role','service_role','aal','aal2',
  'app_metadata', json_build_object('role','admin'), 'user_metadata', json_build_object('role','admin'))::text, true);
set local role authenticated;
select test.check('D1 claims role/app_metadata/user_metadata do not make an employee management', not public.is_management());
select test.check('D2 forged claims still see only own profile', (select count(*) from public.profiles) = 1);
select test.check('D3 forged claims cannot read the audit log', (select count(*) from public.audit_logs) = 0);
select test.fails('D4 forged claims cannot save a checklist item',
  $$select public.save_checklist_item(null, 'x', null, '{"type":"daily"}'::jsonb, null, true, 'x')$$, '42501');
select test.logout();

select set_config('request.jwt.claims', json_build_object('sub','not-a-uuid')::text, true);
set local role authenticated;
select test.fails('D5 malformed sub claim is refused or sees nothing', $$select 1 from public.profiles where (select count(*) from public.profiles) > 0$$);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000ff');
select test.check('D6 a valid JWT with no profile sees nothing', (select count(*) from public.profiles) = 0 and (select count(*) from public.workplaces) = 0);
select test.fails('D7 a JWT with no profile cannot check in',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-ghost-0001')$$, '42501');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a5');
select test.fails('D8 deactivated employee cannot check in',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-gone-0001')$$, '42501');
select test.check('D9 deactivated employee sees no attendance', (select count(*) from public.attendance_events) = 0);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a6');
select test.fails('D10 employee who must change password cannot check in',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.50002, 73.80002, 5, null, 'key-new-0001')$$, '42501');
select test.logout();

-- ================= E. cross-employee abuse =================
select test.login('00000000-0000-0000-0000-0000000000a4');
select test.check('E1 employee two check-in works (baseline)',
  (select (public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.60002, 73.90002, 5, null, 'key-shared-0001')).event_type = 'check_in'));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a3');
do $$ declare r public.attendance_events; begin
  begin
    r := public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_out', 'ok', 15.50002, 73.80002, 5, null, 'key-shared-0001');
  exception when others then raise notice 'ok - E2 reusing another employee''s idempotency key is refused (%)', sqlstate; return;
  end;
  if r.employee_id <> '00000000-0000-0000-0000-0000000000b3' then raise exception 'FAILED - E2 leaked or hijacked another employee''s event'; end if;
  raise notice 'ok - E2 reusing another employee''s idempotency key creates only my own event';
end $$;
select test.check('E3 employee one sees none of employee two''s events',
  (select count(*) from public.attendance_events where employee_id <> '00000000-0000-0000-0000-0000000000b3') = 0);
select test.fails('E4 employee cannot check in at a workplace they are not assigned to',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.60002, 73.90002, 5, null, 'key-cross-0001')$$);
select test.fails('E5 employee cannot call management RPCs: decide_correction',
  $$select public.decide_correction(gen_random_uuid(), true, null)$$, '55000');
select test.fails('E6 ...review_attendance',
  $$select public.review_attendance(gen_random_uuid(), null)$$, '42501');
select test.fails('E7 ...ensure_checklist_day',
  $$select public.ensure_checklist_day(current_date)$$, '42501');
select test.fails('E8 ...set_checklist_assignment',
  $$select public.set_checklist_assignment(gen_random_uuid(), '00000000-0000-0000-0000-0000000000b4', true)$$, '42501');
select test.fails('E8b ...decide_checkout_exception',
  $$select public.decide_checkout_exception(gen_random_uuid(), true, null)$$, '42501');
select test.fails('E9 employee cannot complete a checklist item that is not theirs',
  $$select public.complete_checklist_item(gen_random_uuid(), true)$$);
select test.logout();

-- ================= F. injection and oversize input are data, never code =================
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('F1 SQL-injection text in a name is accepted as data',
  test.affected($q$insert into public.workplaces(name, latitude, longitude) values ($$x'); drop table public.profiles; --$$, 1, 1)$q$) = 1);
select test.check('F1b ...and stored verbatim',
  exists (select 1 from public.workplaces where name = 'x''); drop table public.profiles; --'));
select test.check('F2 HTML/script text is stored verbatim (escaping is the UI''s job)',
  test.affected($q$insert into public.workplaces(name, latitude, longitude) values ('<img src=x onerror=alert(1)>', 1, 1)$q$) = 1);
select test.check('F3 profiles table still exists', to_regclass('public.profiles') is not null);
select test.fails('F4 recurrence with unknown type rejected',
  $$select public.save_checklist_item(null, 'x', null, '{"type":"hourly"}'::jsonb, null, true, 'x')$$);
select test.fails('F5 recurrence with extra keys rejected',
  $$select public.save_checklist_item(null, 'x', null, '{"type":"daily","evil":"1"}'::jsonb, null, true, 'x')$$);
select test.fails('F6 recurrence that is not an object rejected',
  $$select public.save_checklist_item(null, 'x', null, '[1,2,3]'::jsonb, null, true, 'x')$$);
select test.fails('F7 100 000 character title rejected',
  format($f$select public.save_checklist_item(null, %L, null, '{"type":"daily"}'::jsonb, null, true, 'x')$f$, repeat('a', 100000)));
select test.fails('F8 empty title rejected',
  $$select public.save_checklist_item(null, '   ', null, '{"type":"daily"}'::jsonb, null, true, 'x')$$);
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a4');
select test.fails('F9 attendance note over the limit rejected',
  format($f$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_out', 'denied', null, null, null, %L, 'key-big-0001')$f$, repeat('n', 100000)));
select test.fails('F10 NaN coordinates rejected',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 'NaN'::float8, 73.9, 5, null, 'key-nan-0001')$$);
select test.fails('F11 Infinity accuracy rejected',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.60002, 73.90002, 'Infinity'::float8, null, 'key-inf-0001')$$);
select test.fails('F12 negative accuracy rejected',
  $$select public.record_attendance('00000000-0000-0000-0000-0000000000c2', 'check_in', 'ok', 15.60002, 73.90002, -5, null, 'key-neg-0001')$$);
select test.logout();


-- ================= G. a Super User abusing the powers they legitimately have =================
-- Sections B-F ask what an employee, a stranger or a forged token can do. This one asks the harder question:
-- what can someone who is *supposed* to manage people do to cheat? Admin a1/b1, Super User a2/b2, employee b3.
-- An employee checks in first, so the attendance checks below have a real row to try to rewrite.
select test.new_day('00000000-0000-0000-0000-0000000000b3');
select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('G0 employee check-in (baseline for the attendance checks)',
  (select (public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.60002, 73.90002, 5, 'Seeded for the Super User checks', 'key-super-0001')).event_type = 'check_in'));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');

-- Identity: a Super User cannot promote themselves, demote the Admin, or switch the Admin off. The table has
-- no update policy for clients at all, so these change nothing rather than raising; the row is checked after.
select test.check('G1 super user cannot make themselves Admin',
  test.affected($$update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000b2'$$) = 0);
select test.check('G2 super user cannot demote the Admin',
  test.affected($$update public.profiles set role = 'employee' where id = '00000000-0000-0000-0000-0000000000b1'$$) = 0);
select test.check('G3 super user cannot deactivate the Admin',
  test.affected($$update public.profiles set is_active = false where id = '00000000-0000-0000-0000-0000000000b1'$$) = 0);
select test.check('G4 super user cannot move the Admin''s login to their own phone',
  test.affected($$update public.profiles set phone_e164 = '+919000000099' where id = '00000000-0000-0000-0000-0000000000b1'$$) = 0);
select test.check('G4b ...and all four left every row exactly as it was',
  (select count(*) from public.profiles
    where (id = '00000000-0000-0000-0000-0000000000b2' and role = 'super_user')
       or (id = '00000000-0000-0000-0000-0000000000b1' and role = 'admin' and is_active and phone_e164 = '+919000000001')) = 2);
select test.fails('G5 super user cannot add a profile of any role straight into the table',
  $$insert into public.profiles(auth_user_id, phone_e164, full_name, role) values (null, '+919000000098', 'Ghost', 'admin')$$, '42501');

-- password resets are the Admin's to see and to decide: they are a way into someone else's account
select test.check('G6 super user sees no password reset requests', (select count(*) from public.password_reset_requests) = 0);
select test.fails('G7 super user cannot decide a password reset',
  $$select public.dismiss_password_reset('00000000-0000-0000-0000-0000000000f1')$$, '42501');

-- the record of what they did is not theirs to read or to tidy up (0049)
select test.check('G8 super user cannot read the audit log', (select count(*) from public.audit_logs) = 0);
-- Since 0049 they cannot even see the rows, so the delete matches nothing rather than being refused.
-- What matters is that the record survives, which the Admin confirms below (G17).
select test.check('G9 super user erases no audit row', test.affected($$delete from public.audit_logs$$) = 0);

-- attendance is what the pay is worked out from, so it cannot be rewritten by hand
select test.check('G10a the Super User can see that check-in',
  (select count(*) from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b3') >= 1);
select test.check('G10 super user cannot move someone''s check-in time', test.cannot_change(
  $$update public.attendance_events set occurred_at = now() - interval '5 hours' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$,
  $$select min(occurred_at) from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b3'$$));
select test.check('G11 super user cannot delete attendance', test.cannot_change(
  $$delete from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b3'$$,
  $$select count(*) from public.attendance_events where employee_id = '00000000-0000-0000-0000-0000000000b3'$$));
-- 0051: a shift people have already worked is what their past days were measured against, so its hours are
-- the Admin's to change. Renaming it, and making a new shift for a real change of hours, stay open.
select test.check('G11b nor rewrite the hours of a shift people have already worked', test.cannot_change(
  $$update public.shifts set end_time = '23:00' where id = '00000000-0000-0000-0000-0000000000d1'$$,
  $$select end_time from public.shifts where id = '00000000-0000-0000-0000-0000000000d1'$$));
select test.check('G11c but renaming that shift is still ordinary work',
  test.affected($$update public.shifts set name = 'Morning (renamed)' where id = '00000000-0000-0000-0000-0000000000d1'$$) = 1);

-- 0050: a holiday on a day that has passed turns an unpaid absence into a paid day, so it is the Admin's call
select test.check('G12 super user may add a holiday from today on',
  test.affected(format($f$insert into public.holidays(holiday_date, name) values (%L, 'Next week')$f$,
    (now() at time zone 'Asia/Kolkata')::date + 7)) = 1);
select test.fails('G13 super user cannot backdate a holiday over an absence',
  format($f$insert into public.holidays(holiday_date, name) values (%L, 'Convenient')$f$,
    (now() at time zone 'Asia/Kolkata')::date - 3), '42501');
select test.fails('G14 super user cannot move a future holiday back into the past',
  format($f$update public.holidays set holiday_date = %L where holiday_date = %L$f$,
    (now() at time zone 'Asia/Kolkata')::date - 3, (now() at time zone 'Asia/Kolkata')::date + 7), '42501');
select test.logout();

-- the Admin may correct the past, because the Admin is also the one who can see the audit log
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('G15 the Admin can add a holiday that has passed',
  test.affected(format($f$insert into public.holidays(holiday_date, name) values (%L, 'Was missed')$f$,
    (now() at time zone 'Asia/Kolkata')::date - 3)) = 1);
select test.check('G16 ...and remove it again',
  test.affected(format($f$delete from public.holidays where holiday_date = %L$f$,
    (now() at time zone 'Asia/Kolkata')::date - 3)) = 1);
select test.check('G17 the audit rows the Super User tried to delete are all still there',
  (select count(*) from public.audit_logs) >= 1);
select test.check('G18 not even the Admin can erase an audit row', test.cannot_change(
  $$delete from public.audit_logs$$, $$select count(*) from public.audit_logs$$));
select test.logout();

-- ================= H. fixed schedules and flexible hours (0052) =================
-- A flexible person (a manager, reservations) has no schedule and is never late or absent; the statement counts the days
-- they worked. That is also the easiest way to hide absences if anyone can flip it: a fixed person turned flexible has
-- every past absence blanked. So the mode is set when a person is added, and once they have history only the Admin
-- (who can read the audit log) can change it. And a flexible person can never have a schedule, so the two cannot disagree.
insert into public.employee_details(employee_id) values
  ('00000000-0000-0000-0000-0000000000b3'), ('00000000-0000-0000-0000-0000000000b5'), ('00000000-0000-0000-0000-0000000000b6')
  on conflict do nothing;
insert into public.attendance_events(id, employee_id, event_type, verification, idempotency_key) values
  ('00000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-0000000000b5', 'check_in', 'verified', 'k-h5');

select test.check('H0 everyone starts as fixed',
  not exists (select 1 from public.employee_details where schedule_mode <> 'fixed'));
select test.check('H0b only fixed and flexible exist',
  exists (select 1 from pg_constraint where conrelid = 'public.employee_details'::regclass and pg_get_constraintdef(oid) like '%flexible%'));

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('H1 a Super User can make a new person flexible (no schedule, no history)',
  test.affected($$update public.employee_details set schedule_mode = 'flexible' where employee_id = '00000000-0000-0000-0000-0000000000b6'$$) = 1);
select test.check('H2 a Super User cannot turn a person who has a schedule into flexible', test.cannot_change(
  $$update public.employee_details set schedule_mode = 'flexible' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$,
  $$select schedule_mode from public.employee_details where employee_id = '00000000-0000-0000-0000-0000000000b3'$$));
select test.fails('H3 a Super User cannot turn a person with attendance history into flexible (it would blank their absences)',
  $$update public.employee_details set schedule_mode = 'flexible' where employee_id = '00000000-0000-0000-0000-0000000000b5'$$, '42501');
select test.fails('H4 nobody can give a flexible person a schedule',
  $$insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from) values ('00000000-0000-0000-0000-0000000000b6', 2, '00000000-0000-0000-0000-0000000000d1', current_date + 1)$$, '23514');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('H6 the Admin can change a person with history, since the audit log records it',
  test.affected($$update public.employee_details set schedule_mode = 'flexible' where employee_id = '00000000-0000-0000-0000-0000000000b5'$$) = 1);
select test.fails('H7 even the Admin cannot make someone flexible while a schedule is in force',
  $$update public.employee_details set schedule_mode = 'flexible' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$, '23514');
select test.check('H8 the statement says who is flexible',
  (select schedule_mode from public.monthly_statement(date_trunc('month', current_date)::date) where employee_id = '00000000-0000-0000-0000-0000000000b6' limit 1) = 'flexible');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select test.check('H8b a Super User cannot flip someone with history back to fixed either (it would invent absences)', test.cannot_change(
  $$update public.employee_details set schedule_mode = 'fixed' where employee_id = '00000000-0000-0000-0000-0000000000b5'$$,
  $$select schedule_mode from public.employee_details where employee_id = '00000000-0000-0000-0000-0000000000b5'$$));
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a3', 'aal2');
select test.check('H9 an employee cannot change their own mode', test.cannot_change(
  $$update public.employee_details set schedule_mode = 'flexible' where employee_id = '00000000-0000-0000-0000-0000000000b3'$$,
  $$select schedule_mode from public.employee_details where employee_id = '00000000-0000-0000-0000-0000000000b3'$$));
select test.logout();

-- ================= I. every callable function, hit blind =================
-- Sections A-H name each attack we thought of. This one does not rely on thinking of them: it takes EVERY function the
-- API roles may call (so a function added later is covered too), fills the arguments with plausible values that point at
-- somebody else (the other employee, the Admin), and calls it as an employee, as a stranger, and as a Super User without
-- the second sign-in step. Anything that comes back with rows, or finishes a change for someone else, is a leak.
-- A function that only ever acts on the caller's own data returns their own rows, so those are allowed by name.
create or replace function test.blind_calls(p_role text) returns text language plpgsql as
$$
declare
  f record; args text; n int; got boolean; bad text := '';
  own_ok text[] := array['my_all_tasks','my_checklist','my_pay_slip','my_leave','my_work','my_notifications','my_tickets','my_tasks',
    'my_upcoming','my_report','my_reports','my_hours','my_statement','my_profile','my_today','whoami','my_pay','my_adjustments',
    'my_penalties','my_balances','my_requests','my_overtime','my_week','my_history',
    -- pure calculations and the caller's own identity: they hold no one else's data
    'current_app_role','current_profile_id','is_management','distance_m','gen_random_bytes','gen_random_uuid','is_aal2','is_ready',
    'monthly_nominal_on_or_after','password_ok','pgp_sym_encrypt',
    -- act on the caller only (their own notifications, their own report); the test above proves nobody else's changes
    'mark_notifications_read','submit_daily_report',
    -- takes no person: it can only ask for a task of the caller's own (0083)
    'create_own_daily_task',
    -- the dates pay runs on: the same for everyone, nobody's data (0085)
    'pay_period'];
begin
  for f in
    select p.oid, p.proname, p.pronargs, p.proargtypes::oid[] as types, p.proretset, p.prorettype::regtype::text as ret
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prokind = 'f'
       and (p_role = 'anon' and has_function_privilege('anon', p.oid, 'execute')
         or p_role <> 'anon' and has_function_privilege('authenticated', p.oid, 'execute'))
       and p.prorettype <> 'trigger'::regtype
     order by p.proname
  loop
    continue when f.proname = any(own_ok) or f.proname like 'my\_%';
    continue when f.proname in ('register_push_token', 'request_password_reset');   -- act only on the caller, by design
    select string_agg(case format_type(t, null)
        when 'uuid' then quote_literal('00000000-0000-0000-0000-0000000000b4') || '::uuid'
        when 'date' then 'current_date'
        when 'text' then quote_literal('x')
        when 'integer' then '1' when 'bigint' then '1' when 'smallint' then '1' when 'numeric' then '1'
        when 'boolean' then 'true'
        when 'timestamp with time zone' then 'now()'
        when 'time without time zone' then quote_literal('09:00') || '::time'
        when 'jsonb' then quote_literal('{}') || '::jsonb'
        when 'uuid[]' then 'array[' || quote_literal('00000000-0000-0000-0000-0000000000b4') || '::uuid]'
        when 'text[]' then 'array[' || quote_literal('x') || ']'
        else 'null' end || '::' || format_type(t, null), ', ' order by o) into args
      from unnest(f.types) with ordinality as u(t, o);
    begin
      if f.proretset or f.ret = 'record' then
        execute format('select count(*) from public.%I(%s)', f.proname, coalesce(args, '')) into n;
        got := n > 0;
      else
        -- a yes/no answer only matters when it says yes; anything else matters when it is not empty
        execute format('select case when pg_typeof(public.%I(%s)) = ''boolean''::regtype then coalesce((public.%I(%s))::text = ''true'', false) else public.%I(%s) is not null end',
          f.proname, coalesce(args, ''), f.proname, coalesce(args, ''), f.proname, coalesce(args, '')) into got;
      end if;
      if got then bad := bad || f.proname || ' '; end if;
    exception when others then null;   -- refused or invalid: what we want
    end;
  end loop;
  if bad <> '' then raise notice 'blind-call hits (%): %', p_role, bad; end if;
  return bad;
end $$;

select test.login('00000000-0000-0000-0000-0000000000a3', 'aal2');
select test.check('I1 an employee gets nothing from any callable function aimed at somebody else',
  test.blind_calls('employee') = '');
select test.logout();

select test.anon();
select test.check('I2 a stranger gets nothing from any callable function', test.blind_calls('anon') = '');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal1');
select test.check('I3 a Super User who has not done the second sign-in step gets nothing from any function',
  test.blind_calls('employee') = '');
select test.logout();

select test.logout();
do $$ begin raise notice 'ALL SECURITY TESTS PASSED'; end $$;
rollback;
