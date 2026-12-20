-- 0046: the rules chosen on 20 Dec 2026 after the abuse test (Atreya agreed with the picks in the findings doc).
--
--  1. A check-in saved on the phone without signal is accepted for 24 hours, not 3 days. Anything older goes through a
--     correction request, which a manager approves. This makes a made-up day much harder to send. The limit is a
--     setting: app_config key offline_max_hours (whole hours, default 24), so it can be changed without a release.
--  2. Only the Admin deactivates or reactivates a Super User, resets their two-step sign-in, or adds a Super User.
--     That rule lives in the account Edge Functions (admin-user-ops, provision-user), not in this migration.

create or replace function pg_temp.patch(src text, old text, new text) returns text language plpgsql as
$$
begin
  if src is null or (length(src) - length(replace(src, old, ''))) / length(old) <> 1 then
    raise exception '0046: expected exactly one match of: %', left(old, 80);
  end if;
  return replace(src, old, new);
end $$;

do $patch$
declare src text;
begin
  src := pg_get_functiondef('public.record_attendance(uuid, public.attendance_event_type, text, double precision, double precision, double precision, text, text, text, text, timestamptz, timestamptz, boolean, boolean)'::regprocedure);
  src := pg_temp.patch(src, $q$  same_day date;
begin$q$, $q$  same_day date;
  max_h integer := coalesce((select case when value ~ '^[0-9]{1,4}$' then value::integer end from public.app_config where key = 'offline_max_hours'), 24);
begin$q$);
  src := pg_temp.patch(src, $q$    if at < now() - interval '3 days' then
      raise exception 'This was saved on the phone more than 3 days ago. Ask your manager to add it as a correction.'
        using errcode = '55000';$q$, $q$    if at < now() - make_interval(hours => max_h) then
      raise exception 'This was saved on the phone more than % hours ago. Ask your manager to add it as a correction.', max_h
        using errcode = '55000';$q$);
  execute src;
end $patch$;
