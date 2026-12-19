import { prisma } from '../../config/db.js';
import { Errors as errors } from '../../shared/AppError.js';
import { parsePagination as _baseParsePagination, buildPaginationMeta as buildMeta } from '../../shared/apiResponse.js';
function parsePagination(q = {}, allowed = ['createdAt']) { const p = _baseParsePagination(q, 20, 100); return { ...p, search: typeof q.search === 'string' ? q.search.trim() : '', sortBy: allowed.includes(q.sortBy) ? q.sortBy : allowed[0], sortOrder: q.sortOrder === 'asc' ? 'asc' : 'desc' }; }
import crypto from 'node:crypto';
import { generateBusinessCode } from '../../shared/codeGen.js';
const generateIdempotencyKey = (scope, part) => `${scope}:${part || crypto.randomUUID()}`;
import { toDecimal, moneyNum as toMoneyNumber } from '../../shared/decimal.js';
import { recordAuditLog } from '../../middleware/audit.js';
const auditAdapter = { recordAudit: ({ user, action, entityType, entityId, beforeData, afterData, req }) => recordAuditLog({ req, actor: user, action, entityType, entityId, beforeData, afterData }).catch(() => {}) };

async function listFuelLogs(query = {}) {
  const { page, limit, skip, search } = parsePagination(query, ['filledAt', 'createdAt', 'totalCost']);
  const where = {};
  if (query.equipmentId) where.equipmentId = query.equipmentId;
  if (query.jobId) where.jobId = query.jobId;
  if (query.status) where.status = query.status;
  if (query.from || query.to) {
    where.filledAt = {};
    if (query.from) where.filledAt.gte = new Date(query.from);
    if (query.to) where.filledAt.lte = new Date(query.to);
  }
  if (search) {
    where.OR = [
      { fuelLogCode: { contains: search, mode: 'insensitive' } },
      { receiptReference: { contains: search, mode: 'insensitive' } },
      { jobId: { contains: search, mode: 'insensitive' } },
      { equipment: { equipmentCode: { contains: search, mode: 'insensitive' } } },
    ];
  }

  const [items, total, agg] = await Promise.all([
    prisma.fuelLog.findMany({
      where,
      skip,
      take: limit,
      orderBy: { filledAt: 'desc' },
      include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
    }),
    prisma.fuelLog.count({ where }),
    prisma.fuelLog.aggregate({
      where: { ...where, status: 'RECORDED' },
      _sum: { litres: true, totalCost: true },
    }),
  ]);

  return {
    items,
    summary: {
      totalLitresFilled: toMoneyNumber(agg._sum.litres),
      totalFuelCost: toMoneyNumber(agg._sum.totalCost),
      note: 'Fuel filled is distinct from actual consumption per job.',
    },
    meta: buildMeta(page, limit, total),
  };
}

async function createFuelLog(payload, user, req) {
  const idempotencyKey =
    payload.idempotencyKey ||
    (payload.receiptReference
      ? `fuel:${payload.equipmentId}:${payload.receiptReference}`
      : generateIdempotencyKey('fuel', `${payload.equipmentId}-${Date.now()}`));

  const existing = await prisma.fuelLog.findUnique({ where: { idempotencyKey } });
  if (existing) {
    return { fuelLog: existing, deduplicated: true };
  }

  const eq = await prisma.equipment.findUnique({ where: { id: payload.equipmentId } });
  if (!eq) throw errors.notFound('Equipment not found');

  const totalCost = Number((Number(payload.litres) * Number(payload.unitPrice)).toFixed(2));

  const created = await prisma.fuelLog.create({
    data: {
      fuelLogCode: generateBusinessCode('FL'),
      idempotencyKey,
      equipmentId: payload.equipmentId,
      jobId: payload.jobId || null,
      operatorId: payload.operatorId || null,
      operatorName: payload.operatorName || null,
      litres: toDecimal(payload.litres),
      unitPrice: toDecimal(payload.unitPrice),
      totalCost: toDecimal(totalCost),
      meterReadingAtFill: payload.meterReadingAtFill != null ? toDecimal(payload.meterReadingAtFill) : null,
      filledAt: payload.filledAt ? new Date(payload.filledAt) : new Date(),
      receiptReference: payload.receiptReference || null,
      receiptUrl: payload.receiptUrl || null,
      status: 'RECORDED',
      source: payload.source || 'INVENTORY_PORTAL',
      notes: payload.notes || null,
      createdById: user?.id || null,
    },
    include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
  });

  await auditAdapter.recordAudit({
    user,
    action: 'FUEL_LOG_RECORDED',
    entityType: 'FuelLog',
    entityId: created.id,
    afterData: { fuelLogCode: created.fuelLogCode, equipmentId: created.equipmentId, litres: payload.litres, totalCost },
    req,
  });

  return { fuelLog: created, deduplicated: false };
}

async function correctFuelLog(id, payload, user, req) {
  const existing = await prisma.fuelLog.findUnique({ where: { id } });
  if (!existing) throw errors.notFound('Fuel log not found');
  if (existing.status === 'CORRECTED') {
    throw errors.conflict('This fuel log has already been superseded by a correction.');
  }

  const totalCost = Number((Number(payload.litres) * Number(payload.unitPrice)).toFixed(2));

  const replacement = await prisma.$transaction(async (tx) => {
    await tx.fuelLog.update({
      where: { id },
      data: {
        status: 'CORRECTED',
        notes: `${existing.notes ? existing.notes + ' | ' : ''}Superseded: ${payload.reason}`,
      },
    });

    return tx.fuelLog.create({
      data: {
        fuelLogCode: generateBusinessCode('FL'),
        idempotencyKey: generateIdempotencyKey('fuel-corr', id + '-' + Date.now()),
        equipmentId: existing.equipmentId,
        jobId: existing.jobId,
        operatorId: existing.operatorId,
        operatorName: existing.operatorName,
        litres: toDecimal(payload.litres),
        unitPrice: toDecimal(payload.unitPrice),
        totalCost: toDecimal(totalCost),
        meterReadingAtFill:
          payload.meterReadingAtFill != null
            ? toDecimal(payload.meterReadingAtFill)
            : existing.meterReadingAtFill,
        filledAt: existing.filledAt,
        receiptReference: payload.receiptReference ?? existing.receiptReference,
        receiptUrl: existing.receiptUrl,
        status: 'RECORDED',
        source: existing.source,
        correctedFromId: existing.id,
        notes: `Correction of ${existing.fuelLogCode}: ${payload.reason}`,
        createdById: user?.id || null,
      },
      include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
    });
  });

  await auditAdapter.recordAudit({
    user,
    action: 'FUEL_LOG_CORRECTED',
    entityType: 'FuelLog',
    entityId: replacement.id,
    beforeData: { fuelLogCode: existing.fuelLogCode, totalCost: toMoneyNumber(existing.totalCost) },
    afterData: { fuelLogCode: replacement.fuelLogCode, totalCost, reason: payload.reason },
    req,
  });

  return replacement;
}


export { listFuelLogs, createFuelLog, correctFuelLog };

