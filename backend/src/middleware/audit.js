import { prisma } from '../config/db.js';

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordHash',
  'newPassword',
  'currentPassword',
  'token',
  'refreshToken',
  'accessToken',
  'tokenHash',
  'secret',
  'authorization',
]);

export function sanitizeAuditPayload(data) {
  if (data === null || data === undefined) return null;
  if (Array.isArray(data)) return data.map(sanitizeAuditPayload);
  if (typeof data === 'object') {
    if (typeof data.toFixed === 'function') {
      return data.toString();
    }
    if (data instanceof Date) {
      return data.toISOString();
    }
    const clean = {};
    for (const [key, value] of Object.entries(data)) {
      if (SENSITIVE_KEYS.has(key)) {
        clean[key] = '[REDACTED]';
      } else {
        clean[key] = sanitizeAuditPayload(value);
      }
    }
    return clean;
  }
  return data;
}

export async function recordAuditLog({
  req,
  actor = null,
  action,
  entityType,
  entityId = null,
  reason = null,
  beforeData = null,
  afterData = null,
  tx = null,
}) {
  const client = tx || prisma;
  const user = actor || req?.user || null;
  const ipAddress =
    req?.headers?.['x-forwarded-for']?.toString().split(',')[0].trim() || req?.ip || null;
  const userAgent = req?.headers?.['user-agent']?.toString().slice(0, 500) || null;
  const derivedReason =
    reason || (afterData && typeof afterData === 'object' ? afterData.reason : null) || null;

  return client.auditLog.create({
    data: {
      actorId: user?.id || null,
      actorEmail: user?.email || null,
      actorRole: user?.role || null,
      action,
      entityType,
      entityId: entityId ? String(entityId) : null,
      reason: derivedReason ? String(derivedReason).slice(0, 1000) : null,
      beforeData: sanitizeAuditPayload(beforeData),
      afterData: sanitizeAuditPayload(afterData),
      ipAddress,
      userAgent,
    },
  });
}
