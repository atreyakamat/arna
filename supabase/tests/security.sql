-- Exploit / abuse tests (black-box from the API roles' point of view plus structural audits).
-- Run by scripts/db.sh test after rls.sql. One transaction, rolled back.
\ir fixtures.sql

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
  = array['accept_assigned_item','can_open_photo','can_open_report_file','can_use_item_folder','can_use_report_folder','cancel_assigned_item','cancel_leave','cancel_pay_adjustment','close_ticket','complete_assigned_item','complete_checklist_item','complete_missed_checklist_item','complete_monthly_early','copy_checklist_assignments','create_assigned_items','create_follow_up_item','daily_work_report','decide_assigned_item','decide_checkout_exception','decide_correction','decide_leave','decide_penalty_dispute','dismiss_password_reset','employee_days','ensure_checklist_day','finalise_salary_month','leave_balances','mark_notifications_read','monthly_checklist_breakdown','monthly_statement','monthly_task_list','monthly_work_report','my_checklist','my_leave_balance','my_missed_checklist','my_upcoming_monthly','photo_storage_usage','post_item_message','post_ticket_message','raise_pay_adjustment','raise_ticket','record_attendance','register_push_token','register_report_file','register_task_photo','remove_report_file','reopen_salary_month','report_app_error','request_correction','request_leave','respond_penalty','review_attendance','salary_draft','save_checklist_item','send_as_required','set_checklist_assignment','set_checklist_assignment_options','set_item_followup','set_my_contact_email','set_pay_rate','set_pay_settings','start_assigned_item','submit_daily_report','unregister_push_token']);

select test.check('A5b push dispatch functions and notification triggers are not callable by API roles',
  not has_function_privilege('authenticated', 'public.claim_push_batch()', 'execute')
  and not has_function_privilege('authenticated', 'public.drop_push_tokens(text[])', 'execute')
  and not has_function_privilege('anon', 'public.claim_push_batch()', 'execute'));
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
  $$select public.decide_correction(gen_random_uuid(), true, null)$$, '42501');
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

select test.logout();
do $$ begin raise notice 'ALL SECURITY TESTS PASSED'; end $$;
rollback;
