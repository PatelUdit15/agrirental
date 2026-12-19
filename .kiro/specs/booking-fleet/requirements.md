# Requirements — Booking Manager & Fleet Manager (Udit)

## Role Scope

Owner: **Udit** (`feature/booking-fleet` / current branch `udit`)
Roles: **Booking Manager**, **Fleet Manager**
Application: **Dharti ERP** (Dharti Agri Rentals — ~1,200 farmers, 40 villages near Indore, MP)

## Integration Boundaries

- **Daksh (Super Admin, Owner, Accountant):** owns auth, staff accounts, shared UI layout/components, notifications, finance ledger, payroll. Udit reuses these via documented contracts (`dev adapters` until merged).
- **Rohit (Inventory Manager, Mechanic):** owns physical equipment master, small tools checkout/return, deposits, fuel logs, preventive maintenance, breakdown & repair records. Udit reads equipment/maintenance/breakdown state and writes authoritative reservations via `ResourceAllocation`.
- **Ritesh (Machine Operator):** owns actual `Job` execution and verification, meter readings, actual acreage, downtime, photos, farmer confirmation. Udit creates job handoff records/events at booking confirmation and consumes verified completion events.

## Functional Requirements

1. **Booking Manager Dashboard (`/booking-manager/dashboard`)** — Live KPIs for new inquiries, missed calls, pending follow-ups, today's/confirmed/waitlisted bookings, active/delayed/upcoming jobs, village-wise demand, pending rescheduling, and pending straw reaper requests.
2. **Farmer Management (`/farmers`, `/farmers/:id`)** — CRUD, search, filtering, farmer reference code (`FRM-XXXX`), phone, village, address, group membership, fields, crop info, communication preference, booking history, and read-only financial outstanding balance fetched from Daksh's finance adapter.
3. **Village, District & Field Management (`/villages`, `/fields`)** — District-specific configurable bigha-to-acre conversions (`UnitConversion`), multiple fields per farmer, original area/unit + conversion factor + standardized acres (`Decimal`), crop type, optional coordinates, access instructions, and field reuse for returning farmers.
4. **Farmer Groups (`/farmer-groups`)** — Village representative/sarpanch contact, group membership, service-specific negotiated rates with effective dates, parent group booking requests spawning individual farmer bookings without queue jumping.
5. **Inquiry Management (`/inquiries`, `/inquiries/:id`)** — Phone, missed call (phone + timestamp minimum), WhatsApp text, WhatsApp voice note, walk-in, village representative; follow-ups, notes, farmer/field lookup, crop/service/preferred dates; idempotent conversion into individual or group bookings.
6. **Rental Service & Pricing Management (`/rental-services`)** — Standard rates: Tractor + Rotavator (₹1,000/hr, operator & diesel included), Seed Drill (₹900/acre), Combine Harvester (₹2,000/acre), Small Tools (₹300/day), Straw Reaper (configurable — null until explicitly configured!). Expose pricing resolution service for Daksh/Rohit. Preserve `BookingRateSnapshot` on confirmation.
7. **Booking Management (`/bookings`, `/bookings/create`, `/bookings/:id`, `/group-bookings`)** — Direct, inquiry-based, and group bookings; statuses `PENDING`, `WAITLISTED`, `CONFIRMED`, `IN_PROGRESS`, `RESCHEDULE_REQUIRED`, `COMPLETED`, `CANCELLED`. No invoice creation at booking confirmation.
8. **Operator Management (`/operators`, `/operator-leaves`)** — Operational profiles linked to Daksh's staff accounts (`externalStaffId`), skills, qualified equipment types, shifts, working days, approved leave, availability, assigned jobs, workload history. Approved leave blocks new assignments and flags affected confirmed bookings for reassignment/rescheduling. No payroll calculation.
9. **Smart Multi-Resource Scheduling & Double-Booking Prevention (`/schedule`, `/waitlist`)** — Simultaneous validation of compatible tractor/harvester, attachment, and qualified operator; compatibility, reservations, active jobs, skills, shifts, leave, maintenance, breakdowns, travel time, setup time, queue priority. Half-open intervals `[start, end)` with `existingStart < requestedEnd AND existingEnd > requestedStart`. PostgreSQL `btree_gist` exclusion constraint + transaction + deterministic resource locking (`ORDER BY resourceType, resourceId`). HTTP `409 Conflict` on contention. Alternative slot suggestions.
10. **Fair Booking Queue (`/waitlist`)** — FIFO by `originalRequestAt`, queue position, waitlist reason, alternative slots, promotion, authorized priority overrides with reason and audit trail. Queue priority preserved during weather/breakdown rescheduling.
11. **Travel-Time Management (`/travel-times`)** — Configurable village-to-village travel durations applied before and after bookings. Unknown pairs use conservative fallback (`DEFAULT_TRAVEL_FALLBACK_MINUTES`) or require staff confirmation.
12. **Weather Rescheduling (`/rescheduling`)** — Manual rainfall/weather records, village-specific impact, configurable crop thresholds (including 100 mm rainfall scenario), identify affected bookings, preserve queue priority and agreed pricing, suggest alternative slots, transactional allocation swap, notify farmers via Daksh's notification adapter.
13. **Field Job Assignment & Completion Consumption** — Create job handoff via Ritesh's job adapter at confirmation with booking/farmer/field/operator/equipment/time/service/estimate/access/rate snapshot. Consume verified completion event idempotently to mark booking `COMPLETED` and release resources only when physically free.
14. **Breakdown Coordination (`/rescheduling`)** — Consume Rohit's breakdown records, block affected equipment from new allocations, identify affected bookings, coordinate active job interruption, suggest alternative compatible machines, preserve queue priority, reschedule transactionally, notify farmers.
15. **Linked Straw Reaper Booking (`/follow-up-bookings`)** — On verified Combine Harvester completion, create linked straw reaper booking using actual harvested acreage, configured rate (waitlist/error cleanly if unconfigured — never invent a price!), idempotently prevent duplicates.

## Non-Functional Requirements

- Strict adherence to Dharti ERP UI design tokens and shared component contract.
- UTC timestamps in PostgreSQL; display in `Asia/Kolkata`.
- `Decimal` for money, acreage, hours, and conversion factors.
- UUID primary keys + human-readable business reference codes.
- RBAC enforced on backend (`BOOKING_MANAGER`, `FLEET_MANAGER`, `SUPER_ADMIN` dev role).
- Consistent JSON envelope `{ success, message, data }` / `{ success: false, code, message }`.
- Audit log entries for confirmations, cancellations, reschedules, overrides, leaves, breakdowns, and rate changes.
- Automated concurrency test against real PostgreSQL confirming zero double bookings under parallel requests.

