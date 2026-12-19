import { z } from 'zod';
import { optionalIsoDateString } from '../../shared/validators.js';

export const LAND_UNITS = ['ACRE', 'BIGHA', 'HECTARE', 'SQUARE_METER'];
export const EQUIPMENT_CATEGORIES = ['HEAVY_MACHINE', 'ATTACHMENT', 'PORTABLE_TOOL'];

const finitePositive = (label, max = 999999999) =>
  z.preprocess(
    (v) => (v === '' || v === null || typeof v === 'boolean' || Array.isArray(v) ? undefined : v),
    z.coerce.number().finite(`${label} must be finite`).positive(`${label} must be > 0`).max(max)
  );

const optionalFiniteNonNeg = (label, max = 999999999.99) =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined || typeof v === 'boolean' || Array.isArray(v) ? null : v),
    z.coerce.number().finite(`${label} must be finite`).min(0, `${label} must be >= 0`).max(max).nullable()
  );

export const ALLOWED_STATES = ['Madhya Pradesh', 'Gujarat'];

export const createVillageSchema = z.object({
  code: z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/, 'Code must be alphanumeric with - or _').optional(),
  name: z.string().trim().min(2).max(120),
  district: z.string().trim().min(2).max(100).default('Indore'),
  tehsil: z.string().trim().max(100).optional().nullable(),
  state: z.enum(ALLOWED_STATES, { errorMap: () => ({ message: 'State must be Madhya Pradesh or Gujarat' }) }).default('Madhya Pradesh'),
  pincode: z.string().trim().max(12).optional().nullable(),
  distanceKm: optionalFiniteNonNeg('Distance (km)', 2000),
  travelMinutes: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : v),
    z.coerce.number().int().min(0).max(1440).nullable()
  ),
  isActive: z.boolean().optional().default(true),
});

export const updateVillageSchema = createVillageSchema.partial();

export const createConversionSchema = z.object({
  district: z.string().trim().min(2).max(100),
  unit: z.enum(LAND_UNITS),
  toAcreFactor: finitePositive('Conversion factor', 100000),
  label: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  effectiveFrom: optionalIsoDateString,
  effectiveTo: optionalIsoDateString,
  isActive: z.boolean().optional().default(true),
});

export const updateConversionSchema = z.object({
  toAcreFactor: finitePositive('Conversion factor', 100000).optional(),
  label: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
  effectiveTo: optionalIsoDateString,
  isActive: z.boolean().optional(),
});

export const convertAreaSchema = z.object({
  district: z.string().trim().min(2).max(100),
  unit: z.enum(LAND_UNITS),
  value: finitePositive('Area value', 1000000),
});

const MONTH_DAY_RE = /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

export const createSeasonSchema = z.object({
  code: z.string().trim().min(2).max(60).regex(/^[A-Za-z0-9_-]+$/).optional(),
  name: z.string().trim().min(2).max(120),
  startMonthDay: z.string().trim().regex(MONTH_DAY_RE, 'Use MM-DD format'),
  endMonthDay: z.string().trim().regex(MONTH_DAY_RE, 'Use MM-DD format'),
  startDate: optionalIsoDateString,
  endDate: optionalIsoDateString,
  description: z.string().trim().max(500).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

export const updateSeasonSchema = createSeasonSchema.partial();

export const createCropSchema = z.object({
  code: z.string().trim().min(2).max(60).regex(/^[A-Za-z0-9_-]+$/).optional(),
  name: z.string().trim().min(2).max(120),
  seasonId: z.string().uuid('Valid season UUID required'),
  notes: z.string().trim().max(500).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

export const updateCropSchema = createCropSchema.partial();

export const createEquipmentCategorySchema = z.object({
  code: z.string().trim().min(2).max(60).regex(/^[A-Za-z0-9_-]+$/).optional(),
  name: z.string().trim().min(2).max(120),
  category: z.enum(EQUIPMENT_CATEGORIES),
  defaultIntervalHrs: optionalFiniteNonNeg('Service interval (hrs)', 100000),
  requiresOperator: z.boolean().optional().default(false),
  defaultDailyRate: optionalFiniteNonNeg('Default daily rate', 9999999.99),
  defaultDeposit: optionalFiniteNonNeg('Default security deposit', 9999999.99),
  description: z.string().trim().max(500).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

export const updateEquipmentCategorySchema = createEquipmentCategorySchema.partial();
