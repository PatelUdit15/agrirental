CREATE TYPE "JobStatus" AS ENUM ('ASSIGNED', 'DISPATCHED', 'ARRIVED', 'IN_PROGRESS', 'PAUSED', 'INTERRUPTED', 'PENDING_VERIFICATION', 'COMPLETED', 'CANCELLED');

CREATE TYPE "JobResourceRole" AS ENUM ('PRIMARY_MACHINE', 'ATTACHMENT', 'OPERATOR');

CREATE TYPE "SegmentStatus" AS ENUM ('ACTIVE', 'PAUSED', 'INTERRUPTED', 'COMPLETED');

CREATE TYPE "DowntimeReason" AS ENUM ('STUCK_IN_SOIL', 'EQUIPMENT_BREAKDOWN', 'RAIN', 'FARMER_DELAY', 'FUEL_REFILL', 'OPERATOR_BREAK', 'FIELD_ACCESS_ISSUE', 'OTHER');

CREATE TYPE "DowntimeTreatment" AS ENUM ('NON_BILLABLE', 'BILLABLE', 'PARTIAL');

CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TYPE "JobPhotoCategory" AS ENUM ('FIELD_COMPLETION', 'METER_START', 'METER_END', 'DOWNTIME_PROOF', 'BREAKDOWN_PROOF', 'ARRIVAL_SITE', 'OTHER');

CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'DISPUTED', 'MANAGER_REVIEW_REQUIRED');

CREATE TYPE "VerificationMethod" AS ENUM ('ONSCREEN_CONFIRMATION', 'ONSCREEN_SIGNATURE', 'FARMER_OTP_SIMULATED', 'MANAGER_OVERRIDE');

CREATE TYPE "MeterCorrectionStatus" AS ENUM ('RECORDED', 'CORRECTION_REQUESTED', 'APPROVED', 'REJECTED');

CREATE TABLE "jobs" (
    "id" UUID NOT NULL,
    "jobNumber" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "bookingRef" TEXT NOT NULL,
    "farmerId" TEXT NOT NULL,
    "farmerNameSnapshot" TEXT NOT NULL,
    "farmerPhoneSnapshot" TEXT,
    "villageId" TEXT,
    "villageNameSnapshot" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "fieldNameSnapshot" TEXT NOT NULL,
    "cropType" TEXT NOT NULL,
    "rentalServiceId" TEXT NOT NULL,
    "rentalServiceCode" TEXT NOT NULL,
    "rentalServiceName" TEXT NOT NULL,
    "billingUnit" "BillingUnit" NOT NULL,
    "appliedRateSnapshot" DECIMAL(14,2) NOT NULL,
    "registeredAreaOriginal" TEXT,
    "registeredAreaAcres" DECIMAL(12,3),
    "estimatedAcres" DECIMAL(12,3) NOT NULL,
    "operatorId" TEXT NOT NULL,
    "operatorUserId" UUID,
    "operatorCodeSnapshot" TEXT,
    "operatorNameSnapshot" TEXT NOT NULL,
    "fieldAccessNotes" TEXT,
    "status" "JobStatus" NOT NULL DEFAULT 'ASSIGNED',
    "scheduledStartAt" TIMESTAMP(3) NOT NULL,
    "scheduledEndAt" TIMESTAMP(3) NOT NULL,
    "dispatchedAt" TIMESTAMP(3),
    "arrivedAt" TIMESTAMP(3),
    "arrivalNotes" TEXT,
    "arrivalLatitude" DECIMAL(10,7),
    "arrivalLongitude" DECIMAL(10,7),
    "locationConsentGiven" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "interruptedAt" TIMESTAMP(3),
    "interruptionReason" TEXT,
    "remainingWorkNotes" TEXT,
    "completedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancellationReason" TEXT,
    "isSeededAssignment" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "job_resources" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "resourceRole" "JobResourceRole" NOT NULL,
    "equipmentId" TEXT,
    "equipmentCodeSnapshot" TEXT,
    "equipmentNameSnapshot" TEXT,
    "operatorId" TEXT,
    "operatorUserId" UUID,
    "operatorNameSnapshot" TEXT,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),

    CONSTRAINT "job_resources_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "job_execution_segments" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "segmentNumber" INTEGER NOT NULL,
    "operatorId" TEXT NOT NULL,
    "operatorUserId" UUID,
    "operatorNameSnapshot" TEXT NOT NULL,
    "primaryEquipmentId" TEXT,
    "primaryEquipmentCode" TEXT,
    "attachmentEquipmentId" TEXT,
    "status" "SegmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "completedAcres" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "engineHours" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "payableHours" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "interruptionReason" TEXT,
    "notes" TEXT,

    CONSTRAINT "job_execution_segments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "job_logs" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "fromStatus" "JobStatus",
    "toStatus" "JobStatus" NOT NULL,
    "actorId" UUID,
    "actorName" TEXT,
    "actorRole" TEXT,
    "notes" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "job_meter_readings" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "segmentId" UUID,
    "equipmentId" TEXT NOT NULL,
    "equipmentCodeSnapshot" TEXT,
    "equipmentNameSnapshot" TEXT,
    "operatorId" TEXT NOT NULL,
    "operatorUserId" UUID,
    "startReading" DECIMAL(12,3) NOT NULL,
    "endReading" DECIMAL(12,3),
    "engineUsageHours" DECIMAL(12,3),
    "startRecordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endRecordedAt" TIMESTAMP(3),
    "startPhotoUrl" TEXT,
    "endPhotoUrl" TEXT,
    "rohitAuthoritativeReading" DECIMAL(12,3),
    "rohitComparisonNote" TEXT,
    "correctionStatus" "MeterCorrectionStatus" NOT NULL DEFAULT 'RECORDED',
    "proposedCorrectedStart" DECIMAL(12,3),
    "proposedCorrectedEnd" DECIMAL(12,3),
    "correctionReason" TEXT,
    "correctionRequestedById" UUID,
    "correctionReviewedById" UUID,
    "correctionReviewedAt" TIMESTAMP(3),
    "correctionReviewNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_meter_readings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "job_area_measurements" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "segmentId" UUID,
    "registeredAreaOriginal" TEXT,
    "registeredAreaAcres" DECIMAL(12,3),
    "estimatedBookingAcres" DECIMAL(12,3) NOT NULL,
    "actualAreaAcres" DECIMAL(12,3) NOT NULL,
    "discrepancyPercent" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "requiresReview" BOOLEAN NOT NULL DEFAULT false,
    "discrepancyReason" TEXT,
    "reviewStatus" "ApprovalStatus" NOT NULL DEFAULT 'APPROVED',
    "reviewedById" UUID,
    "reviewedAt" TIMESTAMP(3),
    "reviewNotes" TEXT,
    "recordedById" UUID,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_area_measurements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "job_downtimes" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "segmentId" UUID,
    "startTime" TIMESTAMP(3) NOT NULL,
    "endTime" TIMESTAMP(3),
    "durationHours" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "reason" "DowntimeReason" NOT NULL,
    "notes" TEXT,
    "photoUrl" TEXT,
    "proposedTreatment" "DowntimeTreatment" NOT NULL DEFAULT 'NON_BILLABLE',
    "engineRunning" BOOLEAN NOT NULL DEFAULT false,
    "approvalStatus" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "approvedById" UUID,
    "approvedAt" TIMESTAMP(3),
    "approvalNotes" TEXT,
    "recordedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_downtimes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "job_photos" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "category" "JobPhotoCategory" NOT NULL DEFAULT 'FIELD_COMPLETION',
    "fileUrl" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "caption" TEXT,
    "uploadedById" UUID,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_photos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "job_verifications" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "status" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verificationMethod" "VerificationMethod",
    "farmerNameSnapshot" TEXT NOT NULL,
    "actualAreaAcres" DECIMAL(12,3) NOT NULL,
    "approvedBillableHours" DECIMAL(12,3) NOT NULL,
    "approvedDowntimeHours" DECIMAL(12,3) NOT NULL,
    "appliedRateSnapshot" DECIMAL(14,2) NOT NULL,
    "expectedChargeAmount" DECIMAL(14,2) NOT NULL,
    "farmerSignatureData" TEXT,
    "verificationCode" TEXT,
    "verificationNotes" TEXT,
    "disputeReason" TEXT,
    "disputedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "verifiedByOperatorId" UUID,
    "correctedByManagerId" UUID,
    "correctedAt" TIMESTAMP(3),
    "correctionNotes" TEXT,
    "approvalHistory" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_verifications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "approved_work_hours" (
    "id" UUID NOT NULL,
    "jobId" UUID NOT NULL,
    "segmentId" UUID,
    "operatorId" TEXT NOT NULL,
    "operatorUserId" UUID,
    "operatorNameSnapshot" TEXT NOT NULL,
    "engineHours" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "elapsedWorkingHours" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "totalDowntimeHours" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "approvedNonBillableDowntimeHrs" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "approvedBillableHours" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "approvedPayableHours" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "expectedChargeAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "approvalStatus" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "approvedById" UUID,
    "approvedAt" TIMESTAMP(3),
    "calculationNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "approved_work_hours_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "job_completion_events" (
    "id" UUID NOT NULL,
    "eventId" TEXT NOT NULL,
    "jobId" UUID NOT NULL,
    "bookingId" TEXT NOT NULL,
    "farmerId" TEXT NOT NULL,
    "fieldId" TEXT NOT NULL,
    "rentalServiceId" TEXT NOT NULL,
    "equipmentIds" JSONB NOT NULL,
    "operatorId" TEXT NOT NULL,
    "actualAreaAcres" DECIMAL(12,3) NOT NULL,
    "approvedBillableHours" DECIMAL(12,3) NOT NULL,
    "approvedPayableHours" DECIMAL(12,3) NOT NULL,
    "equipmentMeterReadings" JSONB NOT NULL,
    "appliedRateSnapshot" DECIMAL(14,2) NOT NULL,
    "billingUnit" "BillingUnit" NOT NULL,
    "verificationStatus" "VerificationStatus" NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "job_completion_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "jobs_jobNumber_key" ON "jobs"("jobNumber");

CREATE INDEX "jobs_operatorUserId_idx" ON "jobs"("operatorUserId");

CREATE INDEX "jobs_operatorId_idx" ON "jobs"("operatorId");

CREATE INDEX "jobs_bookingId_idx" ON "jobs"("bookingId");

CREATE INDEX "jobs_status_idx" ON "jobs"("status");

CREATE INDEX "jobs_scheduledStartAt_idx" ON "jobs"("scheduledStartAt");

CREATE INDEX "jobs_updatedAt_idx" ON "jobs"("updatedAt");

CREATE INDEX "job_resources_jobId_idx" ON "job_resources"("jobId");

CREATE INDEX "job_resources_equipmentId_idx" ON "job_resources"("equipmentId");

CREATE INDEX "job_resources_operatorUserId_idx" ON "job_resources"("operatorUserId");

CREATE INDEX "job_execution_segments_operatorUserId_idx" ON "job_execution_segments"("operatorUserId");

CREATE UNIQUE INDEX "job_execution_segments_jobId_segmentNumber_key" ON "job_execution_segments"("jobId", "segmentNumber");

CREATE INDEX "job_logs_jobId_createdAt_idx" ON "job_logs"("jobId", "createdAt");

CREATE INDEX "job_meter_readings_jobId_idx" ON "job_meter_readings"("jobId");

CREATE INDEX "job_meter_readings_equipmentId_idx" ON "job_meter_readings"("equipmentId");

CREATE INDEX "job_area_measurements_jobId_idx" ON "job_area_measurements"("jobId");

CREATE INDEX "job_area_measurements_requiresReview_idx" ON "job_area_measurements"("requiresReview");

CREATE INDEX "job_downtimes_jobId_startTime_endTime_idx" ON "job_downtimes"("jobId", "startTime", "endTime");

CREATE INDEX "job_downtimes_approvalStatus_idx" ON "job_downtimes"("approvalStatus");

CREATE INDEX "job_photos_jobId_category_idx" ON "job_photos"("jobId", "category");

CREATE UNIQUE INDEX "job_verifications_jobId_key" ON "job_verifications"("jobId");

CREATE INDEX "job_verifications_status_idx" ON "job_verifications"("status");

CREATE INDEX "approved_work_hours_operatorId_idx" ON "approved_work_hours"("operatorId");

CREATE INDEX "approved_work_hours_operatorUserId_idx" ON "approved_work_hours"("operatorUserId");

CREATE UNIQUE INDEX "approved_work_hours_jobId_operatorId_segmentId_key" ON "approved_work_hours"("jobId", "operatorId", "segmentId");

CREATE UNIQUE INDEX "job_completion_events_eventId_key" ON "job_completion_events"("eventId");

CREATE UNIQUE INDEX "job_completion_events_jobId_key" ON "job_completion_events"("jobId");

CREATE INDEX "job_completion_events_bookingId_idx" ON "job_completion_events"("bookingId");

CREATE INDEX "job_completion_events_operatorId_idx" ON "job_completion_events"("operatorId");

ALTER TABLE "job_resources" ADD CONSTRAINT "job_resources_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "job_execution_segments" ADD CONSTRAINT "job_execution_segments_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "job_logs" ADD CONSTRAINT "job_logs_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "job_meter_readings" ADD CONSTRAINT "job_meter_readings_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "job_area_measurements" ADD CONSTRAINT "job_area_measurements_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "job_downtimes" ADD CONSTRAINT "job_downtimes_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "job_verifications" ADD CONSTRAINT "job_verifications_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "approved_work_hours" ADD CONSTRAINT "approved_work_hours_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "job_completion_events" ADD CONSTRAINT "job_completion_events_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
