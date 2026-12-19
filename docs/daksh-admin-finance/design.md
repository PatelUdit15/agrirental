# Design — Daksh (Super Admin, Owner & Accountant)

## 1. Architecture Overview

Modular monolith following `common-rules.md`:

- **Frontend:** React 18+, Vite, JavaScript (`.jsx`/`.js`), Tailwind CSS v3/v4, React Router DOM, Axios, TanStack Query, Lucide React, Recharts.
- **Backend:** Node.js (ESM), Express.js, PostgreSQL, Prisma ORM, JWT (`jsonwebtoken`), `bcryptjs`, Zod, Helmet, CORS, rate-limiting, `csv` safe formatter.
- **Request flow:** `Routes → Auth/RBAC/Validation Middleware → Controllers → Services → Prisma → PostgreSQL`.
- **Base API path:** `/api/v1`.
- **Standard envelope:**
  - Success: `{ "success": true, "message": "...", "data": ... }` (with `meta` inside `data` or sibling pagination object — keep `data: { items, pagination }` so `success`, `message`, `data` contract matches `common-rules.md` strictly!)
  - Error: `{ "success": false, "code": "ERROR_CODE", "message": "..." }`

```text
agrirental/
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma
│   │   └── seed.js
│   ├── src/
│   │   ├── config/          # env, db (Prisma), constants, permissions
│   │   ├── middleware/      # auth, rbac, validate, errorHandler, rateLimit, audit
│   │   ├── shared/          # apiResponse, AppError, decimal, dates (Asia/Kolkata), idempotency, csv
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   ├── admin/       # users, roles, permissions, settings, audit-logs
│   │   │   ├── notifications/
│   │   │   ├── integrations/ # upstream read adapters (Udit/Ritesh/Rohit) + health check
│   │   │   ├── finance/
│   │   │   │   ├── invoices/
│   │   │   │   ├── payments/
│   │   │   │   ├── khata/
│   │   │   │   ├── expenses/
│   │   │   │   ├── payroll/
│   │   │   │   ├── loans/
│   │   │   │   └── subsidies/
│   │   │   ├── dashboard/   # owner & finance dashboards
│   │   │   └── reports/     # 12 reports + CSV export
│   │   ├── app.js
│   │   └── server.js
│   └── tests/               # Node test runner integration & acceptance suite
└── frontend/
    └── src/
        ├── styles/          # index.css + Tailwind design tokens
        ├── config/          # constants, navigation (role-driven)
        ├── services/        # api.js (Axios + refresh rotation queue) + module APIs
        ├── context/         # AuthContext, ToastContext
        ├── components/
        │   └── shared/      # All 24 mandatory shared components + index.js barrel
        ├── routes/          # AppRoutes, ProtectedRoute, RoleRoute
        ├── pages/
        │   ├── auth/        # LoginPage
        │   ├── admin/       # AdminDashboard, Users, Roles, Settings, AuditLogs
        │   ├── finance/     # FinanceDashboard, Invoices, InvoiceDetail, Payments,
        │   │                # Khata, Receivables, Expenses, Payroll, Loans, Subsidies
        │   ├── reports/     # ReportsPage
        │   └── notifications/ # NotificationsPage
        └── App.jsx
```

## 2. Database Design (Daksh-Owned Models)

All IDs are UUIDs; business codes are unique human-readable strings (`INV-2026-0001`, `PAY-2026-0001`, `EXP-2026-0001`, `PR-2026-0001`, `LN-2026-0001`, `SUB-2026-0001`, `NTF-2026-0001`, `TXN-2026-0001`).  
All monetary values use `Decimal(14, 2)`; quantities/hours/acreage use `Decimal(12, 3)`; percentages/tax rates use `Decimal(7, 4)`. Timestamps are UTC (`DateTime @default(now())`).

1. **Identity & Security**
   - `Role` (id, code unique, name, description, isSystem, permissions)
   - `Permission` (id, code unique, module, description)
   - `RolePermission` (composite PK `roleId, permissionId`)
   - `User` (id, employeeCode unique, name, email unique, phone, passwordHash, isActive, lastLoginAt, mustChangePassword, roleId)
   - `RefreshToken` (id, userId, tokenHash unique, familyId, expiresAt, revokedAt, replacedById, createdByIp, userAgent)
   - `AuditLog` (id, actorId, actorEmail, actorRole, action, entityType, entityId, beforeData Json, afterData Json, ipAddress, userAgent, createdAt)
   - `SystemSetting` (id, key unique, value Json, category, description, updatedById, updatedAt)

2. **Shared Notifications**
   - `NotificationTemplate` (id, code unique, eventType, channel, language, subject, bodyTemplate, isActive)
   - `Notification` (id, code unique, templateId, eventType, channel, language, recipientType, recipientId, recipientAddress, recipientName, subject, message, status `QUEUED|SIMULATED|SENT|DELIVERED|FAILED`, providerName, providerMessageId, errorMessage, metadata Json, triggerModule, sourceEntityType, sourceEntityId, sentAt, createdById, createdAt)

3. **Billing & Invoices**
   - `Invoice` (id, invoiceNumber unique, farmerId, farmerNameSnapshot, villageId, villageNameSnapshot, bookingId, groupBookingId, billingType `INDIVIDUAL|CONSOLIDATED|ADJUSTMENT`, originalInvoiceId, status `DRAFT|ISSUED|PARTIALLY_PAID|PAID|CANCELLED|ADJUSTED`, currency, subtotal, discountAmount, additionalChargesTotal, taxableAmount, taxRate, taxAmount, totalAmount, paidAmount, outstandingAmount, isTaxExemptApplied, taxRuleSnapshot Json, issuedAt, dueDate, expectedMandiDate, notes, idempotencyKey unique, createdById, approvedById, createdAt, updatedAt)
   - `InvoiceItem` (id, invoiceId, sourceType `JOB|TOOL_RENTAL|ADDITIONAL_CHARGE|DISCOUNT|ADJUSTMENT`, sourceId, bookingId, serviceCode, serviceName, billingUnit `HOUR|ACRE|DAY|FIXED`, quantity, unitRate, groupRateApplied, discountAmount, lineTotal, primaryEquipmentId, primaryEquipmentCode, attachmentEquipmentId, attachmentEquipmentCode, operatorId, operatorNameSnapshot, workDate, verificationRef, rateSnapshot Json, metadata Json)
     - Partial unique index (raw SQL migration) or unique constraint on `(sourceType, sourceId)` where `sourceId IS NOT NULL` AND `sourceType IN ('JOB', 'TOOL_RENTAL')` so a single job or tool rental can never be billed twice across active invoices!

4. **Payments & Digital Khata**
   - `Payment` (id, paymentNumber unique, farmerId, farmerNameSnapshot, villageId, villageNameSnapshot, method `CASH|UPI|CREDIT_HARVEST|BANK_TRANSFER`, status `PENDING|CONFIRMED|REVERSED|FAILED`, amount, allocatedAmount, unallocatedAmount, referenceNumber, upiTransactionRef, isManualVerification, verifiedById, verifiedAt, collectedById, collectedAt, expectedMandiDate, notes, reversalReason, reversedAt, reversedById, idempotencyKey unique, createdAt)
   - `PaymentAllocation` (id, paymentId, invoiceId, amount, status `ACTIVE|REVERSED`, allocatedAt, allocatedById, reversedAt, notes)
   - `FinancialTransaction` (id, txnNumber unique, farmerId, farmerNameSnapshot, villageId, villageNameSnapshot, type `INVOICE_DEBIT|INVOICE_ADJUSTMENT_DEBIT|INVOICE_ADJUSTMENT_CREDIT|PAYMENT_CREDIT|PAYMENT_REVERSAL_DEBIT|DEPOSIT_LIABILITY|DEPOSIT_REFUND|DEPOSIT_DAMAGE_DEDUCTION|OPERATING_EXPENSE|CAPITAL_EXPENSE|PAYROLL_EXPENSE|LOAN_DISBURSEMENT|LOAN_PRINCIPAL_REPAYMENT|LOAN_INTEREST_EXPENSE|SUBSIDY_RECEIVED`, direction `DEBIT|CREDIT`, affectsRevenue Boolean, affectsCashFlow Boolean, affectsFarmerLedger Boolean, amount, occurredAt, dueDate, expectedMandiDate, referenceType, referenceId, description, metadata Json, idempotencyKey unique, createdById, createdAt)

5. **Expenses**
   - `Expense` (id, expenseNumber unique, category `DIESEL|MAINTENANCE|REPAIRS|SPARE_PARTS|OPERATOR_WAGES|TRANSPORTATION|LOAN_INTEREST|OTHER_OPERATIONAL|EQUIPMENT_PURCHASE`, expenseClass `OPERATING|CAPITAL`, amount, quantity, unitCost, equipmentId, equipmentCodeSnapshot, jobId, vendorName, billNumber, expenseDate, status `RECORDED|APPROVED|VOIDED`, sourceModule `MANUAL|ROHIT_FUEL|ROHIT_MAINTENANCE|ROHIT_SPARES|PAYROLL|LOAN_EMI`, sourceRecordId, description, receiptUrl, notes, idempotencyKey unique, createdById, approvedById, createdAt, updatedAt)
     - Unique `(sourceModule, sourceRecordId)` prevents duplicate source expenses (PostgreSQL allows multiple NULLs for manual entries).

6. **Operator Payroll**
   - `Payroll` (id, payrollNumber unique, periodLabel, periodStart, periodEnd, status `DRAFT|APPROVED|PAID|CANCELLED`, totalPayableHours, totalOvertimeHours, totalGrossAmount, totalAdjustments, totalNetAmount, approvedById, approvedAt, paidAt, paymentMethod, paymentRef, notes, createdById, createdAt, updatedAt)
   - `PayrollItem` (id, payrollId, operatorId, operatorCodeSnapshot, operatorNameSnapshot, approvedPayableHours, engineHoursInfo, hourlyWage, overtimeHours, overtimeRate, baseAmount, overtimeAmount, adjustmentAmount, adjustmentReason, netAmount, sourceJobRefs Json, paymentStatus `PENDING|APPROVED|PAID`, paidAt, paymentRef, idempotencyKey unique)
     - Unique `(payrollId, operatorId)` + unique `(operatorId, periodStart, periodEnd)` via period fields on item so no operator is double-paid for the same period!

7. **Loans & EMI Management**
   - `Loan` (id, loanNumber unique, lenderName, accountRef, equipmentId, equipmentCodeSnapshot, equipmentNameSnapshot, principalAmount, annualInterestRate, tenureMonths, emiAmount, startDate, firstDueDate, status `ACTIVE|CLOSED|DEFAULTED`, totalPrincipalPaid, totalInterestPaid, outstandingPrincipal, notes, createdById, createdAt, updatedAt)
   - `EMIInstallment` (id, loanId, installmentNumber, dueDate, openingPrincipal, principalComponent, interestComponent, totalEmi, paidAmount, status `PENDING|PAID|OVERDUE|PARTIAL`, paidAt, paymentMethod, paymentRef, expenseId, transactionId, notes)
     - Unique `(loanId, installmentNumber)`.

8. **Subsidy Claims**
   - `SubsidyClaim` (id, claimNumber unique, schemeName, equipmentId, equipmentCodeSnapshot, equipmentNameSnapshot, purchaseAmount, eligiblePurchaseAmount, subsidyPercentage, expectedSubsidyAmount, approvedAmount, receivedAmount, applicationDate, approvalDate, receivedDate, status `DRAFT|SUBMITTED|UNDER_VERIFICATION|APPROVED|RECEIVED|REJECTED`, governmentRef, supportingDocs Json, remarks, transactionId, createdById, updatedById, createdAt, updatedAt)

## 3. Shared Database Safety Rule

The remote PostgreSQL server `10.117.13.124:5432/agrirental` may be shared with teammates.
- Before applying any migration, inspect existing tables and schemas.
- **Never** run `prisma migrate reset`, `db push --force-reset`, or drop tables.
- Only create Daksh's tables additively via Prisma migrations/SQL (`CREATE TABLE IF NOT EXISTS` / additive Prisma migration).

## 4. Machine Revenue Allocation Policy

For multi-machine services (e.g., Tractor + Seed Drill, Tractor + Rotavator):
- Stored in `SystemSetting` key `revenue_allocation_policy`.
- Default: `{ mode: 'WEIGHTED', primarySharePercent: 60, attachmentSharePercent: 40 }` (or `PRIMARY_ONLY`: 100/0).
- Sum of shares for each invoice line ALWAYS equals exactly `100%` of the line's revenue. Both tractor and attachment NEVER independently claim 100%.

## 5. Date & Timezone Handling

- Store all timestamps in UTC in PostgreSQL.
- Resolve `today`, `week` (Mon–Sun in IST), `season` (configurable Kharif Jun–Oct / Rabi Nov–Apr or custom active season window from `SystemSetting`), and `custom` boundaries in `Asia/Kolkata` (`+05:30`), converting to exact UTC `[startUtc, endUtc)` bounds.
- Display all dates/times in `Asia/Kolkata` using `Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', ... })`.

## 6. Upstream Integration Strategy

`backend/src/modules/integrations/upstreamAdapter.js` checks PostgreSQL `information_schema.tables` for teammates' tables (`farmers`, `villages`, `equipment`, `bookings`, `jobs`, `tool_rentals`, `fuel_logs`, `maintenance_records`, `operators`, etc.).
- If a table exists in the shared DB, it reads live records with read-only parameterized SQL.
- If a table does not exist yet, it reports `connected: false` in `integrationStatus` and falls back to Daksh's own persisted records (snapshots in `Invoice`, `Expense`, `PayrollItem`, `Loan`, `SubsidyClaim`) without inventing fake operational numbers.
- Clearly documented HTTP/service contracts are exposed so Udit, Ritesh, and Rohit can push events/records directly (`POST /finance/invoices/from-job`, `POST /finance/expenses/ingest-source`, `POST /notifications/send`).

## 7. Security Controls

- `helmet`, strict CORS, `express-rate-limit` on `/auth/login` & `/auth/refresh`.
- Passwords hashed with `bcryptjs` (cost 12).
- Refresh tokens stored only as SHA-256 hashes; rotated on every refresh; token-family revocation on reuse.
- Zod validation on every body, query, and param.
- Strict server-side Decimal math — frontend amounts are ignored/overwritten during calculations.
- File metadata/type validation on supporting document uploads (`pdf`, `png`, `jpg`, `jpeg`, `webp`, max 5 MB).
- CSV formula neutralization on exports (prefix cells starting with `=`, `+`, `-`, `@` with `'`).
