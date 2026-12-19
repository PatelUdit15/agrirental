import { AppError } from '../shared/apiResponse.js';

export function validate(schema, source = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const issues = result.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      }));
      return next(new AppError(422, 'VALIDATION_ERROR', issues[0]?.message || 'Invalid input data', issues));
    }
    req[source] = result.data;
    next();
  };
}

