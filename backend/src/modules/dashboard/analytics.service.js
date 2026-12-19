import { prisma } from '../../config/db.js';
import { ZERO, roundMoney, moneyNum } from '../../shared/decimal.js';
import { resolveReportingPeriod, getIstStartOfTodayUtc } from '../../shared/dates.js';
import { getSettingValue } from '../admin/admin.service.js';
import {
  listUpstreamEquipmentCatalog,
  getUpstreamEquipmentHoursSummary,
  getUpstreamDowntimeByEquipment,
} from '../integrations/upstreamAdapter.js';
import { getOwnerDashboard } from './dashboard.service.js';

export async function getAccountantDashboard() {
  const now = new Date();
  const istTodayStartUtc = getIstStartOfTodayUtc(now);
  const today = resolveReportingPeriod({ period: 'today' }, now);
  const season = resolveReportingPeriod({ period: 'season' }, now);
  const next30 = new Date(istTodayStartUtc.getTime() + 30 * 24 * 60 * 60 * 1000);

  const [
    allInvoices,
    allConfirmedPayments,
    todayPayments,
    pendingExpensesCount,
    pendingRefundsAgg,
    approvedPayrollAgg,
    upcomingEmis,
    overdueEmisCount,
    subsidies,
    allDeposits,
    periodExpenses,
  ] = await Promise.all([
    // Invariant: exclude DRAFT and CANCELLED invoices; keep signed ADJUSTMENT invoices in revenue sums
    // (applied adjustments leave original.totalAmount intact to avoid double counting).
    prisma.invoice.findMany({
      where: { status: { notIn: ['CANCELLED', 'DRAFT'] } },
      select: { billingType: true, totalAmount: true, paidAmount: true, outstandingAmount: true, status: true, dueDate: true },
    }),
    prisma.payment.aggregate({
      where: { status: 'CONFIRMED' },
      _sum: { amount: true },
    }),
    prisma.payment.findMany({
      where: { status: 'CONFIRMED', collectedAt: { gte: today.startUtc, lt: today.endUtc } },
      select: { method: true, amount: true },
    }),
    prisma.expense.count({ where: { status: 'RECORDED' } }),
    prisma.depositLedgerEntry.aggregate({
      where: { status: 'SETTLED_PENDING_REFUND' },
      _sum: { depositRefundDue: true },
      _count: { _all: true },
    }),
    prisma.payroll.aggregate({
      where: { status: { in: ['APPROVED', 'PAID'] } },
      _sum: { totalNetAmount: true },
    }),
    prisma.eMIInstallment.findMany({
      where: { status: { in: ['PENDING', 'PARTIAL', 'OVERDUE'] }, dueDate: { gte: istTodayStartUtc, lte: next30 } },
      include: { loan: { select: { loanNumber: true, equipmentNameSnapshot: true, lenderName: true } } },
      orderBy: { dueDate: 'asc' },
      take: 8,
    }),
    prisma.eMIInstallment.count({
      where: { status: { in: ['PENDING', 'PARTIAL', 'OVERDUE'] }, dueDate: { lt: istTodayStartUtc } },
    }),
    prisma.subsidyClaim.findMany({ where: { status: { not: 'REJECTED' } } }),
    prisma.depositLedgerEntry.findMany(),
    prisma.expense.aggregate({
      where: { status: { notIn: ['VOIDED', 'REJECTED'] }, expenseClass: 'OPERATING', expenseDate: { gte: season.startUtc, lt: season.endUtc } },
      _sum: { amount: true },
    }),
  ]);

  let totalEarned = ZERO;
  let totalOutstanding = ZERO;
  let overduePaymentsAmount = ZERO;
  let unpaidInvoicesCount = 0;
  let partiallyPaidInvoicesCount = 0;
  let paidInvoicesCount = 0;

  for (const inv of allInvoices) {
    totalEarned = totalEarned.plus(roundMoney(inv.totalAmount));
    if (inv.billingType === 'ADJUSTMENT') continue;
    const out = roundMoney(inv.outstandingAmount);
    totalOutstanding = totalOutstanding.plus(out);
    if (out.gt(ZERO) && inv.dueDate && inv.dueDate < istTodayStartUtc) {
      overduePaymentsAmount = overduePaymentsAmount.plus(out);
    }
    if (inv.status === 'PAID') paidInvoicesCount += 1;
    else if (inv.status === 'PARTIALLY_PAID') partiallyPaidInvoicesCount += 1;
    else unpaidInvoicesCount += 1;
  }

  const todayCash = todayPayments.filter((p) => p.method === 'CASH').reduce((a, p) => a.plus(roundMoney(p.amount)), ZERO);
  const todayUpi = todayPayments.filter((p) => p.method === 'UPI').reduce((a, p) => a.plus(roundMoney(p.amount)), ZERO);
  const todayBank = todayPayments.filter((p) => p.method === 'BANK_TRANSFER').reduce((a, p) => a.plus(roundMoney(p.amount)), ZERO);

  const pendingSubsidyAmount = subsidies.reduce((a, s) => {
    const target = roundMoney(s.approvedAmount ?? s.expectedSubsidyAmount);
    const diff = target.minus(roundMoney(s.receivedAmount));
    return a.plus(diff.lt(ZERO) ? ZERO : diff);
  }, ZERO);

  const depositsHeld = allDeposits
    .filter((d) => d.status === 'HELD' || d.status === 'SETTLED_PENDING_REFUND')
    .reduce((a, d) => a.plus(roundMoney(d.depositCollected).minus(roundMoney(d.depositDeduction)).minus(roundMoney(d.depositRefundConfirmed))), ZERO);

  return {
    asOfUtc: now.toISOString(),
    timezone: 'Asia/Kolkata',
    metrics: {
      totalEarnedRevenue: moneyNum(totalEarned),
      totalCollectedPayments: moneyNum(allConfirmedPayments._sum.amount || ZERO),
      outstandingReceivables: moneyNum(totalOutstanding),
      overduePayments: moneyNum(overduePaymentsAmount),
      unpaidInvoicesCount,
      partiallyPaidInvoicesCount,
      paidInvoicesCount,
      todayCashCollections: moneyNum(todayCash),
      todayUpiCollections: moneyNum(todayUpi),
      todayBankCollections: moneyNum(todayBank),
      pendingExpenseApprovals: pendingExpensesCount,
      pendingDepositRefunds: moneyNum(pendingRefundsAgg._sum.depositRefundDue || ZERO),
      pendingDepositRefundsCount: pendingRefundsAgg._count._all,
      depositsHeld: moneyNum(depositsHeld.lt(ZERO) ? ZERO : depositsHeld),
      approvedPayrollExpenses: moneyNum(approvedPayrollAgg._sum.totalNetAmount || ZERO),
      seasonOperatingExpenses: moneyNum(periodExpenses._sum.amount || ZERO),
      upcomingEmiCount: upcomingEmis.length,
      overdueEmiCount: overdueEmisCount,
      pendingSubsidyClaims: moneyNum(pendingSubsidyAmount),
      receivedSubsidyTotal: moneyNum(subsidies.reduce((a, s) => a.plus(roundMoney(s.receivedAmount)), ZERO)),
    },
    upcomingEmis: upcomingEmis.map((e) => ({
      id: e.id,
      loanId: e.loanId,
      loanNumber: e.loan.loanNumber,
      equipmentName: e.loan.equipmentNameSnapshot,
      lenderName: e.loan.lenderName,
      dueDate: e.dueDate,
      totalEmi: moneyNum(e.totalEmi),
    })),
  };
}

async function computeSeasonBucket(periodKey, label) {
  const range = resolveReportingPeriod({ period: periodKey });
  const [invoices, expenses, payments] = await Promise.all([
    prisma.invoice.findMany({ where: { status: { notIn: ['CANCELLED', 'DRAFT'] }, issuedAt: { gte: range.startUtc, lt: range.endUtc } } }),
    prisma.expense.findMany({ where: { status: { notIn: ['VOIDED', 'REJECTED'] }, expenseClass: 'OPERATING', expenseDate: { gte: range.startUtc, lt: range.endUtc } } }),
    prisma.payment.findMany({ where: { status: 'CONFIRMED', collectedAt: { gte: range.startUtc, lt: range.endUtc } } }),
  ]);

  const earned = invoices.reduce((a, i) => a.plus(roundMoney(i.totalAmount)), ZERO);
  const outstanding = invoices.filter((i) => i.billingType !== 'ADJUSTMENT').reduce((a, i) => a.plus(roundMoney(i.outstandingAmount)), ZERO);
  const operatingExpenses = expenses.reduce((a, e) => a.plus(roundMoney(e.amount)), ZERO);
  const collections = payments.reduce((a, p) => a.plus(roundMoney(p.amount)), ZERO);
  const surplus = earned.minus(operatingExpenses);

  return {
    seasonKey: periodKey,
    label: label || range.label,
    startDateIst: range.startDateIst,
    endDateIst: range.endDateIst,
    invoiceCount: invoices.filter((i) => i.billingType !== 'ADJUSTMENT').length,
    revenue: moneyNum(earned),
    collections: moneyNum(collections),
    operatingExpenses: moneyNum(operatingExpenses),
    outstandingReceivables: moneyNum(outstanding),
    operatingSurplus: moneyNum(surplus),
  };
}

export async function getSeasonalComparison() {
  const [soybean, wheat] = await Promise.all([
    computeSeasonBucket('soybean', 'Soybean (Kharif)'),
    computeSeasonBucket('wheat', 'Wheat (Rabi)'),
  ]);
  return {
    seasons: [soybean, wheat],
    comparison: {
      revenueDiff: moneyNum(roundMoney(wheat.revenue).minus(roundMoney(soybean.revenue))),
      expenseDiff: moneyNum(roundMoney(wheat.operatingExpenses).minus(roundMoney(soybean.operatingExpenses))),
      surplusDiff: moneyNum(roundMoney(wheat.operatingSurplus).minus(roundMoney(soybean.operatingSurplus))),
    },
  };
}

export async function getEquipmentPerformance(query = {}) {
  const [seasonConfig, allocationPolicy, utilizationPolicy] = await Promise.all([
    getSettingValue('season_config', {}),
    getSettingValue('revenue_allocation_policy', { mode: 'WEIGHTED', primarySharePercent: 60, attachmentSharePercent: 40 }),
    getSettingValue('utilization_policy', { standardDailyAvailableHours: 8, excludeMaintenanceHours: true }),
  ]);

  const periodInfo = resolveReportingPeriod(
    { period: query.period || 'season', startDate: query.startDate, endDate: query.endDate, seasonConfig },
    new Date()
  );
  const { startUtc, endUtc } = periodInfo;

  const [catalog, items, expenses, eqHours, downtime] = await Promise.all([
    listUpstreamEquipmentCatalog(),
    prisma.invoiceItem.findMany({
      where: {
        isActiveBilling: true,
        sourceType: { in: ['JOB', 'TOOL_RENTAL', 'ADDITIONAL_CHARGE'] },
        invoice: { status: { notIn: ['CANCELLED', 'DRAFT'] }, issuedAt: { gte: startUtc, lt: endUtc } },
      },
    }),
    prisma.expense.findMany({
      where: { expenseClass: 'OPERATING', status: { notIn: ['VOIDED', 'REJECTED'] }, expenseDate: { gte: startUtc, lt: endUtc } },
    }),
    getUpstreamEquipmentHoursSummary({ startUtc, endUtc }),
    getUpstreamDowntimeByEquipment({ startUtc, endUtc }),
  ]);

  const hrsMap = new Map(eqHours.map((h) => [h.equipmentCode, h]));
  const dtMap = new Map(downtime.map((d) => [d.equipmentCode, d]));
  const periodDays = Math.max(1, Math.round((endUtc.getTime() - startUtc.getTime()) / (24 * 60 * 60 * 1000)));
  const dailyAvail = Number(utilizationPolicy?.standardDailyAvailableHours ?? 8);
  const excludeDowntime = utilizationPolicy?.excludeMaintenanceHours !== false;
  const baseAvailableHours = periodDays * dailyAvail;

  const map = new Map();
  const ensure = (code, meta = {}) => {
    if (!map.has(code)) {
      map.set(code, {
        equipmentCode: code,
        name: meta.name || code,
        category: meta.category || 'GENERAL',
        condition: meta.condition || 'ACTIVE',
        isActive: meta.isActive !== false,
        completedJobSet: new Set(),
        billedHours: ZERO,
        revenue: ZERO,
        fuel: ZERO,
        repairs: ZERO,
        maintenance: ZERO,
        operatorCosts: ZERO,
        otherOperating: ZERO,
      });
    }
    return map.get(code);
  };

  for (const eq of catalog) ensure(eq.equipmentCode, eq);

  // Allocate multi-machine revenue so total ALWAYS equals 100% (no double counting!)
  for (const it of items) {
    const lineRev = roundMoney(it.lineTotal);
    const jobRef = it.sourceId || it.id;
    if (it.primaryEquipmentCode && it.attachmentEquipmentCode) {
      const pPct = allocationPolicy.mode === 'PRIMARY_ONLY' ? 100 : Number(allocationPolicy.primarySharePercent ?? 60);
      const pRev = roundMoney(lineRev.mul(pPct).div(100));
      const aRev = roundMoney(lineRev.minus(pRev));
      const p = ensure(it.primaryEquipmentCode, { name: it.primaryEquipmentName });
      p.revenue = p.revenue.plus(pRev);
      p.completedJobSet.add(jobRef);
      if (it.billingUnit === 'HOUR') p.billedHours = p.billedHours.plus(it.quantity);
      if (pPct < 100) {
        const a = ensure(it.attachmentEquipmentCode, { name: it.attachmentEquipmentName });
        a.revenue = a.revenue.plus(aRev);
        a.completedJobSet.add(jobRef);
      }
    } else if (it.primaryEquipmentCode || it.attachmentEquipmentCode) {
      const code = it.primaryEquipmentCode || it.attachmentEquipmentCode;
      const m = ensure(code, { name: it.primaryEquipmentName || it.attachmentEquipmentName });
      m.revenue = m.revenue.plus(lineRev);
      m.completedJobSet.add(jobRef);
      if (it.billingUnit === 'HOUR') m.billedHours = m.billedHours.plus(it.quantity);
    }
  }

  for (const e of expenses) {
    if (!e.equipmentCodeSnapshot) continue;
    const m = ensure(e.equipmentCodeSnapshot, { name: e.equipmentNameSnapshot });
    const amt = roundMoney(e.amount);
    if (e.category === 'DIESEL') m.fuel = m.fuel.plus(amt);
    else if (e.category === 'REPAIRS') m.repairs = m.repairs.plus(amt);
    else if (['MAINTENANCE', 'SPARE_PARTS', 'LUBRICANTS'].includes(e.category)) m.maintenance = m.maintenance.plus(amt);
    else if (e.category === 'OPERATOR_WAGES') m.operatorCosts = m.operatorCosts.plus(amt);
    else m.otherOperating = m.otherOperating.plus(amt);
  }

  const machines = Array.from(map.values())
    .map((m) => {
      const h = hrsMap.get(m.equipmentCode);
      const d = dtMap.get(m.equipmentCode);
      const productiveHours = Math.max(Number(m.billedHours.toFixed(2)), Number(h?.billableHours || 0));
      const breakdownDowntime = Number(d?.breakdownHours || 0);
      const maintenanceDowntime = 0;
      const downtimeDeduction = excludeDowntime ? breakdownDowntime + maintenanceDowntime : 0;
      const eligibleAvail = Math.max(0, baseAvailableHours - downtimeDeduction);
      const idleHours = Math.max(0, Number((eligibleAvail - productiveHours).toFixed(1)));
      const utilizationPercent =
        eligibleAvail > 0 ? Math.min(100, Number(((productiveHours / eligibleAvail) * 100).toFixed(1))) : 0;
      const totalOperatingCost = roundMoney(
        m.fuel.plus(m.repairs).plus(m.maintenance).plus(m.operatorCosts).plus(m.otherOperating)
      );
      const operatingContribution = roundMoney(m.revenue.minus(totalOperatingCost));

      return {
        equipmentCode: m.equipmentCode,
        name: m.name,
        category: m.category,
        condition: m.condition,
        isActive: m.isActive,
        completedJobs: m.completedJobSet.size,
        allocatedRevenue: moneyNum(m.revenue),
        // Strict period-scoped engine hours (never fall back to lifetime cumulative meter)
        engineHours: Number(h?.engineHours || 0),
        productiveHours,
        availableHours: eligibleAvail,
        idleHours,
        maintenanceDowntime,
        breakdownDowntime,
        breakdownCount: Number(d?.breakdownCount || 0),
        fuelExpenses: moneyNum(m.fuel),
        repairExpenses: moneyNum(m.repairs),
        maintenanceExpenses: moneyNum(m.maintenance),
        allocatedOperatorCosts: moneyNum(m.operatorCosts),
        otherOperatingExpenses: moneyNum(m.otherOperating),
        totalOperatingCost: moneyNum(totalOperatingCost),
        operatingContribution: moneyNum(operatingContribution),
        utilizationPercent,
      };
    })
    .sort((a, b) => b.allocatedRevenue - a.allocatedRevenue);

  return {
    filter: {
      period: periodInfo.period,
      label: periodInfo.label,
      startDateIst: periodInfo.startDateIst,
      endDateIst: periodInfo.endDateIst,
    },
    allocationPolicy,
    utilizationPolicy,
    note: 'Operating Contribution excludes depreciation, loan principal repayment, and unallocated overhead. It is NOT accounting Net Profit.',
    machines,
  };
}

/**
 * Answers all 14 Owner Business Summary questions (§36).
 */
export async function getOwnerSummary(query = {}) {
  const [dashboard, seasonal, equipmentPerf] = await Promise.all([
    getOwnerDashboard(query),
    getSeasonalComparison(),
    getEquipmentPerformance(query),
  ]);

  const topVillages = dashboard.charts.receivablesByVillage.slice(0, 5);
  const topEarningMachines = [...equipmentPerf.machines]
    .filter((m) => m.allocatedRevenue > 0)
    .sort((a, b) => b.operatingContribution - a.operatingContribution)
    .slice(0, 5);
  // Exclude inactive/retired machines and acre-billed machines that had completed jobs in the period
  const idleMachines = equipmentPerf.machines.filter(
    (m) => m.isActive !== false && m.condition !== 'RETIRED' && m.productiveHours === 0 && m.completedJobs === 0
  );
  const highMaintMachines = [...equipmentPerf.machines]
    .filter((m) => m.maintenanceExpenses + m.repairExpenses > 0)
    .sort((a, b) => b.maintenanceExpenses + b.repairExpenses - (a.maintenanceExpenses + a.repairExpenses))
    .slice(0, 5);

  return {
    filter: dashboard.filter,
    questions: {
      earnedRevenue: dashboard.periodMetrics.earnedRevenue,
      collectedPayments: dashboard.periodMetrics.totalCollections,
      outstandingReceivables: dashboard.liveSnapshots.outstandingReceivables,
      highestDueVillages: topVillages,
      topContributionMachines: topEarningMachines,
      idleMachinesCount: idleMachines.length,
      idleMachines: idleMachines.slice(0, 10),
      highMaintenanceMachines: highMaintMachines,
      dieselExpense: dashboard.periodMetrics.fuelExpenses,
      pendingPayrollPayable: dashboard.liveSnapshots.pendingOperatorPayroll,
      upcomingEmis: dashboard.liveSnapshots.upcomingEmis,
      expectedSubsidy: dashboard.liveSnapshots.subsidyStatus.expectedTotal,
      receivedSubsidy: dashboard.liveSnapshots.subsidyStatus.receivedTotal,
      refundableDepositsHeld: dashboard.liveSnapshots.refundableDepositsHeld,
      seasonalComparison: seasonal,
    },
  };
}
