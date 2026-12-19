import { Errors } from '../shared/AppError.js';
import { ROLES } from '../config/constants.js';

export function requireRoles(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(Errors.unauthorized());
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(
        Errors.forbidden(`Role ${req.user.role} is not allowed to access this resource`, 'ROLE_FORBIDDEN')
      );
    }
    return next();
  };
}

export function requirePermissions(...requiredPermissions) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(Errors.unauthorized());
    }
    if (req.user.role === ROLES.SUPER_ADMIN) {
      return next();
    }
    const hasAll = requiredPermissions.every((perm) => req.user.permissions.includes(perm));
    if (!hasAll) {
      return next(
        Errors.forbidden('Insufficient permissions for this action', 'PERMISSION_DENIED')
      );
    }
    return next();
  };
}
