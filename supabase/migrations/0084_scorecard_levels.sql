-- 0084 (owner, 2 Jan 2027): what counts as Good and Watch on the team scorecard, so a manager can change it in Settings.
-- The scorecard itself is worked out from data that is already there; nothing else changes and nothing is removed.
-- Until this is applied the apps use these same starting levels and say that they cannot be changed yet, so it can go
-- before or after the web dashboard and the phone update.

create table public.scorecard_settings (
  id boolean primary key default true check (id),
  -- whole percentages: good = this or more, watch = less than this
  attendance_good smallint not null default 95, attendance_watch smallint not null default 90,
  on_time_good smallint not null default 90, on_time_watch smallint not null default 80,
  tasks_good smallint not null default 85, tasks_watch smallint not null default 70,
  checklist_good smallint not null default 90, checklist_watch smallint not null default 80,
  -- percent short of the person's own shift: good = this or less, watch = this or more
  hours_good smallint not null default 5, hours_watch smallint not null default 10,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  constraint scorecard_settings_range check (
    attendance_watch between 0 and attendance_good and attendance_good <= 100
    and on_time_watch between 0 and on_time_good and on_time_good <= 100
    and tasks_watch between 0 and tasks_good and tasks_good <= 100
    and checklist_watch between 0 and checklist_good and checklist_good <= 100
    and hours_good >= 0 and hours_good < hours_watch and hours_watch <= 100)
);
insert into public.scorecard_settings default values;
create index scorecard_settings_updated_by_idx on public.scorecard_settings(updated_by);
alter table public.scorecard_settings enable row level security;
-- management only: staff do not see a scorecard
create policy scorecard_settings_select on public.scorecard_settings for select to authenticated using ((select public.can_manage()));
revoke all on public.scorecard_settings from anon, authenticated;
grant select on public.scorecard_settings to authenticated;

create function public.set_scorecard_levels(p_attendance_good integer, p_attendance_watch integer, p_on_time_good integer, p_on_time_watch integer,
                                            p_tasks_good integer, p_tasks_watch integer, p_checklist_good integer, p_checklist_watch integer,
                                            p_hours_good integer, p_hours_watch integer)
returns public.scorecard_settings
language plpgsql security definer set search_path = '' as
$$
declare s public.scorecard_settings;
begin
  if not public.can_manage() then raise exception 'Management only' using errcode = '42501'; end if;
  if exists (select 1 from unnest(array[p_attendance_good, p_attendance_watch, p_on_time_good, p_on_time_watch, p_tasks_good, p_tasks_watch,
                                        p_checklist_good, p_checklist_watch, p_hours_good, p_hours_watch]) v where v is null or v not between 0 and 100) then
    raise exception 'Every level is a whole number from 0 to 100' using errcode = '22023';
  end if;
  if p_attendance_watch > p_attendance_good or p_on_time_watch > p_on_time_good or p_tasks_watch > p_tasks_good or p_checklist_watch > p_checklist_good then
    raise exception 'Watch must not be above Good' using errcode = '22023';
  end if;
  if p_hours_watch <= p_hours_good then
    raise exception 'Watch must be more than Good for hours' using errcode = '22023';
  end if;
  update public.scorecard_settings
     set attendance_good = p_attendance_good, attendance_watch = p_attendance_watch, on_time_good = p_on_time_good, on_time_watch = p_on_time_watch,
         tasks_good = p_tasks_good, tasks_watch = p_tasks_watch, checklist_good = p_checklist_good, checklist_watch = p_checklist_watch,
         hours_good = p_hours_good, hours_watch = p_hours_watch, updated_by = public.current_profile_id(), updated_at = now()
   where id returning * into s;
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, summary)
  values (public.current_profile_id(), 'scorecard.levels', 'scorecard_settings', null,
          format('Scorecard levels (good/watch): attendance %s/%s, on time %s/%s, tasks %s/%s, checklist %s/%s, hours short %s/%s',
                 s.attendance_good, s.attendance_watch, s.on_time_good, s.on_time_watch, s.tasks_good, s.tasks_watch,
                 s.checklist_good, s.checklist_watch, s.hours_good, s.hours_watch));
  return s;
end $$;
revoke all on function public.set_scorecard_levels(integer, integer, integer, integer, integer, integer, integer, integer, integer, integer) from public, anon;
grant execute on function public.set_scorecard_levels(integer, integer, integer, integer, integer, integer, integer, integer, integer, integer) to authenticated;
