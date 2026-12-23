-- 0056 (owner, 23 Dec 2026):
--  * "as required" items are never flagged: not required, never due, never missed unless ticked
--  * removing or editing a duty applies from tomorrow
--  * messages and photos stay open on a finished one-time task (only a cancelled one is closed)
--  * a public holiday is a normal working day; people are told about it and request leave if they want it off

-- ---------- as required ----------
create or replace function public.as_required_is_never_required() returns trigger
language plpgsql set search_path = '' as
$$
begin
  if new.source = 'as_required' then new.required_snapshot := false; end if;
  return new;
end $$;
revoke all on function public.as_required_is_never_required() from public, anon, authenticated;
drop trigger if exists as_required_not_required on public.checklist_occurrences;
create trigger as_required_not_required before insert or update on public.checklist_occurrences
  for each row execute function public.as_required_is_never_required();
update public.checklist_occurrences set required_snapshot = false where source = 'as_required' and required_snapshot;

-- ---------- small patches to live functions, matched by code so they work on any copy ----------
create or replace function pg_temp.patch(fn regprocedure, pattern text, replacement text) returns void
language plpgsql as
$$
declare src text := pg_get_functiondef(fn);
begin
  if src !~ pattern then raise exception '0056: expected code not found in %', fn; end if;
  execute regexp_replace(src, pattern, replacement, 'g');
end $$;

-- reports: an unticked as-required item does not exist
select pg_temp.patch('public.work_day_rows(date,date)',
  'x\.employee_id = b\.emp and x\.scheduled_date = b\.d',
  'x.employee_id = b.emp and x.scheduled_date = b.d and (x.source <> ''as_required'' or x.status = ''completed'')');
select pg_temp.patch('public.monthly_checklist_breakdown(date)',
  'o\.status <> ''waived''',
  'o.status <> ''waived'' and (o.source <> ''as_required'' or o.status = ''completed'')');
select pg_temp.patch('public.my_missed_checklist()',
  'employee_id = emp and status = ''pending''',
  'employee_id = emp and source <> ''as_required'' and status = ''pending''');

-- duties: today's list keeps what it had; the change starts tomorrow
select pg_temp.patch('public.generate_checklist_occurrences(uuid,date)',
  'a\.is_active and i\.status',
  '(a.is_active or a.ends_on >= p_date) and i.status');
select pg_temp.patch('public.set_checklist_assignment(uuid,uuid,boolean)',
  '(where item_id = p_item and employee_id = p_employee and is_active;)\s+(--[^\n]*\n\s*)?with w as \(.*?from w;',
  '\1');
select pg_temp.patch('public.save_checklist_item(uuid,text,text,jsonb,time without time zone,boolean,text)',
  '(if not found then raise exception ''Item not found'' using errcode = ''P0002''; end if;)',
  E'\\1\n    perform public.generate_checklist_occurrences(a.employee_id, (now() at time zone ''Asia/Kolkata'')::date)\n       from public.checklist_assignments a where a.item_id = p_id and a.is_active;');

-- chat and photos on a finished task
select pg_temp.patch('public.post_item_message(uuid,text)',
  'it\.status in \(''done'', ''cancelled''\)', 'it.status = ''cancelled''');
select pg_temp.patch('public.can_use_item_folder(text)',
  'not public\.item_is_active\(it\.status\)', 'it.status = ''cancelled''');
select pg_temp.patch('public.register_task_photo(uuid,text,integer,text)',
  'not public\.item_is_active\(it\.status\)', 'it.status = ''cancelled''');

create or replace function public.notify_task_photo() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select x.other, coalesce(p.full_name, 'Someone') || ' added a photo: ' || i.title, 'Open the task to see it.',
         'item_message', i.id, 'itemphoto:' || new.id
    from public.assigned_items i
    cross join lateral (select case when new.uploader_id = i.assignee_id then i.assigned_by else i.assignee_id end as other) x
    left join public.profiles p on p.id = new.uploader_id
   where i.id = new.item_id and x.other <> new.uploader_id
  on conflict (idempotency_key) do nothing;
  return new;
end $$;
revoke all on function public.notify_task_photo() from public, anon, authenticated;
drop trigger if exists task_photo_notice on public.task_photos;
create trigger task_photo_notice after insert on public.task_photos
  for each row execute function public.notify_task_photo();

-- ---------- holidays are working days ----------
select pg_temp.patch('public.shift_for(uuid,date)',
  'if exists \(select 1 from public\.holidays where holiday_date = p_date\) then return null; end if;', '');
select pg_temp.patch('public.attendance_days(uuid,date,date)',
  'elsif not found and exists \(select 1 from public\.holidays where holiday_date = d\) then\s+day_kind := ''holiday'';\s+', '');
select pg_temp.patch('public.work_day_rows(date,date)', 'when h\.holiday_date is not null then ''holiday'' ', '');
select pg_temp.patch('public.notify_missing_checkins(timestamp with time zone)',
  'if exists \(select 1 from public\.holidays where holiday_date = d\) then return 0; end if;', '');

create or replace function public.notify_holiday() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if new.holiday_date < (now() at time zone 'Asia/Kolkata')::date then return new; end if;
  insert into public.notifications(recipient_id, title, body, kind, entity_id, idempotency_key)
  select p.id, 'Public holiday: ' || new.name || ' (' || to_char(new.holiday_date, 'DD Mon') || ')',
         'It is a normal working day. If you want the day off, request leave.', 'holiday', null,
         'holiday:' || new.holiday_date || ':' || p.id
    from public.profiles p where p.role = 'employee' and p.is_active
  on conflict (idempotency_key) do nothing;
  return new;
end $$;
revoke all on function public.notify_holiday() from public, anon, authenticated;
drop trigger if exists holiday_notice on public.holidays;
create trigger holiday_notice after insert on public.holidays
  for each row execute function public.notify_holiday();
