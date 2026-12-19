# Booking Manager Business Rules

## Service Rates & Billing Models
Baseline rates come from PostgreSQL `rental_services` (never hardcoded in UI):
- **Tractor + Rotavator** (`SVC-ROTAVATOR`): ₹1,000 / hour — Operator & diesel included (never double-billed).
- **Seed Drill** (`SVC-SEED-DRILL`): ₹900 / acre — Tractor & operator included.
- **Combine Harvester** (`SVC-HARVESTER`): ₹2,000 / acre — Operator included.
- **Small Tools** (`SVC-SMALL-TOOL`): ₹300 / day + ₹1,000 refundable deposit liability.
- **Straw Reaper** (`SVC-STRAW-REAPER`): Configurable (must be set before confirming).

Confirmed bookings permanently snapshot the applied rate into `booking_rate_snapshots`.

## District-Specific Bigha Conversion
- Reads active rule from `unit_conversions` matched by district & unit (`Indore = 0.625`, `Dewas = 0.5625`).
- Preserves `original_area`, `original_unit`, and `conversion_factor`.
- If a district rule is missing, the field is marked `area_verified = false` and per-acre confirmation is blocked (`AREA_UNVERIFIED`) — **no factor is ever guessed**.

## Bulk Sarpanch Bookings
- Modeled as **1 parent `group_bookings` record + N individual child `bookings` records** (one per farmer & field).
- Preserves individual accountability, acreage, crop, resource assignment, and billing responsibility.
- Supports partial allocation by default (`PARTIAL`) or explicit `ALL_OR_NOTHING`.
- Duplicate farmer+field entries inside a bulk request are rejected (`HTTP 400`).

## Fair Waiting Queue (FCFS)
- Ordered by `priority_score DESC, original_request_at ASC` (default `priority_score = 100`).
- Group/Sarpanch membership never silently jumps the queue.
- Priority overrides are restricted to `SUPER_ADMIN` and `FLEET_MANAGER`, require an audit reason (min 5 chars), and write to `audit_logs`.

## Harvest-to-Straw-Reaper Linked Workflow
- Completing a Combine Harvester booking (`SVC-HARVESTER`) idempotently creates a linked `FOLLOW_UP` Straw Reaper booking in `linked_bookings` with status `PENDING_RATE`. It is never auto-confirmed without a configured rate and availability check.
