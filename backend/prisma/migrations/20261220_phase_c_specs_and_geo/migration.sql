-- Phase C additive-only migration:
--  1) Equipment specifications (HP, PTO, hitch, hydraulic) — NULL means unverified (never fabricated!)
--  2) Equipment compatibility rule thresholds
--  3) Field entrance, centroid, measured area, discrepancy & verification metadata
--  4) Farmer preferred_language default ('hi')
--
-- Does NOT drop, truncate, overwrite, or invalidate any existing rows or tables.

ALTER TABLE equipment
  ADD COLUMN IF NOT EXISTS rated_hp NUMERIC(8,2),
  ADD COLUMN IF NOT EXISTS pto_rpm INTEGER,
  ADD COLUMN IF NOT EXISTS hitch_type VARCHAR(32),
  ADD COLUMN IF NOT EXISTS hydraulic_flow_lpm NUMERIC(8,2),
  ADD COLUMN IF NOT EXISTS min_required_hp NUMERIC(8,2),
  ADD COLUMN IF NOT EXISTS max_permitted_hp NUMERIC(8,2),
  ADD COLUMN IF NOT EXISTS required_pto_rpm INTEGER,
  ADD COLUMN IF NOT EXISTS required_hitch_type VARCHAR(32),
  ADD COLUMN IF NOT EXISTS required_hydraulic_flow_lpm NUMERIC(8,2),
  ADD COLUMN IF NOT EXISTS location_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS location_source VARCHAR(32);

ALTER TABLE equipment_compatibility
  ADD COLUMN IF NOT EXISTS min_horsepower NUMERIC(8,2),
  ADD COLUMN IF NOT EXISTS required_pto_rpm INTEGER,
  ADD COLUMN IF NOT EXISTS required_hitch_type VARCHAR(32);

ALTER TABLE fields
  ADD COLUMN IF NOT EXISTS entrance_lat NUMERIC(10,7),
  ADD COLUMN IF NOT EXISTS entrance_lng NUMERIC(10,7),
  ADD COLUMN IF NOT EXISTS centroid_lat NUMERIC(10,7),
  ADD COLUMN IF NOT EXISTS centroid_lng NUMERIC(10,7),
  ADD COLUMN IF NOT EXISTS measured_area_sqm NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS measured_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS measurement_source VARCHAR(32),
  ADD COLUMN IF NOT EXISTS discrepancy_pct NUMERIC(6,2),
  ADD COLUMN IF NOT EXISTS verified_by_user_id VARCHAR(64);

ALTER TABLE farmers
  ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(8) NOT NULL DEFAULT 'hi';
