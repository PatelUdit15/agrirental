# Module Ownership — Agri Equipment Rental Management System

Each developer owns the **frontend, backend, Prisma schema file, validation, and tests** for their assigned module group. One authoritative owner per entity prevents merge conflicts and accidental business logic drift.

---

## 1. Team Module Split

| Developer | Module | Branch | Backend Path | Frontend Path | Prisma Schema |
|---|---|---|---|---|---|
| **Developer 1** | Core Management | `feature/core-management` | `backend/src/modules/core/` | `frontend/src/modules/core/` | `backend/prisma/schema/core.prisma` |
| **Developer 2** | Rental Operations | `feature/rental-operations` | `backend/src/modules/operations/` | `frontend/src/modules/operations/` | `backend/prisma/schema/operations.prisma` |
| **Developer 3** | Asset Management | `feature/asset-management` | `backend/src/modules/assets/` | `frontend/src/modules/assets/` | `backend/prisma/schema/assets.prisma` |
| **Developer 4** | Finance & Analytics | `feature/finance-analytics` | `backend/src/modules/finance/` | `frontend/src/modules/finance/` | `backend/prisma/schema/finance.prisma` |

---

## 2. Entity Ownership Matrix

### Developer 1 — Core Management (`core`)
- **Entities:** `roles`, `users`, `villages`, `village_distances`, `unit_conversions`, `farmers`, `fields`, `farmer_groups`, `group_members`, `group_rates`, `equipment_types`, `equipment`, `equipment_compatibility`, `rental_services`, `service_resources`, `notifications`, `audit_logs`
- **Key Deliverables:**
  - JWT auth (access + refresh), `bcrypt`, RBAC middleware
  - Farmer registration & phone lookup
  - Field management with district-specific `bigha → acre` conversion
  - Farmer groups & negotiated group rate lookup
  - Equipment master, compatibility matrix, and service bundle definitions
  - Shared notification logging/dispatch service (with `isSimulated` flag)
  - Shared immutable `audit_logs` helper

### Developer 2 — Rental Operations (`operations`)
- **Entities:** `operators`, `operator_skills`, `operator_leaves`, `inquiries`, `bookings`, `resource_allocations`, `jobs`, `job_logs`, `weather_events`
- **Key Deliverables:**
  - Inquiry capture across channels + conversion to bookings
  - Individual & Sarpanch/group bulk bookings
  - Atomic multi-resource scheduling with PostgreSQL `btree_gist` exclusion constraints (`409` on conflict)
  - FCFS fair queue, waitlist & audited priority overrides
  - Operator skills, leaves & mobile job execution UI
  - Travel buffer calculation & weather-based rescheduling preserving queue priority
  - Job lifecycle with engine meter readings, downtime approval, actual acreage & farmer verification
  - Linked Straw Reaper booking after Combine Harvester completion

### Developer 3 — Asset Management (`assets`)
- **Entities:** `tool_rentals`, `deposits`, `fuel_logs`, `maintenance_records`, `breakdown_reports`, `suppliers`, `spare_parts`, `spare_part_compatibility`, `stock_movements`
- **Key Deliverables:**
  - Small-tool checkout, check-in, condition inspection, photos & overdue dashboard
  - Security deposit liability ledger & late/damage fee settlement
  - Diesel fuel logs linked to machine, operator, and optional job
  - Engine-hour preventive maintenance alerts & scheduling blocks
  - Breakdown reporting, mechanic repair flow & rescheduling trigger
  - Spare parts inventory, compatibility, suppliers & transactional stock movements (no negative stock)

### Developer 4 — Finance & Analytics (`finance`)
- **Entities:** `invoices`, `invoice_items`, `payments`, `payment_allocations`, `expenses`, `payroll_records`, `loans`, `emi_payments`, `subsidy_claims`
- **Key Deliverables:**
  - Dynamic billing from verified jobs & tool rentals (with consolidated invoices & duplicate prevention)
  - Cash, UPI, bank transfer, partial payments & `payment_allocations`
  - Farmer Digital Khata (running ledger of debits, credits & balance)
  - Automated expense syncing (fuel, maintenance, payroll, loan interest)
  - Operator payroll calculation from approved job hours
  - Equipment loans & EMI tracking (principal vs. interest split)
  - Government subsidy claim lifecycle tracking
  - Owner dashboard (`Today / Week / Season` + separate fleet/outstanding snapshots), machine profitability, utilization %, and village-wise receivables

---

## 3. Shared Files Governance

Changes to shared files require review by the **designated migration/foundation owner** (default: Developer 1 or team lead):

- `backend/prisma/schema/base.prisma`
- `backend/prisma/migrations/**` (avoid parallel conflicting migrations; generate/merge sequentially through `develop`)
- `backend/prisma/seed.js`
- `backend/src/config/**`, `backend/src/middleware/**`, `backend/src/shared/**`, `backend/src/app.js`
- `frontend/src/layouts/**`, `frontend/src/routes/**`, `frontend/src/services/**`

---

## 4. Boundaries Rule
Never directly mutate another module's database tables from your service layer. Always call that module's exported public service interface or emit/consume an agreed event defined in [integration-contracts.md](file:///home/bunty/Desktop/cochiodoofinal/docs/integration-contracts.md).
