-- 0026 Push: every push uses the 'attendance' Android channel. That channel exists in every installed build (it is also the
-- app's default channel); the separate 'reminders' channel only exists in newer builds, and a push to a channel the phone
-- does not have can be dropped silently.

create or replace function public.dispatch_pending_push() returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  b record;
  msgs jsonb := '[]'::jsonb;
  n integer := 0;
begin
  for b in select * from public.claim_push_batch() loop
    n := n + 1;
    if b.tokens is not null and cardinality(b.tokens) > 0 then
      msgs := msgs || (select coalesce(jsonb_agg(jsonb_build_object(
                'to', tk, 'title', b.title, 'body', b.body, 'sound', 'default', 'priority', 'high',
                'channelId', 'attendance',
                'data', jsonb_build_object('kind', b.kind, 'entityId', b.entity_id))), '[]'::jsonb)
                from unnest(b.tokens) tk);
    end if;
  end loop;
  if jsonb_array_length(msgs) > 0 and exists (select 1 from pg_namespace where nspname = 'net') then
    begin
      perform net.http_post(url := 'https://exp.host/--/api/v2/push/send', body := msgs,
                            headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb);
    exception when others then
      raise warning 'push dispatch failed: %', sqlerrm; -- the in-app list still has every notification
    end;
  end if;
  return n;
end $$;
revoke all on function public.dispatch_pending_push() from public, anon, authenticated;
