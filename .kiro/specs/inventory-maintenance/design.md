# Design — Rohit: Inventory Manager & Mechanic

## Architecture
Follows the shared **modular monolith** pattern (`Routes → Middleware → Controllers → Services → Repositories → Prisma → PostgreSQL`):

- **Backend Module:** `backend/src/modules/inventory-maintenance/`
  - `equipment` (types, assets, compatibility, meter history)
  - `tools` (portable tool checkout, return inspection, overdue, deposits & settlements)
  - `fuel` (diesel filling logs, idempotent submission, expense export)
  - `maintenance` (preventive schedules, records, breakdown reports, repair lifecycle)
  - `inventory` (spare parts, compatibility, transactional stock movements, suppliers, purchase orders)
  - `reports` (inventory dashboard, mechanic dashboard, 13 operational reports)
  - `index.js` (public service contracts exposed to Daksh, Udit, Ritesh)
- **Development Adapters:** `backend/src/adapters/`
  - `farmerAdapter.js` — Udit's farmer lookup contract (seeded Indore farmers; clearly labeled simulated)
  - `schedulingAdapter.js` — Udit's reservation/allocation blocking contract (clearly labeled simulated)
  - `operatorAdapter.js` — Ritesh's operator lookup contract (clearly labeled simulated)
  - `notificationAdapter.js` — writes to Daksh's existing `public.notifications` table with `providerName = 'SIMULATED_ADAPTER'`
  - `auditAdapter.js` — writes to Daksh's existing `public.audit_logs` table

## Database Strategy (Zero Impact on Daksh's Shared Tables)
The shared PostgreSQL database (`10.117.13.124:5432/agrirental`) already holds Daksh's 21 tables (`roles`, `users`, `permissions`, `audit_logs`, `notifications`, `expenses`, etc.) using **camelCase columns, UUID primary keys, and UTC `timestamp(3)` columns**.

- `backend/prisma/schema.prisma` defines **only Rohit's 19 owned models** (never duplicating Daksh/Udit/Ritesh entities).
- Additive migration `backend/prisma/migrations/20261219130000_init_inventory_maintenance/migration.sql` uses `CREATE TYPE`/`CREATE TABLE` strictly for Rohit's models—never touching or resetting Daksh's existing tables.
- Concurrency guarantees:
  - Partial unique index `tool_rentals_one_active_per_equipment_idx` on `tool_rentals("equipmentId") WHERE status IN ('CHECKED_OUT', 'OVERDUE')`
  - `SELECT ... FOR UPDATE` on `spare_parts` before issuing stock
  - Unique `idempotencyKey` on `fuel_logs`, `equipment_meter_history`, `purchase_order_items` receipt events, and `deposit_settlements`

## Frontend Architecture
- **React.js + Vite + JavaScript + Tailwind CSS + React Router DOM + Axios + TanStack Query + Lucide React + Recharts**
- Exact **Dharti ERP** theme configured in `frontend/src/index.css` & `frontend/tailwind.config.js`
- Reusable shared component suite in `frontend/src/components/` matching `common-rules.md` (designed as drop-in compatible with Daksh's shared component library)
- All 22 required routes wired to real `/api/v1` backend endpoints with loading skeletons, empty states, error states, and success toasts
- Simulated role switcher (`INVENTORY_MANAGER` / `MECHANIC`) clearly labeled until Daksh's login page is mounted
