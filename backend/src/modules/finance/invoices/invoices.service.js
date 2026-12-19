import { prisma } from '../../../config/db.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, HUNDRED, toDecimal, roundMoney, roundQty, roundPercent, sumDecimals, moneyNum } from '../../../shared/decimal.js';
import { parsePagination, buildPaginationMeta } from '../../../shared/apiResponse.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { getSettingValue } from '../../admin/admin.service.js';
import { ROLES } from '../../../config/constants.js';
import { getJobVerificationState } from '../../integrations/upstreamAdapter.js';
import {
  buildIstDateRangeFilter,
  isUuid,
  isUniqueViolation,
  getUniqueTargetString,
} from '../finance.validation.js';
import { INVOICE_STATUSES, INVOICE_BILLING_TYPES } from './invoices.validation.js';

export function computeInvoiceStatus({ totalAmount, paidAmount, currentStatus }) {
  if (currentStatus === 'CANCELLED') return 'CANCELLED';
  const total = roundMoney(totalAmount);
  const paid = roundMoney(paidAmount);
  if (total.lte(ZERO)) return 'ADJUSTED';
  if (paid.gte(total)) return 'PAID';
  if (paid.gt(ZERO)) return 'PARTIALLY_PAID';
  return 'ISSUED';
}

function getLineTaxRate(sourceType, taxConfig) {
  if (sourceType === 'TOOL_RENTAL') return roundPercent(taxConfig.smallToolsGstRate ?? 0);
  if (sourceType === 'ADDITIONAL_CHARGE') return roundPercent(taxConfig.additionalChargesGstRate ?? 0);
  return roundPercent(taxConfig.agriculturalHireGstRate ?? 0);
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

  // Enforce date ordering when both issuedAt and dueDate are explicitly supplied
  if (data.issuedAt && data.dueDate && new Date(data.dueDate) < new Date(data.issuedAt)) {
    throw Errors.unprocessable('dueDate must be on or after issuedAt', 'INVALID_INVOICE_DATES');
  }

  // Normalize items and enforce verified work rule for JOB and TOOL_RENTAL lines
  const normalizedItems = [];
  const sourceLookupCandidates = [];

  for (const rawItem of data.items) {
    if (rawItem.sourceType === 'ADJUSTMENT') {
      throw Errors.unprocessable(
        'ADJUSTMENT line items are not allowed on standard invoices; use the invoice adjustment endpoint.',
        'INVALID_SOURCE_TYPE'
      );
    }

    const item = { ...rawItem };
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

      if (item.sourceType === 'JOB') {
        // Throws 503 on DB error (fail-closed); returns null only if job genuinely does not exist
        const liveJob = await getJobVerificationState(item.sourceId);
        if (liveJob) {
          const verStatus = String(liveJob.verificationStatus || '').toUpperCase();
          if (verStatus === 'DISPUTED') {
            throw Errors.unprocessable(
              `Cannot bill disputed job ${liveJob.jobNumber || item.sourceId}: ${liveJob.disputeReason || 'Dispute unresolved'}.`,
              'DISPUTED_JOB_BLOCKED'
            );
          }
          if (verStatus !== 'VERIFIED') {
            throw Errors.unprocessable(
              `Job ${liveJob.jobNumber || item.sourceId} verification status is ${liveJob.verificationStatus || 'MISSING'}, not VERIFIED.`,
              'UNVERIFIED_WORK_MEASUREMENT'
            );
          }

          let jobFarmerId = liveJob.farmerId;
          if (jobFarmerId === undefined && liveJob.jobId && isUuid(liveJob.jobId)) {
            const jobRow = await prisma.job.findUnique({
              where: { id: liveJob.jobId },
              select: { farmerId: true },
            });
            jobFarmerId = jobRow?.farmerId;
          }
          if (jobFarmerId && jobFarmerId !== data.farmerId) {
            throw Errors.unprocessable(
              `Job ${liveJob.jobNumber || item.sourceId} belongs to a different farmer and cannot be billed to ${data.farmerId}.`,
              'FARMER_MISMATCH'
            );
          }

          const origSourceId = item.sourceId;
          item.sourceId = liveJob.jobId || item.sourceId;
          sourceLookupCandidates.push({
            sourceType: 'JOB',
            canonicalId: item.sourceId,
            aliases: [...new Set([origSourceId, liveJob.jobId, liveJob.jobNumber].filter(Boolean))],
          });
        } else {
          if (
            process.env.NODE_ENV === 'production' &&
            !(data.allowExternalJobSource === true && req.user?.role === ROLES.SUPER_ADMIN)
          ) {
            throw Errors.unprocessable(
              `Job ${item.sourceId} was not found in the operations ledger.`,
              'JOB_NOT_FOUND'
            );
          }
          sourceLookupCandidates.push({
            sourceType: 'JOB',
            canonicalId: item.sourceId,
            aliases: [item.sourceId],
          });
        }
      } else {
        // Canonicalize TOOL_RENTAL if present in tool_rentals
        const rental = await prisma.toolRental.findFirst({
          where: {
            OR: [
              ...(isUuid(item.sourceId) ? [{ id: item.sourceId }] : []),
              { rentalCode: item.sourceId },
            ],
          },
          select: { id: true, rentalCode: true, farmerId: true },
        });
        if (rental) {
          if (rental.farmerId && rental.farmerId !== data.farmerId) {
            throw Errors.unprocessable(
              `Tool rental ${rental.rentalCode} belongs to a different farmer and cannot be billed to ${data.farmerId}.`,
              'FARMER_MISMATCH'
            );
          }
          const origSourceId = item.sourceId;
          item.sourceId = rental.id;
          sourceLookupCandidates.push({
            sourceType: 'TOOL_RENTAL',
            canonicalId: rental.id,
            aliases: [...new Set([origSourceId, rental.id, rental.rentalCode].filter(Boolean))],
          });
        } else {
          sourceLookupCandidates.push({
            sourceType: 'TOOL_RENTAL',
            canonicalId: item.sourceId,
            aliases: [item.sourceId],
          });
        }
      }
    }

    normalizedItems.push(item);
  }

  // Check duplicates within request itself
  const seenKeys = new Set();
  for (const src of sourceLookupCandidates) {
    const key = `${src.sourceType}:${src.canonicalId}`;
    if (seenKeys.has(key)) {
      throw Errors.conflict(`Duplicate line item in request for ${key}`, 'DUPLICATE_INVOICE_SOURCE');
    }
    seenKeys.add(key);
  }

  // Load configurable tax rule and season defaults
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
  let netBeforeOrderDiscounts = ZERO;

  const computedItems = normalizedItems.map((item) => {
    const qty = roundQty(item.quantity);
    if (qty.lte(ZERO)) {
      throw Errors.unprocessable(`Quantity on "${item.serviceName}" must be at least 0.001`, 'INVALID_QUANTITY');
    }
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
        gross,
        itemDiscount: ZERO,
        lineNet: ZERO,
        lineTotal: disc.negated(),
        configuredTaxRate: ZERO,
      };
    }

    if (itemDiscount.gt(gross)) {
      throw Errors.unprocessable(`Discount on "${item.serviceName}" exceeds line gross amount`, 'INVALID_DISCOUNT');
    }

    const lineNet = roundMoney(gross.minus(itemDiscount));
    if (item.sourceType === 'ADDITIONAL_CHARGE') {
      additionalChargesTotal = additionalChargesTotal.plus(gross);
    } else {
      subtotal = subtotal.plus(gross);
    }
    lineDiscountsTotal = lineDiscountsTotal.plus(itemDiscount);
    netBeforeOrderDiscounts = netBeforeOrderDiscounts.plus(lineNet);

    return {
      ...item,
      qty,
      rate,
      gross,
      itemDiscount,
      lineNet,
      lineTotal: lineNet,
      configuredTaxRate: getLineTaxRate(item.sourceType, taxConfig),
    };
  });

  const invoiceDiscount = roundMoney(data.invoiceDiscountAmount || 0);
  const totalOrderDiscounts = roundMoney(invoiceDiscount.plus(standaloneDiscountLinesTotal));
  if (totalOrderDiscounts.gt(netBeforeOrderDiscounts)) {
    throw Errors.unprocessable(
      'Combined discounts (invoice discount + discount line items) cannot exceed total billable amount',
      'INVALID_DISCOUNT'
    );
  }

  // Keep subtotal + additionalChargesTotal - discountAmount === taxableAmount strictly true
  const discountAmount = roundMoney(invoiceDiscount.plus(lineDiscountsTotal));
  const taxableAmount = roundMoney(subtotal.plus(additionalChargesTotal).minus(discountAmount));

  const isTaxOverridden = data.overrideTaxRate !== undefined;
  if (isTaxOverridden && req.user?.role !== ROLES.SUPER_ADMIN) {
    throw Errors.forbidden(
      'Only SUPER_ADMIN may override the configured tax rate on an invoice',
      'TAX_OVERRIDE_FORBIDDEN'
    );
  }

  const anyPositiveConfiguredTax = computedItems.some(
    (it) => it.sourceType !== 'DISCOUNT' && it.configuredTaxRate.gt(ZERO)
  );
  const taxWaived = data.applyTax === false && anyPositiveConfiguredTax;
  if (taxWaived && req.user?.role !== ROLES.SUPER_ADMIN) {
    throw Errors.forbidden(
      'Only SUPER_ADMIN may disable configured GST on an invoice',
      'TAX_OVERRIDE_FORBIDDEN'
    );
  }

  // Allocate order-level discounts proportionally across positive non-discount lines for per-line GST
  const positiveLines = computedItems.filter((it) => it.sourceType !== 'DISCOUNT' && it.lineNet.gt(ZERO));
  let allocatedDiscount = ZERO;
  const lineTaxBreakdown = [];
  let taxAmount = ZERO;

  for (let idx = 0; idx < positiveLines.length; idx += 1) {
    const line = positiveLines[idx];
    let share = ZERO;
    if (totalOrderDiscounts.gt(ZERO) && netBeforeOrderDiscounts.gt(ZERO)) {
      if (idx === positiveLines.length - 1) {
        share = roundMoney(totalOrderDiscounts.minus(allocatedDiscount));
      } else {
        share = roundMoney(totalOrderDiscounts.mul(line.lineNet).div(netBeforeOrderDiscounts));
      }
      if (share.gt(line.lineNet)) share = line.lineNet;
      if (share.lt(ZERO)) share = ZERO;
      allocatedDiscount = allocatedDiscount.plus(share);
    }
    const lineTaxable = roundMoney(line.lineNet.minus(share));
    const appliedLineRate = isTaxOverridden
      ? roundPercent(data.overrideTaxRate)
      : data.applyTax === false
      ? ZERO
      : line.configuredTaxRate;
    const lineTax = roundMoney(lineTaxable.mul(appliedLineRate).div(HUNDRED));
    taxAmount = taxAmount.plus(lineTax);
    lineTaxBreakdown.push({
      sourceType: line.sourceType,
      serviceName: line.serviceName,
      taxableAmount: moneyNum(lineTaxable),
      taxRatePercent: Number(appliedLineRate.toString()),
      taxAmount: moneyNum(lineTax),
    });
  }

  taxAmount = roundMoney(taxAmount);
  const totalAmount = roundMoney(taxableAmount.plus(taxAmount));

  const uniqueRates = [...new Set(lineTaxBreakdown.map((b) => b.taxRatePercent))];
  const effectiveRate = isTaxOverridden
    ? roundPercent(data.overrideTaxRate)
    : data.applyTax === false
    ? ZERO
    : uniqueRates.length === 1
    ? roundPercent(uniqueRates[0])
    : taxableAmount.gt(ZERO)
    ? roundPercent(taxAmount.mul(HUNDRED).div(taxableAmount))
    : ZERO;

  const isTaxExemptApplied =
    taxAmount.isZero() &&
    Boolean(taxConfig.defaultExemptEligibleAgriHire) &&
    !isTaxOverridden &&
    !taxWaived;

  const uniqueWorkCount = sourceLookupCandidates.length;
  const billingType = data.billingType || (uniqueWorkCount > 1 ? 'CONSOLIDATED' : 'INDIVIDUAL');

  const issuedAt = data.issuedAt ? new Date(data.issuedAt) : new Date();
  const defaultDueDays = Number(seasonConfig.defaultCreditDueDays ?? 30);
  const dueDate = data.dueDate
    ? new Date(data.dueDate)
    : new Date(issuedAt.getTime() + defaultDueDays * 24 * 60 * 60 * 1000);
  const expectedMandiDate = data.expectedMandiDate ? new Date(data.expectedMandiDate) : null;
  const initialStatus = computeInvoiceStatus({ totalAmount, paidAmount: ZERO });

  try {
    const created = await prisma.$transaction(async (tx) => {
      // Serialize concurrent creation for the same source keys (sorted to prevent deadlocks)
      const lockKeys = [
        ...new Set(
          sourceLookupCandidates.flatMap((src) =>
            src.aliases.map((alias) => `INV_SRC:${src.sourceType}:${alias}`)
          )
        ),
      ].sort();
      for (const lockKey of lockKeys) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      }

      if (data.idempotencyKey) {
        const dup = await tx.invoice.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
        if (dup) {
          throw Errors.conflict(
            `Duplicate invoice request. Invoice ${dup.invoiceNumber} already exists for this idempotency key.`,
            'DUPLICATE_INVOICE_REQUEST',
            { existingInvoiceId: dup.id, invoiceNumber: dup.invoiceNumber }
          );
        }
      }

      // Duplicate active billing check INSIDE transaction under advisory lock
      if (sourceLookupCandidates.length > 0) {
        const orClauses = sourceLookupCandidates.flatMap((src) =>
          src.aliases.map((alias) => ({ sourceType: src.sourceType, sourceId: alias }))
        );
        const existingItems = await tx.invoiceItem.findMany({
          where: { isActiveBilling: true, OR: orClauses },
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
          status: initialStatus,
          subtotal: roundMoney(subtotal),
          additionalChargesTotal: roundMoney(additionalChargesTotal),
          discountAmount,
          taxableAmount,
          taxRate: effectiveRate,
          taxAmount,
          totalAmount,
          paidAmount: ZERO,
          outstandingAmount: totalAmount,
          isTaxExemptApplied,
          taxRuleSnapshot: {
            ...taxConfig,
            appliedRatePercent: Number(effectiveRate.toString()),
            taxOverridden: isTaxOverridden || taxWaived,
            taxWaived,
            taxOverriddenBy: isTaxOverridden || taxWaived ? req.user.email : null,
            lineTaxBreakdown,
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

      // Authoritative ledger debit (avoid writing 0.00 INVOICE_DEBIT)
      if (totalAmount.gt(ZERO)) {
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
      }

      // Security deposit is strictly a LIABILITY, never revenue, and also tracked in DepositLedgerEntry
      const depositAmt = roundMoney(data.securityDepositCollected || 0);
      if (depositAmt.gt(ZERO)) {
        await tx.depositLedgerEntry.create({
          data: {
            settlementNumber: generateBusinessCode('DEP'),
            toolRentalId: `INV_DEP:${invoice.id}`,
            farmerId: invoice.farmerId,
            farmerNameSnapshot: invoice.farmerNameSnapshot,
            villageNameSnapshot: invoice.villageNameSnapshot,
            depositCollected: depositAmt,
            status: 'HELD',
            linkedInvoiceId: invoice.id,
            notes: `Refundable security deposit collected with invoice ${invoice.invoiceNumber}`,
            idempotencyKey: `INV_DEP:${invoice.id}`,
          },
        });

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
          taxOverridden: isTaxOverridden || taxWaived,
          taxWaived,
          taxOverriddenBy: isTaxOverridden || taxWaived ? req.user.email : null,
          itemCount: invoice.items.length,
          securityDepositRecordedAsLiability: depositAmt.toString(),
        },
        tx,
      });

      return invoice;
    });

    return created;
  } catch (err) {
    if (isUniqueViolation(err)) {
      const target = getUniqueTargetString(err);
      if (target.includes('idempotency')) {
        throw Errors.conflict('Duplicate invoice request for this idempotency key.', 'DUPLICATE_INVOICE_REQUEST');
      }
      if (target.includes('source') || target.includes('invoice_items')) {
        throw Errors.conflict('One or more work items are already billed on an active invoice.', 'DUPLICATE_INVOICE_SOURCE');
      }
      throw Errors.conflict('Duplicate invoice record constraint violation.', 'DUPLICATE_INVOICE_RECORD');
    }
    throw err;
  }
}

export async function listInvoices(query = {}) {
  const { page, limit, skip } = parsePagination(query);
  const where = {};

  if (query.status) {
    if (!INVOICE_STATUSES.includes(query.status)) {
      throw Errors.badRequest(`Invalid invoice status filter: ${query.status}`, 'INVALID_FILTER');
    }
    where.status = query.status;
  }
  if (query.billingType) {
    if (!INVOICE_BILLING_TYPES.includes(query.billingType)) {
      throw Errors.badRequest(`Invalid billingType filter: ${query.billingType}`, 'INVALID_FILTER');
    }
    where.billingType = query.billingType;
  }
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
  const issuedAtFilter = buildIstDateRangeFilter(query.startDate, query.endDate);
  if (issuedAtFilter) where.issuedAt = issuedAtFilter;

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
  if (adjAmount.lte(ZERO)) {
    throw Errors.unprocessable('Adjustment amount must be at least 0.01', 'INVALID_ADJUSTMENT_AMOUNT');
  }
  const signedAmount = data.direction === 'CREDIT' ? adjAmount.negated() : adjAmount;

  try {
    return await prisma.$transaction(async (tx) => {
      // Lock original invoice row to prevent concurrent adjustment/cancellation races
      await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${id}::uuid FOR UPDATE`;

      if (data.idempotencyKey) {
        const dup = await tx.invoice.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
        if (dup) {
          throw Errors.conflict(
            `Duplicate adjustment request. Adjustment ${dup.invoiceNumber} already exists.`,
            'DUPLICATE_ADJUSTMENT_REQUEST'
          );
        }
      }

      const original = await tx.invoice.findUnique({ where: { id } });
      if (!original) throw Errors.notFound('Original invoice not found');
      if (original.billingType === 'ADJUSTMENT') {
        throw Errors.unprocessable(
          'Cannot adjust an adjustment note directly. Create an adjustment on the original invoice.',
          'ADJUSTMENT_NOT_ADJUSTABLE'
        );
      }
      if (original.status === 'DRAFT') {
        throw Errors.unprocessable('Cannot adjust a DRAFT invoice', 'INVOICE_IS_DRAFT');
      }
      if (original.status === 'CANCELLED') {
        throw Errors.unprocessable('Cannot adjust a cancelled invoice', 'INVOICE_CANCELLED');
      }

      const existingAdjustments = await tx.invoice.findMany({
        where: {
          originalInvoiceId: original.id,
          billingType: 'ADJUSTMENT',
          status: { not: 'CANCELLED' },
        },
        select: { totalAmount: true },
      });
      const netExistingAdjustments = sumDecimals(existingAdjustments.map((a) => roundMoney(a.totalAmount)));
      const currentNetTotal = roundMoney(original.totalAmount.plus(netExistingAdjustments));

      if (data.direction === 'CREDIT' && adjAmount.gt(currentNetTotal)) {
        throw Errors.unprocessable(
          `Credit adjustment (INR ${adjAmount.toFixed(2)}) exceeds remaining net invoice total (INR ${currentNetTotal.toFixed(2)})`,
          'ADJUSTMENT_TOO_LARGE'
        );
      }

      const newNetTotal = roundMoney(currentNetTotal.plus(signedAmount));
      let unallocatedCredit = ZERO;
      let updatedOriginal = original;

      if (data.applyToOriginalBalance) {
        const rawNextOutstanding = roundMoney(newNetTotal.minus(roundMoney(original.paidAmount)));
        if (rawNextOutstanding.lt(ZERO)) {
          unallocatedCredit = rawNextOutstanding.abs();
        }
        const clampedOutstanding = rawNextOutstanding.lt(ZERO) ? ZERO : rawNextOutstanding;
        const nextStatus = computeInvoiceStatus({
          totalAmount: newNetTotal,
          paidAmount: original.paidAmount,
          currentStatus: original.status,
        });

        // CRITICAL: Never mutate original.totalAmount so sum(original.totalAmount + adjustments.totalAmount) stays exact!
        updatedOriginal = await tx.invoice.update({
          where: { id: original.id },
          data: {
            outstandingAmount: clampedOutstanding,
            status: nextStatus,
          },
        });
      }

      const overpaymentNote = unallocatedCredit.gt(ZERO)
        ? ` [Overpayment credit on khata: INR ${unallocatedCredit.toFixed(2)}]`
        : '';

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
          notes: `${data.direction} adjustment for ${original.invoiceNumber}: ${data.reason}${overpaymentNote}`,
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
                metadata: unallocatedCredit.gt(ZERO)
                  ? { unallocatedCredit: unallocatedCredit.toFixed(2), applyToOriginalBalance: Boolean(data.applyToOriginalBalance) }
                  : { applyToOriginalBalance: Boolean(data.applyToOriginalBalance) },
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
          description: `${data.direction} adjustment against ${original.invoiceNumber}: ${data.reason}${overpaymentNote}`,
          metadata: unallocatedCredit.gt(ZERO)
            ? { originalInvoiceId: original.id, unallocatedCredit: unallocatedCredit.toFixed(2), applyToOriginalBalance: Boolean(data.applyToOriginalBalance) }
            : { originalInvoiceId: original.id, applyToOriginalBalance: Boolean(data.applyToOriginalBalance) },
          idempotencyKey: `INV_ADJ:${adjustmentInvoice.id}`,
          createdById: req.user.id,
        },
      });

      await recordAuditLog({
        req,
        action: 'INVOICE_ADJUSTED',
        entityType: 'Invoice',
        entityId: original.id,
        beforeData: {
          totalAmount: original.totalAmount.toString(),
          effectiveNetTotal: currentNetTotal.toString(),
          outstandingAmount: original.outstandingAmount.toString(),
          status: original.status,
        },
        afterData: {
          adjustmentNumber: adjustmentInvoice.invoiceNumber,
          direction: data.direction,
          amount: adjAmount.toString(),
          originalTotalAmountImmutable: updatedOriginal.totalAmount.toString(),
          effectiveNetTotal: newNetTotal.toString(),
          newOutstanding: updatedOriginal.outstandingAmount.toString(),
          unallocatedCredit: unallocatedCredit.toFixed(2),
          newStatus: updatedOriginal.status,
        },
        tx,
      });

      return {
        adjustment: adjustmentInvoice,
        originalInvoice: updatedOriginal,
        unallocatedCredit: moneyNum(unallocatedCredit),
      };
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw Errors.conflict('Duplicate adjustment request for this idempotency key.', 'DUPLICATE_ADJUSTMENT_REQUEST');
    }
    throw err;
  }
}

export async function cancelInvoice({ id, reason, req }) {
  return prisma.$transaction(async (tx) => {
    // Lock invoice row before checking allocations / paidAmount / adjustments / deposits
    await tx.$queryRaw`SELECT id FROM "invoices" WHERE id = ${id}::uuid FOR UPDATE`;

    const invoice = await tx.invoice.findUnique({
      where: { id },
      include: {
        allocations: { where: { status: 'ACTIVE' } },
        adjustments: { where: { status: { not: 'CANCELLED' } }, select: { id: true, invoiceNumber: true } },
      },
    });
    if (!invoice) throw Errors.notFound('Invoice not found');
    if (invoice.status === 'CANCELLED') {
      throw Errors.unprocessable('Invoice is already cancelled');
    }
    if (invoice.billingType === 'ADJUSTMENT') {
      throw Errors.unprocessable(
        'Adjustment notes cannot be cancelled directly. Issue a compensating adjustment on the original invoice.',
        'CANNOT_CANCEL_ADJUSTMENT'
      );
    }
    if (invoice.adjustments.length > 0) {
      throw Errors.conflict(
        `Cannot cancel invoice ${invoice.invoiceNumber} because active adjustments exist (${invoice.adjustments.map((a) => a.invoiceNumber).join(', ')}).`,
        'INVOICE_HAS_ADJUSTMENTS'
      );
    }
    if (invoice.allocations.length > 0 || roundMoney(invoice.paidAmount).gt(ZERO)) {
      throw Errors.conflict(
        'Cannot cancel an invoice with active payment allocations. Reverse payments first.',
        'INVOICE_HAS_PAYMENTS'
      );
    }

    // Check linked security deposit entries
    const linkedDeposits = await tx.depositLedgerEntry.findMany({
      where: {
        OR: [{ toolRentalId: `INV_DEP:${invoice.id}` }, { linkedInvoiceId: invoice.id }],
      },
    });
    for (const dep of linkedDeposits) {
      await tx.$queryRaw`SELECT id FROM "deposit_ledger_entries" WHERE id = ${dep.id}::uuid FOR UPDATE`;
      const lockedDep = await tx.depositLedgerEntry.findUnique({ where: { id: dep.id } });
      if (lockedDep && lockedDep.status !== 'HELD') {
        throw Errors.conflict(
          `Cannot cancel invoice ${invoice.invoiceNumber} because linked deposit ${lockedDep.settlementNumber} is in status ${lockedDep.status}.`,
          'INVOICE_HAS_DEPOSIT_SETTLEMENT'
        );
      }
    }

    const cancelledAt = new Date();
    for (const dep of linkedDeposits) {
      const amt = roundMoney(dep.depositCollected);
      await tx.depositLedgerEntry.update({
        where: { id: dep.id },
        data: {
          status: 'REFUNDED',
          depositRefundConfirmed: amt,
          refundMethod: 'REVERSAL',
          refundReference: `CANCEL:${invoice.invoiceNumber}`,
          refundedAt: cancelledAt,
          refundConfirmedById: req.user.id,
          notes: `${dep.notes ? `${dep.notes}; ` : ''}Deposit liability reversed on invoice cancellation: ${reason}`,
        },
      });
      if (amt.gt(ZERO)) {
        await tx.financialTransaction.create({
          data: {
            txnNumber: generateBusinessCode('TXN'),
            farmerId: invoice.farmerId,
            farmerNameSnapshot: invoice.farmerNameSnapshot,
            villageId: invoice.villageId,
            villageNameSnapshot: invoice.villageNameSnapshot,
            type: 'DEPOSIT_REFUND',
            direction: 'DEBIT',
            affectsRevenue: false,
            affectsCashFlow: true,
            affectsFarmerLedger: false,
            amount: amt,
            occurredAt: cancelledAt,
            referenceType: 'INVOICE_DEPOSIT_REVERSAL',
            referenceId: invoice.id,
            description: `Security deposit reversed on cancellation of ${invoice.invoiceNumber}: ${reason}`,
            idempotencyKey: `DEP_CANCEL:${dep.id}`,
            createdById: req.user.id,
          },
        });
      }
    }

    // Legacy invoices created before DepositLedgerEntry linkage: reverse orphan DEP_LIAB txn
    if (linkedDeposits.length === 0) {
      const legacyDep = await tx.financialTransaction.findUnique({
        where: { idempotencyKey: `DEP_LIAB:${invoice.id}` },
      });
      if (legacyDep && roundMoney(legacyDep.amount).gt(ZERO)) {
        await tx.financialTransaction.create({
          data: {
            txnNumber: generateBusinessCode('TXN'),
            farmerId: invoice.farmerId,
            farmerNameSnapshot: invoice.farmerNameSnapshot,
            villageId: invoice.villageId,
            villageNameSnapshot: invoice.villageNameSnapshot,
            type: 'DEPOSIT_REFUND',
            direction: 'DEBIT',
            affectsRevenue: false,
            affectsCashFlow: true,
            affectsFarmerLedger: false,
            amount: roundMoney(legacyDep.amount),
            occurredAt: cancelledAt,
            referenceType: 'INVOICE_DEPOSIT_REVERSAL',
            referenceId: invoice.id,
            description: `Security deposit reversed on cancellation of ${invoice.invoiceNumber}: ${reason}`,
            idempotencyKey: `DEP_CANCEL_INV:${invoice.id}`,
            createdById: req.user.id,
          },
        });
      }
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
        cancelledAt,
        cancellationReason: reason,
      },
    });

    if (roundMoney(invoice.totalAmount).gt(ZERO)) {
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
          occurredAt: cancelledAt,
          referenceType: 'INVOICE_CANCELLATION',
          referenceId: invoice.id,
          description: `Cancellation reversal of ${invoice.invoiceNumber}: ${reason}`,
          idempotencyKey: `INV_CANCEL:${invoice.id}`,
          createdById: req.user.id,
        },
      });
    }

    await recordAuditLog({
      req,
      action: 'INVOICE_CANCELLED',
      entityType: 'Invoice',
      entityId: id,
      beforeData: { status: invoice.status, totalAmount: invoice.totalAmount.toString() },
      afterData: { status: 'CANCELLED', reason, reversedDepositsCount: linkedDeposits.length },
      tx,
    });

    return updated;
  });
}
