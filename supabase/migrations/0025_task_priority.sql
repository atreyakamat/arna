-- 0025 Tasks: priority (normal / urgent). Urgent items are labelled in the notification and shown first.

alter table public.assigned_items add column priority text not null default 'normal' check (priority in ('normal', 'high'));

drop function public.create_assigned_items(text, text, text, uuid[], date, boolean);

create or replace function public.create_assigned_items(
  p_kind text, p_title text, p_details text, p_assignees uuid[], p_due date, p_required boolean,
  p_priority text default 'normal'
) returns setof public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  t text := nullif(trim(coalesce(p_title, '')), '');
  d text := nullif(trim(coalesce(p_details, '')), '');
  req boolean;
  ids uuid[];
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if p_kind not in ('task', 'follow_up', 'info') then raise exception 'Unknown kind' using errcode = '22023'; end if;
  if coalesce(p_priority, 'normal') not in ('normal', 'high') then raise exception 'Unknown priority' using errcode = '22023'; end if;
  if t is null or length(t) > 120 then raise exception 'A title of 1-120 characters is required' using errcode = '22023'; end if;
  if d is not null and length(d) > 1000 then raise exception 'Details are too long' using errcode = '22023'; end if;
  if p_assignees is null or cardinality(p_assignees) = 0 or cardinality(p_assignees) > 200 then
    raise exception 'Choose 1-200 people' using errcode = '22023';
  end if;
  if p_due is not null and p_due < today then raise exception 'The due date cannot be in the past' using errcode = '22023'; end if;
  req := case when p_kind = 'info' then false else coalesce(p_required, true) end;
  if exists (select 1 from unnest(p_assignees) a(id)
              where not exists (select 1 from public.profiles p where p.id = a.id and p.role = 'employee' and p.is_active)) then
    raise exception 'Every person must be an active employee' using errcode = 'P0002';
  end if;
  return query
    with ins as (
      insert into public.assigned_items(kind, title, details, assignee_id, assigned_by, due_date, is_required, priority)
      select p_kind, t, d, a.id, me, p_due, req, coalesce(p_priority, 'normal') from (select distinct unnest(p_assignees) as id) a
      returning *)
    select * from ins order by id;
  insert into public.audit_logs(actor_id, action, entity_type, summary)
  values (me, 'assigned_item.create', 'assigned_item', format('Gave %s "%s" to %s people', p_kind, t, cardinality(p_assignees)));
end $$;

revoke all on function public.create_assigned_items(text, text, text, uuid[], date, boolean, text) from public, anon;
grant execute on function public.create_assigned_items(text, text, text, uuid[], date, boolean, text) to authenticated;

create or replace function public.notify_assigned_item() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare who text; label text;
begin
  label := case new.kind when 'task' then 'New task' when 'follow_up' then 'Follow-up' else 'For your information' end;
  if new.priority = 'high' then label := 'Urgent: ' || lower(label); end if;
  if tg_op = 'INSERT' then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
    values (new.assignee_id, label || ': ' || new.title,
            concat_ws(' · ', case when new.due_date is not null then 'Due ' || to_char(new.due_date, 'DD Mon') end,
                      left(new.details, 200)),
            'assigned_item', new.id, jsonb_build_object('item_kind', new.kind), 'assigned:' || new.id || ':new')
    on conflict (idempotency_key) do nothing;
  elsif tg_op = 'UPDATE' and old.status = 'open' and new.status = 'done' and new.assigned_by <> new.assignee_id then
    select full_name into who from public.profiles where id = new.assignee_id;
    insert into public.notifications(recipient_id, title, body, kind, entity_id, payload, idempotency_key)
    values (new.assigned_by,
            coalesce(who, 'Employee') || case when new.kind = 'info' then ' read: ' else ' finished: ' end || new.title,
            coalesce('“' || left(new.completed_note, 200) || '”', 'Done'),
            'assigned_item_done', new.id, jsonb_build_object('item_kind', new.kind), 'assigned:' || new.id || ':done')
    on conflict (idempotency_key) do nothing;
  end if;
  return new;
end $$;
