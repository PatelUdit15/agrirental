import crypto from 'node:crypto';
import pg from 'pg';
import { env } from '../../config/env.js';
import { prisma } from '../../config/db.js';
import { generateBusinessCode } from '../../shared/codeGen.js';

let bookingPool;
export function getBookingPool() {
  if (!bookingPool) {
    bookingPool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10 });
  }
  return bookingPool;
}

export async function closeBookingPool() {
  if (bookingPool) {
    await bookingPool.end().catch(() => {});
    bookingPool = undefined;
  }
}

export function roundNum(value, decimals = 2) {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return 0;
  const factor = 10 ** decimals;
  return Math.round((num + Number.EPSILON) * factor) / factor;
}

export function normalizeIndianPhone(raw) {
  const input = String(raw || '').trim();
  const digits = input.replace(/\D/g, '');
  let normalized10 = digits;
  if (digits.length > 10 && digits.startsWith('91')) {
    normalized10 = digits.slice(-10);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    normalized10 = digits.slice(1);
  } else if (digits.length > 10) {
    normalized10 = digits.slice(-10);
  }
  const e164 = normalized10.length === 10 ? `+91${normalized10}` : input || '';
  return { raw: input || null, normalized10, e164 };
}

export function uuid() {
  return crypto.randomUUID();
}

export function newCode(prefix) {
  return generateBusinessCode(prefix);
}

export async function writeBookingAudit({ actor, action, entityType, entityId, reason, beforeData, afterData, req }) {
  try {
    await prisma.auditLog.create({
      data: {
        actorId: actor?.id || null,
        actorEmail: actor?.email || null,
        actorRole: actor?.role || null,
        action,
        entityType,
        entityId: entityId ? String(entityId) : null,
        reason: reason || null,
        beforeData: beforeData || undefined,
        afterData: afterData || undefined,
        ipAddress: req?.ip || null,
        userAgent: req?.headers?.['user-agent'] || null,
      },
    });
  } catch (err) {
    console.warn('[booking-audit] Non-blocking audit error:', err.message);
  }
}

export async function emitBookingNotification({
  eventType,
  recipientType,
  recipientId = null,
  recipientName = null,
  recipientAddress = null,
  subject,
  message,
  language = 'hi',
  channel = 'IN_APP',
  sourceEntityType = 'Booking',
  sourceEntityId = null,
  dedupeKey = null,
  metadata = null,
  createdById = null,
}) {
  try {
    if (dedupeKey) {
      const existing = await prisma.notification.findUnique({ where: { dedupeKey } });
      if (existing) return existing;
    }
    const isInApp = channel === 'IN_APP';
    return await prisma.notification.create({
      data: {
        code: generateBusinessCode('NTF'),
        eventType,
        channel,
        language,
        recipientType,
        recipientId: recipientId ? String(recipientId) : null,
        recipientName,
        recipientAddress,
        subject,
        message,
        status: isInApp ? 'DELIVERED' : 'SIMULATED',
        providerName: isInApp ? 'INTERNAL_IN_APP' : 'MANUAL_OR_SIMULATED',
        triggerModule: 'booking-command-center',
        sourceEntityType,
        sourceEntityId: sourceEntityId ? String(sourceEntityId) : null,
        dedupeKey,
        metadata: metadata || undefined,
        sentAt: new Date(),
        deliveredAt: isInApp ? new Date() : null,
        createdById: createdById || null,
      },
    });
  } catch (err) {
    console.warn('[booking-notify] Non-blocking notification error:', err.message);
    return null;
  }
}

export async function recordStatusHistory(client, {
  bookingId,
  fromStatus = null,
  toStatus,
  fromStage = null,
  toStage = null,
  user = null,
  reason = null,
  metadata = null,
}) {
  await client.query(
    `INSERT INTO booking_status_history (
      id, booking_id, from_status, to_status, from_stage, to_stage,
      changed_by_id, changed_by_name, reason, metadata, created_at
    ) VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, NOW())`,
    [
      uuid(),
      bookingId,
      fromStatus,
      toStatus,
      fromStage,
      toStage,
      user?.id || null,
      user?.name || user?.email || 'System',
      reason,
      metadata ? JSON.stringify(metadata) : null,
    ]
  );
}

/**
 * Generates a manually copyable Hindi message when external SMS/WhatsApp providers are unavailable.
 */
export function buildHindiBookingMessage(type, data = {}) {
  const farmer = data.farmerName || 'किसान भाई';
  const service = data.serviceName || 'कृषि मशीन';
  const bookingNo = data.bookingCode || '';
  const dateStr = data.dateLabel || '';
  const timeStr = data.timeLabel || '';
  switch (type) {
    case 'CONFIRMED':
      return `नमस्ते ${farmer}, आपकी ${service} की बुकिंग ${dateStr}${timeStr ? ` (${timeStr})` : ''} के लिए पक्की हो गई है। बुकिंग नंबर: ${bookingNo}। - धरती एग्री रेंटल्स`;
    case 'WAITLISTED':
      return `नमस्ते ${farmer}, आपकी ${service} की बुकिंग अनुरोध (${bookingNo}) प्रतीक्षा सूची (स्थिति #${data.queuePosition || '-'}) में है। मशीन उपलब्ध होते ही सूचित किया जाएगा। - धरती एग्री रेंटल्स`;
    case 'WEATHER_BLOCKED':
      return `नमस्ते ${farmer}, मौसम की स्थिति के कारण ${service} बुकिंग (${bookingNo}) अस्थायी रूप से रोकी गई है। आपकी प्राथमिकता सुरक्षित रखी गई है। - धरती एग्री रेंटल्स`;
    case 'CANCELLED':
      return `नमस्ते ${farmer}, आपकी बुकिंग (${bookingNo}) रद्द कर दी गई है। कारण: ${data.reason || 'अनुरोध अनुसार'}। - धरती एग्री रेंटल्स`;
    default:
      return `नमस्ते ${farmer}, आपकी ${service} बुकिंग का अनुरोध (${bookingNo}) प्राप्त हो गया है। उपलब्धता की पुष्टि होने पर आपको सूचित किया जाएगा। - धरती एग्री रेंटल्स`;
  }
}

export function formatIstDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}
