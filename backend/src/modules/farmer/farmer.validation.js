import { z } from 'zod';

export const LANGUAGE_CODES = ['hi', 'gu', 'en'];
export const LAND_UNITS = ['ACRE', 'BIGHA', 'HECTARE', 'SQUARE_METER'];

export const updatePreferencesSchema = z.object({
  preferredLanguage: z.enum(LANGUAGE_CODES),
});

export const createFieldSchema = z.object({
  name: z.string().trim().min(2, 'Field name is required').max(120),
  villageId: z.string().uuid('Valid village is required'),
  originalArea: z.coerce.number().finite().positive('Area must be greater than zero').max(10000),
  originalUnit: z.enum(LAND_UNITS).default('BIGHA'),
  cropType: z.string().trim().max(100).optional().nullable(),
  latitude: z.coerce.number().finite().min(-90).max(90).optional().nullable(),
  longitude: z.coerce.number().finite().min(-180).max(180).optional().nullable(),
  accessInstructions: z.string().trim().max(500).optional().nullable(),
});

export const updateFieldSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  villageId: z.string().uuid().optional(),
  originalArea: z.coerce.number().finite().positive().max(10000).optional(),
  originalUnit: z.enum(LAND_UNITS).optional(),
  cropType: z.string().trim().max(100).optional().nullable(),
  latitude: z.coerce.number().finite().min(-90).max(90).optional().nullable(),
  longitude: z.coerce.number().finite().min(-180).max(180).optional().nullable(),
  accessInstructions: z.string().trim().max(500).optional().nullable(),
});

export const convertPreviewSchema = z.object({
  villageId: z.string().uuid('Valid village is required'),
  originalArea: z.coerce.number().finite().positive('Area must be greater than zero').max(10000),
  originalUnit: z.enum(LAND_UNITS),
});

export const estimateBookingSchema = z.object({
  serviceId: z.string().uuid('Valid service is required'),
  fieldId: z.string().uuid().optional().nullable(),
  groupId: z.string().uuid().optional().nullable(),
  estimatedQuantity: z.coerce.number().finite().positive('Quantity must be greater than zero').max(10000).optional(),
  requestedStart: z.string().trim().optional().nullable(),
});

export const createBookingRequestSchema = z.object({
  serviceId: z.string().uuid('Valid service is required'),
  fieldId: z.string().uuid('Valid field is required'),
  cropType: z.string().trim().max(100).optional().nullable(),
  estimatedQuantity: z.coerce.number().finite().positive('Quantity must be greater than zero').max(10000),
  requestedStart: z.string().trim().min(8, 'Preferred service date/time is required'),
  notes: z.string().trim().max(1000).optional().nullable(),
  idempotencyKey: z.string().trim().min(4).max(120).optional().nullable(),
});

export const createGroupBookingRequestSchema = z.object({
  farmerGroupId: z.string().uuid('Valid farmer group is required'),
  serviceId: z.string().uuid('Valid service is required'),
  requestedWindowStart: z.string().trim().min(8, 'Preferred start date is required'),
  requestedWindowEnd: z.string().trim().min(8, 'Preferred end date is required'),
  notes: z.string().trim().max(1000).optional().nullable(),
  idempotencyKey: z.string().trim().min(4).max(120).optional().nullable(),
  members: z
    .array(
      z.object({
        farmerId: z.string().uuid(),
        fieldId: z.string().uuid(),
        estimatedQuantity: z.coerce.number().finite().positive().max(10000),
        requestedStart: z.string().trim().min(8).optional(),
      })
    )
    .min(1, 'At least one group member booking is required')
    .max(200),
});

export const cancelBookingSchema = z.object({
  reason: z.string().trim().min(3, 'Please provide a cancellation reason').max(500),
});

export const rescheduleRequestSchema = z.object({
  requestedStart: z.string().trim().min(8, 'New preferred date/time is required'),
  reason: z.string().trim().min(3, 'Please provide a reason for rescheduling').max(500),
});

export const confirmWorkSchema = z.object({
  acknowledged: z.literal(true, {
    errorMap: () => ({ message: 'Please confirm that you reviewed the recorded work details.' }),
  }),
  notes: z.string().trim().max(500).optional().nullable(),
  signatureData: z.string().trim().max(50000).optional().nullable(),
});

export const disputeWorkSchema = z.object({
  disputeCategory: z
    .enum(['AREA_MISMATCH', 'HOURS_MISMATCH', 'QUALITY_ISSUE', 'RATE_MISMATCH', 'DOWNTIME_DISPUTE', 'OTHER'])
    .default('AREA_MISMATCH'),
  disputeReason: z.string().trim().min(5, 'Please explain the issue with at least 5 characters').max(1000),
});

export const createToolRequestSchema = z.object({
  equipmentId: z.string().uuid('Valid tool is required'),
  requestedStartDate: z.string().trim().min(8, 'Preferred start date is required'),
  requestedDays: z.coerce.number().int().min(1).max(30).default(1),
  notes: z.string().trim().max(500).optional().nullable(),
  idempotencyKey: z.string().trim().min(4).max(120).optional().nullable(),
});
