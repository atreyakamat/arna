-- Ready for more people (measured with 50 and 200 invented staff and a year of records).
-- 1. Access rules asked "who is this?" again for EVERY row read. Wrapped in (select ...), Postgres asks once per
--    query. Same rules, same answers; only the speed changes.
alter policy app_errors_select_admin on public.app_errors
  using (((select public.is_admin()) AND (select public.can_manage())));
alter policy assigned_item_events_select on public.assigned_item_events
  using (((select public.can_manage()) OR (EXISTS ( SELECT 1 FROM assigned_items i WHERE ((i.id = assigned_item_events.item_id) AND (i.assignee_id = (select public.current_profile_id())) AND (select public.is_ready()))))));
alter policy assigned_item_messages_select on public.assigned_item_messages
  using (((select public.can_manage()) OR (EXISTS ( SELECT 1 FROM assigned_items i WHERE ((i.id = assigned_item_messages.item_id) AND (i.assignee_id = (select public.current_profile_id())) AND (select public.is_ready()))))));
alter policy assigned_items_select_mgmt on public.assigned_items
  using ((select public.can_manage()));
alter policy assigned_items_select_own on public.assigned_items
  using (((assignee_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy corrections_select_mgmt on public.attendance_corrections
  using ((select public.can_manage()));
alter policy corrections_select_own on public.attendance_corrections
  using (((employee_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy attendance_select_mgmt on public.attendance_events
  using ((select public.can_manage()));
alter policy attendance_select_own on public.attendance_events
  using (((employee_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy audit_select on public.audit_logs
  using (((select public.can_manage()) AND (select public.is_admin())));
alter policy checklist_assignments_select_mgmt on public.checklist_assignments
  using ((select public.can_manage()));
alter policy checklist_assignments_select_own on public.checklist_assignments
  using (((employee_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy checklist_completions_select_mgmt on public.checklist_completions
  using ((select public.can_manage()));
alter policy checklist_completions_select_own on public.checklist_completions
  using (((actor_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy checklist_items_select_mgmt on public.checklist_items
  using ((select public.can_manage()));
alter policy checklist_occurrences_select_mgmt on public.checklist_occurrences
  using ((select public.can_manage()));
alter policy checklist_occurrences_select_own on public.checklist_occurrences
  using (((employee_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy checkout_exceptions_select_mgmt on public.checkout_exceptions
  using ((select public.can_manage()));
alter policy checkout_exceptions_select_own on public.checkout_exceptions
  using (((employee_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy daily_reports_select on public.daily_reports
  using (((select public.can_manage()) OR ((employee_id = (select public.current_profile_id())) AND (select public.is_ready()))));
alter policy departments_delete on public.departments
  using ((select public.can_manage()));
alter policy departments_insert on public.departments
  with check ((select public.can_manage()));
alter policy departments_select on public.departments
  using ((select public.can_manage()));
alter policy departments_update on public.departments
  using ((select public.can_manage()))
  with check ((select public.can_manage()));
alter policy details_select_management on public.employee_details
  using ((select public.can_manage()));
alter policy details_select_own on public.employee_details
  using (((employee_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy sched_delete on public.employee_schedules
  using ((select public.can_manage()));
alter policy sched_insert on public.employee_schedules
  with check ((select public.can_manage()));
alter policy sched_select_management on public.employee_schedules
  using ((select public.can_manage()));
alter policy sched_select_own on public.employee_schedules
  using (((employee_id = (select public.current_profile_id())) AND (select public.password_ok())));
alter policy sched_update on public.employee_schedules
  using ((select public.can_manage()))
  with check ((select public.can_manage()));
alter policy ew_delete on public.employee_workplaces
  using ((select public.can_manage()));
alter policy ew_insert on public.employee_workplaces
  with check ((select public.can_manage()));
alter policy ew_select_management on public.employee_workplaces
  using ((select public.can_manage()));
alter policy ew_select_own on public.employee_workplaces
  using (((employee_id = (select public.current_profile_id())) AND (select public.password_ok())));
alter policy holidays_delete on public.holidays
  using ((select public.can_manage()));
alter policy holidays_insert on public.holidays
  with check ((select public.can_manage()));
alter policy holidays_select on public.holidays
  using ((select public.is_ready()));
alter policy holidays_update on public.holidays
  using ((select public.can_manage()))
  with check ((select public.can_manage()));
alter policy leave_select_mgmt on public.leave_requests
  using ((select public.can_manage()));
alter policy leave_select_own on public.leave_requests
  using (((employee_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy notifications_select_own on public.notifications
  using (((recipient_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy password_reset_select_admin on public.password_reset_requests
  using ((select public.is_admin()));
alter policy pay_adjustments_select_mgmt on public.pay_adjustments
  using ((select public.can_manage()));
alter policy pay_adjustments_select_own on public.pay_adjustments
  using (((employee_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy pay_rates_select_mgmt on public.pay_rates
  using ((select public.can_manage()));
alter policy pay_rates_select_own on public.pay_rates
  using (((employee_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy pay_settings_select on public.pay_settings
  using ((select public.is_ready()));
alter policy profiles_select_management on public.profiles
  using ((select public.can_manage()));
alter policy profiles_select_own on public.profiles
  using (((auth_user_id = (select auth.uid())) AND is_active));
alter policy property_managers_delete on public.property_managers
  using ((select public.can_manage()));
alter policy property_managers_insert on public.property_managers
  with check ((select public.can_manage()));
alter policy property_managers_select on public.property_managers
  using (((select public.can_manage()) OR ((employee_id = (select public.current_profile_id())) AND (select public.is_ready()))));
alter policy report_attachments_select on public.report_attachments
  using (((expires_at > now()) AND (EXISTS ( SELECT 1 FROM daily_reports r WHERE ((r.id = report_attachments.report_id) AND ((select public.can_manage()) OR ((r.employee_id = (select public.current_profile_id())) AND (select public.is_ready()))))))));
alter policy salary_lines_select_mgmt on public.salary_lines
  using ((select public.can_manage()));
alter policy salary_lines_select_own on public.salary_lines
  using (((employee_id = (select public.current_profile_id())) AND (select public.is_ready()) AND (EXISTS ( SELECT 1 FROM salary_runs r WHERE ((r.id = salary_lines.run_id) AND (r.status = 'final'::text))))));
alter policy salary_runs_select_final on public.salary_runs
  using (((status = 'final'::text) AND (select public.is_ready())));
alter policy salary_runs_select_mgmt on public.salary_runs
  using ((select public.can_manage()));
alter policy overrides_delete on public.schedule_overrides
  using ((select public.can_manage()));
alter policy overrides_insert on public.schedule_overrides
  with check ((select public.can_manage()));
alter policy overrides_select_management on public.schedule_overrides
  using ((select public.can_manage()));
alter policy overrides_select_own on public.schedule_overrides
  using (((employee_id = (select public.current_profile_id())) AND (select public.password_ok())));
alter policy overrides_update on public.schedule_overrides
  using ((select public.can_manage()))
  with check ((select public.can_manage()));
alter policy shifts_insert on public.shifts
  with check ((select public.can_manage()));
alter policy shifts_select on public.shifts
  using ((select public.is_ready()));
alter policy shifts_update on public.shifts
  using ((select public.can_manage()))
  with check ((select public.can_manage()));
alter policy task_photos_select on public.task_photos
  using (((expires_at > now()) AND ((select public.can_manage()) OR (EXISTS ( SELECT 1 FROM assigned_items i WHERE ((i.id = task_photos.item_id) AND (i.assignee_id = (select public.current_profile_id())) AND (select public.is_ready())))))));
alter policy ticket_messages_select_mgmt on public.ticket_messages
  using ((select public.can_manage()));
alter policy ticket_messages_select_own on public.ticket_messages
  using (((select public.is_ready()) AND (EXISTS ( SELECT 1 FROM tickets t WHERE ((t.id = ticket_messages.ticket_id) AND (t.employee_id = (select public.current_profile_id())))))));
alter policy tickets_select_mgmt on public.tickets
  using ((select public.can_manage()));
alter policy tickets_select_own on public.tickets
  using (((employee_id = (select public.current_profile_id())) AND (select public.is_ready())));
alter policy workplaces_insert on public.workplaces
  with check ((select public.can_manage()));
alter policy workplaces_select_assigned on public.workplaces
  using ((is_active AND (select public.is_ready()) AND (EXISTS ( SELECT 1 FROM employee_workplaces ew WHERE ((ew.workplace_id = workplaces.id) AND (ew.employee_id = (select public.current_profile_id())))))));
alter policy workplaces_select_management on public.workplaces
  using ((select public.can_manage()));
alter policy workplaces_update on public.workplaces
  using ((select public.can_manage()))
  with check ((select public.can_manage()));

-- 2. Lists that read the newest rows or one day across everyone.
create index if not exists checklist_occurrences_date_idx on public.checklist_occurrences (scheduled_date);
create index if not exists attendance_seq_idx on public.attendance_events (seq desc);

-- 3. Expo takes at most 100 messages in one request. A batch of 100 notifications can be more than 100 messages
--    (people with two phones), and the whole request was then refused after being marked sent.
create or replace function public.dispatch_pending_push() returns integer
language plpgsql security definer set search_path = '' as
$$
declare
  b record;
  msgs jsonb := '[]'::jsonb;
  n integer := 0;
begin
  for b in select * from public.claim_push_batch() loop
    n := n + 1;
    if b.tokens is not null and cardinality(b.tokens) > 0 then
      msgs := msgs || (select coalesce(jsonb_agg(jsonb_build_object(
                'to', tk, 'title', b.title, 'body', b.body, 'sound', 'default', 'priority', 'high',
                'channelId', 'attendance',
                'data', jsonb_build_object('kind', b.kind, 'entityId', b.entity_id))), '[]'::jsonb)
                from unnest(b.tokens) tk);
    end if;
  end loop;
  if jsonb_array_length(msgs) > 0 and exists (select 1 from pg_namespace where nspname = 'net') then
    for i in 0 .. (jsonb_array_length(msgs) - 1) / 100 loop
      begin
        perform net.http_post(url := 'https://exp.host/--/api/v2/push/send',
                              body := (select jsonb_agg(m.value order by m.ord)
                                         from jsonb_array_elements(msgs) with ordinality m(value, ord)
                                        where m.ord > i * 100 and m.ord <= (i + 1) * 100),
                              headers := '{"Content-Type":"application/json","Accept":"application/json"}'::jsonb);
      exception when others then
        raise warning 'push dispatch failed: %', sqlerrm; -- the in-app list still has every notification
      end;
    end loop;
  end if;
  return n;
end $$;
revoke all on function public.dispatch_pending_push() from public, anon, authenticated;

-- 4. The monthly reports first make sure every duty row of the month exists. That visited every person on every
--    day even when nothing was missing (about 5 of 8 seconds at 200 people, past the API's time limit). Only people
--    with a duty that has no row yet for that day are visited now; the rows made are exactly the same.
create or replace function public.generate_all_checklist_days(p_date date) returns integer
language plpgsql security definer set search_path = '' as
$$
declare n integer := 0; e uuid;
begin
  for e in
    select p.id from public.profiles p
     where p.role = 'employee' and p.is_active
       and exists (select 1 from public.checklist_assignments a
                     join public.checklist_items i on i.id = a.item_id and i.status = 'active'
                    where a.employee_id = p.id and a.starts_on <= p_date and (a.ends_on is null or a.ends_on >= p_date)
                      and not exists (select 1 from public.checklist_occurrences o
                                       where o.assignment_id = a.id and o.employee_id = a.employee_id and o.scheduled_date = p_date))
  loop
    n := n + public.generate_checklist_occurrences(e, p_date);
  end loop;
  return n;
end $$;
revoke all on function public.generate_all_checklist_days(date) from public, anon, authenticated;
