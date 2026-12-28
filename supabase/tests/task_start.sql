-- 0073: when a manager's task starts. Rolled back.
\ir fixtures.sql

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select set_config('test.item', public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Sweep', null, '{"kind":"daily"}', null, true)::text, true);
select test.logout();
select test.check('S1 up to 31 Dec a Super User''s task starts the same day',
  (select starts_on = case when (now() at time zone 'Asia/Kolkata')::date <= date '2026-12-31' then (now() at time zone 'Asia/Kolkata')::date
                           else (now() at time zone 'Asia/Kolkata')::date + 1 end
     from public.checklist_assignments where item_id = current_setting('test.item')::uuid and is_active));

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
reset role;
select test.check('S2 from 1 Jan a Super User''s still does', public.task_starts_today(date '2027-01-01'));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
reset role;
select test.check('S3 from 1 Jan the Admin''s still does', public.task_starts_today(date '2027-01-01'));
select test.logout();
select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select set_config('test.item2', public.save_person_task('00000000-0000-0000-0000-0000000000b3', current_setting('test.item')::uuid, 'Sweep the porch', null, '{"kind":"daily"}', null, true)::text, true);
select test.logout();
select test.check('S4 an Admin edit starts today with one live version',
  (select count(*) = 1 and bool_and(starts_on = (now() at time zone 'Asia/Kolkata')::date and item_id = current_setting('test.item2')::uuid)
     from public.checklist_assignments where employee_id = '00000000-0000-0000-0000-0000000000b3' and is_active
      and item_id in (current_setting('test.item')::uuid, current_setting('test.item2')::uuid)));

-- an edit shows today: one line, the new wording; a line already done stays as it was
create or replace function public.task_starts_today(p_day date) returns boolean language sql stable set search_path = '' as $$ select true $$;
delete from public.schedule_overrides where employee_id = '00000000-0000-0000-0000-0000000000b3' and override_date = (now() at time zone 'Asia/Kolkata')::date;
insert into public.schedule_overrides(employee_id, override_date, is_off, shift_id)
  values ('00000000-0000-0000-0000-0000000000b3', (now() at time zone 'Asia/Kolkata')::date, false, '00000000-0000-0000-0000-0000000000d1');
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select set_config('test.a', public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Mop', null, '{"kind":"daily"}', null, true)::text, true);
select set_config('test.b', public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Dust', null, '{"kind":"daily"}', null, true)::text, true);
select public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date);
select test.logout();
update public.checklist_occurrences set status = 'completed', completed_at = now()
 where item_id = current_setting('test.b')::uuid;
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select public.save_person_task('00000000-0000-0000-0000-0000000000b3', current_setting('test.a')::uuid, 'Mop the hall', null, '{"kind":"daily"}', null, true);
select public.save_person_task('00000000-0000-0000-0000-0000000000b3', current_setting('test.b')::uuid, 'Dust the shelves', null, '{"kind":"daily"}', null, true);
select public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date);
select test.logout();
select test.check('S5 today shows the new wording once, and the done line as it was',
  (select array_agg(title_snapshot order by title_snapshot) = array['Dust', 'Mop the hall']
     from public.checklist_occurrences where employee_id = '00000000-0000-0000-0000-0000000000b3'
      and scheduled_date = (now() at time zone 'Asia/Kolkata')::date and title_snapshot ~ '^(Mop|Dust)'));

-- a copy keeps the subtasks (0066)
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Close up', null, '{"kind":"daily"}', null, true, false, array['Lights', 'Door']);
select public.copy_checklist_assignments('00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b4');
select test.logout();
select test.check('S6 a copied duty keeps its subtasks',
  (select steps = array['Lights', 'Door'] from public.checklist_items where owner_id = '00000000-0000-0000-0000-0000000000b4' and title = 'Close up'));

-- 0075: a delete shows the same day; a line already done stays
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select set_config('test.c', public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Gone', null, '{"kind":"daily"}', null, true)::text, true);
select set_config('test.d', public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Kept', null, '{"kind":"daily"}', null, true)::text, true);
select public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date);
select test.logout();
update public.checklist_occurrences set status = 'completed', completed_at = now() where item_id = current_setting('test.d')::uuid;
-- as if both were given days ago
update public.checklist_assignments set starts_on = starts_on - 3 where item_id = current_setting('test.c')::uuid;
select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select public.remove_person_task('00000000-0000-0000-0000-0000000000b3', current_setting('test.c')::uuid);
select public.remove_person_task('00000000-0000-0000-0000-0000000000b3', current_setting('test.d')::uuid);
select public.ensure_checklist_day((now() at time zone 'Asia/Kolkata')::date);
select test.logout();
select test.check('S7 a deleted task is off today''s list at once',
  (select count(*) = 1 and bool_and(status = 'waived') from public.checklist_occurrences
    where item_id = current_setting('test.c')::uuid and scheduled_date = (now() at time zone 'Asia/Kolkata')::date));
select test.check('S8 a deleted task already done today stays done',
  (select bool_and(status = 'completed') from public.checklist_occurrences
    where item_id = current_setting('test.d')::uuid and scheduled_date = (now() at time zone 'Asia/Kolkata')::date));

rollback;
