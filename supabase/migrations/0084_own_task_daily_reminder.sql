-- 0084 (owner, 2 Jan 2027): while a task that staff added still waits for approval (0083), every active Admin and Super
-- User is told again each day, until one of them approves it or says no.
-- From 10 AM IST on the day after it was added (the day itself has the first notice), one a day for each waiting task and
-- manager. The job runs every 15 minutes and the key stops a second one, so a run that was missed is made up the same day,
-- up to 8 PM. It uses the same kind as the first notice, so phones already in use open the approve screen from it.

create function public.remind_own_task_approvals(p_at timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  d date := (p_at at time zone 'Asia/Kolkata')::date;
  tm time := (p_at at time zone 'Asia/Kolkata')::time;
  r record;
  n integer := 0;
begin
  if tm < '10:00' or tm >= '20:00' then return 0; end if;
  for r in
    select q.id, q.title, q.recurrence_rule, q.employee_id, p.full_name, (q.created_at at time zone 'Asia/Kolkata')::date as asked
      from public.own_task_requests q join public.profiles p on p.id = q.employee_id
     where q.status = 'pending' and p.is_active and (q.created_at at time zone 'Asia/Kolkata')::date < d
     order by q.created_at
  loop
    perform public.notify_managers('Please approve: ' || r.title,
      format('%s wants to add %s task (asked %s). Approve it or say no.', r.full_name, public.own_task_kind_label(r.recurrence_rule), to_char(r.asked, 'FMDD Mon')),
      'own_daily_task', r.employee_id, 'ownask:' || r.id || ':remind:' || d);
    n := n + 1;
  end loop;
  return n; -- tasks still waiting
end $$;
revoke all on function public.remind_own_task_approvals(timestamptz) from public, anon, authenticated;
grant execute on function public.remind_own_task_approvals(timestamptz) to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'arna-own-task-approvals';
    perform cron.schedule('arna-own-task-approvals', '*/15 * * * *', 'select public.remind_own_task_approvals()');
  end if;
end $$;
