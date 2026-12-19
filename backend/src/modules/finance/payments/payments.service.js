import { prisma } from '../../../config/db.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, roundMoney, sumDecimals } from '../../../shared/decimal.js';
import { parsePagination, buildPaginationMeta } from '../../../shared/apiResponse.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { computeInvoiceStatus } from '../invoices/invoices.service.js';
import { sendNotification } from '../../notifications/notifications.service.js';
import { isValidDateString } from '../../../shared/validators.js';

export async function recordPayment({ data, req }) {
  if (data.idempotencyKey) {
    const dup = await prisma.payment.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
    if (dup) {
      throw Errors.conflict(
        `Duplicate payment prevented. Payment ${dup.paymentNumber} already recorded.`,
        'DUPLICATE_PAYMENT_REQUEST',
        { existingPaymentId: dup.id, paymentNumber: dup.paymentNumber }
      );
    }
  }

  if (data.method === 'UPI') {
    if (!data.upiTransactionRef) {
      throw Errors.unprocessable(
        'UPI transaction reference (UTR) is required when recording a UPI payment',
        'UPI_REF_REQUIRED'
      );
    }
    const dupUpi = await prisma.payment.findUnique({ where: { upiTransactionRef: data.upiTransactionRef } });
    if (dupUpi) {
      throw Errors.conflict(
        `UPI reference ${data.upiTransactionRef} is already recorded under payment ${dupUpi.paymentNumber}`,
        'DUPLICATE_UPI_REFERENCE'
      );
    }
  }

  const amount = roundMoney(data.amount);
  const isCreditPromise = data.method === 'CREDIT_HARVEST';
  const allocations = data.allocations || [];

  // Credit promises do NOT settle invoices immediately
  if (isCreditPromise && allocations.length > 0) {
    throw Errors.unprocessable(
      'CREDIT_HARVEST records a credit commitment after crop sale and cannot mark invoices as paid before actual collection.',
      'CREDIT_CANNOT_ALLOCATE'
    );
  }

  const totalAllocated = sumDecimals(allocations.map((a) => roundMoney(a.amount)));
  if (totalAllocated.gt(amount)) {
    throw Errors.unprocessable(
      `Total allocations (${totalAllocated.toFixed(2)}) exceed payment amount (${amount.toFixed(2)})`,
      'ALLOCATION_EXCEEDS_PAYMENT'
    );
  }

  const collectedAt = data.collectedAt ? new Date(data.collectedAt) : new Date();
  const status = isCreditPromise ? 'PENDING' : 'CONFIRMED';

  const result = await prisma.$transaction(async (tx) => {
    const invoiceMap = new Map();
    if (allocations.length > 0) {
      const ids = [...new Set(allocations.map((a) => a.invoiceId))].sort();
      // Lock target invoice rows in deterministic UUID order to prevent concurrent over-allocation & deadlocks
      for (const invId of ids) {
        await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${invId}::uuid FOR UPDATE`;
      }
      const invoices = await tx.invoice.findMany({ where: { id: { in: ids } } });
      if (invoices.length !== ids.length) {
        throw Errors.notFound('One or more target invoices were not found');
      }
      for (const inv of invoices) {
        if (inv.farmerId !== data.farmerId) {
          throw Errors.unprocessable(
            `Invoice ${inv.invoiceNumber} does not belong to farmer ${data.farmerId}`,
            'FARMER_MISMATCH'
          );
        }
        if (inv.status === 'CANCELLED') {
          throw Errors.unprocessable(`Cannot allocate payment to cancelled invoice ${inv.invoiceNumber}`);
        }
        invoiceMap.set(inv.id, inv);
      }

      // Check cumulative allocations per invoice do not exceed outstanding
      const allocPerInvoice = new Map();
      for (const a of allocations) {
        const prev = allocPerInvoice.get(a.invoiceId) || ZERO;
        allocPerInvoice.set(a.invoiceId, roundMoney(prev.plus(roundMoney(a.amount))));
      }
      for (const [invoiceId, allocAmt] of allocPerInvoice.entries()) {
        const inv = invoiceMap.get(invoiceId);
        if (allocAmt.gt(roundMoney(inv.outstandingAmount))) {
          throw Errors.unprocessable(
            `Allocation of INR ${allocAmt.toFixed(2)} exceeds outstanding balance INR ${inv.outstandingAmount.toFixed(2)} on invoice ${inv.invoiceNumber}`,
            'ALLOCATION_EXCEEDS_OUTSTANDING'
          );
        }
      }
    }

    const payment = await tx.payment.create({
      data: {
        paymentNumber: generateBusinessCode('PAY'),
        farmerId: data.farmerId,
        farmerNameSnapshot: data.farmerNameSnapshot,
        villageId: data.villageId || null,
        villageNameSnapshot: data.villageNameSnapshot || null,
        method: data.method,
        status,
        amount,
        allocatedAmount: isCreditPromise ? ZERO : roundMoney(totalAllocated),
        unallocatedAmount: isCreditPromise ? ZERO : roundMoney(amount.minus(totalAllocated)),
        referenceNumber: data.referenceNumber || data.upiTransactionRef || null,
        upiTransactionRef: data.method === 'UPI' ? data.upiTransactionRef : null,
        isManualVerification: Boolean(data.isManualVerification),
        verifiedById: isCreditPromise ? null : req.user.id,
        verifiedAt: isCreditPromise ? null : collectedAt,
        collectedById: req.user.id,
        collectedByName: req.user.name,
        collectedAt,
        expectedMandiDate: data.expectedMandiDate ? new Date(data.expectedMandiDate) : null,
        notes: data.notes || null,
        idempotencyKey: data.idempotencyKey || null,
      },
    });

    if (!isCreditPromise && allocations.length > 0) {
      for (const a of allocations) {
        const allocAmt = roundMoney(a.amount);
        await tx.paymentAllocation.create({
          data: {
            paymentId: payment.id,
            invoiceId: a.invoiceId,
            amount: allocAmt,
            status: 'ACTIVE',
            allocatedById: req.user.id,
          },
        });

        const inv = invoiceMap.get(a.invoiceId);
        const nextPaid = roundMoney(inv.paidAmount.plus(allocAmt));
        const nextOutstanding = roundMoney(inv.totalAmount.minus(nextPaid));
        const clampedOutstanding = nextOutstanding.lt(ZERO) ? ZERO : nextOutstanding;
        const nextStatus = computeInvoiceStatus({
          totalAmount: inv.totalAmount,
          paidAmount: nextPaid,
          currentStatus: inv.status,
        });

        const updatedInv = await tx.invoice.update({
          where: { id: inv.id },
          data: {
            paidAmount: nextPaid,
            outstandingAmount: clampedOutstanding,
            status: nextStatus,
          },
        });
        invoiceMap.set(inv.id, updatedInv);
      }
    }

    // Write authoritative financial transaction for confirmed receipts only
    if (!isCreditPromise) {
      await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          farmerId: payment.farmerId,
          farmerNameSnapshot: payment.farmerNameSnapshot,
          villageId: payment.villageId,
          villageNameSnapshot: payment.villageNameSnapshot,
          type: 'PAYMENT_CREDIT',
          direction: 'CREDIT',
          affectsRevenue: false,
          affectsCashFlow: true,
          affectsFarmerLedger: true,
          amount,
          occurredAt: collectedAt,
          referenceType: 'PAYMENT',
          referenceId: payment.id,
          description: `Payment ${payment.paymentNumber} received via ${payment.method}${payment.upiTransactionRef ? ` (${payment.upiTransactionRef})` : ''}`,
          idempotencyKey: `PAY_CREDIT:${payment.id}`,
          createdById: req.user.id,
        },
      });
    }

    const fullPayment = await tx.payment.findUnique({
      where: { id: payment.id },
      include: {
        allocations: { include: { invoice: { select: { id: true, invoiceNumber: true, totalAmount: true, paidAmount: true, outstandingAmount: true, status: true } } } },
      },
    });

    await recordAuditLog({
      req,
      action: isCreditPromise ? 'CREDIT_COMMITMENT_RECORDED' : 'PAYMENT_RECORDED',
      entityType: 'Payment',
      entityId: payment.id,
      afterData: {
        paymentNumber: payment.paymentNumber,
        farmerId: payment.farmerId,
        method: payment.method,
        status: payment.status,
        amount: payment.amount.toString(),
        allocatedAmount: payment.allocatedAmount.toString(),
      },
      tx,
    });

    return fullPayment;
  });

  if (data.sendReceiptNotification && !isCreditPromise) {
    const outstandingAgg = await prisma.invoice.aggregate({
      where: { farmerId: data.farmerId, status: { notIn: ['CANCELLED'] } },
      _sum: { outstandingAmount: true },
    });
    const outBal = roundMoney(outstandingAgg._sum.outstandingAmount || 0).toFixed(2);
    await sendNotification({
      data: {
        templateCode: 'PAYMENT_RECEIPT_HI',
        eventType: 'PAYMENT_RECEIPT',
        channel: 'WHATSAPP',
        language: 'hi',
        recipientType: 'FARMER',
        recipientId: data.farmerId,
        recipientName: data.farmerNameSnapshot,
        recipientAddress: data.recipientPhone || null,
        variables: {
          farmerName: data.farmerNameSnapshot,
          amount: amount.toFixed(2),
          method: data.method,
          paymentNumber: result.paymentNumber,
          outstandingAmount: outBal,
        },
        triggerModule: 'FINANCE_PAYMENTS',
        sourceEntityType: 'Payment',
        sourceEntityId: result.id,
      },
      req,
    }).catch(() => {});
  }

  return result;
}

export async function allocateExistingPayment({ id, allocations, req }) {
  const totalToAllocate = sumDecimals(allocations.map((a) => roundMoney(a.amount)));

  return prisma.$transaction(async (tx) => {
    // Lock payment row and target invoices in deterministic order
    await tx.$queryRaw`SELECT id FROM "payments" WHERE id = ${id}::uuid FOR UPDATE`;
    const payment = await tx.payment.findUnique({ where: { id } });
    if (!payment) throw Errors.notFound('Payment not found');
    if (payment.status !== 'CONFIRMED') {
      throw Errors.unprocessable('Only CONFIRMED payments can be allocated to invoices', 'PAYMENT_NOT_CONFIRMED');
    }
    if (totalToAllocate.gt(roundMoney(payment.unallocatedAmount))) {
      throw Errors.unprocessable(
        `Requested allocation (${totalToAllocate.toFixed(2)}) exceeds unallocated balance (${payment.unallocatedAmount.toFixed(2)})`,
        'ALLOCATION_EXCEEDS_UNALLOCATED'
      );
    }

    const lockedInvIds = [...new Set(allocations.map((a) => a.invoiceId))].sort();
    for (const invId of lockedInvIds) {
      await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${invId}::uuid FOR UPDATE`;
    }

    for (const a of allocations) {
      const allocAmt = roundMoney(a.amount);
      const inv = await tx.invoice.findUnique({ where: { id: a.invoiceId } });
      if (!inv) throw Errors.notFound(`Invoice ${a.invoiceId} not found`);
      if (inv.farmerId !== payment.farmerId) {
        throw Errors.unprocessable(`Invoice ${inv.invoiceNumber} does not belong to farmer ${payment.farmerId}`);
      }
      if (inv.status === 'CANCELLED') {
        throw Errors.unprocessable(`Invoice ${inv.invoiceNumber} is cancelled`);
      }
      if (allocAmt.gt(roundMoney(inv.outstandingAmount))) {
        throw Errors.unprocessable(
          `Allocation ${allocAmt.toFixed(2)} exceeds invoice ${inv.invoiceNumber} balance ${inv.outstandingAmount.toFixed(2)}`
        );
      }

      await tx.paymentAllocation.create({
        data: {
          paymentId: payment.id,
          invoiceId: inv.id,
          amount: allocAmt,
          status: 'ACTIVE',
          allocatedById: req.user.id,
        },
      });

      const nextPaid = roundMoney(inv.paidAmount.plus(allocAmt));
      const nextOut = roundMoney(inv.totalAmount.minus(nextPaid));
      await tx.invoice.update({
        where: { id: inv.id },
        data: {
          paidAmount: nextPaid,
          outstandingAmount: nextOut.lt(ZERO) ? ZERO : nextOut,
          status: computeInvoiceStatus({ totalAmount: inv.totalAmount, paidAmount: nextPaid, currentStatus: inv.status }),
        },
      });
    }

    const updated = await tx.payment.update({
      where: { id: payment.id },
      data: {
        allocatedAmount: roundMoney(payment.allocatedAmount.plus(totalToAllocate)),
        unallocatedAmount: roundMoney(payment.unallocatedAmount.minus(totalToAllocate)),
      },
      include: { allocations: { include: { invoice: true } } },
    });

    await recordAuditLog({
      req,
      action: 'PAYMENT_ALLOCATED',
      entityType: 'Payment',
      entityId: payment.id,
      afterData: { allocatedNow: totalToAllocate.toString(), remainingUnallocated: updated.unallocatedAmount.toString() },
      tx,
    });

    return updated;
  });
}

export async function reversePayment({ id, reason, req }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "payments" WHERE id = ${id}::uuid FOR UPDATE`;
    const payment = await tx.payment.findUnique({
      where: { id },
      include: { allocations: { where: { status: 'ACTIVE' } } },
    });
    if (!payment) throw Errors.notFound('Payment not found');
    if (payment.status === 'REVERSED') {
      throw Errors.conflict('Payment is already reversed', 'ALREADY_REVERSED');
    }

    // Lock affected invoices in deterministic order
    const invIds = [...new Set(payment.allocations.map((a) => a.invoiceId))].sort();
    for (const invId of invIds) {
      await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${invId}::uuid FOR UPDATE`;
    }

    for (const alloc of payment.allocations) {
      await tx.paymentAllocation.update({
        where: { id: alloc.id },
        data: { status: 'REVERSED', reversedAt: new Date(), notes: `Reversed: ${reason}` },
      });

      const inv = await tx.invoice.findUnique({ where: { id: alloc.invoiceId } });
      if (inv) {
        const nextPaid = roundMoney(inv.paidAmount.minus(alloc.amount));
        const clampedPaid = nextPaid.lt(ZERO) ? ZERO : nextPaid;
        const nextOut = roundMoney(inv.totalAmount.minus(clampedPaid));
        await tx.invoice.update({
          where: { id: inv.id },
          data: {
            paidAmount: clampedPaid,
            outstandingAmount: nextOut.lt(ZERO) ? ZERO : nextOut,
            status: computeInvoiceStatus({
              totalAmount: inv.totalAmount,
              paidAmount: clampedPaid,
              currentStatus: inv.status,
            }),
          },
        });
      }
    }

    const updated = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 'REVERSED',
        allocatedAmount: ZERO,
        unallocatedAmount: ZERO,
        reversalReason: reason,
        reversedAt: new Date(),
        reversedById: req.user.id,
      },
      include: { allocations: true },
    });

    if (payment.status === 'CONFIRMED') {
      await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          farmerId: payment.farmerId,
          farmerNameSnapshot: payment.farmerNameSnapshot,
          villageId: payment.villageId,
          villageNameSnapshot: payment.villageNameSnapshot,
          type: 'PAYMENT_REVERSAL_DEBIT',
          direction: 'DEBIT',
          affectsRevenue: false,
          affectsCashFlow: true,
          affectsFarmerLedger: true,
          amount: roundMoney(payment.amount),
          referenceType: 'PAYMENT_REVERSAL',
          referenceId: payment.id,
          description: `Reversal of payment ${payment.paymentNumber}: ${reason}`,
          idempotencyKey: `PAY_REV:${payment.id}`,
          createdById: req.user.id,
        },
      });
    }

    await recordAuditLog({
      req,
      action: 'PAYMENT_REVERSED',
      entityType: 'Payment',
      entityId: payment.id,
      beforeData: { status: payment.status, amount: payment.amount.toString() },
      afterData: { status: 'REVERSED', reason },
      tx,
    });

    return updated;
  });
}

export async function listPayments(query) {
  const { page, limit, skip } = parsePagination(query);
  const where = {};

  if (query.status) where.status = query.status;
  if (query.method) where.method = query.method;
  if (query.farmerId) where.farmerId = query.farmerId;
  if (query.villageId) where.villageId = query.villageId;
  if (query.search) {
    where.OR = [
      { paymentNumber: { contains: query.search, mode: 'insensitive' } },
      { farmerNameSnapshot: { contains: query.search, mode: 'insensitive' } },
      { referenceNumber: { contains: query.search, mode: 'insensitive' } },
      { upiTransactionRef: { contains: query.search, mode: 'insensitive' } },
    ];
  }
  if (query.startDate || query.endDate) {
    where.collectedAt = {};
    if (query.startDate) {
      if (!isValidDateString(query.startDate)) throw Errors.badRequest('Invalid startDate filter', 'INVALID_DATE_FILTER');
      where.collectedAt.gte = new Date(query.startDate);
    }
    if (query.endDate) {
      if (!isValidDateString(query.endDate)) throw Errors.badRequest('Invalid endDate filter', 'INVALID_DATE_FILTER');
      where.collectedAt.lte = new Date(query.endDate);
    }
  }

  const [items, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      include: {
        allocations: {
          where: { status: 'ACTIVE' },
          include: { invoice: { select: { id: true, invoiceNumber: true } } },
        },
      },
      orderBy: { collectedAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.payment.count({ where }),
  ]);

  return { items, pagination: buildPaginationMeta(page, limit, total) };
}

export async function getPaymentById(id) {
  const payment = await prisma.payment.findUnique({
    where: { id },
    include: {
      allocations: {
        include: { invoice: { select: { id: true, invoiceNumber: true, totalAmount: true, paidAmount: true, outstandingAmount: true, status: true } } },
      },
    },
  });
  if (!payment) throw Errors.notFound('Payment not found');
  return payment;
}
