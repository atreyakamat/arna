-- Arna Workforce :: 0058 editing a one-time task after it is given.
-- Management can change the words, deadline, importance and "before check-out" while the task is unfinished.
-- A task waiting for approval, a finished or closed one, and a property request (the sender's own words) stay as they are.
create or replace function public.update_assigned_item(p_id uuid, p_title text, p_details text, p_due_date date, p_priority text, p_required boolean)
returns public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare
  x public.assigned_items;
  t text := trim(coalesce(p_title, ''));
  d text := nullif(trim(coalesce(p_details, '')), '');
  req boolean;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  select * into x from public.assigned_items where id = p_id for update;
  if not found then raise exception 'Item not found' using errcode = 'P0002'; end if;
  if x.source_workplace_id is not null or x.status not in ('open', 'accepted', 'in_progress', 'changes_requested') then
    raise exception 'This task can no longer be changed' using errcode = '55000';
  end if;
  if length(t) = 0 or length(t) > 120 then raise exception 'Write a title of up to 120 characters' using errcode = '22023'; end if;
  if length(d) > 1000 then raise exception 'Keep the details under 1000 characters' using errcode = '22023'; end if;
  if p_priority is null or p_priority not in ('normal', 'high') then raise exception 'Priority is normal or high' using errcode = '22023'; end if;
  if p_due_date is distinct from x.due_date and p_due_date < (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'The deadline cannot be in the past' using errcode = '22023';
  end if;
  req := x.kind <> 'info' and coalesce(p_required, x.is_required);
  if (t, d, p_due_date, p_priority, req) is not distinct from (x.title, x.details, x.due_date, x.priority, x.is_required) then
    return x;
  end if;
  update public.assigned_items set title = t, details = d, due_date = p_due_date, priority = p_priority, is_required = req, updated_at = now()
   where id = x.id returning * into x;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
  values (x.assignee_id, 'Task changed: ' || x.title,
          concat_ws(' · ', case when x.due_date is not null then 'Due ' || to_char(x.due_date, 'DD Mon') end, left(x.details, 200)),
          'assigned_item', x.id, jsonb_build_object('item_kind', x.kind), 'assigned:' || x.id || ':edit:' || gen_random_uuid());
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (public.current_profile_id(), 'assigned_item.edit', 'assigned_item', x.id, format('Edited "%s"', x.title));
  return x;
end $$;

revoke all on function public.update_assigned_item(uuid, text, text, date, text, boolean) from public, anon;
grant execute on function public.update_assigned_item(uuid, text, text, date, text, boolean) to authenticated;
