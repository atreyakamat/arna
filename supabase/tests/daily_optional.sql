-- 0079: tasks in Daily start as optional; management can still mark one required. Rolled back.
\ir fixtures.sql
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select set_config('test.d', public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Office Cash', null, '{"kind":"daily"}', null, true)::text, true);
select set_config('test.m', public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Pay rent', null, '{"kind":"monthly","day":15}', null, true)::text, true);
select test.check('O1 a new daily task is optional, whatever the app sends',
  (select not is_required from public.checklist_items where id = current_setting('test.d')::uuid));
select test.check('O2 a new monthly task stays as sent',
  (select is_required from public.checklist_items where id = current_setting('test.m')::uuid));
select set_config('test.moved', public.save_person_task('00000000-0000-0000-0000-0000000000b3', current_setting('test.m')::uuid,
  'Pay rent', null, '{"kind":"daily"}', null, true)::text, true);
select test.check('O3 moved into Daily: optional',
  (select not is_required from public.checklist_items where id = current_setting('test.moved')::uuid));
select set_config('test.req', public.save_person_task('00000000-0000-0000-0000-0000000000b3', current_setting('test.d')::uuid,
  'Office Cash', null, '{"kind":"daily"}', null, true)::text, true);
select test.check('O4 editing a daily task can still mark it required',
  (select is_required from public.checklist_items where id = current_setting('test.req')::uuid));
select test.logout();
rollback;
