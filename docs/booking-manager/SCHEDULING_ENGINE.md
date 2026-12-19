# Deterministic Multi-Resource Scheduling Engine

## Hard Constraints (Never Overridden)
1. **Service Resource Requirements** (`service_resources`): e.g., Seed Drill requires 1 Tractor + 1 Seed Drill + 1 Operator; Small Tools require 1 physical tool (no operator).
2. **Equipment Compatibility** (`equipment_compatibility`): Pairs only approved tractor + attachment types.
3. **Equipment Operational Health**: Rejects `RETIRED`, `BREAKDOWN`, `UNDER_MAINTENANCE`, open `breakdown_reports`, or overdue `maintenance_schedules` (using authoritative `currentEngineHours`).
4. **Operator Eligibility**: Checks `operator_skills`, active `working_days` (IST), and approved `operator_leaves`.
5. **Non-Overlapping Intervals**: Enforced in **both** application logic AND PostgreSQL GiST exclusion constraint `no_overlapping_active_allocations` on half-open `[start_time, end_time)` intervals per `resource_lock_key`.
6. **Bidirectional Travel Buffers**: Validates `previousJob.end + requiredGap <= proposedStart` **and** `proposedEnd + requiredGap <= nextJob.start`, where:
   `requiredGap = travelMinutes + prepMinutes + safetyBufferMinutes + refuelMinutes`.
7. **Weather Eligibility**: Blocks hard `WEATHER_BLOCKED` conditions (e.g., active heavy rain or unmet cumulative rainfall scenario rule) unless staff reviews or waitlists.
8. **Fuel Readiness**: Rejects `INSUFFICIENT_FUEL` when neither tank nor depot diesel can satisfy job + reserve.

## Soft Constraints (Configurable Scoring Weights)
Among feasible combinations only (starting score = 100):
- Travel penalty: `-2.0` per km
- Fuel penalty: `-0.4` per litre
- Operator daily workload balance: `-8.0` per existing job today
- Maintenance due soon warning: `-12.0`
- Refuel task required: `-25.0`
- Same-village bonus: `+15.0` (≤ 2.5 km)

## Concurrency & Atomicity
Every booking confirmation runs inside one PostgreSQL transaction:
1. Deterministic `pg_advisory_xact_lock(hashtext(resourceId))` ordering across primary machine, attachment, and operator (prevents deadlocks).
2. Re-validates maintenance, compatibility, travel buffers, operator leave, and fuel inside the transaction.
3. Inserts `resource_allocations` rows (PostgreSQL error `23P01` rolls back and returns `HTTP 409 CONCURRENT_DOUBLE_BOOKING`).
4. Atomically reserves depot diesel (`diesel_depot_stock`) and/or spare parts (`booking_stock_reservations`) without allowing negative available stock.
5. Snapshots agreed rate into `booking_rate_snapshots` and appends `booking_status_history` + `scheduling_decisions`.
