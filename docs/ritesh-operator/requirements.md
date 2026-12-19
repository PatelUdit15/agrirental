# Requirements — Ritesh (Machine Operator & Field Operations)

**Module:** Machine Operator Portal & Field Job Execution  
**Product:** Dharti ERP (Dharti Agri Rentals — Indore, MP)  
**Branch:** `feature/machineOperator` (operator portal specification)  
**Status:** Active implementation

> **Cross-module context:** `README.md`, `prompt/common-rules.md`, the problem statement analysis, and Daksh's implemented foundation (`docs/daksh-admin-finance/`, `backend/prisma/schema.prisma`, `frontend/src/components/shared/`) were reviewed. Udit (Booking & Fleet Manager) and Rohit (Inventory Manager & Mechanic) modules are not yet committed in the repository, so cross-module boundaries use documented contracts, public service interfaces, seeded job assignments, and clearly labeled development adapters.

---

## 1. Ownership Boundaries

### In Scope (Ritesh)
- **Database models:** `Job`, `JobResource`, `JobExecutionSegment`, `JobLog`, `JobMeterReading`, `JobAreaMeasurement`, `JobDowntime`, `JobPhoto`, `JobVerification`, `ApprovedWorkHours`, and durable `JobCompletionEvent`.
- **Operator Portal (11 mobile-first routes):**
  - `/operator/dashboard`, `/operator/jobs`, `/operator/jobs/:id`, `/operator/jobs/:id/execute`, `/operator/jobs/:id/measurements`, `/operator/jobs/:id/downtime`, `/operator/jobs/:id/verification`, `/operator/jobs/:id/fuel`, `/operator/jobs/:id/breakdown`, `/operator/history`, `/operator/profile`.
- **Core Workflows:**
  - Record-level operator authorization (operators see and mutate only their own assigned jobs).
  - Strict job lifecycle (`ASSIGNED -> DISPATCHED -> ARRIVED -> IN_PROGRESS -> PENDING_VERIFICATION -> COMPLETED`, plus `PAUSED`, `INTERRUPTED`, `CANCELLED`).
  - Engine-hour meter readings with non-negative/non-decreasing validation and correction request workflow.
  - Actual field area measurement preserved separately from Udit's registered field area, with discrepancy explanation & review flag.
  - Downtime tracking (pause/resume, overlap prevention, billable vs non-billable treatment, fleet manager approval).
  - Working-hour calculation separating engine hours, elapsed working time, downtime, approved billable hours, and approved operator payable hours.
  - Completion photo upload using Daksh's shared `multer` upload middleware with progress and retry support.
  - Simple Hindi-friendly Farmer Verification & Dispute resolution (`PENDING`, `VERIFIED`, `DISPUTED`, `MANAGER_REVIEW_REQUIRED`).
  - Fuel entry submission adapter (no duplicate `FuelLog` table).
  - Breakdown reporting adapter & interrupted job preservation (no independent repair sign-off).
  - Idempotent, transactional job completion emitting durable `JobCompletionEvent` for Daksh (Billing/Payroll), Udit (Bookings), and Rohit (Equipment Meters).
  - Public job assignment service (`createJobFromAssignment`) exposed for Udit's operations module.

### Out of Scope (Do NOT implement or duplicate)
- Staff authentication UI, global sidebar/layout/theme, or 24 shared UI primitives (reuse Daksh's).
- Booking creation, multi-resource allocation, or queue management (Udit).
- `FuelLog`, `BreakdownReport`, `Equipment` master, or repair completion (Rohit).
- Invoice generation or payroll calculation/disbursement (Daksh).

---

## 2. Functional Requirements & Acceptance Criteria

1. **REQ-OP-AUTH-01 — Record-Level Job Authorization**
   - Every `/api/v1/operator/*` endpoint requires authenticated `OPERATOR` (or `FLEET_MANAGER` / `SUPER_ADMIN` for authorized review/approval endpoints).
   - Operators can only read or mutate jobs where they are the assigned operator (`operatorUserId === req.user.id` or an assigned `JobResource`). Cross-operator access returns `403`.
2. **REQ-OP-LIFE-01 — Strict Lifecycle & Audit Trail**
   - Valid transitions:
     - `ASSIGNED` -> `DISPATCHED`, `CANCELLED`
     - `DISPATCHED` -> `ARRIVED`, `INTERRUPTED`, `CANCELLED`
     - `ARRIVED` -> `IN_PROGRESS`, `INTERRUPTED`, `CANCELLED`
     - `IN_PROGRESS` -> `PAUSED`, `PENDING_VERIFICATION`, `INTERRUPTED`
     - `PAUSED` -> `IN_PROGRESS`, `INTERRUPTED`
     - `PENDING_VERIFICATION` -> `COMPLETED` (requires valid `VERIFIED` status and no unresolved dispute), `IN_PROGRESS` (re-opened on authorized correction)
     - `INTERRUPTED` -> `IN_PROGRESS` (resumed / replacement segment)
   - Invalid transitions return `422`. Every transition appends an immutable `JobLog` and `AuditLog` with actor, role, timestamp, and notes.
3. **REQ-OP-METER-01 — Engine-Hour Meter Validation**
   - Records `equipmentId`, `startReading`, `endReading`, timestamps, `operatorId`, and optional meter photo.
   - `engineUsage = endReading - startReading`; rejects negative readings or `endReading < startReading` (`422`).
   - Compares with Rohit's authoritative equipment meter record when present; supports correction requests requiring manager approval.
4. **REQ-OP-AREA-01 — Actual Area Preservation & Discrepancy Review**
   - Preserves `registeredAreaOriginal`, `registeredAreaAcres`, and `estimatedBookingAcres` read-only alongside `actualAreaAcres`.
   - Significant discrepancy (default >= 15% difference from estimated/registered area) requires an explanation note and sets `requiresReview = true`. Never overwrites Udit's field record.
5. **REQ-OP-DOWN-01 — Downtime Overlap Prevention & Approval**
   - Supports all 8 reasons (`STUCK_IN_SOIL`, `EQUIPMENT_BREAKDOWN`, `RAIN`, `FARMER_DELAY`, `FUEL_REFILL`, `OPERATOR_BREAK`, `FIELD_ACCESS_ISSUE`, `OTHER`).
   - Prevents overlapping downtime windows on the same job/segment (`409 Conflict`).
   - Stores proposed billable treatment (`NON_BILLABLE`, `BILLABLE`, `PARTIAL`) and manager approval status. Does not auto-deduct downtime twice.
6. **REQ-OP-HOURS-01 — Separate Working Hour Metrics**
   - Computes and stores `engineHours`, `elapsedWorkingHours`, `totalDowntimeHours`, `approvedNonBillableDowntimeHours`, `approvedBillableHours`, and `approvedPayableHours` using `Prisma.Decimal`.
   - Scenario check: `1255 - 1250 = 5.000` engine hours, `1.000` approved non-billable downtime -> `4.000` approved billable hours -> `₹4,000.00` expected charge at `₹1,000/hour`.
7. **REQ-OP-PHOTO-01 — Completion Photographs**
   - Uses Daksh's `uploadSingleDocument` (`PDF/PNG/JPG/JPEG/WEBP <= 5 MB`), stores metadata (`jobId`, `fileUrl`, `fileName`, `category`, `uploadedById`, `uploadedAt`), supports progress & retry on mobile.
8. **REQ-OP-VERIFY-01 — Hindi Farmer Verification & Dispute Resolution**
   - Displays farmer, field, service, actual acres, approved billable hours, approved downtime, rate, expected charge, and photos in Hindi-friendly layout.
   - Records actual verification method (`ONSCREEN_SIGNATURE`, `FARMER_OTP_SIMULATED`, `ONSCREEN_CONFIRMATION`, `MANAGER_OVERRIDE`) and never claims an operator checkbox independently authenticates farmer identity.
   - If `DISPUTED`, preserves original measurements, records disagreement reason, notifies Fleet Manager, blocks completion (`422`), and requires authorized manager correction/approval before re-verification. Operators cannot approve their own disputed financial measurements (`403`).
9. **REQ-OP-FUEL-BREAKDOWN-01 — Fuel & Breakdown Adapters**
   - Submits fuel entries via Rohit's fuel adapter (`ROHIT_FUEL_ADAPTER` or live `fuel_logs` table when present) without creating a duplicate `FuelLog` model.
   - Submits breakdowns via Rohit's breakdown adapter (`ROHIT_BREAKDOWN_ADAPTER`), notifies Mechanic & Fleet Manager, and moves active job/segment to `INTERRUPTED` while preserving completed acreage, engine hours, downtime, and photos.
10. **REQ-OP-COMPLETE-01 — Idempotent Durable Completion**
    - Completion runs inside a database transaction, checks existing `JobCompletionEvent` by `jobId` (prevents duplicate completion with `409` or idempotent return), emits full Decimal-safe `JobCompletionEvent` payload, and notifies Udit/Rohit/Daksh adapters.
11. **REQ-OP-MOBILE-01 — Mobile-First UI Standards**
    - Reuses Daksh's design tokens and shared components, enforces >= 44px touch targets, numeric inputs (`inputMode="decimal"`), confirmation dialogs, and explicit loading/error/empty/success states at mobile viewports (375px+).
