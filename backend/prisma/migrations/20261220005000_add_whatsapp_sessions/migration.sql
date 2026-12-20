-- Safe additive migration: WhatsApp chatbot session state (does not touch any existing tables)
CREATE TABLE IF NOT EXISTS "whatsapp_sessions" (
    "phone" VARCHAR(32) NOT NULL,
    "language" VARCHAR(8) NOT NULL DEFAULT 'en',
    "step" VARCHAR(32) NOT NULL DEFAULT 'IDLE',
    "draft" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "last_message_id" VARCHAR(160),
    "processed_message_ids" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "whatsapp_sessions_pkey" PRIMARY KEY ("phone")
);

CREATE INDEX IF NOT EXISTS "whatsapp_sessions_updated_at_idx" ON "whatsapp_sessions"("updated_at");
