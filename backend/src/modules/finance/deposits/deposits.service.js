import { z } from 'zod';
import { prisma } from '../../../config/db.js';
import { Errors } from '../../../shared/AppError.js';
import { generateBusinessCode } from '../../../shared/codeGen.js';
import { ZERO, HUNDRED, roundMoney, roundPercent, moneyNum } from '../../../shared/decimal.js';
import { parsePagination, buildPaginationMeta } from '../../../shared/apiResponse.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { optionalIsoDateString } from '../../../shared/validators.js';
import { getSettingValue } from '../../admin/admin.service.js';
import { listUpstreamToolRentals } from '../../integrations/upstreamAdapter.js';
import {
  positiveMoney,
  nonNegativeMoney,
  isUuid,
  isUniqueViolation,
  getUniqueTargetString,
} from '../finance.validation.js';

export const DEPOSIT_SETTLEMENT_STATUSES = ['HELD', 'SETTLED_PENDING_REFUND', 'REFUNDED', 'FORFEITED'];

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
  depositCollected: positiveMoney('Security deposit'),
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
  normalRentalCharge: nonNegativeMoney('Normal rental charge'),
  lateRentalCharge: nonNegativeMoney('Late rental charge', 0),
  approvedDamageCharge: nonNegativeMoney('Approved damage charge', 0),
  depositCollected: nonNegativeMoney('Deposit collected'),
  priorRentalPaid: nonNegativeMoney('Prior rental paid', 0),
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

export const listDepositsQuerySchema = z
  .object({
    status: z.enum(DEPOSIT_SETTLEMENT_STATUSES).optional(),
  })
  .passthrough();

async function resolveCanonicalToolRental(toolRentalId, toolRentalCode = null) {
  const orClauses = [];
  if (isUuid(toolRentalId)) orClauses.push({ id: toolRentalId });
  orClauses.push({ rentalCode: toolRentalId });
  if (toolRentalCode && toolRentalCode !== toolRentalId) {
    orClauses.push({ rentalCode: toolRentalCode });
  }
  const rental = await prisma.toolRental.findFirst({
    where: { OR: orClauses },
    include: {
      equipment: { select: { id: true, equipmentCode: true, name: true } },
      deposit: { select: { id: true, amountCollected: true } },
    },
  });
  return rental;
}

/**
 * Records collection of a refundable portable tool security deposit as a LIABILITY (never revenue).
 */
export async function collectDeposit({ data, req }) {
  const amt = roundMoney(data.depositCollected);
  if (amt.lte(ZERO)) {
    throw Errors.unprocessable('Security deposit must be at least 0.01', 'INVALID_DEPOSIT_AMOUNT');
  }

  const rental = await resolveCanonicalToolRental(data.toolRentalId, data.toolRentalCode);
  const canonicalToolRentalId = rental?.id || data.toolRentalId;
  const toolRentalCode = data.toolRentalCode || rental?.rentalCode || null;
  if (rental && rental.farmerId && rental.farmerId !== data.farmerId) {
    throw Errors.unprocessable(
      `Tool rental ${rental.rentalCode} belongs to a different farmer`,
      'FARMER_MISMATCH'
    );
  }

  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`DEP:${canonicalToolRentalId}`}))`;
      const existing = await tx.depositLedgerEntry.findFirst({
        where: {
          OR: [
            { toolRentalId: canonicalToolRentalId },
            ...(toolRentalCode ? [{ toolRentalCode }] : []),
          ],
        },
      });
      if (existing) {
        throw Errors.conflict(
          `Security deposit already recorded for tool rental ${canonicalToolRentalId} (${existing.settlementNumber}).`,
          'DUPLICATE_DEPOSIT_COLLECTION'
        );
      }

      const entry = await tx.depositLedgerEntry.create({
        data: {
          settlementNumber: generateBusinessCode('DEP'),
          toolRentalId: canonicalToolRentalId,
          toolRentalCode,
          rohitDepositId: data.rohitDepositId || rental?.deposit?.id || null,
          farmerId: data.farmerId,
          farmerNameSnapshot: data.farmerNameSnapshot,
          villageNameSnapshot: data.villageNameSnapshot || rental?.farmerVillageSnapshot || null,
          equipmentId: data.equipmentId || rental?.equipment?.id || null,
          equipmentCodeSnapshot: data.equipmentCodeSnapshot || rental?.equipment?.equipmentCode || null,
          equipmentNameSnapshot: data.equipmentNameSnapshot || rental?.equipment?.name || null,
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
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw Errors.conflict(
        `Security deposit already recorded for tool rental ${canonicalToolRentalId}.`,
        'DUPLICATE_DEPOSIT_COLLECTION'
      );
    }
    throw err;
  }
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

  const [rental, taxConfig, seasonConfig] = await Promise.all([
    resolveCanonicalToolRental(data.toolRentalId, data.toolRentalCode),
    getSettingValue('tax_config', {
      smallToolsGstRate: 0,
      additionalChargesGstRate: 0,
      defaultExemptEligibleAgriHire: true,
    }),
    getSettingValue('season_config', { defaultCreditDueDays: 30 }),
  ]);

  const canonicalToolRentalId = rental?.id || data.toolRentalId;
  const toolRentalCode = data.toolRentalCode || rental?.rentalCode || null;
  if (rental && rental.farmerId && rental.farmerId !== data.farmerId) {
    throw Errors.unprocessable(
      `Tool rental ${rental.rentalCode} belongs to a different farmer`,
      'FARMER_MISMATCH'
    );
  }

  const aliases = [...new Set([data.toolRentalId, canonicalToolRentalId, toolRentalCode].filter(Boolean))];
  const toolsGstRate = roundPercent(taxConfig?.smallToolsGstRate ?? 0);
  const addChargeGstRate = roundPercent(taxConfig?.additionalChargesGstRate ?? 0);
  const defaultDueDays = Number(seasonConfig?.defaultCreditDueDays ?? 30);

  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`DEP:${canonicalToolRentalId}`}))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`INV_SRC:TOOL_RENTAL:${canonicalToolRentalId}`}))`;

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

      const existing = await tx.depositLedgerEntry.findFirst({
        where: {
          OR: [
            { toolRentalId: canonicalToolRentalId },
            ...(toolRentalCode ? [{ toolRentalCode }] : []),
          ],
        },
      });

      if (existing) {
        await tx.$queryRaw`SELECT id FROM "deposit_ledger_entries" WHERE id = ${existing.id}::uuid FOR UPDATE`;
        const locked = await tx.depositLedgerEntry.findUnique({ where: { id: existing.id } });
        if (locked.status !== 'HELD') {
          throw Errors.conflict(
            `Tool rental ${canonicalToolRentalId} deposit is already settled (${locked.settlementNumber}, status: ${locked.status}).`,
            'DUPLICATE_DEPOSIT_SETTLEMENT'
          );
        }
        if (locked.farmerId !== data.farmerId) {
          throw Errors.unprocessable(
            `Deposit ${locked.settlementNumber} belongs to a different farmer`,
            'FARMER_MISMATCH'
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
      const additionalChargesTotal = roundMoney(late.plus(excessDamagePayable));
      const grossPayableOutsideDeposit = roundMoney(normal.plus(additionalChargesTotal));

      const normalTax = roundMoney(normal.mul(toolsGstRate).div(HUNDRED));
      const additionalTax = roundMoney(additionalChargesTotal.mul(addChargeGstRate).div(HUNDRED));
      const taxAmount = data.createRentalInvoice ? roundMoney(normalTax.plus(additionalTax)) : ZERO;
      const totalInvoiceAmount = roundMoney(grossPayableOutsideDeposit.plus(taxAmount));

      if (priorPaid.gt(totalInvoiceAmount)) {
        throw Errors.unprocessable(
          `priorRentalPaid (${priorPaid.toFixed(2)}) cannot exceed total payable amount (${totalInvoiceAmount.toFixed(2)})`,
          'INVALID_PRIOR_PAYMENT'
        );
      }

      const remainingRentalPayable = roundMoney(totalInvoiceAmount.minus(priorPaid));

      // Status: avoid falsely marking zero-deposit zero-damage settlement as FORFEITED
      const nextStatus = depositRefundDue.gt(ZERO)
        ? 'SETTLED_PENDING_REFUND'
        : depositDeduction.gt(ZERO)
        ? 'FORFEITED'
        : 'REFUNDED';

      const settledAt = new Date();
      const effectiveFarmerName = data.farmerNameSnapshot || existing?.farmerNameSnapshot || rental?.farmerNameSnapshot;
      const effectiveVillage = data.villageNameSnapshot || existing?.villageNameSnapshot || rental?.farmerVillageSnapshot || null;
      const effectiveEquipId = data.equipmentId || existing?.equipmentId || rental?.equipment?.id || null;
      const effectiveEquipCode = data.equipmentCodeSnapshot || existing?.equipmentCodeSnapshot || rental?.equipment?.equipmentCode || null;
      const effectiveEquipName = data.equipmentNameSnapshot || existing?.equipmentNameSnapshot || rental?.equipment?.name || null;
      const effectiveRohitDepositId = data.rohitDepositId || existing?.rohitDepositId || rental?.deposit?.id || null;

      // Prevent double-billing if the tool rental was already billed on an active invoice
      if (data.createRentalInvoice && grossPayableOutsideDeposit.gt(ZERO)) {
        const alreadyBilled = await tx.invoiceItem.findFirst({
          where: {
            sourceType: 'TOOL_RENTAL',
            sourceId: { in: aliases },
            isActiveBilling: true,
          },
          include: { invoice: { select: { invoiceNumber: true } } },
        });
        if (alreadyBilled) {
          throw Errors.conflict(
            `Tool rental ${toolRentalCode || canonicalToolRentalId} is already billed on invoice ${alreadyBilled.invoice.invoiceNumber}.`,
            'DUPLICATE_INVOICE_SOURCE'
          );
        }
      }

      let entry;
      if (existing) {
        entry = await tx.depositLedgerEntry.update({
          where: { id: existing.id },
          data: {
            toolRentalCode: toolRentalCode || existing.toolRentalCode,
            rohitDepositId: effectiveRohitDepositId,
            villageNameSnapshot: effectiveVillage,
            equipmentId: effectiveEquipId,
            equipmentCodeSnapshot: effectiveEquipCode,
            equipmentNameSnapshot: effectiveEquipName,
            normalRentalCharge: normal,
            lateRentalCharge: late,
            approvedDamageCharge: damage,
            totalCharges,
            depositDeduction,
            depositRefundDue,
            depositRefundConfirmed: nextStatus === 'REFUNDED' ? ZERO : existing.depositRefundConfirmed,
            refundedAt: nextStatus === 'REFUNDED' ? settledAt : existing.refundedAt,
            excessDamagePayable,
            priorRentalPaid: priorPaid,
            remainingRentalPayable,
            status: nextStatus,
            settledAt,
            settledById: req.user.id,
            notes: data.notes || existing.notes,
            idempotencyKey: data.idempotencyKey || existing.idempotencyKey,
          },
        });
      } else {
        entry = await tx.depositLedgerEntry.create({
          data: {
            settlementNumber: generateBusinessCode('DEP'),
            toolRentalId: canonicalToolRentalId,
            toolRentalCode,
            rohitDepositId: effectiveRohitDepositId,
            farmerId: data.farmerId,
            farmerNameSnapshot: effectiveFarmerName,
            villageNameSnapshot: effectiveVillage,
            equipmentId: effectiveEquipId,
            equipmentCodeSnapshot: effectiveEquipCode,
            equipmentNameSnapshot: effectiveEquipName,
            normalRentalCharge: normal,
            lateRentalCharge: late,
            approvedDamageCharge: damage,
            totalCharges,
            depositCollected,
            depositDeduction,
            depositRefundDue,
            depositRefundConfirmed: ZERO,
            refundedAt: nextStatus === 'REFUNDED' ? settledAt : null,
            excessDamagePayable,
            priorRentalPaid: priorPaid,
            remainingRentalPayable,
            status: nextStatus,
            settledAt,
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
              occurredAt: settledAt,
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
            occurredAt: settledAt,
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
            sourceId: canonicalToolRentalId,
            isActiveBilling: true,
            serviceCode: 'SMALL_TOOLS',
            serviceName: `${effectiveEquipName || 'Portable Tool'} — Normal Rental`,
            billingUnit: 'DAY',
            quantity: 1,
            unitRate: normal,
            lineTotal: normal,
            primaryEquipmentId: effectiveEquipId,
            primaryEquipmentCode: effectiveEquipCode,
            primaryEquipmentName: effectiveEquipName,
            isVerifiedWork: true,
          });
        }
        if (late.gt(ZERO)) {
          items.push({
            sourceType: 'ADDITIONAL_CHARGE',
            sourceId: `${canonicalToolRentalId}:LATE`,
            isActiveBilling: true,
            serviceCode: 'SMALL_TOOLS_LATE',
            serviceName: `${effectiveEquipName || 'Portable Tool'} — Late Return Charges`,
            billingUnit: 'DAY',
            quantity: 1,
            unitRate: late,
            lineTotal: late,
            primaryEquipmentId: effectiveEquipId,
            primaryEquipmentCode: effectiveEquipCode,
            primaryEquipmentName: effectiveEquipName,
            isVerifiedWork: true,
          });
        }
        if (excessDamagePayable.gt(ZERO)) {
          items.push({
            sourceType: 'ADDITIONAL_CHARGE',
            sourceId: `${canonicalToolRentalId}:EXCESS_DAMAGE`,
            isActiveBilling: true,
            serviceCode: 'TOOL_EXCESS_DAMAGE',
            serviceName: `${effectiveEquipName || 'Portable Tool'} — Excess Damage Beyond Deposit`,
            billingUnit: 'FIXED',
            quantity: 1,
            unitRate: excessDamagePayable,
            lineTotal: excessDamagePayable,
            primaryEquipmentId: effectiveEquipId,
            primaryEquipmentCode: effectiveEquipCode,
            primaryEquipmentName: effectiveEquipName,
            isVerifiedWork: true,
          });
        }

        const effectiveRate = grossPayableOutsideDeposit.gt(ZERO)
          ? roundPercent(taxAmount.mul(HUNDRED).div(grossPayableOutsideDeposit))
          : ZERO;
        const dueDate = new Date(settledAt.getTime() + defaultDueDays * 24 * 60 * 60 * 1000);

        linkedInvoice = await tx.invoice.create({
          data: {
            invoiceNumber: generateBusinessCode('INV'),
            farmerId: entry.farmerId,
            farmerNameSnapshot: entry.farmerNameSnapshot,
            villageNameSnapshot: entry.villageNameSnapshot,
            billingType: 'INDIVIDUAL',
            status: priorPaid.gte(totalInvoiceAmount)
              ? 'PAID'
              : priorPaid.gt(ZERO)
              ? 'PARTIALLY_PAID'
              : 'ISSUED',
            subtotal: normal,
            additionalChargesTotal,
            discountAmount: ZERO,
            taxableAmount: grossPayableOutsideDeposit,
            taxRate: effectiveRate,
            taxAmount,
            totalAmount: totalInvoiceAmount,
            paidAmount: priorPaid,
            outstandingAmount: remainingRentalPayable,
            isTaxExemptApplied: taxAmount.isZero() && Boolean(taxConfig?.defaultExemptEligibleAgriHire),
            taxRuleSnapshot: {
              smallToolsGstRate: Number(toolsGstRate.toString()),
              additionalChargesGstRate: Number(addChargeGstRate.toString()),
              appliedRatePercent: Number(effectiveRate.toString()),
            },
            issuedAt: settledAt,
            dueDate,
            notes: `Tool rental settlement ${entry.settlementNumber}. Deposit ₹${depositCollected.toFixed(2)} held separately; damage deduction ₹${depositDeduction.toFixed(2)} deducted from deposit (not double-counted).`,
            idempotencyKey: `TOOL_INV:${canonicalToolRentalId}`,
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
            amount: totalInvoiceAmount,
            occurredAt: settledAt,
            dueDate,
            referenceType: 'INVOICE',
            referenceId: linkedInvoice.id,
            description: `Tool rental invoice ${linkedInvoice.invoiceNumber} (normal + late + excess damage)`,
            idempotencyKey: `INV_DEBIT:${linkedInvoice.id}`,
            createdById: req.user.id,
          },
        });

        // Record matching Payment + Allocation + PAYMENT_CREDIT so farmer khata matches linkedInvoice.outstandingAmount
        if (priorPaid.gt(ZERO)) {
          const priorPayment = await tx.payment.create({
            data: {
              paymentNumber: generateBusinessCode('PAY'),
              farmerId: entry.farmerId,
              farmerNameSnapshot: entry.farmerNameSnapshot,
              villageNameSnapshot: entry.villageNameSnapshot,
              method: 'CASH',
              status: 'CONFIRMED',
              amount: priorPaid,
              allocatedAmount: priorPaid,
              unallocatedAmount: ZERO,
              referenceNumber: `PRIOR:${entry.settlementNumber}`,
              isManualVerification: true,
              verifiedById: req.user.id,
              verifiedAt: settledAt,
              collectedById: req.user.id,
              collectedByName: req.user.name,
              collectedAt: settledAt,
              notes: `Prior rental payment applied during deposit settlement ${entry.settlementNumber}`,
              idempotencyKey: `TOOL_PRIOR_PAY:${canonicalToolRentalId}`,
            },
          });

          await tx.paymentAllocation.create({
            data: {
              paymentId: priorPayment.id,
              invoiceId: linkedInvoice.id,
              amount: priorPaid,
              status: 'ACTIVE',
              allocatedById: req.user.id,
              notes: `Applied during tool rental settlement ${entry.settlementNumber}`,
            },
          });

          await tx.financialTransaction.create({
            data: {
              txnNumber: generateBusinessCode('TXN'),
              farmerId: entry.farmerId,
              farmerNameSnapshot: entry.farmerNameSnapshot,
              villageNameSnapshot: entry.villageNameSnapshot,
              equipmentId: entry.equipmentId,
              type: 'PAYMENT_CREDIT',
              direction: 'CREDIT',
              affectsRevenue: false,
              affectsCashFlow: true,
              affectsFarmerLedger: true,
              amount: priorPaid,
              occurredAt: settledAt,
              referenceType: 'PAYMENT',
              referenceId: priorPayment.id,
              description: `Prior rental payment ${priorPayment.paymentNumber} applied to ${linkedInvoice.invoiceNumber}`,
              idempotencyKey: `PAY_CREDIT:${priorPayment.id}`,
              createdById: req.user.id,
            },
          });
        }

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
          priorRentalPaid: priorPaid.toString(),
          remainingRentalPayable: remainingRentalPayable.toString(),
          linkedInvoiceNumber: linkedInvoice?.invoiceNumber || null,
        },
        tx,
      });

      return { settlement: entry, linkedInvoice };
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const target = getUniqueTargetString(err);
      if (target.includes('invoice') || target.includes('source')) {
        throw Errors.conflict(
          `Tool rental ${toolRentalCode || canonicalToolRentalId} already has a linked invoice.`,
          'DUPLICATE_INVOICE_SOURCE'
        );
      }
      throw Errors.conflict(
        `Tool rental ${toolRentalCode || canonicalToolRentalId} deposit is already settled.`,
        'DUPLICATE_DEPOSIT_SETTLEMENT'
      );
    }
    throw err;
  }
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

export async function listDeposits(query = {}) {
  const { page, limit, skip } = parsePagination(query, 100, 500);
  const where = {};
  if (query.status) {
    if (!DEPOSIT_SETTLEMENT_STATUSES.includes(query.status)) {
      throw Errors.badRequest(`Invalid deposit status filter: ${query.status}`, 'INVALID_FILTER');
    }
    where.status = query.status;
  }
  if (query.farmerId) where.farmerId = query.farmerId;
  if (query.search) {
    where.OR = [
      { settlementNumber: { contains: query.search, mode: 'insensitive' } },
      { toolRentalId: { contains: query.search, mode: 'insensitive' } },
      { toolRentalCode: { contains: query.search, mode: 'insensitive' } },
      { farmerNameSnapshot: { contains: query.search, mode: 'insensitive' } },
    ];
  }

  const [allEntriesForSummary, entries, total, upstreamRentals] = await Promise.all([
    prisma.depositLedgerEntry.findMany({ where }),
    prisma.depositLedgerEntry.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.depositLedgerEntry.count({ where }),
    listUpstreamToolRentals(),
  ]);

  const knownRentalKeys = new Set();
  for (const e of allEntriesForSummary) {
    knownRentalKeys.add(e.toolRentalId);
    if (e.toolRentalCode) knownRentalKeys.add(e.toolRentalCode);
  }
  // Also include entries outside filter so unsettledUpstream is globally accurate
  if (Object.keys(where).length > 0) {
    const allKeys = await prisma.depositLedgerEntry.findMany({
      select: { toolRentalId: true, toolRentalCode: true },
    });
    for (const e of allKeys) {
      knownRentalKeys.add(e.toolRentalId);
      if (e.toolRentalCode) knownRentalKeys.add(e.toolRentalCode);
    }
  }

  const summary = {
    totalCollected: moneyNum(allEntriesForSummary.reduce((a, e) => a.plus(roundMoney(e.depositCollected)), ZERO)),
    depositsHeld: moneyNum(
      allEntriesForSummary
        .filter((e) => e.status === 'HELD' || e.status === 'SETTLED_PENDING_REFUND')
        .reduce(
          (a, e) =>
            a.plus(
              roundMoney(e.depositCollected)
                .minus(roundMoney(e.depositDeduction))
                .minus(roundMoney(e.depositRefundConfirmed))
            ),
          ZERO
        )
    ),
    pendingRefunds: moneyNum(
      allEntriesForSummary
        .filter((e) => e.status === 'SETTLED_PENDING_REFUND')
        .reduce((a, e) => a.plus(roundMoney(e.depositRefundDue)), ZERO)
    ),
    totalDeducted: moneyNum(allEntriesForSummary.reduce((a, e) => a.plus(roundMoney(e.depositDeduction)), ZERO)),
    totalRefunded: moneyNum(allEntriesForSummary.reduce((a, e) => a.plus(roundMoney(e.depositRefundConfirmed)), ZERO)),
  };

  // Show un-settled upstream tool rentals from Rohit alongside Daksh's settled ledger entries
  const unsettledUpstream = upstreamRentals
    .filter((t) => !knownRentalKeys.has(t.id) && !knownRentalKeys.has(t.rentalCode))
    .map((t) => ({
      ...t,
      alreadySettled: false,
    }));

  return {
    items: entries,
    unsettledUpstream,
    summary,
    pagination: buildPaginationMeta(page, limit, total),
  };
}
