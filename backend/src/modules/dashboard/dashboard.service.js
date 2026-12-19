import { prisma } from '../../config/db.js';
import { ZERO, roundMoney, moneyNum } from '../../shared/decimal.js';
import {
  resolveReportingPeriod,
  formatIstIsoDate,
  getIstDateParts,
  istMidnightToUtc,
  getIstStartOfTodayUtc,
} from '../../shared/dates.js';
import { getSettingValue } from '../admin/admin.service.js';
import {
  getUpstreamDashboardMetrics,
  listUpstreamEquipmentCatalog,
  getUpstreamEquipmentHoursSummary,
  getUpstreamDowntimeByEquipment,
} from '../integrations/upstreamAdapter.js';

export async function getOwnerDashboard(query = {}) {
  const [seasonConfig, allocationPolicy, utilizationPolicy] = await Promise.all([
    getSettingValue('season_config', {}),
    getSettingValue('revenue_allocation_policy', {
      mode: 'WEIGHTED',
      primarySharePercent: 60,
      attachmentSharePercent: 40,
    }),
    getSettingValue('utilization_policy', { standardDailyAvailableHours: 8, excludeMaintenanceHours: true }),
  ]);

  const now = new Date();
  const periodInfo = resolveReportingPeriod(
    {
      period: query.period || 'season',
      startDate: query.startDate,
      endDate: query.endDate,
      seasonConfig,
    },
    now
  );

  const { startUtc, endUtc } = periodInfo;
  const istTodayStartUtc = getIstStartOfTodayUtc(now);
  const next30Days = new Date(istTodayStartUtc.getTime() + 30 * 24 * 60 * 60 * 1000);

  // Align 6-month trend window to the IST start of the month 5 months prior
  const istNowParts = getIstDateParts(now);
  const trendStartMonthIndex = istNowParts.year * 12 + (istNowParts.month - 1) - 5;
  const trendStartYear = Math.floor(trendStartMonthIndex / 12);
  const trendStartMonth = (trendStartMonthIndex % 12) + 1;
  const sixMonthStartUtc = istMidnightToUtc(trendStartYear, trendStartMonth, 1);

  const hasItemFilter = Boolean(query.equipmentCode || query.serviceCode || query.operatorId);
  const matchesItemFilter = (it) => {
    if (!it.isActiveBilling) return false;
    if (query.equipmentCode && it.primaryEquipmentCode !== query.equipmentCode && it.attachmentEquipmentCode !== query.equipmentCode) {
      return false;
    }
    if (query.serviceCode && it.serviceCode !== query.serviceCode) return false;
    if (query.operatorId && it.operatorId !== query.operatorId) return false;
    return true;
  };

  // Build consistent dynamic filters.
  // Invariant: exclude DRAFT and CANCELLED invoices; keep signed ADJUSTMENT invoices in revenue sums
  // because applied adjustments preserve original.totalAmount intact (no double counting).
  const invWhere = {
    status: { notIn: ['CANCELLED', 'DRAFT'] },
    issuedAt: { gte: startUtc, lt: endUtc },
    ...(query.village ? { villageNameSnapshot: { contains: query.village, mode: 'insensitive' } } : {}),
    ...(query.farmerId ? { farmerId: query.farmerId } : {}),
  };
  const payWhere = {
    status: 'CONFIRMED',
    collectedAt: { gte: startUtc, lt: endUtc },
    ...(query.village ? { villageNameSnapshot: { contains: query.village, mode: 'insensitive' } } : {}),
    ...(query.farmerId ? { farmerId: query.farmerId } : {}),
    ...(query.paymentMethod ? { method: query.paymentMethod } : {}),
  };
  const expWhere = {
    status: { notIn: ['VOIDED', 'REJECTED'] },
    expenseDate: { gte: startUtc, lt: endUtc },
    ...(query.equipmentCode ? { equipmentCodeSnapshot: query.equipmentCode } : {}),
  };

  const [
    invoicesInPeriodRaw,
    paymentsInPeriod,
    expensesInPeriod,
    subsidiesReceivedInPeriod,
    allOpenInvoices,
    allPendingPayrolls,
    upcomingEmis,
    overdueEmis,
    allSubsidies,
    allActiveLoans,
    allDeposits,
    depositTxnsInPeriod,
    recentInvoices,
    upstream,
    equipmentCatalog,
    eqHours,
    eqDowntime,
    // Seasonal multi-period trend (last 6 calendar months aligned to IST month start)
    seasonalInvoices,
    seasonalExpenses,
  ] = await Promise.all([
    prisma.invoice.findMany({ where: invWhere, include: { items: true } }),
    prisma.payment.findMany({ where: payWhere }),
    prisma.expense.findMany({ where: expWhere }),
    prisma.subsidyClaim.aggregate({
      where: { status: { in: ['PARTIALLY_RECEIVED', 'RECEIVED'] }, receivedDate: { gte: startUtc, lt: endUtc } },
      _sum: { receivedAmount: true },
    }),
    // Snapshots
    prisma.invoice.findMany({
      where: {
        status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
        billingType: { not: 'ADJUSTMENT' },
        outstandingAmount: { gt: 0 },
        ...(query.village ? { villageNameSnapshot: { contains: query.village, mode: 'insensitive' } } : {}),
        ...(query.farmerId ? { farmerId: query.farmerId } : {}),
      },
      select: { outstandingAmount: true, villageNameSnapshot: true, dueDate: true },
    }),
    prisma.payroll.aggregate({
      where: { status: { in: ['DRAFT', 'APPROVED'] } },
      _sum: { totalNetAmount: true },
      _count: { _all: true },
    }),
    prisma.eMIInstallment.findMany({
      where: { status: { in: ['PENDING', 'PARTIAL', 'OVERDUE'] }, dueDate: { gte: istTodayStartUtc, lte: next30Days } },
      include: { loan: { select: { loanNumber: true, equipmentNameSnapshot: true, lenderName: true } } },
      orderBy: { dueDate: 'asc' },
      take: 10,
    }),
    prisma.eMIInstallment.count({
      where: { status: { in: ['PENDING', 'PARTIAL', 'OVERDUE'] }, dueDate: { lt: istTodayStartUtc } },
    }),
    prisma.subsidyClaim.findMany(),
    prisma.loan.aggregate({
      where: { status: 'ACTIVE' },
      _sum: { outstandingPrincipal: true },
      _count: { _all: true },
    }),
    prisma.depositLedgerEntry.findMany(),
    prisma.financialTransaction.aggregate({
      where: { type: 'DEPOSIT_LIABILITY', occurredAt: { gte: startUtc, lt: endUtc } },
      _sum: { amount: true },
    }),
    prisma.invoice.findMany({
      where: { status: { notIn: ['CANCELLED', 'DRAFT'] }, billingType: { not: 'ADJUSTMENT' } },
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
    listUpstreamEquipmentCatalog(),
    getUpstreamEquipmentHoursSummary({ startUtc, endUtc }),
    getUpstreamDowntimeByEquipment({ startUtc, endUtc }),
    prisma.invoice.findMany({
      where: {
        status: { notIn: ['CANCELLED', 'DRAFT'] },
        issuedAt: { gte: sixMonthStartUtc },
      },
      select: { issuedAt: true, totalAmount: true },
    }),
    prisma.expense.findMany({
      where: {
        status: { notIn: ['VOIDED', 'REJECTED'] },
        expenseClass: 'OPERATING',
        expenseDate: { gte: sixMonthStartUtc },
      },
      select: { expenseDate: true, amount: true },
    }),
  ]);

  // Apply active-item filtering consistently when equipmentCode / serviceCode / operatorId is supplied
  const invoicesInPeriod = invoicesInPeriodRaw.filter((inv) => {
    if (!hasItemFilter) return true;
    return inv.items.some(matchesItemFilter);
  });

  // Helper returning invoice revenue attributable to active filter (matching item lineTotal sum when filtered)
  const getAttributedInvoiceRevenue = (inv) => {
    if (!hasItemFilter) return roundMoney(inv.totalAmount);
    return inv.items
      .filter(matchesItemFilter)
      .reduce((sum, it) => {
        if (it.sourceType === 'DISCOUNT') return sum.minus(roundMoney(it.lineTotal));
        return sum.plus(roundMoney(it.lineTotal));
      }, ZERO);
  };

  // Strict Decimal KPIs
  const earnedRevenue = invoicesInPeriod.reduce((acc, inv) => acc.plus(getAttributedInvoiceRevenue(inv)), ZERO);
  const cashCollections = paymentsInPeriod.filter((p) => p.method === 'CASH').reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO);
  const upiCollections = paymentsInPeriod.filter((p) => p.method === 'UPI').reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO);
  const bankCollections = paymentsInPeriod.filter((p) => p.method === 'BANK_TRANSFER').reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO);
  const creditHarvestCollections = paymentsInPeriod
    .filter((p) => p.method === 'CREDIT_HARVEST')
    .reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO);
  const totalCollections = cashCollections.plus(upiCollections).plus(bankCollections).plus(creditHarvestCollections);

  const operatingExpenses = expensesInPeriod.filter((e) => e.expenseClass === 'OPERATING').reduce((acc, e) => acc.plus(roundMoney(e.amount)), ZERO);
  const capitalExpenses = expensesInPeriod.filter((e) => e.expenseClass === 'CAPITAL').reduce((acc, e) => acc.plus(roundMoney(e.amount)), ZERO);
  const fuelExpenses = expensesInPeriod.filter((e) => e.category === 'DIESEL' && e.expenseClass === 'OPERATING').reduce((acc, e) => acc.plus(roundMoney(e.amount)), ZERO);
  const maintenanceExpenses = expensesInPeriod
    .filter((e) => ['MAINTENANCE', 'REPAIRS', 'SPARE_PARTS', 'LUBRICANTS'].includes(e.category) && e.expenseClass === 'OPERATING')
    .reduce((acc, e) => acc.plus(roundMoney(e.amount)), ZERO);
  const operatingSurplus = earnedRevenue.minus(operatingExpenses);

  const outstandingForPeriod = invoicesInPeriod.filter((i) => i.billingType !== 'ADJUSTMENT').reduce((acc, i) => acc.plus(roundMoney(i.outstandingAmount)), ZERO);
  const totalOutstandingSnapshot = allOpenInvoices.reduce((acc, i) => acc.plus(roundMoney(i.outstandingAmount)), ZERO);
  const totalOverdueSnapshot = allOpenInvoices
    .filter((i) => i.dueDate && i.dueDate < istTodayStartUtc)
    .reduce((acc, i) => acc.plus(roundMoney(i.outstandingAmount)), ZERO);

  // Deposit liabilities snapshot (never revenue!)
  const refundableDepositsHeld = allDeposits
    .filter((d) => d.status === 'HELD' || d.status === 'SETTLED_PENDING_REFUND')
    .reduce((acc, d) => acc.plus(roundMoney(d.depositCollected).minus(roundMoney(d.depositDeduction)).minus(roundMoney(d.depositRefundConfirmed))), ZERO);
  const pendingDepositRefunds = allDeposits
    .filter((d) => d.status === 'SETTLED_PENDING_REFUND')
    .reduce((acc, d) => acc.plus(roundMoney(d.depositRefundDue)), ZERO);

  // --- Charts ---
  // 1. Machine Revenue vs Running Cost (allocation policy prevents double counting!)
  const machineMap = new Map();
  const ensureMachine = (key, label) => {
    if (!machineMap.has(key)) machineMap.set(key, { equipmentKey: key, equipmentLabel: label, revenue: ZERO, runningCost: ZERO });
    return machineMap.get(key);
  };
  const serviceMap = new Map();

  for (const inv of invoicesInPeriod) {
    for (const item of inv.items) {
      if (!item.isActiveBilling) continue;
      if (hasItemFilter && !matchesItemFilter(item)) continue;
      if (item.sourceType === 'DISCOUNT' || item.sourceType === 'ADJUSTMENT') continue;
      const lineRev = roundMoney(item.lineTotal);
      const sKey = item.serviceName || item.serviceCode || 'Other';
      serviceMap.set(sKey, (serviceMap.get(sKey) || ZERO).plus(lineRev));

      if (item.primaryEquipmentCode && item.attachmentEquipmentCode) {
        const pPct = allocationPolicy.mode === 'PRIMARY_ONLY' ? 100 : Number(allocationPolicy.primarySharePercent ?? 60);
        const aPct = allocationPolicy.mode === 'PRIMARY_ONLY' ? 0 : 100 - pPct;
        const pRev = roundMoney(lineRev.mul(pPct).div(100));
        const aRev = roundMoney(lineRev.minus(pRev));
        ensureMachine(item.primaryEquipmentCode, item.primaryEquipmentName || item.primaryEquipmentCode).revenue =
          ensureMachine(item.primaryEquipmentCode, item.primaryEquipmentName || item.primaryEquipmentCode).revenue.plus(pRev);
        if (aPct > 0) {
          ensureMachine(item.attachmentEquipmentCode, item.attachmentEquipmentName || item.attachmentEquipmentCode).revenue =
            ensureMachine(item.attachmentEquipmentCode, item.attachmentEquipmentName || item.attachmentEquipmentCode).revenue.plus(aRev);
        }
      } else if (item.primaryEquipmentCode || item.attachmentEquipmentCode) {
        const code = item.primaryEquipmentCode || item.attachmentEquipmentCode;
        const name = item.primaryEquipmentName || item.attachmentEquipmentName || code;
        ensureMachine(code, name).revenue = ensureMachine(code, name).revenue.plus(lineRev);
      } else {
        ensureMachine(item.serviceCode || 'UNASSIGNED', item.serviceName || 'General Service').revenue =
          ensureMachine(item.serviceCode || 'UNASSIGNED', item.serviceName || 'General Service').revenue.plus(lineRev);
      }
    }
  }
  for (const e of expensesInPeriod.filter((x) => x.expenseClass === 'OPERATING')) {
    if (e.equipmentCodeSnapshot) {
      ensureMachine(e.equipmentCodeSnapshot, e.equipmentNameSnapshot || e.equipmentCodeSnapshot).runningCost =
        ensureMachine(e.equipmentCodeSnapshot, e.equipmentNameSnapshot || e.equipmentCodeSnapshot).runningCost.plus(roundMoney(e.amount));
    }
  }
  const machinePerformance = Array.from(machineMap.values())
    .map((m) => ({
      equipmentKey: m.equipmentKey,
      equipmentLabel: m.equipmentLabel,
      revenue: moneyNum(m.revenue),
      runningCost: moneyNum(m.runningCost),
      operatingContribution: moneyNum(m.revenue.minus(m.runningCost)),
    }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10);

  // 2. Service-wise revenue
  const serviceWiseRevenue = Array.from(serviceMap.entries())
    .map(([serviceName, revenue]) => ({ serviceName, revenue: moneyNum(revenue) }))
    .sort((a, b) => b.revenue - a.revenue);

  // 3. Daily trend maps (Revenue, Collections, Fuel)
  const revTrendMap = new Map();
  const colTrendMap = new Map();
  const fuelTrendMap = new Map();
  for (const inv of invoicesInPeriod) {
    const d = formatIstIsoDate(inv.issuedAt);
    revTrendMap.set(d, (revTrendMap.get(d) || ZERO).plus(getAttributedInvoiceRevenue(inv)));
  }
  for (const pay of paymentsInPeriod) {
    const d = formatIstIsoDate(pay.collectedAt);
    colTrendMap.set(d, (colTrendMap.get(d) || ZERO).plus(roundMoney(pay.amount)));
  }
  for (const e of expensesInPeriod.filter((x) => x.category === 'DIESEL' && x.expenseClass === 'OPERATING')) {
    const d = formatIstIsoDate(e.expenseDate);
    fuelTrendMap.set(d, (fuelTrendMap.get(d) || ZERO).plus(roundMoney(e.amount)));
  }
  const revenueTrend = Array.from(revTrendMap.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => ({ date, amount: moneyNum(amount) }));
  const paymentCollectionTrend = Array.from(colTrendMap.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => ({ date, amount: moneyNum(amount) }));
  const fuelExpenseTrend = Array.from(fuelTrendMap.entries()).sort(([a], [b]) => a.localeCompare(b)).map(([date, amount]) => ({ date, amount: moneyNum(amount) }));

  // 4. Village receivables snapshot
  const villageTotals = new Map();
  for (const inv of allOpenInvoices) {
    const v = inv.villageNameSnapshot || 'Unassigned';
    villageTotals.set(v, (villageTotals.get(v) || ZERO).plus(roundMoney(inv.outstandingAmount)));
  }
  const receivablesByVillage = Array.from(villageTotals.entries())
    .map(([villageName, amount]) => ({ villageName, amount: moneyNum(amount) }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 8);

  // 5. Expense breakdown
  const expByCat = new Map();
  for (const e of expensesInPeriod.filter((x) => x.expenseClass === 'OPERATING')) {
    expByCat.set(e.category, (expByCat.get(e.category) || ZERO).plus(roundMoney(e.amount)));
  }
  const expenseBreakdown = Array.from(expByCat.entries()).map(([category, amount]) => ({ category, amount: moneyNum(amount) }));

  // 6. Seasonal business performance (last 6 calendar months aligned to IST month start)
  const monthMap = new Map();
  for (const i of seasonalInvoices) {
    const m = formatIstIsoDate(i.issuedAt).slice(0, 7);
    if (!monthMap.has(m)) monthMap.set(m, { month: m, revenue: ZERO, expenses: ZERO });
    monthMap.get(m).revenue = monthMap.get(m).revenue.plus(roundMoney(i.totalAmount));
  }
  for (const e of seasonalExpenses) {
    const m = formatIstIsoDate(e.expenseDate).slice(0, 7);
    if (!monthMap.has(m)) monthMap.set(m, { month: m, revenue: ZERO, expenses: ZERO });
    monthMap.get(m).expenses = monthMap.get(m).expenses.plus(roundMoney(e.amount));
  }
  const seasonalPerformance = Array.from(monthMap.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((m) => ({ month: m.month, revenue: moneyNum(m.revenue), operatingExpenses: moneyNum(m.expenses) }));

  // 7. Equipment utilization (active non-retired fleet; respects utilizationPolicy.excludeMaintenanceHours)
  const periodDays = Math.max(1, Math.round((endUtc.getTime() - startUtc.getTime()) / (24 * 60 * 60 * 1000)));
  const dailyAvailHrs = Number(utilizationPolicy?.standardDailyAvailableHours ?? 8);
  const excludeDowntime = utilizationPolicy?.excludeMaintenanceHours !== false;
  const baseAvailPerMachine = periodDays * dailyAvailHrs;
  const hrsByEq = new Map(eqHours.map((h) => [h.equipmentCode, h]));
  const dtByEq = new Map(eqDowntime.map((d) => [d.equipmentCode, d]));

  const equipmentUtilization = equipmentCatalog
    .filter((e) => e.isActive && e.condition !== 'RETIRED')
    .map((eq) => {
      const h = hrsByEq.get(eq.equipmentCode);
      const dt = dtByEq.get(eq.equipmentCode);
      const downtimeHrs = excludeDowntime ? Number(dt?.breakdownHours || 0) : 0;
      const availPerMachine = Math.max(0, baseAvailPerMachine - downtimeHrs);
      const utilized = Number(h?.billableHours || 0);
      const pct = availPerMachine > 0 ? Math.min(100, Number(((utilized / availPerMachine) * 100).toFixed(1))) : 0;
      return {
        equipmentCode: eq.equipmentCode,
        name: eq.name,
        category: eq.category,
        utilizedHours: utilized,
        availableHours: availPerMachine,
        utilizationPercent: pct,
      };
    });

  // Average utilization across heavy machines (avoid diluting with un-metered attachments/portable tools)
  const heavyEqUtil = equipmentUtilization.filter((e) => e.category === 'HEAVY_MACHINE');
  const utilPool = heavyEqUtil.length > 0 ? heavyEqUtil : equipmentUtilization;
  const avgUtil =
    utilPool.length > 0
      ? Number((utilPool.reduce((a, e) => a + e.utilizationPercent, 0) / utilPool.length).toFixed(1))
      : null;

  const subsidyStatus = {
    claimCount: allSubsidies.length,
    expectedTotal: moneyNum(allSubsidies.filter((s) => s.status !== 'REJECTED').reduce((acc, s) => acc.plus(roundMoney(s.expectedSubsidyAmount)), ZERO)),
    approvedTotal: moneyNum(
      allSubsidies.filter((s) => ['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED'].includes(s.status) && s.approvedAmount)
        .reduce((acc, s) => acc.plus(roundMoney(s.approvedAmount)), ZERO)
    ),
    receivedTotal: moneyNum(allSubsidies.filter((s) => ['PARTIALLY_RECEIVED', 'RECEIVED'].includes(s.status)).reduce((acc, s) => acc.plus(roundMoney(s.receivedAmount)), ZERO)),
    pendingTotal: moneyNum(
      allSubsidies
        .filter((s) => s.status !== 'REJECTED')
        .reduce((acc, s) => {
          const target = s.approvedAmount ?? s.expectedSubsidyAmount;
          const diff = roundMoney(target).minus(roundMoney(s.receivedAmount));
          return acc.plus(diff.lt(ZERO) ? ZERO : diff);
        }, ZERO)
    ),
    byStatus: allSubsidies.reduce((acc, s) => {
      acc[s.status] = (acc[s.status] || 0) + 1;
      return acc;
    }, {}),
  };

  const billedHoursInPeriod = invoicesInPeriod.reduce(
    (acc, inv) =>
      acc.plus(
        inv.items
          .filter((it) => it.isActiveBilling && (!hasItemFilter || matchesItemFilter(it)) && it.billingUnit === 'HOUR' && it.sourceType === 'JOB')
          .reduce((s, it) => s.plus(it.quantity), ZERO)
      ),
    ZERO
  );

  return {
    filter: {
      period: periodInfo.period,
      label: periodInfo.label,
      startDateIst: periodInfo.startDateIst,
      endDateIst: periodInfo.endDateIst,
      startUtc: startUtc.toISOString(),
      endUtc: endUtc.toISOString(),
      timezone: 'Asia/Kolkata',
      applied: {
        equipmentCode: query.equipmentCode || null,
        serviceCode: query.serviceCode || null,
        village: query.village || null,
        farmerId: query.farmerId || null,
        operatorId: query.operatorId || null,
        paymentMethod: query.paymentMethod || null,
      },
    },
    allocationPolicy,
    utilizationPolicy,
    periodMetrics: {
      earnedRevenue: moneyNum(earnedRevenue),
      cashCollections: moneyNum(cashCollections),
      upiCollections: moneyNum(upiCollections),
      bankCollections: moneyNum(bankCollections),
      creditHarvestCollections: moneyNum(creditHarvestCollections),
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
      equipmentUtilizationPercent: avgUtil,
    },
    liveSnapshots: {
      outstandingReceivables: moneyNum(totalOutstandingSnapshot),
      overdueReceivables: moneyNum(totalOverdueSnapshot),
      refundableDepositsHeld: moneyNum(refundableDepositsHeld.lt(ZERO) ? ZERO : refundableDepositsHeld),
      pendingDepositRefunds: moneyNum(pendingDepositRefunds),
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
      // Operational KPIs from Udit / Ritesh / Rohit live tables
      totalFarmers: upstream.metrics.totalFarmers,
      totalVillages: upstream.metrics.totalVillages,
      totalFarmerGroups: upstream.metrics.totalFarmerGroups,
      totalInquiries: upstream.metrics.totalInquiries,
      pendingInquiries: upstream.metrics.pendingInquiries,
      activeBookings: upstream.metrics.activeBookings,
      confirmedBookings: upstream.metrics.confirmedBookings,
      completedBookings: upstream.metrics.completedBookings,
      cancelledBookings: upstream.metrics.cancelledBookings,
      waitlistedBookings: upstream.metrics.waitlistedBookings,
      totalEquipment: upstream.metrics.totalEquipment,
      availableEquipment: upstream.metrics.availableEquipment,
      reservedEquipment: upstream.metrics.reservedEquipment,
      equipmentInUse: upstream.metrics.equipmentInUse,
      idleEquipment: upstream.metrics.idleEquipment,
      equipmentUnderMaintenance: upstream.metrics.equipmentUnderMaintenance,
      brokenEquipment: upstream.metrics.brokenEquipment,
      overdueMaintenance: upstream.metrics.overdueMaintenance,
      activeToolRentals: upstream.metrics.activeToolRentals,
      overdueToolRentals: upstream.metrics.overdueToolRentals,
      availableOperators: upstream.metrics.availableOperators,
      unavailableOperators: upstream.metrics.unavailableOperators,
      totalOperators: upstream.metrics.totalOperators,
      activeFieldJobs: upstream.metrics.activeFieldJobs,
      interruptedJobs: upstream.metrics.interruptedJobs,
      criticalSparePartsAlerts: upstream.metrics.criticalSparePartsAlerts,
      subsidyStatus,
    },
    charts: {
      revenueVsOperatingExpenses: [
        { label: periodInfo.label, earnedRevenue: moneyNum(earnedRevenue), operatingExpenses: moneyNum(operatingExpenses), operatingSurplus: moneyNum(operatingSurplus) },
      ],
      revenueTrend,
      paymentCollectionTrend,
      machinePerformance,
      receivablesByVillage,
      equipmentUtilization,
      serviceWiseRevenue,
      fuelExpenseTrend,
      seasonalPerformance,
      expenseBreakdown,
    },
    recentInvoices,
    integrationStatus: upstream.integrationStatus,
  };
}
