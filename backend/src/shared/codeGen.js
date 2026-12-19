import crypto from 'node:crypto';

const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/**
 * Generates unique human-readable business reference codes e.g. INV-2026-4F91A2.
 * Uses IST year (Asia/Kolkata) + crypto randomness to avoid sequence collisions.
 */
export function generateBusinessCode(prefix, date = new Date()) {
  const istDate = new Date(date.getTime() + IST_OFFSET_MS);
  const year = istDate.getUTCFullYear();
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${year}-${suffix}`;
}

export function sha256(input) {
  return crypto.createHash('sha256').update(String(input)).digest('hex');
}

export function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}
