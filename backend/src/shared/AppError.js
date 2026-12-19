export class AppError extends Error {
  constructor(statusCode, code, message, details = undefined) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
    Error.captureStackTrace?.(this, AppError);
  }
}

export const Errors = {
  badRequest: (message, code = 'BAD_REQUEST', details) => new AppError(400, code, message, details),
  unauthorized: (message = 'Authentication required', code = 'UNAUTHORIZED') => new AppError(401, code, message),
  forbidden: (message = 'You do not have permission to perform this action', code = 'FORBIDDEN') =>
    new AppError(403, code, message),
  notFound: (message = 'Resource not found', code = 'NOT_FOUND') => new AppError(404, code, message),
  conflict: (message, code = 'CONFLICT', details) => new AppError(409, code, message, details),
  unprocessable: (message, code = 'UNPROCESSABLE_ENTITY', details) => new AppError(422, code, message, details),
  internal: (message = 'Internal server error', code = 'INTERNAL_ERROR') => new AppError(500, code, message),
};
