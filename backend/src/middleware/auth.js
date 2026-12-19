import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { prisma } from '../config/db.js';
import { Errors } from '../shared/AppError.js';
import { asyncHandler } from '../shared/codeGen.js';

export const authenticate = asyncHandler(async (req, _res, next) => {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    throw Errors.unauthorized('Access token is missing', 'TOKEN_MISSING');
  }

  let payload;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw Errors.unauthorized('Access token has expired', 'TOKEN_EXPIRED');
    }
    throw Errors.unauthorized('Invalid access token', 'TOKEN_INVALID');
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

  const permissions = user.role.permissions.map((rp) => rp.permission.code);
  req.user = {
    id: user.id,
    employeeCode: user.employeeCode,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role.code,
    roleName: user.role.name,
    roleId: user.roleId,
    permissions,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
  };

  next();
});
