import { AppError } from '../shared/apiResponse.js';
import { verifyAccessToken, ROLES, DEV_USERS } from '../adapters/daksh.auth.adapter.js';
import { env } from '../config/env.js';

export function authenticate(req, _res, next) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    try {
      req.user = verifyAccessToken(token);
      return next();
    } catch {
      return next(new AppError(401, 'INVALID_TOKEN', 'Authentication token is invalid or expired.'));
    }
  }

  // Strictly development-only headerless convenience when ENABLE_DEV_ADAPTERS=true
  // so local frontend preview works seamlessly before Daksh's login flow merges.
  if (env.enableDevAdapters && env.nodeEnv !== 'production') {
    const devUser = DEV_USERS[0];
    req.user = {
      id: devUser.id,
      name: devUser.name,
      email: devUser.email,
      roles: devUser.roles,
      adapter: 'DAKSH_DEV_ADAPTER_IMPLICIT',
    };
    return next();
  }

  return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
}

export function authorize(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
    }
    const userRoles = req.user.roles || [];
    if (userRoles.includes(ROLES.SUPER_ADMIN) || userRoles.includes(ROLES.OWNER)) {
      return next();
    }
    const permitted = allowedRoles.some((role) => userRoles.includes(role));
    if (!permitted) {
      return next(
        new AppError(403, 'FORBIDDEN', `Access denied. Required role: ${allowedRoles.join(' or ')}.`)
      );
    }
    next();
  };
}

