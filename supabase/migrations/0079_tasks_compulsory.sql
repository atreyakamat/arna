-- 0079 (owner, 29 Dec 2026): every task is compulsory. Whatever a phone sends, a daily or monthly task and a one-time
-- task or follow-up is saved as required. Two things are not: an "as required" task (it is done only when needed, so it
-- is never something left undone) and an "information" note (there is nothing to do). Past days are not rewritten.
create function public.task_always_required() returns trigger language plpgsql security definer set search_path = '' as
$$
begin
  if tg_table_name = 'checklist_items' then
    new.is_required := new.recurrence_rule ->> 'kind' <> 'as_required';
  elsif tg_table_name = 'checklist_assignments' then
    new.required_override := null;
  else
    new.is_required := new.kind <> 'info';
  end if;
  return new;
end $$;
revoke all on function public.task_always_required() from public, anon, authenticated;

create trigger checklist_items_zz_required before insert or update on public.checklist_items
  for each row execute function public.task_always_required();
create trigger checklist_assignments_zz_required before insert or update on public.checklist_assignments
  for each row execute function public.task_always_required();
create trigger assigned_items_zz_required before insert or update on public.assigned_items
  for each row execute function public.task_always_required();

-- an edit that sends "optional" from an older phone must not count as a change
do $patch$
declare
  src text := pg_get_functiondef((select oid from pg_proc where proname = 'update_assigned_item' and pronamespace = 'public'::regnamespace));
  mark constant text := 'req := x.kind <> ''info'' and coalesce(p_required, x.is_required);';
begin
  if position(mark in src) = 0 then raise exception '0079: update_assigned_item is not as expected'; end if;
  execute replace(src, mark, 'req := x.kind <> ''info'';');
end $patch$;

-- what is there now
select set_config('arna.task_change', '1', true);
update public.checklist_items set is_required = true
 where not is_required and recurrence_rule ->> 'kind' <> 'as_required';
update public.checklist_assignments set required_override = null where required_override is not null;
update public.checklist_occurrences set required_snapshot = true
 where not required_snapshot and status = 'pending' and source <> 'as_required'
   and scheduled_date >= (now() at time zone 'Asia/Kolkata')::date;
update public.assigned_items set is_required = true
 where not is_required and kind <> 'info' and status not in ('done', 'cancelled');
select set_config('arna.task_change', '', true);
