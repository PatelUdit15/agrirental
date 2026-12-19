# Design Document: Farmer Portal

## Overview

The Farmer Portal adds a new FARMER role and farmer-facing capabilities to the existing Dharti Agri Rentals ERP system. It is implemented as an **additive module** (`backend/src/modules/farmer`) that **consumes existing authoritative services** without duplicating any staff-role functionality or creating second sources of truth for rates, allocations, ledger balances, or queue positions.

**Core Principles:**
- **Service Reuse**: All pricing, booking, queue, job, finance, and notification operations are delegated to existing modules owned by Daksh, Udit, Ritesh, and Rohit
- **Single Source of Truth**: The Farmer Portal never computes rates, queue positions, dues, or settlements independently — it displays values returned by authoritative services
- **Additive Extension**: New farmer-facing features extend existing services through their exported interfaces without altering staff-role behavior
- **Strict Authorization**: Every farmer request is scoped to the authenticated farmer's `farmerId`; cross-farmer access returns 403/404

**Technology Stack:**
- Backend: Express.js + Prisma + PostgreSQL + Zod validation + JWT authentication
- Frontend: React + Vite + Tailwind CSS (shared Dharti ERP design tokens)
- Authentication: JWT access + refresh tokens with FARMER role and embedded `farmerId`
- Authorization: RBAC middleware + record-level farmerId scoping

## Architecture

### Module Structure

```
backend/src/modules/farmer/
├── farmer.routes.js          # Express router mounting all farmer endpoints under /api/v1/farmer/*
├── farmer.controller.js      # Request handlers, response formatting, error envelope generation
├── farmer.service.js         # Business logic layer consuming existing services
└── farmer.validation.js      # Zod schemas for all farmer request payloads
```

### Integration Points

The Farmer Portal integrates with existing modules:

| Existing Module | Owner | Service Contract | Farmer Portal Usage |
|----------------|-------|------------------|---------------------|
| `auth` | Daksh | `login()`, `refreshSession()`, token lifecycle | Farmer authentication with mobile + password → JWT with FARMER role + farmerId |
| `master-data` | Daksh/Udit | Farmer CRUD, field CRUD, district conversions, service catalogue | Profile management, field registration, equipment catalogue |
| `pricing` | Udit | `resolveRate()`, rate snapshots, group rates | Equipment catalogue rates, booking estimates, group rate display |
| `booking-fleet/services/booking` | Udit | `createBooking()`, `confirmBooking()`, `cancelBooking()`, `rescheduleBooking()` | Booking requests, cancellations, rescheduling |
| `booking-fleet/services/queue` | Udit | Queue positions, waitlist states, promotion | Queue tracking, waitlist display |
| `booking-fleet/services/followup` | Udit | `createStrawReaperFollowUp()` | Automatic Straw Reaper follow-up after harvesting |
| `operator` (jobs adapter) | Ritesh | Job handoff, verification, dispute resolution | Work verification, dispute submission |
| `inventory-maintenance` (tool rentals) | Rohit | Tool checkout, return, damage inspection | Small tool rental requests, overdue tracking |
| `finance/invoices` | Daksh | Invoice generation, line items, GST exemption | Invoice list, downloadable invoices |
| `finance/payments` | Daksh | Payment recording, allocation, verification | Payment submissions, receipt download |
| `finance/khata` | Daksh | Digital ledger, outstanding dues calculation | Khata history, outstanding dues display |
| `finance/deposits` | Daksh | Deposit settlement, refund confirmation | Tool rental deposit settlement display |
| `notifications` | Daksh | `notificationAdapter.send()`, template rendering | All farmer notifications (booking confirmations, reminders, delays, verifications) |

### Authentication Flow

**Farmer Login:**
1. Farmer submits mobile number (10 digits) + password
2. Auth service validates credentials against existing farmer-linked User record
3. On success: JWT access token issued with `{ sub: userId, role: 'FARMER', farmerId: '<uuid>' }`
4. Refresh token issued following existing token rotation scheme
5. All subsequent requests include `Authorization: Bearer <access_token>`

**Authorization Checks:**
- `authenticate` middleware extracts JWT and populates `req.user`
- `requireRole('FARMER')` middleware verifies role
- Farmer service layer resolves `farmerId` from `req.user.farmerId` (never from request body/params)
- Every database query filters by `farmerId` to enforce record-level isolation

### Error Handling Strategy

**Standard Error Envelope:**
```javascript
{
  success: false,
  code: "VALIDATION_ERROR" | "AUTHORIZATION_ERROR" | "NOT_FOUND" | "CONFLICT" | "RATE_NOT_CONFIGURED",
  message: "Human-readable error message",
  details: { /* optional field-specific errors */ }
}
```

**HTTP Status Mapping:**
- 400: Malformed JSON, Zod schema violations
- 401: Unauthenticated request, expired/invalid token
- 403: Cross-farmer access attempt, missing FARMER role
- 404: Referenced record does not exist (or exists but belongs to another farmer)
- 409: Idempotency key conflict, concurrent resource conflict
- 422: Semantically invalid (zero quantity, end date before start date, unconfigured district conversion)
- 500: Unexpected server error (all such errors logged with request ID)

## Components and Interfaces

### Backend API Endpoints

All farmer endpoints are mounted under `/api/v1/farmer/*` and require authentication with FARMER role.

#### Authentication

```
POST /api/v1/farmer/auth/login
  Body: { mobile: string, password: string }
  Response: { accessToken, refreshToken, expiresIn, user: { farmerId, name, mobile, village, role: 'FARMER', permissions } }
  
POST /api/v1/farmer/auth/refresh
  Body: { refreshToken: string }
  Response: { accessToken, refreshToken, expiresIn, user }
  
POST /api/v1/farmer/auth/logout
  Body: { refreshToken: string }
  Response: { success: true, message: "Logged out successfully" }
```

#### Dashboard

```
GET /api/v1/farmer/dashboard
  Response: {
    upcomingBookings: Booking[],      // 5 soonest by scheduled date
    activeJobs: Job[],                 // 5 most recent in-progress
    completedServices: Job[],          // 5 most recently verified
    pendingRequests: Booking[],        // 5 most recent pending allocation
    outstandingDues: Decimal,          // Sum from finance service
    recentPayments: Payment[],         // 5 most recent
    activeToolRentals: ToolRental[],   // 5 earliest expected return
    unreadNotificationCount: number
  }
```

#### Profile & Fields

```
GET /api/v1/farmer/profile
  Response: { id, name, mobile, village, communicationPreference, languagePreference }
  
PATCH /api/v1/farmer/profile
  Body: { name?, mobile?, village?, communicationPreference?, languagePreference? }
  Response: { updated profile }
  Validation: Mobile must be 10 digits, not already registered to another farmer
  
GET /api/v1/farmer/fields
  Response: Field[]
  
POST /api/v1/farmer/fields
  Body: { village, plotIdentifier, crop, district, originalBigha: Decimal }
  Response: { created field with standardizedAcres computed }
  Validation: District must have configured conversion factor
  Idempotency: If farmer already has field with same village+plotIdentifier, return existing
```

#### Equipment & Booking Requests

```
GET /api/v1/farmer/equipment-catalogue
  Response: RentalService[] with { name, rate, billingUnit, deposit, isRateConfigured }
  
POST /api/v1/farmer/booking-requests
  Body: { fieldId, serviceId, estimatedQuantity, requestedStart, requestedEnd?, notes? }
  Headers: X-Idempotency-Key (optional)
  Response: { bookingRequest, estimatedCharge?, pendingRateConfiguration: boolean }
  Validation: Field must belong to authenticated farmer, estimatedQuantity > 0
```

#### Bookings

```
GET /api/v1/farmer/bookings
  Query: status?, limit?, offset?
  Response: { bookings: Booking[], total: number }
  
GET /api/v1/farmer/bookings/:id
  Response: Booking with { status, queuePosition, waitlistState, scheduledDate, assignedMachine, assignedOperator }
  
POST /api/v1/farmer/bookings/:id/cancel
  Body: { reason?: string }
  Response: { updated booking }
  Validation: Booking must be in cancellable state (not COMPLETED)
  
POST /api/v1/farmer/bookings/:id/reschedule
  Body: { newRequestedStart, reason?: string }
  Response: { updated booking, alternativeSlots? }
  Validation: Booking must be in reschedulable state
```

#### Work Verification & Disputes

```
GET /api/v1/farmer/jobs
  Query: status?, limit?, offset?
  Response: { jobs: Job[], total: number }
  
GET /api/v1/farmer/jobs/:id
  Response: Job with { actualAcres, meterReadings, billableHours, photos, expectedCharge, verificationStatus }
  
POST /api/v1/farmer/jobs/:id/verify
  Body: { confirmed: boolean }
  Response: { verified job }
  Validation: Job must be in PENDING_VERIFICATION status
  
POST /api/v1/farmer/jobs/:id/disputes
  Body: { reason: 'INCORRECT_AREA'|'INCORRECT_HOURS'|'INCORRECT_CHARGES', description: string }
  Response: { created dispute }
  Validation: Description max 1000 chars, job must be COMPLETED
```

#### Tool Rentals

```
GET /api/v1/farmer/tool-rentals
  Query: status?, limit?, offset?
  Response: { toolRentals: ToolRental[], total: number }
  
POST /api/v1/farmer/tool-rentals
  Body: { toolId, checkoutDate, expectedReturnDate, depositAcknowledged: boolean }
  Response: { created toolRental }
  Validation: expectedReturnDate > checkoutDate, depositAcknowledged must be true
  
GET /api/v1/farmer/tool-rentals/:id/settlement
  Response: { normalCharge, lateCharge, damageCharge, depositCollected, depositDeducted, refundDue, excessDamagePayable }
```

#### Invoices & Payments

```
GET /api/v1/farmer/invoices
  Query: status?, limit?, offset?
  Response: { invoices: Invoice[], total: number }
  
GET /api/v1/farmer/invoices/:id
  Response: Invoice with line items
  
GET /api/v1/farmer/invoices/:id/download
  Response: PDF document (Content-Type: application/pdf)
  
POST /api/v1/farmer/payments
  Body: { amount, method: 'CASH'|'UPI'|'POST_HARVEST_CREDIT', upiReference?, expectedPaymentDate? }
  Headers: X-Idempotency-Key (required)
  Response: { created payment }
  Validation: amount > 0, amount <= outstanding dues, UPI requires upiReference, POST_HARVEST_CREDIT requires expectedPaymentDate
  
GET /api/v1/farmer/khata
  Response: { entries: KhataEntry[], balance: Decimal }
```

#### Notifications

```
GET /api/v1/farmer/notifications
  Query: isRead?, limit?, offset?
  Response: { notifications: Notification[], total: number, unreadCount: number }
  
PATCH /api/v1/farmer/notifications/:id/mark-read
  Response: { updated notification }
```

### Frontend Routes

All farmer routes are mounted under `/farmer/*` and require FARMER role authentication.

```
/farmer/login                     # Login page (unauthenticated)
/farmer/dashboard                 # Dashboard aggregation (default landing)
/farmer/profile                   # Profile view/edit
/farmer/fields                    # Field list with register new field action
/farmer/equipment                 # Equipment catalogue with request booking action
/farmer/bookings                  # Booking list with status/queue/tracking
/farmer/bookings/:id              # Booking detail with cancel/reschedule actions
/farmer/jobs                      # Job list with verification/dispute actions
/farmer/jobs/:id                  # Job detail with photos, meters, expected charge
/farmer/tool-rentals              # Tool rental list with settlement details
/farmer/invoices                  # Invoice list with download action
/farmer/payments                  # Payment submission form
/farmer/khata                     # Digital khata history
/farmer/notifications             # Notification inbox
```

### Shared UI Components (Reused from Existing System)

- `<LoadingSpinner />` — Full-page or section loading state
- `<EmptyState message />` — Empty list placeholder
- `<ErrorBoundary />` — Error state with retry action
- `<Button variant primary|secondary />` — Tailwind-styled buttons
- `<Card />` — Content card container
- `<Badge color status />` — Status badges (pending, confirmed, completed, overdue)
- `<Table columns data />` — Responsive data table
- `<Modal />` — Overlay modal dialog
- `<Toast />` — Notification toast messages

## Data Models

### Additive Schema Changes

The Farmer Portal requires these **additive-only** changes to the existing Prisma schema:

#### 1. FARMER RoleCode

```prisma
enum RoleCode {
  SUPER_ADMIN
  ACCOUNTANT
  BOOKING_MANAGER
  FLEET_MANAGER
  OPERATOR
  INVENTORY_MANAGER
  MECHANIC
  FARMER              // NEW
}
```

#### 2. Farmer Portal Accounts Linking Table

This table links existing User records to Farmer records, enabling farmer authentication:

```prisma
model FarmerPortalAccount {
  id        String   @id @default(uuid()) @db.Uuid
  userId    String   @unique @db.Uuid
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  farmerId  String   @unique @db.Uuid
  farmer    Farmer   @relation(fields: [farmerId], references: [id], onDelete: Cascade)
  isActive  Boolean  @default(true)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@map("farmer_portal_accounts")
}
```

**Purpose:** Bridges the existing identity (`User`) and customer domain (`Farmer`) without altering either table's existing structure.

**Seed Data:** Migration script creates FarmerPortalAccount for each existing Farmer with a generated User record (FARMER role).

#### 3. Farmer Job Disputes Table

This table records farmer-raised disputes without altering Ritesh's Job model:

```prisma
enum DisputeReason {
  INCORRECT_AREA
  INCORRECT_HOURS
  INCORRECT_CHARGES
}

enum DisputeStatus {
  OPEN
  UNDER_REVIEW
  RESOLVED
}

model FarmerJobDispute {
  id              String        @id @default(uuid()) @db.Uuid
  jobId           String        @unique @db.Uuid
  farmerId        String        @db.Uuid
  reason          DisputeReason
  description     String        // Max 1000 chars validated in Zod
  status          DisputeStatus @default(OPEN)
  resolutionNotes String?
  resolvedAt      DateTime?
  resolvedByUserId String?      @db.Uuid
  createdAt       DateTime      @default(now())
  updatedAt       DateTime      @updatedAt

  @@index([farmerId, status])
  @@index([status])
  @@map("farmer_job_disputes")
}
```

**Purpose:** Farmer-specific dispute tracking without coupling to Ritesh's operator job workflow.

#### 4. Farmer Permissions

New permission codes for FARMER role (added to `config/permissions.js`):

```javascript
{ code: 'farmer:dashboard:read', module: 'farmer', description: 'View farmer dashboard' },
{ code: 'farmer:profile:read', module: 'farmer', description: 'View own profile' },
{ code: 'farmer:profile:write', module: 'farmer', description: 'Update own profile' },
{ code: 'farmer:fields:read', module: 'farmer', description: 'View own fields' },
{ code: 'farmer:fields:write', module: 'farmer', description: 'Register new fields' },
{ code: 'farmer:equipment:read', module: 'farmer', description: 'View equipment catalogue' },
{ code: 'farmer:bookings:read', module: 'farmer', description: 'View own bookings' },
{ code: 'farmer:bookings:write', module: 'farmer', description: 'Request, cancel, reschedule own bookings' },
{ code: 'farmer:jobs:read', module: 'farmer', description: 'View own jobs' },
{ code: 'farmer:jobs:verify', module: 'farmer', description: 'Verify own completed jobs' },
{ code: 'farmer:jobs:dispute', module: 'farmer', description: 'Raise disputes on own jobs' },
{ code: 'farmer:tool-rentals:read', module: 'farmer', description: 'View own tool rentals' },
{ code: 'farmer:tool-rentals:write', module: 'farmer', description: 'Request tool rentals' },
{ code: 'farmer:invoices:read', module: 'farmer', description: 'View own invoices' },
{ code: 'farmer:payments:write', module: 'farmer', description: 'Submit payments' },
{ code: 'farmer:khata:read', module: 'farmer', description: 'View own khata ledger' },
{ code: 'farmer:notifications:read', module: 'farmer', description: 'View own notifications' },
```

**RBAC Assignment:** All FARMER permissions are assigned to FARMER role only. No staff role receives farmer permissions.

### Entity Relationships

```
User (identity)
  ↓ 1:1
FarmerPortalAccount
  ↓ 1:1
Farmer (master data)
  ↓ 1:N
Field
  ↓ 1:N
Booking ← BookingQueue (queue position)
       ← BookingRateSnapshot (immutable pricing)
       ← ResourceAllocation (machine + operator)
       ← ExtJobHandoff → Job (Ritesh domain)
                       → FarmerJobDispute

Farmer
  ↓ 1:N
ToolRental → DepositLedger (Rohit/Daksh domain)

Farmer
  ↓ 1:N
Invoice → InvoiceLineItem
  ↓ 1:N
Payment → PaymentAllocation

Farmer
  ↓ 1:N
Notification
```

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The following properties define verifiable correctness for the Farmer Portal. These properties are derived from the requirements acceptance criteria and will be validated through property-based tests using a PBT library appropriate for Node.js (e.g., `fast-check`).

### Property 1: Farmer-Level Data Isolation

**For any** two distinct authenticated farmers A and B, and any generated record identifier owned by B (booking, job, field, tool rental, invoice, payment, khata entry, notification), every farmer-scoped read, update, confirm, dispute, or cancel request issued by farmer A against that identifier SHALL return a 403 or 404 error envelope, and no farmer-scoped response payload addressed to farmer A SHALL contain farmer B's name, phone, village, dues, balances, or booking details.

**Validates: Requirements 2.3, 2.4, 7.6, 10.7, 13.4**

---

### Property 2: Outstanding Balance Conservation

**For any** generated sequence of invoice issuances and payments for one farmer: each invoice's `outstandingAmount` SHALL equal `totalAmount` minus the sum of active payment allocations targeting that invoice; each payment's `allocatedAmount` plus `unallocatedAmount` SHALL equal its `amount`; and the farmer's khata balance SHALL equal the sum of signed farmer-ledger entries (debits as positive, credits as negative or vice versa per ledger convention). When a partial payment is allocated to an invoice, the invoice's outstanding SHALL update by exactly the allocated amount.

**Validates: Requirements 9.6, 9.7**

---

### Property 3: Unverified Payment Exclusion

**For any** generated farmer-submitted payment (UPI or post-harvest credit declaration), while its verification status is unverified, that payment SHALL contribute zero to any invoice's `paidAmount`, zero to outstanding dues reduction, and zero to khata credits. After an authorized finance user verifies the payment, it SHALL contribute exactly its `amount` once to the invoice paid amounts, outstanding dues reduction, and khata credits.

**Validates: Requirements 9.10, 9.11**

---

### Property 4: Deposit Settlement Arithmetic

**For any** generated tool rental settlement with `depositCollected`, `approvedDamageCharge`, `normalRentalCharge`, and `lateRentalCharge`:

- `totalCharges = normalRentalCharge + lateRentalCharge + approvedDamageCharge`
- `depositDeduction = min(depositCollected, approvedDamageCharge)`
- `depositRefundDue = depositCollected - depositDeduction`
- `excessDamagePayable = max(approvedDamageCharge - depositCollected, 0)`

And every displayed farmer-facing field (refund due, excess damage payable, deposit deducted) SHALL equal the authoritative settlement record's corresponding field.

**Validates: Requirements 8.8, 8.9**

---

### Property 5: Queue Priority Preservation

**For any** generated sequence of farmer-visible booking state transitions (creation, cancellation request, reschedule request, weather delay, waitlist promotion) initiated by farmer A, the relative order of all other farmers' queued bookings returned by the queue service SHALL be preserved. That is, the permutation of queue positions is the identity function on all positions not belonging to farmer A.

**Validates: Requirement 6.7** (implicit: farmers cannot manipulate queue order; their actions do not reorder others)

---

### Property 6: District Conversion Determinism and Equivalence

**For any** generated district with a configured Bigha-to-Acre conversion factor and any Bigha measurement (positive Decimal with up to 2 decimal places), the standardized acres SHALL equal the original measurement multiplied by that district's configured conversion factor, rounded to 3 decimal places using Decimal arithmetic. Converting the same input (district, Bigha measurement) twice SHALL yield identical output. Fields registered with the same district and original measurement SHALL produce identical stored `standardizedAcres`.

**Validates: Requirements 4.3, 4.4**

---

### Property 7: Field Reuse (No Duplicate Registration)

**For any** generated returning farmer with an existing registered field (identified by farmer, village, and plot identifier), every new booking request referencing that village and plot identifier SHALL reference the existing field's identifier, and the count of field records for that farmer and plot identifier SHALL remain unchanged (no duplicate field created).

**Validates: Requirements 4.5**

---

### Property 8: Estimate Equals Pricing Resolution

**For any** generated rental service and requested quantity with a configured rate, the portal's displayed estimated charge SHALL equal the pricing service's resolved rate multiplied by the quantity using Decimal arithmetic, with the monetary result rounded to exactly 2 decimals. For a service without a configured rate, the estimate SHALL be absent and the request SHALL be marked with pending-rate-configuration status. For group bookings with an active group rate, the group rate SHALL replace the standard rate in the same computation.

**Validates: Requirements 5.4, 11.1**

---

### Property 9: Billing Gate on Verification

**For any** generated job, invoice line items referencing that job SHALL exist in the finance domain only when the job's verification status is `verified` OR its associated dispute status is `resolved`. Jobs with verification status `pending`, `disputed` (with open dispute), or otherwise unresolved SHALL produce zero billable line items.

**Validates: Requirement 7.5**

---

### Property 10: Follow-Up Idempotence

**For any** generated verified harvesting booking (service code = `SVC-HARVESTER`), repeated calls to the follow-up generation service SHALL produce exactly one linked Straw Reaper booking whose `estimatedQuantity` equals the job's actual harvested acreage (expressed in acres to 2 decimal places). No duplicate Straw Reaper follow-up booking SHALL be created for the same verified harvesting booking.

**Validates: Requirements 10.1, 10.4**

---

### Property 11: GST Exemption Consistency

**For any** generated invoice: when the agricultural machine-hire GST exemption setting is enabled, the invoice's `taxAmount` SHALL be zero and `isTaxExemptApplied` SHALL be true. When the exemption setting is disabled, `taxAmount` SHALL equal `taxableAmount` multiplied by the configured `taxRate`, rounded to 2 decimals.

**Validates: Requirement 9.9**

---

### Property 12: Rejection Atomicity

**For any** generated invalid farmer payload (Zod schema violation, unknown identifier, cross-farmer reference, duplicate idempotency key with different payload, zero or negative quantity, end date before start date, district without configured conversion factor), the response SHALL use the standard error envelope with appropriate HTTP status (400, 403, 404, 409, or 422), and the database state relevant to the request (bookings, fields, payments, disputes, tool rentals) SHALL be identical before and after the call (no partial writes, no orphaned records).

**Validates: Requirements 13.2, 13.3, 13.5, 13.6**

---

### Property 13: Dashboard Aggregation Fidelity

**For any** generated farmer state (set of bookings, jobs, payments, tool rentals, invoices, notifications), each dashboard section's counts and monetary amounts SHALL equal a reference computation performed directly over that farmer's authoritative database records (via direct queries to booking, job, payment, tool rental, invoice, and notification tables filtered by farmerId). An empty farmer state (no records) SHALL yield explicit empty sections rather than zero-filled placeholders or sample data.

**Validates: Requirements 3.1, 3.2**

## Error Handling

### Validation Errors (400, 422)

- **Zod Schema Violations**: All request payloads validated before service calls
- **Semantic Validation**: Quantity > 0, end date > start date, mobile number 10 digits
- **Business Rule Violations**: District must have conversion factor, tool must be available
- **Response**: `{ success: false, code: "VALIDATION_ERROR", message: "...", details: { field: "error message" } }`

### Authorization Errors (401, 403)

- **Unauthenticated**: Missing or invalid JWT → 401
- **Wrong Role**: Authenticated user without FARMER role → 403
- **Cross-Farmer Access**: Farmer A requests Farmer B's record → 403 or 404 (to avoid enumeration)
- **Response**: `{ success: false, code: "AUTHORIZATION_ERROR" | "UNAUTHENTICATED", message: "..." }`

### Not Found Errors (404)

- **Non-Existent Record**: Requested ID does not exist in database
- **Privacy-Preserving**: 404 returned even if record exists but belongs to another farmer
- **Response**: `{ success: false, code: "NOT_FOUND", message: "Record not found" }`

### Conflict Errors (409)

- **Idempotency Key Conflict**: Same key reused with different payload
- **Resource Conflict**: Tool unavailable, booking slot taken
- **Response**: `{ success: false, code: "CONFLICT", message: "...", details: { alternatives: [...] } }`

### Service Errors (500, 503)

- **Upstream Service Failures**: Pricing service unavailable, database connection lost
- **Logging**: All 500 errors logged with request ID, stack trace, user context
- **Response**: `{ success: false, code: "INTERNAL_ERROR", message: "An unexpected error occurred. Reference: <requestId>" }`
- **User Experience**: Frontend displays generic error message + retry button

### Error Isolation

- **Dashboard Sections**: One failing section does not break entire dashboard
- **Notifications**: Notification creation failure does not roll back business operation
- **Partial Success**: Frontend handles mixed success/error states per section

## Testing Strategy

### Unit Tests (Example-Based)

Unit tests validate specific scenarios, edge cases, and error conditions:

**Coverage Areas:**
- **Authentication**: Valid/invalid credentials, token expiration, role verification
- **Validation**: Zod schema enforcement, business rule checks, boundary conditions
- **Authorization**: Cross-farmer access denial, 403/404 responses
- **Empty States**: Dashboard/list endpoints with no records
- **Error Handling**: Malformed JSON, missing required fields, invalid status transitions
- **UI Components**: Loading, empty, error, success states for each shared component
- **Service Integration**: Mocked service calls verify correct parameters passed

**Examples:**
- Login with unregistered mobile returns 401
- Field registration without district conversion returns 422
- Booking cancellation on completed booking returns 400
- Dashboard with no bookings returns empty array (not null)
- Payment submission without UPI reference when method=UPI returns 400

### Property-Based Tests (Universal Correctness)

Property-based tests use a PBT library (e.g., `fast-check` for Node.js) to validate the 13 correctness properties across **100+ randomized inputs per property**.

**Configuration:**
- Minimum 100 iterations per property test
- Each property test tagged with: `Feature: farmer-portal, Property {number}: {property_text}`
- Generators for: farmers, fields, bookings, jobs, payments, tool rentals, invoices
- Decimal arithmetic using `Prisma.Decimal` to match production precision

**Property Test Mapping:**

| Property | Test Focus | Generator Inputs |
|----------|-----------|------------------|
| CP-1 | Farmer isolation | 2 farmers, random record types (booking, job, field, etc.) |
| CP-2 | Balance conservation | Invoice + payment sequences, partial payments |
| CP-3 | Unverified payment exclusion | Farmer payments (UPI, post-harvest), verification flags |
| CP-4 | Deposit arithmetic | Tool rental settlements with varied deposit/damage amounts |
| CP-5 | Queue preservation | Farmer booking actions, queue snapshots before/after |
| CP-6 | District conversion determinism | District + Bigha pairs, repeated conversions |
| CP-7 | Field reuse | Returning farmer, existing field registrations |
| CP-8 | Estimate resolution | Services + quantities, configured/unconfigured rates, group rates |
| CP-9 | Billing gate | Jobs with varied verification/dispute statuses |
| CP-10 | Follow-up idempotence | Verified harvesting jobs, repeated follow-up calls |
| CP-11 | GST exemption | Invoices with exemption enabled/disabled |
| CP-12 | Rejection atomicity | Invalid payloads (schema violations, cross-farmer refs, conflicts) |
| CP-13 | Dashboard fidelity | Farmer states with varied record counts, reference queries |

**Example Property Test (CP-6):**
```javascript
// Feature: farmer-portal, Property 6: District Conversion Determinism and Equivalence
import fc from 'fast-check';
import { Prisma } from '@prisma/client';
import { convertBighaToAcres } from '../farmer.service.js';

test('CP-6: District conversion determinism', () => {
  fc.assert(
    fc.property(
      fc.record({
        districtId: fc.uuid(),
        conversionFactor: fc.double({ min: 0.1, max: 5.0 }),
        bigha: fc.double({ min: 0.01, max: 9999.99 }).map(n => new Prisma.Decimal(n.toFixed(2)))
      }),
      ({ districtId, conversionFactor, bigha }) => {
        const result1 = convertBighaToAcres(bigha, conversionFactor);
        const result2 = convertBighaToAcres(bigha, conversionFactor);
        
        // Same input produces identical output
        expect(result1.toFixed(3)).toBe(result2.toFixed(3));
        
        // Manual calculation matches
        const expected = bigha.mul(conversionFactor).toFixed(3);
        expect(result1.toFixed(3)).toBe(expected);
      }
    ),
    { numRuns: 100 }
  );
});
```

### Integration Tests

Integration tests verify end-to-end flows with real database (test instance) and mocked external adapters:

**Scenarios:**
- Farmer registers → logs in → views dashboard → submits booking request → views queue position
- Completed job → farmer verifies → invoice generated → payment submitted → outstanding dues updated
- Tool rental → checkout → return overdue → late charges calculated → deposit settlement → refund confirmed
- Harvesting job verified → Straw Reaper follow-up auto-generated → farmer confirms follow-up

**Setup:**
- Test database with seeded farmers, fields, services, rate configurations
- Mocked notification adapter (no real SMS/WhatsApp)
- Real JWT generation, Prisma queries, Zod validation

### Acceptance Testing

**Manual/Automated UI Tests:**
- Mobile viewport (360px width) rendering without horizontal scroll
- Loading/empty/error/success state transitions
- Hindi/English language switching
- Document downloads (invoice PDF, payment receipt)
- Notification read state updates

## Migration and Seed Plan

### Migration Strategy

**Phase 1: Schema Migration**
1. Add FARMER to RoleCode enum
2. Create FarmerPortalAccount table
3. Create FarmerJobDispute table with indexes
4. Add farmer permissions to Permission table
5. Assign farmer permissions to FARMER role in RolePermission table

**Phase 2: Data Backfill**
For each existing Farmer record:
1. Generate User record with FARMER role
2. Generate secure random password (communicated via SMS or in-person)
3. Create FarmerPortalAccount linking User ↔ Farmer
4. Set User.isActive = true

**Phase 3: Integration**
1. Mount farmer routes in `app.js`: `app.use('/api/v1/farmer', farmerRoutes);`
2. No changes to existing routes or middleware (additive only)

### Seed Data

**Development/Test Environment:**
```javascript
// Seed 10 test farmers with:
// - User accounts (mobile: 9876543210..9876543219, password: "Test@123")
// - 2-3 fields each with varied crops and districts
// - Existing bookings in various states (pending, confirmed, completed)
// - Completed jobs (some verified, some pending verification)
// - Outstanding invoices with partial payments
// - Active tool rentals (some overdue)
// - Notification history
```

**Production Migration:**
```javascript
// Seed script:
// 1. For each Farmer in production database:
//    - Generate User with FARMER role, mobile = farmer.phone
//    - Set initial password = hash of "Change@123" (force password change on first login)
//    - Create FarmerPortalAccount
//    - Send SMS: "Your Dharti ERP farmer portal is ready! Login: <mobile>, Password: Change@123"
// 2. Record all generated credentials in audit log
// 3. Dry-run mode available for validation before commit
```

### Rollback Plan

If farmer portal needs to be disabled:
1. Set all FARMER role users to `isActive = false` (preserves data)
2. Remove farmer routes from `app.js`
3. Database tables remain (no data loss) for future re-enablement

