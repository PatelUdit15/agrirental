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
  if (dedupeWindowHours > 0 && sourceEntityType && sourceEntityId) {
    const since = new Date(Date.now() - dedupeWindowHours * 60 * 60 * 1000);
    const existing = await prisma.notification.findFirst({
      where: {
        eventType,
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
        isSimulated: true,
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
        recipientId: recipientId ? String(recipientId) : null,
        recipientName,
        recipientAddress,
        subject,
        message,
        status: 'SENT', // Adapter records simulated send; real delivery is marked explicitly as SIMULATED_ADAPTER
        providerName: 'SIMULATED_ADAPTER',
        triggerModule: 'inventory-maintenance',
        sourceEntityType,
        sourceEntityId: sourceEntityId ? String(sourceEntityId) : null,
        metadata: { ...metadata, isSimulated: true, deliveryConfirmed: false },
        sentAt: new Date(),
        createdById: createdById || null,
      },
    });
    return {
      id: created.id,
      code: created.code,
      status: created.status,
      providerName: created.providerName,
      deduplicated: false,
      isSimulated: true,
      deliveryConfirmed: false,
    };
  } catch (err) {
    console.warn('[notificationAdapter] Fallback:', err.message);
    return { id: null, code, status: 'SIMULATED_LOGGED', providerName: 'SIMULATED_ADAPTER', isSimulated: true, deliveryConfirmed: false };
  }
}

export async function listNotificationsForEntity({ sourceEntityType, sourceEntityId }) {
  return prisma.notification.findMany({
    where: { sourceEntityType, sourceEntityId: String(sourceEntityId) },
    orderBy: { createdAt: 'desc' },
    take: 25,
  });
}
