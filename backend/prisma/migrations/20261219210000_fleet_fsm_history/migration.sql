-- Strictly additive migration for Fleet Manager FSM & Status History
-- Safe for shared integration DB: NEVER drops or modifies existing teammate columns/constraints.

ALTER TABLE "equipment"
  ADD COLUMN IF NOT EXISTS "fleet_status" VARCHAR(30) NOT NULL DEFAULT 'AVAILABLE',
  ADD COLUMN IF NOT EXISTS "current_village_id" UUID;

CREATE INDEX IF NOT EXISTS "equipment_fleet_status_idx" ON "equipment"("fleet_status");

-- Backfill fleet_status honestly from existing Rohit condition enum (without touching condition)
UPDATE "equipment"
SET "fleet_status" = CASE
  WHEN "condition"::text = 'BREAKDOWN' THEN 'BREAKDOWN'
  WHEN "condition"::text = 'UNDER_MAINTENANCE' THEN 'MAINTENANCE'
  WHEN "condition"::text = 'RETIRED' THEN 'INACTIVE'
  ELSE 'AVAILABLE'
END
WHERE "fleet_status" = 'AVAILABLE' AND "condition"::text <> 'ACTIVE';

-- Immutable machine status transition history (FSM audit trail)
CREATE TABLE IF NOT EXISTS "fleet_machine_status_history" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "equipment_id" UUID NOT NULL,
  "from_status" VARCHAR(30) NOT NULL,
  "to_status" VARCHAR(30) NOT NULL,
  "reason" TEXT,
  "booking_id" UUID,
  "job_id" UUID,
  "actor_id" UUID,
  "actor_name" VARCHAR(160),
  "actor_role" VARCHAR(60),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fleet_machine_status_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "fleet_machine_status_history_eq_idx"
  ON "fleet_machine_status_history"("equipment_id", "created_at" DESC);
