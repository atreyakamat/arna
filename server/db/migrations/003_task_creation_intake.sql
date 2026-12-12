-- 003_task_creation_intake.sql
-- Adds structured intake audit trail & task dependency/instruction fields

ALTER TABLE tasks ADD COLUMN dependencies TEXT;
ALTER TABLE tasks ADD COLUMN additional_instructions TEXT;
ALTER TABLE tasks ADD COLUMN input_mode TEXT NOT NULL DEFAULT 'MANUAL';
ALTER TABLE tasks ADD COLUMN original_instruction TEXT;

CREATE TABLE IF NOT EXISTS task_intake_records (
  id TEXT PRIMARY KEY,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  input_mode TEXT NOT NULL CHECK (input_mode IN ('MANUAL', 'TEXT_INSTRUCTION', 'VOICE_INSTRUCTION')),
  original_text TEXT NOT NULL,
  raw_transcript TEXT,
  audio_duration_sec REAL,
  extracted_json TEXT NOT NULL,
  final_confirmed_json TEXT,
  ai_provider TEXT NOT NULL,
  ai_model TEXT,
  created_by_id TEXT NOT NULL REFERENCES users(id),
  confirmed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_task_intake_task ON task_intake_records(task_id);
