-- Phase 3 strictly additive migration for Daksh (Super Admin, Owner & Accountant)
-- SAFE for shared integration DB: NEVER modifies or drops teammates' tables.

-- 1. Extend ExpenseCategory with LUBRICANTS and ADMINISTRATIVE
ALTER TYPE "ExpenseCategory" ADD VALUE IF NOT EXISTS 'LUBRICANTS';
ALTER TYPE "ExpenseCategory" ADD VALUE IF NOT EXISTS 'ADMINISTRATIVE';

-- 2. Extend ExpenseStatus with REJECTED
ALTER TYPE "ExpenseStatus" ADD VALUE IF NOT EXISTS 'REJECTED';

-- 3. Add module and requestRef columns to audit_logs for module/request filtering
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "module" TEXT;
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "requestRef" TEXT;
CREATE INDEX IF NOT EXISTS "audit_logs_module_idx" ON "audit_logs"("module");
CREATE INDEX IF NOT EXISTS "audit_logs_actorRole_idx" ON "audit_logs"("actorRole");

-- 4. Add approval/rejection & payment status fields to expenses
ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "paymentStatus" TEXT NOT NULL DEFAULT 'PAID';
ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "rejectedAt" TIMESTAMP(3);
ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "rejectedById" UUID;
ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "rejectionReason" TEXT;

-- 5. Add ProcessedEvent table for durable cross-module event idempotency, retries & reconciliation
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'ProcessedEventStatus') THEN
    CREATE TYPE "ProcessedEventStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'FAILED', 'RETRYING');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "processed_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "eventId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "sourceModule" TEXT NOT NULL,
  "sourceEntityType" TEXT,
  "sourceEntityRef" TEXT,
  "eventVersion" INTEGER NOT NULL DEFAULT 1,
  "eventTimestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "payload" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "status" "ProcessedEventStatus" NOT NULL DEFAULT 'RECEIVED',
  "resultRef" TEXT,
  "errorMessage" TEXT,
  "retryCount" INTEGER NOT NULL DEFAULT 0,
  "processedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "processed_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "processed_events_eventId_key" ON "processed_events"("eventId");
CREATE INDEX IF NOT EXISTS "processed_events_eventType_status_idx" ON "processed_events"("eventType", "status");
CREATE INDEX IF NOT EXISTS "processed_events_sourceModule_sourceEntityRef_idx" ON "processed_events"("sourceModule", "sourceEntityRef");
