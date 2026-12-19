import { z } from 'zod';
import { prisma } from '../../config/db.js';
import { env } from '../../config/env.js';
import { ROLES } from '../../config/constants.js';
import { Errors } from '../../shared/AppError.js';
import { roundMoney, toDecimal, moneyNum } from '../../shared/decimal.js';
import { isoDateString } from '../../shared/validators.js';
import { parsePagination, buildPaginationMeta } from '../../shared/apiResponse.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { createInvoice } from '../finance/invoices/invoices.service.js';
import { createInvoiceSchema } from '../finance/invoices/invoices.validation.js';
import { createExpense, createExpenseSchema } from '../finance/expenses/expenses.service.js';
import { settleDeposit, settleDepositSchema } from '../finance/deposits/deposits.service.js';
import { sendNotification } from '../notifications/notifications.service.js';
import { sendNotificationSchema } from '../notifications/notifications.validation.js';

export const EVENT_PERMISSION_MAP = Object.freeze({
  JOB_COMPLETED: 'finance:invoices:write',
  JOB_MEASUREMENTS_CORRECTED: 'finance:invoices:write',
  WORK_HOURS_APPROVED: 'finance:payroll:write',
  FUEL_LOG_APPROVED: 'finance:expenses:write',
  TOOL_SETTLEMENT_APPROVED: 'finance:deposits:write',
  MAINTENANCE_COMPLETED: 'finance:expenses:write',
  REPAIR_COST_APPROVED: 'finance:expenses:write',
  PURCHASE_RECEIVED: 'finance:expenses:write',
  INVOICE_ISSUED: 'notifications:send',
  PAYMENT_CONFIRMED: 'notifications:send',
  DEPOSIT_REFUND_CONFIRMED: 'notifications:send',
  PAYROLL_PROCESSED: 'notifications:send',
});

export function assertEventPermission(user, eventType) {
  if (!user) {
    throw Errors.unauthorized();
  }
  if (user.role === ROLES.SUPER_ADMIN) return;
  const requiredPerm = EVENT_PERMISSION_MAP[eventType];
  if (!requiredPerm) {
    throw Errors.badRequest(`Unsupported eventType "${eventType}"`, 'INVALID_EVENT_TYPE');
  }
  if (!Array.isArray(user.permissions) || !user.permissions.includes(requiredPerm)) {
    throw Errors.forbidden(
      `Event type ${eventType} requires permission "${requiredPerm}"`,
      'PERMISSION_DENIED'
    );
  }
}

export const integrationEventSchema = z.object({
  eventId: z.string().trim().min(3).max(160),
  eventType: z.enum([
    'JOB_COMPLETED',
    'JOB_MEASUREMENTS_CORRECTED',
    'WORK_HOURS_APPROVED',
    'FUEL_LOG_APPROVED',
    'TOOL_SETTLEMENT_APPROVED',
    'MAINTENANCE_COMPLETED',
    'REPAIR_COST_APPROVED',
    'PURCHASE_RECEIVED',
    'INVOICE_ISSUED',
    'PAYMENT_CONFIRMED',
    'DEPOSIT_REFUND_CONFIRMED',
    'PAYROLL_PROCESSED',
  ]),
  sourceModule: z.string().trim().min(2).max(80),
  sourceEntityType: z.string().trim().max(80).optional().nullable(),
  sourceEntityRef: z.string().trim().max(120).optional().nullable(),
  eventVersion: z.coerce.number().int().positive().optional().default(1),
  eventTimestamp: isoDateString.optional(),
  payload: z.record(z.any()).default({}),
  simulateFailure: z.boolean().optional().default(false),
});

export const listEventsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  status: z.enum(['RECEIVED', 'PROCESSED', 'FAILED', 'RETRYING']).optional(),
  eventType: z.string().trim().max(80).optional(),
});

function requireSourceRecordId(sourceEntityRef, fallback, eventType) {
  const raw = sourceEntityRef ?? fallback;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    throw Errors.unprocessable(
      `${eventType} requires a non-empty sourceEntityRef or source record identifier`,
      'MISSING_SOURCE_RECORD_ID'
    );
  }
  return String(raw).trim();
}

function parseValidatedOrThrow(schema, input, label) {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw Errors.unprocessable(
      `Invalid ${label} payload`,
      'INVALID_EVENT_PAYLOAD',
      result.error.flatten()
    );
  }
  return result.data;
}

async function executeEventHandler(eventRecord, req) {
  const { eventType, sourceModule, sourceEntityRef, payload } = eventRecord;
  if (payload?.simulateFailure) {
    if (env.isProd) {
      throw Errors.forbidden('simulateFailure is disabled in production', 'SIMULATE_FAILURE_BLOCKED');
    }
    throw new Error('Simulated durable integration event processing failure');
  }

  switch (eventType) {
    case 'FUEL_LOG_APPROVED': {
      const sourceRecordId = requireSourceRecordId(sourceEntityRef, payload?.fuelLogId, eventType);
      const amountDec =
        payload?.totalCost !== undefined && payload?.totalCost !== null && payload?.totalCost !== ''
          ? roundMoney(payload.totalCost)
          : roundMoney(toDecimal(payload?.litres ?? 0).mul(toDecimal(payload?.unitPrice ?? 0)));

      const candidate = {
        category: 'DIESEL',
        expenseClass: 'OPERATING',
        amount: moneyNum(amountDec),
        quantity: payload?.litres !== undefined && payload?.litres !== null ? Number(payload.litres) : null,
        unitLabel: 'L',
        unitCost: payload?.unitPrice !== undefined && payload?.unitPrice !== null ? moneyNum(roundMoney(payload.unitPrice)) : null,
        equipmentId: payload?.equipmentId || null,
        equipmentCodeSnapshot: payload?.equipmentCode || null,
        equipmentNameSnapshot: payload?.equipmentName || null,
        jobId: payload?.jobId || null,
        billNumber: payload?.receiptReference || sourceEntityRef || null,
        expenseDate: payload?.filledAt || new Date().toISOString(),
        sourceModule: 'ROHIT_FUEL',
        sourceRecordId,
        description: payload?.description || `Approved fuel log ${sourceRecordId}`,
      };
      const validated = parseValidatedOrThrow(createExpenseSchema, candidate, eventType);
      const exp = await createExpense({ data: validated, req });
      return exp.expenseNumber;
    }

    case 'MAINTENANCE_COMPLETED':
    case 'REPAIR_COST_APPROVED': {
      const sourceRecordId = requireSourceRecordId(sourceEntityRef, payload?.recordId, eventType);
      const amountDec = roundMoney(payload?.totalCost ?? 0);
      const candidate = {
        category: eventType === 'REPAIR_COST_APPROVED' ? 'REPAIRS' : 'MAINTENANCE',
        expenseClass: 'OPERATING',
        amount: moneyNum(amountDec),
        equipmentId: payload?.equipmentId || null,
        equipmentCodeSnapshot: payload?.equipmentCode || null,
        equipmentNameSnapshot: payload?.equipmentName || null,
        billNumber: sourceEntityRef || null,
        expenseDate: payload?.completedAt || new Date().toISOString(),
        sourceModule: 'ROHIT_MAINTENANCE',
        sourceRecordId,
        description: payload?.description || `${eventType} ${sourceRecordId}`,
      };
      const validated = parseValidatedOrThrow(createExpenseSchema, candidate, eventType);
      const exp = await createExpense({ data: validated, req });
      return exp.expenseNumber;
    }

    case 'JOB_COMPLETED': {
      if (!payload?.farmerId || !payload?.items) {
        return `RECORDED_ONLY:${sourceEntityRef || eventRecord.eventId}`;
      }
      const validated = parseValidatedOrThrow(
        createInvoiceSchema,
        {
          ...payload,
          idempotencyKey: `EVENT:${eventRecord.eventId}`,
        },
        eventType
      );
      const inv = await createInvoice({ data: validated, req });
      return inv.invoiceNumber;
    }

    case 'TOOL_SETTLEMENT_APPROVED': {
      const validated = parseValidatedOrThrow(
        settleDepositSchema,
        {
          ...payload,
          idempotencyKey: `EVENT:${eventRecord.eventId}`,
        },
        eventType
      );
      const res = await settleDeposit({ data: validated, req });
      return res.settlement.settlementNumber;
    }

    case 'INVOICE_ISSUED':
    case 'PAYMENT_CONFIRMED':
    case 'DEPOSIT_REFUND_CONFIRMED':
    case 'PAYROLL_PROCESSED': {
      if (payload?.recipientName && payload?.message) {
        const validated = parseValidatedOrThrow(
          sendNotificationSchema,
          {
            eventType,
            channel: payload.channel || 'IN_APP',
            language: payload.language || 'hi',
            recipientType: payload.recipientType || 'FARMER',
            recipientId: payload.recipientId || null,
            recipientName: payload.recipientName,
            recipientAddress: payload.recipientAddress || null,
            message: payload.message,
            triggerModule: sourceModule,
            sourceEntityType: eventRecord.sourceEntityType || eventType,
            sourceEntityId: sourceEntityRef || eventRecord.eventId,
            dedupeKey: `EVENT:${eventRecord.eventId}`,
          },
          eventType
        );
        const ntf = await sendNotification({ data: validated, req });
        return ntf.code;
      }
      return `ACK:${eventRecord.eventId}`;
    }

    default:
      return `ACK:${eventType}:${sourceEntityRef || eventRecord.eventId}`;
  }
}

export async function ingestIntegrationEvent({ data, req }) {
  assertEventPermission(req?.user, data.eventType);

  if (data.simulateFailure && env.isProd) {
    throw Errors.forbidden('simulateFailure is disabled in production', 'SIMULATE_FAILURE_BLOCKED');
  }

  const existing = await prisma.processedEvent.findUnique({ where: { eventId: data.eventId } });
  if (existing) {
    if (existing.status === 'PROCESSED') {
      throw Errors.conflict(
        `Event ${data.eventId} was already processed (${existing.resultRef || 'OK'}). Duplicate processing prevented.`,
        'DUPLICATE_EVENT',
        { processedEventId: existing.id, resultRef: existing.resultRef }
      );
    }
    if (existing.status === 'RECEIVED' || existing.status === 'RETRYING') {
      throw Errors.conflict(
        `Event ${data.eventId} is currently being processed (${existing.status}). Duplicate processing prevented.`,
        'DUPLICATE_EVENT',
        { processedEventId: existing.id, status: existing.status }
      );
    }
  }

  let record;
  if (existing) {
    // Re-attempting a FAILED event: atomically claim WITHOUT overwriting existing.payload
    const claimed = await prisma.processedEvent.updateMany({
      where: { id: existing.id, status: 'FAILED' },
      data: { status: 'RETRYING', retryCount: { increment: 1 } },
    });
    if (claimed.count === 0) {
      throw Errors.conflict(
        `Event ${data.eventId} is already being processed or completed.`,
        'DUPLICATE_EVENT',
        { processedEventId: existing.id }
      );
    }
    record = await prisma.processedEvent.findUnique({ where: { id: existing.id } });
  } else {
    try {
      record = await prisma.processedEvent.create({
        data: {
          eventId: data.eventId,
          eventType: data.eventType,
          sourceModule: data.sourceModule,
          sourceEntityType: data.sourceEntityType || null,
          sourceEntityRef: data.sourceEntityRef || null,
          eventVersion: data.eventVersion || 1,
          eventTimestamp: data.eventTimestamp ? new Date(data.eventTimestamp) : new Date(),
          payload: { ...data.payload, ...(data.simulateFailure ? { simulateFailure: true } : {}) },
          status: 'RECEIVED',
        },
      });
    } catch (err) {
      if (err?.code === 'P2002') {
        const dup = await prisma.processedEvent.findUnique({ where: { eventId: data.eventId } });
        throw Errors.conflict(
          `Event ${data.eventId} was already ingested (${dup?.status || 'RECEIVED'}). Duplicate processing prevented.`,
          'DUPLICATE_EVENT',
          dup ? { processedEventId: dup.id, resultRef: dup.resultRef } : undefined
        );
      }
      throw err;
    }
  }

  try {
    const resultRef = await executeEventHandler(record, req);
    const done = await prisma.processedEvent.update({
      where: { id: record.id },
      data: {
        status: 'PROCESSED',
        resultRef,
        errorMessage: null,
        processedAt: new Date(),
      },
    });
    await recordAuditLog({
      req,
      module: 'integrations',
      action: 'INTEGRATION_EVENT_PROCESSED',
      entityType: 'ProcessedEvent',
      entityId: done.id,
      afterData: { eventId: done.eventId, eventType: done.eventType, resultRef },
    });
    return done;
  } catch (err) {
    const failed = await prisma.processedEvent.update({
      where: { id: record.id },
      data: {
        status: 'FAILED',
        errorMessage: err.message || 'Unknown processing error',
      },
    });
    await recordAuditLog({
      req,
      module: 'integrations',
      action: 'INTEGRATION_EVENT_FAILED',
      entityType: 'ProcessedEvent',
      entityId: failed.id,
      reason: err.message,
      afterData: { eventId: failed.eventId, eventType: failed.eventType, status: 'FAILED' },
    });
    return failed;
  }
}

export async function retryProcessedEvent({ id, req }) {
  const existing = await prisma.processedEvent.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('Integration event not found');
  assertEventPermission(req?.user, existing.eventType);

  if (existing.status === 'PROCESSED') {
    throw Errors.conflict('Event is already processed', 'ALREADY_PROCESSED');
  }

  // Strip simulateFailure flag on explicit retry so operators can verify recovery cleanly
  const cleanPayload = { ...(existing.payload && typeof existing.payload === 'object' ? existing.payload : {}) };
  delete cleanPayload.simulateFailure;

  const claimed = await prisma.processedEvent.updateMany({
    where: { id, status: { in: ['FAILED', 'RECEIVED'] } },
    data: { status: 'RETRYING', retryCount: { increment: 1 }, payload: cleanPayload },
  });
  if (claimed.count === 0) {
    throw Errors.conflict('Event is already being retried or processed', 'EVENT_NOT_RETRYABLE');
  }

  const updated = await prisma.processedEvent.findUnique({ where: { id } });

  try {
    const resultRef = await executeEventHandler(updated, req);
    const done = await prisma.processedEvent.update({
      where: { id },
      data: { status: 'PROCESSED', resultRef, errorMessage: null, processedAt: new Date() },
    });
    await recordAuditLog({
      req,
      module: 'integrations',
      action: 'INTEGRATION_EVENT_RETRIED',
      entityType: 'ProcessedEvent',
      entityId: done.id,
      beforeData: { status: existing.status, retryCount: existing.retryCount },
      afterData: { eventId: done.eventId, eventType: done.eventType, status: 'PROCESSED', resultRef, retryCount: done.retryCount },
    });
    return done;
  } catch (err) {
    const failed = await prisma.processedEvent.update({
      where: { id },
      data: { status: 'FAILED', errorMessage: err.message || 'Unknown retry error' },
    });
    await recordAuditLog({
      req,
      module: 'integrations',
      action: 'INTEGRATION_EVENT_RETRY_FAILED',
      entityType: 'ProcessedEvent',
      entityId: failed.id,
      reason: err.message,
      beforeData: { status: existing.status, retryCount: existing.retryCount },
      afterData: { eventId: failed.eventId, eventType: failed.eventType, status: 'FAILED', retryCount: failed.retryCount },
    });
    return failed;
  }
}

export async function listProcessedEvents(query = {}) {
  const { page, limit, skip } = parsePagination(query, 20, 100);
  const where = {};
  if (query.status) where.status = query.status;
  if (query.eventType) where.eventType = query.eventType;

  const [items, total] = await Promise.all([
    prisma.processedEvent.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.processedEvent.count({ where }),
  ]);

  return {
    items,
    pagination: buildPaginationMeta(page, limit, total),
  };
}
