import { prisma } from '../../config/db.js';
import { ZERO, roundMoney, moneyNum } from '../../shared/decimal.js';
import { resolveReportingPeriod, formatIstDisplay } from '../../shared/dates.js';
import { toCsv } from '../../shared/csv.js';
import { Errors } from '../../shared/AppError.js';
import { getSettingValue } from '../admin/admin.service.js';
import {
  listUpstreamEquipmentCatalog,
  getUpstreamEquipmentHoursSummary,
} from '../integrations/upstreamAdapter.js';

export const REPORT_TYPES = [
  'daily-summary',
  'weekly-summary',
  'seasonal-summary',
  'revenue',
  'collections',
  'outstanding',
  'village-dues',
  'machine-profitability',
  'machine-revenue',
  'machine-costs',
  'machine-utilization',
  'idle-equipment',
  'operator-payroll',
  'fuel-costs',
  'maintenance-expenses',
  'loans-subsidies',
  'subsidy-claims',
  'deposit-liabilities',
];

function applyAllocation(item, policy) {
  const lineRev = roundMoney(item.lineTotal);
  const rows = [];
  if (item.primaryEquipmentCode && item.attachmentEquipmentCode) {
    const pPct = policy.mode === 'PRIMARY_ONLY' ? 100 : Number(policy.primarySharePercent ?? 60);
    const aPct = policy.mode === 'PRIMARY_ONLY' ? 0 : 100 - pPct;
    const pRev = roundMoney(lineRev.mul(pPct).div(100));
    const aRev = roundMoney(lineRev.minus(pRev));
    rows.push({ code: item.primaryEquipmentCode, name: item.primaryEquipmentName || item.primaryEquipmentCode, role: 'PRIMARY', sharePercent: pPct, allocatedRevenue: pRev, qty: Number(item.quantity), unit: item.billingUnit });
    if (aPct > 0) {
      rows.push({ code: item.attachmentEquipmentCode, name: item.attachmentEquipmentName || item.attachmentEquipmentCode, role: 'ATTACHMENT', sharePercent: aPct, allocatedRevenue: aRev, qty: Number(item.quantity), unit: item.billingUnit });
    }
  } else if (item.primaryEquipmentCode || item.attachmentEquipmentCode) {
    const code = item.primaryEquipmentCode || item.attachmentEquipmentCode;
    rows.push({ code, name: item.primaryEquipmentName || item.attachmentEquipmentName || code, role: item.primaryEquipmentCode ? 'PRIMARY' : 'ATTACHMENT', sharePercent: 100, allocatedRevenue: lineRev, qty: Number(item.quantity), unit: item.billingUnit });
  } else {
    rows.push({ code: item.serviceCode || 'UNASSIGNED', name: item.serviceName || 'General Service', role: 'SERVICE', sharePercent: 100, allocatedRevenue: lineRev, qty: Number(item.quantity), unit: item.billingUnit });
  }
  return rows;
}

export async function generateReport(type, query = {}) {
  if (!REPORT_TYPES.includes(type)) {
    throw Errors.badRequest(`Unsupported report type "${type}". Valid types: ${REPORT_TYPES.join(', ')}`);
  }

  const effectivePeriod =
    type === 'daily-summary' ? 'today' : type === 'weekly-summary' ? 'week' : type === 'seasonal-summary' ? 'season' : query.period || 'season';

  const [seasonConfig, allocationPolicy, utilizationPolicy] = await Promise.all([
    getSettingValue('season_config', {}),
    getSettingValue('revenue_allocation_policy', { mode: 'WEIGHTED', primarySharePercent: 60, attachmentSharePercent: 40 }),
    getSettingValue('utilization_policy', { standardDailyAvailableHours: 8, excludeMaintenanceHours: true }),
  ]);

  const periodInfo = resolveReportingPeriod(
    { period: effectivePeriod, startDate: query.startDate, endDate: query.endDate, seasonConfig },
    new Date()
  );
  const { startUtc, endUtc } = periodInfo;

  let columns = [];
  let rows = [];
  let summary = {};
  let note = null;

  switch (type) {
    case 'daily-summary':
    case 'weekly-summary':
    case 'seasonal-summary': {
      const [invoices, payments, expenses, deposits] = await Promise.all([
        prisma.invoice.findMany({ where: { status: { not: 'CANCELLED' }, issuedAt: { gte: startUtc, lt: endUtc } } }),
        prisma.payment.findMany({ where: { status: 'CONFIRMED', collectedAt: { gte: startUtc, lt: endUtc } } }),
        prisma.expense.findMany({ where: { status: { not: 'VOIDED' }, expenseClass: 'OPERATING', expenseDate: { gte: startUtc, lt: endUtc } } }),
        prisma.depositLedgerEntry.findMany({ where: { createdAt: { gte: startUtc, lt: endUtc } } }),
      ]);
      const earned = invoices.reduce((a, i) => a.plus(roundMoney(i.totalAmount)), ZERO);
      const collected = payments.reduce((a, p) => a.plus(roundMoney(p.amount)), ZERO);
      const opExp = expenses.reduce((a, e) => a.plus(roundMoney(e.amount)), ZERO);
      const depHeld = deposits.reduce((a, d) => a.plus(roundMoney(d.depositCollected)), ZERO);
      const surplus = earned.minus(opExp);

      columns = [
        { key: 'metric', label: 'Metric' },
        { key: 'value', label: 'Amount (INR)' },
        { key: 'notes', label: 'Classification' },
      ];
      rows = [
        { metric: 'Earned Rental Revenue (Invoiced)', value: moneyNum(earned), notes: `${invoices.length} invoices` },
        { metric: 'Confirmed Cash/UPI Collections', value: moneyNum(collected), notes: `${payments.length} receipts` },
        { metric: 'Operating Expenses', value: moneyNum(opExp), notes: `${expenses.length} entries (CAPEX excluded)` },
        { metric: 'Operating Surplus', value: moneyNum(surplus), notes: 'Earned revenue − operating expenses' },
        { metric: 'Security Deposits Collected', value: moneyNum(depHeld), notes: 'LIABILITY (excluded from revenue)' },
      ];
      summary = {
        earnedRevenue: moneyNum(earned),
        totalCollections: moneyNum(collected),
        operatingExpenses: moneyNum(opExp),
        operatingSurplus: moneyNum(surplus),
      };
      break;
    }

    case 'revenue': {
      const invoices = await prisma.invoice.findMany({
        where: { status: { not: 'CANCELLED' }, issuedAt: { gte: startUtc, lt: endUtc } },
        orderBy: { issuedAt: 'desc' },
      });
      columns = [
        { key: 'invoiceNumber', label: 'Invoice #' },
        { key: 'issuedDate', label: 'Issued Date (IST)' },
        { key: 'farmerName', label: 'Farmer' },
        { key: 'villageName', label: 'Village' },
        { key: 'billingType', label: 'Type' },
        { key: 'taxAmount', label: 'Tax (INR)' },
        { key: 'totalAmount', label: 'Earned Revenue (INR)' },
        { key: 'paidAmount', label: 'Paid (INR)' },
        { key: 'outstandingAmount', label: 'Outstanding (INR)' },
        { key: 'status', label: 'Status' },
      ];
      rows = invoices.map((i) => ({
        invoiceNumber: i.invoiceNumber,
        issuedDate: formatIstDisplay(i.issuedAt),
        farmerName: i.farmerNameSnapshot,
        villageName: i.villageNameSnapshot || '—',
        billingType: i.billingType,
        taxAmount: moneyNum(i.taxAmount),
        totalAmount: moneyNum(i.totalAmount),
        paidAmount: moneyNum(i.paidAmount),
        outstandingAmount: moneyNum(i.outstandingAmount),
        status: i.status,
      }));
      summary = {
        earnedRevenue: moneyNum(invoices.reduce((acc, i) => acc.plus(roundMoney(i.totalAmount)), ZERO)),
        collectedAgainstInvoices: moneyNum(invoices.reduce((acc, i) => acc.plus(roundMoney(i.paidAmount)), ZERO)),
        outstandingForPeriod: moneyNum(invoices.reduce((acc, i) => acc.plus(roundMoney(i.outstandingAmount)), ZERO)),
        count: rows.length,
      };
      break;
    }

    case 'collections': {
      const payments = await prisma.payment.findMany({
        where: { status: 'CONFIRMED', collectedAt: { gte: startUtc, lt: endUtc } },
        orderBy: { collectedAt: 'desc' },
      });
      columns = [
        { key: 'paymentNumber', label: 'Receipt #' },
        { key: 'date', label: 'Date (IST)' },
        { key: 'farmerName', label: 'Farmer' },
        { key: 'villageName', label: 'Village' },
        { key: 'method', label: 'Method' },
        { key: 'reference', label: 'Reference / UTR' },
        { key: 'amount', label: 'Collected (INR)' },
        { key: 'allocatedAmount', label: 'Allocated (INR)' },
        { key: 'unallocatedAmount', label: 'Unallocated (INR)' },
      ];
      rows = payments.map((p) => ({
        paymentNumber: p.paymentNumber,
        date: formatIstDisplay(p.collectedAt),
        farmerName: p.farmerNameSnapshot,
        villageName: p.villageNameSnapshot || '—',
        method: p.method,
        reference: p.upiTransactionRef || p.referenceNumber || '—',
        amount: moneyNum(p.amount),
        allocatedAmount: moneyNum(p.allocatedAmount),
        unallocatedAmount: moneyNum(p.unallocatedAmount),
      }));
      summary = {
        totalCollections: moneyNum(payments.reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO)),
        cash: moneyNum(payments.filter((p) => p.method === 'CASH').reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO)),
        upi: moneyNum(payments.filter((p) => p.method === 'UPI').reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO)),
        count: rows.length,
      };
      break;
    }

    case 'outstanding': {
      const invoices = await prisma.invoice.findMany({
        where: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, billingType: { not: 'ADJUSTMENT' }, outstandingAmount: { gt: 0 } },
        orderBy: { dueDate: 'asc' },
      });
      const now = new Date();
      columns = [
        { key: 'invoiceNumber', label: 'Invoice #' },
        { key: 'farmerName', label: 'Farmer' },
        { key: 'villageName', label: 'Village' },
        { key: 'dueDate', label: 'Due Date' },
        { key: 'mandiDate', label: 'Expected Mandi Date' },
        { key: 'totalAmount', label: 'Invoice Total (INR)' },
        { key: 'paidAmount', label: 'Paid (INR)' },
        { key: 'outstandingAmount', label: 'Outstanding (INR)' },
        { key: 'isOverdue', label: 'Overdue?' },
      ];
      rows = invoices.map((i) => ({
        invoiceNumber: i.invoiceNumber,
        farmerName: i.farmerNameSnapshot,
        villageName: i.villageNameSnapshot || '—',
        dueDate: i.dueDate ? formatIstDisplay(i.dueDate) : '—',
        mandiDate: i.expectedMandiDate ? formatIstDisplay(i.expectedMandiDate) : '—',
        totalAmount: moneyNum(i.totalAmount),
        paidAmount: moneyNum(i.paidAmount),
        outstandingAmount: moneyNum(i.outstandingAmount),
        isOverdue: i.dueDate && i.dueDate < now ? 'YES' : 'NO',
      }));
      summary = {
        snapshotTotalOutstanding: moneyNum(invoices.reduce((a, i) => a.plus(roundMoney(i.outstandingAmount)), ZERO)),
        openInvoices: rows.length,
      };
      note = 'LIVE SNAPSHOT: All currently unpaid/partially paid invoices.';
      break;
    }

    case 'village-dues': {
      const invoices = await prisma.invoice.findMany({
        where: { status: { in: ['ISSUED', 'PARTIALLY_PAID'] }, billingType: { not: 'ADJUSTMENT' }, outstandingAmount: { gt: 0 } },
      });
      const now = new Date();
      const map = new Map();
      for (const inv of invoices) {
        const v = inv.villageNameSnapshot || 'Unassigned';
        if (!map.has(v)) map.set(v, { villageName: v, farmers: new Set(), outstanding: ZERO, overdue: ZERO, openCount: 0 });
        const b = map.get(v);
        b.farmers.add(inv.farmerId);
        b.openCount += 1;
        b.outstanding = b.outstanding.plus(roundMoney(inv.outstandingAmount));
        if (inv.dueDate && inv.dueDate < now) b.overdue = b.overdue.plus(roundMoney(inv.outstandingAmount));
      }
      columns = [
        { key: 'villageName', label: 'Village' },
        { key: 'farmerCount', label: 'Farmers' },
        { key: 'openInvoices', label: 'Open Invoices' },
        { key: 'outstandingAmount', label: 'Total Due (INR)' },
        { key: 'overdueAmount', label: 'Overdue (INR)' },
      ];
      rows = Array.from(map.values())
        .map((v) => ({
          villageName: v.villageName,
          farmerCount: v.farmers.size,
          openInvoices: v.openCount,
          outstandingAmount: moneyNum(v.outstanding),
          overdueAmount: moneyNum(v.overdue),
        }))
        .sort((a, b) => b.outstandingAmount - a.outstandingAmount);
      summary = {
        totalDue: moneyNum(rows.reduce((a, r) => a.plus(r.outstandingAmount), ZERO)),
        totalOverdue: moneyNum(rows.reduce((a, r) => a.plus(r.overdueAmount), ZERO)),
      };
      break;
    }

    case 'machine-profitability': {
      const [items, expenses, eqCatalog, eqHours] = await Promise.all([
        prisma.invoiceItem.findMany({
          where: { isActiveBilling: true, sourceType: { in: ['JOB', 'TOOL_RENTAL', 'ADDITIONAL_CHARGE'] }, invoice: { status: { not: 'CANCELLED' }, issuedAt: { gte: startUtc, lt: endUtc } } },
        }),
        prisma.expense.findMany({ where: { expenseClass: 'OPERATING', status: { not: 'VOIDED' }, expenseDate: { gte: startUtc, lt: endUtc } } }),
        listUpstreamEquipmentCatalog(),
        getUpstreamEquipmentHoursSummary({ startUtc, endUtc }),
      ]);
      const hrsMap = new Map(eqHours.map((h) => [h.equipmentCode, h]));
      const periodDays = Math.max(1, Math.round((endUtc.getTime() - startUtc.getTime()) / (24 * 60 * 60 * 1000)));
      const availHrs = periodDays * Number(utilizationPolicy?.standardDailyAvailableHours ?? 8);

      const map = new Map();
      const ensure = (code, name) => {
        if (!map.has(code)) {
          map.set(code, { code, name, jobs: 0, billedHrs: ZERO, rev: ZERO, fuel: ZERO, maint: ZERO, repairs: ZERO, opWages: ZERO });
        }
        return map.get(code);
      };
      for (const eq of eqCatalog) ensure(eq.equipmentCode, eq.name);
      for (const it of items) {
        for (const alloc of applyAllocation(it, allocationPolicy)) {
          const b = ensure(alloc.code, alloc.name);
          b.rev = b.rev.plus(alloc.allocatedRevenue);
          if (alloc.role === 'PRIMARY' || alloc.role === 'SERVICE') {
            b.jobs += 1;
            if (alloc.unit === 'HOUR') b.billedHrs = b.billedHrs.plus(alloc.qty);
          }
        }
      }
      for (const e of expenses) {
        if (!e.equipmentCodeSnapshot) continue;
        const b = ensure(e.equipmentCodeSnapshot, e.equipmentNameSnapshot || e.equipmentCodeSnapshot);
        const amt = roundMoney(e.amount);
        if (e.category === 'DIESEL') b.fuel = b.fuel.plus(amt);
        else if (e.category === 'REPAIRS') b.repairs = b.repairs.plus(amt);
        else if (e.category === 'MAINTENANCE' || e.category === 'SPARE_PARTS') b.maint = b.maint.plus(amt);
        else if (e.category === 'OPERATOR_WAGES') b.opWages = b.opWages.plus(amt);
      }
      columns = [
        { key: 'code', label: 'Equipment Code' },
        { key: 'name', label: 'Equipment Name' },
        { key: 'jobs', label: 'Completed Jobs' },
        { key: 'engineHours', label: 'Engine Hrs' },
        { key: 'billedHours', label: 'Billable Hrs' },
        { key: 'idleHours', label: 'Idle Hrs' },
        { key: 'allocatedRevenue', label: 'Allocated Revenue (INR)' },
        { key: 'fuelCost', label: 'Fuel (INR)' },
        { key: 'maintCost', label: 'Maint/Spares (INR)' },
        { key: 'repairCost', label: 'Repairs (INR)' },
        { key: 'operatingContribution', label: 'Operating Contribution (INR)' },
      ];
      rows = Array.from(map.values())
        .map((b) => {
          const h = hrsMap.get(b.code);
          const engHrs = Number(h?.engineHours || 0);
          const billHrs = Math.max(Number(b.billedHrs.toFixed(2)), Number(h?.billableHours || 0));
          const idleHrs = Math.max(0, Number((availHrs - billHrs).toFixed(1)));
          const totalCost = b.fuel.plus(b.maint).plus(b.repairs).plus(b.opWages);
          return {
            code: b.code,
            name: b.name,
            jobs: b.jobs,
            engineHours: engHrs,
            billedHours: billHrs,
            idleHours: idleHrs,
            allocatedRevenue: moneyNum(b.rev),
            fuelCost: moneyNum(b.fuel),
            maintCost: moneyNum(b.maint),
            repairCost: moneyNum(b.repairs),
            operatingContribution: moneyNum(b.rev.minus(totalCost)),
          };
        })
        .sort((a, b) => b.allocatedRevenue - a.allocatedRevenue);
      summary = {
        totalAllocatedRevenue: moneyNum(rows.reduce((a, r) => a.plus(r.allocatedRevenue), ZERO)),
        totalOperatingContribution: moneyNum(rows.reduce((a, r) => a.plus(r.operatingContribution), ZERO)),
      };
      note = `OPERATING CONTRIBUTION (not Net Profit — excludes depreciation, loan principal & overhead). Multi-machine split: ${allocationPolicy.mode} (${allocationPolicy.primarySharePercent}% primary / ${allocationPolicy.attachmentSharePercent}% attachment). Available hrs baseline: ${utilizationPolicy?.standardDailyAvailableHours ?? 8} hrs/day.`;
      break;
    }

    case 'machine-revenue': {
      const items = await prisma.invoiceItem.findMany({
        where: { isActiveBilling: true, sourceType: { in: ['JOB', 'TOOL_RENTAL', 'ADDITIONAL_CHARGE'] }, invoice: { status: { not: 'CANCELLED' }, issuedAt: { gte: startUtc, lt: endUtc } } },
      });
      const map = new Map();
      for (const it of items) {
        for (const alloc of applyAllocation(it, allocationPolicy)) {
          if (!map.has(alloc.code)) map.set(alloc.code, { code: alloc.code, name: alloc.name, role: alloc.role, revenue: ZERO, lines: 0 });
          const b = map.get(alloc.code);
          b.revenue = b.revenue.plus(alloc.allocatedRevenue);
          b.lines += 1;
        }
      }
      columns = [
        { key: 'code', label: 'Equipment / Service Code' },
        { key: 'name', label: 'Equipment / Service' },
        { key: 'role', label: 'Role' },
        { key: 'lines', label: 'Billed Jobs' },
        { key: 'allocatedRevenue', label: 'Allocated Revenue (INR)' },
      ];
      rows = Array.from(map.values()).map((m) => ({ code: m.code, name: m.name, role: m.role, lines: m.lines, allocatedRevenue: moneyNum(m.revenue) })).sort((a, b) => b.allocatedRevenue - a.allocatedRevenue);
      summary = { totalAllocatedRevenue: moneyNum(rows.reduce((a, r) => a.plus(r.allocatedRevenue), ZERO)), allocationPolicy };
      note = `Allocation policy: ${allocationPolicy.mode} (${allocationPolicy.primarySharePercent}% primary / ${allocationPolicy.attachmentSharePercent}% attachment).`;
      break;
    }

    case 'machine-costs': {
      const expenses = await prisma.expense.findMany({ where: { expenseClass: 'OPERATING', status: { not: 'VOIDED' }, expenseDate: { gte: startUtc, lt: endUtc } } });
      const map = new Map();
      for (const e of expenses) {
        const key = e.equipmentCodeSnapshot || 'GENERAL';
        if (!map.has(key)) map.set(key, { code: key, name: e.equipmentNameSnapshot || key, diesel: ZERO, maintenance: ZERO, other: ZERO, total: ZERO });
        const b = map.get(key);
        const amt = roundMoney(e.amount);
        b.total = b.total.plus(amt);
        if (e.category === 'DIESEL') b.diesel = b.diesel.plus(amt);
        else if (['MAINTENANCE', 'REPAIRS', 'SPARE_PARTS'].includes(e.category)) b.maintenance = b.maintenance.plus(amt);
        else b.other = b.other.plus(amt);
      }
      columns = [
        { key: 'code', label: 'Equipment Code' },
        { key: 'name', label: 'Equipment Name' },
        { key: 'diesel', label: 'Diesel (INR)' },
        { key: 'maintenance', label: 'Maint/Repairs/Spares (INR)' },
        { key: 'other', label: 'Other Operating (INR)' },
        { key: 'total', label: 'Total Running Cost (INR)' },
      ];
      rows = Array.from(map.values()).map((m) => ({ code: m.code, name: m.name, diesel: moneyNum(m.diesel), maintenance: moneyNum(m.maintenance), other: moneyNum(m.other), total: moneyNum(m.total) })).sort((a, b) => b.total - a.total);
      summary = { totalOperatingCost: moneyNum(rows.reduce((a, r) => a.plus(r.total), ZERO)) };
      break;
    }

    case 'machine-utilization':
    case 'idle-equipment': {
      const [eqCatalog, eqHours] = await Promise.all([
        listUpstreamEquipmentCatalog(),
        getUpstreamEquipmentHoursSummary({ startUtc, endUtc }),
      ]);
      const hrsMap = new Map(eqHours.map((h) => [h.equipmentCode, h]));
      const periodDays = Math.max(1, Math.round((endUtc.getTime() - startUtc.getTime()) / (24 * 60 * 60 * 1000)));
      const availHrs = periodDays * Number(utilizationPolicy?.standardDailyAvailableHours ?? 8);
      columns = [
        { key: 'code', label: 'Equipment Code' },
        { key: 'name', label: 'Equipment Name' },
        { key: 'category', label: 'Category' },
        { key: 'condition', label: 'Condition' },
        { key: 'engineHours', label: 'Engine Hrs (Period)' },
        { key: 'utilizedHours', label: 'Utilized Hrs' },
        { key: 'availableHours', label: 'Available Hrs' },
        { key: 'idleHours', label: 'Idle Hrs' },
        { key: 'utilizationPercent', label: 'Utilization %' },
      ];
      rows = eqCatalog.map((eq) => {
        const h = hrsMap.get(eq.equipmentCode);
        const utilized = Number(h?.billableHours || 0);
        const idle = Math.max(0, Number((availHrs - utilized).toFixed(1)));
        const pct = availHrs > 0 ? Math.min(100, Number(((utilized / availHrs) * 100).toFixed(1))) : 0;
        return {
          code: eq.equipmentCode,
          name: eq.name,
          category: eq.category,
          condition: eq.condition,
          engineHours: Number(h?.engineHours || 0),
          utilizedHours: utilized,
          availableHours: availHrs,
          idleHours: idle,
          utilizationPercent: pct,
        };
      });
      if (type === 'idle-equipment') rows = rows.filter((r) => r.utilizedHours === 0);
      summary = { equipmentCount: rows.length, standardDailyAvailableHours: utilizationPolicy?.standardDailyAvailableHours ?? 8 };
      note = `Utilization (%) = Utilized Approved Billable Hours ÷ (${periodDays} days × ${utilizationPolicy?.standardDailyAvailableHours ?? 8} hrs/day).`;
      break;
    }

    case 'operator-payroll': {
      const payrollItems = await prisma.payrollItem.findMany({
        where: { periodEnd: { gte: startUtc, lt: endUtc } },
        include: { payroll: { select: { payrollNumber: true, periodLabel: true, status: true } } },
        orderBy: { createdAt: 'desc' },
      });
      columns = [
        { key: 'payrollNumber', label: 'Payroll #' },
        { key: 'periodLabel', label: 'Period' },
        { key: 'operatorName', label: 'Operator' },
        { key: 'payableHours', label: 'Approved Payable Hrs' },
        { key: 'overtimeHours', label: 'Overtime Hrs' },
        { key: 'hourlyWage', label: 'Hourly Wage (INR)' },
        { key: 'netAmount', label: 'Net Payable (INR)' },
        { key: 'paymentStatus', label: 'Status' },
      ];
      rows = payrollItems.map((i) => ({
        payrollNumber: i.payroll.payrollNumber,
        periodLabel: i.payroll.periodLabel,
        operatorName: i.operatorNameSnapshot,
        payableHours: Number(i.approvedPayableHours),
        overtimeHours: Number(i.overtimeHours),
        hourlyWage: moneyNum(i.hourlyWage),
        netAmount: moneyNum(i.netAmount),
        paymentStatus: i.paymentStatus,
      }));
      summary = {
        totalPayableHours: Number(payrollItems.reduce((a, i) => a.plus(i.approvedPayableHours), ZERO).toFixed(2)),
        totalNetPayroll: moneyNum(payrollItems.reduce((a, i) => a.plus(roundMoney(i.netAmount)), ZERO)),
      };
      break;
    }

    case 'fuel-costs': {
      const expenses = await prisma.expense.findMany({ where: { category: 'DIESEL', status: { not: 'VOIDED' }, expenseDate: { gte: startUtc, lt: endUtc } }, orderBy: { expenseDate: 'desc' } });
      columns = [
        { key: 'expenseNumber', label: 'Expense #' },
        { key: 'date', label: 'Date (IST)' },
        { key: 'equipment', label: 'Equipment' },
        { key: 'quantity', label: 'Litres' },
        { key: 'unitCost', label: 'Rate/L (INR)' },
        { key: 'amount', label: 'Total Cost (INR)' },
        { key: 'source', label: 'Source Module' },
      ];
      rows = expenses.map((e) => ({
        expenseNumber: e.expenseNumber,
        date: formatIstDisplay(e.expenseDate),
        equipment: e.equipmentCodeSnapshot || '—',
        quantity: e.quantity ? Number(e.quantity) : '—',
        unitCost: e.unitCost ? moneyNum(e.unitCost) : '—',
        amount: moneyNum(e.amount),
        source: e.sourceModule,
      }));
      summary = {
        totalFuelCost: moneyNum(expenses.reduce((a, e) => a.plus(roundMoney(e.amount)), ZERO)),
        totalLitres: Number(expenses.reduce((a, e) => a.plus(e.quantity || ZERO), ZERO).toFixed(2)),
      };
      break;
    }

    case 'maintenance-expenses': {
      const expenses = await prisma.expense.findMany({
        where: { category: { in: ['MAINTENANCE', 'REPAIRS', 'SPARE_PARTS'] }, status: { not: 'VOIDED' }, expenseDate: { gte: startUtc, lt: endUtc } },
        orderBy: { expenseDate: 'desc' },
      });
      columns = [
        { key: 'expenseNumber', label: 'Expense #' },
        { key: 'date', label: 'Date (IST)' },
        { key: 'category', label: 'Category' },
        { key: 'equipment', label: 'Equipment' },
        { key: 'vendor', label: 'Vendor' },
        { key: 'amount', label: 'Amount (INR)' },
        { key: 'source', label: 'Source' },
      ];
      rows = expenses.map((e) => ({
        expenseNumber: e.expenseNumber,
        date: formatIstDisplay(e.expenseDate),
        category: e.category,
        equipment: e.equipmentCodeSnapshot || '—',
        vendor: e.vendorName || '—',
        amount: moneyNum(e.amount),
        source: e.sourceModule,
      }));
      summary = { totalMaintenanceCost: moneyNum(expenses.reduce((a, e) => a.plus(roundMoney(e.amount)), ZERO)) };
      break;
    }

    case 'subsidy-claims': {
      const subsidies = await prisma.subsidyClaim.findMany({ orderBy: { createdAt: 'desc' } });
      columns = [
        { key: 'claimNumber', label: 'Claim #' },
        { key: 'equipment', label: 'Equipment' },
        { key: 'eligible', label: 'Eligible Cost (INR)' },
        { key: 'pct', label: 'Rate %' },
        { key: 'expected', label: 'Expected (INR)' },
        { key: 'approved', label: 'Approved (INR)' },
        { key: 'received', label: 'Received (INR)' },
        { key: 'pending', label: 'Pending (INR)' },
        { key: 'status', label: 'Status' },
      ];
      rows = subsidies.map((s) => {
        const target = s.approvedAmount ?? s.expectedSubsidyAmount;
        const pending = roundMoney(target).minus(roundMoney(s.receivedAmount));
        return {
          claimNumber: s.claimNumber,
          equipment: s.equipmentNameSnapshot,
          eligible: moneyNum(s.eligiblePurchaseAmount),
          pct: Number(s.subsidyPercentage),
          expected: moneyNum(s.expectedSubsidyAmount),
          approved: s.approvedAmount ? moneyNum(s.approvedAmount) : 0,
          received: moneyNum(s.receivedAmount),
          pending: s.status === 'REJECTED' ? 0 : moneyNum(pending.lt(ZERO) ? ZERO : pending),
          status: s.status,
        };
      });
      summary = {
        expectedTotal: moneyNum(rows.reduce((a, r) => a.plus(r.expected), ZERO)),
        receivedTotal: moneyNum(rows.reduce((a, r) => a.plus(r.received), ZERO)),
        pendingTotal: moneyNum(rows.reduce((a, r) => a.plus(r.pending), ZERO)),
      };
      break;
    }

    case 'deposit-liabilities': {
      const entries = await prisma.depositLedgerEntry.findMany({ orderBy: { createdAt: 'desc' } });
      columns = [
        { key: 'settlementNumber', label: 'Settlement #' },
        { key: 'toolRentalCode', label: 'Tool Rental' },
        { key: 'farmerName', label: 'Farmer' },
        { key: 'depositCollected', label: 'Collected (INR)' },
        { key: 'depositDeduction', label: 'Deducted Damage (INR)' },
        { key: 'depositRefundDue', label: 'Refund Due (INR)' },
        { key: 'depositRefundConfirmed', label: 'Refunded (INR)' },
        { key: 'status', label: 'Status' },
      ];
      rows = entries.map((e) => ({
        settlementNumber: e.settlementNumber,
        toolRentalCode: e.toolRentalCode || e.toolRentalId,
        farmerName: e.farmerNameSnapshot,
        depositCollected: moneyNum(e.depositCollected),
        depositDeduction: moneyNum(e.depositDeduction),
        depositRefundDue: moneyNum(e.depositRefundDue),
        depositRefundConfirmed: moneyNum(e.depositRefundConfirmed),
        status: e.status,
      }));
      summary = {
        totalCollected: moneyNum(rows.reduce((a, r) => a.plus(r.depositCollected), ZERO)),
        totalDeducted: moneyNum(rows.reduce((a, r) => a.plus(r.depositDeduction), ZERO)),
        totalRefunded: moneyNum(rows.reduce((a, r) => a.plus(r.depositRefundConfirmed), ZERO)),
      };
      note = 'Refundable security deposits are LIABILITIES, never rental revenue.';
      break;
    }

    case 'loans-subsidies': {
      const [loans, subsidies] = await Promise.all([
        prisma.loan.findMany({ orderBy: { createdAt: 'desc' } }),
        prisma.subsidyClaim.findMany({ orderBy: { createdAt: 'desc' } }),
      ]);
      columns = [
        { key: 'type', label: 'Type' },
        { key: 'reference', label: 'Ref #' },
        { key: 'equipment', label: 'Equipment' },
        { key: 'principalOrPurchase', label: 'Principal / Eligible (INR)' },
        { key: 'paidOrExpected', label: 'Principal Paid / Expected (INR)' },
        { key: 'outstandingOrReceived', label: 'Outstanding / Received (INR)' },
        { key: 'status', label: 'Status' },
      ];
      rows = [
        ...loans.map((l) => ({ type: 'LOAN', reference: l.loanNumber, equipment: l.equipmentNameSnapshot, principalOrPurchase: moneyNum(l.principalAmount), paidOrExpected: moneyNum(l.totalPrincipalPaid), outstandingOrReceived: moneyNum(l.outstandingPrincipal), status: l.status })),
        ...subsidies.map((s) => ({ type: 'SUBSIDY', reference: s.claimNumber, equipment: s.equipmentNameSnapshot, principalOrPurchase: moneyNum(s.eligiblePurchaseAmount), paidOrExpected: moneyNum(s.expectedSubsidyAmount), outstandingOrReceived: moneyNum(s.receivedAmount), status: s.status })),
      ];
      summary = {
        outstandingLoanPrincipal: moneyNum(loans.reduce((a, l) => a.plus(roundMoney(l.outstandingPrincipal)), ZERO)),
        expectedSubsidy: moneyNum(subsidies.filter((s) => s.status !== 'REJECTED').reduce((a, s) => a.plus(roundMoney(s.expectedSubsidyAmount)), ZERO)),
        receivedSubsidy: moneyNum(subsidies.filter((s) => ['PARTIALLY_RECEIVED', 'RECEIVED'].includes(s.status)).reduce((a, s) => a.plus(roundMoney(s.receivedAmount)), ZERO)),
      };
      break;
    }
  }

  return {
    type,
    filter: {
      period: periodInfo.period,
      label: periodInfo.label,
      startDateIst: periodInfo.startDateIst,
      endDateIst: periodInfo.endDateIst,
    },
    columns,
    rows,
    summary,
    note,
  };
}

export async function exportReportCsv(type, query = {}) {
  const report = await generateReport(type, query);
  return {
    filename: `dharti-${type}-${report.filter.startDateIst}-to-${report.filter.endDateIst}.csv`,
    csv: toCsv(report.columns, report.rows),
  };
}
