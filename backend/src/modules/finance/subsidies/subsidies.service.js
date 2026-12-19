import { z } from 'zod';
import { prisma } from '../../../config/db.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, HUNDRED, roundMoney, roundPercent, toDecimal, moneyNum } from '../../../shared/decimal.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { getSettingValue } from '../../admin/admin.service.js';

export const createSubsidySchema = z.object({
  schemeName: z.string().trim().min(2).max(160),
  equipmentId: z.string().trim().optional().nullable(),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  equipmentNameSnapshot: z.string().trim().min(2).max(120),
  purchaseAmount: z.coerce.number().positive('Purchase amount must be positive'),
  eligiblePurchaseAmount: z.coerce.number().positive('Eligible amount must be positive'),
  subsidyPercentage: z.coerce.number().min(0).max(100).optional(),
  applicationDate: z.string().min(1),
  governmentRef: z.string().trim().max(120).optional().nullable(),
  remarks: z.string().trim().max(1000).optional().nullable(),
});

export const updateSubsidyStatusSchema = z.object({
  status: z.enum(['DRAFT', 'SUBMITTED', 'UNDER_VERIFICATION', 'APPROVED', 'RECEIVED', 'REJECTED']),
  governmentRef: z.string().trim().max(120).optional().nullable(),
  approvedAmount: z.coerce.number().min(0).optional().nullable(),
  approvalDate: z.string().optional().nullable(),
  receivedAmount: z.coerce.number().min(0).optional().nullable(),
  receivedDate: z.string().optional().nullable(),
  remarks: z.string().trim().max(1000).optional().nullable(),
});

const ALLOWED_TRANSITIONS = {
  DRAFT: ['SUBMITTED', 'REJECTED'],
  SUBMITTED: ['UNDER_VERIFICATION', 'APPROVED', 'REJECTED'],
  UNDER_VERIFICATION: ['APPROVED', 'REJECTED'],
  APPROVED: ['RECEIVED', 'REJECTED'],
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

  const claim = await prisma.subsidyClaim.create({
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
  });

  return claim;
}

export async function updateSubsidyStatus({ id, data, req }) {
  const existing = await prisma.subsidyClaim.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('Subsidy claim not found');

  if (data.status !== existing.status && !ALLOWED_TRANSITIONS[existing.status]?.includes(data.status)) {
    throw Errors.unprocessable(
      `Invalid subsidy lifecycle transition from ${existing.status} to ${data.status}`,
      'INVALID_STATE_TRANSITION'
    );
  }

  if (data.status === 'RECEIVED') {
    if (!data.receivedAmount || Number(data.receivedAmount) <= 0 || !data.receivedDate) {
      throw Errors.unprocessable(
        'receivedAmount (> 0) and receivedDate are required to mark a subsidy claim as RECEIVED',
        'RECEIPT_DETAILS_REQUIRED'
      );
    }
  }

  return prisma.$transaction(async (tx) => {
    let receiptTransactionId = existing.receiptTransactionId;

    if (data.status === 'RECEIVED' && !existing.receiptTransactionId) {
      const recAmt = roundMoney(data.receivedAmount);
      const txn = await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          equipmentId: existing.equipmentId,
          type: 'SUBSIDY_RECEIVED',
          direction: 'CREDIT',
          affectsRevenue: false,
          affectsCashFlow: true,
          affectsFarmerLedger: false,
          amount: recAmt,
          occurredAt: new Date(data.receivedDate),
          referenceType: 'SUBSIDY_CLAIM',
          referenceId: existing.id,
          description: `Government subsidy received for ${existing.claimNumber} (${existing.equipmentNameSnapshot})`,
          idempotencyKey: `SUB_REC:${existing.id}`,
          createdById: req.user.id,
        },
      });
      receiptTransactionId = txn.id;
    }

    const updated = await tx.subsidyClaim.update({
      where: { id },
      data: {
        status: data.status,
        governmentRef: data.governmentRef !== undefined ? data.governmentRef : existing.governmentRef,
        approvedAmount:
          data.approvedAmount !== undefined && data.approvedAmount !== null
            ? roundMoney(data.approvedAmount)
            : existing.approvedAmount,
        approvalDate: data.approvalDate ? new Date(data.approvalDate) : existing.approvalDate,
        receivedAmount:
          data.status === 'RECEIVED' ? roundMoney(data.receivedAmount) : existing.receivedAmount,
        receivedDate: data.status === 'RECEIVED' ? new Date(data.receivedDate) : existing.receivedDate,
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
      beforeData: { status: existing.status, receivedAmount: existing.receivedAmount.toString() },
      afterData: { status: updated.status, receivedAmount: updated.receivedAmount.toString() },
      tx,
    });

    return updated;
  });
}

export async function attachSupportingDocument({ id, file, req }) {
  const existing = await prisma.subsidyClaim.findUnique({ where: { id } });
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

  const updated = await prisma.subsidyClaim.update({
    where: { id },
    data: { supportingDocs: docs, updatedById: req.user.id },
  });

  await recordAuditLog({
    req,
    action: 'SUBSIDY_DOCUMENT_UPLOADED',
    entityType: 'SubsidyClaim',
    entityId: id,
    afterData: { originalName: file.originalname },
  });

  return updated;
}

export async function listSubsidyClaims() {
  const items = await prisma.subsidyClaim.findMany({ orderBy: { createdAt: 'desc' } });
  const summary = {
    totalClaims: items.length,
    expectedTotal: moneyNum(
      items
        .filter((c) => c.status !== 'REJECTED')
        .reduce((acc, c) => acc.plus(roundMoney(c.expectedSubsidyAmount)), ZERO)
    ),
    approvedTotal: moneyNum(
      items
        .filter((c) => ['APPROVED', 'RECEIVED'].includes(c.status) && c.approvedAmount)
        .reduce((acc, c) => acc.plus(roundMoney(c.approvedAmount)), ZERO)
    ),
    receivedTotal: moneyNum(
      items
        .filter((c) => c.status === 'RECEIVED')
        .reduce((acc, c) => acc.plus(roundMoney(c.receivedAmount)), ZERO)
    ),
  };
  return { items, summary };
}
