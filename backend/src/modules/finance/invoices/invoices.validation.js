import { z } from 'zod';
import { optionalIsoDateString } from '../../../shared/validators.js';

export const invoiceItemInputSchema = z.object({
  sourceType: z.enum(['JOB', 'TOOL_RENTAL', 'ADDITIONAL_CHARGE', 'DISCOUNT', 'ADJUSTMENT']),
  sourceId: z.string().trim().max(120).optional().nullable(),
  bookingId: z.string().trim().max(120).optional().nullable(),
  serviceCode: z.string().trim().max(60).optional().nullable(),
  serviceName: z.string().trim().min(2).max(160),
  billingUnit: z.enum(['HOUR', 'ACRE', 'DAY', 'FIXED']),
  quantity: z.coerce.number().positive('Quantity must be greater than zero'),
  unitRate: z.coerce.number().min(0, 'Unit rate cannot be negative'),
  groupRateApplied: z.boolean().optional().default(false),
  discountAmount: z.coerce.number().min(0).optional().default(0),
  primaryEquipmentId: z.string().trim().optional().nullable(),
  primaryEquipmentCode: z.string().trim().optional().nullable(),
  primaryEquipmentName: z.string().trim().optional().nullable(),
  attachmentEquipmentId: z.string().trim().optional().nullable(),
  attachmentEquipmentCode: z.string().trim().optional().nullable(),
  attachmentEquipmentName: z.string().trim().optional().nullable(),
  operatorId: z.string().trim().optional().nullable(),
  operatorNameSnapshot: z.string().trim().optional().nullable(),
  workDate: optionalIsoDateString,
  isVerifiedWork: z.boolean().optional().default(false),
  verificationRef: z.string().trim().max(120).optional().nullable(),
  rateSnapshot: z.record(z.any()).optional().nullable(),
  metadata: z.record(z.any()).optional().nullable(),
});

export const createInvoiceSchema = z.object({
  farmerId: z.string().trim().min(1, 'farmerId is required'),
  farmerNameSnapshot: z.string().trim().min(1, 'Farmer name is required').max(150),
  villageId: z.string().trim().optional().nullable(),
  villageNameSnapshot: z.string().trim().max(120).optional().nullable(),
  bookingId: z.string().trim().optional().nullable(),
  groupBookingId: z.string().trim().optional().nullable(),
  billingType: z.enum(['INDIVIDUAL', 'CONSOLIDATED']).optional(),
  invoiceDiscountAmount: z.coerce.number().min(0).optional().default(0),
  applyTax: z.boolean().optional().default(true),
  overrideTaxRate: z.coerce.number().min(0).max(100).optional(),
  dueDate: optionalIsoDateString,
  expectedMandiDate: optionalIsoDateString,
  notes: z.string().trim().max(1000).optional().nullable(),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
  securityDepositCollected: z.coerce.number().min(0).optional().default(0),
  items: z.array(invoiceItemInputSchema).min(1, 'At least one invoice line item is required'),
});

export const createAdjustmentSchema = z.object({
  direction: z.enum(['DEBIT', 'CREDIT']),
  amount: z.coerce.number().positive('Adjustment amount must be positive'),
  reason: z.string().trim().min(4, 'Adjustment reason is required').max(500),
  applyToOriginalBalance: z.boolean().optional().default(true),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
});

export const cancelInvoiceSchema = z.object({
  reason: z.string().trim().min(4, 'Cancellation reason is required').max(500),
});
