-- Takes away all demo data (see demo_data.sql). Real data is untouched. Run with the service role.
begin;
-- Removes every demo row. Attendance and checklist history are
-- append-only by design, so this switches those guards off for this transaction only (replica role). It deletes ONLY
-- rows that belong to the demo people or carry the "Demo:" names.
set local session_replication_role = replica;
do $$
declare ids uuid[]; auths uuid[];
begin
  select coalesce(array_agg(auth_user_id), '{}') into auths from public.profiles where phone_e164 ~ '^\+9190000001(0[1-9]|1[0-2])$';
  select coalesce(array_agg(id), '{}') into ids from public.profiles where phone_e164 ~ '^\+9190000001(0[1-9]|1[0-2])$';
  delete from public.notifications where entity_id in (select id from public.attendance_events where employee_id = any(ids));
  delete from public.notifications where recipient_id = any(ids);
  delete from public.checkout_exceptions where attendance_event_id in (select id from public.attendance_events where employee_id = any(ids));
  delete from public.attendance_events where employee_id = any(ids);
  delete from public.checklist_completions where occurrence_id in (select id from public.checklist_occurrences where employee_id = any(ids));
  delete from public.checklist_occurrences where employee_id = any(ids);
  delete from public.checklist_assignments where employee_id = any(ids);
  delete from public.checklist_items where title like 'Demo: %' and not exists (select 1 from public.checklist_assignments a where a.item_id = checklist_items.id);
  delete from public.schedule_overrides where employee_id = any(ids);
  delete from public.leave_requests where employee_id = any(ids);
  delete from public.employee_schedules where employee_id = any(ids);
  delete from public.employee_workplaces where employee_id = any(ids);
  delete from public.audit_logs where entity_id = any(ids) or actor_id = any(ids);
  delete from public.employee_details where employee_id = any(ids);
  delete from public.profiles where id = any(ids);
  delete from auth.users where id = any(auths);
  delete from public.shifts where name like 'Demo: %' and not exists (select 1 from public.employee_schedules s where s.shift_id = shifts.id);
  delete from public.workplaces where name like 'Demo: %' and not exists (select 1 from public.employee_workplaces w where w.workplace_id = workplaces.id);
end $$;
commit;
