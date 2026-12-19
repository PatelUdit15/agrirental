import { z } from 'zod';
import { prisma } from '../../../config/db.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, roundMoney, buildEmiSchedule } from '../../../shared/decimal.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { createExpense } from '../expenses/expenses.service.js';
import { isoDateString, optionalIsoDateString } from '../../../shared/validators.js';

export const createLoanSchema = z.object({
  lenderName: z.string().trim().min(2).max(150),
  accountRef: z.string().trim().max(100).optional().nullable(),
  equipmentId: z.string().trim().optional().nullable(),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  equipmentNameSnapshot: z.string().trim().min(2).max(120),
  principalAmount: z.coerce.number().positive('Principal amount must be positive'),
  annualInterestRate: z.coerce.number().min(0).max(50, 'Annual interest rate must be between 0% and 50%'),
  tenureMonths: z.coerce.number().int().min(1).max(240),
  startDate: isoDateString,
  firstDueDate: isoDateString,
  notes: z.string().trim().max(1000).optional().nullable(),
});

export const payEmiSchema = z.object({
  paymentMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER']).default('BANK_TRANSFER'),
  paymentRef: z.string().trim().min(2).max(120),
  paidAt: optionalIsoDateString,
  notes: z.string().trim().max(500).optional().nullable(),
});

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
  const { emiAmount, installments } = buildEmiSchedule({
    principalAmount: principal,
    annualInterestRate: data.annualInterestRate,
    tenureMonths: data.tenureMonths,
    firstDueDate: data.firstDueDate,
  });

  return prisma.$transaction(async (tx) => {
    const loan = await tx.loan.create({
      data: {
        loanNumber: generateBusinessCode('LN'),
        lenderName: data.lenderName,
        accountRef: data.accountRef || null,
        equipmentId: data.equipmentId || null,
        equipmentCodeSnapshot: data.equipmentCodeSnapshot || null,
        equipmentNameSnapshot: data.equipmentNameSnapshot,
        principalAmount: principal,
        annualInterestRate: data.annualInterestRate,
        tenureMonths: data.tenureMonths,
        emiAmount,
        startDate: new Date(data.startDate),
        firstDueDate: new Date(data.firstDueDate),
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
        occurredAt: new Date(data.startDate),
        referenceType: 'LOAN',
        referenceId: loan.id,
        description: `Loan ${loan.loanNumber} disbursed by ${loan.lenderName} for ${loan.equipmentNameSnapshot}`,
        idempotencyKey: `LOAN_DISB:${loan.id}`,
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
        annualInterestRate: data.annualInterestRate,
        tenureMonths: data.tenureMonths,
        emiAmount: emiAmount.toString(),
      },
      tx,
    });

    return loan;
  });
}

/**
 * Pays an EMI installment strictly splitting accounting:
 *  - Principal repayment -> reduces loan liability (NOT an operating expense!)
 *  - Interest component  -> recorded as OPERATING Expense (category: LOAN_INTEREST)
 */
export async function payEmiInstallment({ loanId, installmentId, data, req }) {
  const paidAt = data.paidAt ? new Date(data.paidAt) : new Date();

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
    if (installment.status === 'PAID') {
      throw Errors.conflict(`EMI #${installment.installmentNumber} is already paid`, 'EMI_ALREADY_PAID');
    }

    const principal = roundMoney(installment.principalComponent);
    const interest = roundMoney(installment.interestComponent);
    const totalEmi = roundMoney(installment.totalEmi);
    let interestExpenseId = null;

    // 1. Record ONLY interest component as an operating expense
    if (interest.gt(ZERO)) {
      const expense = await createExpense({
        data: {
          category: 'LOAN_INTEREST',
          expenseClass: 'OPERATING',
          amount: Number(interest.toString()),
          equipmentId: installment.loan.equipmentId,
          equipmentCodeSnapshot: installment.loan.equipmentCodeSnapshot,
          equipmentNameSnapshot: installment.loan.equipmentNameSnapshot,
          vendorName: installment.loan.lenderName,
          billNumber: data.paymentRef,
          expenseDate: paidAt.toISOString(),
          sourceModule: 'LOAN_EMI',
          sourceRecordId: installment.id,
          description: `Loan interest — ${installment.loan.loanNumber} EMI #${installment.installmentNumber} (${installment.loan.equipmentNameSnapshot})`,
          notes: `Principal repayment INR ${principal.toFixed(2)} excluded from operating expenses`,
        },
        req,
        tx,
      });
      interestExpenseId = expense.id;
    }

    // 2. Record principal repayment separately as liability reduction (NOT operating expense)
    await tx.financialTransaction.create({
      data: {
        txnNumber: generateBusinessCode('TXN'),
        equipmentId: installment.loan.equipmentId,
        type: 'LOAN_PRINCIPAL_REPAYMENT',
        direction: 'DEBIT',
        affectsRevenue: false,
        affectsCashFlow: true,
        affectsFarmerLedger: false,
        amount: principal,
        occurredAt: paidAt,
        referenceType: 'EMI_PRINCIPAL',
        referenceId: installment.id,
        description: `Principal repayment — ${installment.loan.loanNumber} EMI #${installment.installmentNumber} (NOT an operating expense)`,
        idempotencyKey: `EMI_PRINC:${installment.id}`,
        createdById: req.user.id,
      },
    });

    const updatedInst = await tx.eMIInstallment.update({
      where: { id: installmentId },
      data: {
        status: 'PAID',
        paidAmount: totalEmi,
        principalPaid: principal,
        interestPaid: interest,
        paidAt,
        paymentMethod: data.paymentMethod,
        paymentRef: data.paymentRef,
        interestExpenseId,
        notes: data.notes || null,
      },
    });

    const nextPrincipalPaid = roundMoney(installment.loan.totalPrincipalPaid.plus(principal));
    const nextInterestPaid = roundMoney(installment.loan.totalInterestPaid.plus(interest));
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
        principalComponent: principal.toString(),
        interestComponent: interest.toString(),
        paymentRef: data.paymentRef,
      },
      tx,
    });

    return { installment: updatedInst, loan: updatedLoan };
  });
}

export async function listLoans() {
  const now = new Date();
  const loans = await prisma.loan.findMany({
    include: { installments: { orderBy: { installmentNumber: 'asc' } } },
    orderBy: { createdAt: 'desc' },
  });

  // Compute live overdue flag without mutating history unnecessarily
  return loans.map((loan) => ({
    ...loan,
    installments: loan.installments.map((inst) => ({
      ...inst,
      effectiveStatus: inst.status === 'PENDING' && inst.dueDate < now ? 'OVERDUE' : inst.status,
    })),
    overdueCount: loan.installments.filter((i) => i.status === 'PENDING' && i.dueDate < now).length,
    nextDueInstallment: loan.installments.find((i) => i.status !== 'PAID') || null,
  }));
}
