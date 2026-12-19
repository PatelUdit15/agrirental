import { z } from 'zod';
import { prisma } from '../../../config/db.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, HUNDRED, roundMoney, roundPercent, toDecimal, moneyNum } from '../../../shared/decimal.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { getSettingValue } from '../../admin/admin.service.js';
import { isoDateString, optionalIsoDateString } from '../../../shared/validators.js';
import {
  positiveMoney,
  optionalRate,
  optionalNullableNonNegativeMoney,
  istDateKey,
} from '../finance.validation.js';

export const SUBSIDY_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'UNDER_VERIFICATION',
  'UNDER_REVIEW',
  'APPROVED',
  'PARTIALLY_RECEIVED',
  'RECEIVED',
  'REJECTED',
];

export const createSubsidySchema = z.object({
  schemeName: z.string().trim().min(2).max(160),
  equipmentId: z.string().trim().optional().nullable(),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  equipmentNameSnapshot: z.string().trim().min(2).max(120),
  purchaseAmount: positiveMoney('Purchase amount'),
  eligiblePurchaseAmount: positiveMoney('Eligible purchase amount'),
  subsidyPercentage: optionalRate('Subsidy percentage', 100),
  applicationDate: isoDateString,
  governmentRef: z.string().trim().max(120).optional().nullable(),
  remarks: z.string().trim().max(1000).optional().nullable(),
});

export const updateSubsidyStatusSchema = z.object({
  status: z.enum(SUBSIDY_STATUSES),
  governmentRef: z.string().trim().max(120).optional().nullable(),
  approvedAmount: optionalNullableNonNegativeMoney('Approved amount'),
  approvalDate: optionalIsoDateString,
  receivedAmount: optionalNullableNonNegativeMoney('Received amount'),
  receivedDate: optionalIsoDateString,
  remarks: z.string().trim().max(1000).optional().nullable(),
});

export const listSubsidiesQuerySchema = z
  .object({
    status: z.enum(SUBSIDY_STATUSES).optional(),
  })
  .passthrough();

const ALLOWED_TRANSITIONS = {
  DRAFT: ['SUBMITTED', 'REJECTED'],
  SUBMITTED: ['UNDER_VERIFICATION', 'UNDER_REVIEW', 'APPROVED', 'REJECTED'],
  UNDER_VERIFICATION: ['UNDER_REVIEW', 'APPROVED', 'REJECTED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED'],
  APPROVED: ['PARTIALLY_RECEIVED', 'RECEIVED', 'REJECTED'],
  PARTIALLY_RECEIVED: ['PARTIALLY_RECEIVED', 'RECEIVED'],
  RECEIVED: [],
  REJECTED: ['DRAFT'],
};

export async function createSubsidyClaim({ data, req }) {
  const config = (await getSettingValue('subsidy_config', { defaultSubsidyPercentage: 40 })) || {};
  const pct = roundPercent(
    data.subsidyPercentage !== undefined ? data.subsidyPercentage : config.defaultSubsidyPercentage ?? 40
  );

  const purchaseAmount = roundMoney(data.purchaseAmount);
  const eligible = roundMoney(data.eligiblePurchaseAmount);
  if (eligible.gt(purchaseAmount)) {
    throw Errors.unprocessable('Eligible purchase amount cannot exceed total purchase amount', 'INVALID_ELIGIBLE_AMOUNT');
  }

  // Strictly expected subsidy — NEVER counted as received cash
  const expectedSubsidyAmount = roundMoney(eligible.mul(toDecimal(pct)).div(HUNDRED));

  return prisma.$transaction(async (tx) => {
    const claim = await tx.subsidyClaim.create({
      data: {
        claimNumber: generateBusinessCode('SUB'),
        schemeName: data.schemeName,
        equipmentId: data.equipmentId || null,
        equipmentCodeSnapshot: data.equipmentCodeSnapshot || null,
        equipmentNameSnapshot: data.equipmentNameSnapshot,
        purchaseAmount,
        eligiblePurchaseAmount: eligible,
        subsidyPercentage: pct,
        expectedSubsidyAmount,
        applicationDate: new Date(data.applicationDate),
        status: 'DRAFT',
        governmentRef: data.governmentRef || null,
        supportingDocs: [],
        remarks: data.remarks || null,
        createdById: req.user.id,
        updatedById: req.user.id,
      },
    });

    await recordAuditLog({
      req,
      action: 'SUBSIDY_CLAIM_CREATED',
      entityType: 'SubsidyClaim',
      entityId: claim.id,
      afterData: {
        claimNumber: claim.claimNumber,
        subsidyPercentage: pct.toString(),
        expectedSubsidyAmount: expectedSubsidyAmount.toString(),
        status: claim.status,
      },
      tx,
    });

    return claim;
  });
}

export async function updateSubsidyStatus({ id, data, req }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "subsidy_claims" WHERE id = ${id}::uuid FOR UPDATE`;
    const existing = await tx.subsidyClaim.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound('Subsidy claim not found');

    // Enforce ALLOWED_TRANSITIONS strictly, blocking same-status bypass on terminal states
    if (['RECEIVED', 'REJECTED'].includes(existing.status) && data.status === existing.status) {
      throw Errors.conflict(
        `Subsidy claim is already ${existing.status} and cannot be modified via same-status update`,
        'INVALID_STATE_TRANSITION'
      );
    }
    if (data.status !== existing.status && !ALLOWED_TRANSITIONS[existing.status]?.includes(data.status)) {
      throw Errors.unprocessable(
        `Invalid subsidy lifecycle transition from ${existing.status} to ${data.status}`,
        'INVALID_STATE_TRANSITION'
      );
    }

    // Lock approvedAmount once claim is approved (cannot mutate approvedAmount on APPROVED same-status or later)
    const isTryingToSetApproved = data.approvedAmount !== undefined && data.approvedAmount !== null;
    if (isTryingToSetApproved) {
      if (existing.status === 'APPROVED' || existing.status === 'PARTIALLY_RECEIVED' || existing.status === 'RECEIVED') {
        const currentApp = existing.approvedAmount !== null ? roundMoney(existing.approvedAmount) : null;
        if (!currentApp || !roundMoney(data.approvedAmount).eq(currentApp)) {
          throw Errors.unprocessable(
            `approvedAmount cannot be modified once subsidy claim is ${existing.status}`,
            'APPROVED_AMOUNT_LOCKED'
          );
        }
      }
      if (roundMoney(data.approvedAmount).lte(ZERO)) {
        throw Errors.unprocessable('Approved subsidy amount must be greater than zero', 'INVALID_APPROVED_AMOUNT');
      }
      if (roundMoney(data.approvedAmount).gt(roundMoney(existing.eligiblePurchaseAmount))) {
        throw Errors.unprocessable(
          'Approved subsidy amount cannot exceed eligible purchase amount',
          'INVALID_APPROVED_AMOUNT'
        );
      }
    }

    // Date validation against applicationDate (comparing IST calendar days to avoid same-day timezone mismatches)
    const appDateKey = istDateKey(existing.applicationDate);
    if (data.approvalDate && istDateKey(data.approvalDate) < appDateKey) {
      throw Errors.unprocessable(
        'approvalDate cannot be earlier than applicationDate',
        'INVALID_SUBSIDY_DATES'
      );
    }
    if (data.receivedDate && istDateKey(data.receivedDate) < appDateKey) {
      throw Errors.unprocessable(
        'receivedDate cannot be earlier than applicationDate',
        'INVALID_SUBSIDY_DATES'
      );
    }

    let receiptTransactionId = existing.receiptTransactionId;
    const isReceiving = data.status === 'RECEIVED' || data.status === 'PARTIALLY_RECEIVED';

    if (isReceiving) {
      // Require approvedAmount before recording receipts
      const capAmount = existing.approvedAmount !== null ? roundMoney(existing.approvedAmount) : null;
      if (!capAmount || capAmount.lte(ZERO)) {
        throw Errors.unprocessable(
          'An approvedAmount (> 0) must be set before marking a subsidy as PARTIALLY_RECEIVED or RECEIVED',
          'APPROVED_AMOUNT_REQUIRED'
        );
      }

      if (data.receivedAmount === undefined || data.receivedAmount === null || !data.receivedDate) {
        throw Errors.unprocessable(
          `receivedAmount (> 0) and receivedDate are required to mark a subsidy claim as ${data.status}`,
          'RECEIPT_DETAILS_REQUIRED'
        );
      }

      const recAmt = roundMoney(data.receivedAmount);
      if (recAmt.lte(ZERO)) {
        throw Errors.unprocessable(
          'receivedAmount must be at least 0.01',
          'INVALID_RECEIVED_AMOUNT'
        );
      }

      const priorReceived = roundMoney(existing.receivedAmount);
      if (recAmt.lt(priorReceived)) {
        throw Errors.unprocessable(
          `Cumulative receivedAmount (${recAmt.toFixed(2)}) cannot be less than already received (${priorReceived.toFixed(2)})`,
          'INVALID_RECEIVED_AMOUNT'
        );
      }

      if (recAmt.gt(capAmount)) {
        throw Errors.unprocessable(
          `Received subsidy amount (${recAmt.toFixed(2)}) cannot exceed approved amount (${capAmount.toFixed(2)})`,
          'INVALID_RECEIVED_AMOUNT'
        );
      }

      const txnAmount = roundMoney(recAmt.minus(priorReceived));
      if (txnAmount.gt(ZERO)) {
        const priorTranches = await tx.financialTransaction.count({
          where: { referenceType: 'SUBSIDY_CLAIM', referenceId: existing.id },
        });
        const txn = await tx.financialTransaction.create({
          data: {
            txnNumber: generateBusinessCode('TXN'),
            equipmentId: existing.equipmentId,
            type: 'SUBSIDY_RECEIVED',
            direction: 'CREDIT',
            affectsRevenue: false,
            affectsCashFlow: true,
            affectsFarmerLedger: false,
            amount: txnAmount,
            occurredAt: new Date(data.receivedDate),
            referenceType: 'SUBSIDY_CLAIM',
            referenceId: existing.id,
            description: `Government subsidy ${data.status === 'PARTIALLY_RECEIVED' ? 'tranche' : 'receipt'} #${priorTranches + 1} for ${existing.claimNumber} (${existing.equipmentNameSnapshot})`,
            idempotencyKey: `SUB_REC:${existing.id}:T${priorTranches + 1}:${recAmt.toFixed(2)}`,
            createdById: req.user.id,
          },
        });
        receiptTransactionId = txn.id;
      }
    }

    const isRejecting = data.status === 'REJECTED';
    const nextApprovedAmount = isRejecting
      ? null
      : isTryingToSetApproved
      ? roundMoney(data.approvedAmount)
      : existing.approvedAmount;
    const nextApprovalDate = isRejecting
      ? null
      : data.approvalDate
      ? new Date(data.approvalDate)
      : existing.approvalDate;

    const updated = await tx.subsidyClaim.update({
      where: { id },
      data: {
        status: data.status,
        governmentRef: data.governmentRef !== undefined ? data.governmentRef : existing.governmentRef,
        approvedAmount: nextApprovedAmount,
        approvalDate: nextApprovalDate,
        receivedAmount: isReceiving ? roundMoney(data.receivedAmount) : existing.receivedAmount,
        receivedDate: isReceiving ? new Date(data.receivedDate) : existing.receivedDate,
        remarks: data.remarks !== undefined ? data.remarks : existing.remarks,
        receiptTransactionId,
        updatedById: req.user.id,
      },
    });

    await recordAuditLog({
      req,
      action: 'SUBSIDY_STATUS_UPDATED',
      entityType: 'SubsidyClaim',
      entityId: id,
      beforeData: {
        status: existing.status,
        approvedAmount: existing.approvedAmount ? existing.approvedAmount.toString() : null,
        approvalDate: existing.approvalDate ? existing.approvalDate.toISOString() : null,
        governmentRef: existing.governmentRef,
        receivedAmount: existing.receivedAmount.toString(),
      },
      afterData: {
        status: updated.status,
        approvedAmount: updated.approvedAmount ? updated.approvedAmount.toString() : null,
        approvalDate: updated.approvalDate ? updated.approvalDate.toISOString() : null,
        governmentRef: updated.governmentRef,
        receivedAmount: updated.receivedAmount.toString(),
      },
      tx,
    });

    return updated;
  });
}

export async function attachSupportingDocument({ id, file, req }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "subsidy_claims" WHERE id = ${id}::uuid FOR UPDATE`;
    const existing = await tx.subsidyClaim.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound('Subsidy claim not found');

    const docs = Array.isArray(existing.supportingDocs) ? [...existing.supportingDocs] : [];
    docs.push({
      originalName: file.originalname,
      storedName: file.filename,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      uploadedAt: new Date().toISOString(),
      uploadedBy: req.user.email,
    });

    const updated = await tx.subsidyClaim.update({
      where: { id },
      data: { supportingDocs: docs, updatedById: req.user.id },
    });

    await recordAuditLog({
      req,
      action: 'SUBSIDY_DOCUMENT_UPLOADED',
      entityType: 'SubsidyClaim',
      entityId: id,
      afterData: { originalName: file.originalname },
      tx,
    });

    return updated;
  });
}

export async function listSubsidyClaims(query = {}) {
  const where = {};
  if (query.status) {
    if (!SUBSIDY_STATUSES.includes(query.status)) {
      throw Errors.badRequest(`Invalid subsidy status filter: ${query.status}`, 'INVALID_FILTER');
    }
    where.status = query.status;
  }

  const rawItems = await prisma.subsidyClaim.findMany({ where, orderBy: { createdAt: 'desc' } });
  const items = rawItems.map((c) => {
    const target =
      c.approvedAmount !== null && c.approvedAmount !== undefined
        ? roundMoney(c.approvedAmount)
        : roundMoney(c.expectedSubsidyAmount);
    const pending = target.minus(roundMoney(c.receivedAmount));
    return {
      ...c,
      pendingAmount: c.status === 'REJECTED' ? 0 : moneyNum(pending.lt(ZERO) ? ZERO : pending),
    };
  });
  const summary = {
    totalClaims: items.length,
    expectedTotal: moneyNum(
      items
        .filter((c) => c.status !== 'REJECTED')
        .reduce((acc, c) => acc.plus(roundMoney(c.expectedSubsidyAmount)), ZERO)
    ),
    approvedTotal: moneyNum(
      items
        .filter((c) => ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED'].includes(c.status) && c.approvedAmount)
        .reduce((acc, c) => acc.plus(roundMoney(c.approvedAmount)), ZERO)
    ),
    receivedTotal: moneyNum(
      items
        .filter((c) => ['PARTIALLY_RECEIVED', 'RECEIVED'].includes(c.status))
        .reduce((acc, c) => acc.plus(roundMoney(c.receivedAmount)), ZERO)
    ),
    pendingTotal: moneyNum(
      items
        .filter((c) => c.status !== 'REJECTED')
        .reduce((acc, c) => acc.plus(c.pendingAmount), ZERO)
    ),
  };
  return { items, summary };
}
