-- 0014: management is told about every check-in and check-out; exceptions are flagged, not approved.
-- Decision 17 Dec 2026 (owner): location exceptions (outside the area / no GPS), late arrivals and early
-- check-outs count as attendance. The employee's reason is recorded and the record is flagged for
-- management and the client to see. Nobody approves them. Correction requests still need approval because
-- they change a recorded time.
--
-- Flow: attendance_events insert -> one notifications row per active Admin/Super User (in-app list).
-- checkout_exceptions insert (same transaction, right after the event) -> those rows become "left early".
-- Phone push: the Edge Function push-dispatch claims unsent rows (claim_push_batch, service role only) and
-- sends them through Expo to the tokens in push_tokens.

alter table public.notifications
  add column kind text not null default 'general',
  add column entity_id uuid,
  add column flagged boolean not null default false;
create index notifications_recipient_idx on public.notifications(recipient_id, created_at desc);
create index notifications_unsent_idx on public.notifications(created_at) where sent_at is null;
create index notifications_entity_idx on public.notifications(entity_id);

create policy notifications_select_own on public.notifications for select to authenticated
  using (recipient_id = public.current_profile_id() and public.is_ready());

create table public.push_tokens (
  token text primary key check (token ~ '^ExponentPushToken\[[A-Za-z0-9_-]{10,100}\]$'),
  profile_id uuid not null references public.profiles(id),
  platform text not null check (platform in ('android', 'ios')),
  updated_at timestamptz not null default now()
);
create index push_tokens_profile_idx on public.push_tokens(profile_id);
alter table public.push_tokens enable row level security; -- no policies: only the functions below touch it

-- ---------- notification text ----------
create or replace function public.notify_attendance() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare
  who text;
  place text;
  t text := to_char(new.occurred_at at time zone 'Asia/Kolkata', 'HH24:MI');
  verb text := case when new.event_type = 'check_in' then 'checked in' else 'checked out' end;
  flag text := null;
  body text;
begin
  if new.verification = 'manual_correction' then return new; end if; -- corrections are announced by their approval
  select full_name into who from public.profiles where id = new.employee_id;
  select name into place from public.workplaces where id = new.workplace_id;
  if new.verification = 'outside_geofence' then
    flag := format('Outside work area (%s m)', round(coalesce(new.distance_from_workplace_m, 0)));
  elsif new.verification in ('unverified_gps_unavailable', 'permission_denied') then
    flag := 'Location not confirmed';
  end if;
  if new.is_late then
    flag := concat_ws(' · ', format('Late (shift %s)', left(new.shift_start::text, 5)), flag);
  end if;
  body := concat_ws(' · ', t, place, flag);
  if new.exception_reason is not null and new.verification <> 'verified' then
    body := body || ' · “' || left(new.exception_reason, 200) || '”';
  end if;

  insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, payload, idempotency_key)
  select p.id, coalesce(who, 'Employee') || ' ' || verb, body, 'attendance', new.id, flag is not null,
         jsonb_build_object('employee_id', new.employee_id, 'event_type', new.event_type, 'verification', new.verification,
                            'is_late', new.is_late, 'ist_date', new.ist_date),
         'attendance:' || new.id || ':' || p.id
    from public.profiles p
   where p.role in ('admin', 'super_user') and p.is_active and p.id <> new.employee_id
  on conflict (idempotency_key) do nothing;
  return new;
end $$;

create or replace function public.notify_early_checkout() returns trigger
language plpgsql security definer set search_path = '' as
$$
declare
  who text;
  items text;
begin
  select full_name into who from public.profiles where id = new.employee_id;
  select string_agg(x ->> 'title', ', ') into items from jsonb_array_elements(new.blocked_items) x;
  update public.notifications
     set title = coalesce(who, 'Employee') || ' left early',
         body = body || ' · Not done: ' || coalesce(items, '-') || ' · “' || left(new.reason, 200) || '”',
         flagged = true,
         kind = 'attendance_early'
   where entity_id = new.attendance_event_id and kind = 'attendance';
  return new;
end $$;

create trigger attendance_events_notify after insert on public.attendance_events
  for each row execute function public.notify_attendance();
create trigger checkout_exceptions_notify after insert on public.checkout_exceptions
  for each row execute function public.notify_early_checkout();
revoke all on function public.notify_attendance(), public.notify_early_checkout() from public, anon, authenticated;

-- ---------- API ----------
-- Mark own notifications read: a list of ids, or all of them when p_ids is null. Returns how many changed.
create or replace function public.mark_notifications_read(p_ids uuid[])
returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer;
begin
  if not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_ids is not null and cardinality(p_ids) > 500 then raise exception 'Too many at once' using errcode = '22023'; end if;
  update public.notifications set read_at = now()
   where recipient_id = public.current_profile_id() and read_at is null
     and (p_ids is null or id = any(p_ids));
  get diagnostics n = row_count;
  return n;
end $$;

-- Save this phone's Expo push token for the signed-in person (re-registering moves it to them).
create or replace function public.register_push_token(p_token text, p_platform text)
returns void
language plpgsql security definer set search_path = '' as
$$
begin
  if not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if p_token is null or p_token !~ '^ExponentPushToken\[[A-Za-z0-9_-]{10,100}\]$' then
    raise exception 'Invalid push token' using errcode = '22023';
  end if;
  if p_platform not in ('android', 'ios') then raise exception 'Invalid platform' using errcode = '22023'; end if;
  insert into public.push_tokens(token, profile_id, platform) values (p_token, public.current_profile_id(), p_platform)
  on conflict (token) do update set profile_id = excluded.profile_id, platform = excluded.platform, updated_at = now();
end $$;

-- Forget this phone's token at sign-out (only your own).
create or replace function public.unregister_push_token(p_token text)
returns void
language sql security definer set search_path = '' as
$$ delete from public.push_tokens where token = p_token and profile_id = public.current_profile_id() $$;

-- Service role only (Edge Function): claim up to 100 unsent notifications from the last hour, with their tokens.
-- Claiming sets sent_at first, so two dispatchers running at once never send the same row twice.
create or replace function public.claim_push_batch()
returns table(notification_id uuid, title text, body text, kind text, entity_id uuid, tokens text[])
language plpgsql security definer set search_path = '' as
$$
begin
  return query
  with claimed as (
    update public.notifications n set sent_at = now()
     where n.id in (select id from public.notifications
                     where sent_at is null and created_at > now() - interval '1 hour'
                     order by created_at limit 100 for update skip locked)
    returning n.id, n.recipient_id, n.title, n.body, n.kind, n.entity_id
  )
  select c.id, c.title, c.body, c.kind, c.entity_id,
         coalesce(array_agg(t.token) filter (where t.token is not null), '{}')
    from claimed c left join public.push_tokens t on t.profile_id = c.recipient_id
   group by c.id, c.title, c.body, c.kind, c.entity_id;
end $$;

create or replace function public.drop_push_tokens(p_tokens text[])
returns void
language sql security definer set search_path = '' as
$$ delete from public.push_tokens where token = any(p_tokens) $$;

revoke all on function public.mark_notifications_read(uuid[]), public.register_push_token(text, text),
  public.unregister_push_token(text), public.claim_push_batch(), public.drop_push_tokens(text[]) from public, anon;
grant execute on function public.mark_notifications_read(uuid[]), public.register_push_token(text, text),
  public.unregister_push_token(text) to authenticated;
revoke all on function public.claim_push_batch(), public.drop_push_tokens(text[]) from authenticated;
grant execute on function public.claim_push_batch(), public.drop_push_tokens(text[]) to service_role;
