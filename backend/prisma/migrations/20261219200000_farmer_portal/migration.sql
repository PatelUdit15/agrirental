-- Strictly additive migration for Farmer Role & Self-Service Portal
-- Safe for shared integration DB: NEVER drops or modifies teammate tables.
-- Reuses existing live tables: farmers, fields, villages, unit_conversions,
-- rental_services, group_rates, farmer_groups, farmer_group_members,
-- group_bookings, bookings, booking_rate_snapshots, booking_queue,
-- booking_status_history, resource_allocations, weather_records,
-- reschedule_history, linked_bookings, jobs, job_meter_readings,
-- job_area_measurements, job_downtimes, job_photos, job_verifications,
-- job_disputes, approved_work_hours, tool_rentals, tool_inspections,
-- deposits, deposit_settlements, invoices, invoice_items, payments,
-- payment_allocations, financial_transactions, notifications, audit_logs.

ALTER TYPE "RoleCode" ADD VALUE IF NOT EXISTS 'FARMER';

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "farmer_id" UUID,
  ADD COLUMN IF NOT EXISTS "preferred_language" VARCHAR(5) DEFAULT 'hi';

CREATE INDEX IF NOT EXISTS "users_farmer_id_idx" ON "users"("farmer_id");

-- Farmer-initiated requests to rent available portable tools (approved & checked out by Inventory Manager)
CREATE TABLE IF NOT EXISTS "farmer_tool_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "request_code" VARCHAR(40) NOT NULL,
  "farmer_id" UUID NOT NULL,
  "equipment_id" UUID NOT NULL,
  "requested_start_date" TIMESTAMPTZ(6) NOT NULL,
  "requested_days" INTEGER NOT NULL DEFAULT 1,
  "estimated_rental_amount" DECIMAL(12, 2) NOT NULL DEFAULT 0,
  "estimated_deposit_amount" DECIMAL(12, 2) NOT NULL DEFAULT 1000,
  "notes" TEXT,
  "status" VARCHAR(30) NOT NULL DEFAULT 'REQUESTED',
  "linked_tool_rental_id" UUID,
  "idempotency_key" VARCHAR(120),
  "created_by_user_id" UUID,
  "reviewed_by_user_id" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "rejection_reason" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "farmer_tool_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "farmer_tool_requests_request_code_key" UNIQUE ("request_code")
);

CREATE UNIQUE INDEX IF NOT EXISTS "farmer_tool_requests_idempotency_key_key"
  ON "farmer_tool_requests"("idempotency_key") WHERE "idempotency_key" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "farmer_tool_requests_farmer_id_idx" ON "farmer_tool_requests"("farmer_id");
CREATE INDEX IF NOT EXISTS "farmer_tool_requests_equipment_id_idx" ON "farmer_tool_requests"("equipment_id");
CREATE INDEX IF NOT EXISTS "farmer_tool_requests_status_idx" ON "farmer_tool_requests"("status");

-- Farmer-initiated reschedule requests (never bypass Fleet Manager queue/availability rules)
CREATE TABLE IF NOT EXISTS "farmer_reschedule_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "request_code" VARCHAR(40) NOT NULL,
  "booking_id" UUID NOT NULL,
  "farmer_id" UUID NOT NULL,
  "current_start" TIMESTAMPTZ(6) NOT NULL,
  "requested_start" TIMESTAMPTZ(6) NOT NULL,
  "reason" TEXT NOT NULL,
  "status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  "reviewed_by_user_id" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "review_notes" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "farmer_reschedule_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "farmer_reschedule_requests_request_code_key" UNIQUE ("request_code")
);

CREATE INDEX IF NOT EXISTS "farmer_reschedule_requests_booking_id_idx" ON "farmer_reschedule_requests"("booking_id");
CREATE INDEX IF NOT EXISTS "farmer_reschedule_requests_farmer_id_idx" ON "farmer_reschedule_requests"("farmer_id");
CREATE INDEX IF NOT EXISTS "farmer_reschedule_requests_status_idx" ON "farmer_reschedule_requests"("status");
