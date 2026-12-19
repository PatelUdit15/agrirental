import { z } from 'zod';

export const JOB_STATUSES = [
  'ASSIGNED',
  'DISPATCHED',
  'ARRIVED',
  'IN_PROGRESS',
  'PAUSED',
  'INTERRUPTED',
  'PENDING_VERIFICATION',
  'COMPLETED',
  'CANCELLED',
];

export const DOWNTIME_REASONS = [
  'STUCK_IN_SOIL',
  'EQUIPMENT_BREAKDOWN',
  'RAIN',
  'FARMER_DELAY',
  'FUEL_REFILL',
  'OPERATOR_BREAK',
  'FIELD_ACCESS_ISSUE',
  'OTHER',
];

export const DOWNTIME_TREATMENTS = ['NON_BILLABLE', 'BILLABLE', 'PARTIAL'];

export const PHOTO_CATEGORIES = [
  'FIELD_COMPLETION',
  'METER_START',
  'METER_END',
  'DOWNTIME_PROOF',
  'BREAKDOWN_PROOF',
  'ARRIVAL_SITE',
  'OTHER',
];

export const VERIFICATION_METHODS = [
  'ONSCREEN_CONFIRMATION',
  'ONSCREEN_SIGNATURE',
  'FARMER_OTP_SIMULATED',
  'MANAGER_OVERRIDE',
];

export const DISPUTE_CATEGORIES = [
  'INCORRECT_ACREAGE',
  'INCORRECT_HOURS',
  'INCORRECT_DOWNTIME',
  'INCOMPLETE_WORK',
  'INCORRECT_RATE',
  'POOR_QUALITY',
  'OTHER',
];

export const transitionJobSchema = z.object({
  toStatus: z.enum(JOB_STATUSES),
  notes: z.string().trim().max(1000).optional().nullable(),
  dispatchLocation: z.string().trim().max(300).optional().nullable(),
  arrivalNotes: z.string().trim().max(1000).optional().nullable(),
  fieldAccessCondition: z.string().trim().max(300).optional().nullable(),
  arrivalLatitude: z.coerce.number().min(-90).max(90).optional().nullable(),
  arrivalLongitude: z.coerce.number().min(-180).max(180).optional().nullable(),
  locationConsentGiven: z.boolean().optional().default(false),
  interruptionReason: z.string().trim().max(500).optional().nullable(),
  remainingWorkNotes: z.string().trim().max(1000).optional().nullable(),
  cancellationReason: z.string().trim().max(500).optional().nullable(),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
});

export const inspectionSchema = z.object({
  equipmentId: z.string().trim().min(1, 'equipmentId is required'),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  overallResult: z.enum(['PASS', 'CAUTION', 'CRITICAL_FAIL']).default('PASS'),
  hasCriticalIssue: z.boolean().default(false),
  checklistItems: z
    .array(
      z.object({
        key: z.string().trim().min(1),
        label: z.string().trim().min(1),
        status: z.enum(['OK', 'ISSUE', 'CRITICAL', 'NA']),
        note: z.string().trim().max(300).optional().nullable(),
      })
    )
    .min(1, 'At least one inspection checklist item is required'),
  notes: z.string().trim().max(1000).optional().nullable(),
  photoUrls: z.array(z.string().trim().max(500)).optional().default([]),
});

export const meterReadingSchema = z.object({
  equipmentId: z.string().trim().min(1, 'equipmentId is required'),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  equipmentNameSnapshot: z.string().trim().max(120).optional().nullable(),
  segmentId: z.string().uuid().optional().nullable(),
  startReading: z.coerce.number().min(0, 'Start meter reading must be >= 0'),
  endReading: z.coerce.number().min(0, 'End meter reading must be >= 0').optional().nullable(),
  startPhotoUrl: z.string().trim().max(500).optional().nullable(),
  endPhotoUrl: z.string().trim().max(500).optional().nullable(),
});

export const meterCorrectionRequestSchema = z.object({
  proposedCorrectedStart: z.coerce.number().min(0).optional().nullable(),
  proposedCorrectedEnd: z.coerce.number().min(0).optional().nullable(),
  correctionReason: z.string().trim().min(3, 'Correction reason is required').max(500),
});

export const meterCorrectionReviewSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reviewNotes: z.string().trim().max(500).optional().nullable(),
});

export const areaMeasurementSchema = z.object({
  segmentId: z.string().uuid().optional().nullable(),
  actualAreaAcres: z.coerce.number().positive('Actual acreage must be greater than 0'),
  discrepancyReason: z.string().trim().max(500).optional().nullable(),
});

export const downtimeCreateSchema = z.object({
  segmentId: z.string().uuid().optional().nullable(),
  equipmentId: z.string().trim().max(100).optional().nullable(),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  startTime: z.string().min(1, 'startTime is required'),
  endTime: z.string().optional().nullable(),
  reason: z.enum(DOWNTIME_REASONS),
  notes: z.string().trim().max(1000).optional().nullable(),
  photoUrl: z.string().trim().max(500).optional().nullable(),
  proposedTreatment: z.enum(DOWNTIME_TREATMENTS).default('NON_BILLABLE'),
  engineRunning: z.boolean().default(false),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
});

export const pauseJobSchema = z.object({
  equipmentId: z.string().trim().max(100).optional().nullable(),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  reason: z.enum(DOWNTIME_REASONS),
  notes: z.string().trim().max(1000).optional().nullable(),
  photoUrl: z.string().trim().max(500).optional().nullable(),
  proposedTreatment: z.enum(DOWNTIME_TREATMENTS).default('NON_BILLABLE'),
  engineRunning: z.boolean().default(false),
  startTime: z.string().optional().nullable(),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
});

export const resumeFromPauseSchema = z.object({
  endTime: z.string().optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  equipmentConditionConfirmed: z.boolean().optional().default(true),
});

export const downtimeApproveSchema = z.object({
  approvalStatus: z.enum(['APPROVED', 'REJECTED']),
  approvedTreatment: z.enum(DOWNTIME_TREATMENTS).optional(),
  approvalNotes: z.string().trim().max(500).optional().nullable(),
});

export const workHoursApproveSchema = z.object({
  approvedPayableHours: z.coerce.number().min(0, 'Approved payable hours must be >= 0'),
  approvedBillableHours: z.coerce.number().min(0).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const photoCreateSchema = z.object({
  equipmentId: z.string().trim().max(100).optional().nullable(),
  category: z.enum(PHOTO_CATEGORIES).default('FIELD_COMPLETION'),
  fileUrl: z.string().trim().min(1).max(500),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().max(100).optional().nullable(),
  sizeBytes: z.coerce.number().int().nonnegative().optional().nullable(),
  caption: z.string().trim().max(300).optional().nullable(),
  capturedAt: z.string().optional().nullable(),
});

export const verificationOtpRequestSchema = z.object({
  channel: z.enum(['IN_APP_COMPANY', 'SMS']).optional().default('IN_APP_COMPANY'),
  notes: z.string().trim().max(300).optional().nullable(),
});

export const verificationSubmitSchema = z.object({
  status: z.enum(['VERIFIED', 'DISPUTED']),
  verificationMethod: z.enum(VERIFICATION_METHODS).optional().nullable(),
  farmerAcknowledged: z.boolean().optional().default(false),
  farmerSignatureData: z.string().max(100000).optional().nullable(),
  verificationCode: z.string().trim().max(40).optional().nullable(),
  verificationNotes: z.string().trim().max(1000).optional().nullable(),
  disputeCategory: z.enum(DISPUTE_CATEGORIES).optional().nullable(),
  disputeReason: z.string().trim().max(1000).optional().nullable(),
});

export const disputeResolveSchema = z.object({
  actualAreaAcres: z.coerce.number().positive().optional(),
  approvedBillableHours: z.coerce.number().min(0).optional(),
  approvedPayableHours: z.coerce.number().min(0).optional(),
  approvedDowntimeHours: z.coerce.number().min(0).optional(),
  correctionNotes: z.string().trim().min(3, 'Correction notes are required').max(1000),
  requireRenewedConfirmation: z.boolean().default(true),
});

export const fuelSubmitSchema = z.object({
  equipmentId: z.string().trim().min(1, 'equipmentId is required'),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  equipmentNameSnapshot: z.string().trim().max(120).optional().nullable(),
  liters: z.coerce.number().positive('Fuel quantity must be > 0'),
  pricePerLiter: z.coerce.number().positive('Unit price must be > 0'),
  totalCost: z.coerce.number().positive().optional(),
  engineReading: z.coerce.number().min(0).optional().nullable(),
  filledAt: z.string().optional().nullable(),
  fuelStation: z.string().trim().max(200).optional().nullable(),
  receiptReference: z.string().trim().max(120).optional().nullable(),
  receiptUrl: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
});

export const breakdownReportSchema = z.object({
  equipmentId: z.string().trim().min(1, 'equipmentId is required'),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  equipmentNameSnapshot: z.string().trim().max(120).optional().nullable(),
  category: z.string().trim().min(2, 'Breakdown category is required').max(100),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('HIGH'),
  description: z.string().trim().min(5, 'Description is required').max(1000),
  currentMeterReading: z.coerce.number().min(0).optional().nullable(),
  completedAcresBeforeBreak: z.coerce.number().min(0).optional().nullable(),
  locationText: z.string().trim().max(300).optional().nullable(),
  photoUrl: z.string().trim().max(500).optional().nullable(),
  remainingWorkNotes: z.string().trim().max(1000).optional().nullable(),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
});

export const resumeSegmentSchema = z.object({
  operatorId: z.string().trim().min(1).optional(),
  operatorUserId: z.string().uuid().optional().nullable(),
  operatorNameSnapshot: z.string().trim().min(1).max(120).optional(),
  primaryEquipmentId: z.string().trim().max(100).optional().nullable(),
  primaryEquipmentCode: z.string().trim().max(60).optional().nullable(),
  attachmentEquipmentId: z.string().trim().max(100).optional().nullable(),
  isReplacement: z.boolean().optional().default(false),
  authorizationRef: z.string().trim().max(120).optional().nullable(),
  startMeterReading: z.coerce.number().min(0).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const completeJobSchema = z.object({
  idempotencyKey: z.string().trim().min(4).max(120).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
});
