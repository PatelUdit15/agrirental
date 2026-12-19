-- Additive-Only Migration: Exotel Telephony Integration (Booking Manager)
-- Creates call_logs and callback_tasks without modifying or deleting any existing tables/data.

CREATE TABLE IF NOT EXISTS "call_logs" (
  "id" UUID NOT NULL,
  "provider" VARCHAR(30) NOT NULL DEFAULT 'exotel',
  "call_sid" VARCHAR(120) NOT NULL,
  "direction" VARCHAR(30) NOT NULL DEFAULT 'incoming',
  "call_from_raw" VARCHAR(40),
  "call_from_normalized" VARCHAR(20) NOT NULL,
  "call_to" VARCHAR(40),
  "dial_whom_number" VARCHAR(40),
  "call_status" VARCHAR(40) NOT NULL DEFAULT 'ringing',
  "call_type" VARCHAR(40),
  "duration_seconds" INTEGER,
  "recording_url" TEXT,
  "farmer_id" UUID,
  "inquiry_id" UUID,
  "is_missed_call" BOOLEAN NOT NULL DEFAULT true,
  "is_simulated" BOOLEAN NOT NULL DEFAULT false,
  "raw_payload" JSONB,
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ended_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "call_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "call_logs_call_sid_key" UNIQUE ("call_sid"),
  CONSTRAINT "call_logs_farmer_id_fkey" FOREIGN KEY ("farmer_id") REFERENCES "farmers"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "call_logs_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "inquiries"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "call_logs_call_from_norm_idx" ON "call_logs"("call_from_normalized");
CREATE INDEX IF NOT EXISTS "call_logs_call_status_idx" ON "call_logs"("call_status");
CREATE INDEX IF NOT EXISTS "call_logs_farmer_id_idx" ON "call_logs"("farmer_id");
CREATE INDEX IF NOT EXISTS "call_logs_created_at_idx" ON "call_logs"("created_at");

CREATE TABLE IF NOT EXISTS "callback_tasks" (
  "id" UUID NOT NULL,
  "task_code" VARCHAR(40) NOT NULL,
  "provider" VARCHAR(30) NOT NULL DEFAULT 'exotel',
  "call_sid" VARCHAR(120) NOT NULL,
  "call_log_id" UUID,
  "inquiry_id" UUID,
  "farmer_id" UUID,
  "caller_phone" VARCHAR(20) NOT NULL,
  "caller_name" VARCHAR(160),
  "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  "priority" VARCHAR(20) NOT NULL DEFAULT 'HIGH',
  "assigned_to_user_id" VARCHAR(100),
  "attempt_count" INTEGER NOT NULL DEFAULT 0,
  "last_attempt_at" TIMESTAMPTZ(6),
  "scheduled_for" TIMESTAMPTZ(6),
  "outcome" VARCHAR(100),
  "notes" TEXT,
  "is_simulated" BOOLEAN NOT NULL DEFAULT false,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "callback_tasks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "callback_tasks_task_code_key" UNIQUE ("task_code"),
  CONSTRAINT "callback_tasks_call_sid_key" UNIQUE ("call_sid"),
  CONSTRAINT "callback_tasks_call_log_id_fkey" FOREIGN KEY ("call_log_id") REFERENCES "call_logs"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "callback_tasks_inquiry_id_fkey" FOREIGN KEY ("inquiry_id") REFERENCES "inquiries"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "callback_tasks_farmer_id_fkey" FOREIGN KEY ("farmer_id") REFERENCES "farmers"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "callback_tasks_status_idx" ON "callback_tasks"("status");
CREATE INDEX IF NOT EXISTS "callback_tasks_caller_phone_idx" ON "callback_tasks"("caller_phone");
CREATE INDEX IF NOT EXISTS "callback_tasks_created_at_idx" ON "callback_tasks"("created_at");
