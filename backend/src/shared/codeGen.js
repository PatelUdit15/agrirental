import crypto from 'node:crypto';

/**
 * Generates unique human-readable business reference codes e.g. INV-2026-4F91A2.
 * Uses crypto randomness + year to avoid race-condition sequence collisions.
 */
export function generateBusinessCode(prefix, date = new Date()) {
  const year = date.getUTCFullYear();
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
