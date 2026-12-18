-- 0031 Photos on one-time tasks (private bucket, 6 MB each, at most 5 per task, removed automatically after 30 days).
-- The file lives in Storage bucket `task-photos` under <task id>/<uuid>.<jpg|png|webp>; this table is the register of live photos.
-- Who may upload or open a file is decided here (can_use_item_folder / can_open_photo), and the same rules guard Storage itself.
-- Expired photos vanish from every screen the moment they expire; the daily purge then deletes the files (edge function purge-photos)
-- and the rows. Admins get a warning when photo space is filling up.

create table public.app_config (
  key text primary key,
  value text not null
);
alter table public.app_config enable row level security;   -- no policies: only trusted server code reads it
revoke all on public.app_config from anon, authenticated;
insert into public.app_config(key, value) values
  ('photo_storage_limit_bytes', '1073741824')                 -- 1 GB: the Supabase free plan's file storage
on conflict (key) do nothing;

create table public.task_photos (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.assigned_items(id) on delete cascade,
  uploader_id uuid not null references public.profiles(id),
  path text not null unique,
  size_bytes integer not null check (size_bytes between 1 and 6291456),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days'
);
create index task_photos_item_idx on public.task_photos(item_id, created_at);
create index task_photos_expiry_idx on public.task_photos(expires_at);
alter table public.task_photos enable row level security;
create policy task_photos_select on public.task_photos for select to authenticated using (
  expires_at > now() and (
    public.can_manage()
    or exists (select 1 from public.assigned_items i where i.id = item_id and i.assignee_id = public.current_profile_id() and public.is_ready())
  )
);
revoke insert, update, delete, truncate on public.task_photos from anon, authenticated;

-- ---- access rules (also used by the Storage policies) ----
create or replace function public.can_use_item_folder(p_path text) returns boolean
language plpgsql stable security definer set search_path = '' as
$$
declare
  it public.assigned_items;
  me uuid := public.current_profile_id();
begin
  if me is null or not public.is_ready() or p_path is null then return false; end if;
  if p_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$' then return false; end if;
  select * into it from public.assigned_items where id = split_part(p_path, '/', 1)::uuid;
  if not found or it.status <> 'open' then return false; end if;
  return public.can_manage() or it.assignee_id = me;
end $$;
revoke all on function public.can_use_item_folder(text) from public, anon;
grant execute on function public.can_use_item_folder(text) to authenticated;

create or replace function public.can_open_photo(p_path text) returns boolean
language sql stable security definer set search_path = '' as
$$
  select public.current_profile_id() is not null and public.is_ready() and exists (
    select 1 from public.task_photos p join public.assigned_items i on i.id = p.item_id
     where p.path = p_path and p.expires_at > now()
       and (public.can_manage() or i.assignee_id = public.current_profile_id()));
$$;
revoke all on function public.can_open_photo(text) from public, anon;
grant execute on function public.can_open_photo(text) to authenticated;

-- ---- register an uploaded photo ----
create or replace function public.register_task_photo(p_item_id uuid, p_path text, p_size integer, p_type text) returns public.task_photos
language plpgsql security definer set search_path = '' as
$$
declare
  me uuid := public.current_profile_id();
  it public.assigned_items;
  r public.task_photos;
  ext text;
  want text;
begin
  if me is null or not public.is_ready() then raise exception 'Sign in first' using errcode = '42501'; end if;
  select * into it from public.assigned_items where id = p_item_id;
  if not found then raise exception 'No such task' using errcode = 'P0002'; end if;
  if not (public.can_manage() or it.assignee_id = me) then raise exception 'Not your task' using errcode = '42501'; end if;
  if p_size is null or p_size < 1 or p_size > 6291456 then raise exception 'A photo must be between 1 byte and 6 MB' using errcode = '22023'; end if;
  ext := lower(substring(coalesce(p_path, '') from '\.([a-z]+)$'));
  want := case p_type when 'image/jpeg' then 'jpg' when 'image/png' then 'png' when 'image/webp' then 'webp' end;
  if want is null or ext is distinct from want then
    raise exception 'Only JPEG, PNG or WebP photos' using errcode = '22023';
  end if;
  if p_path !~ ('^' || p_item_id::text || '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$') then
    raise exception 'The photo is not stored in this task''s folder' using errcode = '22023';
  end if;
  if it.status <> 'open' then raise exception 'This task is closed' using errcode = '55000'; end if;
  if (select count(*) from public.task_photos where item_id = p_item_id and expires_at > now()) >= 5 then
    raise exception 'At most 5 photos per task' using errcode = '55000';
  end if;
  insert into public.task_photos(item_id, uploader_id, path, size_bytes, content_type) values (p_item_id, me, p_path, p_size, p_type) returning * into r;
  return r;
end $$;
revoke all on function public.register_task_photo(uuid, text, integer, text) from public, anon;
grant execute on function public.register_task_photo(uuid, text, integer, text) to authenticated;

-- ---- how full is photo storage (management) ----
create or replace function public.photo_storage_usage() returns table(used_bytes bigint, limit_bytes bigint, photos integer)
language plpgsql stable security definer set search_path = '' as
$$
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  return query select coalesce(sum(p.size_bytes), 0)::bigint,
                      coalesce((select value::bigint from public.app_config where key = 'photo_storage_limit_bytes'), 1073741824)::bigint,
                      count(*)::integer
                 from public.task_photos p;
end $$;
revoke all on function public.photo_storage_usage() from public, anon;
grant execute on function public.photo_storage_usage() to authenticated;

-- ---- trusted jobs (service role only) ----
create or replace function public.expired_task_photos() returns table(path text)
language sql stable security definer set search_path = '' as
$$ select p.path from public.task_photos p where p.expires_at <= now() order by p.expires_at limit 500; $$;
revoke all on function public.expired_task_photos() from public, anon, authenticated;
grant execute on function public.expired_task_photos() to service_role;

create or replace function public.forget_task_photos(p_paths text[]) returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer;
begin
  delete from public.task_photos where path = any(p_paths) and expires_at <= now();   -- only ever expired rows
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.forget_task_photos(text[]) from public, anon, authenticated;
grant execute on function public.forget_task_photos(text[]) to service_role;

-- Warn every active Admin when photos use 80% or more of the space (once per level per day).
create or replace function public.check_photo_storage() returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  used bigint; lim bigint; pct integer; lvl integer; n integer;
begin
  select coalesce(sum(size_bytes), 0) into used from public.task_photos;
  select coalesce((select value::bigint from public.app_config where key = 'photo_storage_limit_bytes'), 1073741824) into lim;
  if lim <= 0 then return 0; end if;
  pct := floor(used * 100.0 / lim);
  if pct < 80 then return 0; end if;
  lvl := least((pct / 10) * 10, 100);
  with ins as (
    insert into public.notifications(recipient_id, title, body, kind, flagged, idempotency_key)
    select p.id, 'Photo storage is ' || pct || '% full',
           'Photos use ' || round(used / 1048576.0, 1) || ' MB of ' || round(lim / 1048576.0, 0) || ' MB. They are removed by themselves 30 days after upload. If this stays high, ask people to attach fewer photos or upgrade storage.',
           'storage_warning', true,
           'storagewarn:' || lvl || ':' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD') || ':' || p.id
      from public.profiles p where p.role = 'admin' and p.is_active
    on conflict (idempotency_key) do nothing
    returning 1)
  select count(*) into n from ins;
  return n;
end $$;
revoke all on function public.check_photo_storage() from public, anon, authenticated;
grant execute on function public.check_photo_storage() to service_role;

-- Five days before photos are deleted, every active Admin and Super User is told to back up what they need (once per deletion day).
create or replace function public.notify_photo_backup() returns integer
language plpgsql security definer set search_path = '' as
$$
declare d record; n integer := 0; k integer;
begin
  for d in
    select (expires_at at time zone 'Asia/Kolkata')::date as day, count(*) as cnt
      from public.task_photos
     where expires_at > now() and expires_at <= now() + interval '5 days'
     group by 1
  loop
    with ins as (
      insert into public.notifications(recipient_id, title, body, kind, flagged, idempotency_key)
      select p.id, 'Back up photos before ' || to_char(d.day, 'DD Mon'),
             d.cnt || ' photo' || case when d.cnt = 1 then '' else 's' end || ' will be deleted on ' || to_char(d.day, 'DD Mon YYYY') || '. Open the task, tap a photo and save the ones you need to keep.',
             'photo_backup', true,
             'photobackup:' || d.day || ':' || p.id
        from public.profiles p where p.role in ('admin', 'super_user') and p.is_active
      on conflict (idempotency_key) do nothing
      returning 1)
    select count(*) into k from ins;
    n := n + k;
  end loop;
  return n;
end $$;
revoke all on function public.notify_photo_backup() from public, anon, authenticated;
grant execute on function public.notify_photo_backup() to service_role;

-- Calls the purge-photos edge function (it needs the service key to delete files, so the database only pokes it; no secret is stored here).
-- The function URL is per project and not secret: insert into app_config(key, value) values ('functions_url', 'https://<ref>.supabase.co/functions/v1').
create or replace function public.run_photo_purge() returns void
language plpgsql security definer set search_path = '' as
$$
declare base text := (select value from public.app_config where key = 'functions_url');
begin
  perform public.check_photo_storage();
  perform public.notify_photo_backup();
  if base is null then raise warning 'photo purge skipped: app_config functions_url is not set'; return; end if;
  if exists (select 1 from pg_namespace where nspname = 'net') then
    perform net.http_post(url := base || '/purge-photos', body := '{}'::jsonb, headers := '{"Content-Type":"application/json"}'::jsonb);
  end if;
end $$;
revoke all on function public.run_photo_purge() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    if exists (select 1 from pg_available_extensions where name = 'pg_net') then create extension if not exists pg_net; end if;
    perform cron.unschedule(jobid) from cron.job where jobname = 'arna-photo-purge';
    perform cron.schedule('arna-photo-purge', '30 20 * * *', 'select public.run_photo_purge()');   -- 02:00 IST every day
  end if;
end $$;

-- ---- Storage bucket and its policies (only where Supabase Storage exists) ----
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
    values ('task-photos', 'task-photos', false, 6291456, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do update set public = false, file_size_limit = 6291456, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];
    drop policy if exists task_photos_upload on storage.objects;
    drop policy if exists task_photos_open on storage.objects;
    create policy task_photos_upload on storage.objects for insert to authenticated
      with check (bucket_id = 'task-photos' and public.can_use_item_folder(name));
    create policy task_photos_open on storage.objects for select to authenticated
      using (bucket_id = 'task-photos' and public.can_open_photo(name));
  end if;
end $$;
