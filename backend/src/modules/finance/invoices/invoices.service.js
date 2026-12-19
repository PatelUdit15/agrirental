import { prisma } from '../../../config/db.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, HUNDRED, toDecimal, roundMoney, roundQty } from '../../../shared/decimal.js';
import { parsePagination, buildPaginationMeta } from '../../../shared/apiResponse.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { getSettingValue } from '../../admin/admin.service.js';
import { ROLES } from '../../../config/constants.js';
import { isValidDateString } from '../../../shared/validators.js';

export function computeInvoiceStatus({ totalAmount, paidAmount, currentStatus }) {
  if (currentStatus === 'CANCELLED') return 'CANCELLED';
  const total = roundMoney(totalAmount);
  const paid = roundMoney(paidAmount);
  if (total.lte(ZERO)) return 'ADJUSTED';
  if (paid.gte(total)) return 'PAID';
  if (paid.gt(ZERO)) return 'PARTIALLY_PAID';
  return 'ISSUED';
}

export async function createInvoice({ data, req }) {
  // Check idempotency key first
  if (data.idempotencyKey) {
    const dup = await prisma.invoice.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
    if (dup) {
      throw Errors.conflict(
        `Duplicate invoice request. Invoice ${dup.invoiceNumber} already exists for this idempotency key.`,
        'DUPLICATE_INVOICE_REQUEST',
        { existingInvoiceId: dup.id, invoiceNumber: dup.invoiceNumber }
      );
    }
  }

  // Enforce verified work rule for JOB and TOOL_RENTAL lines
  for (const item of data.items) {
    if (item.sourceType === 'JOB' || item.sourceType === 'TOOL_RENTAL') {
      if (!item.sourceId) {
        throw Errors.unprocessable(
          `Line "${item.serviceName}" requires a valid sourceId referencing the verified ${item.sourceType}.`,
          'MISSING_SOURCE_REFERENCE'
        );
      }
      if (!item.isVerifiedWork) {
        throw Errors.unprocessable(
          `Cannot bill unverified work for "${item.serviceName}". Farmer verification and approved billable quantity are required.`,
          'UNVERIFIED_WORK_MEASUREMENT'
        );
      }
    }
  }

  // Prevent duplicate billing of the same JOB or TOOL_RENTAL
  const billableSources = data.items
    .filter((i) => (i.sourceType === 'JOB' || i.sourceType === 'TOOL_RENTAL') && i.sourceId)
    .map((i) => ({ sourceType: i.sourceType, sourceId: i.sourceId }));

  // Check duplicates within request itself
  const seenKeys = new Set();
  for (const src of billableSources) {
    const key = `${src.sourceType}:${src.sourceId}`;
    if (seenKeys.has(key)) {
      throw Errors.conflict(`Duplicate line item in request for ${key}`, 'DUPLICATE_INVOICE_SOURCE');
    }
    seenKeys.add(key);
  }

  if (billableSources.length > 0) {
    const existingItems = await prisma.invoiceItem.findMany({
      where: {
        isActiveBilling: true,
        OR: billableSources.map((s) => ({ sourceType: s.sourceType, sourceId: s.sourceId })),
      },
      include: { invoice: { select: { invoiceNumber: true, status: true } } },
    });
    if (existingItems.length > 0) {
      const hit = existingItems[0];
      throw Errors.conflict(
        `${hit.sourceType} ${hit.sourceId} is already billed on invoice ${hit.invoice.invoiceNumber}.`,
        'DUPLICATE_INVOICE_SOURCE',
        { sourceType: hit.sourceType, sourceId: hit.sourceId, existingInvoiceNumber: hit.invoice.invoiceNumber }
      );
    }
  }

  // Load configurable tax rule from SystemSetting (never hardcode universal exemption)
  const taxConfig = (await getSettingValue('tax_config', {
    agriculturalHireGstRate: 0,
    smallToolsGstRate: 0,
    additionalChargesGstRate: 0,
    defaultExemptEligibleAgriHire: true,
  })) || {};

  const seasonConfig = (await getSettingValue('season_config', { defaultCreditDueDays: 30 })) || {};

  // Server-side Decimal calculations (never trust frontend math)
  let subtotal = ZERO;
  let additionalChargesTotal = ZERO;
  let lineDiscountsTotal = ZERO;
  let standaloneDiscountLinesTotal = ZERO;

  const computedItems = data.items.map((item) => {
    const qty = roundQty(item.quantity);
    const rate = roundMoney(item.unitRate);
    const gross = roundMoney(qty.mul(rate));
    const itemDiscount = roundMoney(item.discountAmount || 0);

    if (item.sourceType === 'DISCOUNT') {
      const disc = gross;
      lineDiscountsTotal = lineDiscountsTotal.plus(disc);
      standaloneDiscountLinesTotal = standaloneDiscountLinesTotal.plus(disc);
      return {
        ...item,
        qty,
        rate,
        itemDiscount: ZERO,
        lineTotal: disc.negated(),
      };
    }

    if (itemDiscount.gt(gross)) {
      throw Errors.unprocessable(`Discount on "${item.serviceName}" exceeds line gross amount`, 'INVALID_DISCOUNT');
    }

    const lineTotal = roundMoney(gross.minus(itemDiscount));
    if (item.sourceType === 'ADDITIONAL_CHARGE') {
      additionalChargesTotal = additionalChargesTotal.plus(lineTotal);
    } else {
      subtotal = subtotal.plus(lineTotal);
    }
    lineDiscountsTotal = lineDiscountsTotal.plus(itemDiscount);

    return { ...item, qty, rate, itemDiscount, lineTotal };
  });

  const invoiceDiscount = roundMoney(data.invoiceDiscountAmount || 0);
  const grossBeforeDiscounts = roundMoney(subtotal.plus(additionalChargesTotal));
  const totalInvoiceAndStandaloneDiscounts = roundMoney(invoiceDiscount.plus(standaloneDiscountLinesTotal));
  if (totalInvoiceAndStandaloneDiscounts.gt(grossBeforeDiscounts)) {
    throw Errors.unprocessable(
      'Combined discounts (invoice discount + discount line items) cannot exceed total billable amount',
      'INVALID_DISCOUNT'
    );
  }

  const taxableAmount = roundMoney(grossBeforeDiscounts.minus(totalInvoiceAndStandaloneDiscounts));

  // Only SUPER_ADMIN may override the configured GST tax rate per invoice
  const isTaxOverridden = data.overrideTaxRate !== undefined;
  if (isTaxOverridden && req.user?.role !== ROLES.SUPER_ADMIN) {
    throw Errors.forbidden(
      'Only SUPER_ADMIN may override the configured tax rate on an invoice',
      'TAX_OVERRIDE_FORBIDDEN'
    );
  }

  // Resolve tax rate from configurable setting
  const configuredRate = isTaxOverridden
    ? toDecimal(data.overrideTaxRate)
    : data.applyTax
    ? toDecimal(taxConfig.agriculturalHireGstRate ?? 0)
    : ZERO;

  const taxAmount = roundMoney(taxableAmount.mul(configuredRate).div(HUNDRED));
  const totalAmount = roundMoney(taxableAmount.plus(taxAmount));
  const isTaxExemptApplied = configuredRate.isZero() && Boolean(taxConfig.defaultExemptEligibleAgriHire);

  const uniqueWorkCount = billableSources.length;
  const billingType = data.billingType || (uniqueWorkCount > 1 ? 'CONSOLIDATED' : 'INDIVIDUAL');

  const issuedAt = new Date();
  const defaultDueDays = Number(seasonConfig.defaultCreditDueDays || 30);
  const dueDate = data.dueDate
    ? new Date(data.dueDate)
    : new Date(issuedAt.getTime() + defaultDueDays * 24 * 60 * 60 * 1000);
  const expectedMandiDate = data.expectedMandiDate ? new Date(data.expectedMandiDate) : null;

  const created = await prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.create({
      data: {
        invoiceNumber: generateBusinessCode('INV'),
        farmerId: data.farmerId,
        farmerNameSnapshot: data.farmerNameSnapshot,
        villageId: data.villageId || null,
        villageNameSnapshot: data.villageNameSnapshot || null,
        bookingId: data.bookingId || null,
        groupBookingId: data.groupBookingId || null,
        billingType,
        status: 'ISSUED',
        subtotal: roundMoney(subtotal),
        additionalChargesTotal: roundMoney(additionalChargesTotal),
        discountAmount: roundMoney(invoiceDiscount.plus(lineDiscountsTotal)),
        taxableAmount,
        taxRate: configuredRate,
        taxAmount,
        totalAmount,
        paidAmount: ZERO,
        outstandingAmount: totalAmount,
        isTaxExemptApplied,
        taxRuleSnapshot: {
          ...taxConfig,
          appliedRatePercent: Number(configuredRate.toString()),
          taxOverridden: isTaxOverridden,
          taxOverriddenBy: isTaxOverridden ? req.user.email : null,
          verifiedBeforeProduction: false,
        },
        issuedAt,
        dueDate,
        expectedMandiDate,
        notes: data.notes || null,
        idempotencyKey: data.idempotencyKey || null,
        createdById: req.user.id,
        approvedById: req.user.id,
        items: {
          create: computedItems.map((it) => ({
            sourceType: it.sourceType,
            sourceId: it.sourceId || null,
            isActiveBilling: true,
            bookingId: it.bookingId || data.bookingId || null,
            serviceCode: it.serviceCode || null,
            serviceName: it.serviceName,
            billingUnit: it.billingUnit,
            quantity: it.qty,
            unitRate: it.rate,
            groupRateApplied: Boolean(it.groupRateApplied),
            discountAmount: it.itemDiscount,
            lineTotal: it.lineTotal,
            primaryEquipmentId: it.primaryEquipmentId || null,
            primaryEquipmentCode: it.primaryEquipmentCode || null,
            primaryEquipmentName: it.primaryEquipmentName || null,
            attachmentEquipmentId: it.attachmentEquipmentId || null,
            attachmentEquipmentCode: it.attachmentEquipmentCode || null,
            attachmentEquipmentName: it.attachmentEquipmentName || null,
            operatorId: it.operatorId || null,
            operatorNameSnapshot: it.operatorNameSnapshot || null,
            workDate: it.workDate ? new Date(it.workDate) : null,
            verificationRef: it.verificationRef || null,
            isVerifiedWork: Boolean(it.isVerifiedWork),
            rateSnapshot: it.rateSnapshot || {
              unit: it.billingUnit,
              rate: Number(it.rate.toString()),
              groupRateApplied: Boolean(it.groupRateApplied),
            },
            metadata: it.metadata || null,
          })),
        },
      },
      include: { items: true, allocations: true },
    });

    // Authoritative ledger debit (Revenue + Farmer Digital Khata)
    await tx.financialTransaction.create({
      data: {
        txnNumber: generateBusinessCode('TXN'),
        farmerId: invoice.farmerId,
        farmerNameSnapshot: invoice.farmerNameSnapshot,
        villageId: invoice.villageId,
        villageNameSnapshot: invoice.villageNameSnapshot,
        type: 'INVOICE_DEBIT',
        direction: 'DEBIT',
        affectsRevenue: true,
        affectsCashFlow: false,
        affectsFarmerLedger: true,
        amount: totalAmount,
        occurredAt: issuedAt,
        dueDate,
        expectedMandiDate,
        referenceType: 'INVOICE',
        referenceId: invoice.id,
        description: `Invoice ${invoice.invoiceNumber} issued (${billingType})`,
        idempotencyKey: `INV_DEBIT:${invoice.id}`,
        createdById: req.user.id,
      },
    });

    // Security deposit is strictly a LIABILITY, never revenue!
    const depositAmt = roundMoney(data.securityDepositCollected || 0);
    if (depositAmt.gt(ZERO)) {
      await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          farmerId: invoice.farmerId,
          farmerNameSnapshot: invoice.farmerNameSnapshot,
          villageId: invoice.villageId,
          villageNameSnapshot: invoice.villageNameSnapshot,
          type: 'DEPOSIT_LIABILITY',
          direction: 'CREDIT',
          affectsRevenue: false,
          affectsCashFlow: true,
          affectsFarmerLedger: false,
          amount: depositAmt,
          occurredAt: issuedAt,
          referenceType: 'INVOICE_DEPOSIT',
          referenceId: invoice.id,
          description: `Refundable security deposit liability linked to ${invoice.invoiceNumber} (excluded from rental revenue)`,
          idempotencyKey: `DEP_LIAB:${invoice.id}`,
          createdById: req.user.id,
        },
      });
    }

    await recordAuditLog({
      req,
      action: 'INVOICE_CREATED',
      entityType: 'Invoice',
      entityId: invoice.id,
      afterData: {
        invoiceNumber: invoice.invoiceNumber,
        farmerId: invoice.farmerId,
        totalAmount: invoice.totalAmount.toString(),
        taxRate: invoice.taxRate.toString(),
        taxOverridden: isTaxOverridden,
        taxOverriddenBy: isTaxOverridden ? req.user.email : null,
        itemCount: invoice.items.length,
        securityDepositRecordedAsLiability: depositAmt.toString(),
      },
      tx,
    });

    return invoice;
  });

  return created;
}

export async function listInvoices(query) {
  const { page, limit, skip } = parsePagination(query);
  const where = {};

  if (query.status) where.status = query.status;
  if (query.billingType) where.billingType = query.billingType;
  if (query.farmerId) where.farmerId = query.farmerId;
  if (query.villageId) where.villageId = query.villageId;
  if (query.search) {
    where.OR = [
      { invoiceNumber: { contains: query.search, mode: 'insensitive' } },
      { farmerNameSnapshot: { contains: query.search, mode: 'insensitive' } },
      { villageNameSnapshot: { contains: query.search, mode: 'insensitive' } },
      { bookingId: { contains: query.search, mode: 'insensitive' } },
    ];
  }
  if (query.startDate || query.endDate) {
    where.issuedAt = {};
    if (query.startDate) {
      if (!isValidDateString(query.startDate)) throw Errors.badRequest('Invalid startDate filter', 'INVALID_DATE_FILTER');
      where.issuedAt.gte = new Date(query.startDate);
    }
    if (query.endDate) {
      if (!isValidDateString(query.endDate)) throw Errors.badRequest('Invalid endDate filter', 'INVALID_DATE_FILTER');
      where.issuedAt.lte = new Date(query.endDate);
    }
  }

  const sortField = ['issuedAt', 'totalAmount', 'outstandingAmount', 'dueDate', 'createdAt'].includes(query.sortBy)
    ? query.sortBy
    : 'issuedAt';
  const sortOrder = query.sortOrder === 'asc' ? 'asc' : 'desc';

  const [items, total] = await Promise.all([
    prisma.invoice.findMany({
      where,
      include: {
        _count: { select: { items: true, allocations: true, adjustments: true } },
      },
      orderBy: { [sortField]: sortOrder },
      skip,
      take: limit,
    }),
    prisma.invoice.count({ where }),
  ]);

  return {
    items,
    pagination: buildPaginationMeta(page, limit, total),
  };
}

export async function getInvoiceById(id) {
  const invoice = await prisma.invoice.findUnique({
    where: { id },
    include: {
      items: { orderBy: { createdAt: 'asc' } },
      allocations: {
        include: { payment: { select: { id: true, paymentNumber: true, method: true, status: true, collectedAt: true, referenceNumber: true, upiTransactionRef: true } } },
        orderBy: { allocatedAt: 'desc' },
      },
      adjustments: {
        include: { items: true },
        orderBy: { createdAt: 'desc' },
      },
      originalInvoice: { select: { id: true, invoiceNumber: true } },
    },
  });

  if (!invoice) {
    throw Errors.notFound('Invoice not found');
  }

  const businessProfile = await getSettingValue('business_profile', { companyName: 'Dharti Agri Rentals' });
  const depositTxns = await prisma.financialTransaction.findMany({
    where: { referenceType: 'INVOICE_DEPOSIT', referenceId: id },
  });

  return { ...invoice, businessProfile, depositLiabilities: depositTxns };
}

export async function createInvoiceAdjustment({ id, data, req }) {
  const adjAmount = roundMoney(data.amount);
  const signedAmount = data.direction === 'CREDIT' ? adjAmount.negated() : adjAmount;

  return prisma.$transaction(async (tx) => {
    // Lock original invoice row to prevent concurrent adjustment/cancellation races
    await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${id}::uuid FOR UPDATE`;

    const original = await tx.invoice.findUnique({ where: { id } });
    if (!original) throw Errors.notFound('Original invoice not found');
    if (original.status === 'CANCELLED') {
      throw Errors.unprocessable('Cannot adjust a cancelled invoice', 'INVOICE_CANCELLED');
    }

    if (data.direction === 'CREDIT' && adjAmount.gt(roundMoney(original.totalAmount))) {
      throw Errors.unprocessable('Credit adjustment cannot exceed original invoice total', 'ADJUSTMENT_TOO_LARGE');
    }

    const adjustmentInvoice = await tx.invoice.create({
      data: {
        invoiceNumber: generateBusinessCode('ADJ'),
        farmerId: original.farmerId,
        farmerNameSnapshot: original.farmerNameSnapshot,
        villageId: original.villageId,
        villageNameSnapshot: original.villageNameSnapshot,
        billingType: 'ADJUSTMENT',
        originalInvoiceId: original.id,
        status: 'ADJUSTED',
        subtotal: signedAmount,
        taxableAmount: signedAmount,
        taxRate: ZERO,
        taxAmount: ZERO,
        totalAmount: signedAmount,
        paidAmount: ZERO,
        outstandingAmount: ZERO,
        notes: `${data.direction} adjustment for ${original.invoiceNumber}: ${data.reason}`,
        idempotencyKey: data.idempotencyKey || null,
        createdById: req.user.id,
        approvedById: req.user.id,
        items: {
          create: [
            {
              sourceType: 'ADJUSTMENT',
              sourceId: original.id,
              isActiveBilling: true,
              serviceName: `${data.direction === 'CREDIT' ? 'Credit Note' : 'Debit Note'}: ${data.reason}`,
              billingUnit: 'FIXED',
              quantity: toDecimal(1),
              unitRate: signedAmount,
              lineTotal: signedAmount,
              isVerifiedWork: true,
            },
          ],
        },
      },
      include: { items: true },
    });

    await tx.financialTransaction.create({
      data: {
        txnNumber: generateBusinessCode('TXN'),
        farmerId: original.farmerId,
        farmerNameSnapshot: original.farmerNameSnapshot,
        villageId: original.villageId,
        villageNameSnapshot: original.villageNameSnapshot,
        type: data.direction === 'CREDIT' ? 'INVOICE_ADJUSTMENT_CREDIT' : 'INVOICE_ADJUSTMENT_DEBIT',
        direction: data.direction,
        affectsRevenue: true,
        affectsCashFlow: false,
        affectsFarmerLedger: true,
        amount: adjAmount,
        referenceType: 'INVOICE_ADJUSTMENT',
        referenceId: adjustmentInvoice.id,
        description: `${data.direction} adjustment against ${original.invoiceNumber}: ${data.reason}`,
        createdById: req.user.id,
      },
    });

    let updatedOriginal = original;
    if (data.applyToOriginalBalance) {
      const nextTotal = roundMoney(original.totalAmount.plus(signedAmount));
      const nextOutstanding = roundMoney(nextTotal.minus(original.paidAmount));
      const clampedOutstanding = nextOutstanding.lt(ZERO) ? ZERO : nextOutstanding;
      const nextStatus = computeInvoiceStatus({
        totalAmount: nextTotal,
        paidAmount: original.paidAmount,
        currentStatus: original.status,
      });

      updatedOriginal = await tx.invoice.update({
        where: { id: original.id },
        data: {
          totalAmount: nextTotal,
          outstandingAmount: clampedOutstanding,
          status: nextStatus,
        },
      });
    }

    await recordAuditLog({
      req,
      action: 'INVOICE_ADJUSTED',
      entityType: 'Invoice',
      entityId: original.id,
      beforeData: { totalAmount: original.totalAmount.toString(), outstandingAmount: original.outstandingAmount.toString() },
      afterData: {
        adjustmentNumber: adjustmentInvoice.invoiceNumber,
        direction: data.direction,
        amount: adjAmount.toString(),
        newTotal: updatedOriginal.totalAmount.toString(),
        newOutstanding: updatedOriginal.outstandingAmount.toString(),
      },
      tx,
    });

    return { adjustment: adjustmentInvoice, originalInvoice: updatedOriginal };
  });
}

export async function cancelInvoice({ id, reason, req }) {
  return prisma.$transaction(async (tx) => {
    // Lock invoice row before checking allocations / paidAmount
    await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${id}::uuid FOR UPDATE`;

    const invoice = await tx.invoice.findUnique({
      where: { id },
      include: { allocations: { where: { status: 'ACTIVE' } } },
    });
    if (!invoice) throw Errors.notFound('Invoice not found');
    if (invoice.status === 'CANCELLED') {
      throw Errors.unprocessable('Invoice is already cancelled');
    }
    if (invoice.allocations.length > 0 || roundMoney(invoice.paidAmount).gt(ZERO)) {
      throw Errors.conflict(
        'Cannot cancel an invoice with active payment allocations. Reverse payments first.',
        'INVOICE_HAS_PAYMENTS'
      );
    }

    await tx.invoiceItem.updateMany({
      where: { invoiceId: id },
      data: { isActiveBilling: false },
    });

    const updated = await tx.invoice.update({
      where: { id },
      data: {
        status: 'CANCELLED',
        outstandingAmount: ZERO,
        cancelledAt: new Date(),
        cancellationReason: reason,
      },
    });

    await tx.financialTransaction.create({
      data: {
        txnNumber: generateBusinessCode('TXN'),
        farmerId: invoice.farmerId,
        farmerNameSnapshot: invoice.farmerNameSnapshot,
        villageId: invoice.villageId,
        villageNameSnapshot: invoice.villageNameSnapshot,
        type: 'INVOICE_ADJUSTMENT_CREDIT',
        direction: 'CREDIT',
        affectsRevenue: true,
        affectsCashFlow: false,
        affectsFarmerLedger: true,
        amount: roundMoney(invoice.totalAmount),
        referenceType: 'INVOICE_CANCELLATION',
        referenceId: invoice.id,
        description: `Cancellation reversal of ${invoice.invoiceNumber}: ${reason}`,
        idempotencyKey: `INV_CANCEL:${invoice.id}`,
        createdById: req.user.id,
      },
    });

    await recordAuditLog({
      req,
      action: 'INVOICE_CANCELLED',
      entityType: 'Invoice',
      entityId: id,
      beforeData: { status: invoice.status, totalAmount: invoice.totalAmount.toString() },
      afterData: { status: 'CANCELLED', reason },
      tx,
    });

    return updated;
  });
}
