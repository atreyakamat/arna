-- SOW 10.2 "Reporting": the monthly figures must add up to the duty and task records underneath.
\ir fixtures.sql

-- two working people, every day of the week, with duties from the 1st of this month
create temp table m as select date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date as m0,
  (now() at time zone 'Asia/Kolkata')::date as today;
grant select on m to authenticated;
insert into public.employee_schedules(employee_id, weekday, shift_id, valid_from)
  select e, d, '00000000-0000-0000-0000-0000000000d1', '2026-01-01'
    from unnest(array['00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b4']::uuid[]) e,
         generate_series(0, 6) d
  on conflict do nothing;
insert into public.checklist_items(id, title, recurrence_rule, is_required, status) values
  ('00000000-0000-0000-0000-0000000000f1', 'Open', '{"kind":"daily"}', true, 'active'),
  ('00000000-0000-0000-0000-0000000000f2', 'Close', '{"kind":"daily"}', true, 'active');
insert into public.checklist_assignments(item_id, employee_id, starts_on)
  select i, e, m0 from m,
    unnest(array['00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2']::uuid[]) i,
    unnest(array['00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b4']::uuid[]) e;
select public.fill_checklist_days(m0, today) from m;
-- Emp One ticks "Open" on the day every day; "Close" on the 1st is ticked late (or on the day when today is the 1st)
update public.checklist_occurrences set status = 'completed', completed_at = (scheduled_date + time '10:00') at time zone 'Asia/Kolkata'
 where employee_id = '00000000-0000-0000-0000-0000000000b3' and item_id = '00000000-0000-0000-0000-0000000000f1';
update public.checklist_occurrences set status = 'completed', completed_at = now()
 where employee_id = '00000000-0000-0000-0000-0000000000b3' and item_id = '00000000-0000-0000-0000-0000000000f2'
   and scheduled_date = (select m0 from m);

-- one task each way: on time, late, open, cancelled, and one follow-up
insert into public.assigned_items(kind, title, assignee_id, assigned_by, due_date, status, completed_at)
  select v.kind, v.title, '00000000-0000-0000-0000-0000000000b3', '00000000-0000-0000-0000-0000000000b2',
         case v.due when 'future' then today + 40 when 'past' then today - 1 end, v.status,
         case when v.status = 'done' then now() end
    from m, (values ('task', 'on time', 'future', 'done'), ('task', 'late', 'past', 'done'), ('task', 'open', 'future', 'open'),
                    ('task', 'cancelled', null, 'cancelled'), ('follow_up', 'chase', null, 'open')) v(kind, title, due, status);

select test.login('00000000-0000-0000-0000-0000000000a2', 'aal2');
create temp table rep as select * from public.monthly_work_report((select m0 from m));
create temp table brk as select * from public.monthly_checklist_breakdown((select m0 from m));
create temp table tsk as select * from public.monthly_task_list((select m0 from m));

select test.check('R1 there are duties to compare', (select sum(checklist_due) from rep) > 0);
select test.check('R2 duties due, done, late and missed match the duty-by-duty breakdown, person by person', not exists (
  select 1 from rep r left join (select employee_id, sum(due) d, sum(done) n, sum(done_late) l, sum(missed) x from brk group by 1) b
    using (employee_id)
   where (r.checklist_due, r.checklist_done, r.checklist_done_late, r.checklist_missed)
         is distinct from (coalesce(b.d, 0)::int, coalesce(b.n, 0)::int, coalesce(b.l, 0)::int, coalesce(b.x, 0)::int)));
select test.check('R3 the breakdown matches the duty records themselves',
  (select sum(due) from brk) = (select count(*) from public.checklist_occurrences, m where scheduled_date between m.m0 and m.today and status <> 'waived')
  and (select sum(done + done_late) from brk) = (select count(*) from public.checklist_occurrences, m where scheduled_date between m.m0 and m.today and status = 'completed'));
select test.check('R4 task counts match the task list, person by person', not exists (
  select 1 from rep r left join (
      select employee_id, count(*) filter (where kind = 'task') t, count(*) filter (where kind = 'follow_up') f,
             count(*) filter (where on_time) ok, count(*) filter (where on_time = false) late,
             count(*) filter (where status = 'cancelled') c
        from tsk group by 1) t using (employee_id)
   where (r.tasks_given, r.follow_ups_given, r.done_on_time, r.done_late, r.closed_by_management)
         is distinct from (coalesce(t.t, 0)::int, coalesce(t.f, 0)::int, coalesce(t.ok, 0)::int, coalesce(t.late, 0)::int, coalesce(t.c, 0)::int)));
select test.check('R5 every task is on time, late, still open or closed by management',
  (select bool_and(tasks_given + follow_ups_given = done_on_time + done_late + still_open + closed_by_management) from rep));
select test.logout();
rollback;
