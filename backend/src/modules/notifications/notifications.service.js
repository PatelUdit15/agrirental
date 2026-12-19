import { prisma } from '../../config/db.js';
import { Errors } from '../../shared/AppError.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { parsePagination, buildPaginationMeta } from '../../shared/apiResponse.js';
import { recordAuditLog } from '../../middleware/audit.js';

export function renderTemplate(template, variables = {}) {
  return String(template || '').replace(/\{\{(\w+)\}\}/g, (_match, key) => {
    const val = variables[key];
    return val !== undefined && val !== null ? String(val) : '';
  });
}

/**
 * Honest delivery adapter.
 * No live WhatsApp Business / SMS gateway is configured in this repository,
 * so external channels record status = SIMULATED (never falsely SENT/DELIVERED).
 */
async function dispatchViaAdapter(channel, payload) {
  if (channel === 'IN_APP') {
    return {
      status: 'DELIVERED',
      providerName: 'INTERNAL_IN_APP',
      providerMessageId: `INAPP-${Date.now()}`,
      sentAt: new Date(),
      deliveredAt: new Date(),
    };
  }

  // Simulated adapter for SMS / WhatsApp / Email
  return {
    status: 'SIMULATED',
    providerName: `SIMULATED_${channel}_ADAPTER`,
    providerMessageId: `SIM-${channel}-${Date.now()}`,
    sentAt: new Date(),
    deliveredAt: null,
  };
}

export async function listTemplates(query = {}) {
  const where = {};
  if (query.eventType) where.eventType = query.eventType;
  if (query.channel) where.channel = query.channel;
  if (query.language) where.language = query.language;
  return prisma.notificationTemplate.findMany({
    where,
    orderBy: [{ eventType: 'asc' }, { language: 'asc' }],
  });
}

export async function upsertTemplate({ data, req }) {
  const existing = await prisma.notificationTemplate.findUnique({ where: { code: data.code } });
  const row = await prisma.notificationTemplate.upsert({
    where: { code: data.code },
    update: {
      eventType: data.eventType,
      channel: data.channel,
      language: data.language,
      subject: data.subject ?? null,
      bodyTemplate: data.bodyTemplate,
      isActive: data.isActive ?? true,
    },
    create: {
      code: data.code,
      eventType: data.eventType,
      channel: data.channel,
      language: data.language,
      subject: data.subject ?? null,
      bodyTemplate: data.bodyTemplate,
      isActive: data.isActive ?? true,
    },
  });

  await recordAuditLog({
    req,
    action: existing ? 'NOTIFICATION_TEMPLATE_UPDATED' : 'NOTIFICATION_TEMPLATE_CREATED',
    entityType: 'NotificationTemplate',
    entityId: row.id,
    beforeData: existing,
    afterData: row,
  });

  return row;
}

export async function sendNotification({ data, req, tx = null }) {
  const client = tx || prisma;
  let template = null;

  if (data.templateCode) {
    template = await client.notificationTemplate.findUnique({ where: { code: data.templateCode } });
    if (!template || !template.isActive) {
      throw Errors.notFound(`Active template "${data.templateCode}" not found`);
    }
  } else if (!data.message) {
    template = await client.notificationTemplate.findFirst({
      where: {
        eventType: data.eventType,
        channel: data.channel,
        language: data.language || 'hi',
        isActive: true,
      },
    });
  }

  const message = data.message || (template ? renderTemplate(template.bodyTemplate, data.variables) : '');
  if (!message) {
    throw Errors.badRequest('Either a valid message or an active templateCode must be provided', 'MESSAGE_REQUIRED');
  }

  const subject = data.subject || (template?.subject ? renderTemplate(template.subject, data.variables) : null);
  const channel = template ? template.channel : data.channel;

  const adapterResult = await dispatchViaAdapter(channel, {
    recipientAddress: data.recipientAddress,
    subject,
    message,
  });

  const notification = await client.notification.create({
    data: {
      code: generateBusinessCode('NTF'),
      templateId: template?.id || null,
      eventType: data.eventType,
      channel,
      language: data.language || template?.language || 'hi',
      recipientType: data.recipientType || 'FARMER',
      recipientId: data.recipientId || null,
      recipientName: data.recipientName,
      recipientAddress: data.recipientAddress || null,
      subject,
      message,
      status: adapterResult.status,
      providerName: adapterResult.providerName,
      providerMessageId: adapterResult.providerMessageId,
      triggerModule: data.triggerModule || 'MANUAL',
      sourceEntityType: data.sourceEntityType || null,
      sourceEntityId: data.sourceEntityId || null,
      metadata: {
        variables: data.variables || {},
        isSimulated: adapterResult.status === 'SIMULATED',
      },
      sentAt: adapterResult.sentAt,
      deliveredAt: adapterResult.deliveredAt,
      createdById: req?.user?.id || null,
    },
  });

  return notification;
}

export async function listNotifications(query) {
  const { page, limit, skip } = parsePagination(query);
  const where = {};

  if (query.status) where.status = query.status;
  if (query.channel) where.channel = query.channel;
  if (query.eventType) where.eventType = query.eventType;
  if (query.recipientType) where.recipientType = query.recipientType;
  if (query.language) where.language = query.language;
  if (query.search) {
    where.OR = [
      { code: { contains: query.search, mode: 'insensitive' } },
      { recipientName: { contains: query.search, mode: 'insensitive' } },
      { message: { contains: query.search, mode: 'insensitive' } },
      { eventType: { contains: query.search, mode: 'insensitive' } },
    ];
  }

  const [items, total, grouped] = await Promise.all([
    prisma.notification.findMany({
      where,
      include: { template: { select: { code: true, eventType: true } } },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.notification.count({ where }),
    prisma.notification.groupBy({
      by: ['status'],
      _count: { _all: true },
    }),
  ]);

  const statusCounts = { QUEUED: 0, SIMULATED: 0, SENT: 0, DELIVERED: 0, FAILED: 0 };
  for (const row of grouped) {
    statusCounts[row.status] = row._count._all;
  }

  return {
    items,
    statusCounts,
    pagination: buildPaginationMeta(page, limit, total),
  };
}
