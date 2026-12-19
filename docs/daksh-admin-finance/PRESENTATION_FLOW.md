# Dharti ERP — Complete Presentation Guide (Daksh: Super Admin, Owner & Accountant)

> **Business Problem Solved:** *Dharti Agri Rentals* (Indore region, Madhya Pradesh — ~1,200 farmers, 40 villages)  
> **Primary Ownership:** **Daksh** — Shared Foundation, Single Authentication & RBAC, **Super Admin / Owner**, **Accountant**, Master Data & Rental Pricing, Cross-Module Financial Ledger, Analytics, Reports & Centralized Notifications  
> **Primary Scenario:** *Problem 6 — Owner After the Wheat Is Sold* (plus financial, deposit, expense & notification integration for Problems 1–5)

---

## 1. 30-Second Elevator Pitch

Before Dharti ERP, rental owners tracked bookings on phone calls, credit in handwritten *khata* books, fuel bills on paper slips, and tractor EMIs separately—leaving them unable to answer basic questions like *"Which village owes me the most?"*, *"Which tractor is actually making money?"*, or *"Why is cash lower than my bookings?"*

I built the **central nervous system** of Dharti ERP:
- **One unified login, design system, and shared UI library** used by all 4 developers and all 7 staff roles.
- **Master Data & Pricing Engine** (MP & Gujarat villages with auto-generated codes, district-specific Bigha→Acre conversion, crops/seasons, equipment categories, rental pricing with effective-dated rate history).
- **End-to-End Financial & Accounting ERP** (verified-work invoicing, consolidated farmer bills, Cash/UPI/credit payments, authoritative Digital Khata, 5-bucket village receivables aging, Hindi reminders, refundable security deposit liabilities, deduplicated fuel/maintenance expenses, operator payroll, tractor loan/EMI separation, and 40% harvester subsidy tracking).
- **Owner Business Intelligence** (live PostgreSQL dashboards, 10 Recharts visualizations, machine-wise profitability without double-counting tractor + attachment revenue, 12-point reconciliation engine, and 29 CSV/printable reports).

---

## 2. System Architecture & Team Ownership

### Tech Stack
| Layer | Technology |
|---|---|
| **Frontend** | React.js, Vite, JavaScript, Tailwind CSS, React Router, TanStack Query, Axios, Recharts, Lucide React |
| **Backend** | Node.js, Express.js (ESM), Zod Validation, JWT (HS256) + bcryptjs, `Prisma.Decimal` |
| **Database** | PostgreSQL (shared schema, UTC timestamps stored, `Asia/Kolkata` IST business dates displayed) |
| **ORM & Tests** | Prisma ORM `6.19.3`, Node native test runner (`node --test --test-concurrency=1`) |

### Request Pipeline (Every Endpoint)
```mermaid
flowchart LR
    UI["React UI (Dharti ERP)"] --> API["Axios Client (Single-Flight JWT Refresh)"]
    API --> REQ["X-Request-Id & Helmet & CORS"]
    REQ --> AUTH["JWT Auth Middleware (HS256 + UUID)"]
    AUTH --> RBAC["RBAC Permission Guard"]
    RBAC --> VAL["Zod Strict Schema Validation"]
    VAL --> CTRL["Controller"]
    CTRL --> SVC["Service Layer (Prisma Transaction + Decimal Math)"]
    SVC --> DB[("PostgreSQL")]
    SVC --> AUD["Immutable Audit Log"]
```

### Cross-Developer Ownership
```mermaid
flowchart TD
    DAKSH["Daksh (Shared Foundation, Super Admin, Owner, Accountant)"]
    UDIT["Udit (Booking Manager & Fleet Manager)"]
    RITESH["Ritesh (Machine Operator)"]
    ROHIT["Rohit (Inventory Manager & Mechanic)"]

    UDIT -- "Farmers, Villages, Bookings, Group Rates, Rate Snapshots" --> DAKSH
    RITESH -- "Verified Jobs, Billable Hours, Actual Acres, Payable Hours" --> DAKSH
    ROHIT -- "Equipment Catalog, Fuel Logs, Maintenance, Repairs, Tool Rentals" --> DAKSH
    DAKSH -- "Auth, RBAC, 24 Shared UI Components, Pricing, Notifications, Audit Logs" --> UDIT
    DAKSH -- "Auth, RBAC, 24 Shared UI Components, Notifications" --> RITESH
    DAKSH -- "Auth, RBAC, 24 Shared UI Components, Expense Sync, Deposit Ledger" --> ROHIT
```

> **Supported Staff Roles (7 active roles):** `SUPER_ADMIN`, `ACCOUNTANT`, `BOOKING_MANAGER`, `FLEET_MANAGER`, `OPERATOR`, `INVENTORY_MANAGER`, `MECHANIC`.  
> *(Note: `FARMER` self-service login role is intentionally deferred; read-only farmer invoice/khata integration contracts are documented at `GET /api/v1/admin/pricing/contracts`.)*

---

## 3. End-to-End Business Flow (From Inquiry to Profit & Insights)

```mermaid
flowchart TD
    A["1. Master Data & Pricing Setup (Super Admin)"] --> B["2. Farmer Booking & Group Rate Snapshot (Udit)"]
    B --> C["3. Field Execution, Meter, Downtime & Farmer Verification (Ritesh)"]
    C --> D{"Verified & Not Disputed?"}
    D -- "No (Unverified / Disputed)" --> X["Blocked from Invoicing (HTTP 422)"]
    D -- "Yes" --> E["4. Consolidated Invoice Generation (Daksh)"]
    E --> F["5. Cash / UPI / Harvest Credit Payments & Advances"]
    F --> G["6. Digital Khata & 5-Bucket Village Aging"]
    G -- "Overdue Balance > 0" --> H["7. Hindi Payment Reminder (WhatsApp / SMS Simulated)"]
    C --> I["Fuel Logs & Maintenance/Repairs (Rohit)"]
    I --> J["8. Deduplicated Operating Expenses (Daksh)"]
    C --> K["Approved Operator Payable Hours"]
    K --> L["9. Operator Payroll (Separate from Engine Hours)"]
    M["Tractor Loans & EMI Schedule"] --> N["Principal (Liability) vs Interest (Operating Expense)"]
    O["Harvester Subsidy (40% Expected)"] --> P["Tracked Separately Until Cash Received"]
    E & F & J & L & N & P --> Q["10. Owner Dashboard, Machine Profitability, 12-Point Reconciliation & 29 Reports"]
```

---

## 4. Module-by-Module Walkthrough (What I Built & How It Works)

### 4.1 Single Authentication, JWT Rotation & RBAC
- **Pages:** `/login`, `/profile`
- **APIs:** `/api/v1/auth/{login, refresh, logout, me, change-password}`
- **How it works:**
  1. Single `/login` screen serves **all 7 staff roles** and routes each user to their workspace home.
  2. Passwords hashed with `bcryptjs` (cost factor 12).
  3. **Access Token (JWT HS256)** + **Opaque Refresh Token** rotated atomically inside a PostgreSQL transaction using conditional `updateMany({ where: { id, revokedAt: null } })`.
  4. **Reuse Detection:** If an old/rotated refresh token is replayed, the entire token family is revoked immediately and audited (`AUTH_REFRESH_TOKEN_REUSE_DETECTED`).
  5. **Frontend Axios Interceptor:** Uses a single-flight refresh queue so multiple parallel expired requests refresh once instead of logging the user out.

### 4.2 Super Admin Governance (Users, Roles, Settings & Audit Logs)
- **Pages:** `/admin/users`, `/admin/roles`, `/admin/permissions`, `/admin/settings`, `/admin/audit-logs`
- **APIs:** `/api/v1/admin/*`
- **Key Safeguards:**
  - Create staff, edit profile, assign role (with confirmation dialog), activate/deactivate, reset password (forces session revocation), view user activity drawer, and one-click **Revoke Sessions**.
  - **Last Super Admin Protection:** Transactional `FOR UPDATE` lock blocks deactivating or demoting the final active `SUPER_ADMIN` (`409 LAST_SUPER_ADMIN_PROTECTED`) and prevents self-deactivation (`400 SELF_DEACTIVATION_BLOCKED`).
  - **Privilege Escalation Prevention:** Delegated admins cannot create/promote/modify a `SUPER_ADMIN` or grant permissions they don't hold.
  - **System Settings:** 12 live configurable JSON policies (`business_profile`, `tax_config`, `revenue_allocation_policy`, `payroll_config`, `subsidy_config`, `season_config`, `utilization_policy`, `spare_parts_accounting_policy`, `payment_reminder_policy`, `numbering_and_fy_config`, `notification_config`, `rental_service_rates`) with strict finite-number validation.
  - **Immutable Audit Logs:** Tracks actor, role, module, action, entity, `X-Request-Id`, `beforeData`, `afterData`, and reason. Case-insensitive secret redaction strips passwords, tokens, cookies, API keys, and OTPs.

### 4.3 Master Data Management (Reusing Existing Live Tables)
All pages reuse the live shared PostgreSQL schema — **zero duplicate tables**:
| Page | URL | Database Table Reused | Key Feature |
|---|---|---|---|
| **Villages** | `/admin/villages` | `villages` + `village_travel_times` | **Auto-generated village code `ABC_XYZ_0XX`** (first 3 letters of village + first 3 letters of district + 3-digit serial, locked via `pg_advisory_xact_lock`). **State dropdown** (`Madhya Pradesh` & `Gujarat` only) + **dependent District dropdown**. Tracks distance & travel buffer. |
| **Area Conversions** | `/admin/area-conversions` | `unit_conversions` | District-specific rules (`BIGHA`, `ACRE`, `HECTARE`, `SQUARE_METER`). Includes an interactive **Live Bigha → Acre Converter** (`8 Indore Bigha × 0.625 = 5 Acres`). Uses PostgreSQL `NOW()` to eliminate Node/DB clock skew. |
| **Crops & Seasons** | `/admin/crops-seasons` | `seasons` + `crops` *(additive)* | Configures `KHARIF` (Soybean, Maize, Cotton), `RABI` (Wheat, Chana, Mustard), `ZAID` (Moong). Internal DB codes auto-generated server-side & hidden from UI. |
| **Equipment Categories** | `/admin/equipment-categories` | `equipment_types` | Configures category classes (`HEAVY_MACHINE`, `ATTACHMENT`, `PORTABLE_TOOL`), service intervals, default daily rates/deposits without duplicating Rohit's physical equipment master. Internal DB codes hidden from UI. |

### 4.4 Rental Pricing & Group Pricing
- **Pages:** `/admin/rental-pricing`, `/admin/group-pricing`
- **APIs:** `GET/POST/PUT /api/v1/admin/pricing/services`, `GET/POST/PATCH /api/v1/admin/pricing/groups`, `GET /api/v1/admin/pricing/contracts`
- **Standard Rates:**
  - Tractor + Rotavator: **₹1,000 / hour** (operator + diesel included)
  - Seed Drill: **₹900 / acre** (tractor + operator included)
  - Combine Harvester: **₹2,000 / acre** (operator included)
  - Small Tools: **₹300 / day** + **₹1,000 refundable security deposit**
  - Straw Reaper: configurable rate
- **New Features:**
  - **Add Rental Pricing:** Create new configurable services with auto-generated `SVC-*` codes.
  - **Effective-Dated Rate History (`rental_rate_history`):** Updating a rate closes the previous open window, appends a new history entry, and **never mutates `booking_rate_snapshots`**, preserving confirmed booking contracts.
  - **Group Pricing:** Negotiated farmer-group rates reusing `farmer_groups` and `group_rates`.

### 4.5 Verified Job Invoicing & Consolidated Billing
- **Pages:** `/finance/invoices`, `/finance/invoices/:id`
- **APIs:** `/api/v1/finance/invoices/*`
- **Live Example (Consolidated Farmer Bill):**
| Rental Service | Verified Qty | Historical Rate | Amount |
|---|---:|---:|---:|
| Tractor + Rotavator | 4 approved hrs *(not 5 engine hrs)* | ₹1,000 / hr | ₹4,000 |
| Seed Drill | 3 verified acres *(not 3.5 estimated)* | ₹900 / acre | ₹2,700 |
| Combine Harvester | 3 verified acres | ₹2,000 / acre | ₹6,000 |
| **Consolidated Total** | | | **₹12,700** |
- **Key Financial Rules Enforced:**
  - **Fail-Closed Verification:** Cross-checks Ritesh's `job_verifications`; blocks `DISPUTED` (`422 DISPUTED_JOB_BLOCKED`) and unverified jobs, and throws `503` if upstream DB is unreachable.
  - **Zero Double-Billing:** Uses `pg_advisory_xact_lock` inside `$transaction` + canonicalizes `jobId` UUID vs `jobNumber` + partial unique DB index.
  - **Configurable Per-Line GST:** Applies `agriculturalHireGstRate`, `smallToolsGstRate`, and `additionalChargesGstRate` separately. Only `SUPER_ADMIN` can override or waive tax.
  - **Immutable History & Non-Mutating Adjustments:** Issued invoices are never silently edited. Credit/Debit adjustments create linked `ADJUSTMENT` records **without mutating `original.totalAmount`**, so dashboard revenue sums remain mathematically exact (`original + signed adjustments`).
  - **Derived `OVERDUE` Badge:** Computed from `outstandingAmount > 0` and `dueDate < IST start-of-today`.

### 4.6 Payments, Advances & Receipts
- **Page:** `/finance/payments`
- **APIs:** `/api/v1/finance/payments` + `/:id/confirm`, `/:id/allocate`, `/:id/reverse`
- **How it works:**
  - Supports **Cash**, **Manual Verified UPI** (unique case-insensitive UTR), **Bank Transfer**, and **Harvest Credit (`CREDIT_HARVEST`)** commitments (starts `PENDING`, confirmed via `POST /:id/confirm`).
  - **Unallocated balance = Advance / Farmer Credit** until allocated across invoices.
  - Atomic `FOR UPDATE` locking ensures allocations never exceed payment amount or invoice balance, prevents duplicate UTRs, and supports authorized reversals with full ledger restoration.

### 4.7 Digital Khata & Village-Wise Receivables Aging
- **Pages:** `/finance/khata`, `/finance/khata/:farmerId` (printable statement), `/finance/receivables`
- **APIs:** `/api/v1/finance/khata/*`, `/api/v1/finance/receivables`, `/api/v1/finance/khata/reminders/run-scheduled`
- **Example Ledger:**
  - Invoice total: **₹12,700** → Partial Cash Payment: **₹5,000** → **Authoritative Balance: ₹7,700**
- **5-Bucket Aging (IST):** `Not Yet Due`, `1–30 Days`, `31–60 Days`, `61–90 Days`, `90+ Days Overdue` — grouped by village with `upcomingDueAmount`, `lastCollectionDate`, and drill-down to farmer statements.
- **Hindi Payment Reminders:** Blocks reminders on ₹0 paid accounts (`422 INVOICE_ALREADY_PAID`), picks oldest overdue invoice, deduplicates per interval, and retries `FAILED` reminders.

### 4.8 Portable Tool Security Deposit Settlement (Liability ≠ Revenue)
- **Pages:** `/finance/deposits`, `/finance/refunds`
- **APIs:** `/api/v1/finance/deposits/{collect, settle, :id/confirm-refund}`

```mermaid
flowchart LR
    D["Deposit Collected: ₹1,000 (LIABILITY, ₹0 Revenue)"] --> S["Tool Returned Late & Damaged"]
    S --> C["Charges: ₹600 Rental + ₹900 Late + ₹400 Damage = ₹1,900"]
    C --> DED["Deduct from Deposit: ₹400 (NOT double-counted)"]
    DED --> REF["Pending Refund: ₹600 (Requires Finance Confirmation)"]
    C --> INV["Rental Invoice Payable: ₹1,500 (₹600 + ₹900)"]
```
- **Excess Damage Case:** If approved damage is **₹1,400** on a **₹1,000** deposit → **₹1,000** deducted (`FORFEITED`), **₹0** refund, and **₹400** excess damage billed on the rental invoice.
- Physical return (Rohit) and financial refund confirmation (Daksh) remain strictly separate workflows.

### 4.9 Operating Expenses & Cross-Module Sync
- **Page:** `/finance/expenses`
- **APIs:** `/api/v1/finance/expenses/*` (`ingest-source`, `sync-fuel`, `sync-maintenance`, `approve`, `reject`, `void`, `documents`)
- **Categories:** `DIESEL`, `LUBRICANTS`, `MAINTENANCE`, `REPAIRS`, `SPARE_PARTS`, `OPERATOR_WAGES`, `TRANSPORTATION`, **`INSURANCE`**, `LOAN_INTEREST`, `ADMINISTRATIVE`, `OTHER_OPERATIONAL` (`OPERATING`), and `EQUIPMENT_PURCHASE` (`CAPITAL` — excluded from operating surplus).
- **Example:** `25L × ₹95/L = ₹2,375` diesel log from Rohit syncs **once** (`@@unique([sourceModule, sourceRecordId])`).
- **No Double-Counting Spares:** Follows `EXPENSE_ON_CONSUMPTION` policy—PO receipts increase inventory asset; parts are expensed **once** when consumed on repairs.
- **Approval / Rejection Consistency:** Rejecting an expense posts an offsetting `CREDIT` ledger entry (`EXP_REJECT:<id>`) and excludes it from every dashboard, analytics, report, and reconciliation total.

### 4.10 Operator Payroll
- **Page:** `/finance/payroll`
- **APIs:** `/api/v1/finance/payroll/*` (`approve`, `pay`, `cancel`)
- **Example:** `180 approved payable hrs × ₹120/hr = ₹21,600` (+ overtime/allowances − deductions = Net Payable).
- **Safeguards:** Explicitly rejects raw engine hours, blocks overlapping pay periods via advisory lock + range overlap check, prevents reusing `sourceJobRefs` across runs, and posts `OPERATOR_WAGES` expense only upon confirmed payment.

### 4.11 Equipment Loans & EMI Amortization
- **Pages:** `/finance/loans`, `/finance/loans/:id`, `/finance/emi`
- **APIs:** `/api/v1/finance/loans/*` (`emis/schedule`, `installments/:id/pay`)
- **Accounting Separation:**
  - **Interest Component** → Operating Expense (`LOAN_INTEREST`)
  - **Principal Repayment** → Balance-sheet liability reduction (`LOAN_PRINCIPAL_REPAYMENT`, **NOT** operating expense)
- Built with **40-digit `Prisma.Decimal` precision** to prevent IEEE-754 floating-point cancellation errors.

### 4.12 Government Subsidy Claims
- **Page:** `/finance/subsidies`
- **APIs:** `/api/v1/finance/subsidies/*`
- **Example:** ₹25,00,000 eligible harvester × **40%** (configurable) = **₹10,00,000 expected subsidy**.
- Lifecycle: `DRAFT → SUBMITTED → UNDER_REVIEW → APPROVED → PARTIALLY_RECEIVED → RECEIVED` (or `REJECTED`).
- Expected/approved subsidies are **never counted as collected cash** until actual disbursement tranches are recorded. Blocks terminal-state double-counting, over-receipts, and decreases without reversal.

### 4.13 Owner Dashboard, Analytics, Reconciliation & 29 Reports
- **Pages:**
  - `/admin/dashboard` (10 Recharts visualizations, live Udit/Ritesh/Rohit KPIs, 7 date filters: `Today`, `Yesterday`, `This Week`, `This Month`, `This Season`, `This Year`, `Custom`)
  - `/admin/analytics` (14 Owner Business Summary answers)
  - `/admin/equipment-performance` (Machine-wise profitability & utilization)
  - `/admin/seasonal-reports` (Soybean/Kharif vs Wheat/Rabi side-by-side comparison)
  - `/finance/dashboard` (Dedicated Accountant operational overview)
  - `/finance/reconciliation` (**All 12 live reconciliation checks** across unbilled jobs, duplicate sources, unallocated/pending payments, deposits/refunds, unposted fuel/maintenance/repairs, unpaid hours, overdue EMIs, approved subsidies, and failed durable events)
  - `/reports` (**29 standardized reports** with CSV export + `@media print` PDF layout)
  - `/notifications` (38 Hindi/English templates with live placeholder inputs & preview, retry, read/unread)
- **Multi-Machine Revenue Allocation Policy (No Double-Counting):** A ₹4,000 Tractor + Rotavator job splits `60%` Tractor (**₹2,400**) / `40%` Rotavator (**₹1,600**) — configurable in `revenue_allocation_policy` and always sums to **100%**.
- **Honest External Adapters:** External SMS/WhatsApp/Email deliveries are strictly marked `SIMULATED` (never falsely `SENT`/`DELIVERED`).

---

## 5. Sidebar Navigation Structure (Restructured Admin Panel)

1. **Overview:** Owner Dashboard, Owner Analytics, Machine Performance, Seasonal Comparison
2. **Master Data:** Villages, Area Conversions, Crops & Seasons, Equipment Categories
3. **Pricing & Contracts:** Rental Pricing, Group Pricing
4. **Access & Governance:** Staff Users, Roles & Permissions, System Settings, Audit Logs
5. **Finance & Khata:** Finance Dashboard, Invoices, Payments & Advances, Digital Khata, Receivables, Tool Deposits, Deposit Refunds, Reconciliation
6. **Operations Finance:** Expenses, Operator Payroll, Loans & EMI, Subsidies
7. **Insights & Comms:** Reports & Analytics, Notifications, My Profile
*(Plus integrated workspaces for Operator Portal, Inventory, Portable Tools, Fuel & Maintenance, Spares & Purchasing, and Mechanic Workspace.)*

---

## 6. Hard Engineering Bugs Caught & Solved (Great for Judges Q&A!)

1. **Remote DB Clock Skew (`~4.7s`):** Creating a Bigha conversion rule using Node's `new Date()` made it invisible to PostgreSQL `NOW()` for 4.7 seconds → solved with SQL `COALESCE($effFrom, NOW())`.
2. **Concurrent Double-Billing & Double-Refresh Races:** Solved with `pg_advisory_xact_lock` on invoice sources/village codes/payroll periods and conditional atomic `updateMany` for refresh-token rotation.
3. **Invoice Adjustment Double-Counting:** Solved by keeping `original.totalAmount` immutable and summing signed `ADJUSTMENT` records.
4. **IEEE-754 Float Cancellation in EMI Math:** Tiny interest rates caused `Math.pow` cancellation / `Infinity` → rewritten with 40-digit `Prisma.Decimal`.
5. **Fail-Open Job Verification:** Upstream DB outage previously returned `null` and skipped disputed-job checks → hardened to fail-closed `503 UPSTREAM_UNAVAILABLE`.
6. **React Query Cache-Key Collision (`['deposits']`):** Separated `['finance-deposits']` vs `['tool-deposits']` across Daksh's and Rohit's pages.
7. **Spare Parts Double-Expensing:** Enforced `EXPENSE_ON_CONSUMPTION` policy across Rohit's PO receiving and repair closing workflows.
8. **Zod `Infinity` / Empty-String Coercion:** Blocked `"1e309"`, `Infinity`, `"" → 0`, and sub-paise rounding to `0.00` across all 9 finance modules.
9. **Test Parallel-DB Collisions:** Switched `npm test` to `--test-concurrency=1` and isolated shared tool/repair test fixtures.

---

## 7. 5-Minute Live Presentation Demo Script

| Time | Screen to Show | Talking Point |
|---|---|---|
| **0:00** | `/login` → `/admin/dashboard` | *"One login for all 7 roles. Notice how period metrics (This Season) are separated from live snapshots (fleet availability, overdue dues), powered by real PostgreSQL data across all 4 teammates."* |
| **0:50** | `/admin/villages` → `/admin/area-conversions` | *"Click Add Village: pick Gujarat/MP → district updates dynamically → village code auto-generates as `ABC_XYZ_0XX`. Then convert `8 Indore Bigha` live to `5 Acres`."* |
| **1:35** | `/admin/rental-pricing` | *"Standard rates (₹1,000/hr, ₹900/acre, ₹2,000/acre, ₹300/day + ₹1,000 deposit). Add new pricing or update a rate—old confirmed booking snapshots never change."* |
| **2:15** | `/finance/invoices` → `/finance/payments` | *"Consolidated ₹12,700 bill from verified work only. Partial ₹5,000 payment leaves ₹7,700; unallocated amounts show as Advance / Credit."* |
| **3:00** | `/finance/khata` → `/finance/receivables` | *"Authoritative Digital Khata replaces paper books, 5-bucket village aging, and one-click Hindi reminder."* |
| **3:40** | `/finance/deposits` → `/finance/expenses` | *"₹1,000 sprayer deposit is a liability, never revenue. Fuel `25L × ₹95 = ₹2,375` deduplicated, `INSURANCE` included, `CAPEX` excluded."* |
| **4:20** | `/finance/loans` → `/finance/subsidies` → `/finance/reconciliation` | *"Principal ≠ operating expense, 40% harvester subsidy expected ≠ received, and 12-point live reconciliation catches any cross-module mismatch."* |
| **4:50** | `/reports` → `/admin/audit-logs` | *"29 CSV/printable reports and immutable audit logs with before/after JSON snapshots."* |

---

## 8. Anticipated Judge Questions & Crisp Answers

- **Q: How do you prevent a farmer from being billed for 5 tractor hours when 1 hour was breakdown downtime?**  
  *A:* Ritesh separates `engineHours` from `approvedBillableHours` and `approvedPayableHours`. Our invoice engine only reads `VERIFIED`, non-disputed quantities, and payroll only reads approved payable hours.
- **Q: Why isn't the ₹1,000 sprayer deposit in Revenue?**  
  *A:* It's recorded as `DEPOSIT_LIABILITY` (`affectsRevenue: false`). Only approved damage is deducted; remaining ₹600 stays a refund liability until Finance confirms the payout.
- **Q: How do you avoid double-counting Tractor + Rotavator revenue?**  
  *A:* Configurable `revenue_allocation_policy` splits the line total (`60%` / `40%`, strictly summing to `100%`).
- **Q: Are WhatsApp/SMS notifications and UPI actually live?**  
  *A:* No—and we never fake it. External messages are honestly logged as `SIMULATED`, and UPI uses manually verified unique UTR references until real gateway credentials are connected.
- **Q: What guarantees data integrity under concurrent requests?**  
  *A:* PostgreSQL transactions, `FOR UPDATE` row locks, `pg_advisory_xact_lock`, unique/partial-unique indexes, idempotency keys, and `Prisma.Decimal` math.

---

## 9. Verification & Known Limitations

- **Backend Automated Tests (Live PostgreSQL):** **58/58 PASS** across 7 suites prior to final `ADM-8` addition; **`admin-restructure.test.js` 8/8 PASS** after `ADM-8` (covering Phase 1 `13/13`, Phase 2 `7/7`, Phase 3 `11/11`, Operator `5/5`, Inventory P1 `9/9`, Inventory P2 `6/6`, Admin Restructure `8/8`).
- **Frontend Production Build (`npm run build`):** **PASS** (`2,163` modules transformed, `0` errors).
- **Known Limitations:**
  - `FARMER` self-service login role is deferred (integration contract exposed at `/api/v1/admin/pricing/contracts`).
  - SMS/WhatsApp/Email adapters are `SIMULATED`; UPI uses manual verified UTR recording.
  - PDF export uses print-to-PDF stylesheets (`@media print`) alongside backend CSV export.
  - `mustChangePassword` is flagged in UI banners rather than hard-blocking seeded demo logins.
