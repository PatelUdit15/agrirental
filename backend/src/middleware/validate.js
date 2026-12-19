import { Errors } from '../shared/AppError.js';

export function validate({ body, query, params } = {}) {
  return (req, _res, next) => {
    try {
      if (params) {
        const result = params.safeParse(req.params);
        if (!result.success) {
          throw Errors.badRequest('Invalid route parameters', 'VALIDATION_ERROR', result.error.flatten());
        }
        req.params = result.data;
      }
      if (query) {
        const result = query.safeParse(req.query);
        if (!result.success) {
          throw Errors.badRequest('Invalid query parameters', 'VALIDATION_ERROR', result.error.flatten());
        }
        req.query = result.data;
      }
      if (body) {
        const result = body.safeParse(req.body);
        if (!result.success) {
          throw Errors.badRequest('Invalid request payload', 'VALIDATION_ERROR', result.error.flatten());
        }
        req.body = result.data;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
