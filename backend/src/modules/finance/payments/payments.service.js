import { prisma } from '../../../config/db.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, roundMoney, sumDecimals } from '../../../shared/decimal.js';
import { parsePagination, buildPaginationMeta } from '../../../shared/apiResponse.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { computeInvoiceStatus } from '../invoices/invoices.service.js';
import { sendNotification } from '../../notifications/notifications.service.js';
import { getUpstreamFarmerDirectory } from '../../integrations/upstreamAdapter.js';
import {
  buildIstDateRangeFilter,
  isUniqueViolation,
  getUniqueTargetString,
} from '../finance.validation.js';
import { PAYMENT_STATUSES, PAYMENT_METHODS } from './payments.validation.js';

function assertUniqueAllocationInvoices(allocations) {
  const seen = new Set();
  for (const a of allocations) {
    if (seen.has(a.invoiceId)) {
      throw Errors.badRequest(
        `Duplicate invoiceId ${a.invoiceId} in allocation list. Combine allocations for the same invoice into a single entry.`,
        'DUPLICATE_ALLOCATION_INVOICE'
      );
    }
    seen.add(a.invoiceId);
  }
}

function assertAllocatableInvoice(inv, farmerId) {
  if (inv.farmerId !== farmerId) {
    throw Errors.unprocessable(
      `Invoice ${inv.invoiceNumber} does not belong to farmer ${farmerId}`,
      'FARMER_MISMATCH'
    );
  }
  if (inv.billingType === 'ADJUSTMENT') {
    throw Errors.unprocessable(
      `Cannot allocate payment to adjustment note ${inv.invoiceNumber}`,
      'INVOICE_NOT_ALLOCATABLE'
    );
  }
  if (['CANCELLED', 'DRAFT', 'ADJUSTED'].includes(inv.status)) {
    throw Errors.unprocessable(
      `Cannot allocate payment to invoice ${inv.invoiceNumber} in status ${inv.status}`,
      'INVOICE_NOT_ALLOCATABLE'
    );
  }
}

async function computeAuthoritativeFarmerBalance(farmerId) {
  const grouped = await prisma.financialTransaction.groupBy({
    by: ['direction'],
    where: { farmerId, affectsFarmerLedger: true },
    _sum: { amount: true },
  });
  let balance = ZERO;
  for (const row of grouped) {
    const sum = roundMoney(row._sum.amount || ZERO);
    balance = row.direction === 'DEBIT' ? balance.plus(sum) : balance.minus(sum);
  }
  return roundMoney(balance);
}

async function dispatchReceiptNotification({ payment, recipientPhone, req }) {
  try {
    const [outBal, farmerDir] = await Promise.all([
      computeAuthoritativeFarmerBalance(payment.farmerId),
      recipientPhone ? Promise.resolve(null) : getUpstreamFarmerDirectory(),
    ]);
    const phone = recipientPhone || farmerDir?.get(payment.farmerId)?.phone || null;

    await sendNotification({
      data: {
        templateCode: 'PAYMENT_RECEIPT_HI',
        eventType: 'PAYMENT_RECEIPT',
        channel: 'WHATSAPP',
        language: 'hi',
        recipientType: 'FARMER',
        recipientId: payment.farmerId,
        recipientName: payment.farmerNameSnapshot,
        recipientAddress: phone,
        variables: {
          farmerName: payment.farmerNameSnapshot,
          amount: roundMoney(payment.amount).toFixed(2),
          method: payment.method,
          paymentNumber: payment.paymentNumber,
          outstandingAmount: outBal.toFixed(2),
        },
        triggerModule: 'FINANCE_PAYMENTS',
        sourceEntityType: 'Payment',
        sourceEntityId: payment.id,
      },
      req,
    });
  } catch (err) {
    console.warn(`[payments] Receipt notification failed for ${payment.paymentNumber}:`, err.message);
  }
}

export async function recordPayment({ data, req }) {
  const amount = roundMoney(data.amount);
  if (amount.lte(ZERO)) {
    throw Errors.unprocessable('Payment amount must be at least 0.01', 'INVALID_PAYMENT_AMOUNT');
  }

  const isCreditPromise = data.method === 'CREDIT_HARVEST';
  const allocations = data.allocations || [];
  const upiRef = data.method === 'UPI' ? data.upiTransactionRef?.trim() || null : null;

  if (data.method === 'UPI' && !upiRef) {
    throw Errors.unprocessable(
      'UPI transaction reference (UTR) is required when recording a UPI payment',
      'UPI_REF_REQUIRED'
    );
  }

  // Credit promises do NOT settle invoices immediately
  if (isCreditPromise && allocations.length > 0) {
    throw Errors.unprocessable(
      'CREDIT_HARVEST records a credit commitment after crop sale and cannot mark invoices as paid before actual collection.',
      'CREDIT_CANNOT_ALLOCATE'
    );
  }

  assertUniqueAllocationInvoices(allocations);

  const totalAllocated = sumDecimals(allocations.map((a) => roundMoney(a.amount)));
  if (totalAllocated.gt(amount)) {
    throw Errors.unprocessable(
      `Total allocations (${totalAllocated.toFixed(2)}) exceed payment amount (${amount.toFixed(2)})`,
      'ALLOCATION_EXCEEDS_PAYMENT'
    );
  }

  const collectedAt = data.collectedAt ? new Date(data.collectedAt) : new Date();
  const status = isCreditPromise ? 'PENDING' : 'CONFIRMED';

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      if (data.idempotencyKey) {
        const dup = await tx.payment.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
        if (dup) {
          throw Errors.conflict(
            `Duplicate payment prevented. Payment ${dup.paymentNumber} already recorded.`,
            'DUPLICATE_PAYMENT_REQUEST',
            { existingPaymentId: dup.id, paymentNumber: dup.paymentNumber }
          );
        }
      }

      if (upiRef) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`UPI:${upiRef.toLowerCase()}`}))`;
        const dupUpi = await tx.payment.findFirst({
          where: {
            upiTransactionRef: { equals: upiRef, mode: 'insensitive' },
            status: { not: 'REVERSED' },
          },
        });
        if (dupUpi) {
          throw Errors.conflict(
            `UPI reference ${upiRef} is already recorded under payment ${dupUpi.paymentNumber}`,
            'DUPLICATE_UPI_REFERENCE'
          );
        }
      }

      const invoiceMap = new Map();
      if (allocations.length > 0) {
        const ids = allocations.map((a) => a.invoiceId).sort();
        // Lock target invoice rows in deterministic UUID order to prevent concurrent over-allocation & deadlocks
        for (const invId of ids) {
          await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${invId}::uuid FOR UPDATE`;
        }
        const invoices = await tx.invoice.findMany({ where: { id: { in: ids } } });
        if (invoices.length !== ids.length) {
          throw Errors.notFound('One or more target invoices were not found');
        }
        for (const inv of invoices) {
          assertAllocatableInvoice(inv, data.farmerId);
          invoiceMap.set(inv.id, inv);
        }

        for (const a of allocations) {
          const allocAmt = roundMoney(a.amount);
          const inv = invoiceMap.get(a.invoiceId);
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
          unallocatedAmount: isCreditPromise ? amount : roundMoney(amount.minus(totalAllocated)),
          referenceNumber: data.referenceNumber || upiRef || null,
          upiTransactionRef: upiRef,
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
          unallocatedAmount: payment.unallocatedAmount.toString(),
        },
        tx,
      });

      return fullPayment;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const target = getUniqueTargetString(err);
      if (target.includes('upi')) {
        throw Errors.conflict(
          `UPI reference ${upiRef} is already recorded on an existing payment.`,
          'DUPLICATE_UPI_REFERENCE'
        );
      }
      if (target.includes('idempotency')) {
        throw Errors.conflict('Duplicate payment request for this idempotency key.', 'DUPLICATE_PAYMENT_REQUEST');
      }
      throw Errors.conflict('Duplicate payment record constraint violation.', 'DUPLICATE_PAYMENT_RECORD');
    }
    throw err;
  }

  if (data.sendReceiptNotification && !isCreditPromise) {
    await dispatchReceiptNotification({ payment: result, recipientPhone: data.recipientPhone, req });
  }

  return result;
}

export async function confirmPayment({ id, data = {}, req }) {
  const allocations = data.allocations || [];
  assertUniqueAllocationInvoices(allocations);
  const confirmedAt = data.collectedAt ? new Date(data.collectedAt) : new Date();

  let confirmed;
  try {
    confirmed = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "payments" WHERE id = ${id}::uuid FOR UPDATE`;
      const payment = await tx.payment.findUnique({ where: { id } });
      if (!payment) throw Errors.notFound('Payment not found');
      if (payment.status === 'CONFIRMED') {
        throw Errors.conflict('Payment is already confirmed', 'PAYMENT_ALREADY_CONFIRMED');
      }
      if (payment.status !== 'PENDING') {
        throw Errors.unprocessable(
          `Only PENDING payments can be confirmed (current status: ${payment.status})`,
          'PAYMENT_NOT_PENDING'
        );
      }

      const finalMethod = data.method || (payment.method === 'CREDIT_HARVEST' ? 'CASH' : payment.method);
      const upiRef = finalMethod === 'UPI' ? (data.upiTransactionRef ?? payment.upiTransactionRef)?.trim() || null : null;
      if (finalMethod === 'UPI' && !upiRef) {
        throw Errors.unprocessable(
          'UPI transaction reference (UTR) is required when confirming a UPI payment',
          'UPI_REF_REQUIRED'
        );
      }

      if (upiRef) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`UPI:${upiRef.toLowerCase()}`}))`;
        const dupUpi = await tx.payment.findFirst({
          where: {
            id: { not: payment.id },
            upiTransactionRef: { equals: upiRef, mode: 'insensitive' },
            status: { not: 'REVERSED' },
          },
        });
        if (dupUpi) {
          throw Errors.conflict(
            `UPI reference ${upiRef} is already recorded under payment ${dupUpi.paymentNumber}`,
            'DUPLICATE_UPI_REFERENCE'
          );
        }
      }

      const amount = roundMoney(payment.amount);
      const totalAllocated = sumDecimals(allocations.map((a) => roundMoney(a.amount)));
      if (totalAllocated.gt(amount)) {
        throw Errors.unprocessable(
          `Total allocations (${totalAllocated.toFixed(2)}) exceed payment amount (${amount.toFixed(2)})`,
          'ALLOCATION_EXCEEDS_PAYMENT'
        );
      }

      const invoiceMap = new Map();
      if (allocations.length > 0) {
        const invIds = allocations.map((a) => a.invoiceId).sort();
        for (const invId of invIds) {
          await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${invId}::uuid FOR UPDATE`;
        }
        const invoices = await tx.invoice.findMany({ where: { id: { in: invIds } } });
        if (invoices.length !== invIds.length) {
          throw Errors.notFound('One or more target invoices were not found');
        }
        for (const inv of invoices) {
          assertAllocatableInvoice(inv, payment.farmerId);
          invoiceMap.set(inv.id, inv);
        }
        for (const a of allocations) {
          const inv = invoiceMap.get(a.invoiceId);
          const allocAmt = roundMoney(a.amount);
          if (allocAmt.gt(roundMoney(inv.outstandingAmount))) {
            throw Errors.unprocessable(
              `Allocation of INR ${allocAmt.toFixed(2)} exceeds outstanding balance INR ${inv.outstandingAmount.toFixed(2)} on invoice ${inv.invoiceNumber}`,
              'ALLOCATION_EXCEEDS_OUTSTANDING'
            );
          }
        }
      }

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
          method: finalMethod,
          status: 'CONFIRMED',
          allocatedAmount: roundMoney(totalAllocated),
          unallocatedAmount: roundMoney(amount.minus(totalAllocated)),
          referenceNumber: data.referenceNumber || upiRef || payment.referenceNumber || null,
          upiTransactionRef: upiRef,
          verifiedById: req.user.id,
          verifiedAt: confirmedAt,
          collectedAt: confirmedAt,
          notes: data.notes ? `${payment.notes ? `${payment.notes}\n` : ''}${data.notes}` : payment.notes,
        },
        include: {
          allocations: { include: { invoice: { select: { id: true, invoiceNumber: true, totalAmount: true, paidAmount: true, outstandingAmount: true, status: true } } } },
        },
      });

      await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          farmerId: updated.farmerId,
          farmerNameSnapshot: updated.farmerNameSnapshot,
          villageId: updated.villageId,
          villageNameSnapshot: updated.villageNameSnapshot,
          type: 'PAYMENT_CREDIT',
          direction: 'CREDIT',
          affectsRevenue: false,
          affectsCashFlow: true,
          affectsFarmerLedger: true,
          amount,
          occurredAt: confirmedAt,
          referenceType: 'PAYMENT',
          referenceId: updated.id,
          description: `Confirmed payment ${updated.paymentNumber} received via ${updated.method}${updated.upiTransactionRef ? ` (${updated.upiTransactionRef})` : ''}`,
          idempotencyKey: `PAY_CREDIT:${updated.id}`,
          createdById: req.user.id,
        },
      });

      await recordAuditLog({
        req,
        action: 'PAYMENT_CONFIRMED',
        entityType: 'Payment',
        entityId: updated.id,
        beforeData: { status: payment.status, method: payment.method },
        afterData: {
          status: 'CONFIRMED',
          method: updated.method,
          allocatedAmount: updated.allocatedAmount.toString(),
          unallocatedAmount: updated.unallocatedAmount.toString(),
        },
        tx,
      });

      return updated;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const target = getUniqueTargetString(err);
      if (target.includes('upi')) {
        throw Errors.conflict('UPI transaction reference is already recorded on another payment.', 'DUPLICATE_UPI_REFERENCE');
      }
      throw Errors.conflict('Payment confirmation conflicted with an existing record.', 'PAYMENT_CONFLICT');
    }
    throw err;
  }

  if (data.sendReceiptNotification) {
    await dispatchReceiptNotification({ payment: confirmed, recipientPhone: data.recipientPhone, req });
  }

  return confirmed;
}

export async function allocateExistingPayment({ id, allocations, req }) {
  assertUniqueAllocationInvoices(allocations);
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

    const lockedInvIds = allocations.map((a) => a.invoiceId).sort();
    for (const invId of lockedInvIds) {
      await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${invId}::uuid FOR UPDATE`;
    }

    for (const a of allocations) {
      const allocAmt = roundMoney(a.amount);
      const inv = await tx.invoice.findUnique({ where: { id: a.invoiceId } });
      if (!inv) throw Errors.notFound(`Invoice ${a.invoiceId} not found`);
      assertAllocatableInvoice(inv, payment.farmerId);
      if (allocAmt.gt(roundMoney(inv.outstandingAmount))) {
        throw Errors.unprocessable(
          `Allocation ${allocAmt.toFixed(2)} exceeds invoice ${inv.invoiceNumber} balance ${inv.outstandingAmount.toFixed(2)}`,
          'ALLOCATION_EXCEEDS_OUTSTANDING'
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
    if (payment.status === 'FAILED') {
      throw Errors.unprocessable('Failed payments cannot be reversed', 'CANNOT_REVERSE_FAILED_PAYMENT');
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

export async function listPayments(query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const where = {};

  if (query.status) {
    if (!PAYMENT_STATUSES.includes(query.status)) {
      throw Errors.badRequest(`Invalid payment status filter: ${query.status}`, 'INVALID_FILTER');
    }
    where.status = query.status;
  }
  if (query.method) {
    if (!PAYMENT_METHODS.includes(query.method)) {
      throw Errors.badRequest(`Invalid payment method filter: ${query.method}`, 'INVALID_FILTER');
    }
    where.method = query.method;
  }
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
  const collectedAtFilter = buildIstDateRangeFilter(query.startDate, query.endDate);
  if (collectedAtFilter) where.collectedAt = collectedAtFilter;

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
