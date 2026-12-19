-- Strictly additive migration for Super Admin Master Data & Rental Pricing Restructure
-- SAFE for shared integration DB: NEVER modifies or drops existing teammate tables.
-- Reuses existing live tables: villages, village_travel_times, unit_conversions,
-- equipment_types, rental_services, group_rates, farmer_groups, system_settings.

-- 1. Add INSURANCE to ExpenseCategory enum
ALTER TYPE "ExpenseCategory" ADD VALUE IF NOT EXISTS 'INSURANCE';

-- 2. Farming Seasons master table
CREATE TABLE IF NOT EXISTS "seasons" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(60) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "start_month_day" VARCHAR(5) NOT NULL,
  "end_month_day" VARCHAR(5) NOT NULL,
  "start_date" TIMESTAMPTZ,
  "end_date" TIMESTAMPTZ,
  "description" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "seasons_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "seasons_code_key" ON "seasons"("code");
CREATE INDEX IF NOT EXISTS "seasons_is_active_idx" ON "seasons"("is_active");

-- 3. Crops master table linked to seasons
CREATE TABLE IF NOT EXISTS "crops" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "code" VARCHAR(60) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "season_id" UUID NOT NULL,
  "notes" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crops_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "crops_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "seasons"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "crops_code_key" ON "crops"("code");
CREATE INDEX IF NOT EXISTS "crops_season_id_idx" ON "crops"("season_id");
CREATE INDEX IF NOT EXISTS "crops_is_active_idx" ON "crops"("is_active");

-- 4. Effective-dated rental rate change history (linked to existing rental_services.id)
-- Never modifies booking_rate_snapshots so confirmed bookings preserve their historical agreed rate.
CREATE TABLE IF NOT EXISTS "rental_rate_history" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "service_id" UUID NOT NULL,
  "service_code" VARCHAR(60) NOT NULL,
  "service_name" VARCHAR(150) NOT NULL,
  "previous_rate" NUMERIC(14, 2),
  "new_rate" NUMERIC(14, 2) NOT NULL,
  "billing_unit" VARCHAR(30) NOT NULL,
  "previous_deposit" NUMERIC(14, 2),
  "new_deposit" NUMERIC(14, 2),
  "effective_from" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "effective_to" TIMESTAMPTZ,
  "change_reason" TEXT,
  "changed_by_id" UUID,
  "changed_by_email" VARCHAR(150),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rental_rate_history_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "rental_rate_history_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "rental_services"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "rental_rate_history_service_id_effective_from_idx" ON "rental_rate_history"("service_id", "effective_from");
CREATE INDEX IF NOT EXISTS "rental_rate_history_service_code_idx" ON "rental_rate_history"("service_code");
