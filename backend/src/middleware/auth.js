import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { prisma } from '../config/db.js';
import { Errors } from '../shared/AppError.js';
import { asyncHandler } from '../shared/codeGen.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadAuthenticatedUser(token) {
  const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
  if (!payload || typeof payload.sub !== 'string' || !UUID_RE.test(payload.sub)) {
    throw Errors.unauthorized('Invalid access token subject', 'TOKEN_INVALID');
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.sub },
    include: {
      role: {
        include: {
          permissions: {
            include: { permission: true },
          },
        },
      },
    },
  });

  if (!user || !user.isActive) {
    throw Errors.unauthorized('User account is inactive or no longer exists', 'ACCOUNT_INACTIVE');
  }

  return {
    id: user.id,
    employeeCode: user.employeeCode,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role.code,
    roleName: user.role.name,
    roleId: user.roleId,
    permissions: user.role.permissions.map((rp) => rp.permission.code),
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    farmerId: user.farmerId ?? null,
    preferredLanguage: user.preferredLanguage || 'hi',
  };
}

export const authenticate = asyncHandler(async (req, _res, next) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    throw Errors.unauthorized('Access token is missing', 'TOKEN_MISSING');
  }

  try {
    req.user = await loadAuthenticatedUser(token);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw Errors.unauthorized('Access token has expired', 'TOKEN_EXPIRED');
    }
    if (err.statusCode) {
      throw err;
    }
    throw Errors.unauthorized('Invalid access token', 'TOKEN_INVALID');
  }

  next();
});

export async function optionalAuthenticate(req, _res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (!token) return next();

  try {
    req.user = await loadAuthenticatedUser(token);
  } catch {
    // Allow logout or public-safe optional endpoints to continue even if access token expired
  }
  return next();
}
