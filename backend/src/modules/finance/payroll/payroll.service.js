import { z } from 'zod';
import { prisma } from '../../../config/db.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, roundMoney, roundQty, toDecimal } from '../../../shared/decimal.js';
import { parsePagination, buildPaginationMeta } from '../../../shared/apiResponse.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { getSettingValue } from '../../admin/admin.service.js';
import { createExpense } from '../expenses/expenses.service.js';
import { isoDateString } from '../../../shared/validators.js';

const payrollItemInputSchema = z.object({
  operatorId: z.string().trim().min(1),
  operatorCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  operatorNameSnapshot: z.string().trim().min(1).max(120),
  approvedPayableHours: z.coerce.number().min(0, 'Approved payable hours must be >= 0'),
  hoursSourceType: z.enum(['APPROVED_PAYABLE', 'RAW_ENGINE']).optional().default('APPROVED_PAYABLE'),
  reportedEngineHours: z.coerce.number().min(0).optional().nullable(),
  hourlyWage: z.coerce.number().positive('Hourly wage must be positive').optional(),
  overtimeHours: z.coerce.number().min(0).optional().default(0),
  overtimeRate: z.coerce.number().min(0).optional(),
  allowancesAmount: z.coerce.number().min(0).optional().default(0),
  deductionsAmount: z.coerce.number().min(0).optional().default(0),
  adjustmentAmount: z.coerce.number().optional().default(0),
  adjustmentReason: z.string().trim().max(300).optional().nullable(),
  sourceJobRefs: z.array(z.string()).optional().default([]),
});

export const createPayrollSchema = z.object({
  periodLabel: z.string().trim().min(2).max(100),
  periodStart: isoDateString,
  periodEnd: isoDateString,
  notes: z.string().trim().max(1000).optional().nullable(),
  items: z.array(payrollItemInputSchema).min(1, 'At least one operator payroll line is required'),
});

export const markPayrollPaidSchema = z.object({
  paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER']).default('BANK_TRANSFER'),
  paymentRef: z.string().trim().min(2).max(120),
  notes: z.string().trim().max(500).optional().nullable(),
});

export async function createPayroll({ data, req }) {
  const periodStart = new Date(data.periodStart);
  const periodEnd = new Date(data.periodEnd);
  if (periodEnd < periodStart) {
    throw Errors.unprocessable('periodEnd must be on or after periodStart', 'INVALID_PAY_PERIOD');
  }

  const payrollConfig = (await getSettingValue('payroll_config', { defaultHourlyWage: null, overtimeMultiplier: 1.5 })) || {};
  const overtimeMultiplier = toDecimal(payrollConfig.overtimeMultiplier ?? 1.5);

  // Enforce: Raw engine hours MUST NEVER automatically become payable operator hours!
  for (const item of data.items) {
    if (item.hoursSourceType === 'RAW_ENGINE') {
      throw Errors.unprocessable(
        `Operator ${item.operatorNameSnapshot}: raw engine hours cannot be used directly for payroll. Supply manager-approved payable hours.`,
        'ENGINE_HOURS_NOT_PAYABLE'
      );
    }
    const wage = item.hourlyWage ?? payrollConfig.defaultHourlyWage;
    if (!wage || Number(wage) <= 0) {
      throw Errors.unprocessable(
        `Hourly wage is required for operator ${item.operatorNameSnapshot} (or configure defaultHourlyWage in Admin Settings).`,
        'WAGE_NOT_CONFIGURED'
      );
    }
  }

  // Prevent duplicate operator payments for the same period
  const opIds = data.items.map((i) => i.operatorId);
  if (new Set(opIds).size !== opIds.length) {
    throw Errors.conflict('Duplicate operator entries inside the same payroll run', 'DUPLICATE_OPERATOR_IN_PAYROLL');
  }

  const existing = await prisma.payrollItem.findMany({
    where: {
      operatorId: { in: opIds },
      periodStart,
      periodEnd,
      paymentStatus: { not: 'CANCELLED' },
    },
    include: { payroll: { select: { payrollNumber: true } } },
  });
  if (existing.length > 0) {
    throw Errors.conflict(
      `Operator ${existing[0].operatorNameSnapshot} already has payroll for this period on ${existing[0].payroll.payrollNumber}.`,
      'DUPLICATE_PAYROLL_PERIOD'
    );
  }

  let totalPayableHours = ZERO;
  let totalOvertimeHours = ZERO;
  let totalGrossAmount = ZERO;
  let totalAdjustments = ZERO;
  let totalNetAmount = ZERO;

  const computedItems = data.items.map((item) => {
    const payableHrs = roundQty(item.approvedPayableHours);
    const otHrs = roundQty(item.overtimeHours || 0);
    const wage = roundMoney(item.hourlyWage ?? payrollConfig.defaultHourlyWage);
    const otRate =
      item.overtimeRate !== undefined ? roundMoney(item.overtimeRate) : roundMoney(wage.mul(overtimeMultiplier));
    const baseAmount = roundMoney(payableHrs.mul(wage));
    const overtimeAmount = roundMoney(otHrs.mul(otRate));
    const allowancesAmount = roundMoney(item.allowancesAmount || 0);
    const deductionsAmount = roundMoney(item.deductionsAmount || 0);
    const adjustmentAmount = roundMoney(item.adjustmentAmount || 0);
    const netAmount = roundMoney(
      baseAmount.plus(overtimeAmount).plus(allowancesAmount).plus(adjustmentAmount).minus(deductionsAmount)
    );

    if (netAmount.lt(ZERO)) {
      throw Errors.unprocessable(
        `Net payroll amount for ${item.operatorNameSnapshot} cannot be negative`,
        'NEGATIVE_PAYROLL_NET'
      );
    }

    totalPayableHours = totalPayableHours.plus(payableHrs);
    totalOvertimeHours = totalOvertimeHours.plus(otHrs);
    totalGrossAmount = totalGrossAmount.plus(baseAmount).plus(overtimeAmount).plus(allowancesAmount);
    totalAdjustments = totalAdjustments.plus(adjustmentAmount).minus(deductionsAmount);
    totalNetAmount = totalNetAmount.plus(netAmount);

    return {
      ...item,
      payableHrs,
      otHrs,
      wage,
      otRate,
      baseAmount,
      overtimeAmount,
      allowancesAmount,
      deductionsAmount,
      adjustmentAmount,
      netAmount,
    };
  });

  return prisma.$transaction(async (tx) => {
    const payroll = await tx.payroll.create({
      data: {
        payrollNumber: generateBusinessCode('PR'),
        periodLabel: data.periodLabel,
        periodStart,
        periodEnd,
        status: 'DRAFT',
        totalPayableHours: roundQty(totalPayableHours),
        totalOvertimeHours: roundQty(totalOvertimeHours),
        totalGrossAmount: roundMoney(totalGrossAmount),
        totalAdjustments: roundMoney(totalAdjustments),
        totalNetAmount: roundMoney(totalNetAmount),
        notes: data.notes || null,
        createdById: req.user.id,
        items: {
          create: computedItems.map((it) => ({
            operatorId: it.operatorId,
            operatorCodeSnapshot: it.operatorCodeSnapshot || null,
            operatorNameSnapshot: it.operatorNameSnapshot,
            periodStart,
            periodEnd,
            approvedPayableHours: it.payableHrs,
            reportedEngineHours:
              it.reportedEngineHours !== null && it.reportedEngineHours !== undefined
                ? roundQty(it.reportedEngineHours)
                : null,
            hourlyWage: it.wage,
            overtimeHours: it.otHrs,
            overtimeRate: it.otRate,
            baseAmount: it.baseAmount,
            overtimeAmount: it.overtimeAmount,
            allowancesAmount: it.allowancesAmount,
            deductionsAmount: it.deductionsAmount,
            adjustmentAmount: it.adjustmentAmount,
            adjustmentReason: it.adjustmentReason || null,
            netAmount: it.netAmount,
            sourceJobRefs: it.sourceJobRefs || [],
            paymentStatus: 'PENDING',
            idempotencyKey: `PR_ITEM:${it.operatorId}:${periodStart.toISOString()}:${periodEnd.toISOString()}`,
          })),
        },
      },
      include: { items: true },
    });

    await recordAuditLog({
      req,
      action: 'PAYROLL_CREATED',
      entityType: 'Payroll',
      entityId: payroll.id,
      afterData: {
        payrollNumber: payroll.payrollNumber,
        periodLabel: payroll.periodLabel,
        totalNetAmount: payroll.totalNetAmount.toString(),
        operatorCount: payroll.items.length,
      },
      tx,
    });

    return payroll;
  });
}

export async function approvePayroll({ id, req }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "payrolls" WHERE id = ${id}::uuid FOR UPDATE`;
    const payroll = await tx.payroll.findUnique({ where: { id } });
    if (!payroll) throw Errors.notFound('Payroll run not found');
    if (payroll.status !== 'DRAFT') {
      throw Errors.unprocessable(`Cannot approve payroll in status ${payroll.status}`);
    }

    const updated = await tx.payroll.update({
      where: { id },
      data: { status: 'APPROVED', approvedById: req.user.id, approvedAt: new Date() },
      include: { items: true },
    });
    await tx.payrollItem.updateMany({ where: { payrollId: id }, data: { paymentStatus: 'APPROVED' } });
    await recordAuditLog({
      req,
      action: 'PAYROLL_APPROVED',
      entityType: 'Payroll',
      entityId: id,
      afterData: { status: 'APPROVED', totalNetAmount: updated.totalNetAmount.toString() },
      tx,
    });
    return updated;
  });
}

export async function markPayrollPaid({ id, data, req }) {
  const paidAt = new Date();
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "payrolls" WHERE id = ${id}::uuid FOR UPDATE`;
    const payroll = await tx.payroll.findUnique({ where: { id }, include: { items: true } });
    if (!payroll) throw Errors.notFound('Payroll run not found');
    if (payroll.status !== 'APPROVED') {
      throw Errors.unprocessable('Payroll must be APPROVED before marking as paid', 'PAYROLL_NOT_APPROVED');
    }

    const updated = await tx.payroll.update({
      where: { id },
      data: {
        status: 'PAID',
        paidAt,
        paymentMethod: data.paymentMethod,
        paymentRef: data.paymentRef,
        notes: data.notes ? `${payroll.notes || ''}\n${data.notes}`.trim() : payroll.notes,
      },
      include: { items: true },
    });

    await tx.payrollItem.updateMany({
      where: { payrollId: id },
      data: { paymentStatus: 'PAID', paidAt, paymentRef: data.paymentRef },
    });

    // Record idempotent OPERATOR_WAGES operating expense
    await createExpense({
      data: {
        category: 'OPERATOR_WAGES',
        expenseClass: 'OPERATING',
        amount: Number(payroll.totalNetAmount.toString()),
        expenseDate: paidAt.toISOString(),
        sourceModule: 'PAYROLL',
        sourceRecordId: payroll.id,
        description: `Operator payroll ${payroll.payrollNumber} (${payroll.periodLabel}) — ${payroll.items.length} operators`,
        billNumber: data.paymentRef,
        notes: `Paid via ${data.paymentMethod}`,
      },
      req,
      tx,
    });

    await recordAuditLog({
      req,
      action: 'PAYROLL_PAID',
      entityType: 'Payroll',
      entityId: id,
      afterData: { paymentRef: data.paymentRef, totalNetAmount: payroll.totalNetAmount.toString() },
      tx,
    });

    return updated;
  });
}

export async function listPayrolls(query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const where = {};
  if (query.status) where.status = query.status;
  if (query.search) {
    where.OR = [
      { payrollNumber: { contains: query.search, mode: 'insensitive' } },
      { periodLabel: { contains: query.search, mode: 'insensitive' } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.payroll.findMany({
      where,
      include: { items: true },
      orderBy: { periodEnd: 'desc' },
      skip,
      take: limit,
    }),
    prisma.payroll.count({ where }),
  ]);

  return { items, pagination: buildPaginationMeta(page, limit, total) };
}
