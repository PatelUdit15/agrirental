import { z } from 'zod';
import { prisma } from '../../../config/db.js';
import { ALL_EXPENSE_CATEGORIES, OPERATING_EXPENSE_CATEGORIES } from '../../../config/constants.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, roundMoney, roundQty, moneyNum } from '../../../shared/decimal.js';
import { parsePagination, buildPaginationMeta } from '../../../shared/apiResponse.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { isoDateString } from '../../../shared/validators.js';
import {
  positiveMoney,
  optionalNullablePositiveQty,
  optionalNullableNonNegativeMoney,
  optionalQueryDate,
  buildIstDateRangeFilter,
  isUniqueViolation,
  getUniqueTargetString,
} from '../finance.validation.js';

export const EXPENSE_CLASSES = ['OPERATING', 'CAPITAL'];
export const EXPENSE_STATUSES = ['RECORDED', 'APPROVED', 'REJECTED', 'VOIDED'];
export const EXPENSE_SOURCE_MODULES = [
  'MANUAL',
  'ROHIT_FUEL',
  'ROHIT_MAINTENANCE',
  'ROHIT_SPARES',
  'PAYROLL',
  'LOAN_EMI',
];

export const createExpenseSchema = z.object({
  category: z.enum(ALL_EXPENSE_CATEGORIES),
  expenseClass: z.enum(EXPENSE_CLASSES).optional(),
  amount: positiveMoney('Expense amount'),
  quantity: optionalNullablePositiveQty('Quantity'),
  unitLabel: z.string().trim().max(30).optional().nullable(),
  unitCost: optionalNullableNonNegativeMoney('Unit cost'),
  equipmentId: z.string().trim().optional().nullable(),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  equipmentNameSnapshot: z.string().trim().max(120).optional().nullable(),
  jobId: z.string().trim().optional().nullable(),
  vendorName: z.string().trim().max(150).optional().nullable(),
  billNumber: z.string().trim().max(80).optional().nullable(),
  expenseDate: isoDateString,
  sourceModule: z.enum(EXPENSE_SOURCE_MODULES).optional().default('MANUAL'),
  sourceRecordId: z.string().trim().max(120).optional().nullable(),
  description: z.string().trim().min(3).max(500),
  receiptUrl: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
});

export const voidExpenseSchema = z.object({
  reason: z.string().trim().min(4, 'Void reason is required').max(500),
});

export const listExpensesQuerySchema = z
  .object({
    category: z.enum(ALL_EXPENSE_CATEGORIES).optional(),
    expenseClass: z.enum(EXPENSE_CLASSES).optional(),
    status: z.enum(EXPENSE_STATUSES).optional(),
    sourceModule: z.enum(EXPENSE_SOURCE_MODULES).optional(),
    startDate: optionalQueryDate,
    endDate: optionalQueryDate,
  })
  .passthrough();

export async function createExpense({ data, req, tx = null, internal = false }) {
  const client = tx || prisma;
  const sourceModule = data.sourceModule || 'MANUAL';
  const sourceRecordId = data.sourceRecordId ? String(data.sourceRecordId).trim() : null;

  // Prevent spoofing system-generated expense modules via public HTTP endpoints
  if (!internal && req !== null && ['PAYROLL', 'LOAN_EMI'].includes(sourceModule)) {
    throw Errors.forbidden(
      `${sourceModule} expenses are system-generated and cannot be submitted directly.`,
      'FORBIDDEN_SOURCE_MODULE'
    );
  }

  // Require sourceRecordId for non-MANUAL source modules
  if (sourceModule !== 'MANUAL' && !sourceRecordId) {
    throw Errors.unprocessable(
      `sourceRecordId is required when sourceModule is ${sourceModule}`,
      'MISSING_SOURCE_REFERENCE'
    );
  }

  // Strictly separate capital expenditure from operating expense
  if (data.category === 'EQUIPMENT_PURCHASE' && data.expenseClass === 'OPERATING') {
    throw Errors.unprocessable(
      'EQUIPMENT_PURCHASE must be classified as CAPITAL expenditure, not OPERATING expense',
      'INVALID_EXPENSE_CLASS'
    );
  }
  if (OPERATING_EXPENSE_CATEGORIES.includes(data.category) && data.expenseClass === 'CAPITAL') {
    throw Errors.unprocessable(
      `${data.category} must be classified as OPERATING expense, not CAPITAL expenditure`,
      'INVALID_EXPENSE_CLASS'
    );
  }

  const expenseClass = data.category === 'EQUIPMENT_PURCHASE' ? 'CAPITAL' : 'OPERATING';
  const amount = roundMoney(data.amount);
  if (amount.lte(ZERO)) {
    throw Errors.unprocessable('Expense amount must be at least 0.01', 'INVALID_EXPENSE_AMOUNT');
  }

  const expenseDate = new Date(data.expenseDate);

  const execute = async (db) => {
    if (sourceModule !== 'MANUAL' && sourceRecordId) {
      const existing = await db.expense.findFirst({
        where: { sourceModule, sourceRecordId },
      });
      if (existing) {
        throw Errors.conflict(
          `Expense for ${sourceModule}:${sourceRecordId} already exists (${existing.expenseNumber}). Duplicate expense prevented.`,
          'DUPLICATE_SOURCE_EXPENSE',
          { existingExpenseId: existing.id, expenseNumber: existing.expenseNumber }
        );
      }
    }

    if (data.idempotencyKey) {
      const dup = await db.expense.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
      if (dup) {
        throw Errors.conflict(
          `Duplicate expense request. Expense ${dup.expenseNumber} already exists.`,
          'DUPLICATE_EXPENSE_REQUEST'
        );
      }
    }

    const expense = await db.expense.create({
      data: {
        expenseNumber: generateBusinessCode('EXP'),
        category: data.category,
        expenseClass,
        amount,
        quantity: data.quantity !== null && data.quantity !== undefined ? roundQty(data.quantity) : null,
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
        sourceModule,
        sourceRecordId,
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

  try {
    return await (tx ? execute(tx) : prisma.$transaction(execute));
  } catch (err) {
    if (isUniqueViolation(err)) {
      const target = getUniqueTargetString(err);
      if (target.includes('idempotency')) {
        throw Errors.conflict('Duplicate expense request for this idempotency key.', 'DUPLICATE_EXPENSE_REQUEST');
      }
      throw Errors.conflict(
        `Expense for ${sourceModule}:${sourceRecordId} already exists. Duplicate expense prevented.`,
        'DUPLICATE_SOURCE_EXPENSE'
      );
    }
    throw err;
  }
}

export async function listExpenses(query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const where = {};

  if (query.category) {
    if (!ALL_EXPENSE_CATEGORIES.includes(query.category)) {
      throw Errors.badRequest(`Invalid expense category filter: ${query.category}`, 'INVALID_FILTER');
    }
    where.category = query.category;
  }
  if (query.expenseClass) {
    if (!EXPENSE_CLASSES.includes(query.expenseClass)) {
      throw Errors.badRequest(`Invalid expenseClass filter: ${query.expenseClass}`, 'INVALID_FILTER');
    }
    where.expenseClass = query.expenseClass;
  }
  if (query.status) {
    if (!EXPENSE_STATUSES.includes(query.status)) {
      throw Errors.badRequest(`Invalid expense status filter: ${query.status}`, 'INVALID_FILTER');
    }
    where.status = query.status;
  }
  if (query.sourceModule) {
    if (!EXPENSE_SOURCE_MODULES.includes(query.sourceModule)) {
      throw Errors.badRequest(`Invalid sourceModule filter: ${query.sourceModule}`, 'INVALID_FILTER');
    }
    where.sourceModule = query.sourceModule;
  }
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
  const expenseDateFilter = buildIstDateRangeFilter(query.startDate, query.endDate);
  if (expenseDateFilter) where.expenseDate = expenseDateFilter;

  const aggStatusFilter = query.status ? query.status : { notIn: ['VOIDED', 'REJECTED'] };
  const includeOp = !query.expenseClass || query.expenseClass === 'OPERATING';
  const includeCap = !query.expenseClass || query.expenseClass === 'CAPITAL';

  const [items, total, opAgg, capAgg] = await Promise.all([
    prisma.expense.findMany({
      where,
      orderBy: { expenseDate: 'desc' },
      skip,
      take: limit,
    }),
    prisma.expense.count({ where }),
    includeOp
      ? prisma.expense.aggregate({
          where: { ...where, expenseClass: 'OPERATING', status: aggStatusFilter },
          _sum: { amount: true },
        })
      : Promise.resolve({ _sum: { amount: ZERO } }),
    includeCap
      ? prisma.expense.aggregate({
          where: { ...where, expenseClass: 'CAPITAL', status: aggStatusFilter },
          _sum: { amount: true },
        })
      : Promise.resolve({ _sum: { amount: ZERO } }),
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
  const voidedAt = new Date();
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "expenses" WHERE id = ${id}::uuid FOR UPDATE`;
    const existing = await tx.expense.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound('Expense not found');
    if (existing.status === 'VOIDED') throw Errors.unprocessable('Expense is already voided');
    if (existing.status === 'REJECTED') {
      throw Errors.unprocessable('Cannot void a rejected expense', 'CANNOT_VOID_REJECTED');
    }

    const updated = await tx.expense.update({
      where: { id },
      data: { status: 'VOIDED', voidedAt, voidReason: reason },
    });

    const debitTxn = await tx.financialTransaction.findUnique({
      where: { idempotencyKey: `EXP_TXN:${existing.id}` },
    });
    if (debitTxn) {
      await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          equipmentId: existing.equipmentId,
          type: debitTxn.type,
          direction: 'CREDIT',
          affectsRevenue: false,
          affectsCashFlow: true,
          affectsFarmerLedger: false,
          amount: roundMoney(existing.amount),
          occurredAt: voidedAt,
          referenceType: 'EXPENSE_VOID',
          referenceId: existing.id,
          description: `Voided expense ${existing.expenseNumber}: ${reason}`,
          idempotencyKey: `EXP_VOID:${existing.id}`,
          createdById: req.user.id,
        },
      });
    }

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
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "expenses" WHERE id = ${id}::uuid FOR UPDATE`;
    const existing = await tx.expense.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound('Expense not found');
    if (existing.status === 'VOIDED' || existing.status === 'REJECTED') {
      throw Errors.unprocessable(
        `Cannot attach documents to a ${existing.status.toLowerCase()} expense`,
        'EXPENSE_NOT_EDITABLE'
      );
    }

    const docs = Array.isArray(existing.supportingDocs) ? [...existing.supportingDocs] : [];
    docs.push({
      originalName: file.originalname,
      storedName: file.filename,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      uploadedAt: new Date().toISOString(),
      uploadedBy: req.user.email,
    });

    const updated = await tx.expense.update({
      where: { id },
      data: { supportingDocs: docs, receiptUrl: existing.receiptUrl || `/uploads/${file.filename}` },
    });

    await recordAuditLog({
      req,
      action: 'EXPENSE_DOCUMENT_UPLOADED',
      entityType: 'Expense',
      entityId: id,
      afterData: { originalName: file.originalname },
      tx,
    });

    return updated;
  });
}

export async function approveExpense({ id, req }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "expenses" WHERE id = ${id}::uuid FOR UPDATE`;
    const existing = await tx.expense.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound('Expense not found');
    if (existing.status === 'VOIDED' || existing.status === 'REJECTED') {
      throw Errors.unprocessable(`Cannot approve a ${existing.status.toLowerCase()} expense`);
    }
    if (existing.status === 'APPROVED') return existing;

    const updated = await tx.expense.update({
      where: { id },
      data: { status: 'APPROVED', approvedById: req.user.id },
    });

    const existingTxn = await tx.financialTransaction.findUnique({
      where: { idempotencyKey: `EXP_TXN:${existing.id}` },
    });
    if (!existingTxn) {
      await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          equipmentId: existing.equipmentId,
          type:
            existing.category === 'LOAN_INTEREST'
              ? 'LOAN_INTEREST_EXPENSE'
              : existing.category === 'OPERATOR_WAGES'
              ? 'PAYROLL_EXPENSE'
              : existing.expenseClass === 'CAPITAL'
              ? 'CAPITAL_EXPENSE'
              : 'OPERATING_EXPENSE',
          direction: 'DEBIT',
          affectsRevenue: false,
          affectsCashFlow: true,
          affectsFarmerLedger: false,
          amount: roundMoney(existing.amount),
          occurredAt: existing.expenseDate,
          referenceType: 'EXPENSE',
          referenceId: existing.id,
          description: `${existing.expenseClass} expense [${existing.category}]: ${existing.description}`,
          idempotencyKey: `EXP_TXN:${existing.id}`,
          createdById: req.user.id,
        },
      });
    }

    await recordAuditLog({
      req,
      module: 'finance',
      action: 'EXPENSE_APPROVED',
      entityType: 'Expense',
      entityId: id,
      beforeData: { status: existing.status },
      afterData: { status: 'APPROVED' },
      tx,
    });
    return updated;
  });
}

export async function rejectExpense({ id, reason, req }) {
  const rejectedAt = new Date();
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "expenses" WHERE id = ${id}::uuid FOR UPDATE`;
    const existing = await tx.expense.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound('Expense not found');
    if (existing.status === 'VOIDED') throw Errors.unprocessable('Cannot reject a voided expense');
    if (existing.status === 'REJECTED') throw Errors.unprocessable('Expense is already rejected');

    const updated = await tx.expense.update({
      where: { id },
      data: {
        status: 'REJECTED',
        rejectedAt,
        rejectedById: req.user.id,
        rejectionReason: reason,
      },
    });

    const debitTxn = await tx.financialTransaction.findUnique({
      where: { idempotencyKey: `EXP_TXN:${existing.id}` },
    });
    if (debitTxn) {
      await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          equipmentId: existing.equipmentId,
          type: debitTxn.type,
          direction: 'CREDIT',
          affectsRevenue: false,
          affectsCashFlow: true,
          affectsFarmerLedger: false,
          amount: roundMoney(existing.amount),
          occurredAt: rejectedAt,
          referenceType: 'EXPENSE_REJECT',
          referenceId: existing.id,
          description: `Rejected expense ${existing.expenseNumber}: ${reason}`,
          idempotencyKey: `EXP_REJECT:${existing.id}`,
          createdById: req.user.id,
        },
      });
    }

    await recordAuditLog({
      req,
      module: 'finance',
      action: 'EXPENSE_REJECTED',
      entityType: 'Expense',
      entityId: id,
      reason,
      beforeData: { status: existing.status },
      afterData: { status: 'REJECTED', reason },
      tx,
    });
    return updated;
  });
}
