-- 0071 (owner, 28 Dec 2026): staff can add a task for themselves. They cannot edit or delete it; management is told
-- and can do both. An added task never blocks check-out. Management also hears when it is finished or written about.

create or replace function public.notify_managers(p_title text, p_body text, p_kind text, p_entity uuid, p_key text)
returns void language sql security definer set search_path = '' as
$$
  insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
  select p.id, p_title, p_body, p_kind, p_entity, jsonb_build_object('item_kind', 'task'), p_key || ':' || p.id
    from public.profiles p where p.role in ('admin', 'super_user') and p.is_active
  on conflict (idempotency_key) do nothing;
$$;
revoke all on function public.notify_managers(text, text, text, uuid, text) from public, anon, authenticated;

create or replace function public.create_own_task(p_title text, p_details text default null, p_due date default null)
returns public.assigned_items language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  t text := nullif(trim(coalesce(p_title, '')), '');
  d text := nullif(trim(coalesce(p_details, '')), '');
  x public.assigned_items;
begin
  if me is null or not public.is_ready()
     or not exists (select 1 from public.profiles where id = me and role = 'employee' and is_active) then
    raise exception 'Only employees add their own tasks' using errcode = '42501';
  end if;
  if t is null or length(t) > 120 then raise exception 'Write a title of up to 120 characters' using errcode = '22023'; end if;
  if length(d) > 1000 then raise exception 'Keep the details under 1000 characters' using errcode = '22023'; end if;
  if p_due < (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'The due date cannot be in the past' using errcode = '22023';
  end if;
  perform public.refuse_after_check_out(me);
  perform pg_advisory_xact_lock(hashtextextended(me::text, 1));
  if (select count(*) from public.assigned_items
       where assignee_id = me and assigned_by = me and source_workplace_id is null and public.item_is_active(status)) >= 20 then
    raise exception 'You have 20 open tasks of your own. Finish some first.' using errcode = '55000';
  end if;
  insert into public.assigned_items(kind, title, details, assignee_id, assigned_by, due_date, is_required, priority)
  values ('task', t, d, me, me, p_due, false, 'normal') returning * into x;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'assigned_item.add_own', 'assigned_item', x.id, format('Added their own task "%s"', t));
  return x;
end $$;
revoke all on function public.create_own_task(text, text, date) from public, anon;
grant execute on function public.create_own_task(text, text, date) to authenticated;

create or replace function public.notify_own_task() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare who text;
begin
  select full_name into who from public.profiles where id = new.assignee_id;
  if tg_op = 'INSERT' then
    perform public.notify_managers(coalesce(who, 'Employee') || ' added a task: ' || new.title,
      coalesce(left(new.details, 200), 'You can edit or delete it'), 'assigned_item', new.id, 'own:' || new.id || ':new');
  elsif new.status = 'done' and old.status is distinct from 'done' and new.decided_by is null then
    perform public.notify_managers(coalesce(who, 'Employee') || ' finished: ' || new.title,
      coalesce('“' || left(new.completed_note, 200) || '”', 'Done'), 'assigned_item_done', new.id, 'own:' || new.id || ':done');
  end if;
  return new;
end $$;
revoke all on function public.notify_own_task() from public, anon, authenticated;

-- the usual trigger would tell the person about their own task
drop trigger assigned_items_notify on public.assigned_items;
create trigger assigned_items_notify after insert or update on public.assigned_items
  for each row when (new.assigned_by is distinct from new.assignee_id) execute function public.notify_assigned_item();
create trigger assigned_items_notify_own after insert or update on public.assigned_items
  for each row when (new.assigned_by = new.assignee_id) execute function public.notify_own_task();

create or replace function public.notify_own_task_message() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare it public.assigned_items; who text;
begin
  select * into it from public.assigned_items where id = new.item_id;
  if it.assigned_by = it.assignee_id and new.author_id = it.assignee_id then
    select full_name into who from public.profiles where id = it.assignee_id;
    perform public.notify_managers(coalesce(who, 'Employee') || ' on: ' || it.title, left(new.body, 200),
      'item_message', it.id, 'ownmsg:' || new.id);
  end if;
  return new;
end $$;
revoke all on function public.notify_own_task_message() from public, anon, authenticated;
create trigger assigned_item_messages_notify_own after insert on public.assigned_item_messages
  for each row execute function public.notify_own_task_message();
