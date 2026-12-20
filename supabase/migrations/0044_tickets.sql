-- 0044 Tickets (change request of 19 Dec 2026, not in SOW v1.1): an employee raises something for the office (a quote to
-- approve, a repair, a question); the Admin and Super Users see it, write back, and close it with a note. It is a one-time
-- task the other way round: the employee asks, management answers.
--  * tickets: open -> closed. The person who raised it, or any manager, can write; only a manager closes it.
--  * ticket_messages: the conversation, oldest first. Writing to a closed ticket is refused.
--  * Notices: a new ticket goes to every active Admin and Super User; a reply goes to the other side.

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  title text not null check (length(trim(title)) between 1 and 120),
  details text check (details is null or length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_by uuid references public.profiles(id),
  closed_at timestamptz,
  closing_note text check (closing_note is null or length(closing_note) <= 500),
  check ((status = 'closed') = (closed_at is not null))
);
create index tickets_employee_idx on public.tickets(employee_id, created_at desc);
create index tickets_status_idx on public.tickets(status, updated_at desc);
alter table public.tickets enable row level security;
create policy tickets_select_mgmt on public.tickets for select to authenticated using (public.can_manage());
create policy tickets_select_own on public.tickets for select to authenticated
  using (employee_id = public.current_profile_id() and public.is_ready());

create table public.ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets(id),
  author_id uuid not null references public.profiles(id),
  body text not null check (length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index ticket_messages_ticket_idx on public.ticket_messages(ticket_id, created_at);
alter table public.ticket_messages enable row level security;
create policy ticket_messages_select_mgmt on public.ticket_messages for select to authenticated using (public.can_manage());
create policy ticket_messages_select_own on public.ticket_messages for select to authenticated
  using (public.is_ready() and exists (select 1 from public.tickets t where t.id = ticket_id and t.employee_id = public.current_profile_id()));
create trigger ticket_messages_immutable before update or delete on public.ticket_messages
  for each row execute function public.forbid_change();

revoke insert, update, delete, truncate on public.tickets, public.ticket_messages from anon, authenticated;

-- Employee: raise a ticket. Every active manager is told.
create or replace function public.raise_ticket(p_title text, p_details text default null)
returns public.tickets
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  t text := nullif(trim(coalesce(p_title, '')), '');
  d text := nullif(trim(coalesce(p_details, '')), '');
  who text;
  r public.tickets;
begin
  if me is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if (select role from public.profiles where id = me) <> 'employee' then raise exception 'Only employees raise tickets' using errcode = '42501'; end if;
  if t is null or length(t) > 120 then raise exception 'Say what it is about (up to 120 characters)' using errcode = '22023'; end if;
  if d is not null and length(d) > 1000 then raise exception 'Keep the details under 1000 characters' using errcode = '22023'; end if;
  if (select count(*) from public.tickets where employee_id = me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many tickets today. Add to an open one instead.' using errcode = '55000';
  end if;
  insert into public.tickets(employee_id, title, details) values (me, t, d) returning * into r;
  select full_name into who from public.profiles where id = me;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select p.id, coalesce(who, 'Employee') || ' raised a ticket', left(t || coalesce(' · ' || d, ''), 300), 'ticket', r.id, 'ticket:' || r.id || ':new:' || p.id
    from public.profiles p where p.role in ('admin', 'super_user') and p.is_active
  on conflict (idempotency_key) do nothing;
  return r;
end $$;

-- The person who raised it, or a manager: write in an open ticket. The other side is told.
create or replace function public.post_ticket_message(p_ticket uuid, p_body text)
returns public.ticket_messages
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  b text := nullif(trim(coalesce(p_body, '')), '');
  mgmt boolean := public.can_manage();
  t public.tickets;
  who text;
  m public.ticket_messages;
begin
  if me is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  select * into t from public.tickets where id = p_ticket for update;
  if not found or (not mgmt and t.employee_id <> me) then raise exception 'Ticket not found' using errcode = 'P0002'; end if;
  if t.status <> 'open' then raise exception 'This ticket is closed' using errcode = '55000'; end if;
  if b is null or length(b) > 1000 then raise exception 'Write a message (up to 1000 characters)' using errcode = '22023'; end if;
  insert into public.ticket_messages(ticket_id, author_id, body) values (t.id, me, b) returning * into m;
  update public.tickets set updated_at = now() where id = t.id;
  select full_name into who from public.profiles where id = me;
  if t.employee_id = me then
    insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
    select p.id, coalesce(who, 'Employee') || ' wrote on a ticket', left(t.title || ' · ' || b, 300), 'ticket_message', t.id, 'ticket:' || m.id || ':' || p.id
      from public.profiles p where p.role in ('admin', 'super_user') and p.is_active and p.id <> me
    on conflict (idempotency_key) do nothing;
  else
    insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
    values (t.employee_id, 'Reply on your ticket', left(t.title || ' · ' || coalesce(who, 'Manager') || ': ' || b, 300), 'ticket_message', t.id,
            'ticket:' || m.id || ':' || t.employee_id)
    on conflict (idempotency_key) do nothing;
  end if;
  return m;
end $$;

-- Management: close a ticket with a note the person sees.
create or replace function public.close_ticket(p_ticket uuid, p_note text default null)
returns public.tickets
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  n text := nullif(trim(coalesce(p_note, '')), '');
  t public.tickets;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if n is not null and length(n) > 500 then raise exception 'Keep the note under 500 characters' using errcode = '22023'; end if;
  update public.tickets set status = 'closed', closed_by = me, closed_at = now(), closing_note = n, updated_at = now()
   where id = p_ticket and status = 'open' returning * into t;
  if not found then
    if exists (select 1 from public.tickets where id = p_ticket) then raise exception 'Already closed' using errcode = '55000'; end if;
    raise exception 'Ticket not found' using errcode = 'P0002';
  end if;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  values (t.employee_id, 'Your ticket was closed', left(t.title || coalesce(' · ' || n, ''), 300), 'ticket_closed', t.id, 'ticket:' || t.id || ':closed')
  on conflict (idempotency_key) do nothing;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (me, 'ticket.closed', 'ticket', t.id, format('Closed ticket "%s"%s', left(t.title, 120), coalesce(': ' || left(n, 200), '')));
  return t;
end $$;

revoke all on function public.raise_ticket(text, text), public.post_ticket_message(uuid, text), public.close_ticket(uuid, text) from public, anon;
grant execute on function public.raise_ticket(text, text), public.post_ticket_message(uuid, text), public.close_ticket(uuid, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tickets') then
      alter publication supabase_realtime add table public.tickets;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ticket_messages') then
      alter publication supabase_realtime add table public.ticket_messages;
    end if;
  end if;
end $$;
