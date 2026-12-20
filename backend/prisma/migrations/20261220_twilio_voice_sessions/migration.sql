-- Additive-only migration for Twilio Voice Phase 2 call sessions.
-- Does NOT modify, truncate, or delete any existing tables or rows.

CREATE TABLE IF NOT EXISTS twilio_voice_sessions (
  id UUID PRIMARY KEY,
  token_hash VARCHAR(128) NOT NULL UNIQUE,
  call_sid VARCHAR(64) UNIQUE,
  scenario VARCHAR(40) NOT NULL DEFAULT 'COLLECT_REQUIREMENTS',
  farmer_id UUID REFERENCES farmers(id) ON DELETE SET NULL,
  booking_id UUID,
  target_phone_e164 VARCHAR(20) NOT NULL,
  target_phone_normalized VARCHAR(15) NOT NULL,
  preferred_language VARCHAR(8) DEFAULT 'hi',
  status VARCHAR(32) NOT NULL DEFAULT 'CREATED',
  initiation_mode VARCHAR(32) NOT NULL DEFAULT 'CONSOLE_ASSISTED',
  consent_confirmed BOOLEAN NOT NULL DEFAULT false,
  consent_at TIMESTAMPTZ,
  collected_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  inquiry_id UUID REFERENCES inquiries(id) ON DELETE SET NULL,
  created_by_user_id VARCHAR(64),
  error_message TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_twilio_voice_sessions_farmer ON twilio_voice_sessions (farmer_id);
CREATE INDEX IF NOT EXISTS idx_twilio_voice_sessions_status ON twilio_voice_sessions (status);
CREATE INDEX IF NOT EXISTS idx_twilio_voice_sessions_expires ON twilio_voice_sessions (expires_at);
