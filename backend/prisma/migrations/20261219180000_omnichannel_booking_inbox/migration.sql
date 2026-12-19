-- Strictly additive migration for Intelligent Farmer Onboarding & Omnichannel Booking System
-- Reuses existing live tables: farmers, fields, villages, unit_conversions, inquiries,
-- callback_tasks, booking_status_history, farmer_groups, farmer_group_members,
-- group_bookings, bookings, booking_queue, resource_allocations, notifications, audit_logs.

CREATE TABLE IF NOT EXISTS "communication_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "provider" VARCHAR(60) NOT NULL DEFAULT 'SANDBOX',
  "channel" VARCHAR(40) NOT NULL,
  "external_event_id" VARCHAR(160) NOT NULL,
  "idempotency_key" VARCHAR(160) NOT NULL,
  "event_type" VARCHAR(60) NOT NULL,
  "phone" VARCHAR(30),
  "payload" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "status" VARCHAR(30) NOT NULL DEFAULT 'RECEIVED',
  "retry_count" INTEGER NOT NULL DEFAULT 0,
  "error_message" TEXT,
  "is_simulated" BOOLEAN NOT NULL DEFAULT true,
  "inquiry_id" UUID,
  "callback_task_id" UUID,
  "processed_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "communication_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "communication_events_provider_external_event_id_key" ON "communication_events"("provider", "external_event_id");
CREATE UNIQUE INDEX IF NOT EXISTS "communication_events_idempotency_key_key" ON "communication_events"("idempotency_key");
CREATE INDEX IF NOT EXISTS "communication_events_status_idx" ON "communication_events"("status");
CREATE INDEX IF NOT EXISTS "communication_events_phone_idx" ON "communication_events"("phone");

CREATE TABLE IF NOT EXISTS "voice_transcriptions" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "inquiry_id" UUID,
  "provider" VARCHAR(40) NOT NULL DEFAULT 'RULE_ENGINE',
  "audio_url" VARCHAR(500),
  "audio_mime_type" VARCHAR(80),
  "transcript" TEXT NOT NULL,
  "detected_language" VARCHAR(30) NOT NULL DEFAULT 'hi-IN',
  "confidence_score" NUMERIC(5, 4) NOT NULL DEFAULT 0.0,
  "extracted_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "missing_fields" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "needs_manual_review" BOOLEAN NOT NULL DEFAULT true,
  "status" VARCHAR(30) NOT NULL DEFAULT 'PROCESSED',
  "error_message" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "voice_transcriptions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "voice_transcriptions_inquiry_id_idx" ON "voice_transcriptions"("inquiry_id");
CREATE INDEX IF NOT EXISTS "voice_transcriptions_needs_manual_review_idx" ON "voice_transcriptions"("needs_manual_review");
