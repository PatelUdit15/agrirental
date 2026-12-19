import { z } from 'zod';
import { optionalIsoDateString } from '../../shared/validators.js';

export const SERVICE_BILLING_UNITS = ['PER_HOUR', 'PER_ACRE', 'PER_DAY'];

const finitePositive = (label, max = 9999999.99) =>
  z.preprocess(
    (v) => (v === '' || v === null || typeof v === 'boolean' || Array.isArray(v) ? undefined : v),
    z.coerce.number().finite(`${label} must be finite`).positive(`${label} must be > 0`).max(max)
  );

const optionalFiniteNonNeg = (label, max = 9999999.99) =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined || typeof v === 'boolean' || Array.isArray(v) ? null : v),
    z.coerce.number().finite(`${label} must be finite`).min(0, `${label} must be >= 0`).max(max).nullable()
  );

export const createRentalServiceSchema = z.object({
  code: z.string().trim().min(2).max(60).regex(/^[A-Za-z0-9_-]+$/).optional(),
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(500).optional().nullable(),
  billingUnit: z.enum(SERVICE_BILLING_UNITS),
  standardRate: finitePositive('Standard rate'),
  defaultDepositAmount: optionalFiniteNonNeg('Security deposit'),
  includesOperator: z.boolean().optional().default(true),
  includesFuel: z.boolean().optional().default(false),
  productivityPerHour: optionalFiniteNonNeg('Productivity per hour', 1000),
  defaultSetupMinutes: z.coerce.number().int().min(0).max(240).optional().default(15),
  effectiveFrom: optionalIsoDateString,
  changeReason: z.string().trim().max(500).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

export const updateRentalServiceRateSchema = z.object({
  standardRate: finitePositive('Standard rate'),
  defaultDepositAmount: optionalFiniteNonNeg('Security deposit'),
  includesOperator: z.boolean().optional(),
  includesFuel: z.boolean().optional(),
  defaultSetupMinutes: z.coerce.number().int().min(0).max(240).optional(),
  isActive: z.boolean().optional(),
  effectiveFrom: optionalIsoDateString,
  effectiveTo: optionalIsoDateString,
  changeReason: z.string().trim().min(3, 'Change reason is required').max(500),
});

export const createGroupRateSchema = z.object({
  groupId: z.string().uuid('Valid farmer group UUID required'),
  serviceId: z.string().uuid('Valid rental service UUID required'),
  agreedRate: finitePositive('Agreed group rate'),
  billingUnit: z.enum(SERVICE_BILLING_UNITS),
  effectiveFrom: optionalIsoDateString,
  effectiveTo: optionalIsoDateString,
  notes: z.string().trim().max(500).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

export const updateGroupRateSchema = z.object({
  agreedRate: finitePositive('Agreed group rate').optional(),
  billingUnit: z.enum(SERVICE_BILLING_UNITS).optional(),
  effectiveFrom: optionalIsoDateString,
  effectiveTo: optionalIsoDateString,
  notes: z.string().trim().max(500).optional().nullable(),
  isActive: z.boolean().optional(),
});
