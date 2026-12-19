import { z } from 'zod';

const uuid = z.string().uuid('Must be a valid UUID');

export const villageSchema = z.object({
  name: z.string().trim().min(2).max(120),
  district: z.string().trim().min(2).max(120),
  tehsil: z.string().trim().max(120).optional().nullable(),
  state: z.string().trim().max(80).default('Madhya Pradesh'),
  pincode: z.string().trim().max(12).optional().nullable(),
});

export const unitConversionSchema = z.object({
  district: z.string().trim().min(2).max(120),
  unit: z.enum(['ACRE', 'BIGHA', 'HECTARE', 'SQUARE_METER']),
  toAcreFactor: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,6})?$/)]),
  label: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const farmerSchema = z.object({
  fullName: z.string().trim().min(2).max(160),
  phone: z.string().trim().min(7).max(20),
  alternatePhone: z.string().trim().max(20).optional().nullable(),
  villageId: uuid,
  address: z.string().trim().max(500).optional().nullable(),
  primaryCrop: z.string().trim().max(100).optional().nullable(),
  communicationPreference: z.enum(['PHONE', 'WHATSAPP', 'SMS', 'IN_PERSON']).default('PHONE'),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export const fieldSchema = z.object({
  name: z.string().trim().min(2).max(120),
  farmerId: uuid,
  villageId: uuid,
  originalArea: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,4})?$/)]),
  originalUnit: z.enum(['ACRE', 'BIGHA', 'HECTARE', 'SQUARE_METER']),
  cropType: z.string().trim().max(100).optional().nullable(),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  accessInstructions: z.string().trim().max(1000).optional().nullable(),
});

export const farmerGroupSchema = z.object({
  name: z.string().trim().min(2).max(160),
  villageId: uuid,
  representativeId: uuid.optional().nullable(),
  representativeName: z.string().trim().min(2).max(160),
  representativePhone: z.string().trim().min(7).max(20),
  sarpanchContact: z.string().trim().max(160).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

export const groupMemberSchema = z.object({
  farmerId: uuid,
});

export const groupRateSchema = z.object({
  serviceId: uuid,
  agreedRate: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,2})?$/)]),
  billingUnit: z.enum(['PER_HOUR', 'PER_ACRE', 'PER_DAY']),
  effectiveFrom: z.string().datetime(),
  effectiveTo: z.string().datetime().optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const inquirySchema = z.object({
  source: z.enum(['PHONE_CALL', 'MISSED_CALL', 'WHATSAPP_TEXT', 'WHATSAPP_VOICE', 'WALK_IN', 'VILLAGE_REP']),
  phone: z.string().trim().min(7).max(20),
  callerName: z.string().trim().max(160).optional().nullable(),
  receivedAt: z.string().datetime().optional(),
  farmerId: uuid.optional().nullable(),
  villageId: uuid.optional().nullable(),
  fieldId: uuid.optional().nullable(),
  farmerGroupId: uuid.optional().nullable(),
  requestedServiceId: uuid.optional().nullable(),
  cropType: z.string().trim().max(100).optional().nullable(),
  preferredDateStart: z.string().datetime().optional().nullable(),
  preferredDateEnd: z.string().datetime().optional().nullable(),
  estimatedQuantity: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,4})?$/)]).optional().nullable(),
  voiceNoteReference: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().max(1500).optional().nullable(),
  nextFollowUpAt: z.string().datetime().optional().nullable(),
});

export const inquiryFollowUpSchema = z.object({
  note: z.string().trim().min(2).max(1500),
  outcome: z.string().trim().max(120).optional().nullable(),
  nextFollowUpAt: z.string().datetime().optional().nullable(),
  status: z.enum(['NEW', 'CONTACTED', 'FOLLOW_UP', 'CLOSED', 'LOST']).optional(),
});

export const serviceRateUpdateSchema = z.object({
  standardRate: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,2})?$/)]),
  defaultDepositAmount: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).optional().nullable(),
  productivityPerHour: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).optional().nullable(),
  defaultSetupMinutes: z.number().int().min(0).max(240).optional(),
  description: z.string().trim().max(500).optional(),
});

export const createBookingSchema = z.object({
  farmerId: uuid,
  fieldId: uuid,
  serviceId: uuid,
  groupBookingId: uuid.optional().nullable(),
  estimatedQuantity: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,4})?$/)]),
  requestedStart: z.string().datetime(),
  requestedEnd: z.string().datetime().optional().nullable(),
  autoConfirm: z.boolean().default(false),
  fallbackToWaitlist: z.boolean().default(true),
  preferredEquipmentIds: z.array(uuid).optional().nullable(),
  preferredOperatorId: uuid.optional().nullable(),
  notes: z.string().trim().max(1500).optional().nullable(),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
});

export const groupBookingSchema = z.object({
  farmerGroupId: uuid,
  serviceId: uuid,
  requestedWindowStart: z.string().datetime(),
  requestedWindowEnd: z.string().datetime(),
  notes: z.string().trim().max(1000).optional().nullable(),
  members: z
    .array(
      z.object({
        farmerId: uuid,
        fieldId: uuid,
        estimatedQuantity: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,4})?$/)]),
        requestedStart: z.string().datetime(),
      })
    )
    .min(1),
});

export const rescheduleSchema = z.object({
  newStart: z.string().datetime(),
  newEnd: z.string().datetime().optional().nullable(),
  trigger: z.enum(['MANUAL', 'WEATHER', 'BREAKDOWN', 'OPERATOR_LEAVE', 'QUEUE_PROMOTION']).default('MANUAL'),
  reason: z.string().trim().min(3).max(500),
  preferredEquipmentIds: z.array(uuid).optional().nullable(),
  preferredOperatorId: uuid.optional().nullable(),
});

export const queueOverrideSchema = z.object({
  priorityScore: z.number().int().min(0).max(1000),
  reason: z.string().trim().min(5).max(500),
});

export const operatorSchema = z.object({
  externalStaffId: z.string().trim().min(2).max(100),
  fullName: z.string().trim().min(2).max(160),
  phone: z.string().trim().min(7).max(20),
  homeVillageId: uuid.optional().nullable(),
  workingDays: z.array(z.number().int().min(0).max(6)).min(1).default([1, 2, 3, 4, 5, 6]),
  skills: z.array(z.enum(['TRACTOR', 'ROTAVATOR', 'SEED_DRILL', 'COMBINE_HARVESTER', 'STRAW_REAPER', 'SMALL_TOOL'])).optional(),
  shiftStart: z.string().regex(/^\d{2}:\d{2}$/).default('06:00'),
  shiftEnd: z.string().regex(/^\d{2}:\d{2}$/).default('20:00'),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const operatorLeaveSchema = z.object({
  operatorId: uuid,
  startTime: z.string().datetime(),
  endTime: z.string().datetime(),
  reason: z.string().trim().min(3).max(500),
  approveImmediately: z.boolean().default(false),
});

export const travelTimeSchema = z.object({
  originVillageId: uuid,
  destinationVillageId: uuid,
  durationMinutes: z.number().int().min(0).max(600),
  distanceKm: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).optional().nullable(),
  isConfirmed: z.boolean().default(true),
  notes: z.string().trim().max(500).optional().nullable(),
  bidirectional: z.boolean().default(true),
});

export const weatherRecordSchema = z.object({
  villageId: uuid,
  recordedDate: z.string().datetime().optional(),
  rainfallMm: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]),
  thresholdMm: z.union([z.number().positive(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).default(100),
  cropType: z.string().trim().max(100).optional().nullable(),
  condition: z.string().trim().max(80).default('RAIN'),
  affectedFrom: z.string().datetime().optional().nullable(),
  affectedTo: z.string().datetime().optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  autoFlagBookings: z.boolean().default(false),
});

export const breakdownBlockSchema = z.object({
  equipmentId: uuid,
  eventType: z.enum(['BREAKDOWN', 'MAINTENANCE']).default('BREAKDOWN'),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('HIGH'),
  description: z.string().trim().min(3).max(500),
  blockedUntil: z.string().datetime(),
});

export const jobCompletedEventSchema = z.object({
  bookingId: uuid,
  completionEventId: z.string().trim().min(3).max(120),
  actualAcres: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,4})?$/)]).optional().nullable(),
  actualHours: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).optional().nullable(),
  completedAt: z.string().datetime().optional(),
  releaseResources: z.boolean().default(true),
});

