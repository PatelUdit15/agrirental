import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';
import { env } from '../../config/env.js';
import { ROLES } from '../../config/constants.js';
import { Errors } from '../../shared/AppError.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { parsePagination, buildPaginationMeta } from '../../shared/apiResponse.js';
import { recordAuditLog } from '../../middleware/audit.js';

function hasGlobalNotificationAccess(user) {
  return !user || user.role === ROLES.SUPER_ADMIN || user.role === ROLES.ACCOUNTANT;
}

function buildVisibilityWhere(user) {
  if (hasGlobalNotificationAccess(user)) return null;
  const recipientIds = [user.id, user.employeeCode].filter(Boolean);
  return {
    OR: [
      ...(recipientIds.length ? [{ recipientId: { in: recipientIds } }] : []),
      { recipientType: user.role },
    ],
  };
}

function canUserAccessNotification(notification, user) {
  if (hasGlobalNotificationAccess(user)) return true;
  const recipientIds = [user.id, user.employeeCode].filter(Boolean);
  if (notification.recipientId && recipientIds.includes(notification.recipientId)) return true;
  if (notification.recipientType === user.role) return true;
  return false;
}

export function renderTemplate(template, variables = {}) {
  return String(template || '').replace(/\{\{(\w+)\}\}/g, (match, key) => {
    const val = variables[key];
    return val !== undefined && val !== null ? String(val) : match;
  });
}

export function findUnresolvedPlaceholders(text) {
  const matches = String(text || '').match(/\{\{(\w+)\}\}/g) || [];
  return [...new Set(matches.map((m) => m.replace(/[{}]/g, '')))];
}

/**
 * Honest delivery adapter.
 * No live WhatsApp Business / SMS gateway is configured in this repository,
 * so external channels record status = SIMULATED (never falsely SENT/DELIVERED).
 */
async function dispatchViaAdapter(channel, payload) {
  if (payload?.simulateFailure) {
    if (env.isProd) {
      throw Errors.forbidden('simulateFailure is disabled in production', 'SIMULATE_FAILURE_BLOCKED');
    }
    return {
      status: 'FAILED',
      providerName: `SIMULATED_${channel}_ADAPTER`,
      providerMessageId: null,
      errorMessage: 'Simulated carrier delivery failure (adapter test)',
      sentAt: null,
      deliveredAt: null,
    };
  }

  if (channel === 'IN_APP') {
    return {
      status: 'DELIVERED',
      providerName: 'INTERNAL_IN_APP',
      providerMessageId: `INAPP-${crypto.randomUUID()}`,
      errorMessage: null,
      sentAt: new Date(),
      deliveredAt: new Date(),
    };
  }

  // Simulated adapter for SMS / WhatsApp / Email
  return {
    status: 'SIMULATED',
    providerName: `SIMULATED_${channel}_ADAPTER`,
    providerMessageId: `SIM-${channel}-${crypto.randomUUID()}`,
    errorMessage: null,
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

  if (data.simulateFailure && env.isProd) {
    throw Errors.forbidden('simulateFailure is disabled in production', 'SIMULATE_FAILURE_BLOCKED');
  }

  let template = null;
  const requestedChannel = data.channel || null;

  if (data.templateCode) {
    template = await client.notificationTemplate.findUnique({ where: { code: data.templateCode } });
    if (!template || !template.isActive) {
      throw Errors.notFound(`Active template "${data.templateCode}" not found`);
    }
    if (requestedChannel && requestedChannel !== template.channel) {
      throw Errors.badRequest(
        `Channel mismatch: template "${template.code}" uses ${template.channel}, not ${requestedChannel}`,
        'TEMPLATE_CHANNEL_MISMATCH'
      );
    }
  } else if (!data.message) {
    template = await client.notificationTemplate.findFirst({
      where: {
        eventType: data.eventType,
        channel: requestedChannel || 'WHATSAPP',
        language: data.language || 'hi',
        isActive: true,
      },
    });
  }

  const channel = template ? template.channel : requestedChannel || 'WHATSAPP';
  const message = data.message || (template ? renderTemplate(template.bodyTemplate, data.variables) : '');
  if (!message) {
    throw Errors.badRequest('Either a valid message or an active templateCode must be provided', 'MESSAGE_REQUIRED');
  }

  const subject = data.subject || (template?.subject ? renderTemplate(template.subject, data.variables) : null);

  // Never send messages containing unresolved template placeholders (§33)
  const unresolvedMsg = findUnresolvedPlaceholders(message);
  const unresolvedSubj = subject ? findUnresolvedPlaceholders(subject) : [];
  const unresolved = [...new Set([...unresolvedMsg, ...unresolvedSubj])];
  if (unresolved.length > 0 && !data.allowUnresolvedVariables) {
    throw Errors.unprocessable(
      `Template contains unresolved placeholder variables: ${unresolved.join(', ')}`,
      'UNRESOLVED_TEMPLATE_VARIABLES',
      { missingVariables: unresolved }
    );
  }

  // When running inside a caller transaction, pre-check dedupeKey so P2002 doesn't abort the outer tx
  if (tx && data.dedupeKey) {
    const existingDup = await client.notification.findUnique({ where: { dedupeKey: data.dedupeKey } });
    if (existingDup) {
      throw Errors.conflict(
        `Duplicate notification prevented (${existingDup.code}).`,
        'DUPLICATE_NOTIFICATION',
        { existingNotificationId: existingDup.id, code: existingDup.code }
      );
    }
  }

  // Atomically claim the notification row with QUEUED status BEFORE dispatching
  let claimed;
  try {
    claimed = await client.notification.create({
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
        status: 'QUEUED',
        providerName: channel === 'IN_APP' ? 'INTERNAL_IN_APP' : `SIMULATED_${channel}_ADAPTER`,
        dedupeKey: data.dedupeKey || null,
        triggerModule: data.triggerModule || 'MANUAL',
        sourceEntityType: data.sourceEntityType || null,
        sourceEntityId: data.sourceEntityId || null,
        metadata: {
          variables: data.variables || {},
          isSimulated: channel !== 'IN_APP',
        },
        createdById: req?.user?.id || null,
      },
    });
  } catch (err) {
    if (err?.code === 'P2002' && data.dedupeKey) {
      const existingDup = await client.notification.findUnique({ where: { dedupeKey: data.dedupeKey } });
      throw Errors.conflict(
        `Duplicate notification prevented (${existingDup?.code || data.dedupeKey}).`,
        'DUPLICATE_NOTIFICATION',
        existingDup ? { existingNotificationId: existingDup.id, code: existingDup.code } : undefined
      );
    }
    throw err;
  }

  let adapterResult;
  try {
    adapterResult = await dispatchViaAdapter(channel, {
      recipientAddress: data.recipientAddress,
      subject,
      message,
      simulateFailure: Boolean(data.simulateFailure),
    });
  } catch (err) {
    await client.notification.update({
      where: { id: claimed.id },
      data: {
        status: 'FAILED',
        errorMessage: err.message || 'Dispatch error',
        lastError: err.message || 'Dispatch error',
      },
    });
    throw err;
  }

  return client.notification.update({
    where: { id: claimed.id },
    data: {
      status: adapterResult.status,
      providerName: adapterResult.providerName,
      providerMessageId: adapterResult.providerMessageId,
      errorMessage: adapterResult.errorMessage || null,
      lastError: adapterResult.errorMessage || null,
      metadata: {
        variables: data.variables || {},
        isSimulated: adapterResult.status === 'SIMULATED',
      },
      sentAt: adapterResult.sentAt,
      deliveredAt: adapterResult.deliveredAt,
    },
  });
}

export async function markNotificationRead(id, user = null) {
  const existing = await prisma.notification.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('Notification not found');
  if (user && !canUserAccessNotification(existing, user)) {
    throw Errors.forbidden('You do not have permission to access this notification', 'FORBIDDEN');
  }
  return prisma.notification.update({
    where: { id },
    data: { isRead: true, readAt: existing.readAt || new Date() },
  });
}

export async function markAllNotificationsRead(user = null) {
  const visibilityWhere = buildVisibilityWhere(user);
  const where = visibilityWhere ? { AND: [{ isRead: false }, visibilityWhere] } : { isRead: false };
  const res = await prisma.notification.updateMany({
    where,
    data: { isRead: true, readAt: new Date() },
  });
  return { updatedCount: res.count };
}

export async function retryNotification(id, req = null) {
  const existing = await prisma.notification.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('Notification not found');
  if (req?.user && !canUserAccessNotification(existing, req.user)) {
    throw Errors.forbidden('You do not have permission to retry this notification', 'FORBIDDEN');
  }

  // Atomic claim so concurrent retries cannot double-dispatch
  const claimed = await prisma.notification.updateMany({
    where: { id, status: { in: ['FAILED', 'QUEUED'] } },
    data: { retryCount: { increment: 1 } },
  });
  if (claimed.count === 0) {
    throw Errors.unprocessable(
      `Only FAILED or QUEUED notifications can be retried (current status: ${existing.status})`,
      'RETRY_NOT_ALLOWED'
    );
  }

  const adapterResult = await dispatchViaAdapter(existing.channel, {
    recipientAddress: existing.recipientAddress,
    subject: existing.subject,
    message: existing.message,
    simulateFailure: false,
  });

  const updated = await prisma.notification.update({
    where: { id },
    data: {
      status: adapterResult.status,
      providerName: adapterResult.providerName,
      providerMessageId: adapterResult.providerMessageId,
      errorMessage: adapterResult.errorMessage || null,
      lastError: adapterResult.errorMessage || null,
      sentAt: adapterResult.sentAt,
      deliveredAt: adapterResult.deliveredAt,
    },
  });

  await recordAuditLog({
    req,
    module: 'notifications',
    action: 'NOTIFICATION_RETRIED',
    entityType: 'Notification',
    entityId: id,
    beforeData: { status: existing.status, retryCount: existing.retryCount },
    afterData: { status: updated.status, retryCount: updated.retryCount },
  });

  return updated;
}

export async function listNotifications(query = {}, user = null) {
  const { page, limit, skip } = parsePagination(query);
  const visibilityWhere = buildVisibilityWhere(user);
  const filterWhere = {};

  if (query.status) filterWhere.status = query.status;
  if (query.channel) filterWhere.channel = query.channel;
  if (query.eventType) filterWhere.eventType = query.eventType;
  if (query.recipientType) filterWhere.recipientType = query.recipientType;
  if (query.language) filterWhere.language = query.language;
  if (query.search) {
    filterWhere.OR = [
      { code: { contains: query.search, mode: 'insensitive' } },
      { recipientName: { contains: query.search, mode: 'insensitive' } },
      { message: { contains: query.search, mode: 'insensitive' } },
      { eventType: { contains: query.search, mode: 'insensitive' } },
    ];
  }

  const where = visibilityWhere ? { AND: [visibilityWhere, filterWhere] } : filterWhere;
  const scopedBaseWhere = visibilityWhere || {};
  const unreadWhere = visibilityWhere ? { AND: [{ isRead: false }, visibilityWhere] } : { isRead: false };

  const [items, total, grouped, unreadCount] = await Promise.all([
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
      where: scopedBaseWhere,
      _count: { _all: true },
    }),
    prisma.notification.count({ where: unreadWhere }),
  ]);

  const statusCounts = { QUEUED: 0, SIMULATED: 0, SENT: 0, DELIVERED: 0, FAILED: 0 };
  for (const row of grouped) {
    statusCounts[row.status] = row._count._all;
  }

  return {
    items,
    statusCounts,
    unreadCount,
    pagination: buildPaginationMeta(page, limit, total),
  };
}
