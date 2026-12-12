-- 002_operational_records.sql
-- Imported operational records (MyOperator, Easy Hotel, Accounts CSV) and simulated WhatsApp log

CREATE TABLE IF NOT EXISTS myoperator_call_logs (
  id TEXT PRIMARY KEY,
  external_call_id TEXT NOT NULL UNIQUE,
  caller_number TEXT NOT NULL,
  call_time TEXT NOT NULL,
  call_status TEXT NOT NULL,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  is_after_hours INTEGER NOT NULL DEFAULT 0,
  property_hint TEXT,
  notes TEXT,
  callback_completed INTEGER NOT NULL DEFAULT 0,
  linked_rr01_id TEXT REFERENCES recurring_task_instances(id),
  import_id TEXT REFERENCES integration_imports(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS easy_hotel_bookings (
  id TEXT PRIMARY KEY,
  booking_ref TEXT NOT NULL UNIQUE,
  property_id TEXT REFERENCES properties(id),
  property_name TEXT NOT NULL,
  arrival_date TEXT NOT NULL,
  departure_date TEXT NOT NULL,
  booking_status TEXT NOT NULL,
  room_category TEXT,
  guest_count INTEGER NOT NULL DEFAULT 1,
  source_channel TEXT,
  import_id TEXT REFERENCES integration_imports(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts_csv_entries (
  id TEXT PRIMARY KEY,
  voucher_ref TEXT NOT NULL UNIQUE,
  entry_date TEXT NOT NULL,
  property_name TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_inr REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  notes TEXT,
  import_id TEXT REFERENCES integration_imports(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id TEXT PRIMARY KEY,
  direction TEXT NOT NULL CHECK (direction IN ('INBOUND', 'OUTBOUND_SIMULATED', 'SYSTEM_BOT')),
  sender_role TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  related_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  is_simulated INTEGER NOT NULL DEFAULT 1,
  delivery_status TEXT NOT NULL DEFAULT 'SIMULATED',
  created_at TEXT NOT NULL
);
