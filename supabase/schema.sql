-- Supabase-compatible PostgreSQL schema reference for MORII Operations.
-- Note: This prototype runs entirely on localStorage (see src/lib/storage.ts).
-- Use this schema when migrating persistence to a production Supabase project.

create table if not exists properties (
  id text primary key,
  name text not null,
  code text not null,
  location_label text not null,
  is_office_wide boolean default false
);

create table if not exists employees (
  id text primary key,
  name text not null,
  department text not null,
  role text not null,
  privilege text not null check (privilege in ('MANAGEMENT', 'SUPERVISOR', 'EMPLOYEE')),
  is_demo_placeholder boolean default false,
  notes text
);

create table if not exists tasks (
  id text primary key,
  title text not null,
  description text not null,
  assignee_id text references employees(id),
  created_by_id text references employees(id),
  department text not null,
  property_id text references properties(id),
  priority text not null check (priority in ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
  created_at timestamptz not null default now(),
  due_at timestamptz not null,
  status text not null check (status in ('NEW', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'VERIFIED', 'BLOCKED', 'REOPENED', 'CANCELLED')),
  blocker_reason text,
  completion_notes text,
  evidence_required text,
  evidence jsonb,
  submitted_at timestamptz,
  reviewer_id text references employees(id),
  verification_status text not null check (verification_status in ('NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED', 'REOPENED')),
  verified_at timestamptz,
  verification_comments text,
  source_channel text default 'WEB'
);

create table if not exists verification_history (
  id text primary key,
  task_id text references tasks(id) on delete cascade,
  reviewer_id text references employees(id),
  decision text not null check (decision in ('APPROVED', 'REJECTED', 'REOPENED')),
  comments text not null,
  verified_at timestamptz not null default now()
);

create table if not exists attendance_records (
  id text primary key,
  employee_id text references employees(id),
  date date not null,
  property_id text references properties(id),
  check_in_at timestamptz,
  check_out_at timestamptz,
  is_late_check_in boolean default false,
  corrections jsonb not null default '[]'::jsonb,
  reviewed_by_admin boolean default false,
  admin_review_notes text
);

create table if not exists daily_work_reports (
  id text primary key,
  employee_id text references employees(id),
  date date not null,
  submitted_at timestamptz not null default now(),
  completed_task_ids text[] default '{}',
  pending_task_ids text[] default '{}',
  blockers text,
  work_summary text not null,
  reviewed_by_admin boolean default false,
  admin_exception_note text
);

create table if not exists recurring_rr01_entries (
  id text primary key,
  date date not null,
  employee_id text references employees(id),
  after_hours_calls_checked boolean not null default false,
  callback_summary text not null,
  unresolved_callers text,
  status text not null check (status in ('PENDING', 'SUBMITTED', 'VERIFIED', 'REOPENED')),
  submitted_at timestamptz,
  reviewer_id text references employees(id),
  verified_at timestamptz,
  verification_notes text
);

create table if not exists recurring_oa01_entries (
  id text primary key,
  date date not null,
  reviewed_by_employee_id text references employees(id),
  attendance_checked boolean not null default false,
  previous_day_reports_reviewed boolean not null default false,
  reporting_out_times_checked boolean not null default false,
  reviewed_record_count integer default 0,
  exceptions_recorded text,
  status text not null check (status in ('PENDING', 'COMPLETED')),
  completed_at timestamptz
);
