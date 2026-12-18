-- 0035 Photo backup reminder: photos are kept 30 days. From day 24 (6 days before deletion) every active Admin and
-- Super User gets one reminder a day until the photos are gone, naming how many photos and the first and last
-- deletion day. Replaces the 0031 reminder, which started 5 days before and sent one message per deletion day.
create or replace function public.notify_photo_backup() returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  cnt integer; first_day date; last_day date; n integer;
  today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select count(*), min((expires_at at time zone 'Asia/Kolkata')::date), max((expires_at at time zone 'Asia/Kolkata')::date)
    into cnt, first_day, last_day
    from public.task_photos
   where expires_at > now() and expires_at <= now() + interval '6 days';
  if cnt = 0 then
    return 0;
  end if;
  with ins as (
    insert into public.notifications(recipient_id, title, body, kind, flagged, idempotency_key)
    select p.id, 'Back up photos before ' || to_char(first_day, 'DD Mon'),
           cnt || ' photo' || case when cnt = 1 then '' else 's' end || ' will be deleted '
             || case when first_day = last_day then 'on ' || to_char(first_day, 'DD Mon YYYY')
                     else 'between ' || to_char(first_day, 'DD Mon') || ' and ' || to_char(last_day, 'DD Mon YYYY') end
             || '. Open the task, tap a photo and save the ones you need to keep.',
           'photo_backup', true,
           'photobackup:' || to_char(today, 'YYYY-MM-DD') || ':' || p.id
      from public.profiles p where p.role in ('admin', 'super_user') and p.is_active
    on conflict (idempotency_key) do nothing
    returning 1)
  select count(*) into n from ins;
  return n;
end $$;
revoke all on function public.notify_photo_backup() from public, anon, authenticated;
grant execute on function public.notify_photo_backup() to service_role;
