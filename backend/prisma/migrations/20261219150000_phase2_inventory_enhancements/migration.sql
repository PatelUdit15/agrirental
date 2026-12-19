-- Phase 2 Additive Migration — Rohit (Inventory Manager & Mechanic)
-- Strictly additive ALTERs on Rohit-owned tables only. Zero destructive statements.

ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'MAINTENANCE_CONSUMPTION';
ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'DAMAGED_STOCK';
ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'WRITE_OFF';

ALTER TABLE "tool_rentals"
  ADD COLUMN IF NOT EXISTS "depositConfirmed" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "depositPaymentRef" TEXT,
  ADD COLUMN IF NOT EXISTS "farmerAcknowledged" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "previouslyPaidAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "remainingRentalPayable" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "refundStatus" TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
  ADD COLUMN IF NOT EXISTS "refundConfirmedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "damageApprovedById" TEXT,
  ADD COLUMN IF NOT EXISTS "damageApprovedAt" TIMESTAMP(3);

ALTER TABLE "tool_inspections"
  ADD COLUMN IF NOT EXISTS "checklist" JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS "preExistingDamage" TEXT;

ALTER TABLE "fuel_logs"
  ADD COLUMN IF NOT EXISTS "fuelStation" TEXT,
  ADD COLUMN IF NOT EXISTS "approvalStatus" TEXT NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS "expenseId" TEXT,
  ADD COLUMN IF NOT EXISTS "expenseSyncedAt" TIMESTAMP(3);

ALTER TABLE "breakdown_reports"
  ADD COLUMN IF NOT EXISTS "breakdownCategory" TEXT;

ALTER TABLE "repair_tasks"
  ADD COLUMN IF NOT EXISTS "rootCause" TEXT,
  ADD COLUMN IF NOT EXISTS "repairInstructions" TEXT,
  ADD COLUMN IF NOT EXISTS "labourHours" DECIMAL(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "externalRepairCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "safetyInspectionResult" TEXT,
  ADD COLUMN IF NOT EXISTS "expenseId" TEXT,
  ADD COLUMN IF NOT EXISTS "expenseSyncedAt" TIMESTAMP(3);

ALTER TABLE "maintenance_records"
  ADD COLUMN IF NOT EXISTS "safetyCheckApproved" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "safetyApprovedById" TEXT,
  ADD COLUMN IF NOT EXISTS "expenseId" TEXT,
  ADD COLUMN IF NOT EXISTS "expenseSyncedAt" TIMESTAMP(3);

ALTER TABLE "stock_movements"
  ADD COLUMN IF NOT EXISTS "previousStock" DECIMAL(10,2) NOT NULL DEFAULT 0;

ALTER TABLE "purchase_orders"
  ADD COLUMN IF NOT EXISTS "expenseId" TEXT,
  ADD COLUMN IF NOT EXISTS "expenseSyncedAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "tool_rentals_refundStatus_idx" ON "tool_rentals"("refundStatus");
CREATE INDEX IF NOT EXISTS "fuel_logs_approvalStatus_idx" ON "fuel_logs"("approvalStatus");
CREATE INDEX IF NOT EXISTS "repair_tasks_expenseId_idx" ON "repair_tasks"("expenseId");
