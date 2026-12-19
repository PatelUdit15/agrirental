# Integration Contracts — Cross-Module Communication

To keep the four modules decoupled while running inside a single PostgreSQL modular monolith, modules communicate through **public service interfaces** (for synchronous checks/writes inside a transaction) and **domain events** (for side effects like notifications and expense creation).

---

## 1. Synchronous Public Service Contracts

### 1.1 `coreService` (Owner: Dev 1)
| Method | Used By | Purpose |
|---|---|---|
| `getFarmerById(farmerId)` | Operations, Assets, Finance | Validate farmer existence & fetch village/preferred language |
| `getFieldById(fieldId)` | Operations | Fetch `areaInAcres`, `originalArea`, `villageId`, `currentCrop` |
| `resolveEffectiveRate({ serviceId, farmerGroupId, date })` | Operations, Finance | Return effective rate (group negotiated if active, else base rate), billing unit, and tax rate |
| `getServiceResourceRequirements(serviceId)` | Operations | Return required equipment types, quantities, and `requiresOperator` flag |
| `getVillageTravelBuffer(fromVillageId, toVillageId)` | Operations | Return travel buffer in minutes (with default fallback) |
| `getEquipmentById(equipmentId)` | Operations, Assets, Finance | Validate machine existence, status, and engine hours |
| `updateEquipmentStatus(equipmentId, status, tx)` | Operations, Assets | Transition machine status safely inside caller's Prisma transaction |
| `updateEquipmentEngineHours(equipmentId, newHours, tx)` | Operations, Assets | Monotonic update of `currentEngineHours` |
| `recordAuditLog(payload, tx)` | All Modules | Write immutable `audit_logs` entry |
| `sendNotification(payload)` | All Modules | Create Hindi/English notification record (marks `isSimulated`) |

### 1.2 `operationsService` (Owner: Dev 2)
| Method | Used By | Purpose |
|---|---|---|
| `getCompletedJobsForBilling({ farmerId, jobIds? })` | Finance | Return verified, unbilled jobs with approved billable hours / actual acres & rate snapshot |
| `getApprovedOperatorHours({ operatorId, periodStart, periodEnd })` | Finance | Sum approved working hours for payroll generation |
| `flagAffectedBookingsForEquipment({ equipmentId, startTime, endTime, reason, tx })` | Assets | Mark overlapping confirmed bookings as needing reschedule when maintenance/breakdown hits |
| `checkEquipmentHasActiveAllocation(equipmentId, startTime, endTime)` | Assets | Warn/prevent scheduling preventive maintenance over an active job without confirmation |

### 1.3 `assetsService` (Owner: Dev 3)
| Method | Used By | Purpose |
|---|---|---|
| `getPendingToolChargesForBilling({ farmerId, toolRentalIds? })` | Finance | Return returned tool rentals with original rental, late fee, damage fee, and deposit status |
| `getEquipmentRunningCosts({ equipmentId?, from, to })` | Finance | Aggregate fuel + maintenance + breakdown repair costs for profitability reports |
| `getOperationalAssetAlerts()` | Finance | Return overdue tools count, overdue/due maintenance count, and low/out-of-stock spare parts count |

### 1.4 `financeService` (Owner: Dev 4)
| Method | Used By | Purpose |
|---|---|---|
| `getFarmerOutstandingBalance(farmerId)` | Core, Operations | Show current unpaid dues on farmer profile / booking screen |
| `recordExpenseFromSource({ category, equipmentId, amount, sourceType, sourceId, incurredAt, description, tx })` | Assets, Finance | Idempotent expense entry keyed by `(sourceType, sourceId)` |
| `getUpcomingEmiAlerts(withinDays)` | Finance / Dashboard | Surface approaching or overdue tractor/harvester EMI installments |

---

## 2. Internal Domain Events

Events are emitted via `backend/src/events/` after the originating transaction commits (or via an outbox table for critical side effects):

| Event Name | Producer | Consumers | Payload (Minimum) |
|---|---|---|---|
| `booking.confirmed` | Operations | Core (notification) | `bookingId`, `farmerId`, `serviceName`, `startTime`, `snapshotRate` |
| `booking.rescheduled.weather` | Operations | Core (notification) | `bookingId`, `farmerId`, `oldStart`, `newStart`, `reason` |
| `job.assigned` | Operations | Core (notification) | `jobId`, `operatorId`, `equipmentIds`, `fieldId`, `startTime` |
| `job.completed` | Operations | Core (notification), Finance (ready to bill) | `jobId`, `bookingId`, `farmerId`, `billableHours`, `actualAreaAcres`, `isHarvester` |
| `job.harvester.completed` | Operations | Operations (prompt linked straw reaper) | `parentJobId`, `farmerId`, `fieldId` |
| `tool.overdue` | Assets | Core (notification) | `toolRentalId`, `equipmentId`, `farmerId`, `lateDays` |
| `tool.returned` | Assets | Finance (ready to bill/settle) | `toolRentalId`, `farmerId`, `originalCharge`, `lateCharge`, `damageCharge`, `depositId` |
| `fuel.logged` | Assets | Finance (expense sync) | `fuelLogId`, `equipmentId`, `totalCost`, `filledAt` |
| `maintenance.due` | Assets | Core (notification) | `equipmentId`, `currentEngineHours`, `dueEngineHours` |
| `maintenance.completed` | Assets | Finance (expense sync), Core (status reset) | `maintenanceRecordId`, `equipmentId`, `totalCost`, `completedAt` |
| `breakdown.reported` | Assets | Operations (flag affected bookings), Core (notify mechanic & manager) | `breakdownId`, `equipmentId`, `jobId`, `reason` |
| `spare.low_stock` | Assets | Core (notification) | `sparePartId`, `currentStock`, `minStockLevel` |
| `invoice.issued` | Finance | Core (notification) | `invoiceId`, `invoiceNumber`, `farmerId`, `totalAmount`, `dueDate` |
| `payment.received` | Finance | Core (notification) | `paymentId`, `farmerId`, `amount`, `method`, `newOutstanding` |
| `emi.due` | Finance | Core (notification) | `loanId`, `emiPaymentId`, `dueDate`, `totalAmount` |

---

## 3. Shared Error & Transaction Protocol

- When calling another module's service **inside a database transaction**, pass the optional Prisma transaction client `tx` so both modules commit or roll back atomically.
- Never catch and swallow `RESOURCE_CONFLICT` (`23P01` exclusion violation) or `NOT_FOUND` errors across module boundaries.
- For unblocking parallel development before another module is ready, return deterministic mock objects that match the exact contract shapes above (using seeded IDs).
