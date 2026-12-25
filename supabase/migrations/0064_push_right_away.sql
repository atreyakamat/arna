-- 0064 (owner, 25 Dec 2026): phone pushes leave the moment something happens, and a failed send is tried again.
--
-- Before: a notification waited in the list until the once-a-minute job (arna-push) picked it up. Jobs that run on the
-- minute (no check-in, overdue, monthly) always just missed it and waited the full 60 seconds. The answer from Expo was
-- never read, so a refused or failed send was lost and phones that had removed the app stayed on the list.
-- Now: the transaction that creates a notification also hands it to Expo when it commits. The minute job stays as the
-- fallback, and still releases what the work-hours rule (0028, 0055) held back. That rule is unchanged.
-- (0063 is taken by the open pull request for monthly tasks; the two do not depend on each other.)

-- One row per notification and phone. The unique key is the guard against sending the same thing twice.
create table public.push_sends (
  id bigint generated always as identity primary key,
  notification_id uuid not null references public.notifications(id) on delete cascade,
  token text not null,
  state text not null default 'queued' check (state in ('queued', 'sending', 'accepted', 'checking', 'done', 'failed')),
  attempts smallint not null default 0,
  request_id bigint,        -- the pg_net request it went out in...
  position smallint,        -- ...and its place there: Expo answers in the same order
  ticket text,              -- Expo's receipt number
  next_at timestamptz not null default now(),
  note text,
  created_at timestamptz not null default now(),
  unique (notification_id, token)
);
create index push_sends_open_idx on public.push_sends (state, next_at) where state in ('queued', 'sending', 'accepted', 'checking');
create index push_sends_created_idx on public.push_sends (created_at);
alter table public.push_sends enable row level security; -- no policies: only the functions below touch it
revoke all on public.push_sends from public, anon, authenticated;

-- Sends what is queued, 100 messages to a request (Expo's limit).
create or replace function public.post_push_queue() returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  ids bigint[];
  msgs jsonb;
  req bigint;
  total integer := 0;
begin
  if to_regnamespace('net') is null then return 0; end if; -- plain Postgres (local tests)
  -- the person signed out, or someone else signed in on that phone: it is no longer theirs to receive
  update public.push_sends s set state = 'failed', note = 'phone signed out'
    from public.notifications n
   where s.state = 'queued' and s.next_at <= now() and n.id = s.notification_id
     and not exists (select 1 from public.push_tokens t where t.token = s.token and t.profile_id = n.recipient_id);
  for round in 1 .. 20 loop
    select array_agg(q.id order by q.id) into ids
      from (select s.id from public.push_sends s where s.state = 'queued' and s.next_at <= now()
             order by s.id limit 100 for update skip locked) q;
    exit when ids is null;
    -- 'tag': if a retry ever repeats a message, the phone replaces the first copy instead of showing two
    select jsonb_agg(jsonb_build_object(
             'to', s.token, 'title', n.title, 'body', n.body, 'sound', 'default', 'priority', 'high',
             'channelId', 'attendance', 'tag', n.id,
             'data', jsonb_build_object('kind', n.kind, 'entityId', n.entity_id)) order by s.id)
      into msgs
      from public.push_sends s join public.notifications n on n.id = s.notification_id
     where s.id = any(ids);
    begin
      req := net.http_post(url := 'https://exp.host/--/api/v2/push/send', body := msgs,
                           headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
                           timeout_milliseconds := 15000);
      update public.push_sends s
         set state = 'sending', attempts = s.attempts + 1, request_id = req, position = o.ord - 1, next_at = now() + interval '3 minutes'
        from unnest(ids) with ordinality o(id, ord) where s.id = o.id;
      total := total + cardinality(ids);
    exception when others then
      raise warning 'push send failed: %', sqlerrm; -- the in-app list still has every notification
      perform public.retry_push(ids, sqlerrm);
    end;
  end loop;
  return total;
end $$;

-- Puts sends back in the queue: after 1, 2, 4 and 8 minutes, then gives up.
create or replace function public.retry_push(p_ids bigint[], p_note text) returns void
language sql security definer set search_path = '' as
$$
  update public.push_sends s
     set state = case when s.attempts >= 5 then 'failed' else 'queued' end,
         -- a send that never left (the queue itself refused it) is counted here; a sent one was counted when it left
         attempts = s.attempts + case when s.state = 'queued' then 1 else 0 end,
         next_at = now() + interval '1 minute' * power(2, greatest(s.attempts, 1) - 1),
         note = left(p_note, 300), request_id = null, position = null
   where s.id = any(p_ids);
$$;

-- Claims everything that may be pushed now and sends it. Returns how many notifications were claimed.
create or replace function public.dispatch_pending_push() returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  n integer := 0;
  got integer;
begin
  for round in 1 .. 20 loop
    with batch as materialized (select * from public.claim_push_batch()),
         put as (insert into public.push_sends (notification_id, token)
                 select b.notification_id, tk from batch b cross join lateral unnest(b.tokens) tk
                 on conflict (notification_id, token) do nothing)
    select count(*) into got from batch;
    n := n + got;
    exit when got < 100; -- claim_push_batch takes 100 at a time
  end loop;
  perform public.post_push_queue();
  return n;
end $$;

-- Reads Expo's answers: retries what failed for a passing reason, forgets phones that removed the app, and asks for the
-- delivery receipts 15 minutes later (as Expo advises), because a removed app often only shows up there.
create or replace function public.settle_push() returns void
language plpgsql security definer set search_path = '' as
$$
declare
  r record;
  answer jsonb;
  ids bigint[];
  req bigint;
begin
  if to_regnamespace('net') is null then return; end if;
  if not pg_try_advisory_xact_lock(hashtext('arna.settle_push')) then return; end if; -- the last run is still busy
  delete from public.push_sends where created_at < now() - interval '7 days';

  -- 1. answers that have arrived
  for r in select s.request_id, s.state, h.status_code, h.content::text as content, coalesce(h.error_msg, 'HTTP ' || h.status_code) as problem,
                  array_agg(s.id) as ids
             from public.push_sends s join net._http_response h on h.id = s.request_id
            where s.state in ('sending', 'checking')
            group by s.request_id, s.state, h.status_code, h.content::text, h.error_msg loop
    begin
      answer := case when r.status_code = 200 then r.content::jsonb -> 'data' end;
    exception when others then answer := null; -- not JSON
    end;
    if r.state = 'sending' then
      if jsonb_typeof(answer) = 'array' then
        update public.push_sends s
           set state = case when answer -> s.position ->> 'status' = 'ok' then 'accepted' else 'failed' end,
               ticket = answer -> s.position ->> 'id',
               next_at = now() + interval '15 minutes',
               note = coalesce(answer -> s.position -> 'details' ->> 'error', left(answer -> s.position ->> 'message', 300))
         where s.id = any(r.ids);
        select array_agg(s.id) into ids from public.push_sends s
         where s.id = any(r.ids) and s.state = 'failed' and (s.note is null or s.note = 'MessageRateExceeded');
        if ids is not null then
          update public.push_sends set state = 'sending' where id = any(ids);
          perform public.retry_push(ids, 'Expo is busy');
        end if;
      elsif r.status_code between 400 and 499 and r.status_code not in (408, 429) then
        update public.push_sends set state = 'failed', note = r.problem where id = any(r.ids); -- the same request would be refused again
      else
        perform public.retry_push(r.ids, coalesce(r.problem, 'no usable answer'));
      end if;
    elsif jsonb_typeof(answer) = 'object' then
      update public.push_sends s
         set state = case when answer -> s.ticket ->> 'status' = 'error' then 'failed' else 'done' end,
             note = coalesce(answer -> s.ticket -> 'details' ->> 'error', left(answer -> s.ticket ->> 'message', 300))
       where s.id = any(r.ids);
    else -- the receipts could not be read: ask again later, while Expo still has them
      update public.push_sends set state = case when created_at > now() - interval '20 hours' then 'accepted' else 'done' end,
             next_at = now() + interval '15 minutes', request_id = null where id = any(r.ids);
    end if;
    -- a phone that signed in again since then keeps its place
    delete from public.push_tokens t using public.push_sends s
     where s.id = any(r.ids) and s.state = 'failed' and s.note = 'DeviceNotRegistered' and t.token = s.token and t.updated_at < s.created_at;
  end loop;

  -- 2. no answer at all after 3 minutes
  select array_agg(id) into ids from public.push_sends where state = 'sending' and next_at <= now();
  if ids is not null then perform public.retry_push(ids, 'no answer'); end if;
  update public.push_sends set state = case when created_at > now() - interval '20 hours' then 'accepted' else 'done' end,
         next_at = now() + interval '15 minutes', request_id = null
   where state = 'checking' and next_at <= now();

  -- 3. receipts that are due
  select array_agg(q.id) into ids from (select id from public.push_sends where state = 'accepted' and next_at <= now() order by id limit 1000) q;
  if ids is not null then
    begin
      req := net.http_post(url := 'https://exp.host/--/api/v2/push/getReceipts',
                           body := jsonb_build_object('ids', (select jsonb_agg(s.ticket) from public.push_sends s where s.id = any(ids))),
                           headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb,
                           timeout_milliseconds := 15000);
      update public.push_sends set state = 'checking', request_id = req, next_at = now() + interval '3 minutes' where id = any(ids);
    exception when others then raise warning 'push receipts failed: %', sqlerrm;
    end;
  end if;
end $$;

-- Runs when the transaction commits, so it sends the final words (a check-out notice is rewritten to "left early" later in
-- the same transaction) and nothing for work that was undone. It must never stop the check-in or task that caused it.
create or replace function public.push_on_notify() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if exists (select 1 from public.notifications n join public.profiles p on p.id = n.recipient_id
              where n.id = new.id and n.sent_at is null
                and (p.role in ('admin', 'super_user') or public.in_work_window(n.recipient_id, now()))) then
    perform public.dispatch_pending_push();
  end if;
  return null;
exception when others then
  raise warning 'push right away failed: %', sqlerrm; -- the minute job sends it
  return null;
end $$;
create constraint trigger notifications_push after insert on public.notifications
  deferrable initially deferred for each row execute function public.push_on_notify();

revoke all on function public.post_push_queue(), public.retry_push(bigint[], text), public.dispatch_pending_push(),
  public.settle_push(), public.push_on_notify() from public, anon, authenticated;
grant execute on function public.dispatch_pending_push() to service_role; -- the push-dispatch Edge Function

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('arna-push-answers', '* * * * *', 'select public.settle_push()');
  end if;
end $$;
