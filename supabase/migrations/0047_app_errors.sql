-- 0047 Error reporting (launch readiness, 21 Dec 2026): when the web dashboard or the phone app crashes or hits an
-- error nobody caught, the app sends a short report here so the Admin can see it under Audit log > App errors, instead
-- of hearing "it went blank" days later. No outside service and no extra account: the reports stay in this database.
--  * What is kept: which app, its version, the phone or browser type, the screen, the error message and where in the
--    code it happened. Never what someone typed, never passwords, never the page address's query part.
--  * Same error from the same person on the same screen within an hour: one row, counted up (no flood).
--  * Only signed-in apps can report (no database function is open to signed-out callers; tests A3). A crash before
--    sign-in still shows the "Something went wrong" screen, it just is not reported.
--  * Limit: 60 new rows an hour per person.
--  * Kept 30 days, then deleted every night (pg_cron), like the report pictures.
--  * Only the Admin (MFA-verified) can read them. Nobody can edit or delete them by hand.

create table public.app_errors (
  id uuid primary key default gen_random_uuid(),
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  times integer not null default 1 check (times >= 1),
  profile_id uuid references public.profiles(id) on delete set null,
  app text not null check (app in ('web', 'phone')),
  app_version text check (app_version is null or length(app_version) <= 40),
  platform text check (platform is null or length(platform) <= 120),
  screen text check (screen is null or length(screen) <= 200),
  message text not null check (length(message) between 1 and 500),
  stack text check (stack is null or length(stack) <= 4000),
  fingerprint text not null
);
create index app_errors_last_idx on public.app_errors(last_at desc);
create index app_errors_fingerprint_idx on public.app_errors(fingerprint, last_at desc);
alter table public.app_errors enable row level security;
create policy app_errors_select_admin on public.app_errors for select to authenticated using (public.is_admin() and public.can_manage());
revoke insert, update, delete, truncate on public.app_errors from anon, authenticated;

-- Any signed-in user, whatever their role or state: send one error report. Never fails the app:
-- bad or excess input is cut or dropped quietly, and the call returns whether it was kept.
create or replace function public.report_app_error(p_app text, p_message text, p_stack text default null, p_screen text default null,
                                                   p_app_version text default null, p_platform text default null)
returns boolean
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  msg text := left(nullif(trim(coalesce(p_message, '')), ''), 500);
  scr text := left(split_part(split_part(nullif(trim(coalesce(p_screen, '')), ''), '?', 1), '#', 1), 200);
  fp text;
begin
  if me is null or msg is null or p_app is null or p_app not in ('web', 'phone') then return false; end if;
  fp := md5(p_app || '|' || me::text || '|' || coalesce(scr, '') || '|' || msg);
  update public.app_errors set times = times + 1, last_at = now()
   where fingerprint = fp and last_at > now() - interval '1 hour';
  if found then return true; end if;
  if (select count(*) from public.app_errors where profile_id = me and first_at > now() - interval '1 hour') >= 60 then return false; end if;
  insert into public.app_errors(profile_id, app, app_version, platform, screen, message, stack, fingerprint)
  values (me, p_app, left(nullif(trim(coalesce(p_app_version, '')), ''), 40), left(nullif(trim(coalesce(p_platform, '')), ''), 120),
          scr, msg, left(nullif(p_stack, ''), 4000), fp);
  return true;
end $$;
revoke all on function public.report_app_error(text, text, text, text, text, text) from public, anon;
grant execute on function public.report_app_error(text, text, text, text, text, text) to authenticated;

-- Nightly: reports older than 30 days are deleted.
create or replace function public.purge_app_errors() returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer;
begin
  delete from public.app_errors where last_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.purge_app_errors() from public, anon, authenticated;
grant execute on function public.purge_app_errors() to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'arna-app-errors-purge';
    perform cron.schedule('arna-app-errors-purge', '45 20 * * *', 'select public.purge_app_errors()');   -- 02:15 IST every day
  end if;
end $$;
