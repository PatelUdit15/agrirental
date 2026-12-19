import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';
import { Errors as errors } from '../../shared/AppError.js';
import { parsePagination as _baseParsePagination, buildPaginationMeta as buildMeta } from '../../shared/apiResponse.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { toDecimal, moneyNum as toMoneyNumber } from '../../shared/decimal.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { syncApprovedExpense } from './adapters/financeAdapter.js';

const generateIdempotencyKey = (scope, part) => `${scope}:${part || crypto.randomUUID()}`;

function parsePagination(q = {}, allowed = ['createdAt']) {
  const p = _baseParsePagination(q, 20, 100);
  return {
    ...p,
    search: typeof q.search === 'string' ? q.search.trim() : '',
    sortBy: allowed.includes(q.sortBy) ? q.sortBy : allowed[0],
    sortOrder: q.sortOrder === 'asc' ? 'asc' : 'desc',
  };
}

function getSeasonDateRange(season) {
  const year = new Date().getUTCFullYear();
  if (season === 'kharif') return { gte: new Date(`${year}-06-01T00:00:00.000Z`), lte: new Date(`${year}-10-31T23:59:59.999Z`) };
  if (season === 'rabi') return { gte: new Date(`${year - 1}-11-01T00:00:00.000Z`), lte: new Date(`${year}-04-30T23:59:59.999Z`) };
  return null;
}

async function listFuelLogs(query = {}) {
  const { page, limit, skip, search } = parsePagination(query, ['filledAt', 'createdAt', 'totalCost']);
  const where = {};
  if (query.equipmentId) where.equipmentId = query.equipmentId;
  if (query.jobId) where.jobId = query.jobId;
  if (query.operatorId) where.operatorId = query.operatorId;
  if (query.status) where.status = query.status;
  if (query.season) {
    const sr = getSeasonDateRange(query.season);
    if (sr) where.filledAt = sr;
  } else if (query.from || query.to) {
    where.filledAt = {};
    if (query.from) where.filledAt.gte = new Date(query.from);
    if (query.to) where.filledAt.lte = new Date(query.to);
  }
  if (search) {
    where.OR = [
      { fuelLogCode: { contains: search, mode: 'insensitive' } },
      { receiptReference: { contains: search, mode: 'insensitive' } },
      { fuelStation: { contains: search, mode: 'insensitive' } },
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
      note: 'Fuel filled is distinct from actual consumption. Diesel is included in standard Tractor + Rotavator rate — do not double-charge farmers.',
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

  const existing = await prisma.fuelLog.findUnique({
    where: { idempotencyKey },
    include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
  });
  if (existing) {
    return { fuelLog: existing, deduplicated: true };
  }

  const eq = await prisma.equipment.findUnique({ where: { id: payload.equipmentId } });
  if (!eq) throw errors.notFound('Equipment not found');

  // Authoritative backend calculation (never trust frontend totalCost)
  const totalCost = Number((Number(payload.litres) * Number(payload.unitPrice)).toFixed(2));
  const filledAt = payload.filledAt ? new Date(payload.filledAt) : new Date();

  let created = await prisma.fuelLog.create({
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
      filledAt,
      receiptReference: payload.receiptReference || null,
      receiptUrl: payload.receiptUrl || null,
      fuelStation: payload.fuelStation || null,
      approvalStatus: payload.approvalStatus || 'APPROVED',
      status: 'RECORDED',
      source: payload.source || 'INVENTORY_PORTAL',
      notes: payload.notes || null,
      createdById: user?.id || null,
    },
    include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
  });

  // Sync approved diesel expense idempotently to Daksh's authoritative public.expenses
  let expenseSync = { synced: false, skipped: true };
  if (created.approvalStatus === 'APPROVED') {
    expenseSync = await syncApprovedExpense({
      sourceModule: 'ROHIT_FUEL',
      sourceRecordId: created.id,
      category: 'DIESEL',
      amount: totalCost,
      quantity: payload.litres,
      unitLabel: 'LTR',
      unitCost: payload.unitPrice,
      equipment: eq,
      jobId: payload.jobId || null,
      vendorName: payload.fuelStation || null,
      billNumber: payload.receiptReference || created.fuelLogCode,
      expenseDate: filledAt,
      description: `Diesel fill ${created.fuelLogCode}: ${payload.litres}L @ ₹${payload.unitPrice}/L for ${eq.equipmentCode}`,
      receiptUrl: payload.receiptUrl || null,
      notes: payload.notes || null,
      req,
    });

    if (expenseSync.expenseId) {
      created = await prisma.fuelLog.update({
        where: { id: created.id },
        data: { expenseId: expenseSync.expenseId, expenseSyncedAt: new Date() },
        include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
      });
    }
  }

  await recordAuditLog({
    req,
    actor: user,
    action: 'FUEL_LOG_RECORDED',
    entityType: 'FuelLog',
    entityId: created.id,
    afterData: {
      fuelLogCode: created.fuelLogCode,
      equipmentCode: eq.equipmentCode,
      litres: payload.litres,
      unitPrice: payload.unitPrice,
      totalCost,
      expenseSynced: expenseSync.synced,
      expenseNumber: expenseSync.expenseNumber || null,
    },
  }).catch(() => {});

  return { fuelLog: created, expenseSync, deduplicated: false };
}

async function correctFuelLog(id, payload, user, req) {
  const existing = await prisma.fuelLog.findUnique({ where: { id }, include: { equipment: true } });
  if (!existing) throw errors.notFound('Fuel log not found');
  if (existing.status === 'CORRECTED') {
    throw errors.conflict('This fuel log has already been superseded by a correction.', 'ALREADY_CORRECTED');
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
        fuelStation: existing.fuelStation,
        approvalStatus: 'APPROVED',
        status: 'RECORDED',
        source: existing.source,
        correctedFromId: existing.id,
        notes: `Correction of ${existing.fuelLogCode}: ${payload.reason}`,
        createdById: user?.id || null,
      },
      include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
    });
  });

  await recordAuditLog({
    req,
    actor: user,
    action: 'FUEL_LOG_CORRECTED',
    entityType: 'FuelLog',
    entityId: replacement.id,
    beforeData: { fuelLogCode: existing.fuelLogCode, totalCost: toMoneyNumber(existing.totalCost) },
    afterData: { fuelLogCode: replacement.fuelLogCode, totalCost, reason: payload.reason },
  }).catch(() => {});

  return replacement;
}

async function getFuelSummaryByGroup(groupBy = 'equipment') {
  const logs = await prisma.fuelLog.findMany({
    where: { status: 'RECORDED' },
    include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
    orderBy: { filledAt: 'desc' },
  });

  const groups = new Map();
  for (const l of logs) {
    let key;
    let label;
    if (groupBy === 'operator') {
      key = l.operatorId || 'UNASSIGNED';
      label = l.operatorName || l.operatorId || 'Unassigned';
    } else if (groupBy === 'job') {
      key = l.jobId || 'GENERAL';
      label = l.jobId || 'General Tank Fill';
    } else {
      key = l.equipmentId;
      label = `${l.equipment?.equipmentCode || ''} — ${l.equipment?.name || ''}`;
    }
    if (!groups.has(key)) {
      groups.set(key, { key, label, fills: 0, totalLitres: 0, totalCost: 0 });
    }
    const g = groups.get(key);
    g.fills += 1;
    g.totalLitres = Number((g.totalLitres + toMoneyNumber(l.litres)).toFixed(2));
    g.totalCost = Number((g.totalCost + toMoneyNumber(l.totalCost)).toFixed(2));
  }

  return Array.from(groups.values()).sort((a, b) => b.totalCost - a.totalCost);
}

export { listFuelLogs, createFuelLog, correctFuelLog, getFuelSummaryByGroup };
