-- 0057 (owner, 23 Dec 2026): staff at a property send a request to the office people tagged for that property.
--  * A workplace is a property or an office. Admin and Super Users tag who looks after each property.
--  * A request is a one-time task from the sender. Everyone tagged sees it until one of them takes it (or replies, or
--    finishes it); from then on it is that person's. It is never required and never counts as "not done".

alter table public.workplaces add column kind text not null default 'property' check (kind in ('property', 'office'));

create table public.property_managers (
  workplace_id uuid not null references public.workplaces(id) on delete cascade,
  employee_id uuid not null references public.profiles(id),
  added_by uuid default public.current_profile_id() references public.profiles(id),
  created_at timestamptz not null default now(),
  primary key (workplace_id, employee_id)
);
alter table public.property_managers enable row level security;
create policy property_managers_select on public.property_managers for select to authenticated
  using (public.can_manage() or (employee_id = public.current_profile_id() and public.is_ready()));
create policy property_managers_insert on public.property_managers for insert to authenticated with check (public.can_manage());
create policy property_managers_delete on public.property_managers for delete to authenticated using (public.can_manage());
revoke update, truncate on public.property_managers from anon, authenticated;

create or replace function public.check_property_manager() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if not exists (select 1 from public.workplaces where id = new.workplace_id and kind = 'property') then
    raise exception 'Only a property has people tagged to it' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = new.employee_id and role = 'employee' and is_active) then
    raise exception 'Tag an active employee' using errcode = '22023';
  end if;
  return new;
end $$;
revoke all on function public.check_property_manager() from public, anon, authenticated;
create trigger property_manager_check before insert on public.property_managers
  for each row execute function public.check_property_manager();

alter table public.assigned_items add column source_workplace_id uuid references public.workplaces(id);
create index assigned_items_source_idx on public.assigned_items(source_workplace_id, status) where source_workplace_id is not null;

-- The people who currently receive a property's requests, first tagged first.
create or replace function public.active_property_managers(p_workplace uuid) returns setof uuid
language sql stable security definer set search_path = '' as
$$
  select m.employee_id from public.property_managers m join public.profiles p on p.id = m.employee_id
   where m.workplace_id = p_workplace and p.is_active order by m.created_at, m.employee_id
$$;
revoke all on function public.active_property_managers(uuid) from public, anon, authenticated;

-- Who may read and write on an item. Management and the assignee as before; for a request also its sender, and every
-- tagged person while nobody has taken it.
create or replace function public.can_see_item(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as
$$
  select public.is_ready() and (public.can_manage() or exists (
    select 1 from public.assigned_items i
     where i.id = p_id and (i.assignee_id = public.current_profile_id()
       or (i.source_workplace_id is not null and (i.assigned_by = public.current_profile_id()
         or (i.status = 'open' and exists (select 1 from public.property_managers m
              where m.workplace_id = i.source_workplace_id and m.employee_id = public.current_profile_id())))))))
$$;
revoke all on function public.can_see_item(uuid) from public, anon;
grant execute on function public.can_see_item(uuid) to authenticated;

create policy assigned_items_select_request on public.assigned_items for select to authenticated
  using (source_workplace_id is not null and public.can_see_item(id));
create policy assigned_item_events_select_request on public.assigned_item_events for select to authenticated
  using (public.can_see_item(item_id));
create policy assigned_item_messages_select_request on public.assigned_item_messages for select to authenticated
  using (public.can_see_item(item_id));
create policy task_photos_select_request on public.task_photos for select to authenticated
  using (expires_at > now() and public.can_see_item(item_id));

-- A tagged person acting on an untaken request makes it theirs. Does nothing in every other case.
create or replace function public.claim_site_request(p_id uuid) returns void
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  x public.assigned_items;
begin
  if me is null or not public.is_ready() then return; end if;
  select * into x from public.assigned_items where id = p_id and source_workplace_id is not null for update;
  if not found or x.status <> 'open' or x.assigned_by = me
     or not exists (select 1 from public.property_managers where workplace_id = x.source_workplace_id and employee_id = me) then
    return;
  end if;
  update public.assigned_items set assignee_id = me, status = 'accepted', updated_at = now() where id = x.id;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select x.assigned_by, p.full_name || ' is on it: ' || x.title, 'Open the request to see replies.', 'site_request_taken', x.id,
         'siterequest:' || x.id || ':taken'
    from public.profiles p where p.id = me
  on conflict (idempotency_key) do nothing;
end $$;
revoke all on function public.claim_site_request(uuid) from public, anon, authenticated;

create or replace function pg_temp.patch(fn regprocedure, pattern text, replacement text) returns void
language plpgsql as
$$
declare src text := pg_get_functiondef(fn);
begin
  if src !~ pattern then raise exception '0057: expected code not found in %', fn; end if;
  execute regexp_replace(src, pattern, replacement, 'g');
end $$;

select pg_temp.patch(fn::regprocedure,
  'select \* into x from public\.assigned_items where id = p_id and assignee_id = emp for update;',
  E'perform public.claim_site_request(p_id);\n  select * into x from public.assigned_items where id = p_id and assignee_id = emp for update;')
  from unnest(array['public.accept_assigned_item(uuid)', 'public.start_assigned_item(uuid)', 'public.complete_assigned_item(uuid,text)']) fn;

select pg_temp.patch('public.post_item_message(uuid,text)',
  'if not \(public\.can_manage\(\) or it\.assignee_id = me\) then raise exception ''Not your task'' using errcode = ''42501''; end if;',
  E'if not public.can_see_item(it.id) then raise exception ''Not your task'' using errcode = ''42501''; end if;\n  perform public.claim_site_request(it.id);\n  select * into it from public.assigned_items where id = p_item_id;');
-- a request's sender is told of every reply, and while it is untaken every tagged person hears the sender
select pg_temp.patch('public.post_item_message(uuid,text)', 'return m;',
  E'if it.source_workplace_id is not null then\n    insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)\n    select r.id, coalesce(who, ''Someone'') || '' on: '' || it.title, left(b, 200), ''item_message'', it.id, ''itemmsg:'' || m.id || '':'' || r.id\n      from (select it.assigned_by as id where me <> it.assigned_by and me <> it.assignee_id\n            union select a from public.active_property_managers(it.source_workplace_id) a\n                   where me = it.assigned_by and it.status = ''open'' and a <> it.assignee_id) r\n    on conflict (idempotency_key) do nothing;\n  end if;\n  return m;');

select pg_temp.patch('public.register_task_photo(uuid,text,integer,text)',
  'if not \(public\.can_manage\(\) or it\.assignee_id = me\) then raise exception ''Not your task'' using errcode = ''42501''; end if;',
  E'if not public.can_see_item(it.id) then raise exception ''Not your task'' using errcode = ''42501''; end if;\n  perform public.claim_site_request(it.id);');
select pg_temp.patch('public.can_use_item_folder(text)', 'public\.can_manage\(\) or it\.assignee_id = me', 'public.can_see_item(it.id)');
select pg_temp.patch('public.can_open_photo(text)',
  '\(public\.can_manage\(\) or i\.assignee_id = public\.current_profile_id\(\)\)', 'public.can_see_item(i.id)');

-- never counted as something the office person still has to do
select pg_temp.patch('public.pending_things(uuid,date)',
  'assignee_id = p_employee and public\.item_is_active\(status\)',
  'assignee_id = p_employee and source_workplace_id is null and public.item_is_active(status)');
select pg_temp.patch('public.work_day_rows(date,date)', 'i\.assignee_id = b\.emp', 'i.assignee_id = b.emp and i.source_workplace_id is null');
select pg_temp.patch('public.monthly_work_report(date)',
  'where \(i\.created_at at time zone', 'where i.source_workplace_id is null and (i.created_at at time zone');
select pg_temp.patch('public.monthly_task_list(date)', 'i\.kind <> ''info'' and', 'i.kind <> ''info'' and i.source_workplace_id is null and');
-- a request announces itself to the tagged people instead of "New task"
select pg_temp.patch('public.notify_assigned_item()', 'if tg_op = ''INSERT'' then',
  E'if tg_op = ''INSERT'' and new.source_workplace_id is not null then\n    insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)\n    select a, ''Request from '' || w.name || '': '' || new.title, ''Sent by '' || p.full_name, ''site_request'', new.id, ''siterequest:'' || new.id || '':'' || a\n      from public.active_property_managers(new.source_workplace_id) a, public.workplaces w, public.profiles p\n     where w.id = new.source_workplace_id and p.id = new.assigned_by\n    on conflict (idempotency_key) do nothing;\n    return new;\n  end if;\n  if tg_op = ''INSERT'' then');

-- The property the caller is checked in at now, if somebody is tagged to receive its requests.
create or replace function public.my_request_site() returns table(workplace_id uuid, name text)
language sql stable security definer set search_path = '' as
$$
  select w.id, w.name
    from (select e.workplace_id, e.event_type from public.attendance_events e
           where e.employee_id = public.current_profile_id() and public.is_ready()
             and e.ist_date = (now() at time zone 'Asia/Kolkata')::date
           order by e.occurred_at desc limit 1) last
    join public.workplaces w on w.id = last.workplace_id and w.kind = 'property'
   where last.event_type = 'check_in' and exists (select 1 from public.active_property_managers(w.id))
$$;
revoke all on function public.my_request_site() from public, anon;
grant execute on function public.my_request_site() to authenticated;

create or replace function public.create_site_request(p_note text) returns public.assigned_items
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  n text := trim(coalesce(p_note, ''));
  site uuid;
  x public.assigned_items;
begin
  if me is null or not public.is_ready() then raise exception 'Sign in first' using errcode = '42501'; end if;
  if length(n) = 0 or length(n) > 1000 then raise exception 'Write 1 to 1000 characters' using errcode = '22023'; end if;
  select workplace_id into site from public.my_request_site();
  if site is null then raise exception 'Check in at a property to send a request' using errcode = '55000'; end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 57));
  if (select count(*) from public.assigned_items where assigned_by = me and source_workplace_id is not null and public.item_is_active(status)) >= 10 then
    raise exception 'You already have 10 requests open' using errcode = '55000';
  end if;
  insert into public.assigned_items(kind, title, details, assignee_id, assigned_by, is_required, follow_up_enabled, source_workplace_id)
  select 'task', left(n, 120), case when length(n) > 120 then n end, a, me, false, false, site
    from public.active_property_managers(site) a limit 1
  returning * into x;
  return x;
end $$;
revoke all on function public.create_site_request(text) from public, anon;
grant execute on function public.create_site_request(text) to authenticated;

-- The requests the caller sent, and those waiting for or held by them.
create or replace function public.site_requests()
returns table(id uuid, box text, title text, details text, status text, created_at timestamptz, completed_at timestamptz,
              site text, requester text, holder text)
language sql stable security definer set search_path = '' as
$$
  select i.id, case when i.assigned_by = public.current_profile_id() then 'sent' else 'received' end,
         i.title, i.details, i.status, i.created_at, i.completed_at, w.name, r.full_name,
         case when i.status <> 'open' then h.full_name end
    from public.assigned_items i
    join public.workplaces w on w.id = i.source_workplace_id
    join public.profiles r on r.id = i.assigned_by
    join public.profiles h on h.id = i.assignee_id
   where public.is_ready() and i.status <> 'cancelled' and (i.assigned_by = public.current_profile_id()
      or i.assignee_id = public.current_profile_id()
      or (i.status = 'open' and exists (select 1 from public.property_managers m
            where m.workplace_id = i.source_workplace_id and m.employee_id = public.current_profile_id())))
   order by public.item_is_active(i.status) desc, i.created_at desc
   limit 60
$$;
revoke all on function public.site_requests() from public, anon;
grant execute on function public.site_requests() to authenticated;

-- Untaken and the assignee is no longer tagged: move it to someone who is.
create or replace function public.pass_on_site_requests() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  update public.assigned_items i set assignee_id = n.id, updated_at = now()
    from (select a as id from public.active_property_managers(old.workplace_id) a limit 1) n
   where i.source_workplace_id = old.workplace_id and i.status = 'open' and i.assignee_id = old.employee_id;
  return old;
end $$;
revoke all on function public.pass_on_site_requests() from public, anon, authenticated;
create trigger property_manager_removed after delete on public.property_managers
  for each row execute function public.pass_on_site_requests();

-- Nobody has taken it after two hours: tell Admin and Super Users, once.
create or replace function public.escalate_site_requests(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer;
begin
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select p.id, 'Not picked up: ' || i.title, 'Request from ' || w.name || ', waiting over 2 hours.', 'site_request_waiting', i.id,
         'siterequest:' || i.id || ':waiting:' || p.id
    from public.assigned_items i
    join public.workplaces w on w.id = i.source_workplace_id
    cross join public.profiles p
   where i.status = 'open' and i.created_at <= p_now - interval '2 hours' and p.role in ('admin', 'super_user') and p.is_active
  on conflict (idempotency_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.escalate_site_requests(timestamptz) from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('arna-site-requests', '*/5 * * * *', 'select public.escalate_site_requests()');
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.property_managers;
  end if;
end $$;
