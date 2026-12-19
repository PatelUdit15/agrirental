import { z } from 'zod';
import { optionalIsoDateString } from '../../../shared/validators.js';
import { positiveMoney, optionalQueryDate } from '../finance.validation.js';

export const PAYMENT_STATUSES = ['PENDING', 'CONFIRMED', 'REVERSED', 'FAILED'];
export const PAYMENT_METHODS = ['CASH', 'UPI', 'CREDIT_HARVEST', 'BANK_TRANSFER'];

const allocationItemSchema = z.object({
  invoiceId: z.string().uuid('Valid invoice UUID required'),
  amount: positiveMoney('Allocation amount'),
});

export const createPaymentSchema = z.object({
  farmerId: z.string().trim().min(1, 'farmerId is required'),
  farmerNameSnapshot: z.string().trim().min(1, 'Farmer name is required').max(150),
  villageId: z.string().trim().optional().nullable(),
  villageNameSnapshot: z.string().trim().max(120).optional().nullable(),
  method: z.enum(PAYMENT_METHODS),
  amount: positiveMoney('Payment amount'),
  referenceNumber: z.string().trim().max(120).optional().nullable(),
  upiTransactionRef: z.string().trim().max(120).optional().nullable(),
  isManualVerification: z.boolean().optional().default(true),
  collectedAt: optionalIsoDateString,
  expectedMandiDate: optionalIsoDateString,
  notes: z.string().trim().max(1000).optional().nullable(),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
  sendReceiptNotification: z.boolean().optional().default(false),
  recipientPhone: z.string().trim().max(25).optional().nullable(),
  allocations: z.array(allocationItemSchema).optional().default([]),
});

export const confirmPaymentSchema = z.object({
  method: z.enum(['CASH', 'UPI', 'BANK_TRANSFER']).optional(),
  referenceNumber: z.string().trim().max(120).optional().nullable(),
  upiTransactionRef: z.string().trim().max(120).optional().nullable(),
  collectedAt: optionalIsoDateString,
  notes: z.string().trim().max(1000).optional().nullable(),
  sendReceiptNotification: z.boolean().optional().default(false),
  recipientPhone: z.string().trim().max(25).optional().nullable(),
  allocations: z.array(allocationItemSchema).optional().default([]),
});

export const allocatePaymentSchema = z.object({
  allocations: z.array(allocationItemSchema).min(1, 'At least one allocation is required'),
});

export const reversePaymentSchema = z.object({
  reason: z.string().trim().min(4, 'Reversal reason is required').max(500),
});

export const listPaymentsQuerySchema = z
  .object({
    status: z.enum(PAYMENT_STATUSES).optional(),
    method: z.enum(PAYMENT_METHODS).optional(),
    startDate: optionalQueryDate,
    endDate: optionalQueryDate,
  })
  .passthrough();
