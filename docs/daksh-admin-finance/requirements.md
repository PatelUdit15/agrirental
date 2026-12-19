# Requirements — Daksh (Super Admin, Owner & Accountant)

**Module:** Shared Foundation, Auth/RBAC, Admin, Notifications, Owner Analytics & Finance ERP  
**Product:** Dharti ERP (Dharti Agri Rentals — Indore, MP)  
**Branch:** `feature/admin-finance` (currently checked out on `daksh`; coordinate merge target before push)  
**Status:** Active implementation

> **Note on source specs reviewed:** `README.md` and `prompt/common-rules.md` were reviewed in full, along with Daksh's specification in this task and the original problem analysis. Individual specification files for **Udit** (Booking & Fleet Manager), **Ritesh** (Machine Operator), and **Rohit** (Inventory Manager & Mechanic) are **not present in the repository**, so upstream cross-module dependencies are handled via documented integration contracts and clearly labeled adapters.

---

## 1. Ownership Boundaries

### In Scope (Daksh)
- Shared React application shell, Tailwind design tokens (`Dharti ERP`), 24 reusable UI components, Axios client, AuthContext, role-based route protection, sidebar, header, notification UI, and single `/login` page for all roles.
- Authentication & RBAC: login/logout, JWT access tokens + refresh token rotation (hashed in DB, revocation & reuse detection), bcrypt password hashing, staff CRUD, activation/deactivation, password reset, role assignment, permission matrix, backend RBAC middleware, audit logging.
- Owner Dashboard & Finance Dashboard with `Today`, `This Week`, `This Season`, and custom date filters (clearly separating period metrics vs live snapshot metrics).
- Invoice & Billing engine (hour, acre, day, negotiated group rates, additional charges, discounts, consolidated invoices, configurable tax treatment, adjustments/credit notes, duplicate prevention, printable view).
- Payments & Allocations (cash, verified manual UPI, partial/full, credit after harvest, receipts, multi-invoice allocation, authorized reversals, idempotency).
- Digital Khata & Receivables (farmer-wise ledger, village-wise dues, due/expected mandi dates, overdue amount, Hindi payment reminders).
- Expenses (operating vs capital expenditure split, fuel/maintenance/repair/spare/wage/transport/loan-interest/other categories, idempotent consumption from Rohit's source records).
- Operator Payroll (payable hours only — never raw engine hours — configurable hourly wage, overtime, adjustments, status lifecycle, history).
- Loans & EMI Management (financed equipment, principal vs interest split, amortization schedule, overdue tracking, principal repayments excluded from ordinary operating expenses).
- Subsidy Management (configurable percentage, default 40% scenario, claim lifecycle, supporting docs metadata, expected vs approved vs received strictly separated).
- Reports & Analytics (12 reports with date filters, CSV export, print view, documented multi-machine revenue allocation policy).
- Shared Notifications (reusable Hindi & English templates, delivery adapter status tracking: `QUEUED`, `SIMULATED`, `SENT`, `DELIVERED`, `FAILED`).

### Out of Scope (Do NOT implement)
- Farmer registration & field master CRUD (Udit / Core)
- Equipment master CRUD & compatibility matrix (Udit / Core)
- Inquiry, booking, multi-resource scheduling, fair queue, weather rescheduling (Udit)
- Operator field execution, meter entry, photo proof, farmer verification (Ritesh)
- Small tool checkout/return, diesel filling entry, preventive maintenance scheduling, breakdowns, spare parts inventory (Rohit)

---

## 2. Functional Requirements & Acceptance Criteria

1. **REQ-AUTH-01 — Single Login & Token Rotation**
   - Single `/login` endpoint and UI for all 7 roles (`SUPER_ADMIN`, `ACCOUNTANT`, `BOOKING_MANAGER`, `FLEET_MANAGER`, `OPERATOR`, `INVENTORY_MANAGER`, `MECHANIC`).
   - Short-lived JWT access token (`15m`) + rotating refresh token (`7d`) stored as SHA-256 hash in `RefreshToken` table (HttpOnly cookie + body fallback for API tests). Reuse of a revoked token revokes the token family.
   - Inactive users (`isActive = false`) cannot log in or refresh.

2. **REQ-RBAC-01 — Backend Authorization & Permissions**
   - Every protected `/api/v1/*` route verifies JWT signature, active user status, and required role/permission.
   - Role permissions are configurable by `SUPER_ADMIN` via `/admin/roles`.
   - Frontend navigation hides unauthorized items, while backend enforcement always returns `403`.

3. **REQ-AUDIT-01 — Immutable Audit Logging**
   - All security, user/role/settings, invoice, adjustment, payment, reversal, expense, payroll, loan/EMI, and subsidy mutations write an `AuditLog` record with actor ID, action, entity type/ID, before/after JSON snapshots (sanitized — no passwords/tokens), IP, and UTC timestamp.

4. **REQ-UI-01 — Mandatory Design System & 24 Shared Components**
   - Exact `Dharti ERP` hex tokens, `Inter` font, `256px` sidebar, `64px` header, `24px`/`16px` page padding, `12px` card radius (`20px` padding), `8px` button radius, `42px` inputs, `14px` body, `24px` semibold heading.
   - All 24 components exported from `frontend/src/components/shared/index.js`.

5. **REQ-INV-01 — Verified Work Billing & Idempotency**
   - Invoices can only be created from verified source completions (`verified === true`, `approvedBillableQty > 0`) and approved booking rate snapshots. Unverified measurements are rejected with `422`.
   - Unique `(sourceType, sourceId)` constraint on `InvoiceItem` guarantees no double billing (`409 Conflict`).
   - Tax rate is loaded from configurable `SystemSetting` (default `0%` for eligible agricultural hire, editable by `SUPER_ADMIN`; never hardcoded as a universal exemption).
   - Consolidated example works cleanly: `4 hrs × ₹1,000 = ₹4,000` + `3 acres × ₹900 = ₹2,700` + `3 acres × ₹2,000 = ₹6,000` = `₹12,700`.
   - Security deposits are never recorded as rental revenue (`DEPOSIT_LIABILITY` transaction type only).

6. **REQ-PAY-01 — Payments, Allocations & Reversals**
   - Supports `CASH`, `UPI` (manual verified reference when gateway is not connected), `CREDIT_HARVEST`, and `BANK_TRANSFER`.
   - Idempotency key prevents duplicate payment recording (`409`).
   - Partial payments update `paidAmount`, `outstandingAmount`, and invoice status (`ISSUED` → `PARTIALLY_PAID` → `PAID`). An invoice is only marked `PAID` when confirmed net allocations ≥ `totalAmount`.
   - Authorized reversals (`SUPER_ADMIN` / `ACCOUNTANT`) create reversing `FinancialTransaction` entries and recalculate invoice/khata balances atomically — never deleting financial history.

7. **REQ-KHATA-01 — Digital Khata & Receivables**
   - Accurate farmer-level ledger derived from authoritative `Invoice`, `PaymentAllocation`, and `FinancialTransaction` records.
   - Shows total invoiced, total paid, outstanding, credit history, due date, expected mandi payment date, overdue amount, last payment, and village.
   - Supports village-wise grouping and Hindi payment reminders via shared notification service.

8. **REQ-EXP-01 — Operating vs Capital Expense Deduplication**
   - Categories: `DIESEL`, `MAINTENANCE`, `REPAIRS`, `SPARE_PARTS`, `OPERATOR_WAGES`, `TRANSPORTATION`, `LOAN_INTEREST`, `OTHER_OPERATIONAL`, plus `CAPEX` (`expenseClass: 'OPERATING' | 'CAPITAL'`).
   - Unique `(sourceModule, sourceRecordId)` prevents duplicate ingestion of Rohit's fuel/maintenance/spare-part transactions (`409`).
   - Capital expenditure is excluded from ordinary running costs / operating surplus.

9. **REQ-PAYROLL-01 — Approved Payable Hours Payroll**
   - Rejects inputs that attempt to bill raw engine hours (`payableHours` must come from approved operator hours).
   - Calculates `grossAmount = payableHours × hourlyWage + overtimeHours × overtimeRate + adjustments` using `Prisma.Decimal`.
   - Unique `(operatorId, periodStart, periodEnd)` prevents duplicate payroll items.

10. **REQ-LOAN-01 — Loan & EMI Accounting**
    - Generates amortized EMI schedules (`principalComponent`, `interestComponent`, `totalEmi`) stored as `EMIInstallment`.
    - Paying an EMI records **only `interestComponent`** as an `OPERATING` `LOAN_INTEREST` expense; `principalComponent` reduces loan liability (`LOAN_PRINCIPAL_REPAYMENT` transaction) and is excluded from operating expenses.

11. **REQ-SUB-01 — Subsidy Claim Lifecycle**
    - Configurable `subsidyPercentage` (scenario default: `40%`), `expectedSubsidy = eligibleAmount × percentage / 100`.
    - Lifecycle: `DRAFT` → `SUBMITTED` → `UNDER_VERIFICATION` → `APPROVED` → `RECEIVED` (or `REJECTED`).
    - Expected/approved subsidies are tracked separately and **never** counted as collected cash/revenue until `RECEIVED` with a receipt date and amount.

12. **REQ-DASH-01 — Consistent Period vs Snapshot Dashboards**
    - Both `/admin/dashboard` (Owner) and `/finance/dashboard` support `today`, `week`, `season`, and `custom` (`startDate`, `endDate`) in `Asia/Kolkata` converted to UTC ranges.
    - All period metrics share the exact resolved date window; live snapshot metrics (available equipment, under maintenance, overdue tools, active loans, current receivables snapshot) are explicitly labeled as `LIVE SNAPSHOT`.
    - Upstream metrics not yet connected to Udit/Ritesh/Rohit databases return `null` / `0` with explicit `integrationStatus` flags — never fabricated/hardcoded numbers.

13. **REQ-REP-01 — Reports & Revenue Allocation Policy**
    - 12 report types with consistent filters, CSV export (safe formula-injection escaping), and printable layout.
    - Multi-machine revenue allocation policy is configurable in `SystemSetting` (`multiMachineAllocation`, e.g., `PRIMARY_ONLY` or weighted split summing strictly to `100%`, default `60% tractor / 40% attachment` for Tractor+Attachment jobs, configurable) so full rental revenue is never double-counted on both tractor and attachment.

14. **REQ-NOTIF-01 — Shared Notifications & Honest Adapter Status**
    - Supports reusable Hindi and English templates for booking confirmation, weather rescheduling, breakdown alert, tool return reminder, and payment reminder.
    - Delivery adapters explicitly mark simulated deliveries as `SIMULATED` (never claiming `SENT`/`DELIVERED` to a real carrier when no provider is configured).
