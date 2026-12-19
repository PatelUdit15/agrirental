import { prisma } from '../../../config/db.js';
import { ZERO, roundMoney, moneyNum } from '../../../shared/decimal.js';
import {
  listUpstreamBillableJobs,
  listUpstreamToolRentals,
} from '../../integrations/upstreamAdapter.js';
import { istStartOfTodayUtc } from '../finance.validation.js';

/**
 * Live 12-point Financial Reconciliation Engine.
 * Reads authoritative source records across Daksh, Udit, Ritesh & Rohit.
 */
export async function getReconciliationReport() {
  const now = new Date();
  const todayStart = istStartOfTodayUtc(now);

  const [
    upstreamJobs,
    billedSourceItems,
    unallocatedPayments,
    pendingPayments,
    depositsHeldOrPendingRefund,
    upstreamToolRentals,
    existingDepositEntries,
    fuelLogs,
    maintenanceRecords,
    repairTasks,
    postedExpenses,
    approvedHours,
    payrollItems,
    overdueEmis,
    approvedSubsidiesAwaiting,
    failedEvents,
    failedEventsCount,
  ] = await Promise.all([
    listUpstreamBillableJobs(),
    prisma.invoiceItem.findMany({
      where: { sourceType: { in: ['JOB', 'TOOL_RENTAL'] }, isActiveBilling: true, sourceId: { not: null } },
      select: { sourceType: true, sourceId: true, invoice: { select: { invoiceNumber: true } } },
    }),
    prisma.payment.findMany({
      where: { status: 'CONFIRMED', unallocatedAmount: { gt: 0 } },
      select: { id: true, paymentNumber: true, farmerNameSnapshot: true, method: true, amount: true, unallocatedAmount: true, collectedAt: true },
    }),
    prisma.payment.findMany({
      where: { status: 'PENDING' },
      select: { id: true, paymentNumber: true, farmerNameSnapshot: true, method: true, amount: true, expectedMandiDate: true },
    }),
    prisma.depositLedgerEntry.findMany({
      where: { status: 'SETTLED_PENDING_REFUND' },
    }),
    listUpstreamToolRentals(),
    prisma.depositLedgerEntry.findMany({
      select: { toolRentalId: true, toolRentalCode: true, status: true },
    }),
    prisma.fuelLog.findMany({
      include: { equipment: { select: { equipmentCode: true, name: true } } },
      orderBy: { filledAt: 'desc' },
      take: 200,
    }),
    prisma.maintenanceRecord.findMany({
      include: { equipment: { select: { equipmentCode: true, name: true } } },
      orderBy: { completedAt: 'desc' },
      take: 200,
    }),
    prisma.repairTask.findMany({
      where: { status: { in: ['REPAIRED', 'CLOSED'] }, totalCost: { gt: 0 } },
      orderBy: { completedAt: 'desc' },
      take: 200,
    }),
    prisma.expense.findMany({
      where: { status: { notIn: ['VOIDED', 'REJECTED'] }, sourceRecordId: { not: null } },
      select: { sourceModule: true, sourceRecordId: true, expenseNumber: true },
    }),
    prisma.approvedWorkHours.findMany({
      where: { approvalStatus: 'APPROVED' },
      include: { job: { select: { jobNumber: true } } },
      orderBy: [{ approvedAt: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    }),
    prisma.payrollItem.findMany({
      where: {
        paymentStatus: { not: 'CANCELLED' },
        payroll: { status: { in: ['APPROVED', 'PAID'] } },
      },
      select: { operatorId: true, sourceJobRefs: true },
    }),
    prisma.eMIInstallment.findMany({
      where: { status: { in: ['PENDING', 'PARTIAL'] }, dueDate: { lt: todayStart } },
      include: { loan: { select: { loanNumber: true, equipmentNameSnapshot: true, lenderName: true } } },
      orderBy: { dueDate: 'asc' },
    }),
    prisma.subsidyClaim.findMany({
      where: { status: { in: ['APPROVED', 'PARTIALLY_RECEIVED'] } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.processedEvent.findMany({
      where: { status: 'FAILED' },
      orderBy: { createdAt: 'desc' },
      take: 50,
    }),
    prisma.processedEvent.count({
      where: { status: 'FAILED' },
    }),
  ]);

  // Canonicalization maps for JOB and TOOL_RENTAL ids/codes
  const jobAliasToCanonical = new Map();
  for (const j of upstreamJobs) {
    if (j.jobId) jobAliasToCanonical.set(j.jobId, j.jobId);
    if (j.jobNumber) jobAliasToCanonical.set(j.jobNumber, j.jobId);
  }
  const rentalAliasToCanonical = new Map();
  for (const t of upstreamToolRentals) {
    if (t.id) rentalAliasToCanonical.set(t.id, t.id);
    if (t.rentalCode) rentalAliasToCanonical.set(t.rentalCode, t.id);
  }

  // 1. Verified jobs without invoices (deduplicated by jobId)
  const billedJobSet = new Set();
  const sourceCounts = new Map();
  for (const item of billedSourceItems) {
    const canonical =
      item.sourceType === 'JOB'
        ? jobAliasToCanonical.get(item.sourceId) || item.sourceId
        : rentalAliasToCanonical.get(item.sourceId) || item.sourceId;

    if (item.sourceType === 'JOB') {
      billedJobSet.add(item.sourceId);
      billedJobSet.add(canonical);
    }

    const key = `${item.sourceType}:${canonical}`;
    sourceCounts.set(key, (sourceCounts.get(key) || 0) + 1);
  }

  const seenUnbilledJobs = new Set();
  const verifiedJobsWithoutInvoices = [];
  for (const j of upstreamJobs) {
    if (seenUnbilledJobs.has(j.jobId)) continue;
    const isVer = String(j.verificationStatus || '').toUpperCase() === 'VERIFIED';
    const isBilled = billedJobSet.has(j.jobId) || billedJobSet.has(j.jobNumber);
    if (isVer && !isBilled) {
      seenUnbilledJobs.add(j.jobId);
      verifiedJobsWithoutInvoices.push(j);
    }
  }

  // 2. Duplicate invoice source references check (JOB + TOOL_RENTAL, canonicalized)
  const duplicateInvoiceSources = Array.from(sourceCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([key, count]) => {
      const idx = key.indexOf(':');
      return {
        sourceType: key.slice(0, idx),
        sourceId: key.slice(idx + 1),
        count,
      };
    });

  // 3. Tool rentals awaiting financial deposit settlement (returned/lost rentals missing entry OR still HELD; excludes CHECKED_OUT)
  const depositEntryByKey = new Map();
  for (const d of existingDepositEntries) {
    depositEntryByKey.set(d.toolRentalId, d);
    if (d.toolRentalCode) depositEntryByKey.set(d.toolRentalCode, d);
  }
  const outstandingDepositSettlements = upstreamToolRentals.filter((t) => {
    const st = String(t.status || '').toUpperCase();
    if (!['RETURNED', 'LOST'].includes(st)) return false;
    const matched = depositEntryByKey.get(t.id) || depositEntryByKey.get(t.rentalCode);
    return !matched || matched.status === 'HELD';
  });

  // 4. Approved fuel logs without financial expenses (excludes PENDING/REJECTED/VOIDED/CORRECTED)
  const expKeySet = new Set(postedExpenses.map((e) => `${e.sourceModule}:${e.sourceRecordId}`));
  const fuelWithoutExpenses = fuelLogs
    .filter(
      (f) =>
        String(f.approvalStatus || '').toUpperCase() === 'APPROVED' &&
        !['VOIDED', 'CORRECTED'].includes(String(f.status || '').toUpperCase()) &&
        !expKeySet.has(`ROHIT_FUEL:${f.id}`) &&
        !expKeySet.has(`ROHIT_FUEL:${f.fuelLogCode}`)
    )
    .map((f) => ({
      id: f.id,
      fuelLogCode: f.fuelLogCode,
      equipmentId: f.equipmentId,
      equipmentCode: f.equipment?.equipmentCode || null,
      equipmentName: f.equipment?.name || null,
      litres: f.litres.toString(),
      unitPrice: f.unitPrice.toString(),
      totalCost: f.totalCost.toString(),
      filledAt: f.filledAt,
      approvalStatus: f.approvalStatus,
      status: f.status,
    }));

  // 5. Completed maintenance records AND completed repair tasks with cost > 0 without financial posting
  const unpostedMaint = maintenanceRecords
    .filter(
      (m) =>
        m.status === 'COMPLETED' &&
        roundMoney(m.totalCost || 0).gt(ZERO) &&
        !expKeySet.has(`ROHIT_MAINTENANCE:${m.id}`) &&
        !expKeySet.has(`ROHIT_MAINTENANCE:${m.maintenanceCode}`)
    )
    .map((m) => ({
      recordType: 'MAINTENANCE',
      id: m.id,
      maintenanceCode: m.maintenanceCode,
      equipmentId: m.equipmentId,
      equipmentCode: m.equipment?.equipmentCode || null,
      equipmentName: m.equipment?.name || null,
      maintenanceType: m.maintenanceType,
      status: m.status,
      totalCost: m.totalCost.toString(),
      completedAt: m.completedAt,
    }));

  const unpostedRepairs = repairTasks
    .filter(
      (r) =>
        roundMoney(r.totalCost || 0).gt(ZERO) &&
        !expKeySet.has(`ROHIT_MAINTENANCE:${r.id}`) &&
        !expKeySet.has(`ROHIT_MAINTENANCE:${r.repairCode}`) &&
        !expKeySet.has(`ROHIT_SPARES:${r.id}`) &&
        !expKeySet.has(`ROHIT_SPARES:${r.repairCode}`)
    )
    .map((r) => ({
      recordType: 'REPAIR',
      id: r.id,
      repairCode: r.repairCode,
      equipmentId: r.equipmentId,
      status: r.status,
      totalCost: r.totalCost.toString(),
      completedAt: r.completedAt,
    }));

  const maintenanceWithoutExpenses = [...unpostedMaint, ...unpostedRepairs];

  // 6. Approved working hours not yet included in any APPROVED/PAID payroll run (checks segmentId, jobId, jobNumber)
  const paidJobRefs = new Set();
  for (const p of payrollItems) {
    if (Array.isArray(p.sourceJobRefs)) {
      for (const ref of p.sourceJobRefs) paidJobRefs.add(`${p.operatorId}:${ref}`);
    }
  }
  const hoursNotInPayroll = approvedHours
    .filter(
      (h) =>
        !(h.segmentId && paidJobRefs.has(`${h.operatorId}:${h.segmentId}`)) &&
        !paidJobRefs.has(`${h.operatorId}:${h.jobId}`) &&
        !(h.job?.jobNumber && paidJobRefs.has(`${h.operatorId}:${h.job.jobNumber}`))
    )
    .map((h) => ({
      id: h.id,
      jobId: h.jobId,
      segmentId: h.segmentId || null,
      jobNumber: h.job?.jobNumber || null,
      operatorId: h.operatorId,
      operatorNameSnapshot: h.operatorNameSnapshot,
      engineHours: h.engineHours.toString(),
      approvedBillableHours: h.approvedBillableHours.toString(),
      approvedPayableHours: h.approvedPayableHours.toString(),
      approvalStatus: h.approvalStatus,
      approvedAt: h.approvedAt,
    }));

  // Compute summary metrics
  const summary = {
    verifiedJobsWithoutInvoicesCount: verifiedJobsWithoutInvoices.length,
    duplicateInvoiceSourcesCount: duplicateInvoiceSources.length,
    unallocatedPaymentsCount: unallocatedPayments.length,
    unallocatedPaymentsAmount: moneyNum(unallocatedPayments.reduce((a, p) => a.plus(roundMoney(p.unallocatedAmount)), ZERO)),
    pendingPaymentsCount: pendingPayments.length,
    outstandingDepositSettlementsCount: outstandingDepositSettlements.length,
    pendingRefundsCount: depositsHeldOrPendingRefund.length,
    pendingRefundsAmount: moneyNum(depositsHeldOrPendingRefund.reduce((a, d) => a.plus(roundMoney(d.depositRefundDue)), ZERO)),
    fuelWithoutExpensesCount: fuelWithoutExpenses.length,
    maintenanceWithoutExpensesCount: maintenanceWithoutExpenses.length,
    hoursNotInPayrollCount: hoursNotInPayroll.length,
    overdueEmisCount: overdueEmis.length,
    approvedSubsidiesAwaitingCount: approvedSubsidiesAwaiting.length,
    failedEventsCount,
  };

  return {
    generatedAtUtc: now.toISOString(),
    summary,
    checks: {
      verifiedJobsWithoutInvoices,
      duplicateInvoiceSources,
      unallocatedPayments,
      pendingPayments,
      outstandingDepositSettlements,
      approvedRefundsPendingPayout: depositsHeldOrPendingRefund,
      fuelWithoutExpenses,
      maintenanceWithoutExpenses,
      hoursNotInPayroll,
      overdueEmis,
      approvedSubsidiesAwaiting,
      failedEvents,
    },
  };
}
