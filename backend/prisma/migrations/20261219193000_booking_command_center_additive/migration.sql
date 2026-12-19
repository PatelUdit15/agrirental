-- =========================================================================
-- KRISHISETU BOOKING MANAGER COMMAND CENTER — ADDITIVE-ONLY MIGRATION
-- Safety: IF NOT EXISTS everywhere; NO DROP, NO TRUNCATE, NO destructive ALTER.
-- Reuses all existing Udit, Rohit, Daksh, and Ritesh tables.
-- =========================================================================

-- 1. Optional coordinates on existing villages table (for Haversine fallback & map dispatch)
ALTER TABLE villages
  ADD COLUMN IF NOT EXISTS latitude NUMERIC(9, 6),
  ADD COLUMN IF NOT EXISTS longitude NUMERIC(9, 6);

-- 2. Extended field & geospatial attributes on existing fields table
ALTER TABLE fields
  ADD COLUMN IF NOT EXISTS soil_type VARCHAR(80),
  ADD COLUMN IF NOT EXISTS irrigation_status VARCHAR(60),
  ADD COLUMN IF NOT EXISTS terrain_type VARCHAR(60),
  ADD COLUMN IF NOT EXISTS road_accessibility VARCHAR(60),
  ADD COLUMN IF NOT EXISTS geojson_polygon JSONB,
  ADD COLUMN IF NOT EXISTS map_estimated_acres NUMERIC(12, 4),
  ADD COLUMN IF NOT EXISTS area_verified BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS area_verification_notes TEXT,
  ADD COLUMN IF NOT EXISTS last_verified_at TIMESTAMPTZ;

-- 3. Extended operational attributes on existing bookings table
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS crop_type VARCHAR(100),
  ADD COLUMN IF NOT EXISTS urgency VARCHAR(20) NOT NULL DEFAULT 'NORMAL',
  ADD COLUMN IF NOT EXISTS deadline_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS booking_stage VARCHAR(40) NOT NULL DEFAULT 'PENDING_ALLOCATION',
  ADD COLUMN IF NOT EXISTS is_draft BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS operator_id UUID,
  ADD COLUMN IF NOT EXISTS primary_equipment_id UUID,
  ADD COLUMN IF NOT EXISTS attachment_equipment_id UUID,
  ADD COLUMN IF NOT EXISTS weather_decision VARCHAR(40),
  ADD COLUMN IF NOT EXISTS fuel_readiness VARCHAR(40),
  ADD COLUMN IF NOT EXISTS stock_readiness VARCHAR(40),
  ADD COLUMN IF NOT EXISTS readiness_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS allocation_summary JSONB,
  ADD COLUMN IF NOT EXISTS internal_cost_estimate NUMERIC(14, 2),
  ADD COLUMN IF NOT EXISTS estimated_margin NUMERIC(14, 2),
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_agreement VARCHAR(60) DEFAULT 'STANDARD';

-- 4. Extended bulk metadata on existing group_bookings table
ALTER TABLE group_bookings
  ADD COLUMN IF NOT EXISTS agreed_rate NUMERIC(14, 2),
  ADD COLUMN IF NOT EXISTS group_leader_name VARCHAR(150),
  ADD COLUMN IF NOT EXISTS confirmation_policy VARCHAR(30) NOT NULL DEFAULT 'PARTIAL',
  ADD COLUMN IF NOT EXISTS total_estimated_hours NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS total_estimated_amount NUMERIC(14, 2);

-- 5. Extended inquiry lifecycle fields on existing inquiries table
ALTER TABLE inquiries
  ADD COLUMN IF NOT EXISTS urgency VARCHAR(20) NOT NULL DEFAULT 'NORMAL',
  ADD COLUMN IF NOT EXISTS booking_type VARCHAR(30) DEFAULT 'INDIVIDUAL',
  ADD COLUMN IF NOT EXISTS district VARCHAR(100),
  ADD COLUMN IF NOT EXISTS is_read BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by_user_id VARCHAR(100),
  ADD COLUMN IF NOT EXISTS lifecycle_stage VARCHAR(40) NOT NULL DEFAULT 'NEW',
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS preferred_time VARCHAR(40),
  ADD COLUMN IF NOT EXISTS measurement_unit VARCHAR(30);

-- 6. Booking status transition audit history
CREATE TABLE IF NOT EXISTS booking_status_history (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  from_status VARCHAR(40),
  to_status VARCHAR(40) NOT NULL,
  from_stage VARCHAR(40),
  to_stage VARCHAR(40),
  changed_by_id VARCHAR(100),
  changed_by_name VARCHAR(150),
  reason TEXT,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_booking_status_history_booking ON booking_status_history(booking_id, created_at DESC);

-- 7. Machine fuel, travel speed & home depot configuration (non-invasive companion to Rohit's equipment table)
CREATE TABLE IF NOT EXISTS equipment_fuel_configs (
  id UUID PRIMARY KEY,
  equipment_id UUID NOT NULL UNIQUE REFERENCES equipment(id) ON DELETE CASCADE,
  fuel_type VARCHAR(30) NOT NULL DEFAULT 'DIESEL',
  is_powered BOOLEAN NOT NULL DEFAULT true,
  tank_capacity_l NUMERIC(10, 2) NOT NULL DEFAULT 60,
  current_estimated_l NUMERIC(10, 2) NOT NULL DEFAULT 40,
  last_verified_l NUMERIC(10, 2),
  work_l_per_hr NUMERIC(8, 2) NOT NULL DEFAULT 5.0,
  travel_l_per_km NUMERIC(8, 3) NOT NULL DEFAULT 0.35,
  idle_l_per_hr NUMERIC(8, 2) NOT NULL DEFAULT 1.0,
  min_reserve_l NUMERIC(8, 2) NOT NULL DEFAULT 10.0,
  effective_travel_kmph NUMERIC(6, 2) NOT NULL DEFAULT 20.0,
  home_village_id UUID REFERENCES villages(id) ON DELETE SET NULL,
  storage_location VARCHAR(150) DEFAULT 'Indore Central Depot',
  last_verified_at TIMESTAMPTZ,
  is_configurable_assumption BOOLEAN NOT NULL DEFAULT true,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Depot diesel bulk stock (separate from job consumption & Rohit's fuel logs)
CREATE TABLE IF NOT EXISTS diesel_depot_stock (
  id UUID PRIMARY KEY,
  depot_code VARCHAR(40) NOT NULL UNIQUE,
  depot_name VARCHAR(120) NOT NULL,
  village_id UUID REFERENCES villages(id) ON DELETE SET NULL,
  on_hand_litres NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (on_hand_litres >= 0),
  reserved_litres NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (reserved_litres >= 0),
  min_threshold_litres NUMERIC(12, 2) NOT NULL DEFAULT 200,
  unit_price_inr NUMERIC(10, 2) NOT NULL DEFAULT 95.00,
  last_restocked_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Configurable Weather & Crop Rules
CREATE TABLE IF NOT EXISTS weather_rules (
  id UUID PRIMARY KEY,
  code VARCHAR(60) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  crop_type VARCHAR(100),
  service_code VARCHAR(60),
  village_id UUID REFERENCES villages(id) ON DELETE SET NULL,
  season_name VARCHAR(80),
  rule_type VARCHAR(40) NOT NULL, -- CUMULATIVE_RAIN_MIN | RAIN_BLOCK_MAX | MAX_TEMP_C | MAX_WIND_KMPH
  threshold_value NUMERIC(10, 2) NOT NULL,
  threshold_unit VARCHAR(20) NOT NULL, -- mm | C | kmph
  action_on_trigger VARCHAR(30) NOT NULL DEFAULT 'CAUTION', -- UNLOCK | BLOCK | CAUTION | MANUAL_REVIEW
  accumulation_start_date DATE,
  data_source VARCHAR(80) DEFAULT 'CONFIGURED_SCENARIO',
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Transactional quantity-based stock reservations (for diesel & spare parts/consumables)
CREATE TABLE IF NOT EXISTS booking_stock_reservations (
  id UUID PRIMARY KEY,
  booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  resource_kind VARCHAR(30) NOT NULL, -- DIESEL_DEPOT | SPARE_PART
  resource_ref_id UUID NOT NULL,
  resource_label VARCHAR(160),
  quantity_reserved NUMERIC(12, 3) NOT NULL CHECK (quantity_reserved > 0),
  unit VARCHAR(20) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE', -- ACTIVE | ISSUED | RELEASED | CANCELLED
  notes TEXT,
  created_by_id VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_booking_stock_res_booking ON booking_stock_reservations(booking_id);
CREATE INDEX IF NOT EXISTS idx_booking_stock_res_ref ON booking_stock_reservations(resource_kind, resource_ref_id, status);

-- 11. Fulfillment & shortage requests (no unauthorized auto-PO creation)
CREATE TABLE IF NOT EXISTS fulfillment_requests (
  id UUID PRIMARY KEY,
  request_code VARCHAR(40) NOT NULL UNIQUE,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  resource_type VARCHAR(40) NOT NULL, -- DIESEL | SPARE_PART | EQUIPMENT | ATTACHMENT | OPERATOR
  resource_ref_id UUID,
  resource_label VARCHAR(160) NOT NULL,
  missing_quantity NUMERIC(12, 3),
  unit VARCHAR(20),
  priority VARCHAR(20) NOT NULL DEFAULT 'HIGH',
  status VARCHAR(30) NOT NULL DEFAULT 'OPEN', -- OPEN | IN_PROGRESS | FULFILLED | CANCELLED
  suggested_action TEXT,
  expected_ready_at TIMESTAMPTZ,
  notes TEXT,
  created_by_id VARCHAR(100),
  resolved_by_id VARCHAR(100),
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Refueling plans attached to bookings/equipment
CREATE TABLE IF NOT EXISTS booking_refuel_tasks (
  id UUID PRIMARY KEY,
  task_code VARCHAR(40) NOT NULL UNIQUE,
  booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
  equipment_id UUID NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  depot_id UUID REFERENCES diesel_depot_stock(id) ON DELETE SET NULL,
  required_litres NUMERIC(10, 2) NOT NULL CHECK (required_litres > 0),
  estimated_cost_inr NUMERIC(12, 2),
  estimated_minutes INTEGER NOT NULL DEFAULT 20,
  scheduled_at TIMESTAMPTZ,
  status VARCHAR(25) NOT NULL DEFAULT 'PLANNED', -- PLANNED | COMPLETED | CANCELLED
  notes TEXT,
  created_by_id VARCHAR(100),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. Explainable scheduling decisions & recommendations audit
CREATE TABLE IF NOT EXISTS scheduling_decisions (
  id UUID PRIMARY KEY,
  booking_id UUID REFERENCES bookings(id) ON DELETE CASCADE,
  decision_type VARCHAR(30) NOT NULL, -- RECOMMENDATION | CONFIRMATION | RESCHEDULE | WAITLIST | OVERRIDE
  selected_payload JSONB,
  alternatives_payload JSONB,
  explanation TEXT,
  hard_constraints_passed BOOLEAN NOT NULL DEFAULT true,
  blocking_reasons JSONB,
  score NUMERIC(10, 2),
  decided_by_id VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_scheduling_decisions_booking ON scheduling_decisions(booking_id, created_at DESC);

-- =========================================================================
-- Safe idempotent baseline reference inserts (DO NOTHING on conflicts)
-- =========================================================================

-- Populate coordinates for known Indore/Dewas/Ujjain villages only where NULL
UPDATE villages SET latitude = 22.971800, longitude = 75.828800 WHERE name = 'Sanwer' AND latitude IS NULL;
UPDATE villages SET latitude = 22.847300, longitude = 75.537800 WHERE name = 'Depalpur' AND latitude IS NULL;
UPDATE villages SET latitude = 22.793100, longitude = 75.736700 WHERE name = 'Hatod' AND latitude IS NULL;
UPDATE villages SET latitude = 22.643100, longitude = 76.002000 WHERE name = 'Kampel' AND latitude IS NULL;
UPDATE villages SET latitude = 22.634500, longitude = 75.805600 WHERE name = 'Rau' AND latitude IS NULL;
UPDATE villages SET latitude = 22.912500, longitude = 75.862100 WHERE name = 'Baroli' AND latitude IS NULL;
UPDATE villages SET latitude = 23.176500, longitude = 75.788500 WHERE name = 'Ujjain Rural' AND latitude IS NULL;
UPDATE villages SET latitude = 22.967600, longitude = 76.053400 WHERE name ILIKE 'Kshipra%' AND latitude IS NULL;

-- Default diesel depot stock (only if missing)
INSERT INTO diesel_depot_stock (id, depot_code, depot_name, on_hand_litres, reserved_litres, min_threshold_litres, unit_price_inr)
SELECT
  '11111111-1111-4111-8111-111111111101'::uuid,
  'DEPOT-IND-MAIN',
  'Indore Central Diesel Depot',
  600.00,
  0.00,
  150.00,
  95.00
WHERE NOT EXISTS (SELECT 1 FROM diesel_depot_stock WHERE depot_code = 'DEPOT-IND-MAIN');

-- Configurable scenario weather rules (marked explicitly as configurable scenario rules)
INSERT INTO weather_rules (id, code, name, crop_type, service_code, season_name, rule_type, threshold_value, threshold_unit, action_on_trigger, accumulation_start_date, data_source, description)
VALUES
  (
    '22222222-2222-4222-8222-222222222201'::uuid,
    'WRL-SOYBEAN-100MM',
    'Soybean Sowing Rainfall Readiness (100 mm Scenario)',
    'Soybean',
    'SVC-SEED-DRILL',
    'Kharif',
    'CUMULATIVE_RAIN_MIN',
    100.00,
    'mm',
    'UNLOCK',
    '2026-06-01',
    'CONFIGURED_SCENARIO',
    'Configurable problem-statement scenario: Soybean sowing requests become eligible after cumulative monsoon rainfall reaches 100 mm. Not a universal agricultural prescription.'
  ),
  (
    '22222222-2222-4222-8222-222222222202'::uuid,
    'WRL-HEAVY-RAIN-BLOCK',
    'Heavy Rainfall Field-Work Block',
    NULL,
    NULL,
    NULL,
    'RAIN_BLOCK_MAX',
    35.00,
    'mm',
    'BLOCK',
    NULL,
    'CONFIGURED_SCENARIO',
    'Blocks heavy machinery dispatch during active heavy rainfall (configurable daily threshold).'
  ),
  (
    '22222222-2222-4222-8222-222222222203'::uuid,
    'WRL-HEAT-CAUTION',
    'High Temperature Operator Caution',
    NULL,
    NULL,
    NULL,
    'MAX_TEMP_C',
    40.00,
    'C',
    'CAUTION',
    NULL,
    'CONFIGURED_SCENARIO',
    'Flags daytime jobs above configurable temperature limit and suggests morning/evening slots.'
  ),
  (
    '22222222-2222-4222-8222-222222222204'::uuid,
    'WRL-WIND-SPRAY',
    'Spraying Wind Speed Caution',
    NULL,
    'SVC-SMALL-TOOL',
    NULL,
    'MAX_WIND_KMPH',
    20.00,
    'kmph',
    'CAUTION',
    NULL,
    'CONFIGURED_SCENARIO',
    'Advisory wind caution for sprayer tool checkouts.'
  )
ON CONFLICT (code) DO NOTHING;

-- Backfill non-invasive fuel/travel configs for Rohit's existing heavy machines & attachments (idempotent)
INSERT INTO equipment_fuel_configs (id, equipment_id, fuel_type, is_powered, tank_capacity_l, current_estimated_l, work_l_per_hr, travel_l_per_km, idle_l_per_hr, min_reserve_l, effective_travel_kmph, storage_location, notes)
SELECT
  gen_random_uuid(),
  e.id,
  CASE WHEN e.category::text = 'HEAVY_MACHINE' THEN 'DIESEL' ELSE 'NONE' END,
  (e.category::text = 'HEAVY_MACHINE'),
  CASE WHEN e.category::text = 'HEAVY_MACHINE' THEN 65.00 ELSE 0.00 END,
  CASE WHEN e.category::text = 'HEAVY_MACHINE' THEN 45.00 ELSE 0.00 END,
  CASE
    WHEN et.code = 'COMBINE_HARVESTER' THEN 12.00
    WHEN et.code = 'TRACTOR' THEN 5.50
    ELSE 0.00
  END,
  CASE WHEN e.category::text = 'HEAVY_MACHINE' THEN 0.35 ELSE 0.00 END,
  CASE WHEN e.category::text = 'HEAVY_MACHINE' THEN 1.20 ELSE 0.00 END,
  CASE WHEN e.category::text = 'HEAVY_MACHINE' THEN 10.00 ELSE 0.00 END,
  CASE WHEN et.code = 'COMBINE_HARVESTER' THEN 15.00 ELSE 20.00 END,
  'Indore Central Depot',
  'Configurable baseline assumption — update with verified tank dip & manufacturer specs.'
FROM equipment e
LEFT JOIN equipment_types et ON et.id = e."equipmentTypeId"
WHERE NOT EXISTS (
  SELECT 1 FROM equipment_fuel_configs fc WHERE fc.equipment_id = e.id
);

-- Link diesel depot to Sanwer/Indore hub village if present
UPDATE diesel_depot_stock
SET village_id = (SELECT id FROM villages WHERE district = 'Indore' AND is_active = true ORDER BY code LIMIT 1)
WHERE village_id IS NULL;

-- Assign home village for equipment fuel configs missing one (alternate between Indore villages for realistic travel demo)
UPDATE equipment_fuel_configs fc
SET home_village_id = (SELECT id FROM villages WHERE name = 'Sanwer' LIMIT 1)
WHERE fc.home_village_id IS NULL AND EXISTS (SELECT 1 FROM villages WHERE name = 'Sanwer');
