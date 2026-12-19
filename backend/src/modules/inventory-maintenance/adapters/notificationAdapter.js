import { prisma } from '../../../config/db.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';

// Writes directly to Daksh's existing Notification model (SIMULATED_ADAPTER).
// Deduplicates identical alerts for the same (eventType, sourceEntityType, sourceEntityId)
// within dedupeWindowHours so repeated checks never spam duplicate alerts.
export async function sendNotification({
  eventType,
  channel = 'WHATSAPP',
  language = 'hi',
  recipientType = 'FARMER',
  recipientId = null,
  recipientName = null,
  recipientAddress = null,
  subject = null,
  message,
  sourceEntityType = null,
  sourceEntityId = null,
  metadata = {},
  createdById = null,
  dedupeWindowHours = 24,
}) {
  const normalizedRecipientId = recipientId ? String(recipientId) : null;
  const effectiveStatus = channel === 'IN_APP' ? 'DELIVERED' : 'SIMULATED';
  let dedupeKey = null;

  if (dedupeWindowHours > 0 && sourceEntityType && sourceEntityId) {
    const windowMs = dedupeWindowHours * 60 * 60 * 1000;
    const since = new Date(Date.now() - windowMs);
    const bucket = Math.floor(Date.now() / windowMs);
    dedupeKey = `rohit:${eventType}:${channel}:${normalizedRecipientId || recipientType}:${sourceEntityType}:${sourceEntityId}:${bucket}`;

    const existing = await prisma.notification.findFirst({
      where: {
        eventType,
        channel,
        recipientId: normalizedRecipientId,
        sourceEntityType,
        sourceEntityId: String(sourceEntityId),
        createdAt: { gte: since },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (existing) {
      return {
        id: existing.id,
        code: existing.code,
        status: existing.status,
        providerName: existing.providerName,
        deduplicated: true,
        isSimulated: channel !== 'IN_APP',
        deliveryConfirmed: channel === 'IN_APP',
      };
    }
  }

  const code = generateBusinessCode('NTF');
  try {
    const created = await prisma.notification.create({
      data: {
        code,
        eventType,
        channel,
        language,
        recipientType,
        recipientId: normalizedRecipientId,
        recipientName,
        recipientAddress,
        subject,
        message,
        status: effectiveStatus, // Honest status: SIMULATED for non-live external channels (never SENT)
        providerName: channel === 'IN_APP' ? 'INTERNAL_IN_APP' : 'SIMULATED_ADAPTER',
        triggerModule: 'inventory-maintenance',
        sourceEntityType,
        sourceEntityId: sourceEntityId ? String(sourceEntityId) : null,
        dedupeKey,
        metadata: { ...metadata, isSimulated: channel !== 'IN_APP', deliveryConfirmed: channel === 'IN_APP' },
        sentAt: new Date(),
        deliveredAt: channel === 'IN_APP' ? new Date() : null,
        createdById: createdById || null,
      },
    });
    return {
      id: created.id,
      code: created.code,
      status: created.status,
      providerName: created.providerName,
      deduplicated: false,
      isSimulated: channel !== 'IN_APP',
      deliveryConfirmed: channel === 'IN_APP',
    };
  } catch (err) {
    if (err?.code === 'P2002' && dedupeKey) {
      const existing = await prisma.notification.findUnique({ where: { dedupeKey } });
      if (existing) {
        return {
          id: existing.id,
          code: existing.code,
          status: existing.status,
          providerName: existing.providerName,
          deduplicated: true,
          isSimulated: channel !== 'IN_APP',
          deliveryConfirmed: channel === 'IN_APP',
        };
      }
    }
    console.warn('[notificationAdapter] Failed to persist notification:', err.message);
    return {
      id: null,
      code,
      status: 'FAILED',
      providerName: 'SIMULATED_ADAPTER',
      errorMessage: err.message,
      isSimulated: true,
      deliveryConfirmed: false,
    };
  }
}

export async function listNotificationsForEntity({ sourceEntityType, sourceEntityId }) {
  return prisma.notification.findMany({
    where: { sourceEntityType, sourceEntityId: String(sourceEntityId) },
    orderBy: { createdAt: 'desc' },
    take: 25,
  });
}
