-- 0074 (owner, 28 Dec 2026): a new person's work days start the day they are added (up to 31 Dec, or when the
-- Admin adds them), so their tasks show at once. And staff may keep more of their own tasks: 50, not 10 or 20.

-- runs after the history guard (triggers fire in name order), which still refuses a client's own past date
create or replace function public.start_new_person_today() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if new.valid_from = today + 1 and public.task_starts_today(today)
     and exists (select 1 from public.profiles p where p.id = new.employee_id and p.role = 'employee'
                  and (p.created_at at time zone 'Asia/Kolkata')::date = today)
     -- an earlier row for that weekday means this is a change, which still waits for tomorrow
     and not exists (select 1 from public.employee_schedules s
                      where s.employee_id = new.employee_id and s.weekday = new.weekday and s.valid_from <= today) then
    new.valid_from := today;
  end if;
  return new;
end $$;
revoke all on function public.start_new_person_today() from public, anon, authenticated;
create trigger employee_schedules_zz_new_person before insert on public.employee_schedules
  for each row execute function public.start_new_person_today();

create or replace function pg_temp.patch(fn regprocedure, pattern text, replacement text) returns void
language plpgsql as
$$
declare src text := pg_get_functiondef(fn);
begin
  if src !~ pattern then raise exception '0074: expected code not found in %', fn; end if;
  execute regexp_replace(src, pattern, replacement, 'g');
end $$;
select pg_temp.patch('public.create_own_daily_task(text,text)', '>= 10 then', '>= 50 then');
select pg_temp.patch('public.create_own_daily_task(text,text)', 'have 10 daily', 'have 50 daily');
select pg_temp.patch((select oid::regprocedure from pg_proc where proname = 'create_own_task'), '>= 20 then', '>= 50 then');
select pg_temp.patch((select oid::regprocedure from pg_proc where proname = 'create_own_task'), 'have 20 open', 'have 50 open');
