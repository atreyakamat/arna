-- 0054 (owner, 23 Dec 2026): checking out needs internet. A check-out saved on the phone and sent later is refused.
-- Offline check-in stays as it was. A repeat of an already recorded request still returns that record.
do $patch$
declare
  src text;
  anchor constant text := 'if found then return existing; end if;';
begin
  select pg_get_functiondef(oid) into src from pg_proc
   where proname = 'record_attendance' and pronamespace = 'public'::regnamespace;
  if position(anchor in src) = 0 then
    raise exception '0054: the repeat-request line was not found';
  end if;
  src := replace(src, anchor, anchor || $q$

  if offline and p_event_type = 'check_out' then
    raise exception 'Checking out needs internet. Connect and check out again.' using errcode = '55000';
  end if;$q$);
  execute src;
end $patch$;
