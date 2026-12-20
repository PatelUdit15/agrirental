-- Additive-only migration extending twilio_voice_sessions with full IVR stage & auth tracking.
-- Does NOT modify, truncate, or delete any existing rows or unrelated tables.

ALTER TABLE twilio_voice_sessions
  ADD COLUMN IF NOT EXISTS current_stage VARCHAR(32) NOT NULL DEFAULT 'ENTRY',
  ADD COLUMN IF NOT EXISTS selected_service_digit VARCHAR(8),
  ADD COLUMN IF NOT EXISTS selected_date_opt VARCHAR(8),
  ADD COLUMN IF NOT EXISTS confirmation_status VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS auth_method VARCHAR(32),
  ADD COLUMN IF NOT EXISTS verified_call_status VARCHAR(32),
  ADD COLUMN IF NOT EXISTS call_duration_seconds INTEGER,
  ADD COLUMN IF NOT EXISTS farmer_group_id UUID,
  ADD COLUMN IF NOT EXISTS field_count INTEGER;

CREATE INDEX IF NOT EXISTS idx_twilio_voice_sessions_stage ON twilio_voice_sessions (current_stage);
