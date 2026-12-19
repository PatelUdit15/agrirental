import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';
import { Errors as errors } from '../../shared/AppError.js';
import { parsePagination as _baseParsePagination, buildPaginationMeta as buildMeta } from '../../shared/apiResponse.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { toDecimal, roundMoney, moneyNum as toMoneyNumber } from '../../shared/decimal.js';
import { getIstDateParts, istMidnightToUtc } from '../../shared/dates.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { voidExpense } from '../finance/expenses/expenses.service.js';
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
  const parts = getIstDateParts(new Date());
  const year = parts.year;
  if (season === 'kharif') {
    return {
      gte: istMidnightToUtc(year, 6, 1),
      lte: new Date(istMidnightToUtc(year, 11, 1).getTime() - 1),
    };
  }
  if (season === 'rabi') {
    // In Nov-Dec, Rabi runs currentYear-11-01 to (currentYear+1)-04-30; in Jan-Oct, (currentYear-1)-11-01 to currentYear-04-30.
    const startYear = parts.month >= 11 ? year : year - 1;
    return {
      gte: istMidnightToUtc(startYear, 11, 1),
      lte: new Date(istMidnightToUtc(startYear + 1, 5, 1).getTime() - 1),
    };
  }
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

  // Authoritative backend calculation using Decimal arithmetic (never trust frontend totalCost)
  const totalCostDec = roundMoney(toDecimal(payload.litres).mul(toDecimal(payload.unitPrice)));
  const totalCost = Number(totalCostDec.toFixed(2));
  const filledAt = payload.filledAt ? new Date(payload.filledAt) : new Date();

  let txResult;
  try {
    txResult = await prisma.$transaction(async (tx) => {
      const existing = await tx.fuelLog.findUnique({
        where: { idempotencyKey },
        include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
      });
      if (existing) {
        return { fuelLog: existing, equipment: existing.equipment, deduplicated: true };
      }

      const eqRows = await tx.$queryRaw`
        SELECT id, "equipmentCode", name, "currentEngineHours"
        FROM equipment WHERE id = ${payload.equipmentId}::uuid FOR UPDATE
      `;
      if (!eqRows.length) throw errors.notFound('Equipment not found');
      const eq = eqRows[0];

      if (
        payload.meterReadingAtFill != null &&
        toDecimal(payload.meterReadingAtFill).lt(toDecimal(eq.currentEngineHours))
      ) {
        throw errors.unprocessable(
          `Meter reading at fill (${payload.meterReadingAtFill}) cannot be lower than current equipment meter (${eq.currentEngineHours}).`,
          'METER_READING_DECREASE'
        );
      }

      const createdRow = await tx.fuelLog.create({
        data: {
          fuelLogCode: generateBusinessCode('FL'),
          idempotencyKey,
          equipmentId: payload.equipmentId,
          jobId: payload.jobId || null,
          operatorId: payload.operatorId || null,
          operatorName: payload.operatorName || null,
          litres: toDecimal(payload.litres),
          unitPrice: toDecimal(payload.unitPrice),
          totalCost: totalCostDec,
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

      return { fuelLog: createdRow, equipment: eq, deduplicated: false };
    });
  } catch (err) {
    if (err?.code === 'P2002') {
      const existing = await prisma.fuelLog.findUnique({
        where: { idempotencyKey },
        include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
      });
      if (existing) {
        return { fuelLog: existing, deduplicated: true };
      }
    }
    throw err;
  }

  if (txResult.deduplicated) {
    return { fuelLog: txResult.fuelLog, deduplicated: true };
  }

  let created = txResult.fuelLog;
  const eq = txResult.equipment;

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
    } else if (expenseSync.failed && expenseSync.error) {
      created = await prisma.fuelLog.update({
        where: { id: created.id },
        data: {
          notes: `${created.notes ? `${created.notes} | ` : ''}[EXPENSE_SYNC_FAILED: ${expenseSync.error}]`,
        },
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
      expenseSyncError: expenseSync.error || null,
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
  if (existing.status === 'VOIDED') {
    throw errors.conflict('Cannot correct a VOIDED fuel log.', 'FUEL_LOG_VOIDED');
  }

  const totalCostDec = roundMoney(toDecimal(payload.litres).mul(toDecimal(payload.unitPrice)));
  const totalCost = Number(totalCostDec.toFixed(2));

  let replacement = await prisma.$transaction(async (tx) => {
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
        totalCost: totalCostDec,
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

  // Void old synced ROHIT_FUEL expense so diesel spend is never double-counted
  if (existing.expenseId) {
    try {
      await voidExpense({
        id: existing.expenseId,
        reason: `Superseded by fuel correction ${replacement.fuelLogCode}: ${payload.reason}`,
        req,
      });
    } catch (err) {
      console.error('[fuel.service] Failed to void old fuel expense during correction:', {
        fuelLogId: existing.id,
        expenseId: existing.expenseId,
        error: err.message,
      });
    }
  }

  // Sync replacement fuel log's expense to Daksh Finance
  const expenseSync = await syncApprovedExpense({
    sourceModule: 'ROHIT_FUEL',
    sourceRecordId: replacement.id,
    category: 'DIESEL',
    amount: totalCost,
    quantity: payload.litres,
    unitLabel: 'LTR',
    unitCost: payload.unitPrice,
    equipment: existing.equipment,
    jobId: existing.jobId || null,
    vendorName: existing.fuelStation || null,
    billNumber: replacement.receiptReference || replacement.fuelLogCode,
    expenseDate: existing.filledAt,
    description: `Diesel fill correction ${replacement.fuelLogCode} (replaces ${existing.fuelLogCode}): ${payload.litres}L @ ₹${payload.unitPrice}/L`,
    receiptUrl: existing.receiptUrl || null,
    notes: replacement.notes || null,
    req,
  });

  if (expenseSync.expenseId) {
    replacement = await prisma.fuelLog.update({
      where: { id: replacement.id },
      data: { expenseId: expenseSync.expenseId, expenseSyncedAt: new Date() },
      include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
    });
  } else if (expenseSync.failed && expenseSync.error) {
    replacement = await prisma.fuelLog.update({
      where: { id: replacement.id },
      data: {
        notes: `${replacement.notes ? `${replacement.notes} | ` : ''}[EXPENSE_SYNC_FAILED: ${expenseSync.error}]`,
      },
      include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
    });
  }

  await recordAuditLog({
    req,
    actor: user,
    action: 'FUEL_LOG_CORRECTED',
    entityType: 'FuelLog',
    entityId: replacement.id,
    beforeData: { fuelLogCode: existing.fuelLogCode, totalCost: toMoneyNumber(existing.totalCost), voidedExpenseId: existing.expenseId || null },
    afterData: { fuelLogCode: replacement.fuelLogCode, totalCost, reason: payload.reason, expenseSynced: expenseSync.synced },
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
