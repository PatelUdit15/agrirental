-- Phase 2 strictly additive migration for Daksh (Super Admin, Owner & Accountant)
-- SAFE for shared integration DB: NEVER modifies or drops teammates' tables.

-- 1. Extend SubsidyStatus enum with UNDER_REVIEW and PARTIALLY_RECEIVED
ALTER TYPE "SubsidyStatus" ADD VALUE IF NOT EXISTS 'UNDER_REVIEW';
ALTER TYPE "SubsidyStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_RECEIVED';

-- 2. Add reason column to audit_logs
ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "reason" TEXT;

-- 3. Add read/unread, retry, and dedupe fields to notifications
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "isRead" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "readAt" TIMESTAMP(3);
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "retryCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "lastError" TEXT;
ALTER TABLE "notifications" ADD COLUMN IF NOT EXISTS "dedupeKey" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "notifications_dedupeKey_key" ON "notifications"("dedupeKey");
CREATE INDEX IF NOT EXISTS "notifications_isRead_idx" ON "notifications"("isRead");

-- 4. Add allowances & deductions to payroll_items
ALTER TABLE "payroll_items" ADD COLUMN IF NOT EXISTS "allowancesAmount" DECIMAL(14,2) NOT NULL DEFAULT 0;
ALTER TABLE "payroll_items" ADD COLUMN IF NOT EXISTS "deductionsAmount" DECIMAL(14,2) NOT NULL DEFAULT 0;

-- 5. Add supportingDocs metadata to expenses
ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "supportingDocs" JSONB;

-- 6. Create Daksh-owned DepositLedgerEntry table (authoritative financial ledger for portable tool deposits)
-- Note: Rohit owns tool_rentals & physical inspection; Daksh owns authoritative financial settlement ledger.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DepositSettlementStatus') THEN
    CREATE TYPE "DepositSettlementStatus" AS ENUM ('HELD', 'SETTLED_PENDING_REFUND', 'REFUNDED', 'FORFEITED');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "deposit_ledger_entries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "settlementNumber" TEXT NOT NULL,
  "toolRentalId" TEXT NOT NULL,
  "toolRentalCode" TEXT,
  "rohitDepositId" TEXT,
  "farmerId" TEXT NOT NULL,
  "farmerNameSnapshot" TEXT NOT NULL,
  "villageNameSnapshot" TEXT,
  "equipmentId" TEXT,
  "equipmentCodeSnapshot" TEXT,
  "equipmentNameSnapshot" TEXT,
  "normalRentalCharge" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "lateRentalCharge" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "approvedDamageCharge" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "totalCharges" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "depositCollected" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "depositDeduction" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "depositRefundDue" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "depositRefundConfirmed" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "excessDamagePayable" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "priorRentalPaid" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "remainingRentalPayable" DECIMAL(14,2) NOT NULL DEFAULT 0,
  "status" "DepositSettlementStatus" NOT NULL DEFAULT 'HELD',
  "linkedInvoiceId" UUID,
  "refundMethod" TEXT,
  "refundReference" TEXT,
  "refundedAt" TIMESTAMP(3),
  "refundConfirmedById" UUID,
  "settledAt" TIMESTAMP(3),
  "settledById" UUID,
  "notes" TEXT,
  "idempotencyKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "deposit_ledger_entries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "deposit_ledger_entries_settlementNumber_key" ON "deposit_ledger_entries"("settlementNumber");
CREATE UNIQUE INDEX IF NOT EXISTS "deposit_ledger_entries_toolRentalId_key" ON "deposit_ledger_entries"("toolRentalId");
CREATE UNIQUE INDEX IF NOT EXISTS "deposit_ledger_entries_idempotencyKey_key" ON "deposit_ledger_entries"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "deposit_ledger_entries_farmerId_idx" ON "deposit_ledger_entries"("farmerId");
CREATE INDEX IF NOT EXISTS "deposit_ledger_entries_status_idx" ON "deposit_ledger_entries"("status");
