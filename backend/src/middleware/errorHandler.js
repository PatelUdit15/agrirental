import { AppError, sendError } from '../shared/apiResponse.js';

export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    return sendError(res, err.statusCode, err.code, err.message, err.details);
  }

  // PostgreSQL exclusion constraint violation (double-booking prevention)
  const pgCode = err?.code || err?.meta?.code;
  const msg = String(err?.message || '');
  if (pgCode === '23P01' || msg.includes('no_overlapping_active_allocations') || msg.includes('exclusion constraint')) {
    return sendError(
      res,
      409,
      'RESOURCE_CONFLICT',
      'One or more required resources are already reserved during the requested time window.'
    );
  }

  // Prisma known request errors
  if (err?.code === 'P2002') {
    const target = Array.isArray(err.meta?.target) ? err.meta.target.join(', ') : err.meta?.target || 'field';
    return sendError(res, 409, 'DUPLICATE_RECORD', `A record with this ${target} already exists.`);
  }
  if (err?.code === 'P2025') {
    return sendError(res, 404, 'NOT_FOUND', 'The requested record was not found.');
  }
  if (err?.code === 'P2003') {
    return sendError(res, 400, 'FOREIGN_KEY_VIOLATION', 'Referenced record does not exist or cannot be removed.');
  }

  console.error('[UNHANDLED_ERROR]', err);
  return sendError(
    res,
    500,
    'INTERNAL_SERVER_ERROR',
    process.env.NODE_ENV === 'production' ? 'An unexpected server error occurred.' : err?.message || 'Internal server error'
  );
}

