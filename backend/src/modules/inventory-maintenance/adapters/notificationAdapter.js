import { prisma } from '../../../config/db.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';

// Writes directly to Daksh's existing Notification model (SIMULATED_ADAPTER).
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
}) {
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
        status: 'SENT',
        providerName: 'SIMULATED_ADAPTER',
        triggerModule: 'inventory-maintenance',
        sourceEntityType,
        sourceEntityId: sourceEntityId ? String(sourceEntityId) : null,
        metadata: { ...metadata, isSimulated: true },
        sentAt: new Date(),
        createdById: createdById || null,
      },
    });
    return { id: created.id, code: created.code, status: created.status, providerName: created.providerName, isSimulated: true };
  } catch (err) {
    console.warn('[notificationAdapter] Fallback:', err.message);
    return { id: null, code, status: 'SIMULATED_LOGGED', providerName: 'SIMULATED_ADAPTER', isSimulated: true };
  }
}
