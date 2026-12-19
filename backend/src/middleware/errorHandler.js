import { Prisma } from '@prisma/client';
import { AppError } from '../shared/AppError.js';
import { sendError } from '../shared/apiResponse.js';
import { env } from '../config/env.js';

export function notFoundHandler(req, res) {
  return sendError(res, 404, 'ROUTE_NOT_FOUND', `Endpoint ${req.method} ${req.originalUrl} not found`);
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    return sendError(res, err.statusCode, err.code, err.message, err.details);
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return sendError(
        res,
        409,
        'DUPLICATE_RECORD',
        'A record with the same unique identifier or source reference already exists',
        env.isProd ? undefined : { target: err.meta?.target }
      );
    }
    if (err.code === 'P2025') {
      return sendError(res, 404, 'NOT_FOUND', 'Requested record was not found');
    }
    if (err.code === 'P2003') {
      return sendError(res, 409, 'REFERENCE_CONFLICT', 'Referenced record constraint violation');
    }
  }

  if (err instanceof Prisma.PrismaClientValidationError) {
    return sendError(
      res,
      400,
      'VALIDATION_ERROR',
      env.isProd ? 'Invalid request parameters' : err.message
    );
  }

  if (err?.code === 'LIMIT_FILE_SIZE') {
    return sendError(res, 400, 'FILE_TOO_LARGE', 'Uploaded file exceeds the 5 MB size limit');
  }

  if (err?.type === 'entity.parse.failed') {
    return sendError(res, 400, 'INVALID_JSON', 'Malformed JSON request body');
  }

  console.error('Unhandled error:', err);
  return sendError(
    res,
    500,
    'INTERNAL_ERROR',
    env.isProd ? 'An unexpected server error occurred' : err.message || 'Internal server error'
  );
}
