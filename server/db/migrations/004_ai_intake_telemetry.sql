-- 004_ai_intake_telemetry.sql
-- Tracks original deadline expressions, evidence types, fallback status, and STT/LLM telemetry

ALTER TABLE tasks ADD COLUMN original_deadline_expression TEXT;

ALTER TABLE task_intake_records ADD COLUMN original_deadline_expression TEXT;
ALTER TABLE task_intake_records ADD COLUMN evidence_type TEXT;
ALTER TABLE task_intake_records ADD COLUMN clarification_questions_json TEXT;
ALTER TABLE task_intake_records ADD COLUMN fallback_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE task_intake_records ADD COLUMN fallback_reason TEXT;
ALTER TABLE task_intake_records ADD COLUMN inference_duration_ms INTEGER;
ALTER TABLE task_intake_records ADD COLUMN stt_provider TEXT;
ALTER TABLE task_intake_records ADD COLUMN stt_model TEXT;
ALTER TABLE task_intake_records ADD COLUMN detected_language TEXT;
