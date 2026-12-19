-- Phase 2 strictly additive migration for Ritesh (Machine Operator & Field Operations)
-- SAFE for shared integration DB: NEVER drops or modifies teammate tables.

-- 1. Extend jobs
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "originalAreaValue" DECIMAL(12,3);
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "originalAreaUnit" TEXT;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "conversionFactorUsed" DECIMAL(10,6);
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "estimatedDurationMins" INTEGER;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "specialInstructions" TEXT;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "fieldAccessCondition" TEXT;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "dispatchLocation" TEXT;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "travelDurationMins" INTEGER;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "assignmentIdempotencyKey" TEXT;
ALTER TABLE "jobs" ADD COLUMN IF NOT EXISTS "latestCompletionVersion" INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS "jobs_assignmentIdempotencyKey_key" ON "jobs"("assignmentIdempotencyKey");

-- 2. Extend job_execution_segments
ALTER TABLE "job_execution_segments" ADD COLUMN IF NOT EXISTS "isReplacement" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "job_execution_segments" ADD COLUMN IF NOT EXISTS "authorizationRef" TEXT;
ALTER TABLE "job_execution_segments" ADD COLUMN IF NOT EXISTS "startMeterReading" DECIMAL(12,3);
ALTER TABLE "job_execution_segments" ADD COLUMN IF NOT EXISTS "endMeterReading" DECIMAL(12,3);
ALTER TABLE "job_execution_segments" ADD COLUMN IF NOT EXISTS "downtimeHours" DECIMAL(12,3) NOT NULL DEFAULT 0;
ALTER TABLE "job_execution_segments" ADD COLUMN IF NOT EXISTS "billableHours" DECIMAL(12,3) NOT NULL DEFAULT 0;

-- 3. Extend job_downtimes
ALTER TABLE "job_downtimes" ADD COLUMN IF NOT EXISTS "downtimeCode" TEXT;
ALTER TABLE "job_downtimes" ADD COLUMN IF NOT EXISTS "equipmentId" TEXT;
ALTER TABLE "job_downtimes" ADD COLUMN IF NOT EXISTS "equipmentCodeSnapshot" TEXT;
ALTER TABLE "job_downtimes" ADD COLUMN IF NOT EXISTS "operatorId" TEXT;
ALTER TABLE "job_downtimes" ADD COLUMN IF NOT EXISTS "approvedTreatment" "DowntimeTreatment";
ALTER TABLE "job_downtimes" ADD COLUMN IF NOT EXISTS "isActivePause" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "job_downtimes" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "job_downtimes_downtimeCode_key" ON "job_downtimes"("downtimeCode");
CREATE UNIQUE INDEX IF NOT EXISTS "job_downtimes_idempotencyKey_key" ON "job_downtimes"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "job_downtimes_isActivePause_idx" ON "job_downtimes"("isActivePause");

-- 4. Extend job_photos
ALTER TABLE "job_photos" ADD COLUMN IF NOT EXISTS "equipmentId" TEXT;
ALTER TABLE "job_photos" ADD COLUMN IF NOT EXISTS "capturedAt" TIMESTAMP(3);
ALTER TABLE "job_photos" ADD COLUMN IF NOT EXISTS "sha256Hash" TEXT;
ALTER TABLE "job_photos" ADD COLUMN IF NOT EXISTS "isLockedAfterVerification" BOOLEAN NOT NULL DEFAULT false;

-- 5. Extend job_verifications
ALTER TABLE "job_verifications" ADD COLUMN IF NOT EXISTS "measurementVersion" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "job_verifications" ADD COLUMN IF NOT EXISTS "farmerAcknowledged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "job_verifications" ADD COLUMN IF NOT EXISTS "disputeCategory" TEXT;

-- 6. Extend approved_work_hours
ALTER TABLE "approved_work_hours" ADD COLUMN IF NOT EXISTS "workDate" TIMESTAMP(3);
ALTER TABLE "approved_work_hours" ADD COLUMN IF NOT EXISTS "dispatchTime" TIMESTAMP(3);
ALTER TABLE "approved_work_hours" ADD COLUMN IF NOT EXISTS "arrivalTime" TIMESTAMP(3);
ALTER TABLE "approved_work_hours" ADD COLUMN IF NOT EXISTS "workStartTime" TIMESTAMP(3);
ALTER TABLE "approved_work_hours" ADD COLUMN IF NOT EXISTS "workEndTime" TIMESTAMP(3);
ALTER TABLE "approved_work_hours" ADD COLUMN IF NOT EXISTS "travelDurationHours" DECIMAL(12,3) NOT NULL DEFAULT 0;
ALTER TABLE "approved_work_hours" ADD COLUMN IF NOT EXISTS "workDurationHours" DECIMAL(12,3) NOT NULL DEFAULT 0;
ALTER TABLE "approved_work_hours" ADD COLUMN IF NOT EXISTS "approvedBillableDowntimeHrs" DECIMAL(12,3) NOT NULL DEFAULT 0;
ALTER TABLE "approved_work_hours" ADD COLUMN IF NOT EXISTS "proposedPayableHours" DECIMAL(12,3) NOT NULL DEFAULT 0;
ALTER TABLE "approved_work_hours" ADD COLUMN IF NOT EXISTS "correctionHistory" JSONB;
ALTER TABLE "approved_work_hours" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "approved_work_hours_idempotencyKey_key" ON "approved_work_hours"("idempotencyKey");
CREATE INDEX IF NOT EXISTS "approved_work_hours_approvalStatus_idx" ON "approved_work_hours"("approvalStatus");

-- 7. Extend job_completion_events
ALTER TABLE "job_completion_events" ADD COLUMN IF NOT EXISTS "eventVersion" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "job_completion_events" ADD COLUMN IF NOT EXISTS "sourceModule" TEXT NOT NULL DEFAULT 'RITESH_OPERATOR';
ALTER TABLE "job_completion_events" ADD COLUMN IF NOT EXISTS "verificationReference" TEXT;
ALTER TABLE "job_completion_events" ADD COLUMN IF NOT EXISTS "downstreamStatus" JSONB;

-- 8. Create new Phase 2 operator tables
CREATE TABLE IF NOT EXISTS "job_status_histories" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "jobId" UUID NOT NULL,
  "jobNumber" TEXT NOT NULL,
  "fromStatus" "JobStatus",
  "toStatus" "JobStatus" NOT NULL,
  "performedBy" UUID,
  "actorName" TEXT,
  "actorRole" TEXT,
  "reason" TEXT,
  "notes" TEXT,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "job_status_histories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "job_status_histories_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "job_status_histories_jobId_occurredAt_idx" ON "job_status_histories"("jobId", "occurredAt");

CREATE TABLE IF NOT EXISTS "job_inspections" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "inspectionCode" TEXT NOT NULL,
  "jobId" UUID NOT NULL,
  "equipmentId" TEXT NOT NULL,
  "equipmentCodeSnapshot" TEXT,
  "operatorId" TEXT NOT NULL,
  "operatorUserId" UUID,
  "overallResult" TEXT NOT NULL DEFAULT 'PASS',
  "hasCriticalIssue" BOOLEAN NOT NULL DEFAULT false,
  "checklistItems" JSONB NOT NULL,
  "notes" TEXT,
  "photoUrls" JSONB,
  "inspectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "rohitNotifiedAt" TIMESTAMP(3),
  "uditNotifiedAt" TIMESTAMP(3),
  CONSTRAINT "job_inspections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "job_inspections_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "job_inspections_inspectionCode_key" ON "job_inspections"("inspectionCode");
CREATE INDEX IF NOT EXISTS "job_inspections_jobId_idx" ON "job_inspections"("jobId");
CREATE INDEX IF NOT EXISTS "job_inspections_equipmentId_idx" ON "job_inspections"("equipmentId");

CREATE TABLE IF NOT EXISTS "job_disputes" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "disputeCode" TEXT NOT NULL,
  "jobId" UUID NOT NULL,
  "reasonCategory" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "originalSnapshot" JSONB NOT NULL,
  "originalPhotoRefs" JSONB,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "raisedByOperatorId" UUID,
  "resolvedById" UUID,
  "resolvedAt" TIMESTAMP(3),
  "resolutionNotes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "job_disputes_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "job_disputes_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "job_disputes_disputeCode_key" ON "job_disputes"("disputeCode");
CREATE INDEX IF NOT EXISTS "job_disputes_jobId_idx" ON "job_disputes"("jobId");
CREATE INDEX IF NOT EXISTS "job_disputes_status_idx" ON "job_disputes"("status");

CREATE TABLE IF NOT EXISTS "job_measurement_corrections" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "jobId" UUID NOT NULL,
  "fieldType" TEXT NOT NULL,
  "sourceId" TEXT,
  "previousValue" JSONB NOT NULL,
  "updatedValue" JSONB NOT NULL,
  "reason" TEXT NOT NULL,
  "authorizedBy" UUID NOT NULL,
  "authorizedByName" TEXT,
  "authorizedByRole" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "job_measurement_corrections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "job_measurement_corrections_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "job_measurement_corrections_jobId_idx" ON "job_measurement_corrections"("jobId");
