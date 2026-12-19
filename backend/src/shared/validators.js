import { z } from 'zod';

/**
 * Validates any parseable ISO date string (YYYY-MM-DD or full ISO-8601 timestamp)
 * and rejects impossible calendar dates like 2026-02-31.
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
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) return false;
  // Verify calendar rollover did not happen for YYYY-MM-DD inputs
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return (
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() + 1 === month &&
      parsed.getUTCDate() === day
    );
  }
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
  period: z.enum(['today', 'week', 'season', 'custom']).optional(),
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
    const err = new Error(`Invalid ${label} query parameter`);
    err.statusCode = 400;
    err.code = 'INVALID_DATE_FILTER';
    throw err;
  }
  return new Date(val);
}
