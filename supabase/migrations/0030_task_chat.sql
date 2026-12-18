-- 0030 Chat on one-time tasks, follow-ups and information.
-- The giver (or any Admin/Super User) and the assignee can write short messages on an open item. Each message tells the other side
-- (the assignee, or the person who gave the item). Messages are read through RLS; writing only goes through post_item_message.
-- A finished or cancelled item is closed for new messages but stays readable. At most 200 messages per item.

create table public.assigned_item_messages (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.assigned_items(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  body text not null check (length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index assigned_item_messages_item_idx on public.assigned_item_messages(item_id, created_at);
alter table public.assigned_item_messages enable row level security;
create policy assigned_item_messages_select on public.assigned_item_messages for select to authenticated using (
  public.can_manage()
  or exists (select 1 from public.assigned_items i where i.id = item_id and i.assignee_id = public.current_profile_id() and public.is_ready())
);
revoke insert, update, delete, truncate on public.assigned_item_messages from anon, authenticated;

create or replace function public.post_item_message(p_item_id uuid, p_body text) returns public.assigned_item_messages
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  it public.assigned_items;
  who text;
  b text := trim(coalesce(p_body, ''));
  m public.assigned_item_messages;
begin
  if me is null or not public.is_ready() then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into it from public.assigned_items where id = p_item_id;
  if not found then raise exception 'No such task' using errcode = 'P0002'; end if;
  if not (public.can_manage() or it.assignee_id = me) then raise exception 'Not your task' using errcode = '42501'; end if;
  if length(b) = 0 or length(b) > 1000 then raise exception 'Write a message of 1 to 1000 characters' using errcode = '22023'; end if;
  if it.status <> 'open' then raise exception 'This task is closed' using errcode = '55000'; end if;
  if (select count(*) from public.assigned_item_messages where item_id = p_item_id) >= 200 then
    raise exception 'This conversation is full' using errcode = '55000';
  end if;
  insert into public.assigned_item_messages(item_id, author_id, body) values (p_item_id, me, b) returning * into m;
  select full_name into who from public.profiles where id = me;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select case when me = it.assignee_id then it.assigned_by else it.assignee_id end,
         coalesce(who, 'Someone') || ' on: ' || it.title, left(b, 200), 'item_message', it.id, 'itemmsg:' || m.id
   where (case when me = it.assignee_id then it.assigned_by else it.assignee_id end) <> me
  on conflict (idempotency_key) do nothing;
  return m;
end $$;
revoke all on function public.post_item_message(uuid, text) from public, anon;
grant execute on function public.post_item_message(uuid, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'assigned_item_messages') then
    alter publication supabase_realtime add table public.assigned_item_messages;
  end if;
end $$;
