-- Subtasks (0066). Run by scripts/db.sh test; everything is rolled back.
\ir fixtures.sql
\ir no_checkin_gate.sql

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select set_config('test.item', public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Check the property',
  'Every room', '{"kind":"daily"}'::jsonb, null, true, false, array[' Curtains ', 'Bed sheets', '', 'Curtains'])::text, true);
select test.check('S1 subtasks are trimmed, with blanks and repeats dropped',
  (select steps = array['Curtains', 'Bed sheets'] from public.checklist_items where id = current_setting('test.item')::uuid));
select set_config('test.item2', public.save_person_task('00000000-0000-0000-0000-0000000000b3', current_setting('test.item')::uuid,
  'Check the property', 'Every room', '{"kind":"daily"}'::jsonb, null, true)::text, true);
select test.check('S2 an app that sends no subtasks leaves them as they are',
  (select steps = array['Curtains', 'Bed sheets'] from public.checklist_items where id = current_setting('test.item2')::uuid));
select test.fails('S3 more than 30 subtasks are refused',
  $$select public.save_person_task('00000000-0000-0000-0000-0000000000b3', null, 'Too many', null, '{"kind":"daily"}'::jsonb, null, true, false,
      array(select 'n' || g from generate_series(1, 31) g))$$, '22023');
select set_config('test.task', (select id::text from public.create_assigned_items('task', 'Deep clean', 'Before guests',
  array['00000000-0000-0000-0000-0000000000b3']::uuid[], null, true, 'normal', false, array['Room 1', 'Room 2'])), true);
select test.logout();

-- today's line, as the day's generator would make it
insert into public.checklist_occurrences(assignment_id, item_id, employee_id, scheduled_date, title_snapshot, required_snapshot)
  select a.id, a.item_id, a.employee_id, (now() at time zone 'Asia/Kolkata')::date, 'Check the property', true
    from public.checklist_assignments a where a.item_id = current_setting('test.item2')::uuid;
select set_config('test.occ', (select id::text from public.checklist_occurrences where item_id = current_setting('test.item2')::uuid), true);
select test.check('S4 the day''s line carries the description and subtasks',
  (select instructions = 'Every room' and cardinality(steps) = 2 from public.checklist_occurrences where id = current_setting('test.occ')::uuid));

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('S5 one tick keeps the task open',
  (select status = 'pending' and steps_done = array['Curtains'] from public.tick_checklist_step(current_setting('test.occ')::uuid, 'Curtains', true)));
select test.check('S6 the last tick finishes it',
  (select status = 'completed' from public.tick_checklist_step(current_setting('test.occ')::uuid, 'Bed sheets', true)));
select test.check('S7 unticking one reopens it and keeps the other',
  (select status = 'pending' and steps_done = array['Curtains'] from public.tick_checklist_step(current_setting('test.occ')::uuid, 'Bed sheets', false)));
select test.check('S8 ticking the whole task ticks every subtask',
  (select cardinality(steps_done) = 2 from public.complete_checklist_item(current_setting('test.occ')::uuid, true)));
select test.fails('S9 a subtask that is not on the task is refused',
  $$select public.tick_checklist_step(current_setting('test.occ')::uuid, 'Windows', true)$$, 'P0002');
select test.check('S10 a subtask of a given task can be ticked',
  (select steps_done = array['Room 2'] and status = 'open' from public.tick_assigned_step(current_setting('test.task')::uuid, 'Room 2', true)));
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a4');
select test.fails('S11 another person cannot tick it', $$select public.tick_assigned_step(current_setting('test.task')::uuid, 'Room 1', true)$$, 'P0002');
select test.fails('S12 ...nor the checklist line', $$select public.tick_checklist_step(current_setting('test.occ')::uuid, 'Curtains', false)$$, 'P0002');
select test.logout();

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('S13 editing the subtasks keeps the ticks that still apply',
  (select steps_done = array['Room 2'] and steps = array['Room 2', 'Balcony']
     from public.update_assigned_item(current_setting('test.task')::uuid, 'Deep clean', 'Before guests', null, 'normal', true, array['Room 2', 'Balcony'])));
select test.logout();
rollback;
