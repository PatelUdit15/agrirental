import { z } from 'zod';
import { Errors } from './AppError.js';

/**
 * Validates any parseable ISO date string (YYYY-MM-DD or full ISO-8601 timestamp)
 * and rejects impossible calendar dates like 2026-02-31 or 2026-02-31T10:00:00Z.
 */
export function isValidDateString(val) {
  if (typeof val !== 'string' || !val.trim()) return false;
  const s = val.trim();
  // Require strict YYYY-MM-DD or ISO-8601 date-time prefix
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  // Verify calendar rollover did not happen for the YYYY-MM-DD date component
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() + 1 !== month ||
    calendarCheck.getUTCDate() !== day
  ) {
    return false;
  }
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return false;
  return true;
}

export const isoDateString = z
  .string()
  .trim()
  .refine(isValidDateString, { message: 'Must be a valid ISO date (YYYY-MM-DD or ISO-8601 timestamp)' });

export const optionalIsoDateString = z
  .union([isoDateString, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v === '' || v === undefined ? null : v));

export const uuidParamSchema = z.object({
  id: z.string().uuid('Invalid UUID identifier'),
});

export const loanInstallmentParamsSchema = z.object({
  loanId: z.string().uuid('Invalid loan UUID'),
  installmentId: z.string().uuid('Invalid installment UUID'),
});

export const dateRangeQuerySchema = z.object({
  period: z
    .enum(['today', 'yesterday', 'week', 'month', 'season', 'year', 'soybean', 'kharif', 'wheat', 'rabi', 'custom'])
    .optional(),
  startDate: z
    .string()
    .trim()
    .refine(isValidDateString, { message: 'Invalid startDate' })
    .optional(),
  endDate: z
    .string()
    .trim()
    .refine(isValidDateString, { message: 'Invalid endDate' })
    .optional(),
});

export function parseOptionalQueryDate(val, label = 'date') {
  if (!val) return null;
  if (!isValidDateString(val)) {
    throw Errors.badRequest(`Invalid ${label} query parameter`, 'INVALID_DATE_FILTER');
  }
  return new Date(val);
}
