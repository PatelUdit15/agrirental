import { z } from 'zod';

export const FLEET_STATUSES = [
  'AVAILABLE',
  'RESERVED',
  'IN_TRANSIT',
  'IN_OPERATION',
  'BREAKDOWN',
  'MAINTENANCE',
  'INACTIVE',
];

export const machineStatusTransitionSchema = z.object({
  toStatus: z.enum(FLEET_STATUSES),
  reason: z.string().trim().min(3, 'Transition reason is required').max(500),
  bookingId: z.string().uuid().optional().nullable(),
  jobId: z.string().uuid().optional().nullable(),
  currentVillageId: z.string().uuid().optional().nullable(),
});

export const allocateBookingSchema = z.object({
  preferredEquipmentIds: z.array(z.string().uuid()).optional(),
  preferredOperatorId: z.string().uuid().optional().nullable(),
  requestedStart: z.string().trim().optional(),
  requestedEnd: z.string().trim().optional(),
  fallbackToWaitlist: z.boolean().optional().default(false),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const rescheduleBookingSchema = z.object({
  newStart: z.string().trim().min(8, 'New start date/time is required'),
  newEnd: z.string().trim().optional().nullable(),
  trigger: z.enum(['MANUAL', 'WEATHER', 'BREAKDOWN', 'OPERATOR_LEAVE', 'QUEUE_PROMOTION']).default('MANUAL'),
  reason: z.string().trim().min(3, 'Reschedule reason is required').max(500),
  preferredEquipmentIds: z.array(z.string().uuid()).optional(),
  preferredOperatorId: z.string().uuid().optional().nullable(),
});

export const queueOverrideSchema = z.object({
  priorityScore: z.coerce.number().int().min(-100).max(1000),
  reason: z.string().trim().min(10, 'Detailed audit reason (min 10 chars) is required for priority override').max(500),
});

export const runFcfsSchema = z.object({
  bookingIds: z.array(z.string().uuid()).optional(),
  dryRun: z.boolean().optional().default(false),
});

export const operatorLeaveCreateSchema = z.object({
  operatorId: z.string().uuid('Valid operatorId is required'),
  startTime: z.string().trim().min(8),
  endTime: z.string().trim().min(8),
  reason: z.string().trim().min(3).max(500),
  approveImmediately: z.boolean().optional().default(false),
});

export const travelTimeUpsertSchema = z.object({
  originVillageId: z.string().uuid(),
  destinationVillageId: z.string().uuid(),
  durationMinutes: z.coerce.number().int().min(0).max(600),
  distanceKm: z.coerce.number().finite().min(0).max(500).optional().nullable(),
  bidirectional: z.boolean().optional().default(true),
  isConfirmed: z.boolean().optional().default(true),
  notes: z.string().trim().max(300).optional().nullable(),
});

export const weatherAdvisorySchema = z.object({
  villageId: z.string().uuid('Valid villageId is required'),
  rainfallMm: z.coerce.number().finite().min(0).max(1000),
  thresholdMm: z.coerce.number().finite().positive().max(500).optional().default(100),
  cropType: z.string().trim().max(100).optional().nullable(),
  condition: z.string().trim().max(80).optional().default('HEAVY_RAIN'),
  affectedFrom: z.string().trim().optional().nullable(),
  affectedTo: z.string().trim().optional().nullable(),
  autoFlagBookings: z.boolean().optional().default(true),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const breakdownReportSchema = z.object({
  equipmentId: z.string().uuid('Valid equipmentId is required'),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('HIGH'),
  description: z.string().trim().min(5, 'Breakdown description is required').max(1000),
  blockedHours: z.coerce.number().finite().positive().max(720).optional().default(24),
  blockedUntil: z.string().trim().optional().nullable(),
  locationText: z.string().trim().max(300).optional().nullable(),
  meterReadingAtBreak: z.coerce.number().finite().min(0).optional().nullable(),
});

export const strawReaperGenerateSchema = z.object({
  actualHarvestedAcres: z.coerce.number().finite().positive().max(5000).optional(),
});
