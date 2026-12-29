-- 0079: every task is compulsory, whatever the app sends; "as required" and information are not. Rolled back.
\ir fixtures.sql
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select set_config('test.d', public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Office Cash', null, '{"kind":"daily"}', null, false)::text, true);
select set_config('test.r', public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Fix a tap', null, '{"kind":"as_required"}', null, true)::text, true);
select test.check('C1 a daily task is compulsory even if sent as optional',
  (select is_required from public.checklist_items where id = current_setting('test.d')::uuid));
select test.check('C2 an as-required task is not',
  (select not is_required from public.checklist_items where id = current_setting('test.r')::uuid));
select test.check('C3 a one-time task is compulsory, information is not',
  (select bool_and(is_required) from public.create_assigned_items('task', 'Call vendor', null, array['00000000-0000-0000-0000-0000000000b3']::uuid[], null, false))
  and (select not bool_or(is_required) from public.create_assigned_items('info', 'Note', null, array['00000000-0000-0000-0000-0000000000b3']::uuid[], null, true)));
select test.logout();
rollback;
