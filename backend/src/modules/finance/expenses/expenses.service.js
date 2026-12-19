import { z } from 'zod';
import { prisma } from '../../../config/db.js';
import { ALL_EXPENSE_CATEGORIES } from '../../../config/constants.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, roundMoney, roundQty, moneyNum } from '../../../shared/decimal.js';
import { parsePagination, buildPaginationMeta } from '../../../shared/apiResponse.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { isoDateString, isValidDateString } from '../../../shared/validators.js';

export const createExpenseSchema = z.object({
  category: z.enum(ALL_EXPENSE_CATEGORIES),
  expenseClass: z.enum(['OPERATING', 'CAPITAL']).optional(),
  amount: z.coerce.number().positive('Expense amount must be greater than zero'),
  quantity: z.coerce.number().positive().optional().nullable(),
  unitLabel: z.string().trim().max(30).optional().nullable(),
  unitCost: z.coerce.number().min(0).optional().nullable(),
  equipmentId: z.string().trim().optional().nullable(),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  equipmentNameSnapshot: z.string().trim().max(120).optional().nullable(),
  jobId: z.string().trim().optional().nullable(),
  vendorName: z.string().trim().max(150).optional().nullable(),
  billNumber: z.string().trim().max(80).optional().nullable(),
  expenseDate: isoDateString,
  sourceModule: z
    .enum(['MANUAL', 'ROHIT_FUEL', 'ROHIT_MAINTENANCE', 'ROHIT_SPARES', 'PAYROLL', 'LOAN_EMI'])
    .optional()
    .default('MANUAL'),
  sourceRecordId: z.string().trim().max(120).optional().nullable(),
  description: z.string().trim().min(3).max(500),
  receiptUrl: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
});

export const voidExpenseSchema = z.object({
  reason: z.string().trim().min(4, 'Void reason is required').max(500),
});

export async function createExpense({ data, req, tx = null }) {
  const client = tx || prisma;

  // Enforce source-record deduplication (e.g., Rohit's fuel log or maintenance record)
  if (data.sourceModule && data.sourceModule !== 'MANUAL' && data.sourceRecordId) {
    const existing = await client.expense.findFirst({
      where: { sourceModule: data.sourceModule, sourceRecordId: data.sourceRecordId },
    });
    if (existing) {
      throw Errors.conflict(
        `Expense for ${data.sourceModule}:${data.sourceRecordId} already exists (${existing.expenseNumber}). Duplicate expense prevented.`,
        'DUPLICATE_SOURCE_EXPENSE',
        { existingExpenseId: existing.id, expenseNumber: existing.expenseNumber }
      );
    }
  }

  if (data.idempotencyKey) {
    const dup = await client.expense.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
    if (dup) {
      throw Errors.conflict(
        `Duplicate expense request. Expense ${dup.expenseNumber} already exists.`,
        'DUPLICATE_EXPENSE_REQUEST'
      );
    }
  }

  // Strictly separate capital expenditure from operating expense
  const expenseClass =
    data.category === 'EQUIPMENT_PURCHASE'
      ? 'CAPITAL'
      : data.expenseClass || 'OPERATING';

  if (data.category === 'EQUIPMENT_PURCHASE' && data.expenseClass === 'OPERATING') {
    throw Errors.unprocessable(
      'EQUIPMENT_PURCHASE must be classified as CAPITAL expenditure, not OPERATING expense',
      'INVALID_EXPENSE_CLASS'
    );
  }

  const amount = roundMoney(data.amount);
  const expenseDate = new Date(data.expenseDate);

  const execute = async (db) => {
    const expense = await db.expense.create({
      data: {
        expenseNumber: generateBusinessCode('EXP'),
        category: data.category,
        expenseClass,
        amount,
        quantity: data.quantity ? roundQty(data.quantity) : null,
        unitLabel: data.unitLabel || null,
        unitCost: data.unitCost !== null && data.unitCost !== undefined ? roundMoney(data.unitCost) : null,
        equipmentId: data.equipmentId || null,
        equipmentCodeSnapshot: data.equipmentCodeSnapshot || null,
        equipmentNameSnapshot: data.equipmentNameSnapshot || null,
        jobId: data.jobId || null,
        vendorName: data.vendorName || null,
        billNumber: data.billNumber || null,
        expenseDate,
        status: 'APPROVED',
        sourceModule: data.sourceModule || 'MANUAL',
        sourceRecordId: data.sourceRecordId || null,
        description: data.description,
        receiptUrl: data.receiptUrl || null,
        notes: data.notes || null,
        idempotencyKey: data.idempotencyKey || null,
        createdById: req?.user?.id || null,
        approvedById: req?.user?.id || null,
      },
    });

    await db.financialTransaction.create({
      data: {
        txnNumber: generateBusinessCode('TXN'),
        equipmentId: expense.equipmentId,
        type:
          expense.category === 'LOAN_INTEREST'
            ? 'LOAN_INTEREST_EXPENSE'
            : expense.category === 'OPERATOR_WAGES'
            ? 'PAYROLL_EXPENSE'
            : expense.expenseClass === 'CAPITAL'
            ? 'CAPITAL_EXPENSE'
            : 'OPERATING_EXPENSE',
        direction: 'DEBIT',
        affectsRevenue: false,
        affectsCashFlow: true,
        affectsFarmerLedger: false,
        amount,
        occurredAt: expenseDate,
        referenceType: 'EXPENSE',
        referenceId: expense.id,
        description: `${expense.expenseClass} expense [${expense.category}]: ${expense.description}`,
        idempotencyKey: `EXP_TXN:${expense.id}`,
        createdById: req?.user?.id || null,
      },
    });

    await recordAuditLog({
      req,
      action: 'EXPENSE_CREATED',
      entityType: 'Expense',
      entityId: expense.id,
      afterData: {
        expenseNumber: expense.expenseNumber,
        category: expense.category,
        expenseClass: expense.expenseClass,
        amount: expense.amount.toString(),
        sourceModule: expense.sourceModule,
        sourceRecordId: expense.sourceRecordId,
      },
      tx: db,
    });

    return expense;
  };

  return tx ? execute(tx) : prisma.$transaction(execute);
}

export async function listExpenses(query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const where = {};

  if (query.category) where.category = query.category;
  if (query.expenseClass) where.expenseClass = query.expenseClass;
  if (query.status) where.status = query.status;
  if (query.sourceModule) where.sourceModule = query.sourceModule;
  if (query.equipmentId) where.equipmentId = query.equipmentId;
  if (query.search) {
    where.OR = [
      { expenseNumber: { contains: query.search, mode: 'insensitive' } },
      { description: { contains: query.search, mode: 'insensitive' } },
      { vendorName: { contains: query.search, mode: 'insensitive' } },
      { equipmentCodeSnapshot: { contains: query.search, mode: 'insensitive' } },
      { sourceRecordId: { contains: query.search, mode: 'insensitive' } },
    ];
  }
  if (query.startDate || query.endDate) {
    where.expenseDate = {};
    if (query.startDate) {
      if (!isValidDateString(query.startDate)) throw Errors.badRequest('Invalid startDate filter', 'INVALID_DATE_FILTER');
      where.expenseDate.gte = new Date(query.startDate);
    }
    if (query.endDate) {
      if (!isValidDateString(query.endDate)) throw Errors.badRequest('Invalid endDate filter', 'INVALID_DATE_FILTER');
      where.expenseDate.lte = new Date(query.endDate);
    }
  }

  const [items, total, opAgg, capAgg] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy: { expenseDate: 'desc' },
      skip,
      take: limit,
    }),
    prisma.expense.count({ where }),
    prisma.expense.aggregate({
      where: { ...where, expenseClass: 'OPERATING', status: { not: 'VOIDED' } },
      _sum: { amount: true },
    }),
    prisma.expense.aggregate({
      where: { ...where, expenseClass: 'CAPITAL', status: { not: 'VOIDED' } },
      _sum: { amount: true },
    }),
  ]);

  return {
    items,
    summary: {
      totalOperating: moneyNum(opAgg._sum.amount || ZERO),
      totalCapital: moneyNum(capAgg._sum.amount || ZERO),
    },
    pagination: buildPaginationMeta(page, limit, total),
  };
}

export async function voidExpense({ id, reason, req }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "expenses" WHERE id = ${id}::uuid FOR UPDATE`;
    const existing = await tx.expense.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound('Expense not found');
    if (existing.status === 'VOIDED') throw Errors.unprocessable('Expense is already voided');

    const updated = await tx.expense.update({
      where: { id },
      data: { status: 'VOIDED', voidedAt: new Date(), voidReason: reason },
    });

    await tx.financialTransaction.create({
      data: {
        txnNumber: generateBusinessCode('TXN'),
        equipmentId: existing.equipmentId,
        type: existing.expenseClass === 'CAPITAL' ? 'CAPITAL_EXPENSE' : 'OPERATING_EXPENSE',
        direction: 'CREDIT',
        affectsRevenue: false,
        affectsCashFlow: true,
        affectsFarmerLedger: false,
        amount: roundMoney(existing.amount),
        referenceType: 'EXPENSE_VOID',
        referenceId: existing.id,
        description: `Voided expense ${existing.expenseNumber}: ${reason}`,
        idempotencyKey: `EXP_VOID:${existing.id}`,
        createdById: req.user.id,
      },
    });

    await recordAuditLog({
      req,
      action: 'EXPENSE_VOIDED',
      entityType: 'Expense',
      entityId: id,
      beforeData: { status: existing.status, amount: existing.amount.toString() },
      afterData: { status: 'VOIDED', reason },
      tx,
    });

    return updated;
  });
}

export async function attachExpenseDocument({ id, file, req }) {
  const existing = await prisma.expense.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('Expense not found');

  const docs = Array.isArray(existing.supportingDocs) ? [...existing.supportingDocs] : [];
  docs.push({
    originalName: file.originalname,
    storedName: file.filename,
    mimeType: file.mimetype,
    sizeBytes: file.size,
    uploadedAt: new Date().toISOString(),
    uploadedBy: req.user.email,
  });

  const updated = await prisma.expense.update({
    where: { id },
    data: { supportingDocs: docs, receiptUrl: existing.receiptUrl || `/uploads/${file.filename}` },
  });

  await recordAuditLog({
    req,
    action: 'EXPENSE_DOCUMENT_UPLOADED',
    entityType: 'Expense',
    entityId: id,
    afterData: { originalName: file.originalname },
  });

  return updated;
}
