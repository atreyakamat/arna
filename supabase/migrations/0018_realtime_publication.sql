-- Live screens: tell signed-in clients when rows they can see change (row-level security still decides who sees what).
-- Local test databases have no Realtime publication, so this is skipped there.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['attendance_events','attendance_corrections','checkout_exceptions','notifications','checklist_occurrences',
                             'profiles','employee_details','departments','workplaces','employee_workplaces','employee_schedules','schedule_overrides']
    loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
