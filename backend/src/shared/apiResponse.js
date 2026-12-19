export class AppError extends Error {
  constructor(statusCode, code, message, details = undefined) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function sendSuccess(res, message, data = {}, statusCode = 200) {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
  });
}

export function sendError(res, statusCode, code, message, details = undefined) {
  const payload = {
    success: false,
    code,
    message,
  };
  if (details !== undefined) {
    payload.details = details;
  }
  return res.status(statusCode).json(payload);
}

