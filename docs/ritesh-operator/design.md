# Design — Ritesh (Machine Operator & Field Operations)

## 1. Architecture Fit (Modular Monolith)
Ritesh's module lives inside the shared Express + Prisma + React codebase established by Daksh:

- **Backend:** `backend/src/modules/operator/`
  - `operator.routes.js` — Express routes under `/api/v1/operator`
  - `operator.controller.js` — Thin HTTP handlers using `sendSuccess`
  - `operator.service.js` — Lifecycle state machine, meter/area/downtime/hours/verification/completion logic
  - `operator.validation.js` — Zod schemas for all requests
  - `operator.integrations.js` — Explicit adapters for Udit (Bookings/Allocations), Rohit (Equipment Meters/Fuel/Breakdowns), and Daksh (Payroll read, Notifications)
  - `operator.publicService.js` — Public interface (`createJobFromAssignment`, `getJobsByBooking`, `getJobCompletionContract`) for Udit and Daksh
- **Frontend:** `frontend/src/modules/operator/`
  - `operatorApi.js` — Axios calls via `frontend/src/services/api.js`
  - `pages/` — All 11 required `/operator/*` pages reusing Daksh's 24 shared UI components

## 2. Database Models (Prisma — Owned by Ritesh)
All tables use UUID primary keys, human-readable business codes (`JOB-YYYY-XXXX`), `Decimal(12,3)` for hours/acres, `Decimal(14,2)` for money snapshots, and UTC timestamps:

1. `Job` (`jobs`): Core field execution record referencing `bookingId`, `farmerId`, `fieldId`, `rentalServiceId`, `operatorUserId`, `operatorId`, read-only snapshots (farmer, village, field, crop, service, registered area, estimated acres, rate snapshot, billing unit), lifecycle `status`, `scheduledStartAt`, `scheduledEndAt`, `dispatchedAt`, `arrivedAt`, `startedAt`, `pausedAt`, `interruptedAt`, `completedAt`, `interruptionReason`, `remainingWorkNotes`, `arrivalNotes`.
2. `JobResource` (`job_resources`): Equipment & operator assignments linked to a `Job` (`equipmentId`, `equipmentCode`, `equipmentName`, `resourceRole` e.g. `PRIMARY_MACHINE` / `ATTACHMENT` / `OPERATOR`, `operatorId`, `operatorUserId`).
3. `JobExecutionSegment` (`job_execution_segments`): Supports interrupted and resumed jobs or replacement equipment/operators without losing prior completed acreage/hours.
4. `JobLog` (`job_logs`): Immutable transition & operational event log (`fromStatus`, `toStatus`, `actorId`, `actorRole`, `notes`, `metadata`, `createdAt`).
5. `JobMeterReading` (`job_meter_readings`): Per-equipment start/end readings, usage calculation, photo reference, authoritative comparison snapshot, and manager correction status (`RECORDED`, `CORRECTION_REQUESTED`, `APPROVED`, `REJECTED`).
6. `JobAreaMeasurement` (`job_area_measurements`): Preserves `registeredAreaOriginal`, `registeredAreaAcres`, `estimatedBookingAcres`, `actualAreaAcres`, discrepancy percentage, `requiresReview`, `discrepancyReason`, and manager review decision.
7. `JobDowntime` (`job_downtimes`): Non-overlapping downtime intervals (`startTime`, `endTime`, `durationHours`, `reason`, `proposedTreatment`, `approvalStatus`, `approvedById`, `photoUrl`, `notes`).
8. `JobPhoto` (`job_photos`): Field/meter/downtime/verification photo metadata (`category`, `fileUrl`, `fileName`, `mimeType`, `sizeBytes`, `uploadedById`).
9. `JobVerification` (`job_verifications`): Farmer confirmation/dispute record (`status`: `PENDING | VERIFIED | DISPUTED | MANAGER_REVIEW_REQUIRED`, `verificationMethod`, `farmerSignatureData`, `disputeReason`, `correctedById`, `correctionNotes`, `approvalHistory`).
10. `ApprovedWorkHours` (`approved_work_hours`): Per-job & per-operator/segment approved hour breakdown (`engineHours`, `elapsedWorkingHours`, `totalDowntimeHours`, `approvedNonBillableDowntimeHours`, `approvedBillableHours`, `approvedPayableHours`, `expectedChargeAmount`).
11. `JobCompletionEvent` (`job_completion_events`): Durable idempotent completion contract (`eventId` unique, `jobId` unique, full JSON + indexed Decimal columns).

## 3. Security & Concurrency
- All operator endpoints enforce `authenticate` + `requirePermissions('operator:jobs:read' | 'operator:jobs:execute')` and verify `operatorUserId === req.user.id` (or `JobResource.operatorUserId === req.user.id`).
- Manager approval endpoints (`downtime approve`, `dispute resolve`, `meter correction approve`) require `requirePermissions('operator:jobs:review')` (`FLEET_MANAGER`, `SUPER_ADMIN`) and explicitly block an operator from approving their own disputed measurements (`403`).
- Job completion uses `prisma.$transaction` with `JobCompletionEvent` unique `jobId` constraint to guarantee zero duplicate completion events.
- Uploaded files are served via authenticated `GET /api/v1/operator/uploads/:filename` with path-traversal protection (`path.basename`).

## 4. Mobile-First UI Design
- Built inside Daksh's `AppLayout` and `Dharti ERP` design tokens (`#173F35`, `#287A50`, `#F6F8F4`, `#FFFFFF`).
- Action buttons and form inputs use `min-h-[44px]` touch targets, `inputMode="decimal"` on measurements, explicit Hindi labels on `/operator/jobs/:id/verification`, and `ConfirmDialog` before destructive/lifecycle actions.
