# Developer: Rohit — Inventory Manager and Mechanic

Act as a Senior Full-Stack ERP Developer specializing in equipment management, rental inventory and preventive maintenance.

Read README.md, the original problem statement, common-rules.md and all four developer specifications.

Implement only the Inventory Manager and Mechanic responsibilities.

Git branch: feature/inventory-maintenance.

Reuse Daksh's authentication, shared UI components and application layout.

## 1. Inventory Dashboard

Display:

- Total registered equipment.
- Equipment by category.
- Equipment operational condition.
- Available equipment.
- Equipment in use.
- Equipment under maintenance.
- Broken equipment.
- Total portable tools.
- Checked-out tools.
- Overdue tools.
- Deposits held.
- Fuel expenses.
- Maintenance due.
- Active breakdowns.
- Low-stock spare parts.

Consume Udit's authoritative scheduling information for reservation availability.

## 2. Equipment Master Management

Register individual physical assets.

The original fleet includes:

- 8 tractors.
- 5 seed drills.
- 2 combine harvesters.
- 2 straw reapers.
- Configurable rotavators.
- Configurable portable tools.

Store:

- Equipment code.
- Equipment name.
- Equipment category.
- Equipment type.
- Manufacturer.
- Model.
- Serial or registration number.
- Purchase date.
- Purchase cost.
- Current engine-hour reading.
- Operational condition.
- Maintenance interval.
- Photographs.
- Notes.

Support creation, editing, search, filtering and equipment history.

Do not invent unspecified fleet quantities.

## 3. Equipment Compatibility

Maintain compatibility relationships between tractors and attachments.

Support compatible rotavators, seed drills and straw reapers.

Expose compatibility data to Udit's scheduling engine.

Do not independently allocate booking resources.

## 4. Equipment Status

Support operational condition states:

- ACTIVE
- UNDER_MAINTENANCE
- BREAKDOWN
- RETIRED

Reservation states such as available, reserved and in use must be derived from the shared scheduling authority.

Do not allow independent status updates to bypass booking constraints.

## 5. Portable Tool Inventory

Manage individually identifiable:

- Battery sprayers.
- Water pumps.
- Other configured portable tools.

Each physical tool must have its own reference code and condition history.

Track:

- Current custody.
- Current condition.
- Availability.
- Rental history.
- Overdue status.
- Repair status.

Prevent the same physical tool from being checked out to multiple farmers simultaneously.

## 6. Tool Checkout

Support:

- Farmer selection using Udit's farmer service.
- Tool selection.
- Availability validation.
- Checkout date.
- Expected return date.
- Rental rate snapshot.
- Security deposit.
- Checkout inspection.
- Condition notes.
- Optional condition photographs.
- Rental confirmation.

Standard rental rate: INR 300/day.

Standard refundable security deposit: INR 1,000.

Both must be configurable according to approved business rules.

Coordinate payment recording with Daksh.

## 7. Tool Return and Inspection

On return:

- Record actual return date and time.
- Inspect tool condition.
- Compare checkout and return condition.
- Record damage.
- Capture photographs where appropriate.
- Calculate rental days.
- Calculate late days separately.
- Calculate approved damage charges.
- Determine deposit deduction.
- Determine refund.
- Record remaining payable amount.

Do not return a damaged tool to available inventory until it is approved for further use.

## 8. Late Charges and Deposit Settlement

Use a documented rental-day counting policy.

Example:

Planned rental: 2 days × INR 300 = INR 600.

Late return: 3 days × INR 300 = INR 900.

Approved damage: INR 400.

Deposit received: INR 1,000.

Damage deduction: INR 400.

Deposit refund: INR 600.

Total rental and late charges: INR 1,500.

Rental charges remain separately payable unless already settled.

Total charge including damage: INR 1,900.

Do not count the refundable deposit as revenue.

Do not charge the same damage twice.

If approved damage exceeds the deposit, expose the remaining charge to Daksh's billing service.

## 9. Overdue Tool Management

Display:

- Farmer name.
- Contact information.
- Tool identifier.
- Checkout date.
- Expected return date.
- Overdue duration.
- Estimated late charges.
- Deposit held.
- Last reminder.
- Follow-up status.

Send return reminders through Daksh's shared notification infrastructure.

Support follow-up notes.

## 10. Fuel Management

Record every diesel filling against the relevant machine and job.

Store:

- Fuel log reference.
- Equipment identifier.
- Job identifier.
- Operator identifier.
- Fuel quantity in litres.
- Unit price.
- Total cost.
- Date and time.
- Receipt reference.
- Notes.

Consume fuel submissions from Ritesh's operator portal.

Support approved correction workflows and duplicate submission prevention.

Distinguish fuel purchased or filled from fuel actually consumed.

Do not assume every litre filled was consumed by the same job.

Expose authoritative fuel expense records to Daksh.

## 11. Engine-Hour Management

Maintain the authoritative latest equipment meter reading.

Consume validated job meter readings from Ritesh.

Support:

- Initial meter reading.
- Latest meter reading.
- Reading history.
- Meter correction.
- Meter replacement or reset history.
- Engine-hour usage reports.

Prevent duplicate updates when job completion events are retried.

Do not decrease cumulative engine usage without an approved correction process.

## 12. Preventive Maintenance

Schedule maintenance according to engine-hour intervals.

Store:

- Equipment identifier.
- Maintenance type.
- Last service meter reading.
- Service interval.
- Next due meter reading.
- Current meter reading.
- Remaining hours.
- Maintenance status.
- Assigned mechanic.

Example:

Last service: 1,250 hours.
Service interval: 250 hours.
Next service due: 1,500 hours.
Current reading: 1,580 hours.
Maintenance overdue: 80 hours.

Create upcoming-service and overdue-service alerts.

Coordinate maintenance availability blocks with Udit.

Do not allow maintenance scheduling to silently overlap confirmed bookings.

## 13. Breakdown Management

Accept breakdown reports from Ritesh.

Support:

- Equipment reference.
- Active job reference.
- Breakdown description.
- Reported time.
- Current meter reading.
- Photographs.
- Severity.
- Assigned mechanic.
- Estimated repair duration.
- Repair notes.
- Required spare parts.
- Actual repair cost.

Immediately notify the assigned mechanic.

Coordinate with Udit to prevent new allocations and identify affected bookings.

Unknown repair completion time must not accidentally make the machine available.

## 14. Mechanic Dashboard

Display:

- New breakdown reports.
- Assigned repairs.
- Active repairs.
- Pending spare parts.
- Upcoming preventive maintenance.
- Overdue maintenance.
- Completed repairs.
- Equipment repair history.

Mechanics must only modify authorized repair records.

## 15. Repair Lifecycle

Support:

REPORTED → ASSIGNED → IN_PROGRESS → WAITING_FOR_PARTS → REPAIRED → CLOSED.

Allow approved transitions according to the repair workflow.

Record:

- Diagnosis.
- Work performed.
- Parts consumed.
- Labour cost.
- Completion time.
- Final equipment condition.
- Approval information.

Do not release equipment for booking until repair completion and required safety checks are approved.

Notify Udit when the equipment is operational again.

## 16. Spare Parts Inventory

Manage:

- Spare part code.
- Name.
- Compatible equipment.
- Current stock.
- Minimum stock.
- Unit cost.
- Supplier.
- Storage location.
- Reorder quantity.
- Stock movement history.

Support:

- Stock receipt.
- Stock issue.
- Repair consumption.
- Stock return.
- Authorized adjustment.
- Low-stock alerts.
- Pre-season stock preparation.

Prevent negative stock using transactional updates.

Every repair-related spare part issue must reference the repair record.

## 17. Supplier and Purchase Management

Support:

- Supplier profiles.
- Contact information.
- Purchase orders.
- Purchase items.
- Ordered quantities.
- Received quantities.
- Purchase costs.
- Delivery status.
- Purchase history.

Prevent duplicate stock receipts.

Expose approved purchase and expense records to Daksh.

## 18. Maintenance and Inventory Reports

Create:

- Equipment condition report.
- Equipment usage history.
- Maintenance due report.
- Overdue service report.
- Breakdown frequency report.
- Repair cost report.
- Fuel filling report.
- Tool rental history.
- Tool custody report.
- Overdue tool report.
- Deposit settlement report.
- Spare parts stock report.
- Low-stock report.

## 19. Required Frontend Pages

- /inventory/dashboard
- /equipment
- /equipment/:id
- /equipment-types
- /equipment-compatibility
- /tools
- /tool-rentals
- /tool-rentals/checkout
- /tool-rentals/:id/return
- /tool-rentals/overdue
- /tool-deposits
- /fuel-logs
- /maintenance
- /maintenance/history
- /breakdowns
- /spare-parts
- /stock-movements
- /suppliers
- /purchase-orders
- /mechanic/dashboard
- /mechanic/repairs
- /mechanic/repairs/:id

## 20. Database Ownership

Own approved models related to:

EquipmentType, Equipment, EquipmentCompatibility, ToolRental, ToolInspection, Deposit, DepositSettlement, FuelLog, EquipmentMeterHistory, MaintenanceSchedule, MaintenanceRecord, BreakdownReport, RepairTask, SparePart, SparePartCompatibility, StockMovement, Supplier, PurchaseOrder and PurchaseOrderItem.

Do not duplicate Farmer, User, Operator, Booking, ResourceAllocation, Job, Invoice, Payment or Expense models.

## 21. Integration Contracts

Provide Udit with equipment records, compatibility information and operational condition.

Use Udit's resource allocation service for maintenance and breakdown blocking.

Accept Ritesh's fuel submissions, breakdown reports and verified job meter readings.

Provide Daksh with approved tool rental charges, deposit settlements, fuel expenses, repair costs and purchase records.

Daksh owns authoritative financial transactions.

## 22. Acceptance Tests

Verify equipment registration, compatibility, concurrent tool checkout prevention, return inspection, late charge calculation, damage deductions, deposit refunds, fuel logging, engine-hour updates, overdue maintenance, breakdown blocking, repair completion, spare part consumption and negative stock prevention.

Create requirements.md, design.md and tasks.md.

Implement equipment master records and public contracts first, followed by portable tools, fuel, maintenance, breakdowns and inventory.