-- 0085: the Good and Watch levels of the team scorecard. Everything here is rolled back.
\ir fixtures.sql

select test.login('00000000-0000-0000-0000-0000000000a1', 'aal2');
select test.check('SC1 a manager reads the starting levels', (select attendance_good = 95 and attendance_watch = 90 and hours_good = 5 and hours_watch = 10 from public.scorecard_settings));
select public.set_scorecard_levels(90, 80, 85, 75, 80, 60, 88, 70, 6, 12);
select test.check('SC2 a manager changes them', (select attendance_good = 90 and tasks_watch = 60 and hours_watch = 12 from public.scorecard_settings));
do $$ begin perform public.set_scorecard_levels(80, 90, 85, 75, 80, 60, 88, 70, 6, 12); raise exception 'accepted'; exception when sqlstate '22023' then null; end $$;
do $$ begin perform public.set_scorecard_levels(90, 80, 85, 75, 80, 60, 88, 70, 12, 12); raise exception 'accepted'; exception when sqlstate '22023' then null; end $$;
do $$ begin perform public.set_scorecard_levels(101, 80, 85, 75, 80, 60, 88, 70, 6, 12); raise exception 'accepted'; exception when sqlstate '22023' then null; end $$;
do $$ begin perform public.set_scorecard_levels(null, 80, 85, 75, 80, 60, 88, 70, 6, 12); raise exception 'accepted'; exception when sqlstate '22023' then null; end $$;
select test.check('SC3 levels that make no sense are refused and change nothing', (select attendance_good = 90 and hours_good = 6 from public.scorecard_settings));
do $$ begin update public.scorecard_settings set attendance_good = 1; raise exception 'accepted'; exception when insufficient_privilege then null; end $$;
select test.check('SC4 nobody writes the table directly', (select attendance_good = 90 from public.scorecard_settings));
select test.logout();
select test.check('SC5 the change is in the audit log', exists (select 1 from public.audit_logs where action = 'scorecard.levels' and summary like '%attendance 90/80%'));

select test.login('00000000-0000-0000-0000-0000000000a3');
select test.check('SC6 an employee does not see the levels', not exists (select 1 from public.scorecard_settings));
do $$ begin perform public.set_scorecard_levels(90, 80, 85, 75, 80, 60, 88, 70, 6, 12); raise exception 'accepted'; exception when insufficient_privilege then null; end $$;
select test.check('SC7 an employee cannot change them', true);
select test.logout();
select 'scorecard: ALL PASSED' as result;
rollback;
