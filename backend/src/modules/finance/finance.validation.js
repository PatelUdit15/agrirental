import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { ZERO, roundMoney, roundQty } from '../../shared/decimal.js';
import { Errors } from '../../shared/AppError.js';
import { isValidDateString } from '../../shared/validators.js';
import {
  getIstDateParts,
  istMidnightToUtc,
  parseIstDateStringToUtcStart,
  parseIstDateStringToUtcEndExclusive,
  formatIstIsoDate,
} from '../../shared/dates.js';

export const MAX_MONEY = 9999999999.99; // Decimal(14, 2)
export const MAX_QTY = 99999999.999; // Decimal(12, 3)

const NUMERIC_STRING_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

/**
 * Strictly parses numbers and numeric strings without coercing "", null, booleans, arrays, or objects to 0.
 */
function parseStrictNumber(val) {
  if (typeof val === 'number') return val;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed === '' || !NUMERIC_STRING_RE.test(trimmed)) return val;
    return Number(trimmed);
  }
  return val;
}

export function positiveMoney(label = 'Amount') {
  return z.preprocess(
    parseStrictNumber,
    z
      .number({ invalid_type_error: `${label} must be a valid number`, required_error: `${label} is required` })
      .finite(`${label} must be a finite number`)
      .gt(0, `${label} must be greater than zero`)
      .max(MAX_MONEY, `${label} cannot exceed ${MAX_MONEY}`)
      .refine((v) => roundMoney(v).gt(ZERO), `${label} must be at least 0.01 after rounding`)
  );
}

export function nonNegativeMoney(label = 'Amount', defaultValue = undefined) {
  const base = z.preprocess(
    (v) => (v === undefined && defaultValue !== undefined ? defaultValue : parseStrictNumber(v)),
    z
      .number({ invalid_type_error: `${label} must be a valid number`, required_error: `${label} is required` })
      .finite(`${label} must be a finite number`)
      .min(0, `${label} cannot be negative`)
      .max(MAX_MONEY, `${label} cannot exceed ${MAX_MONEY}`)
  );
  return base;
}

export function signedMoney(label = 'Amount', defaultValue = undefined) {
  return z.preprocess(
    (v) => (v === undefined && defaultValue !== undefined ? defaultValue : parseStrictNumber(v)),
    z
      .number({ invalid_type_error: `${label} must be a valid number` })
      .finite(`${label} must be a finite number`)
      .min(-MAX_MONEY, `${label} cannot be less than -${MAX_MONEY}`)
      .max(MAX_MONEY, `${label} cannot exceed ${MAX_MONEY}`)
  );
}

export function optionalPositiveMoney(label = 'Amount') {
  return z.preprocess(
    (v) => (v === undefined ? undefined : parseStrictNumber(v)),
    z
      .number({ invalid_type_error: `${label} must be a valid number` })
      .finite(`${label} must be a finite number`)
      .gt(0, `${label} must be greater than zero`)
      .max(MAX_MONEY, `${label} cannot exceed ${MAX_MONEY}`)
      .refine((v) => roundMoney(v).gt(ZERO), `${label} must be at least 0.01 after rounding`)
      .optional()
  );
}

export function optionalNonNegativeMoney(label = 'Amount') {
  return z.preprocess(
    (v) => (v === undefined ? undefined : parseStrictNumber(v)),
    z
      .number({ invalid_type_error: `${label} must be a valid number` })
      .finite(`${label} must be a finite number`)
      .min(0, `${label} cannot be negative`)
      .max(MAX_MONEY, `${label} cannot exceed ${MAX_MONEY}`)
      .optional()
  );
}

export function optionalNullableNonNegativeMoney(label = 'Amount') {
  return z.preprocess(
    (v) => (v === undefined ? undefined : v === null ? null : parseStrictNumber(v)),
    z
      .number({ invalid_type_error: `${label} must be a valid number` })
      .finite(`${label} must be a finite number`)
      .min(0, `${label} cannot be negative`)
      .max(MAX_MONEY, `${label} cannot exceed ${MAX_MONEY}`)
      .nullable()
      .optional()
  );
}

export function positiveQty(label = 'Quantity') {
  return z.preprocess(
    parseStrictNumber,
    z
      .number({ invalid_type_error: `${label} must be a valid number`, required_error: `${label} is required` })
      .finite(`${label} must be a finite number`)
      .gt(0, `${label} must be greater than zero`)
      .max(MAX_QTY, `${label} cannot exceed ${MAX_QTY}`)
      .refine((v) => roundQty(v).gt(ZERO), `${label} must be at least 0.001 after rounding`)
  );
}

export function optionalNullablePositiveQty(label = 'Quantity') {
  return z.preprocess(
    (v) => (v === undefined ? undefined : v === null ? null : parseStrictNumber(v)),
    z
      .number({ invalid_type_error: `${label} must be a valid number` })
      .finite(`${label} must be a finite number`)
      .gt(0, `${label} must be greater than zero`)
      .max(MAX_QTY, `${label} cannot exceed ${MAX_QTY}`)
      .refine((v) => roundQty(v).gt(ZERO), `${label} must be at least 0.001 after rounding`)
      .nullable()
      .optional()
  );
}

export function nonNegativeQty(label = 'Quantity', defaultValue = undefined) {
  return z.preprocess(
    (v) => (v === undefined && defaultValue !== undefined ? defaultValue : parseStrictNumber(v)),
    z
      .number({ invalid_type_error: `${label} must be a valid number`, required_error: `${label} is required` })
      .finite(`${label} must be a finite number`)
      .min(0, `${label} cannot be negative`)
      .max(MAX_QTY, `${label} cannot exceed ${MAX_QTY}`)
  );
}

export function optionalNullableNonNegativeQty(label = 'Quantity') {
  return z.preprocess(
    (v) => (v === undefined ? undefined : v === null ? null : parseStrictNumber(v)),
    z
      .number({ invalid_type_error: `${label} must be a valid number` })
      .finite(`${label} must be a finite number`)
      .min(0, `${label} cannot be negative`)
      .max(MAX_QTY, `${label} cannot exceed ${MAX_QTY}`)
      .nullable()
      .optional()
  );
}

export function nonNegativeRate(label = 'Rate', max = 100) {
  return z.preprocess(
    parseStrictNumber,
    z
      .number({ invalid_type_error: `${label} must be a valid number`, required_error: `${label} is required` })
      .finite(`${label} must be a finite number`)
      .min(0, `${label} cannot be negative`)
      .max(max, `${label} must be between 0 and ${max}`)
  );
}

export function optionalRate(label = 'Rate', max = 100) {
  return z.preprocess(
    (v) => (v === undefined ? undefined : parseStrictNumber(v)),
    z
      .number({ invalid_type_error: `${label} must be a valid number` })
      .finite(`${label} must be a finite number`)
      .min(0, `${label} cannot be negative`)
      .max(max, `${label} must be between 0 and ${max}`)
      .optional()
  );
}

export function strictInt(label = 'Value', min = 1, max = 240) {
  return z.preprocess(
    parseStrictNumber,
    z
      .number({ invalid_type_error: `${label} must be a valid integer`, required_error: `${label} is required` })
      .finite(`${label} must be a finite integer`)
      .int(`${label} must be an integer`)
      .min(min, `${label} must be at least ${min}`)
      .max(max, `${label} cannot exceed ${max}`)
  );
}

export const optionalQueryDate = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z
    .string()
    .trim()
    .refine(isValidDateString, { message: 'Must be a valid ISO date (YYYY-MM-DD or ISO-8601 timestamp)' })
    .optional()
);

/**
 * Builds a Prisma DateTime filter covering full IST calendar days when YYYY-MM-DD is supplied.
 */
export function buildIstDateRangeFilter(startDate, endDate) {
  if (!startDate && !endDate) return null;
  const filter = {};
  if (startDate) {
    const s = String(startDate).trim();
    if (!isValidDateString(s)) {
      throw Errors.badRequest('Invalid startDate filter', 'INVALID_DATE_FILTER');
    }
    filter.gte = DATE_ONLY_RE.test(s) ? parseIstDateStringToUtcStart(s) : new Date(s);
  }
  if (endDate) {
    const s = String(endDate).trim();
    if (!isValidDateString(s)) {
      throw Errors.badRequest('Invalid endDate filter', 'INVALID_DATE_FILTER');
    }
    if (DATE_ONLY_RE.test(s)) {
      filter.lt = parseIstDateStringToUtcEndExclusive(s);
    } else {
      filter.lte = new Date(s);
    }
  }
  return filter;
}

export function istStartOfTodayUtc(now = new Date()) {
  const parts = getIstDateParts(now);
  return istMidnightToUtc(parts.year, parts.month, parts.day);
}

export function istDateKey(date) {
  return formatIstIsoDate(new Date(date));
}

export function isUniqueViolation(err) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export function getUniqueTargetString(err) {
  const target = err?.meta?.target;
  if (Array.isArray(target)) return target.join(',').toLowerCase();
  return String(target || err?.message || '').toLowerCase();
}
