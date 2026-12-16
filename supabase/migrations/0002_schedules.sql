-- Schedules: shifts, weekly patterns, holidays and date-specific overrides.
-- v1 rules: shifts are same-day only (no overnight); a weekday with no row is a weekly off;
-- precedence for a date is override > holiday > weekly pattern (see packages/shared resolveDay).

-- Supabase keeps extensions out of `public` (their advisor flags it), so install into `extensions`.
create extension if not exists btree_gist with schema extensions;
set local search_path = public, extensions;

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  start_time time not null,
  end_time time not null,
  grace_minutes integer not null default 10 check (grace_minutes between 0 and 60),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  constraint shifts_same_day check (end_time > start_time)
);

create table public.employee_schedules (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id),
  weekday smallint not null check (weekday between 0 and 6), -- 0 = Sunday
  shift_id uuid not null references public.shifts(id),
  valid_from date not null,
  valid_to date,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  constraint employee_schedules_range check (valid_to is null or valid_to >= valid_from),
  -- A weekday can have only one pattern in force on any date.
  constraint employee_schedules_no_overlap exclude using gist (
    employee_id with =,
    weekday with =,
    daterange(valid_from, valid_to, '[]') with &&
  )
);
create index employee_schedules_employee_idx on public.employee_schedules(employee_id, weekday, valid_from);

create table public.holidays (
  holiday_date date primary key,
  name text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id)
);

create table public.schedule_overrides (
  employee_id uuid not null references public.profiles(id),
  override_date date not null,
  is_off boolean not null,
  shift_id uuid references public.shifts(id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  primary key (employee_id, override_date),
  constraint schedule_overrides_off_xor_shift check ((is_off and shift_id is null) or (not is_off and shift_id is not null))
);

alter table public.shifts enable row level security;
alter table public.employee_schedules enable row level security;
alter table public.holidays enable row level security;
alter table public.schedule_overrides enable row level security;
