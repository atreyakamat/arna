-- 0068 (owner, 26 Dec 2026): after checking out, a person's unfinished tasks are locked until they check in again.
-- Done with triggers so every way of changing a task is covered, including apps from before this.
-- Management acting on someone's task, and the nightly jobs, are not affected. Information can still be read.

create or replace function public.refuse_after_check_out(p_employee uuid) returns void
language plpgsql stable security definer set search_path = '' as
$$
begin
  if p_employee is distinct from public.current_profile_id() then return; end if;
  if (select event_type from public.attendance_events
       where employee_id = p_employee and ist_date = (now() at time zone 'Asia/Kolkata')::date
       order by occurred_at desc, seq desc limit 1) = 'check_out' then
    raise exception 'You have checked out. Check in again to update your tasks.' using errcode = '55000';
  end if;
end $$;
revoke all on function public.refuse_after_check_out(uuid) from public, anon, authenticated;

create or replace function public.lock_checklist_after_check_out() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if (tg_op = 'INSERT' and new.status = 'completed')
     or (tg_op = 'UPDATE' and (new.status, new.steps_done) is distinct from (old.status, old.steps_done)) then
    perform public.refuse_after_check_out(new.employee_id);
  end if;
  return new;
end $$;
revoke all on function public.lock_checklist_after_check_out() from public, anon, authenticated;
create trigger checklist_occurrences_day_lock before insert or update on public.checklist_occurrences
  for each row execute function public.lock_checklist_after_check_out();

create or replace function public.lock_assigned_after_check_out() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if new.kind <> 'info' and (new.status, new.steps_done) is distinct from (old.status, old.steps_done) then
    perform public.refuse_after_check_out(new.assignee_id);
  end if;
  return new;
end $$;
revoke all on function public.lock_assigned_after_check_out() from public, anon, authenticated;
create trigger assigned_items_day_lock before update on public.assigned_items
  for each row execute function public.lock_assigned_after_check_out();

-- photos are proof of work: none can be added to an unfinished task after leaving
create or replace function public.lock_photo_after_check_out() returns trigger
language plpgsql security definer set search_path = '' as
$$
begin
  if exists (select 1 from public.assigned_items
              where id = new.item_id and assignee_id = new.uploader_id and kind <> 'info' and public.item_is_active(status)) then
    perform public.refuse_after_check_out(new.uploader_id);
  end if;
  return new;
end $$;
revoke all on function public.lock_photo_after_check_out() from public, anon, authenticated;
create trigger task_photos_day_lock before insert on public.task_photos
  for each row execute function public.lock_photo_after_check_out();
