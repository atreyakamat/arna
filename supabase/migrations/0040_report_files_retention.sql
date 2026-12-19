-- 0040 Report pictures follow the task-photo rule (Atreya, 19 Dec): at most 6 MB each, deleted 30 days after they were
-- added, and a backup reminder to every active Admin and Super User from day 24 (6 days before deletion), once a day.
-- The written report itself is kept; only its files go. An expired file disappears from every screen at once; the
-- nightly purge (edge function purge-photos, called by run_photo_purge) then deletes the stored file and its row.

alter table public.report_attachments add column expires_at timestamptz;
update public.report_attachments set expires_at = created_at + interval '30 days';
alter table public.report_attachments
  alter column expires_at set not null,
  alter column expires_at set default now() + interval '30 days',
  drop constraint if exists report_attachments_size_bytes_check,
  add constraint report_attachments_size_bytes_check check (size_bytes > 0 and size_bytes <= 6291456) not valid;
create index report_attachments_expiry_idx on public.report_attachments(expires_at);

-- expired files are invisible to everyone
drop policy report_attachments_select on public.report_attachments;
create policy report_attachments_select on public.report_attachments for select to authenticated using (
  expires_at > now() and exists (select 1 from public.daily_reports r where r.id = report_id
           and (public.can_manage() or (r.employee_id = public.current_profile_id() and public.is_ready()))));

create or replace function public.can_open_report_file(p_path text) returns boolean
language sql stable security definer set search_path = '' as
$$
  select public.current_profile_id() is not null and public.is_ready() and exists (
    select 1 from public.report_attachments a join public.daily_reports r on r.id = a.report_id
     where a.storage_path = p_path and a.expires_at > now() and (public.can_manage() or r.employee_id = public.current_profile_id()));
$$;
revoke all on function public.can_open_report_file(text) from public, anon;
grant execute on function public.can_open_report_file(text) to authenticated;

-- Same as 0038, with the 6 MB limit.
create or replace function public.register_report_file(p_report uuid, p_path text, p_name text, p_size integer, p_type text)
returns public.report_attachments
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  r public.daily_reports;
  a public.report_attachments;
  ext text;
  want text;
  nm text := left(btrim(regexp_replace(regexp_replace(regexp_replace(coalesce(p_name, ''), '^.*[/\\]', ''), '[[:cntrl:]]', '', 'g'), '^\.+', '')), 100);
begin
  if me is null or not public.is_ready() then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into r from public.daily_reports where id = p_report;
  if not found then raise exception 'No such report' using errcode = 'P0002'; end if;
  if r.employee_id <> me then raise exception 'Not your report' using errcode = '42501'; end if;
  if r.report_date <> (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Only today''s report can be changed' using errcode = '55000';
  end if;
  if p_size is null or p_size < 1 or p_size > 6291456 then raise exception 'A file must be between 1 byte and 6 MB' using errcode = '22023'; end if;
  want := case lower(coalesce(p_type, '')) when 'image/jpeg' then 'jpg' when 'image/jpg' then 'jpg' when 'image/png' then 'png' when 'application/pdf' then 'pdf' end;
  ext := lower(substring(coalesce(p_path, '') from '\.([a-z]+)$'));
  if want is null or ext is distinct from want then raise exception 'Only JPG, PNG or PDF files' using errcode = '22023'; end if;
  if p_path !~ ('^' || p_report::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|pdf)$') then
    raise exception 'The file is not stored in this report''s folder' using errcode = '22023';
  end if;
  if (select count(*) from public.report_attachments where report_id = p_report) >= 5 then
    raise exception 'At most 5 files per report' using errcode = '55000';
  end if;
  if nm = '' then nm := 'attachment.' || want; end if;
  insert into public.report_attachments(report_id, storage_path, original_filename, mime_type, size_bytes)
  values (p_report, p_path, nm, case want when 'jpg' then 'image/jpeg' when 'png' then 'image/png' else 'application/pdf' end, p_size)
  returning * into a;
  return a;
end $$;
revoke all on function public.register_report_file(uuid, text, text, integer, text) from public, anon;
grant execute on function public.register_report_file(uuid, text, text, integer, text) to authenticated;

-- ---- trusted jobs (service role only), same shape as the task-photo purge ----
create or replace function public.expired_report_files() returns table(path text)
language sql stable security definer set search_path = '' as
$$ select a.storage_path from public.report_attachments a where a.expires_at <= now() order by a.expires_at limit 500; $$;
revoke all on function public.expired_report_files() from public, anon, authenticated;
grant execute on function public.expired_report_files() to service_role;

create or replace function public.forget_report_files(p_paths text[]) returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer;
begin
  delete from public.report_attachments where storage_path = any(p_paths) and expires_at <= now();   -- only ever expired rows
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.forget_report_files(text[]) from public, anon, authenticated;
grant execute on function public.forget_report_files(text[]) to service_role;

-- From day 24: one reminder a day to every active Admin and Super User, until the pictures are gone.
create or replace function public.notify_report_file_backup() returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  cnt integer; first_day date; last_day date; n integer;
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select count(*), min((expires_at at time zone 'Asia/Kolkata')::date), max((expires_at at time zone 'Asia/Kolkata')::date)
    into cnt, first_day, last_day
    from public.report_attachments
   where expires_at > now() and expires_at <= now() + interval '6 days';
  if cnt = 0 then
    return 0;
  end if;
  with ins as (
    insert into public.notifications(recipient_id, title, body, kind, flagged, idempotency_key)
    select p.id, 'Back up report pictures before ' || to_char(first_day, 'DD Mon'),
           cnt || ' report picture' || case when cnt = 1 then '' else 's' end || ' will be deleted '
             || case when first_day = last_day then 'on ' || to_char(first_day, 'DD Mon YYYY')
                     else 'between ' || to_char(first_day, 'DD Mon') || ' and ' || to_char(last_day, 'DD Mon YYYY') end
             || '. Open Reports, then Written reports, and save the ones you need to keep.',
           'photo_backup', true,
           'reportbackup:' || to_char(today, 'YYYY-MM-DD') || ':' || p.id
      from public.profiles p where p.role in ('admin', 'super_user') and p.is_active
    on conflict (idempotency_key) do nothing
    returning 1)
  select count(*) into n from ins;
  return n;
end $$;
revoke all on function public.notify_report_file_backup() from public, anon, authenticated;
grant execute on function public.notify_report_file_backup() to service_role;

-- The 02:00 IST job now reminds about both kinds of files; the edge function purges both buckets.
create or replace function public.run_photo_purge() returns void
language plpgsql security definer set search_path = '' as
$$
declare base text := (select value from public.app_config where key = 'functions_url');
begin
  perform public.check_photo_storage();
  perform public.notify_photo_backup();
  perform public.notify_report_file_backup();
  if base is null then raise warning 'photo purge skipped: app_config functions_url is not set'; return; end if;
  if exists (select 1 from pg_namespace where nspname = 'net') then
    perform net.http_post(url := base || '/purge-photos', body := '{}'::jsonb, headers := '{"Content-Type":"application/json"}'::jsonb);
  end if;
end $$;
revoke all on function public.run_photo_purge() from public, anon, authenticated;

-- bucket limit to match
do $$
begin
  if to_regclass('storage.buckets') is not null then
    update storage.buckets set file_size_limit = 6291456 where id = 'report-files';
  end if;
end $$;
