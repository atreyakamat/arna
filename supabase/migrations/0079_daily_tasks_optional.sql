-- 0079 (owner, 29 Dec 2026): what is in Daily is optional. A new daily task, or one moved into Daily, starts as
-- optional whatever the app sends; management can still edit a daily task and mark it required. The daily tasks
-- already there become optional, and so does today's unfinished line. Past days are not rewritten.
do $patch$
declare
  src text := pg_get_functiondef('public.save_person_task(uuid,uuid,text,text,jsonb,time,boolean,boolean,text[])'::regprocedure);
  mark constant text := '-- not sent (an app from before subtasks)';
begin
  if position(mark in src) = 0 then raise exception '0079: save_person_task is not as expected'; end if;
  execute replace(src, mark,
    $new$if p_recurrence ->> 'kind' = 'daily'
     and (p_item is null or coalesce(a.recurrence_override, old.recurrence_rule) ->> 'kind' <> 'daily') then
    req := false;
  end if;

  $new$ || mark);
end $patch$;

select set_config('arna.task_change', '1', true);
with daily as (
  select a.id, a.item_id from public.checklist_assignments a
    join public.checklist_items i on i.id = a.item_id
   where a.is_active and coalesce(a.recurrence_override, i.recurrence_rule) ->> 'kind' = 'daily'
     and coalesce(a.required_override, i.is_required)
), lines as (
  update public.checklist_occurrences o set required_snapshot = false
    from daily d
   where o.assignment_id = d.id and o.status = 'pending' and o.scheduled_date >= (now() at time zone 'Asia/Kolkata')::date
), own as (
  update public.checklist_assignments a set required_override = null
    from daily d where a.id = d.id and a.required_override
)
update public.checklist_items i set is_required = false
 where i.is_required and i.id in (select item_id from daily);
select set_config('arna.task_change', '', true);
