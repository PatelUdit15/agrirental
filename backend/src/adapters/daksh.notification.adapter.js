/**
 * INTEGRATION ADAPTER — Owner: Daksh (Notification Service)
 *
 * Inserts simulated notification records into Daksh's live PostgreSQL `notifications` table
 * with status = 'SIMULATED'. Does NOT claim SMS/WhatsApp delivery is live.
 */
import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { generateRefCode } from '../shared/refCode.js';

const CHANNEL_MAP = {
  WHATSAPP: 'WHATSAPP',
  SMS: 'SMS',
  EMAIL: 'EMAIL',
  IN_APP: 'IN_APP',
  PHONE: 'SMS',
};

export const notificationAdapter = {
  async send(
    txOrClient,
    { recipientType, recipientId, recipientName = null, recipientAddress = null, channel = 'WHATSAPP', template, message, payload = null, sourceEntityType = null, sourceEntityId = null, createdById = null }
  ) {
    const client = txOrClient || prisma;
    const mappedChannel = CHANNEL_MAP[channel] || 'IN_APP';
    const id = crypto.randomUUID();
    const code = generateRefCode('NTF');
    let safeActorId = null;
    if (
      createdById &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(createdById)
    ) {
      const exists = await prisma.$queryRawUnsafe(
        `SELECT id FROM public.users WHERE id = $1::uuid LIMIT 1`,
        createdById
      ).catch(() => []);
      if (exists.length > 0) safeActorId = createdById;
    }

    try {
      await client.$executeRawUnsafe(
        `INSERT INTO public.notifications
           (id, code, "eventType", channel, language, "recipientType", "recipientId",
            "recipientName", "recipientAddress", subject, message, status, "providerName",
            "triggerModule", "sourceEntityType", "sourceEntityId", metadata, "createdById",
            "createdAt", "updatedAt")
         VALUES
           ($1::uuid, $2, $3, $4::"NotificationChannel", 'en', $5, $6,
            $7, $8, $9, $10, 'SIMULATED'::"NotificationStatus", 'SIMULATED_ADAPTER',
            'BOOKING_FLEET', $11, $12, $13::jsonb, $14::uuid, NOW(), NOW())`,
        id,
        code,
        template || 'BOOKING_EVENT',
        mappedChannel,
        recipientType,
        String(recipientId),
        recipientName,
        recipientAddress,
        template || 'Dharti ERP Update',
        message,
        sourceEntityType,
        sourceEntityId ? String(sourceEntityId) : null,
        payload ? JSON.stringify(payload) : null,
        safeActorId
      );
      return { id, code, status: 'SIMULATED', channel: mappedChannel };
    } catch (err) {
      console.warn('[NOTIFICATION_ADAPTER_WARNING]', err.message);
      return { id, code, status: 'SKIPPED_WARNING', warning: err.message };
    }
  },

  async listRecent(limit = 50) {
    try {
      return await prisma.$queryRawUnsafe(
        `SELECT id, code, "eventType", channel::text, "recipientType", "recipientId",
                "recipientName", message, status::text, "sourceEntityType", "sourceEntityId", "createdAt"
         FROM public.notifications
         WHERE "triggerModule" = 'BOOKING_FLEET'
         ORDER BY "createdAt" DESC
         LIMIT $1`,
        Number(limit)
      );
    } catch {
      return [];
    }
  },
};
