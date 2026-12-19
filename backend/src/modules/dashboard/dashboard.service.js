import { prisma } from '../../config/db.js';
import { ZERO, roundMoney, moneyNum } from '../../shared/decimal.js';
import { resolveReportingPeriod } from '../../shared/dates.js';
import { getSettingValue } from '../admin/admin.service.js';
import { getUpstreamDashboardMetrics } from '../integrations/upstreamAdapter.js';

export async function getOwnerDashboard(query = {}) {
  const seasonConfig = await getSettingValue('season_config', {});
  const periodInfo = resolveReportingPeriod(
    {
      period: query.period || 'season',
      startDate: query.startDate,
      endDate: query.endDate,
      seasonConfig,
    },
    new Date()
  );

  const { startUtc, endUtc } = periodInfo;
  const now = new Date();
  const next30Days = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  // Period-filtered metrics (ALL share exact [startUtc, endUtc) window!)
  const [
    invoicesInPeriod,
    paymentsInPeriod,
    expensesInPeriod,
    depositTxnsInPeriod,
    subsidiesReceivedInPeriod,
    // Snapshot metrics (current state — explicitly separated from period metrics!)
    allOpenInvoices,
    allPendingPayrolls,
    upcomingEmis,
    overdueEmis,
    allSubsidies,
    allActiveLoans,
    recentInvoices,
    upstream,
  ] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        status: { not: 'CANCELLED' },
        issuedAt: { gte: startUtc, lt: endUtc },
      },
      include: { items: true },
    }),
    prisma.payment.findMany({
      where: {
        status: 'CONFIRMED',
        collectedAt: { gte: startUtc, lt: endUtc },
      },
    }),
    prisma.expense.findMany({
      where: {
        status: { not: 'VOIDED' },
        expenseDate: { gte: startUtc, lt: endUtc },
      },
    }),
    prisma.financialTransaction.aggregate({
      where: {
        type: 'DEPOSIT_LIABILITY',
        occurredAt: { gte: startUtc, lt: endUtc },
      },
      _sum: { amount: true },
    }),
    prisma.subsidyClaim.aggregate({
      where: {
        status: 'RECEIVED',
        receivedDate: { gte: startUtc, lt: endUtc },
      },
      _sum: { receivedAmount: true },
    }),
    // Snapshots
    prisma.invoice.findMany({
      where: {
        status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
        billingType: { not: 'ADJUSTMENT' },
        outstandingAmount: { gt: 0 },
      },
      select: { outstandingAmount: true, villageNameSnapshot: true, dueDate: true },
    }),
    prisma.payroll.aggregate({
      where: { status: { in: ['DRAFT', 'APPROVED'] } },
      _sum: { totalNetAmount: true },
      _count: { _all: true },
    }),
    prisma.eMIInstallment.findMany({
      where: {
        status: { in: ['PENDING', 'PARTIAL'] },
        dueDate: { gte: now, lte: next30Days },
      },
      include: { loan: { select: { loanNumber: true, equipmentNameSnapshot: true, lenderName: true } } },
      orderBy: { dueDate: 'asc' },
      take: 10,
    }),
    prisma.eMIInstallment.count({
      where: {
        status: { in: ['PENDING', 'PARTIAL'] },
        dueDate: { lt: now },
      },
    }),
    prisma.subsidyClaim.findMany(),
    prisma.loan.aggregate({
      where: { status: 'ACTIVE' },
      _sum: { outstandingPrincipal: true },
      _count: { _all: true },
    }),
    prisma.invoice.findMany({
      where: { status: { not: 'CANCELLED' }, billingType: { not: 'ADJUSTMENT' } },
      orderBy: { issuedAt: 'desc' },
      take: 6,
      select: {
        id: true,
        invoiceNumber: true,
        farmerNameSnapshot: true,
        villageNameSnapshot: true,
        totalAmount: true,
        outstandingAmount: true,
        status: true,
        issuedAt: true,
      },
    }),
    getUpstreamDashboardMetrics({ startUtc, endUtc }),
  ]);

  // Period calculations using strict Decimal math
  const earnedRevenue = invoicesInPeriod.reduce((acc, inv) => acc.plus(roundMoney(inv.totalAmount)), ZERO);
  const cashCollections = paymentsInPeriod
    .filter((p) => p.method === 'CASH')
    .reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO);
  const upiCollections = paymentsInPeriod
    .filter((p) => p.method === 'UPI')
    .reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO);
  const bankCollections = paymentsInPeriod
    .filter((p) => p.method === 'BANK_TRANSFER')
    .reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO);
  const totalCollections = cashCollections.plus(upiCollections).plus(bankCollections);

  // Exclude CAPITAL expenses (equipment purchases) from running operating expenses!
  const operatingExpenses = expensesInPeriod
    .filter((e) => e.expenseClass === 'OPERATING')
    .reduce((acc, e) => acc.plus(roundMoney(e.amount)), ZERO);
  const capitalExpenses = expensesInPeriod
    .filter((e) => e.expenseClass === 'CAPITAL')
    .reduce((acc, e) => acc.plus(roundMoney(e.amount)), ZERO);
  const fuelExpenses = expensesInPeriod
    .filter((e) => e.category === 'DIESEL' && e.expenseClass === 'OPERATING')
    .reduce((acc, e) => acc.plus(roundMoney(e.amount)), ZERO);
  const maintenanceExpenses = expensesInPeriod
    .filter((e) => ['MAINTENANCE', 'REPAIRS', 'SPARE_PARTS'].includes(e.category) && e.expenseClass === 'OPERATING')
    .reduce((acc, e) => acc.plus(roundMoney(e.amount)), ZERO);

  const operatingSurplus = earnedRevenue.minus(operatingExpenses);

  // Receivables for invoices issued inside this period vs live total snapshot
  const outstandingForPeriod = invoicesInPeriod
    .filter((i) => i.billingType !== 'ADJUSTMENT')
    .reduce((acc, i) => acc.plus(roundMoney(i.outstandingAmount)), ZERO);

  const totalOutstandingSnapshot = allOpenInvoices.reduce(
    (acc, i) => acc.plus(roundMoney(i.outstandingAmount)),
    ZERO
  );
  const totalOverdueSnapshot = allOpenInvoices
    .filter((i) => i.dueDate && i.dueDate < now)
    .reduce((acc, i) => acc.plus(roundMoney(i.outstandingAmount)), ZERO);

  // Village receivables snapshot for bar chart
  const villageTotals = new Map();
  for (const inv of allOpenInvoices) {
    const v = inv.villageNameSnapshot || 'Unassigned';
    villageTotals.set(v, (villageTotals.get(v) || ZERO).plus(roundMoney(inv.outstandingAmount)));
  }
  const receivablesByVillage = Array.from(villageTotals.entries())
    .map(([villageName, amount]) => ({ villageName, amount: moneyNum(amount) }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 8);

  // Period expense breakdown chart
  const expByCat = new Map();
  for (const e of expensesInPeriod.filter((x) => x.expenseClass === 'OPERATING')) {
    expByCat.set(e.category, (expByCat.get(e.category) || ZERO).plus(roundMoney(e.amount)));
  }
  const expenseBreakdown = Array.from(expByCat.entries()).map(([category, amount]) => ({
    category,
    amount: moneyNum(amount),
  }));

  // Period revenue vs expense by equipment using allocation policy (prevents double counting!)
  const allocationPolicy = (await getSettingValue('revenue_allocation_policy', {
    mode: 'WEIGHTED',
    primarySharePercent: 60,
    attachmentSharePercent: 40,
  })) || { mode: 'WEIGHTED', primarySharePercent: 60, attachmentSharePercent: 40 };

  const machineMap = new Map();
  const ensureMachine = (key, label) => {
    if (!machineMap.has(key)) {
      machineMap.set(key, { equipmentKey: key, equipmentLabel: label, revenue: ZERO, runningCost: ZERO });
    }
    return machineMap.get(key);
  };

  for (const inv of invoicesInPeriod) {
    for (const item of inv.items) {
      if (item.sourceType === 'DISCOUNT' || item.sourceType === 'ADJUSTMENT') continue;
      const lineRev = roundMoney(item.lineTotal);
      if (item.primaryEquipmentCode && item.attachmentEquipmentCode) {
        const pPct = allocationPolicy.mode === 'PRIMARY_ONLY' ? 100 : Number(allocationPolicy.primarySharePercent ?? 60);
        const aPct = allocationPolicy.mode === 'PRIMARY_ONLY' ? 0 : 100 - pPct;
        const pRev = roundMoney(lineRev.mul(pPct).div(100));
        const aRev = roundMoney(lineRev.minus(pRev));
        const pm = ensureMachine(item.primaryEquipmentCode, item.primaryEquipmentName || item.primaryEquipmentCode);
        pm.revenue = pm.revenue.plus(pRev);
        if (aPct > 0) {
          const am = ensureMachine(
            item.attachmentEquipmentCode,
            item.attachmentEquipmentName || item.attachmentEquipmentCode
          );
          am.revenue = am.revenue.plus(aRev);
        }
      } else if (item.primaryEquipmentCode || item.attachmentEquipmentCode) {
        const code = item.primaryEquipmentCode || item.attachmentEquipmentCode;
        const name = item.primaryEquipmentName || item.attachmentEquipmentName || code;
        const m = ensureMachine(code, name);
        m.revenue = m.revenue.plus(lineRev);
      } else {
        const m = ensureMachine(item.serviceCode || 'UNASSIGNED', item.serviceName || 'General Service');
        m.revenue = m.revenue.plus(lineRev);
      }
    }
  }

  for (const e of expensesInPeriod.filter((x) => x.expenseClass === 'OPERATING')) {
    if (e.equipmentCodeSnapshot) {
      const m = ensureMachine(e.equipmentCodeSnapshot, e.equipmentNameSnapshot || e.equipmentCodeSnapshot);
      m.runningCost = m.runningCost.plus(roundMoney(e.amount));
    }
  }

  const machinePerformance = Array.from(machineMap.values())
    .map((m) => ({
      equipmentKey: m.equipmentKey,
      equipmentLabel: m.equipmentLabel,
      revenue: moneyNum(m.revenue),
      runningCost: moneyNum(m.runningCost),
      operatingSurplus: moneyNum(m.revenue.minus(m.runningCost)),
    }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 8);

  // Subsidy status summary (expected vs approved vs received strictly separated)
  const subsidyStatus = {
    claimCount: allSubsidies.length,
    expectedTotal: moneyNum(
      allSubsidies.filter((s) => s.status !== 'REJECTED').reduce((acc, s) => acc.plus(roundMoney(s.expectedSubsidyAmount)), ZERO)
    ),
    approvedTotal: moneyNum(
      allSubsidies
        .filter((s) => ['APPROVED', 'RECEIVED'].includes(s.status) && s.approvedAmount)
        .reduce((acc, s) => acc.plus(roundMoney(s.approvedAmount)), ZERO)
    ),
    receivedTotal: moneyNum(
      allSubsidies.filter((s) => s.status === 'RECEIVED').reduce((acc, s) => acc.plus(roundMoney(s.receivedAmount)), ZERO)
    ),
    byStatus: allSubsidies.reduce((acc, s) => {
      acc[s.status] = (acc[s.status] || 0) + 1;
      return acc;
    }, {}),
  };

  // Billed hours summary inside period (real metric from InvoiceItem; full utilization needs upstream operating hours!)
  const billedHoursInPeriod = invoicesInPeriod.reduce((acc, inv) => {
    const hrs = inv.items
      .filter((it) => it.billingUnit === 'HOUR' && it.sourceType === 'JOB')
      .reduce((s, it) => s.plus(it.quantity), ZERO);
    return acc.plus(hrs);
  }, ZERO);

  return {
    filter: {
      period: periodInfo.period,
      label: periodInfo.label,
      startDateIst: periodInfo.startDateIst,
      endDateIst: periodInfo.endDateIst,
      startUtc: startUtc.toISOString(),
      endUtc: endUtc.toISOString(),
      timezone: 'Asia/Kolkata',
    },
    allocationPolicy,
    periodMetrics: {
      earnedRevenue: moneyNum(earnedRevenue),
      cashCollections: moneyNum(cashCollections),
      upiCollections: moneyNum(upiCollections),
      bankCollections: moneyNum(bankCollections),
      totalCollections: moneyNum(totalCollections),
      outstandingForPeriod: moneyNum(outstandingForPeriod),
      operatingExpenses: moneyNum(operatingExpenses),
      capitalExpenses: moneyNum(capitalExpenses),
      fuelExpenses: moneyNum(fuelExpenses),
      maintenanceExpenses: moneyNum(maintenanceExpenses),
      operatingSurplus: moneyNum(operatingSurplus),
      depositLiabilitiesCollected: moneyNum(depositTxnsInPeriod._sum.amount || ZERO),
      subsidiesReceivedInPeriod: moneyNum(subsidiesReceivedInPeriod._sum.receivedAmount || ZERO),
      billedHours: Number(billedHoursInPeriod.toFixed(2)),
      invoiceCount: invoicesInPeriod.filter((i) => i.billingType !== 'ADJUSTMENT').length,
      completedJobs: upstream.metrics.completedJobsInPeriod,
      equipmentUtilizationPercent: null, // Requires upstream available operating hours from Udit/Ritesh
    },
    liveSnapshots: {
      outstandingReceivables: moneyNum(totalOutstandingSnapshot),
      overdueReceivables: moneyNum(totalOverdueSnapshot),
      pendingOperatorPayroll: moneyNum(allPendingPayrolls._sum.totalNetAmount || ZERO),
      pendingPayrollRuns: allPendingPayrolls._count._all,
      activeLoanCount: allActiveLoans._count._all,
      outstandingLoanPrincipal: moneyNum(allActiveLoans._sum.outstandingPrincipal || ZERO),
      overdueEmiCount: overdueEmis,
      upcomingEmis: upcomingEmis.map((e) => ({
        id: e.id,
        loanId: e.loanId,
        loanNumber: e.loan.loanNumber,
        equipmentName: e.loan.equipmentNameSnapshot,
        lenderName: e.loan.lenderName,
        installmentNumber: e.installmentNumber,
        dueDate: e.dueDate,
        totalEmi: moneyNum(e.totalEmi),
      })),
      availableEquipment: upstream.metrics.availableEquipment,
      totalEquipment: upstream.metrics.totalEquipment,
      equipmentUnderMaintenance: upstream.metrics.equipmentUnderMaintenance,
      activeBookings: upstream.metrics.activeBookings,
      waitlistedBookings: upstream.metrics.waitlistedBookings,
      overdueToolRentals: upstream.metrics.overdueToolRentals,
      subsidyStatus,
    },
    charts: {
      machinePerformance,
      expenseBreakdown,
      receivablesByVillage,
    },
    recentInvoices,
    integrationStatus: upstream.integrationStatus,
  };
}
