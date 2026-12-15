create extension if not exists pgcrypto;
create type public.app_role as enum ('admin','super_user','employee');
create type public.attendance_event_type as enum ('check_in','check_out');
create type public.attendance_verification as enum ('verified','unverified_gps_unavailable','outside_geofence','permission_denied','manual_correction');
create type public.task_status as enum ('open','in_progress','submitted_for_approval','completed','changes_requested','closed','cancelled');

create table public.profiles (
 id uuid primary key default gen_random_uuid(),
 auth_user_id uuid not null unique references auth.users(id) on delete restrict,
 phone_e164 text not null unique check (phone_e164 ~ '^\+91[0-9]{10}$'),
 full_name text not null,
 role public.app_role not null default 'employee',
 must_change_password boolean not null default true,
 is_active boolean not null default true,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table public.workplaces (
 id uuid primary key default gen_random_uuid(), name text not null, address text,
 latitude double precision not null check(latitude between -90 and 90),
 longitude double precision not null check(longitude between -180 and 180),
 geofence_radius_m integer not null default 200 check(geofence_radius_m > 0),
 is_active boolean not null default true, created_at timestamptz not null default now(),
 created_by uuid references public.profiles(id)
);
create table public.employee_workplaces (
 employee_id uuid not null references public.profiles(id),
 workplace_id uuid not null references public.workplaces(id),
 assigned_at timestamptz not null default now(),
 assigned_by uuid references public.profiles(id),
 primary key(employee_id, workplace_id)
);
create table public.attendance_events (
 id uuid primary key default gen_random_uuid(),
 employee_id uuid not null references public.profiles(id),
 workplace_id uuid references public.workplaces(id),
 event_type public.attendance_event_type not null,
 occurred_at timestamptz not null default now(),
 latitude double precision, longitude double precision,
 location_accuracy_m double precision, distance_from_workplace_m double precision,
 verification public.attendance_verification not null,
 exception_reason text, review_required boolean not null default false,
 reviewed_at timestamptz, reviewed_by uuid references public.profiles(id),
 review_note text, idempotency_key text unique, created_at timestamptz not null default now(),
 check ((latitude is null and longitude is null) or (latitude between -90 and 90 and longitude between -180 and 180))
);
create index attendance_employee_time_idx on public.attendance_events(employee_id, occurred_at desc);
create table public.attendance_corrections (
 id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.profiles(id),
 attendance_event_id uuid references public.attendance_events(id),
 requested_event_type public.attendance_event_type not null, requested_time timestamptz not null,
 reason text not null, status text not null default 'pending' check(status in ('pending','approved','rejected')),
 decision_note text, decided_by uuid references public.profiles(id), decided_at timestamptz,
 created_at timestamptz not null default now()
);
create table public.checklist_templates (
 id uuid primary key default gen_random_uuid(), title text not null, description text,
 recurrence_rule jsonb not null, target_time time, is_required boolean not null default true,
 is_active boolean not null default true, version integer not null default 1,
 created_at timestamptz not null default now(), created_by uuid references public.profiles(id)
);
create table public.checklist_assignments (
 id uuid primary key default gen_random_uuid(),
 template_id uuid not null references public.checklist_templates(id),
 employee_id uuid references public.profiles(id),
 starts_on date not null, ends_on date, is_active boolean not null default true,
 created_at timestamptz not null default now(), check(ends_on is null or ends_on >= starts_on)
);
create table public.checklist_occurrences (
 id uuid primary key default gen_random_uuid(),
 assignment_id uuid not null references public.checklist_assignments(id),
 template_id uuid not null references public.checklist_templates(id),
 employee_id uuid not null references public.profiles(id),
 scheduled_date date not null, title_snapshot text not null,
 required_snapshot boolean not null, target_time_snapshot time,
 status text not null default 'pending' check(status in ('pending','completed','waived')),
 completed_at timestamptz, completed_by uuid references public.profiles(id),
 unique(assignment_id, employee_id, scheduled_date)
);
create table public.tasks (
 id uuid primary key default gen_random_uuid(), title text not null, description text,
 is_recurring boolean not null default false, recurrence_rule jsonb,
 requires_approval boolean not null default false,
 priority text not null default 'normal' check(priority in ('low','normal','high','urgent')),
 is_active boolean not null default true, created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.task_assignees (
 task_id uuid not null references public.tasks(id), employee_id uuid not null references public.profiles(id),
 assigned_at timestamptz not null default now(), primary key(task_id, employee_id)
);
create table public.task_occurrences (
 id uuid primary key default gen_random_uuid(), task_id uuid not null references public.tasks(id),
 scheduled_date date not null, deadline_at timestamptz,
 status public.task_status not null default 'open', title_snapshot text not null,
 description_snapshot text, created_at timestamptz not null default now(),
 unique(task_id, scheduled_date)
);
create table public.task_occurrence_assignees (
 occurrence_id uuid not null references public.task_occurrences(id),
 employee_id uuid not null references public.profiles(id), primary key(occurrence_id, employee_id)
);
create table public.task_events (
 id uuid primary key default gen_random_uuid(), occurrence_id uuid not null references public.task_occurrences(id),
 actor_id uuid not null references public.profiles(id), event_type text not null,
 from_status public.task_status, to_status public.task_status, comment text,
 metadata jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create table public.daily_reports (
 id uuid primary key default gen_random_uuid(), employee_id uuid not null references public.profiles(id),
 report_date date not null, work_summary text not null, issues_blockers text, remarks text,
 submitted_at timestamptz not null default now(), unique(employee_id, report_date)
);
create table public.report_attachments (
 id uuid primary key default gen_random_uuid(), report_id uuid not null references public.daily_reports(id),
 storage_path text not null unique, original_filename text not null,
 mime_type text not null check(mime_type in ('image/jpeg','image/png','application/pdf')),
 size_bytes bigint not null check(size_bytes > 0 and size_bytes <= 10485760),
 created_at timestamptz not null default now()
);
create table public.notification_rules (
 id uuid primary key default gen_random_uuid(), task_id uuid not null references public.tasks(id),
 channel text not null check(channel in ('in_app','push')), trigger_rule jsonb not null,
 is_active boolean not null default true, created_at timestamptz not null default now()
);
create table public.notifications (
 id uuid primary key default gen_random_uuid(), recipient_id uuid not null references public.profiles(id),
 title text not null, body text not null, payload jsonb not null default '{}'::jsonb,
 read_at timestamptz, sent_at timestamptz, idempotency_key text unique,
 created_at timestamptz not null default now()
);
create table public.audit_logs (
 id uuid primary key default gen_random_uuid(), actor_id uuid references public.profiles(id),
 action text not null, entity_type text not null, entity_id uuid,
 before_data jsonb, after_data jsonb, reason text, created_at timestamptz not null default now()
);

-- RLS is enabled. Add restrictive, role-aware policies before connecting clients.
do $$
declare t text;
begin
 foreach t in array array['profiles','workplaces','employee_workplaces','attendance_events',
 'attendance_corrections','checklist_templates','checklist_assignments','checklist_occurrences',
 'tasks','task_assignees','task_occurrences','task_occurrence_assignees','task_events',
 'daily_reports','report_attachments','notification_rules','notifications','audit_logs']
 loop execute format('alter table public.%I enable row level security', t); end loop;
end $$;
