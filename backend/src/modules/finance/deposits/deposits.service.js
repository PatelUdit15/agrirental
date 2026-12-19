import { z } from 'zod';
import { prisma } from '../../../config/db.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, roundMoney, moneyNum } from '../../../shared/decimal.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { optionalIsoDateString } from '../../../shared/validators.js';
import { listUpstreamToolRentals } from '../../integrations/upstreamAdapter.js';

export const collectDepositSchema = z.object({
  toolRentalId: z.string().trim().min(1),
  toolRentalCode: z.string().trim().max(80).optional().nullable(),
  rohitDepositId: z.string().trim().optional().nullable(),
  farmerId: z.string().trim().min(1),
  farmerNameSnapshot: z.string().trim().min(1).max(150),
  villageNameSnapshot: z.string().trim().max(120).optional().nullable(),
  equipmentId: z.string().trim().optional().nullable(),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  equipmentNameSnapshot: z.string().trim().max(120).optional().nullable(),
  depositCollected: z.coerce.number().positive('Security deposit must be greater than zero'),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const settleDepositSchema = z.object({
  toolRentalId: z.string().trim().min(1),
  toolRentalCode: z.string().trim().max(80).optional().nullable(),
  rohitDepositId: z.string().trim().optional().nullable(),
  farmerId: z.string().trim().min(1),
  farmerNameSnapshot: z.string().trim().min(1).max(150),
  villageNameSnapshot: z.string().trim().max(120).optional().nullable(),
  equipmentId: z.string().trim().optional().nullable(),
  equipmentCodeSnapshot: z.string().trim().max(60).optional().nullable(),
  equipmentNameSnapshot: z.string().trim().max(120).optional().nullable(),
  normalRentalCharge: z.coerce.number().min(0),
  lateRentalCharge: z.coerce.number().min(0).default(0),
  approvedDamageCharge: z.coerce.number().min(0).default(0),
  depositCollected: z.coerce.number().min(0),
  priorRentalPaid: z.coerce.number().min(0).default(0),
  createRentalInvoice: z.boolean().optional().default(true),
  notes: z.string().trim().max(1000).optional().nullable(),
  idempotencyKey: z.string().trim().max(120).optional().nullable(),
});

export const confirmRefundSchema = z.object({
  refundMethod: z.enum(['CASH', 'UPI', 'BANK_TRANSFER']),
  refundReference: z.string().trim().min(2, 'Financial refund reference is required').max(120),
  refundedAt: optionalIsoDateString,
  reason: z.string().trim().max(500).optional().nullable(),
});

/**
 * Records collection of a refundable portable tool security deposit as a LIABILITY (never revenue).
 */
export async function collectDeposit({ data, req }) {
  const amt = roundMoney(data.depositCollected);

  return prisma.$transaction(async (tx) => {
    const existing = await tx.depositLedgerEntry.findUnique({
      where: { toolRentalId: data.toolRentalId },
    });
    if (existing) {
      throw Errors.conflict(
        `Security deposit already recorded for tool rental ${data.toolRentalId} (${existing.settlementNumber}).`,
        'DUPLICATE_DEPOSIT_COLLECTION'
      );
    }

    const entry = await tx.depositLedgerEntry.create({
      data: {
        settlementNumber: generateBusinessCode('DEP'),
        toolRentalId: data.toolRentalId,
        toolRentalCode: data.toolRentalCode || null,
        rohitDepositId: data.rohitDepositId || null,
        farmerId: data.farmerId,
        farmerNameSnapshot: data.farmerNameSnapshot,
        villageNameSnapshot: data.villageNameSnapshot || null,
        equipmentId: data.equipmentId || null,
        equipmentCodeSnapshot: data.equipmentCodeSnapshot || null,
        equipmentNameSnapshot: data.equipmentNameSnapshot || null,
        depositCollected: amt,
        status: 'HELD',
        notes: data.notes || null,
      },
    });

    await tx.financialTransaction.create({
      data: {
        txnNumber: generateBusinessCode('TXN'),
        farmerId: entry.farmerId,
        farmerNameSnapshot: entry.farmerNameSnapshot,
        villageNameSnapshot: entry.villageNameSnapshot,
        equipmentId: entry.equipmentId,
        type: 'DEPOSIT_LIABILITY',
        direction: 'CREDIT',
        affectsRevenue: false, // STRICT: Security deposits are liabilities, NOT rental revenue!
        affectsCashFlow: true,
        affectsFarmerLedger: false,
        amount: amt,
        referenceType: 'DEPOSIT_COLLECTION',
        referenceId: entry.id,
        description: `Refundable security deposit liability collected for ${entry.toolRentalCode || entry.toolRentalId}`,
        idempotencyKey: `DEP_COLL:${entry.toolRentalId}`,
        createdById: req.user.id,
      },
    });

    await recordAuditLog({
      req,
      action: 'DEPOSIT_COLLECTED',
      entityType: 'DepositLedgerEntry',
      entityId: entry.id,
      afterData: {
        settlementNumber: entry.settlementNumber,
        toolRentalId: entry.toolRentalId,
        depositCollected: amt.toString(),
      },
      tx,
    });

    return entry;
  });
}

/**
 * Atomically settles a returned portable tool rental.
 * Exact mandatory sprayer scenario:
 *  - Normal rental: 600, Late: 900, Approved damage: 400 -> Total charges: 1,900
 *  - Deposit collected: 1,000
 *  - Deposit deduction: min(1000, 400) = 400  (DEPOSIT_DAMAGE_DEDUCTION — NOT double-counted!)
 *  - Deposit refund due: 1000 - 400 = 600     (Pending financial confirmation!)
 *  - Excess damage beyond deposit: max(0, 400 - 1000) = 0
 *  - Remaining rental payable: 600 + 900 + 0 - priorPaid(0) = 1,500
 */
export async function settleDeposit({ data, req }) {
  const normal = roundMoney(data.normalRentalCharge);
  const late = roundMoney(data.lateRentalCharge || 0);
  const damage = roundMoney(data.approvedDamageCharge || 0);
  const totalCharges = roundMoney(normal.plus(late).plus(damage));
  const priorPaid = roundMoney(data.priorRentalPaid || 0);

  return prisma.$transaction(async (tx) => {
    // Check idempotency key first
    if (data.idempotencyKey) {
      const dupKey = await tx.depositLedgerEntry.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
      if (dupKey && dupKey.status !== 'HELD') {
        throw Errors.conflict(
          `Duplicate deposit settlement prevented (${dupKey.settlementNumber}).`,
          'DUPLICATE_DEPOSIT_SETTLEMENT'
        );
      }
    }

    const existing = await tx.depositLedgerEntry.findUnique({
      where: { toolRentalId: data.toolRentalId },
    });

    if (existing) {
      await tx.$queryRaw`SELECT id FROM "deposit_ledger_entries" WHERE id = ${existing.id}::uuid FOR UPDATE`;
      const locked = await tx.depositLedgerEntry.findUnique({ where: { id: existing.id } });
      if (locked.status !== 'HELD') {
        throw Errors.conflict(
          `Tool rental ${data.toolRentalId} deposit is already settled (${locked.settlementNumber}, status: ${locked.status}).`,
          'DUPLICATE_DEPOSIT_SETTLEMENT'
        );
      }
    }

    const depositCollected = existing
      ? roundMoney(existing.depositCollected)
      : roundMoney(data.depositCollected);

    // Core accounting math (deduct ONLY approved damage from deposit; never double count!)
    const depositDeduction = damage.lte(depositCollected) ? damage : depositCollected;
    const depositRefundDue = roundMoney(depositCollected.minus(depositDeduction));
    const excessDamagePayable = roundMoney(damage.minus(depositDeduction));
    const grossPayableOutsideDeposit = roundMoney(normal.plus(late).plus(excessDamagePayable));
    const remainingRentalPayable = roundMoney(grossPayableOutsideDeposit.minus(priorPaid));
    const clampedRemaining = remainingRentalPayable.lt(ZERO) ? ZERO : remainingRentalPayable;

    const nextStatus = depositRefundDue.gt(ZERO) ? 'SETTLED_PENDING_REFUND' : 'FORFEITED';

    let entry;
    if (existing) {
      entry = await tx.depositLedgerEntry.update({
        where: { id: existing.id },
        data: {
          normalRentalCharge: normal,
          lateRentalCharge: late,
          approvedDamageCharge: damage,
          totalCharges,
          depositDeduction,
          depositRefundDue,
          excessDamagePayable,
          priorRentalPaid: priorPaid,
          remainingRentalPayable: clampedRemaining,
          status: nextStatus,
          settledAt: new Date(),
          settledById: req.user.id,
          notes: data.notes || existing.notes,
          idempotencyKey: data.idempotencyKey || existing.idempotencyKey,
        },
      });
    } else {
      entry = await tx.depositLedgerEntry.create({
        data: {
          settlementNumber: generateBusinessCode('DEP'),
          toolRentalId: data.toolRentalId,
          toolRentalCode: data.toolRentalCode || null,
          rohitDepositId: data.rohitDepositId || null,
          farmerId: data.farmerId,
          farmerNameSnapshot: data.farmerNameSnapshot,
          villageNameSnapshot: data.villageNameSnapshot || null,
          equipmentId: data.equipmentId || null,
          equipmentCodeSnapshot: data.equipmentCodeSnapshot || null,
          equipmentNameSnapshot: data.equipmentNameSnapshot || null,
          normalRentalCharge: normal,
          lateRentalCharge: late,
          approvedDamageCharge: damage,
          totalCharges,
          depositCollected,
          depositDeduction,
          depositRefundDue,
          excessDamagePayable,
          priorRentalPaid: priorPaid,
          remainingRentalPayable: clampedRemaining,
          status: nextStatus,
          settledAt: new Date(),
          settledById: req.user.id,
          notes: data.notes || null,
          idempotencyKey: data.idempotencyKey || null,
        },
      });

      // Record initial deposit liability if collection was not pre-logged
      if (depositCollected.gt(ZERO)) {
        await tx.financialTransaction.create({
          data: {
            txnNumber: generateBusinessCode('TXN'),
            farmerId: entry.farmerId,
            farmerNameSnapshot: entry.farmerNameSnapshot,
            villageNameSnapshot: entry.villageNameSnapshot,
            equipmentId: entry.equipmentId,
            type: 'DEPOSIT_LIABILITY',
            direction: 'CREDIT',
            affectsRevenue: false,
            affectsCashFlow: true,
            affectsFarmerLedger: false,
            amount: depositCollected,
            referenceType: 'DEPOSIT_COLLECTION',
            referenceId: entry.id,
            description: `Refundable deposit liability for ${entry.toolRentalCode || entry.toolRentalId}`,
            idempotencyKey: `DEP_COLL:${entry.toolRentalId}`,
            createdById: req.user.id,
          },
        });
      }
    }

    // Record damage deduction from deposit liability (affectsRevenue: false — NOT counted twice as rental revenue!)
    if (depositDeduction.gt(ZERO)) {
      await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          farmerId: entry.farmerId,
          farmerNameSnapshot: entry.farmerNameSnapshot,
          villageNameSnapshot: entry.villageNameSnapshot,
          equipmentId: entry.equipmentId,
          type: 'DEPOSIT_DAMAGE_DEDUCTION',
          direction: 'DEBIT',
          affectsRevenue: false,
          affectsCashFlow: false,
          affectsFarmerLedger: false,
          amount: depositDeduction,
          referenceType: 'DEPOSIT_SETTLEMENT',
          referenceId: entry.id,
          description: `Approved damage deduction from deposit liability for ${entry.toolRentalCode || entry.toolRentalId} (not double-counted)`,
          idempotencyKey: `DEP_DED:${entry.toolRentalId}`,
          createdById: req.user.id,
        },
      });
    }

    // Optional rental invoice for normal + late + excess damage beyond deposit (NEVER duplicates deducted damage!)
    let linkedInvoice = null;
    if (data.createRentalInvoice && grossPayableOutsideDeposit.gt(ZERO)) {
      const items = [];
      if (normal.gt(ZERO)) {
        items.push({
          sourceType: 'TOOL_RENTAL',
          sourceId: `${data.toolRentalId}`,
          isActiveBilling: true,
          serviceCode: 'SMALL_TOOLS',
          serviceName: `${data.equipmentNameSnapshot || 'Portable Tool'} — Normal Rental`,
          billingUnit: 'DAY',
          quantity: 1,
          unitRate: normal,
          lineTotal: normal,
          primaryEquipmentId: data.equipmentId || null,
          primaryEquipmentCode: data.equipmentCodeSnapshot || null,
          primaryEquipmentName: data.equipmentNameSnapshot || null,
          isVerifiedWork: true,
        });
      }
      if (late.gt(ZERO)) {
        items.push({
          sourceType: 'ADDITIONAL_CHARGE',
          sourceId: `${data.toolRentalId}:LATE`,
          isActiveBilling: true,
          serviceCode: 'SMALL_TOOLS_LATE',
          serviceName: `${data.equipmentNameSnapshot || 'Portable Tool'} — Late Return Charges`,
          billingUnit: 'DAY',
          quantity: 1,
          unitRate: late,
          lineTotal: late,
          primaryEquipmentId: data.equipmentId || null,
          primaryEquipmentCode: data.equipmentCodeSnapshot || null,
          primaryEquipmentName: data.equipmentNameSnapshot || null,
          isVerifiedWork: true,
        });
      }
      if (excessDamagePayable.gt(ZERO)) {
        items.push({
          sourceType: 'ADDITIONAL_CHARGE',
          sourceId: `${data.toolRentalId}:EXCESS_DAMAGE`,
          isActiveBilling: true,
          serviceCode: 'TOOL_EXCESS_DAMAGE',
          serviceName: `${data.equipmentNameSnapshot || 'Portable Tool'} — Excess Damage Beyond Deposit`,
          billingUnit: 'FIXED',
          quantity: 1,
          unitRate: excessDamagePayable,
          lineTotal: excessDamagePayable,
          primaryEquipmentId: data.equipmentId || null,
          primaryEquipmentCode: data.equipmentCodeSnapshot || null,
          primaryEquipmentName: data.equipmentNameSnapshot || null,
          isVerifiedWork: true,
        });
      }

      linkedInvoice = await tx.invoice.create({
        data: {
          invoiceNumber: generateBusinessCode('INV'),
          farmerId: entry.farmerId,
          farmerNameSnapshot: entry.farmerNameSnapshot,
          villageNameSnapshot: entry.villageNameSnapshot,
          billingType: 'INDIVIDUAL',
          status: priorPaid.gte(grossPayableOutsideDeposit) ? 'PAID' : priorPaid.gt(ZERO) ? 'PARTIALLY_PAID' : 'ISSUED',
          subtotal: normal,
          additionalChargesTotal: roundMoney(late.plus(excessDamagePayable)),
          discountAmount: ZERO,
          taxableAmount: grossPayableOutsideDeposit,
          taxRate: ZERO,
          taxAmount: ZERO,
          totalAmount: grossPayableOutsideDeposit,
          paidAmount: priorPaid.gt(grossPayableOutsideDeposit) ? grossPayableOutsideDeposit : priorPaid,
          outstandingAmount: clampedRemaining,
          notes: `Tool rental settlement ${entry.settlementNumber}. Deposit ₹${depositCollected.toFixed(2)} held separately; damage deduction ₹${depositDeduction.toFixed(2)} deducted from deposit (not double-counted).`,
          idempotencyKey: `TOOL_INV:${data.toolRentalId}`,
          createdById: req.user.id,
          approvedById: req.user.id,
          items: { create: items },
        },
      });

      await tx.financialTransaction.create({
        data: {
          txnNumber: generateBusinessCode('TXN'),
          farmerId: entry.farmerId,
          farmerNameSnapshot: entry.farmerNameSnapshot,
          villageNameSnapshot: entry.villageNameSnapshot,
          equipmentId: entry.equipmentId,
          type: 'INVOICE_DEBIT',
          direction: 'DEBIT',
          affectsRevenue: true,
          affectsCashFlow: false,
          affectsFarmerLedger: true,
          amount: grossPayableOutsideDeposit,
          referenceType: 'INVOICE',
          referenceId: linkedInvoice.id,
          description: `Tool rental invoice ${linkedInvoice.invoiceNumber} (normal + late + excess damage)`,
          idempotencyKey: `INV_DEBIT:${linkedInvoice.id}`,
          createdById: req.user.id,
        },
      });

      entry = await tx.depositLedgerEntry.update({
        where: { id: entry.id },
        data: { linkedInvoiceId: linkedInvoice.id },
      });
    }

    await recordAuditLog({
      req,
      action: 'DEPOSIT_SETTLED',
      entityType: 'DepositLedgerEntry',
      entityId: entry.id,
      afterData: {
        settlementNumber: entry.settlementNumber,
        toolRentalId: entry.toolRentalId,
        totalCharges: totalCharges.toString(),
        depositCollected: depositCollected.toString(),
        depositDeduction: depositDeduction.toString(),
        depositRefundDue: depositRefundDue.toString(),
        remainingRentalPayable: clampedRemaining.toString(),
        linkedInvoiceNumber: linkedInvoice?.invoiceNumber || null,
      },
      tx,
    });

    return { settlement: entry, linkedInvoice };
  });
}

/**
 * Confirms an actual financial refund of the remaining deposit balance.
 * Physical return and financial refund confirmation remain strictly separate!
 */
export async function confirmDepositRefund({ id, data, req }) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "deposit_ledger_entries" WHERE id = ${id}::uuid FOR UPDATE`;
    const entry = await tx.depositLedgerEntry.findUnique({ where: { id } });
    if (!entry) throw Errors.notFound('Deposit ledger entry not found');
    if (entry.status === 'REFUNDED') {
      throw Errors.conflict('Deposit refund has already been confirmed', 'DUPLICATE_DEPOSIT_REFUND');
    }
    if (entry.status !== 'SETTLED_PENDING_REFUND') {
      throw Errors.unprocessable(
        `Cannot confirm refund while deposit status is ${entry.status}. Settle the tool return first.`,
        'DEPOSIT_NOT_READY_FOR_REFUND'
      );
    }

    const refundAmt = roundMoney(entry.depositRefundDue);
    const refundedAt = data.refundedAt ? new Date(data.refundedAt) : new Date();

    const updated = await tx.depositLedgerEntry.update({
      where: { id },
      data: {
        status: 'REFUNDED',
        depositRefundConfirmed: refundAmt,
        refundMethod: data.refundMethod,
        refundReference: data.refundReference,
        refundedAt,
        refundConfirmedById: req.user.id,
      },
    });

    await tx.financialTransaction.create({
      data: {
        txnNumber: generateBusinessCode('TXN'),
        farmerId: entry.farmerId,
        farmerNameSnapshot: entry.farmerNameSnapshot,
        villageNameSnapshot: entry.villageNameSnapshot,
        equipmentId: entry.equipmentId,
        type: 'DEPOSIT_REFUND',
        direction: 'DEBIT',
        affectsRevenue: false,
        affectsCashFlow: true,
        affectsFarmerLedger: false,
        amount: refundAmt,
        occurredAt: refundedAt,
        referenceType: 'DEPOSIT_REFUND',
        referenceId: entry.id,
        description: `Refundable deposit balance refunded via ${data.refundMethod} (${data.refundReference})`,
        idempotencyKey: `DEP_REFUND:${entry.id}`,
        createdById: req.user.id,
      },
    });

    await recordAuditLog({
      req,
      action: 'DEPOSIT_REFUND_CONFIRMED',
      entityType: 'DepositLedgerEntry',
      entityId: id,
      reason: data.reason || `Refund confirmed via ${data.refundMethod} (${data.refundReference})`,
      beforeData: { status: entry.status, depositRefundConfirmed: '0.00' },
      afterData: { status: 'REFUNDED', depositRefundConfirmed: refundAmt.toString(), refundReference: data.refundReference },
      tx,
    });

    return updated;
  });
}

export async function listDeposits() {
  const [entries, upstreamRentals] = await Promise.all([
    prisma.depositLedgerEntry.findMany({ orderBy: { createdAt: 'desc' } }),
    listUpstreamToolRentals(),
  ]);

  const entryByRental = new Map(entries.map((e) => [e.toolRentalId, e]));
  const summary = {
    totalCollected: moneyNum(entries.reduce((a, e) => a.plus(roundMoney(e.depositCollected)), ZERO)),
    depositsHeld: moneyNum(
      entries
        .filter((e) => e.status === 'HELD' || e.status === 'SETTLED_PENDING_REFUND')
        .reduce((a, e) => a.plus(roundMoney(e.depositCollected).minus(roundMoney(e.depositDeduction)).minus(roundMoney(e.depositRefundConfirmed))), ZERO)
    ),
    pendingRefunds: moneyNum(
      entries
        .filter((e) => e.status === 'SETTLED_PENDING_REFUND')
        .reduce((a, e) => a.plus(roundMoney(e.depositRefundDue)), ZERO)
    ),
    totalDeducted: moneyNum(entries.reduce((a, e) => a.plus(roundMoney(e.depositDeduction)), ZERO)),
    totalRefunded: moneyNum(entries.reduce((a, e) => a.plus(roundMoney(e.depositRefundConfirmed)), ZERO)),
  };

  // Show un-settled upstream tool rentals from Rohit alongside Daksh's settled ledger entries
  const unsettledUpstream = upstreamRentals
    .filter((t) => !entryByRental.has(t.id))
    .map((t) => ({
      ...t,
      alreadySettled: false,
    }));

  return { items: entries, unsettledUpstream, summary };
}
