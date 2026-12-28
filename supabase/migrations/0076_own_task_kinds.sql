-- 0076 (owner, 28 Dec 2026): staff can also add monthly and as-required tasks for themselves. Still never required,
-- and they cannot edit or delete them. An app that sends only a title and details still adds a daily task.

drop function public.create_own_daily_task(text, text);

create function public.create_own_daily_task(p_title text, p_instructions text default null,
  p_kind text default 'daily', p_day integer default null)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  t text := nullif(trim(coalesce(p_title, '')), '');
  instr text := nullif(trim(coalesce(p_instructions, '')), '');
  who text;
  rule jsonb;
  label text;
  i public.checklist_items;
  a public.checklist_assignments;
begin
  select full_name into who from public.profiles where id = me and role = 'employee' and is_active;
  if not found or not public.is_ready() then
    raise exception 'Only employees add their own tasks' using errcode = '42501';
  end if;
  if t is null or length(t) > 120 then raise exception 'Write a title of up to 120 characters' using errcode = '22023'; end if;
  if length(instr) > 500 then raise exception 'Keep the details under 500 characters' using errcode = '22023'; end if;
  if p_kind is null or p_kind not in ('daily', 'monthly', 'as_required') then
    raise exception 'Choose daily, monthly or as required' using errcode = '22023';
  end if;
  if p_kind = 'monthly' and (p_day is null or p_day not between 1 and 31) then
    raise exception 'Choose a day of the month, 1 to 31' using errcode = '22023';
  end if;
  rule := case when p_kind = 'monthly' then jsonb_build_object('kind', p_kind, 'day', p_day) else jsonb_build_object('kind', p_kind) end;
  label := case p_kind when 'as_required' then 'as required' else p_kind end;
  perform public.refuse_after_check_out(me);
  perform pg_advisory_xact_lock(hashtextextended(me::text, 1));
  if (select count(*) from public.checklist_assignments x join public.checklist_items y on y.id = x.item_id
       where x.employee_id = me and x.is_active and y.owner_id = me and y.created_by = me) >= 50 then
    raise exception 'You already have 50 tasks of your own. Ask your manager to remove one.' using errcode = '55000';
  end if;
  perform set_config('arna.task_change', '1', true);
  insert into public.checklist_items(title, instructions, recurrence_rule, is_required, status, created_by, owner_id, version)
  values (t, instr, rule, false, 'active', me, me, 1) returning * into i;
  insert into public.checklist_assignments(item_id, employee_id, starts_on) values (i.id, me, today) returning * into a;
  perform set_config('arna.task_change', '', true);
  perform public.log_checklist_change(me, i.id, 'add', null, public.checklist_task_snapshot(i, a), today);
  perform public.generate_checklist_occurrences(me, today);
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'checklist.own_daily_add', 'checklist_item', i.id, format('Added their own %s task "%s"', label, t));
  -- the notice points at the person, whose page is where the task is changed
  perform public.notify_managers(who || ' added ' || case when p_kind = 'as_required' then 'an ' else 'a ' end || label || ' task: ' || t, coalesce(left(instr, 200), 'You can edit or delete it'),
    'own_daily_task', me, 'owndaily:' || i.id);
  return i.id;
end $function$;
revoke all on function public.create_own_daily_task(text, text, text, integer) from public, anon;
grant execute on function public.create_own_daily_task(text, text, text, integer) to authenticated;
