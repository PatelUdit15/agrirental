# Database Design — Agri Equipment Rental Management System

**Database:** PostgreSQL  
**ORM:** Prisma ORM (multi-file schema under `backend/prisma/schema/`)  
**Money & Quantities:** `DECIMAL(12,2)` for currency, `DECIMAL(10,2)` / `DECIMAL(10,3)` for hours/areas/fuel.

---

## 1. Prisma Multi-File Schema Layout

| Schema File | Owner | Primary Entities |
|---|---|---|
| `base.prisma` | Migration Owner | `generator`, `datasource`, shared enums |
| `core.prisma` | Dev 1 (Core) | `users`, `roles`, `villages`, `village_distances`, `unit_conversions`, `farmers`, `fields`, `farmer_groups`, `group_members`, `group_rates`, `equipment_types`, `equipment`, `equipment_compatibility`, `rental_services`, `service_resources`, `notifications`, `audit_logs` |
| `operations.prisma` | Dev 2 (Operations) | `operators`, `operator_skills`, `operator_leaves`, `inquiries`, `bookings`, `resource_allocations`, `jobs`, `job_logs`, `weather_events` |
| `assets.prisma` | Dev 3 (Assets) | `tool_rentals`, `deposits`, `fuel_logs`, `maintenance_records`, `breakdown_reports`, `suppliers`, `spare_parts`, `spare_part_compatibility`, `stock_movements` |
| `finance.prisma` | Dev 4 (Finance) | `invoices`, `invoice_items`, `payments`, `payment_allocations`, `expenses`, `payroll_records`, `loans`, `emi_payments`, `subsidy_claims` |

---

## 2. Core Entity Relationship Overview

```mermaid
erDiagram
    VILLAGE ||--o{ FARMER : locates
    VILLAGE ||--o{ FIELD : locates
    UNIT_CONVERSION ||--o{ FIELD : converts
    FARMER ||--o{ FIELD : owns
    FARMER_GROUP ||--o{ GROUP_MEMBER : contains
    FARMER ||--o{ GROUP_MEMBER : joins
    FARMER_GROUP ||--o{ GROUP_RATE : negotiates
    RENTAL_SERVICE ||--o{ SERVICE_RESOURCE : requires
    EQUIPMENT_TYPE ||--o{ EQUIPMENT : categorizes
    FARMER ||--o{ INQUIRY : submits
    INQUIRY ||--o| BOOKING : converts_to
    FARMER ||--o{ BOOKING : places
    FIELD ||--o{ BOOKING : targets
    RENTAL_SERVICE ||--o{ BOOKING : booked_for
    BOOKING ||--o{ RESOURCE_ALLOCATION : reserves
    EQUIPMENT ||--o{ RESOURCE_ALLOCATION : allocated_in
    OPERATOR ||--o{ RESOURCE_ALLOCATION : assigned_in
    OPERATOR ||--o{ OPERATOR_LEAVE : takes
    BOOKING ||--o| JOB : executes_as
    JOB ||--o{ JOB_LOG : records
    EQUIPMENT ||--o{ FUEL_LOG : receives
    EQUIPMENT ||--o{ MAINTENANCE_RECORD : undergoes
    EQUIPMENT ||--o{ BREAKDOWN_REPORT : suffers
    SPARE_PART ||--o{ STOCK_MOVEMENT : tracks
    EQUIPMENT ||--o{ TOOL_RENTAL : rented_as
    TOOL_RENTAL ||--o{ DEPOSIT : secures
    FARMER ||--o{ INVOICE : billed
    INVOICE ||--o{ INVOICE_ITEM : details
    JOB ||--o{ INVOICE_ITEM : billed_by
    TOOL_RENTAL ||--o{ INVOICE_ITEM : billed_by
    FARMER ||--o{ PAYMENT : makes
    PAYMENT ||--o{ PAYMENT_ALLOCATION : splits_across
    INVOICE ||--o{ PAYMENT_ALLOCATION : settled_by
    EQUIPMENT ||--o{ LOAN : financed_by
    LOAN ||--o{ EMI_PAYMENT : repaid_by
    EQUIPMENT ||--o{ SUBSIDY_CLAIM : claimed_for
```

---

## 3. Detailed Table Specifications

### 3.1 Core (`core.prisma`)

| Table | Key Columns | Constraints / Notes |
|---|---|---|
| `roles` | `id`, `name` (UNIQUE), `permissions` (JSONB) | Seeded RBAC roles |
| `users` | `id`, `name`, `email` (UNIQUE), `phone`, `passwordHash`, `roleId`, `isActive` | Staff & optional portal accounts |
| `villages` | `id`, `name`, `district`, `state`, `latitude`, `longitude` | UNIQUE(`name`, `district`) |
| `village_distances` | `id`, `fromVillageId`, `toVillageId`, `distanceKm`, `travelMinutes` | Travel buffer lookup matrix |
| `unit_conversions` | `id`, `district`, `unitName` (`BIGHA`), `toAcresFactor` (DECIMAL), `effectiveFrom`, `isActive` | Never hardcoded |
| `farmers` | `id`, `farmerCode` (UNIQUE, `FRM-1001`), `name`, `phone` (UNIQUE), `villageId`, `preferredLanguage` (`hi`), `status` | Searchable by phone |
| `fields` | `id`, `fieldCode` (UNIQUE), `farmerId`, `villageId`, `name`, `originalArea`, `originalUnit`, `conversionFactorUsed`, `areaInAcres`, `currentCrop`, `soilType`, `gpsLat`, `gpsLng` | Preserves original + standardized area |
| `farmer_groups` | `id`, `groupCode` (UNIQUE), `name`, `villageId`, `leaderFarmerId`, `isActive` | e.g. Village A Farmers Group |
| `group_members` | `id`, `groupId`, `farmerId`, `joinedAt` | UNIQUE(`groupId`, `farmerId`) |
| `group_rates` | `id`, `groupId`, `serviceId`, `negotiatedRate`, `billingUnit`, `validFrom`, `validTo`, `isActive` | Scoped negotiated pricing |
| `equipment_types` | `id`, `code` (UNIQUE), `name`, `category` (`HEAVY_MACHINE`, `ATTACHMENT`, `SMALL_TOOL`) | Tractors, Seed Drills, Harvesters, etc. |
| `equipment` | `id`, `assetCode` (UNIQUE, `TR-001`), `equipmentTypeId`, `name`, `registrationNo`, `status`, `purchaseDate`, `purchaseCost`, `currentEngineHours`, `lastServiceEngineHours`, `serviceIntervalHours`, `hourlyOperatingCost`, `isActive` | Status: `AVAILABLE`, `RESERVED`, `IN_USE`, `UNDER_MAINTENANCE`, `BREAKDOWN`, `UNDER_REPAIR`, `RETIRED` |
| `equipment_compatibility` | `id`, `primaryTypeId`, `attachmentTypeId` | e.g. Tractor ↔ Seed Drill / Rotavator |
| `rental_services` | `id`, `code` (UNIQUE), `name`, `billingUnit` (`PER_HOUR`, `PER_ACRE`, `PER_DAY`, `CUSTOM`), `baseRate`, `defaultDeposit`, `taxRate`, `includesOperator`, `includesFuel`, `isActive` | Configurable rates & GST |
| `service_resources` | `id`, `serviceId`, `equipmentTypeId`, `quantity`, `requiresOperator` | Defines atomic bundle needed |
| `notifications` | `id`, `recipientType`, `recipientId`, `channel` (`WHATSAPP`, `SMS`, `IN_APP`), `templateCode`, `language`, `messageBody`, `status`, `isSimulated`, `sentAt` | Hindi communication log |
| `audit_logs` | `id`, `actorUserId`, `action`, `entityType`, `entityId`, `reason`, `beforeData` (JSONB), `afterData` (JSONB), `createdAt` | Immutable audit trail |

### 3.2 Operations (`operations.prisma`)

| Table | Key Columns | Constraints / Notes |
|---|---|---|
| `operators` | `id`, `operatorCode` (UNIQUE), `userId` (nullable), `name`, `phone`, `hourlyWageRate`, `isActive` | Linked to staff user if portal-enabled |
| `operator_skills` | `id`, `operatorId`, `equipmentTypeId` | Ensures qualified operator assignment |
| `operator_leaves` | `id`, `operatorId`, `startTime`, `endTime`, `reason`, `status` (`PENDING`, `APPROVED`, `REJECTED`) | Blocks scheduling when `APPROVED` |
| `inquiries` | `id`, `inquiryCode` (UNIQUE), `farmerId` (nullable), `callerPhone`, `channel` (`PHONE`, `MISSED_CALL`, `WHATSAPP_VOICE`, `WHATSAPP_TEXT`, `WALK_IN`, `GROUP`, `ONLINE`), `rawTranscript`, `aiExtractedPayload` (JSONB), `status` (`NEW`, `PENDING_VERIFICATION`, `CONVERTED`, `CANCELLED`), `receivedAt` | All channels enter here first |
| `bookings` | `id`, `bookingCode` (UNIQUE), `inquiryId` (nullable), `farmerId`, `fieldId`, `serviceId`, `farmerGroupId` (nullable), `parentJobId` (nullable, linked straw reaper), `requestedStart`, `requestedEnd`, `queueTimestamp`, `priorityLevel`, `priorityOverrideReason`, `snapshotRate`, `snapshotBillingUnit`, `snapshotTaxRate`, `status`, `notes` | Status: `WAITLISTED`, `CONFIRMED`, `IN_PROGRESS`, `COMPLETED`, `RESCHEDULED`, `CANCELLED` |
| `resource_allocations` | `id`, `bookingId`, `resourceType` (`EQUIPMENT`, `OPERATOR`), `equipmentId` (nullable), `operatorId` (nullable), `startTime`, `endTime`, `travelBufferMinutes`, `status` (`ACTIVE`, `RELEASED`, `CANCELLED`) | **Critical:** DB exclusion constraint prevents overlap |
| `jobs` | `id`, `jobCode` (UNIQUE), `bookingId`, `farmerId`, `fieldId`, `operatorId`, `status`, `dispatchedAt`, `arrivedAt`, `startedAt`, `endedAt`, `actualAreaAcres`, `completionPhotoUrl`, `farmerVerified`, `farmerVerifiedAt`, `verificationNotes`, `isPartialAfterBreakdown` | Status: `ASSIGNED`, `DISPATCHED`, `ARRIVED`, `IN_PROGRESS`, `PENDING_VERIFICATION`, `COMPLETED`, `INTERRUPTED` |
| `job_logs` | `id`, `jobId`, `startEngineMeter`, `endEngineMeter`, `totalEngineHours`, `nonBillableDowntimeHours`, `downtimeReason`, `downtimeApprovedById`, `downtimeApprovedAt`, `approvedBillableHours`, `notes` | Separates engine vs. billable hours |
| `weather_events` | `id`, `villageId` (nullable), `district`, `rainfallMm`, `severity`, `windowStart`, `windowEnd`, `source`, `isSimulated`, `affectedBookingsCount` | Drives weather rescheduling |

### 3.3 Assets (`assets.prisma`)

| Table | Key Columns | Constraints / Notes |
|---|---|---|
| `tool_rentals` | `id`, `rentalCode` (UNIQUE), `equipmentId`, `farmerId`, `checkedOutAt`, `expectedReturnAt`, `actualReturnAt`, `bookedDays`, `lateDays`, `dailyRateSnapshot`, `lateDailyRateSnapshot`, `originalRentalCharge`, `lateCharge`, `damageCharge`, `checkoutCondition`, `returnCondition`, `checkoutPhotoUrl`, `returnPhotoUrl`, `damageNotes`, `status` (`CHECKED_OUT`, `OVERDUE`, `RETURNED`, `LOST`) | Portable tools (sprayers, pumps) |
| `deposits` | `id`, `toolRentalId`, `farmerId`, `amountCollected`, `amountDeducted`, `amountRefunded`, `status` (`COLLECTED`, `PARTIALLY_REFUNDED`, `REFUNDED`, `FORFEITED`), `settledAt`, `settledById`, `notes` | **Liability**, never rental revenue |
| `fuel_logs` | `id`, `fuelLogCode` (UNIQUE), `equipmentId`, `operatorId`, `jobId` (nullable), `litres`, `pricePerLitre`, `totalCost`, `engineMeterAtFill`, `receiptUrl`, `filledAt` | Records fuel filled, not assumed consumed |
| `maintenance_records` | `id`, `maintenanceCode` (UNIQUE), `equipmentId`, `mechanicId`, `type` (`PREVENTIVE`, `CORRECTIVE`), `scheduledStart`, `scheduledEnd`, `completedAt`, `engineHoursAtService`, `laborCost`, `partsCost`, `totalCost`, `status`, `notes` | Blocks scheduling during window |
| `breakdown_reports` | `id`, `breakdownCode` (UNIQUE), `equipmentId`, `reportedByOperatorId`, `assignedMechanicId`, `jobId` (nullable), `locationText`, `reason`, `photoUrl`, `estimatedRepairMinutes`, `repairCost`, `status` (`REPORTED`, `IN_REPAIR`, `RESOLVED`), `reportedAt`, `resolvedAt` | Auto-blocks equipment on report |
| `suppliers` | `id`, `name`, `phone`, `email`, `address`, `isActive` | Spare parts vendors |
| `spare_parts` | `id`, `partCode` (UNIQUE), `name`, `unit`, `currentStock`, `minStockLevel`, `unitCost`, `supplierId`, `isActive` | Low/out-of-stock alerting |
| `spare_part_compatibility` | `id`, `sparePartId`, `equipmentTypeId` | Links parts to machine types |
| `stock_movements` | `id`, `sparePartId`, `movementType` (`IN`, `OUT`, `ADJUSTMENT`), `quantity`, `unitCost`, `maintenanceRecordId` (nullable), `breakdownReportId` (nullable), `performedById`, `notes`, `createdAt` | Prevents negative stock via tx |

### 3.4 Finance (`finance.prisma`)

| Table | Key Columns | Constraints / Notes |
|---|---|---|
| `invoices` | `id`, `invoiceNumber` (UNIQUE, `INV-2026-001`), `farmerId`, `issuedAt`, `dueDate`, `subtotal`, `taxAmount`, `totalAmount`, `paidAmount`, `status` (`DRAFT`, `ISSUED`, `PARTIALLY_PAID`, `PAID`, `VOID`), `notes` | Consolidated or single-job bills |
| `invoice_items` | `id`, `invoiceId`, `jobId` (nullable), `toolRentalId` (nullable), `equipmentId` (nullable), `description`, `quantity`, `unit`, `unitRate`, `taxRate`, `lineTotal` | UNIQUE guards prevent duplicate billing |
| `payments` | `id`, `paymentCode` (UNIQUE), `farmerId`, `amount`, `paymentMethod` (`CASH`, `UPI`, `BANK_TRANSFER`, `ADJUSTMENT`), `referenceNumber` (nullable UNIQUE), `collectedById`, `paidAt`, `notes` | Supports partial & harvest credit |
| `payment_allocations` | `id`, `paymentId`, `invoiceId`, `allocatedAmount`, `createdAt` | UNIQUE(`paymentId`, `invoiceId`) |
| `expenses` | `id`, `expenseCode` (UNIQUE), `category` (`FUEL`, `MAINTENANCE`, `SPARE_PARTS`, `SALARY`, `LOAN_INTEREST`, `OVERHEAD`, `OTHER`), `equipmentId` (nullable), `amount`, `sourceType`, `sourceId`, `incurredAt`, `description` | UNIQUE(`sourceType`, `sourceId`) prevents duplicates |
| `payroll_records` | `id`, `operatorId`, `periodStart`, `periodEnd`, `approvedHours`, `hourlyRateSnapshot`, `overtimeAmount`, `advances`, `deductions`, `netPayable`, `status` (`DRAFT`, `APPROVED`, `PAID`), `paidAt` | UNIQUE(`operatorId`, `periodStart`, `periodEnd`) |
| `loans` | `id`, `loanCode` (UNIQUE), `equipmentId` (nullable), `lenderName`, `principalAmount`, `interestRatePercent`, `emiAmount`, `startDate`, `tenureMonths`, `remainingPrincipal`, `status` | Tractor/harvester financing |
| `emi_payments` | `id`, `loanId`, `installmentNo`, `dueDate`, `paidDate`, `totalAmount`, `principalAmount`, `interestAmount`, `status` (`PENDING`, `PAID`, `OVERDUE`), `referenceNumber` | Splits principal vs. interest |
| `subsidy_claims` | `id`, `claimCode` (UNIQUE), `equipmentId`, `schemeName`, `eligiblePurchaseCost`, `subsidyRatePercent`, `expectedAmount`, `receivedAmount`, `status` (`DRAFT`, `SUBMITTED`, `VERIFICATION`, `APPROVED`, `RECEIVED`, `REJECTED`), `submittedAt`, `approvedAt`, `receivedAt` | Tracks claim lifecycle |

---

## 4. Concurrency Constraint SQL (Critical Migration)

Prisma schema alone does not emit PostgreSQL exclusion constraints, so include this in a custom SQL migration for `operations`:

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE resource_allocations
  ADD CONSTRAINT no_overlapping_equipment_allocation
  EXCLUDE USING gist (
    equipment_id WITH =,
    tstzrange(start_time, end_time, '[)') WITH &&
  )
  WHERE (status = 'ACTIVE' AND equipment_id IS NOT NULL);

ALTER TABLE resource_allocations
  ADD CONSTRAINT no_overlapping_operator_allocation
  EXCLUDE USING gist (
    operator_id WITH =,
    tstzrange(start_time, end_time, '[)') WITH &&
  )
  WHERE (status = 'ACTIVE' AND operator_id IS NOT NULL);
```

When a concurrent booking violates either constraint, PostgreSQL throws error code `23P01` (`exclusion_violation`). The Operations service maps `23P01` cleanly to **HTTP `409 Conflict`**.
