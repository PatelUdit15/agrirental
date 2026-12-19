import { prisma } from '../config/db.js';

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'password_hash',
  'newpassword',
  'currentpassword',
  'token',
  'refreshtoken',
  'refresh_token',
  'accesstoken',
  'access_token',
  'tokenhash',
  'secret',
  'authorization',
  'apikey',
  'api_key',
  'cookie',
  'set-cookie',
  'otp',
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
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        clean[key] = '[REDACTED]';
      } else {
        clean[key] = sanitizeAuditPayload(value);
      }
    }
    return clean;
  }
  return data;
}

function inferModuleFromAction(action, entityType) {
  const a = String(action || '').toUpperCase();
  const e = String(entityType || '').toUpperCase();
  if (a.startsWith('AUTH_') || e === 'USER' || e === 'ROLE' || e === 'REFRESHTOKEN' || e === 'SYSTEMSETTING') return 'admin';
  if (['INVOICE', 'PAYMENT', 'EXPENSE', 'PAYROLL', 'LOAN', 'EMIINSTALLMENT', 'SUBSIDYCLAIM', 'DEPOSITLEDGERENTRY'].includes(e)) return 'finance';
  if (e.includes('NOTIFICATION')) return 'notifications';
  if (e.includes('EVENT')) return 'integrations';
  return 'core';
}

export async function recordAuditLog({
  req,
  actor = null,
  module = null,
  action,
  entityType,
  entityId = null,
  reason = null,
  requestRef = null,
  beforeData = null,
  afterData = null,
  tx = null,
}) {
  const client = tx || prisma;
  const user = actor || req?.user || null;
  const ipAddress = req?.ip || null;
  const userAgent = req?.headers?.['user-agent']?.toString().slice(0, 500) || null;
  const derivedReason =
    reason || (afterData && typeof afterData === 'object' ? afterData.reason : null) || null;
  const derivedRequestRef = requestRef || req?.requestId || null;

  return client.auditLog.create({
    data: {
      actorId: user?.id || null,
      actorEmail: user?.email || null,
      actorRole: user?.role || null,
      module: module || inferModuleFromAction(action, entityType),
      action,
      entityType,
      entityId: entityId ? String(entityId) : null,
      reason: derivedReason ? String(derivedReason).slice(0, 1000) : null,
      requestRef: derivedRequestRef ? String(derivedRequestRef).slice(0, 120) : null,
      beforeData: sanitizeAuditPayload(beforeData),
      afterData: sanitizeAuditPayload(afterData),
      ipAddress,
      userAgent,
    },
  });
}
