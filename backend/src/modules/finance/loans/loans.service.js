import { z } from 'zod';
import { prisma } from '../../../config/db.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, roundMoney, roundPercent, buildEmiSchedule } from '../../../shared/decimal.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { createExpense } from '../expenses/expenses.service.js';
import { isoDateString, optionalIsoDateString } from '../../../shared/validators.js';
import {
  positiveMoney,
  nonNegativeRate,
  strictInt,
  istStartOfTodayUtc,
  isUniqueViolation,
} from '../finance.validation.js';

export const LOAN_STATUSES = ['ACTIVE', 'CLOSED', 'DEFAULTED'];

export const createLoanSchema = z.object({
  lenderName: z.string().trim().min(2).max(150),
  accountRef: z.string().trim().max(100).optional().nullable(),
  equipmentId: z.string().trim().optional().nullable(),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  equipmentNameSnapshot: z.string().trim().min(2).max(120),
  principalAmount: positiveMoney('Principal amount'),
  annualInterestRate: nonNegativeRate('Annual interest rate', 50),
  tenureMonths: strictInt('Tenure (months)', 1, 240),
  startDate: isoDateString,
  firstDueDate: isoDateString,
  notes: z.string().trim().max(1000).optional().nullable(),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
});

export const payEmiSchema = z.object({
  paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER']).default('BANK_TRANSFER'),
  paymentRef: z.string().trim().min(2).max(120),
  paidAt: optionalIsoDateString,
  notes: z.string().trim().max(500).optional().nullable(),
});

export const listLoansQuerySchema = z
  .object({
    status: z.enum(LOAN_STATUSES).optional(),
  })
  .passthrough();

function decorateLoan(loan, todayStart) {
  return {
    ...loan,
    installments: loan.installments.map((inst) => ({
      ...inst,
      effectiveStatus:
        ['PENDING', 'PARTIAL'].includes(inst.status) && inst.dueDate < todayStart ? 'OVERDUE' : inst.status,
    })),
    overdueCount: loan.installments.filter(
      (i) => ['PENDING', 'PARTIAL'].includes(i.status) && i.dueDate < todayStart
    ).length,
    nextDueInstallment: loan.installments.find((i) => i.status !== 'PAID') || null,
  };
}

export async function createLoan({ data, req }) {
  const startDate = new Date(data.startDate);
  const firstDueDate = new Date(data.firstDueDate);
  if (firstDueDate < startDate) {
    throw Errors.unprocessable(
      'firstDueDate must be on or after loan startDate',
      'INVALID_LOAN_DATES'
    );
  }

  const principal = roundMoney(data.principalAmount);
  if (principal.lte(ZERO)) {
    throw Errors.unprocessable('Principal amount must be at least 0.01', 'INVALID_PRINCIPAL_AMOUNT');
  }
  // Round annualInterestRate to Decimal(7,4) BEFORE computing schedule so schedule matches stored rate
  const annualInterestRate = roundPercent(data.annualInterestRate);

  const { emiAmount, installments } = buildEmiSchedule({
    principalAmount: principal,
    annualInterestRate,
    tenureMonths: data.tenureMonths,
    firstDueDate: data.firstDueDate,
  });

  try {
    return await prisma.$transaction(async (tx) => {
      if (data.idempotencyKey) {
        const dup = await tx.financialTransaction.findUnique({
          where: { idempotencyKey: `LOAN_DISB:${data.idempotencyKey}` },
        });
        if (dup) {
          throw Errors.conflict(
            'Duplicate loan request for this idempotency key.',
            'DUPLICATE_LOAN_REQUEST',
            { existingLoanId: dup.referenceId }
          );
        }
      }

      const loan = await tx.loan.create({
        data: {
          loanNumber: generateBusinessCode('LN'),
          lenderName: data.lenderName,
          accountRef: data.accountRef || null,
          equipmentId: data.equipmentId || null,
          equipmentCodeSnapshot: data.equipmentCodeSnapshot || null,
          equipmentNameSnapshot: data.equipmentNameSnapshot,
          principalAmount: principal,
          annualInterestRate,
          tenureMonths: data.tenureMonths,
          emiAmount,
          startDate,
          firstDueDate,
          status: 'ACTIVE',
          totalPrincipalPaid: ZERO,
          totalInterestPaid: ZERO,
          outstandingPrincipal: principal,
          notes: data.notes || null,
          createdById: req.user.id,
          installments: {
            create: installments.map((inst) => ({
              installmentNumber: inst.installmentNumber,
              dueDate: inst.dueDate,
              openingPrincipal: inst.openingPrincipal,
              principalComponent: inst.principalComponent,
              interestComponent: inst.interestComponent,
              totalEmi: inst.totalEmi,
              status: 'PENDING',
            })),
          },
        },
        include: { installments: { orderBy: { installmentNumber: 'asc' } } },
      });

      await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          equipmentId: loan.equipmentId,
          type: 'LOAN_DISBURSEMENT',
          direction: 'CREDIT',
          affectsRevenue: false,
          affectsCashFlow: true,
          affectsFarmerLedger: false,
          amount: principal,
          occurredAt: startDate,
          referenceType: 'LOAN',
          referenceId: loan.id,
          description: `Loan ${loan.loanNumber} disbursed by ${loan.lenderName} for ${loan.equipmentNameSnapshot}`,
          idempotencyKey: data.idempotencyKey ? `LOAN_DISB:${data.idempotencyKey}` : `LOAN_DISB:${loan.id}`,
          createdById: req.user.id,
        },
      });

      await recordAuditLog({
        req,
        action: 'LOAN_CREATED',
        entityType: 'Loan',
        entityId: loan.id,
        afterData: {
          loanNumber: loan.loanNumber,
          principalAmount: principal.toString(),
          annualInterestRate: annualInterestRate.toString(),
          tenureMonths: data.tenureMonths,
          emiAmount: emiAmount.toString(),
        },
        tx,
      });

      return loan;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw Errors.conflict('Duplicate loan request for this idempotency key.', 'DUPLICATE_LOAN_REQUEST');
    }
    throw err;
  }
}

/**
 * Pays an EMI installment strictly splitting accounting:
 *  - Principal repayment -> reduces loan liability (NOT an operating expense!)
 *  - Interest component  -> recorded as OPERATING Expense (category: LOAN_INTEREST)
 */
export async function payEmiInstallment({ loanId, installmentId, data, req }) {
  const paidAt = data.paidAt ? new Date(data.paidAt) : new Date();
  const paymentRef = String(data.paymentRef).trim();

  return prisma.$transaction(async (tx) => {
    // Lock loan and installment rows atomically to prevent concurrent double EMI payment
    await tx.$queryRaw`SELECT id FROM "loans" WHERE id = ${loanId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "emi_installments" WHERE id = ${installmentId}::uuid FOR UPDATE`;

    const installment = await tx.eMIInstallment.findUnique({
      where: { id: installmentId },
      include: { loan: true },
    });
    if (!installment || installment.loanId !== loanId) {
      throw Errors.notFound('EMI installment not found for this loan');
    }
    if (installment.loan.status === 'CLOSED' || installment.loan.status === 'DEFAULTED') {
      throw Errors.unprocessable(
        `Cannot pay EMI on a ${installment.loan.status} loan`,
        'LOAN_NOT_ACTIVE'
      );
    }
    if (installment.status === 'PAID') {
      throw Errors.conflict(`EMI #${installment.installmentNumber} is already paid`, 'EMI_ALREADY_PAID');
    }
    if (!['PENDING', 'OVERDUE', 'PARTIAL'].includes(installment.status)) {
      throw Errors.unprocessable(
        `EMI #${installment.installmentNumber} cannot be paid in status ${installment.status}`,
        'EMI_NOT_PAYABLE'
      );
    }

    // Enforce paymentRef uniqueness per loan
    const dupRef = await tx.eMIInstallment.findFirst({
      where: {
        loanId,
        id: { not: installmentId },
        paymentRef: { equals: paymentRef, mode: 'insensitive' },
        status: { in: ['PAID', 'PARTIAL'] },
      },
    });
    if (dupRef) {
      throw Errors.conflict(
        `Payment reference ${paymentRef} was already used on EMI #${dupRef.installmentNumber}`,
        'DUPLICATE_EMI_PAYMENT_REF'
      );
    }

    // Pay exact remaining component balances (safe for PENDING, OVERDUE, and PARTIAL!)
    const remainingPrincipal = roundMoney(installment.principalComponent.minus(installment.principalPaid));
    const remainingInterest = roundMoney(installment.interestComponent.minus(installment.interestPaid));
    if (remainingPrincipal.lt(ZERO) || remainingInterest.lt(ZERO) || (remainingPrincipal.isZero() && remainingInterest.isZero())) {
      throw Errors.unprocessable(
        `EMI #${installment.installmentNumber} has no remaining balance due`,
        'EMI_ALREADY_SETTLED'
      );
    }

    const totalEmi = roundMoney(installment.totalEmi);
    let interestExpenseId = installment.interestExpenseId || null;

    // 1. Record ONLY remaining interest component as an operating expense
    if (remainingInterest.gt(ZERO)) {
      const expense = await createExpense({
        data: {
          category: 'LOAN_INTEREST',
          expenseClass: 'OPERATING',
          amount: remainingInterest,
          equipmentId: installment.loan.equipmentId,
          equipmentCodeSnapshot: installment.loan.equipmentCodeSnapshot,
          equipmentNameSnapshot: installment.loan.equipmentNameSnapshot,
          vendorName: installment.loan.lenderName,
          billNumber: paymentRef,
          expenseDate: paidAt.toISOString(),
          sourceModule: 'LOAN_EMI',
          sourceRecordId: installment.status === 'PARTIAL' ? `${installment.id}:BAL` : installment.id,
          description: `Loan interest — ${installment.loan.loanNumber} EMI #${installment.installmentNumber} (${installment.loan.equipmentNameSnapshot})`,
          notes: `Principal repayment INR ${remainingPrincipal.toFixed(2)} excluded from operating expenses`,
        },
        req,
        tx,
        internal: true,
      });
      interestExpenseId = expense.id;
    }

    // 2. Record principal repayment separately as liability reduction (skip when principal is 0.00)
    if (remainingPrincipal.gt(ZERO)) {
      await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          equipmentId: installment.loan.equipmentId,
          type: 'LOAN_PRINCIPAL_REPAYMENT',
          direction: 'DEBIT',
          affectsRevenue: false,
          affectsCashFlow: true,
          affectsFarmerLedger: false,
          amount: remainingPrincipal,
          occurredAt: paidAt,
          referenceType: 'EMI_PRINCIPAL',
          referenceId: installment.id,
          description: `Principal repayment — ${installment.loan.loanNumber} EMI #${installment.installmentNumber} (NOT an operating expense)`,
          idempotencyKey: installment.status === 'PARTIAL' ? `EMI_PRINC:${installment.id}:BAL` : `EMI_PRINC:${installment.id}`,
          createdById: req.user.id,
        },
      });
    }

    const updatedInst = await tx.eMIInstallment.update({
      where: { id: installmentId },
      data: {
        status: 'PAID',
        paidAmount: totalEmi,
        principalPaid: roundMoney(installment.principalComponent),
        interestPaid: roundMoney(installment.interestComponent),
        paidAt,
        paymentMethod: data.paymentMethod,
        paymentRef,
        interestExpenseId,
        notes: data.notes || null,
      },
    });

    const nextPrincipalPaid = roundMoney(installment.loan.totalPrincipalPaid.plus(remainingPrincipal));
    const nextInterestPaid = roundMoney(installment.loan.totalInterestPaid.plus(remainingInterest));
    const nextOutstanding = roundMoney(installment.loan.principalAmount.minus(nextPrincipalPaid));
    const clampedOutstanding = nextOutstanding.lt(ZERO) ? ZERO : nextOutstanding;

    const updatedLoan = await tx.loan.update({
      where: { id: loanId },
      data: {
        totalPrincipalPaid: nextPrincipalPaid,
        totalInterestPaid: nextInterestPaid,
        outstandingPrincipal: clampedOutstanding,
        status: clampedOutstanding.isZero() ? 'CLOSED' : 'ACTIVE',
      },
      include: { installments: { orderBy: { installmentNumber: 'asc' } } },
    });

    await recordAuditLog({
      req,
      action: 'EMI_PAID',
      entityType: 'EMIInstallment',
      entityId: installmentId,
      afterData: {
        loanNumber: installment.loan.loanNumber,
        installmentNumber: installment.installmentNumber,
        principalPaidNow: remainingPrincipal.toString(),
        interestPaidNow: remainingInterest.toString(),
        paymentRef,
      },
      tx,
    });

    return { installment: updatedInst, loan: updatedLoan };
  });
}

export async function getLoanById(id) {
  const loan = await prisma.loan.findUnique({
    where: { id },
    include: { installments: { orderBy: { installmentNumber: 'asc' } } },
  });
  if (!loan) {
    throw Errors.notFound('Loan not found');
  }
  return decorateLoan(loan, istStartOfTodayUtc());
}

export async function listLoans(query = {}) {
  const where = {};
  if (query.status) {
    if (!LOAN_STATUSES.includes(query.status)) {
      throw Errors.badRequest(`Invalid loan status filter: ${query.status}`, 'INVALID_FILTER');
    }
    where.status = query.status;
  }

  const todayStart = istStartOfTodayUtc();
  const loans = await prisma.loan.findMany({
    where,
    include: { installments: { orderBy: { installmentNumber: 'asc' } } },
    orderBy: { createdAt: 'desc' },
  });

  return loans.map((loan) => decorateLoan(loan, todayStart));
}
