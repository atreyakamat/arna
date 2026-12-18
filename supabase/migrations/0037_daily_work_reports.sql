-- 0037 SOW 6.1: the employee's daily work report with private attachments.
--  * One report per employee per day (IST). The employee writes it (work done, issues, remarks) and can edit it until the day ends.
--  * Up to 5 files, 10 MB each, JPG, PNG or PDF, in the private bucket `report-files` under <report id>/<uuid>.<jpg|png|pdf>.
--  * The employee sees their own reports; Admin and Super User see all. Files open only through a permission-checked link.
--  * Reports are kept (no automatic deletion): they are records, unlike task photos.
-- Uses the tables from 0001 (daily_reports, report_attachments); they had RLS on and no policy, so nothing could touch them.

alter table public.daily_reports
  add column updated_at timestamptz not null default now(),
  add constraint daily_reports_summary_len check (length(trim(work_summary)) between 1 and 2000),
  add constraint daily_reports_issues_len check (issues_blockers is null or length(issues_blockers) <= 1000),
  add constraint daily_reports_remarks_len check (remarks is null or length(remarks) <= 1000);
alter table public.report_attachments
  add constraint report_attachments_name_len check (length(original_filename) between 1 and 100);
create index if not exists daily_reports_date_idx on public.daily_reports(report_date);
create index if not exists report_attachments_report_idx on public.report_attachments(report_id);

create policy daily_reports_select on public.daily_reports for select to authenticated using (
  public.can_manage() or (employee_id = public.current_profile_id() and public.is_ready()));
create policy report_attachments_select on public.report_attachments for select to authenticated using (
  exists (select 1 from public.daily_reports r where r.id = report_id
           and (public.can_manage() or (r.employee_id = public.current_profile_id() and public.is_ready()))));
revoke insert, update, delete, truncate on public.daily_reports, public.report_attachments from anon, authenticated;

-- The employee's own report for today: created the first time, edited after that.
create or replace function public.submit_daily_report(p_work text, p_issues text, p_remarks text)
returns public.daily_reports
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  w text := nullif(trim(coalesce(p_work, '')), '');
  i text := nullif(trim(coalesce(p_issues, '')), '');
  rm text := nullif(trim(coalesce(p_remarks, '')), '');
  r public.daily_reports;
begin
  if me is null or not public.is_ready() then raise exception 'Not signed in' using errcode = '42501'; end if;
  if (select role from public.profiles where id = me) <> 'employee' then
    raise exception 'Only employees write a daily report' using errcode = '42501';
  end if;
  if w is null or length(w) > 2000 then raise exception 'Say what you got done today (up to 2000 characters)' using errcode = '22023'; end if;
  if (i is not null and length(i) > 1000) or (rm is not null and length(rm) > 1000) then
    raise exception 'Keep issues and remarks under 1000 characters' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(me::text, 7));
  insert into public.daily_reports(employee_id, report_date, work_summary, issues_blockers, remarks)
  values (me, today, w, i, rm)
  on conflict (employee_id, report_date)
  do update set work_summary = excluded.work_summary, issues_blockers = excluded.issues_blockers, remarks = excluded.remarks, updated_at = now()
  returning * into r;
  return r;
end $$;

-- Who may put a file in a report folder, or take one out: the owner, for today's report only.
create or replace function public.can_use_report_folder(p_path text) returns boolean
language plpgsql stable security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  r public.daily_reports;
begin
  if me is null or not public.is_ready() or p_path is null then return false; end if;
  if p_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|pdf)$' then return false; end if;
  select * into r from public.daily_reports where id = split_part(p_path, '/', 1)::uuid;
  return found and r.employee_id = me and r.report_date = (now() at time zone 'Asia/Kolkata')::date;
end $$;
revoke all on function public.can_use_report_folder(text) from public, anon;
grant execute on function public.can_use_report_folder(text) to authenticated;

create or replace function public.can_open_report_file(p_path text) returns boolean
language sql stable security definer set search_path = '' as
$$
  select public.current_profile_id() is not null and public.is_ready() and exists (
    select 1 from public.report_attachments a join public.daily_reports r on r.id = a.report_id
     where a.storage_path = p_path and (public.can_manage() or r.employee_id = public.current_profile_id()));
$$;
revoke all on function public.can_open_report_file(text) from public, anon;
grant execute on function public.can_open_report_file(text) to authenticated;

-- Register an uploaded file (after it is in Storage).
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
  if p_size is null or p_size < 1 or p_size > 10485760 then raise exception 'A file must be between 1 byte and 10 MB' using errcode = '22023'; end if;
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

-- Take a file off today's report (the caller then deletes the stored file).
create or replace function public.remove_report_file(p_file uuid) returns text
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  a public.report_attachments;
  r public.daily_reports;
begin
  if me is null or not public.is_ready() then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into a from public.report_attachments where id = p_file;
  if not found then raise exception 'File not found' using errcode = 'P0002'; end if;
  select * into r from public.daily_reports where id = a.report_id;
  if r.employee_id <> me then raise exception 'File not found' using errcode = 'P0002'; end if;
  if r.report_date <> (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Only today''s report can be changed' using errcode = '55000';
  end if;
  delete from public.report_attachments where id = p_file;
  return a.storage_path;
end $$;

revoke all on function public.submit_daily_report(text, text, text), public.register_report_file(uuid, text, text, integer, text),
  public.remove_report_file(uuid) from public, anon;
grant execute on function public.submit_daily_report(text, text, text), public.register_report_file(uuid, text, text, integer, text),
  public.remove_report_file(uuid) to authenticated;

-- ---- Storage bucket and its policies (only where Supabase Storage exists) ----
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
    values ('report-files', 'report-files', false, 10485760, array['image/jpeg', 'image/png', 'application/pdf'])
    on conflict (id) do update set public = false, file_size_limit = 10485760, allowed_mime_types = array['image/jpeg', 'image/png', 'application/pdf'];
    drop policy if exists report_files_upload on storage.objects;
    drop policy if exists report_files_open on storage.objects;
    drop policy if exists report_files_remove on storage.objects;
    create policy report_files_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'report-files' and public.can_use_report_folder(name));
    create policy report_files_open on storage.objects for select to authenticated
      using (bucket_id = 'report-files' and public.can_open_report_file(name));
    create policy report_files_remove on storage.objects for delete to authenticated
      using (bucket_id = 'report-files' and public.can_use_report_folder(name));
  end if;
end $$;
