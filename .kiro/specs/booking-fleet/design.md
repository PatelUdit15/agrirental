# Design — Booking Manager & Fleet Manager (Udit)

## Architecture Overview

Modular monolith using React + Vite + Tailwind CSS frontend and Node.js + Express + Prisma + PostgreSQL backend.

```text
backend/
  prisma/
    schema.prisma        # Udit's 24 authoritative models + minimal integration ref tables
    migrations/          # Versioned SQL including btree_gist EXCLUDE constraint
    seed.js              # Realistic Indore / Dharti Agri Rentals seed dataset
  src/
    config/              # env, prisma client, constants
    middleware/          # auth (dev adapter + JWT), rbac, validate (zod), errorHandler, audit
    shared/              # apiResponse, refCodes, pagination, timezone, decimal helpers
    adapters/            # CLEARLY LABELED dev adapters for Daksh, Rohit, Ritesh
      daksh.auth.adapter.js
      daksh.finance.adapter.js
      daksh.notification.adapter.js
      rohit.fleet.adapter.js
      ritesh.jobs.adapter.js
    modules/
      booking-fleet/
        routes.js
        controllers/
        services/
          pricing.service.js
          scheduling.service.js
          booking.service.js
          queue.service.js
          reschedule.service.js
          breakdown.service.js
          followup.service.js
          ...
        validators/
```

## Concurrency & Double-Booking Prevention

Every active resource reservation (booking allocation, travel buffer window, maintenance block, breakdown block, operator leave block) is stored in `resource_allocations` using a half-open PostgreSQL timestamp range `[start_time, end_time)`.

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE resource_allocations
  ADD CONSTRAINT no_overlapping_active_allocations
  EXCLUDE USING gist (
    resource_type WITH =,
    resource_id WITH =,
    tstzrange(start_time, end_time, '[)') WITH &&
  )
  WHERE (status = 'ACTIVE');
```

At booking confirmation/rescheduling time:
1. Compute required resource slots (equipment + attachments + operator) including travel buffer before & after + setup time.
2. Sort locked resource keys deterministically: `(resourceType, resourceId)` ascending.
3. Open a PostgreSQL transaction (`READ COMMITTED`, backed by `pg_advisory_xact_lock` + `EXCLUDE` constraint).
4. Re-validate equipment availability, breakdown/maintenance status, operator shift, working days, and approved leave.
5. Insert `resource_allocations` rows (`status = 'ACTIVE'`). Any overlap raises PostgreSQL error `23P01` (`exclusion_violation`) which maps cleanly to HTTP `409 Conflict` with alternative slot suggestions.
6. Snapshot pricing into `booking_rate_snapshots`.
7. Write `audit_logs` entry and call Ritesh's job handoff adapter + Daksh's notification adapter.

## Cross-Module Service Contracts

- `pricingService.resolveRate({ serviceId, groupId, effectiveDate })` — exposed for Daksh & Rohit.
- `financeAdapter.getFarmerOutstanding(farmerId)` — read-only balance from Daksh.
- `notificationAdapter.send({ recipientType, recipientId, channel, template, payload })` — simulated in dev (`status: 'SIMULATED'`).
- `fleetAdapter.listEquipment / getEquipment / getActiveBlocks` — reads from Rohit's equipment & breakdown/maintenance records (dev adapter backed by `ext_equipment_refs` and `ext_breakdown_events` until Rohit's module is merged).
- `jobsAdapter.createJobHandoff / requestJobInterruption / listJobs` — hands off confirmed bookings to Ritesh and receives verified completions via `/api/v1/bookings/events/job-completed`.

## Database Conventions

- UUID PKs (`@id @default(uuid()) @db.Uuid`)
- Human-readable unique reference codes (`VIL-`, `FRM-`, `FLD-`, `GRP-`, `INQ-`, `BKG-`, `GBK-`, `OPR-`, `WTH-`, `LKB-`)
- `Decimal` for all money (`12,2`), acreage (`10,4`), hours (`8,2`), conversion factors (`10,6`)
- UTC `Timestamptz` in DB; formatted in `Asia/Kolkata` in UI
- Integration tables clearly prefixed `ext_` so they can be replaced cleanly with Daksh/Rohit/Ritesh's authoritative tables without colliding.

## UI Design System

Exact Dharti ERP tokens configured in `frontend/src/index.css` & `tailwind.config.js`:
- Sidebar `#173F35` (256px desktop), Header `#FFFFFF` (64px), Background `#F6F8F4`
- Primary `#287A50`, Secondary `#DCE8D8`, Text `#172B22`, Muted `#64748B`, Border `#E2E8E0`
- Status tokens: Success `#16A34A`, Warning `#D97706`, Danger `#DC2626`, Info `#2563EB`
- Font: `Inter`, body `14px`, page heading `24px` semibold, card radius `12px`, button radius `8px`, input height `42px`, card padding `20px`, page padding `24px` desktop / `16px` mobile.

