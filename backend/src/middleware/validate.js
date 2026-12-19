import { Errors } from '../shared/AppError.js';

function formatZodSummary(fallback, error) {
  const flat = error.flatten();
  const fieldMsgs = Object.entries(flat.fieldErrors || {})
    .flatMap(([field, errs]) => (Array.isArray(errs) ? errs.map((m) => `${field}: ${m}`) : []))
    .filter(Boolean);
  const all = [...(flat.formErrors || []), ...fieldMsgs];
  return all.length > 0 ? `${fallback}: ${all.join('; ')}` : fallback;
}

export function validate({ body, query, params } = {}) {
  return (req, _res, next) => {
    try {
      if (params) {
        const result = params.safeParse(req.params);
        if (!result.success) {
          throw Errors.badRequest(
            formatZodSummary('Invalid route parameters', result.error),
            'VALIDATION_ERROR',
            result.error.flatten()
          );
        }
        req.params = result.data;
      }
      if (query) {
        const result = query.safeParse(req.query);
        if (!result.success) {
          throw Errors.badRequest(
            formatZodSummary('Invalid query parameters', result.error),
            'VALIDATION_ERROR',
            result.error.flatten()
          );
        }
        req.query = result.data;
      }
      if (body) {
        const result = body.safeParse(req.body);
        if (!result.success) {
          throw Errors.badRequest(
            formatZodSummary('Invalid request payload', result.error),
            'VALIDATION_ERROR',
            result.error.flatten()
          );
        }
        req.body = result.data;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
