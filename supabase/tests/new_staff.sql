-- 0074: a new person's first day, and the limits on staff's own tasks. Rolled back.
\ir fixtures.sql

delete from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b3';
update public.profiles set created_at = now() where id = '00000000-0000-0000-0000-0000000000b3';
create or replace function public.task_starts_today(p_day date) returns boolean language sql stable set search_path = '' as $$ select true $$;

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select public.set_weekly_schedule('00000000-0000-0000-0000-0000000000b3',
  (select jsonb_agg(jsonb_build_object('weekday', d, 'shiftId', '00000000-0000-0000-0000-0000000000d1')) from generate_series(0, 6) d),
  (now() at time zone 'Asia/Kolkata')::date + 1);
select test.logout();
select test.check('N1 a new person''s work days start today',
  (select count(*) = 7 and bool_and(valid_from = (now() at time zone 'Asia/Kolkata')::date)
     from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b3'));
select test.check('N2 ...so today is a work day', public.shift_for('00000000-0000-0000-0000-0000000000b3', (now() at time zone 'Asia/Kolkata')::date) is not null);

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
select public.set_weekly_schedule('00000000-0000-0000-0000-0000000000b3',
  (select jsonb_agg(jsonb_build_object('weekday', d, 'shiftId', '00000000-0000-0000-0000-0000000000d1')) from generate_series(0, 6) d),
  (now() at time zone 'Asia/Kolkata')::date + 1);
select test.logout();
select test.check('N3 a change the same day still waits for tomorrow',
  (select count(*) = 7 from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b3'
      and valid_from = (now() at time zone 'Asia/Kolkata')::date + 1)
  and (select count(*) = 7 from public.employee_schedules where employee_id = '00000000-0000-0000-0000-0000000000b3'
      and valid_to = (now() at time zone 'Asia/Kolkata')::date));

select test.check('N4 staff may keep 50 of their own, not 10 or 20',
  (select bool_and(prosrc ~ '>= 50 then') from pg_proc where proname in ('create_own_daily_task', 'create_own_task')));

rollback;
