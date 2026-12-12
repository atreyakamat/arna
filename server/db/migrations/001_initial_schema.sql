-- 001_initial_schema.sql
-- Normalized SQLite schema for MORII Operations (UTC ISO-8601 timestamps)

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE, -- MANAGEMENT | SUPERVISOR | EMPLOYEE
  name TEXT NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS properties (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  location_label TEXT NOT NULL,
  is_office_wide INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role_id TEXT NOT NULL REFERENCES roles(id),
  department_id TEXT NOT NULL REFERENCES departments(id),
  role_title TEXT NOT NULL,
  is_demo_placeholder INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  assignee_id TEXT NOT NULL REFERENCES users(id),
  created_by_id TEXT NOT NULL REFERENCES users(id),
  department_id TEXT NOT NULL REFERENCES departments(id),
  property_id TEXT NOT NULL REFERENCES properties(id),
  priority TEXT NOT NULL CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
  status TEXT NOT NULL CHECK (status IN ('NEW', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'VERIFIED', 'BLOCKED', 'REOPENED', 'CANCELLED')),
  original_due_at TEXT NOT NULL,
  revised_due_at TEXT,
  revision_reason TEXT,
  revised_by_id TEXT REFERENCES users(id),
  revised_at TEXT,
  reviewer_id TEXT REFERENCES users(id),
  evidence_required TEXT NOT NULL DEFAULT 'Completion note',
  is_evidence_mandatory INTEGER NOT NULL DEFAULT 0,
  blocker_reason TEXT,
  cancellation_reason TEXT,
  completion_notes TEXT,
  verification_status TEXT NOT NULL DEFAULT 'NOT_SUBMITTED' CHECK (verification_status IN ('NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED', 'REOPENED')),
  verification_comments TEXT,
  source_channel TEXT NOT NULL DEFAULT 'WEB',
  is_demo_record INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  accepted_at TEXT,
  submitted_at TEXT,
  verified_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_property ON tasks(property_id);
CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(original_due_at, revised_due_at);

CREATE TABLE IF NOT EXISTS task_comments (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL REFERENCES users(id),
  comment TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_status_history (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_task_history_task ON task_status_history(task_id);

CREATE TABLE IF NOT EXISTS task_evidence (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  storage_path TEXT,
  file_type TEXT NOT NULL CHECK (file_type IN ('photo', 'video', 'document', 'demo-placeholder')),
  summary TEXT NOT NULL,
  uploaded_by_id TEXT NOT NULL REFERENCES users(id),
  uploaded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_task_evidence_task ON task_evidence(task_id);

CREATE TABLE IF NOT EXISTS recurring_task_templates (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES departments(id),
  default_assignee_id TEXT REFERENCES users(id),
  cadence TEXT NOT NULL DEFAULT 'DAILY',
  is_approved INTEGER NOT NULL DEFAULT 0,
  approval_status TEXT NOT NULL CHECK (approval_status IN ('APPROVED', 'PROPOSED_UNAPPROVED')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS recurring_task_instances (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES recurring_task_templates(id),
  template_code TEXT NOT NULL,
  instance_date TEXT NOT NULL, -- YYYY-MM-DD in Asia/Kolkata
  assignee_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'IN_PROGRESS', 'SUBMITTED', 'VERIFIED', 'REOPENED', 'COMPLETED')),
  call_count INTEGER NOT NULL DEFAULT 0,
  callback_count INTEGER NOT NULL DEFAULT 0,
  pending_callback_count INTEGER NOT NULL DEFAULT 0,
  after_hours_calls_checked INTEGER NOT NULL DEFAULT 0,
  callback_summary TEXT,
  unresolved_callers TEXT,
  attendance_checked INTEGER NOT NULL DEFAULT 0,
  previous_day_reports_reviewed INTEGER NOT NULL DEFAULT 0,
  reporting_out_times_checked INTEGER NOT NULL DEFAULT 0,
  reviewed_record_count INTEGER NOT NULL DEFAULT 0,
  exceptions_recorded TEXT,
  notes TEXT,
  evidence_note TEXT,
  submitted_at TEXT,
  reviewer_id TEXT REFERENCES users(id),
  verified_at TEXT,
  verification_notes TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(template_id, instance_date)
);

CREATE TABLE IF NOT EXISTS attendance_records (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES users(id),
  attendance_date TEXT NOT NULL, -- YYYY-MM-DD in Asia/Kolkata
  property_id TEXT NOT NULL REFERENCES properties(id),
  check_in_at TEXT,
  check_out_at TEXT,
  is_late_check_in INTEGER NOT NULL DEFAULT 0,
  corrections_json TEXT NOT NULL DEFAULT '[]',
  reviewed_by_admin INTEGER NOT NULL DEFAULT 0,
  admin_review_notes TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(employee_id, attendance_date)
);

CREATE TABLE IF NOT EXISTS daily_work_reports (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES users(id),
  report_date TEXT NOT NULL, -- YYYY-MM-DD in Asia/Kolkata
  submitted_at TEXT NOT NULL,
  completed_task_ids_json TEXT NOT NULL DEFAULT '[]',
  pending_task_ids_json TEXT NOT NULL DEFAULT '[]',
  blockers TEXT NOT NULL DEFAULT 'None',
  work_summary TEXT NOT NULL,
  reviewed_by_admin INTEGER NOT NULL DEFAULT 0,
  admin_exception_note TEXT,
  UNIQUE(employee_id, report_date)
);

CREATE TABLE IF NOT EXISTS verification_records (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('TASK', 'RECURRING')),
  entity_id TEXT NOT NULL,
  reviewer_id TEXT NOT NULL REFERENCES users(id),
  decision TEXT NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED', 'REOPENED')),
  comments TEXT NOT NULL,
  verified_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_verification_entity ON verification_records(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  recipient_id TEXT REFERENCES users(id),
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  related_entity_type TEXT,
  related_entity_id TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('IN_APP', 'WHATSAPP_SIMULATED')),
  delivery_status TEXT NOT NULL DEFAULT 'CREATED' CHECK (delivery_status IN ('CREATED', 'SIMULATED_SENT', 'FAILED', 'READ')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_id, is_read);

CREATE TABLE IF NOT EXISTS integration_connections (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL UNIQUE CHECK (provider IN ('WHATSAPP', 'MYOPERATOR', 'EASY_HOTEL', 'ACCOUNTS')),
  display_name TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('SIMULATED', 'CSV_IMPORT', 'LIVE_API')),
  connection_status TEXT NOT NULL DEFAULT 'DISCONNECTED' CHECK (connection_status IN ('DISCONNECTED', 'DEMO_READY', 'CONNECTED', 'ERROR')),
  configuration_status TEXT NOT NULL,
  last_attempted_sync TEXT,
  last_successful_sync TEXT,
  imported_record_count INTEGER NOT NULL DEFAULT 0,
  error_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS integration_imports (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  file_name TEXT NOT NULL,
  total_rows INTEGER NOT NULL,
  imported_count INTEGER NOT NULL,
  duplicate_count INTEGER NOT NULL,
  rejected_count INTEGER NOT NULL,
  column_mapping_json TEXT NOT NULL,
  errors_json TEXT NOT NULL DEFAULT '[]',
  imported_by_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS integration_sync_logs (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  action TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'WARNING', 'ERROR')),
  records_processed INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);

CREATE TABLE IF NOT EXISTS application_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
