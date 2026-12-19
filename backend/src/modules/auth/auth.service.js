import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { prisma } from '../../config/db.js';
import { env } from '../../config/env.js';
import { Errors } from '../../shared/AppError.js';
import { sha256 } from '../../shared/codeGen.js';
import { recordAuditLog } from '../../middleware/audit.js';

export function parseDurationToMs(duration) {
  const m = String(duration || '7d').match(/^(\d+)([smhd])$/);
  if (!m) return 7 * 24 * 60 * 60 * 1000;
  const val = Number(m[1]);
  const unit = m[2];
  if (unit === 's') return val * 1000;
  if (unit === 'm') return val * 60 * 1000;
  if (unit === 'h') return val * 60 * 60 * 1000;
  return val * 24 * 60 * 60 * 1000;
}

function formatUserDto(user) {
  return {
    id: user.id,
    employeeCode: user.employeeCode,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role.code,
    roleName: user.role.name,
    roleId: user.roleId,
    isActive: user.isActive,
    mustChangePassword: user.mustChangePassword,
    farmerId: user.farmerId ?? null,
    preferredLanguage: user.preferredLanguage || 'hi',
    lastLoginAt: user.lastLoginAt,
    permissions: user.role.permissions.map((rp) => rp.permission.code),
  };
}

function signAccessToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role.code,
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN }
  );
}

async function issueRefreshToken({ userId, familyId, req, tx = prisma }) {
  const rawToken = crypto.randomBytes(48).toString('hex');
  const tokenHash = sha256(rawToken);
  const expiresAt = new Date(Date.now() + parseDurationToMs(env.JWT_REFRESH_EXPIRES_IN));

  const record = await tx.refreshToken.create({
    data: {
      userId,
      tokenHash,
      familyId: familyId || crypto.randomUUID(),
      expiresAt,
      createdByIp: req?.ip || null,
      userAgent: req?.headers?.['user-agent']?.toString().slice(0, 500) || null,
    },
  });

  return { rawToken, record };
}

export async function login({ email, password, req }) {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    include: {
      role: {
        include: {
          permissions: { include: { permission: true } },
        },
      },
    },
  });

  if (!user) {
    await recordAuditLog({
      req,
      action: 'AUTH_LOGIN_FAILED',
      entityType: 'User',
      afterData: { email: normalizedEmail, reason: 'USER_NOT_FOUND' },
    });
    throw Errors.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const validPassword = await bcrypt.compare(password, user.passwordHash);
  if (!validPassword) {
    await recordAuditLog({
      req,
      actor: { id: user.id, email: user.email, role: user.role.code },
      action: 'AUTH_LOGIN_FAILED',
      entityType: 'User',
      entityId: user.id,
      afterData: { reason: 'WRONG_PASSWORD' },
    });
    throw Errors.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (!user.isActive) {
    await recordAuditLog({
      req,
      actor: { id: user.id, email: user.email, role: user.role.code },
      action: 'AUTH_LOGIN_FAILED',
      entityType: 'User',
      entityId: user.id,
      afterData: { reason: 'ACCOUNT_DEACTIVATED' },
    });
    throw Errors.forbidden('Your account is deactivated. Contact the administrator.', 'ACCOUNT_DEACTIVATED');
  }

  const now = new Date();
  const accessToken = signAccessToken(user);
  const { rawToken: refreshToken, record } = await issueRefreshToken({ userId: user.id, req });

  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: now },
  });

  await recordAuditLog({
    req,
    actor: { id: user.id, email: user.email, role: user.role.code },
    action: 'AUTH_LOGIN_SUCCESS',
    entityType: 'User',
    entityId: user.id,
    afterData: { sessionId: record.id },
  });

  return {
    accessToken,
    refreshToken,
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    user: formatUserDto({ ...user, lastLoginAt: now }),
  };
}

export async function refreshSession({ rawRefreshToken, req }) {
  if (!rawRefreshToken) {
    throw Errors.unauthorized('Refresh token is missing', 'REFRESH_TOKEN_MISSING');
  }

  const tokenHash = sha256(rawRefreshToken);
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          role: {
            include: {
              permissions: { include: { permission: true } },
            },
          },
        },
      },
    },
  });

  if (!existing) {
    throw Errors.unauthorized('Invalid refresh token', 'REFRESH_TOKEN_INVALID');
  }

  // Reuse detection: if an already-revoked refresh token is presented, revoke its entire family!
  if (existing.revokedAt) {
    await prisma.refreshToken.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await recordAuditLog({
      req,
      actor: { id: existing.user.id, email: existing.user.email, role: existing.user.role.code },
      action: 'AUTH_REFRESH_TOKEN_REUSE_DETECTED',
      entityType: 'RefreshToken',
      entityId: existing.id,
      afterData: { familyId: existing.familyId },
    });
    throw Errors.unauthorized('Refresh token has been revoked. Please sign in again.', 'REFRESH_TOKEN_REUSED');
  }

  if (existing.expiresAt <= new Date()) {
    await prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });
    throw Errors.unauthorized('Refresh token has expired. Please sign in again.', 'REFRESH_TOKEN_EXPIRED');
  }

  if (!existing.user.isActive) {
    await prisma.refreshToken.updateMany({
      where: { userId: existing.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw Errors.forbidden('User account is deactivated', 'ACCOUNT_DEACTIVATED');
  }

  // Atomic conditional rotation (guards concurrent refresh replay & reuse)
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const claimed = await tx.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: now },
    });
    if (claimed.count === 0) {
      await tx.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: now },
      });
      return { reused: true };
    }

    const { rawToken: nextRefreshToken, record: nextRecord } = await issueRefreshToken({
      userId: existing.userId,
      familyId: existing.familyId,
      req,
      tx,
    });

    await tx.refreshToken.update({
      where: { id: existing.id },
      data: { replacedById: nextRecord.id },
    });

    return { reused: false, nextRefreshToken };
  });

  if (result.reused) {
    await recordAuditLog({
      req,
      actor: { id: existing.user.id, email: existing.user.email, role: existing.user.role.code },
      action: 'AUTH_REFRESH_TOKEN_REUSE_DETECTED',
      entityType: 'RefreshToken',
      entityId: existing.id,
      afterData: { familyId: existing.familyId },
    });
    throw Errors.unauthorized('Refresh token has been revoked. Please sign in again.', 'REFRESH_TOKEN_REUSED');
  }

  const accessToken = signAccessToken(existing.user);
  return {
    accessToken,
    refreshToken: result.nextRefreshToken,
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
    user: formatUserDto(existing.user),
  };
}

export async function logout({ rawRefreshToken, req }) {
  if (rawRefreshToken) {
    const tokenHash = sha256(rawRefreshToken);
    const existing = await prisma.refreshToken.findUnique({ where: { tokenHash } });
    if (existing && !existing.revokedAt) {
      await prisma.refreshToken.updateMany({
        where: { familyId: existing.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
  }
  if (req?.user) {
    await recordAuditLog({
      req,
      action: 'AUTH_LOGOUT',
      entityType: 'User',
      entityId: req.user.id,
    });
  }
}

export async function changePassword({ userId, currentPassword, newPassword, req }) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    throw Errors.notFound('User not found');
  }

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) {
    throw Errors.badRequest('Current password is incorrect', 'INVALID_CURRENT_PASSWORD');
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { passwordHash, mustChangePassword: false },
    }),
    prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);

  await recordAuditLog({
    req,
    action: 'AUTH_PASSWORD_CHANGED',
    entityType: 'User',
    entityId: userId,
  });
}
