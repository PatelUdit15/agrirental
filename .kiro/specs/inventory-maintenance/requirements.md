# Requirements — Rohit: Inventory Manager & Mechanic (`feature/inventory-maintenance`)

References:
- [prompt/common-rules.md](../../../prompt/common-rules.md)
- [prompt/rohit.md](../../../prompt/rohit.md)

## Scope & Ownership
Implements **only** the Inventory Manager and Mechanic roles in **Dharti ERP**:
- Equipment master, types, compatibility, operational conditions, and engine-hour history
- Portable tool inventory, checkout, return inspection, late fees, damage deductions, deposit liability settlements, and overdue tracking
- Fuel filling records (distinguished from consumption)
- Engine-hour preventive maintenance schedules & records
- Breakdown reporting, mechanic dashboard, and repair lifecycle (`REPORTED → ASSIGNED → IN_PROGRESS → WAITING_FOR_PARTS → REPAIRED → CLOSED`)
- Spare parts inventory, compatibility, stock movements (no negative stock), suppliers, and purchase orders
- Inventory & maintenance reports

Explicitly **excludes** duplicating Daksh's (`User`, `Role`, `Invoice`, `Payment`, `Expense`, `Loan`, `Payroll`, `Subsidy`), Udit's (`Farmer`, `Booking`, `ResourceAllocation`), or Ritesh's (`Operator`, `Job`) authoritative models.

## Key Acceptance Criteria
1. **Equipment Master:** Store the exact baseline fleet (8 tractors, 5 seed drills, 2 combine harvesters, 2 straw reapers; configurable rotavators and portable tools) with condition states `ACTIVE | UNDER_MAINTENANCE | BREAKDOWN | RETIRED`. Reservation states derive from Udit's scheduling authority.
2. **Compatibility:** Maintain tractor-to-attachment compatibility (rotavators, seed drills, straw reapers) exposed to Udit's scheduling engine.
3. **Concurrent Tool Checkout Prevention:** Prevent the same physical tool from being checked out to two farmers simultaneously via PostgreSQL partial unique index + transaction locking (`409 Conflict`).
4. **Late Charges & Deposit Settlement:** Standard rate INR 300/day, deposit INR 1,000 (configurable). Treat refundable deposits as liabilities (never revenue). Compute rental, late, damage, deduction, refund, and remaining payable on the backend. Prevent returning damaged tools to `ACTIVE` without repair/approval.
5. **Fuel & Engine Hours:** Link fuel logs to machine/job/operator, prevent duplicates via `idempotencyKey`, and enforce monotonic engine-hour updates unless approved correction is logged.
6. **Preventive Maintenance:** Track `lastServiceMeter`, `serviceInterval`, `nextDueMeter`, `currentMeter`, and overdue hours (e.g., 1,250 last, 250 interval, 1,580 current → 80 hrs overdue). Coordinate overlap checks with Udit's scheduling adapter.
7. **Breakdown & Repair Lifecycle:** Enforce valid transitions along `REPORTED → ASSIGNED → IN_PROGRESS → WAITING_FOR_PARTS → REPAIRED → CLOSED`. Keep equipment blocked when repair ETA is unknown. Require safety approval before returning equipment to `ACTIVE`.
8. **Spare Parts & Purchasing:** Prevent negative stock with transactional `FOR UPDATE` locking. Tie every repair stock issue to a `repairTaskId`. Prevent duplicate purchase order receipts.
9. **API & UI Standards:** Exact `/api/v1` response envelopes, strict Zod validation, backend RBAC (`INVENTORY_MANAGER`, `MECHANIC`, plus read/admin `SUPER_ADMIN`), and exact **Dharti ERP** theme tokens.
