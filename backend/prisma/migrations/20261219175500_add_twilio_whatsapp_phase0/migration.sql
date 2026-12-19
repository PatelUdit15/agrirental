-- Additive-Only Migration: Twilio WhatsApp Phase 0 (MessageSid deduplication)
CREATE TABLE IF NOT EXISTS "whatsapp_messages" (
  "id" UUID NOT NULL,
  "provider" VARCHAR(30) NOT NULL DEFAULT 'twilio',
  "message_sid" VARCHAR(120) NOT NULL,
  "from_number" VARCHAR(60) NOT NULL,
  "to_number" VARCHAR(60),
  "profile_name" VARCHAR(160),
  "body" TEXT,
  "num_media" INTEGER NOT NULL DEFAULT 0,
  "reply_sent" TEXT,
  "is_simulated" BOOLEAN NOT NULL DEFAULT false,
  "raw_payload" JSONB,
  "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "whatsapp_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "whatsapp_messages_message_sid_key" UNIQUE ("message_sid")
);

CREATE INDEX IF NOT EXISTS "whatsapp_messages_from_idx" ON "whatsapp_messages"("from_number");
CREATE INDEX IF NOT EXISTS "whatsapp_messages_received_at_idx" ON "whatsapp_messages"("received_at");
