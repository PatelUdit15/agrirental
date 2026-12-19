# Tasks — Daksh (Super Admin, Owner & Accountant)

## Phase 1: Foundation & Docs
- [x] Inspect workspace, git status, `README.md`, `prompt/common-rules.md`, and project analysis
- [x] Create `docs/daksh-admin-finance/requirements.md`, `design.md`, and `tasks.md`
- [x] Create root `.gitignore` protecting `.env` and secrets
- [x] Scaffold `backend/` and `frontend/` packages (Express, Prisma 6, React 18 + Vite JS, Tailwind v3, TanStack Query, Recharts, Lucide)
- [x] Inspect remote PostgreSQL `10.117.13.124:5432/agrirental` schema safely (read-only — empty PostgreSQL 18.6 DB)

## Phase 2: Database Schema & Seed
- [x] Author `backend/prisma/schema.prisma` with all Daksh-owned models + `SystemSetting` + `NotificationTemplate`
- [x] Apply additive migration (`20261219000000_init_admin_finance`) including partial unique index `uq_invoice_item_active_source`
- [x] Run idempotent `backend/prisma/seed.js` (7 roles, 28 permissions, 8 settings, 8 templates, 2 initial staff accounts)

## Phase 3: Backend Core (Auth, RBAC, Admin, Notifications)
- [x] Shared utilities (`apiResponse`, `AppError`, `decimal`, `dates` Asia/Kolkata, `csv`, `audit`, `codeGen`)
- [x] Auth module (single login, JWT access + rotating refresh token with reuse family revocation, logout, `/me`, change password)
- [x] Admin module (staff users CRUD/activate/deactivate/reset-password, roles & permissions matrix, settings CRUD, audit logs viewer)
- [x] Notifications module (Hindi & English templates, send API for all modules, honest `SIMULATED` adapter status)
- [x] Upstream Integration Adapter (`upstreamAdapter.js` inspecting real teammate tables & returning honest `integrationStatus`)

## Phase 4: Backend Finance, Dashboards & Reports
- [x] Invoices & Billing (verified-work guard, consolidated, group rates, discounts, additional charges, configurable tax, adjustments/credit notes, cancellation, duplicate prevention, deposit liability separation)
- [x] Payments & Allocations (CASH, manually verified UPI with unique UTR, CREDIT_HARVEST commitment, BANK_TRANSFER, partial/full, multi-invoice allocations, authorized reversals, idempotency)
- [x] Digital Khata & Receivables (farmer ledger with running balance, village-wise dues, aging buckets, Hindi payment reminder)
- [x] Expenses (operating vs capital split, idempotent Rohit source ingestion)
- [x] Operator Payroll (payable hours only — rejects raw engine hours — wage/overtime/adjustments, DRAFT → APPROVED → PAID, duplicate period prevention)
- [x] Loans & EMI (exact amortization schedule, principal vs interest accounting split, overdue status, pay installment transaction)
- [x] Subsidy Claims (configurable %, lifecycle transitions, supporting docs upload, expected vs approved vs received separation)
- [x] Owner Dashboard & Finance Dashboard (consistent `today`/`week`/`season`/`custom` IST filters, period vs live snapshot separation, zero hardcoded values)
- [x] Reports & Analytics (12 reports, multi-machine revenue allocation policy, formula-safe CSV export)

## Phase 5: Frontend Shared Design System & Shell
- [x] Tailwind configured with exact `Dharti ERP` hex tokens & `Inter` font
- [x] Axios client (`api.js`) with JWT Bearer injection & single-flight refresh rotation
- [x] `AuthContext`, `ToastContext`, `ProtectedShell`, role-driven navigation config
- [x] All **24 mandatory shared UI components** exported from `frontend/src/components/shared/index.js`

## Phase 6: Frontend Pages (All 18 Required Routes)
- [x] `/login`
- [x] `/admin/dashboard`
- [x] `/admin/users`
- [x] `/admin/roles`
- [x] `/admin/settings`
- [x] `/admin/audit-logs`
- [x] `/finance/dashboard`
- [x] `/finance/invoices`
- [x] `/finance/invoices/:id`
- [x] `/finance/payments`
- [x] `/finance/khata`
- [x] `/finance/receivables`
- [x] `/finance/expenses`
- [x] `/finance/payroll`
- [x] `/finance/loans`
- [x] `/finance/subsidies`
- [x] `/reports`
- [x] `/notifications`

## Phase 7: Verification Results
- **Backend acceptance test suite (`npm test`):** `12/12 PASS, 0 FAIL` (real PostgreSQL 18.6 at `10.117.13.124:5432/agrirental`, surgical test-tag cleanup completed).
  - Covers: health/integration check, 401 guard, login + refresh rotation + reuse detection, RBAC across roles, unverified-work rejection (`422`), consolidated `₹12,700` invoice + duplicate prevention (`409`) + deposit liability separation, partial `₹5,000` UPI payment + duplicate UTR block + `₹7,700` Digital Khata + credit-harvest guard + Hindi simulated reminder + reversal, expense deduplication & CAPEX separation, payroll raw-engine-hours guard + `₹24,000` run + duplicate period block, loan/EMI principal vs interest split, 40% subsidy lifecycle (`₹10,00,000` expected vs `0` received until payout), multi-machine revenue allocation (`₹12,700` exact, zero double counting), dashboard filter consistency, and CSV export.
- **Frontend production build (`npm run build`):** `PASS` (`vite v6.4.6`, 2,129 modules transformed, zero errors; bundle chunk warning only due to Recharts/Lucide size).

## Unresolved Integration Dependencies & Known Notes
1. **Individual teammate specs missing:** Specification files for Udit (Booking/Fleet), Ritesh (Operator), and Rohit (Inventory/Maintenance) are not present in the repository.
2. **Upstream database tables not yet created:** PostgreSQL `agrirental` currently has only Daksh's tables. `upstreamAdapter.js` inspects `information_schema.tables` live and reports `Awaiting DB` / `null` for `availableEquipment`, `equipmentUnderMaintenance`, `activeBookings`, `waitlistedBookings`, `completedJobs`, `overdueToolRentals`, and `equipmentUtilizationPercent` until teammates apply their migrations.
3. **Simulated external providers:** No live WhatsApp Business, SMS, email, or UPI payment gateway credentials are configured. Notifications honestly record `SIMULATED`; UPI payments require manual verified UTR reference.
4. **Git branch note:** Work was built on currently checked-out branch `daksh` (spec mentions `feature/admin-finance` — confirm desired branch name before pushing).
5. **Security follow-up:** `multer` 1.x emitted a deprecation warning; consider upgrading to `multer@2.x` in a follow-up maintenance pass. Verify agricultural GST exemptions, subsidy rules, and default operator wages in Admin Settings before production use.
6. **Frontend Change Password modal:** `Header` supports `onOpenChangePassword` prop, and backend `POST /api/v1/auth/change-password` is implemented; wiring the modal trigger inside `AppLayout` is a small optional UI polish item.
