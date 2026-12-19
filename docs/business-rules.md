# Business Rules — Agri Equipment Rental Management System

These rules are non-negotiable domain invariants for **Dharti Agri Rentals**. All modules must enforce them in backend services and, where possible, at the PostgreSQL database level.

---

## 1. Land Measurement & Area Standardization

- **BR-01 (No Hardcoded Bigha Factor):** Bigha varies by region. District-wise `bigha → acre` conversion factors must be stored in `unit_conversions` and configurable by Owner/Admin.
- **BR-02 (Preserve Original + Standardized Area):** Every field record stores `originalArea`, `originalUnit` (e.g., `BIGHA`, `ACRE`), the `conversionFactorUsed` snapshot, and `areaInAcres = originalArea × conversionFactorUsed`.
- **BR-03 (Historical Snapshot):** Updating a district's conversion factor must **never** retroactively recalculate past fields, confirmed bookings, or issued invoices.

---

## 2. Pricing, Rates & Tax Rules

- **BR-04 (Configurable Service Rates):** Standard baseline rates:
  - Tractor + Rotavator: `₹1,000/hour` (operator + diesel included)
  - Seed Drill: `₹900/acre` (requires tractor + seed drill + operator)
  - Combine Harvester: `₹2,000/acre` (operator included)
  - Straw Reaper: Configurable (not specified in problem statement)
  - Small Tools: `₹300/day` + `₹1,000` refundable security deposit
- **BR-05 (Rate Snapshots):** When a booking is confirmed, copy the effective rate (`standard` or `group negotiated rate`), billing unit, and tax rate onto the booking record. Later catalog edits must not affect confirmed bookings.
- **BR-06 (Group Rate Scoping):** Negotiated group rates apply only to bookings tied to that `farmer_group` during the rate's effective validity window. Each group member still receives an individual job and individual invoice (or clearly itemized bill).
- **BR-07 (Configurable Tax / GST):** Problem statement treats eligible agricultural machinery hire as GST-free (`0%`). Keep `taxRate` configurable per rental service and verify actual statutory rules before production launch.

---

## 3. Multi-Resource Scheduling & Conflict Prevention

- **BR-08 (All-or-Nothing Atomic Allocation):** A booking cannot be confirmed unless **every** required resource is available simultaneously for the requested window:
  - Tractor + Rotavator → Tractor + Rotavator attachment + Operator
  - Seed Drill → Tractor + Seed Drill + Operator
  - Combine Harvester → Combine Harvester + Operator
  - Straw Reaper → Straw Reaper + compatible tractor/attachment (as configured) + Operator
  - Small Tools → Individual tool unit
- **BR-09 (Overlap Condition & DB Enforcement):** Two active allocations for the same resource conflict when `existingStart < requestedEnd && existingEnd > requestedStart`. Enforce via PostgreSQL transaction + locking/exclusion constraint and return HTTP `409 Conflict`.
- **BR-10 (Unavailable States Block Allocation):** Scheduling must reject:
  - Equipment in `UNDER_MAINTENANCE`, `BREAKDOWN`, `RETIRED`, or overlapping maintenance window
  - Operators on approved `LEAVE` or outside assigned shift
- **BR-11 (Travel Time Buffer):** Consecutive jobs for the same machine/operator in different villages must include the configured village-to-village travel buffer (default configurable fallback if a specific pair is not in the distance matrix).
- **BR-12 (Fair Queue — FCFS):** Waitlisted requests default to First Come, First Served ordered by original request timestamp. Any manual priority override requires:
  1. Authorized role (`Owner` or `Fleet Manager`)
  2. Mandatory reason string
  3. Immutable `audit_logs` record
- **BR-13 (Weather Rescheduling Preserves Priority):** When a booking is rescheduled due to weather/rain, it retains its original `queueTimestamp` / priority ahead of newer requests.

---

## 4. Field Job Execution & Proof-Based Billing

- **BR-14 (Booking ≠ Job):** A `Booking` is a future reservation; a `Job` is actual field work executed against that booking.
- **BR-15 (Engine Hours vs. Billable Hours):** Track `startEngineMeter`, `endEngineMeter`, `totalEngineHours = endEngineMeter - startEngineMeter`, `nonBillableDowntimeHours`, and `approvedBillableHours` separately.
- **BR-16 (Downtime Approval):** Non-billable downtime (e.g., tractor stuck in wet black soil) requires a recorded reason and explicit approval (manager or farmer verification) before reducing billable hours. Do not silently auto-deduct without auditability.
- **BR-17 (Meter Reading Monotonicity):** `endEngineMeter` must be `>= startEngineMeter`, and `startEngineMeter` must not be lower than the machine's last recorded engine hour reading (unless corrected by an audited admin override).
- **BR-18 (Interrupted Jobs):** If a machine breaks down mid-job, preserve the completed portion (hours/area worked so far) and record the remaining work separately so the farmer is never double-billed.
- **BR-19 (Linked Straw Reaper Follow-Up):** Completing a Combine Harvester job offers/creates a linked Straw Reaper booking request preserving farmer, field, and reference `parentJobId`. It still goes through normal availability checks.

---

## 5. Small Tools & Security Deposits

- **BR-20 (Deposits Are Liabilities):** Refundable security deposits (e.g., `₹1,000` for small tools) must **never** be counted as rental revenue. Track them in the `deposits` liability ledger (`COLLECTED → PARTIALLY_REFUNDED / REFUNDED / FORFEITED`).
- **BR-21 (Late & Damage Settlement):** On check-in, calculate:
  - `originalRentalCharge = bookedDays × dailyRate`
  - `lateDays = max(0, actualReturnDate - expectedReturnDate)` (configurable grace period)
  - `lateRentalCharge = lateDays × lateDailyRate`
  - `damageCharge` (requires inspection note + optional photo)
  - Net deposit refund and remaining payable amount calculated transparently based on whether rental charges are settled from the deposit or separately.
- **BR-22 (Condition Block):** If a returned tool is marked `DAMAGED` or `NEEDS_REPAIR`, automatically transition its status to `UNDER_REPAIR` so it cannot be checked out again until cleared.

---

## 6. Fuel, Maintenance & Spare Parts

- **BR-23 (Fuel Fill ≠ Fuel Consumption):** Diesel logs record fuel **filled** into a tank (date, litres, price/litre, machine, operator, optional job, meter reading, receipt). Do not assume all fuel filled during a job was consumed entirely by that job.
- **BR-24 (Engine-Hour Preventive Maintenance):** Maintenance due status is evaluated primarily by `currentEngineHours - lastServiceEngineHours >= serviceIntervalHours` (with optional calendar date due as a secondary trigger).
- **BR-25 (Breakdown Auto-Block):** Reporting an active breakdown immediately transitions the machine status to `BREAKDOWN` and flags all upcoming overlapping bookings for rescheduling.
- **BR-26 (No Negative Spare Stock):** Stock-out movements (maintenance consumption, adjustments) must reject quantities that would make `currentStock < 0` inside a database transaction.

---

## 7. Finance, Accounting & Reporting

- **BR-27 (Exact Decimal Arithmetic):** All monetary values, rates, quantities, and areas use `Prisma Decimal` (`DECIMAL(12,2)` for money, `DECIMAL(10,2)` or `(10,3)` for hours/acres). Never use JS floating point for ledger totals.
- **BR-28 (No Duplicate Financial Entries):** Enforce idempotency/uniqueness to prevent duplicate invoices for the same job/billable item, duplicate payment postings (unique `referenceNumber` when present), and duplicate expense entries.
- **BR-29 (Payment Allocation & Digital Khata):** A payment may cover one or multiple invoices via `payment_allocations`. Sum of allocations for a payment must not exceed the payment amount. A farmer's outstanding balance equals total issued debit invoices minus total settled credit payments/adjustments.
- **BR-30 (EMI Principal vs. Interest):** Equipment loan EMI payments must split into `principalAmount` (reduces loan balance / liability) and `interestAmount` (recorded as interest expense). Never treat the entire EMI as operating expense.
- **BR-31 (Subsidy Lifecycle):** Government subsidy claims follow `DRAFT → SUBMITTED → VERIFICATION → APPROVED → RECEIVED` (or `REJECTED`). Expected subsidy is not recognized as received cash until status reaches `RECEIVED`.
- **BR-32 (Dashboard Period Consistency & Anti-Double-Counting):**
  - `Today`, `Week`, and `Season` filters must apply consistently to all period-based metrics (revenue, costs, operating surplus, completed jobs, new requests).
  - Point-in-time snapshot metrics (current fleet availability, total current outstanding) must be labeled distinctly from period metrics.
  - Operating surplus (`revenue - running costs`) must be clearly distinguished from net profit (which additionally accounts for depreciation, loan interest, and overhead).
  - Never double-count revenue when an invoice consolidates multiple jobs across machines.

---

## 8. AI & External Integration Safety Rules

- **BR-33 (Human-in-the-Loop AI):** If voice-to-booking or AI parsing is enabled, extracted requests must land as **Inquiries (`PENDING_VERIFICATION`)**. AI may never auto-confirm bookings or allocate machines without staff validation.
- **BR-34 (Simulated Mode Transparency):** Any notification, weather check, or payment webhook running in mock/dev mode must explicitly record `isSimulated = true` and never report a fake external delivery as actually delivered.
