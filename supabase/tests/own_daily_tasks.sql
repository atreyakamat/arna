-- 0072: staff add daily tasks for themselves; management is told and can change them. Rolled back.
\ir fixtures.sql

set local session_replication_role = replica;
delete from public.attendance_events;
set local session_replication_role = origin;

-- the shared fixtures make b3 work Mondays only: today is a working day here, whatever day the tests run
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
  values ('00000000-0000-0000-0000-0000000000b3', (now() at time zone 'Asia/Kolkata')::date, false, '00000000-0000-0000-0000-0000000000d1')
  on conflict (employee_id, override_date) do update set is_off = false, shift_id = excluded.shift_id;

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.fails('D1 not before check-in', $$select public.create_own_daily_task('Water the plants')$$, '55000');
select public.record_attendance('00000000-0000-0000-0000-0000000000c1', 'check_in', 'ok', 15.5, 73.8, 12, null, 'own-daily-key-001');
select set_config('test.item', public.create_own_daily_task('Water the plants', 'Front and back')::text, true);
select test.fails('D3 cannot delete it',
  $$select public.remove_person_task('00000000-0000-0000-0000-0000000000b3', current_setting('test.item')::uuid)$$, '42501');
select test.check('D3b it is on their list today',
  (select count(*) = 1 from public.my_checklist() where item_id = current_setting('test.item')::uuid));
select set_config('test.m', public.create_own_daily_task('Pay the Wi-Fi', null, 'monthly', 20)::text, true);
select set_config('test.r', public.create_own_daily_task('Fix a tap', null, 'as_required')::text, true);
select test.fails('D6 monthly needs a day', $$select public.create_own_daily_task('No day', null, 'monthly')$$, '22023');
select test.fails('D7 no other kind', $$select public.create_own_daily_task('Odd', null, 'weekly', 2)$$, '22023');
select test.logout();
select test.check('D8 monthly and as required are saved as chosen, as sent (0079: monthly is compulsory)',
  (select recurrence_rule = '{"kind":"monthly","day":20}'::jsonb and is_required from public.checklist_items where id = current_setting('test.m')::uuid)
  and (select recurrence_rule = '{"kind":"as_required"}'::jsonb and not is_required from public.checklist_items where id = current_setting('test.r')::uuid));

select test.check('D2 added for themselves, daily and compulsory',
  (select owner_id = created_by and is_required and recurrence_rule ->> 'kind' = 'daily'
     from public.checklist_items where id = current_setting('test.item')::uuid));

select test.check('D4 management is told, pointing at the person',
  (select count(*) > 0 from public.notifications n join public.checklist_items i on i.owner_id = n.entity_id
    where i.id = current_setting('test.item')::uuid and n.kind = 'own_daily_task'));
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select public.remove_person_task((select owner_id from public.checklist_items where id = current_setting('test.item')::uuid), current_setting('test.item')::uuid);
select test.check('D5 management can delete it',
  (select not is_active from public.checklist_assignments where item_id = current_setting('test.item')::uuid));
select test.logout();

rollback;
