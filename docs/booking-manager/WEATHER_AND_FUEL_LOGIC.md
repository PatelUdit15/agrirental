# Weather, Travel & Fuel Readiness Logic

## Weather Awareness
- Configurable rules stored in `weather_rules`:
  - `WRL-SOYBEAN-100MM`: Problem-statement scenario rule (`CUMULATIVE_RAIN_MIN = 100 mm`, labeled `CONFIGURED_SCENARIO`, not a universal agricultural rule).
  - `WRL-HEAVY-RAIN-BLOCK`: Daily rain block threshold (`35 mm`).
  - `WRL-HEAT-CAUTION`: Temperature caution (`40°C`) with morning/evening slot suggestions.
  - `WRL-WIND-SPRAY`: Wind caution (`20 km/h`) for spraying.
- Optional **Open-Meteo** live forecast uses a 2.5s abort timeout and fails gracefully to database `weather_records` or `FORECAST_UNAVAILABLE` (requiring manual review).
- Recording rainfall that pushes cumulative total to ≥ 100 mm automatically unlocks weather-blocked soybean/seed-drill bookings while preserving original queue timestamps and notifies the Booking Manager.

## Travel Estimation
- Priority 1: Confirmed `village_travel_times` matrix (forward or reverse).
- Priority 2: Haversine straight-line distance × configurable road correction factor (`1.28`) ÷ machine `effective_travel_kmph` (default `20 km/h`).
- Priority 3: Conservative default fallback (`15 km`, labeled `CONSERVATIVE_DEFAULT_ESTIMATE`).
- Always distinguishes confirmed matrix values from Haversine estimates.

## Fuel & Diesel Management
- Companion table `equipment_fuel_configs` avoids mutating Rohit's `equipment` table.
- **Unpowered attachments** (`Seed Drill`, `Rotavator`, `Straw Reaper`) return `NOT_APPLICABLE` so fuel is never double-counted.
- For powered machines:
  - `workFuelL = productiveHours × work_l_per_hr`
  - `travelFuelL = (distanceBeforeKm + distanceAfterKm) × travel_l_per_km`
  - `idleFuelL = idleHours × idle_l_per_hr`
  - `requiredWithReserveL = workFuelL + travelFuelL + idleFuelL + min_reserve_l`
- If tank level is below `requiredWithReserveL`:
  - Checks `diesel_depot_stock` (`available = on_hand - reserved`).
  - If depot can cover shortfall within tank capacity → returns `REFUEL_REQUIRED`, atomically reserves diesel stock, and creates a `booking_refuel_tasks` row (20 min refill buffer).
  - Otherwise → blocks with `INSUFFICIENT_FUEL`.
- Cancelling a booking atomically releases `booking_stock_reservations` and decrements `diesel_depot_stock.reserved_litres`.
- Fuel anomalies (fills ≥ 95% of tank capacity) are flagged gently for receipt verification without accusing operators.
