-- 0027 Password reset by approval (Admin only).
--  * Anyone who forgot their password asks from the sign-in screen with their phone number. The screen always answers the
--    same way, so it never reveals whether a number exists.
--  * The request goes to the Admin only. The Admin generates a new one-time code (Edge Function admin-user-ops) and hands it
--    to the person. Super Users cannot reset passwords. Only the password changes: the profile (and so attendance, tasks,
--    leave and every other record) stays exactly as it was.
--  * One open request per person; at most 5 requests per person per calendar month (IST).

create table public.password_reset_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  status text not null default 'pending' check (status in ('pending', 'done', 'dismissed')),
  requested_at timestamptz not null default now(),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz
);
create unique index password_reset_one_open on public.password_reset_requests(employee_id) where status = 'pending';
create index password_reset_status_idx on public.password_reset_requests(status, requested_at desc);
alter table public.password_reset_requests enable row level security;
create policy password_reset_select_admin on public.password_reset_requests for select to authenticated using (public.is_admin());
revoke truncate on public.password_reset_requests from anon, authenticated;

-- Called only by the request-password-reset Edge Function (service role). Never reachable by clients.
create or replace function public.create_password_reset_request(p_phone text) returns boolean
language plpgsql security definer set search_path = '' as
$$
declare
  p public.profiles;
  month_start timestamptz := ((date_trunc('month', now() at time zone 'Asia/Kolkata')) at time zone 'Asia/Kolkata');
begin
  select * into p from public.profiles where phone_e164 = p_phone and is_active;
  if not found then return false; end if;
  if (select count(*) from public.password_reset_requests where employee_id = p.id and requested_at >= month_start) >= 5 then
    return false;
  end if;
  insert into public.password_reset_requests(employee_id) values (p.id) on conflict do nothing;
  if not found then return true; end if; -- already waiting: nothing more to do
  insert into public.notifications(recipient_id, title, body, kind, entity_id, flagged, idempotency_key)
  select a.id, p.full_name || ' forgot their password', 'Open Requests to give them a new code.', 'password_reset_request', p.id, true,
         'pwreset:' || p.id || ':' || to_char(now(), 'YYYYMMDDHH24MISS') || ':' || a.id
    from public.profiles a where a.role = 'admin' and a.is_active
  on conflict (idempotency_key) do nothing;
  return true;
end $$;
revoke all on function public.create_password_reset_request(text) from public, anon, authenticated;
grant execute on function public.create_password_reset_request(text) to service_role;

-- Admin: close a request without resetting (for example the person remembered).
create or replace function public.dismiss_password_reset(p_id uuid) returns public.password_reset_requests
language plpgsql security definer set search_path = '' as
$$
declare r public.password_reset_requests;
begin
  if not public.is_admin() then raise exception 'Only the Admin can do this' using errcode = '42501'; end if;
  update public.password_reset_requests set status = 'dismissed', decided_by = public.current_profile_id(), decided_at = now()
   where id = p_id and status = 'pending' returning * into r;
  if not found then raise exception 'Nothing pending with that id' using errcode = 'P0002'; end if;
  return r;
end $$;
revoke all on function public.dismiss_password_reset(uuid) from public, anon;
grant execute on function public.dismiss_password_reset(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'password_reset_requests') then
    alter publication supabase_realtime add table public.password_reset_requests;
  end if;
end $$;
