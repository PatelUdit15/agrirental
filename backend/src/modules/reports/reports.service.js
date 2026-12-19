import { prisma } from '../../config/db.js';
import { ZERO, roundMoney, moneyNum } from '../../shared/decimal.js';
import { resolveReportingPeriod, formatIstDisplay, getIstStartOfTodayUtc } from '../../shared/dates.js';
import { toCsv } from '../../shared/csv.js';
import { Errors } from '../../shared/AppError.js';
import { getSettingValue } from '../admin/admin.service.js';
import {
  listUpstreamEquipmentCatalog,
  getUpstreamEquipmentHoursSummary,
  getUpstreamDowntimeByEquipment,
} from '../integrations/upstreamAdapter.js';

export const REPORT_TYPES = [
  'daily-summary',
  'weekly-summary',
  'seasonal-summary',
  'revenue',
  'collections',
  'outstanding',
  'village-dues',
  'expense-summary',
  'cash-movement',
  'machine-profitability',
  'machine-revenue',
  'machine-costs',
  'machine-utilization',
  'idle-equipment',
  'service-revenue',
  'village-revenue',
  'farmer-revenue',
  'operator-payroll',
  'fuel-costs',
  'maintenance-expenses',
  'breakdown-costs',
  'loans-subsidies',
  'emi-schedule',
  'subsidy-claims',
  'deposit-liabilities',
  'deposit-refunds',
  'soybean-season',
  'wheat-season',
  'seasonal-comparison',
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
    type === 'daily-summary'
      ? 'today'
      : type === 'weekly-summary'
      ? 'week'
      : type === 'seasonal-summary'
      ? 'season'
      : type === 'soybean-season'
      ? 'soybean'
      : type === 'wheat-season'
      ? 'wheat'
      : query.period || 'season';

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
    case 'seasonal-summary':
    case 'soybean-season':
    case 'wheat-season': {
      const [invoices, payments, expenses, deposits] = await Promise.all([
        // Invariant: exclude DRAFT/CANCELLED; keep signed ADJUSTMENT invoices in revenue sums.
        prisma.invoice.findMany({ where: { status: { notIn: ['CANCELLED', 'DRAFT'] }, issuedAt: { gte: startUtc, lt: endUtc } } }),
        prisma.payment.findMany({ where: { status: 'CONFIRMED', collectedAt: { gte: startUtc, lt: endUtc } } }),
        prisma.expense.findMany({ where: { status: { notIn: ['VOIDED', 'REJECTED'] }, expenseClass: 'OPERATING', expenseDate: { gte: startUtc, lt: endUtc } } }),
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
        where: { status: { notIn: ['CANCELLED', 'DRAFT'] }, issuedAt: { gte: startUtc, lt: endUtc } },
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
      const istTodayStartUtc = getIstStartOfTodayUtc();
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
        isOverdue: i.dueDate && i.dueDate < istTodayStartUtc ? 'YES' : 'NO',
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
      const istTodayStartUtc = getIstStartOfTodayUtc();
      const map = new Map();
      for (const inv of invoices) {
        const v = inv.villageNameSnapshot || 'Unassigned';
        if (!map.has(v)) map.set(v, { villageName: v, farmers: new Set(), outstanding: ZERO, overdue: ZERO, openCount: 0 });
        const b = map.get(v);
        b.farmers.add(inv.farmerId);
        b.openCount += 1;
        b.outstanding = b.outstanding.plus(roundMoney(inv.outstandingAmount));
        if (inv.dueDate && inv.dueDate < istTodayStartUtc) b.overdue = b.overdue.plus(roundMoney(inv.outstandingAmount));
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
      note = 'LIVE SNAPSHOT: Current unpaid/partially paid balances grouped by village.';
      break;
    }

    case 'machine-profitability': {
      const [items, expenses, eqCatalog, eqHours, eqDowntime] = await Promise.all([
        prisma.invoiceItem.findMany({
          where: { isActiveBilling: true, sourceType: { in: ['JOB', 'TOOL_RENTAL', 'ADDITIONAL_CHARGE'] }, invoice: { status: { notIn: ['CANCELLED', 'DRAFT'] }, issuedAt: { gte: startUtc, lt: endUtc } } },
        }),
        prisma.expense.findMany({ where: { expenseClass: 'OPERATING', status: { notIn: ['VOIDED', 'REJECTED'] }, expenseDate: { gte: startUtc, lt: endUtc } } }),
        listUpstreamEquipmentCatalog(),
        getUpstreamEquipmentHoursSummary({ startUtc, endUtc }),
        getUpstreamDowntimeByEquipment({ startUtc, endUtc }),
      ]);
      const hrsMap = new Map(eqHours.map((h) => [h.equipmentCode, h]));
      const dtMap = new Map(eqDowntime.map((d) => [d.equipmentCode, d]));
      const periodDays = Math.max(1, Math.round((endUtc.getTime() - startUtc.getTime()) / (24 * 60 * 60 * 1000)));
      const baseAvailHrs = periodDays * Number(utilizationPolicy?.standardDailyAvailableHours ?? 8);
      const excludeDowntime = utilizationPolicy?.excludeMaintenanceHours !== false;

      const map = new Map();
      const ensure = (code, name) => {
        if (!map.has(code)) {
          map.set(code, { code, name, jobSet: new Set(), billedHrs: ZERO, rev: ZERO, fuel: ZERO, maint: ZERO, repairs: ZERO, opWages: ZERO, otherCost: ZERO });
        }
        return map.get(code);
      };
      for (const eq of eqCatalog) ensure(eq.equipmentCode, eq.name);
      for (const it of items) {
        const jobRef = it.sourceId || it.id;
        for (const alloc of applyAllocation(it, allocationPolicy)) {
          const b = ensure(alloc.code, alloc.name);
          b.rev = b.rev.plus(alloc.allocatedRevenue);
          if (alloc.role === 'PRIMARY' || alloc.role === 'SERVICE') {
            b.jobSet.add(jobRef);
            if (alloc.unit === 'HOUR') b.billedHrs = b.billedHrs.plus(alloc.qty);
          } else {
            b.jobSet.add(jobRef);
          }
        }
      }
      for (const e of expenses) {
        if (!e.equipmentCodeSnapshot) continue;
        const b = ensure(e.equipmentCodeSnapshot, e.equipmentNameSnapshot || e.equipmentCodeSnapshot);
        const amt = roundMoney(e.amount);
        if (e.category === 'DIESEL') b.fuel = b.fuel.plus(amt);
        else if (e.category === 'REPAIRS') b.repairs = b.repairs.plus(amt);
        else if (['MAINTENANCE', 'SPARE_PARTS', 'LUBRICANTS'].includes(e.category)) b.maint = b.maint.plus(amt);
        else if (e.category === 'OPERATOR_WAGES') b.opWages = b.opWages.plus(amt);
        else b.otherCost = b.otherCost.plus(amt);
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
        { key: 'maintCost', label: 'Maint/Spares/Lube (INR)' },
        { key: 'repairCost', label: 'Repairs (INR)' },
        { key: 'otherCost', label: 'Other Operating (INR)' },
        { key: 'operatingContribution', label: 'Operating Contribution (INR)' },
      ];
      rows = Array.from(map.values())
        .map((b) => {
          const h = hrsMap.get(b.code);
          const dt = dtMap.get(b.code);
          const engHrs = Number(h?.engineHours || 0);
          const billHrs = Math.max(Number(b.billedHrs.toFixed(2)), Number(h?.billableHours || 0));
          const availHrs = Math.max(0, baseAvailHrs - (excludeDowntime ? Number(dt?.breakdownHours || 0) : 0));
          const idleHrs = Math.max(0, Number((availHrs - billHrs).toFixed(1)));
          const totalCost = b.fuel.plus(b.maint).plus(b.repairs).plus(b.opWages).plus(b.otherCost);
          return {
            code: b.code,
            name: b.name,
            jobs: b.jobSet.size,
            engineHours: engHrs,
            billedHours: billHrs,
            idleHours: idleHrs,
            allocatedRevenue: moneyNum(b.rev),
            fuelCost: moneyNum(b.fuel),
            maintCost: moneyNum(b.maint),
            repairCost: moneyNum(b.repairs),
            otherCost: moneyNum(b.otherCost),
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
        where: { isActiveBilling: true, sourceType: { in: ['JOB', 'TOOL_RENTAL', 'ADDITIONAL_CHARGE'] }, invoice: { status: { notIn: ['CANCELLED', 'DRAFT'] }, issuedAt: { gte: startUtc, lt: endUtc } } },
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
      const expenses = await prisma.expense.findMany({ where: { expenseClass: 'OPERATING', status: { notIn: ['VOIDED', 'REJECTED'] }, expenseDate: { gte: startUtc, lt: endUtc } } });
      const map = new Map();
      for (const e of expenses) {
        const key = e.equipmentCodeSnapshot || 'GENERAL';
        if (!map.has(key)) map.set(key, { code: key, name: e.equipmentNameSnapshot || key, diesel: ZERO, maintenance: ZERO, other: ZERO, total: ZERO });
        const b = map.get(key);
        const amt = roundMoney(e.amount);
        b.total = b.total.plus(amt);
        if (e.category === 'DIESEL') b.diesel = b.diesel.plus(amt);
        else if (['MAINTENANCE', 'REPAIRS', 'SPARE_PARTS', 'LUBRICANTS'].includes(e.category)) b.maintenance = b.maintenance.plus(amt);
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
      const [eqCatalog, eqHours, eqDowntime, billedItems] = await Promise.all([
        listUpstreamEquipmentCatalog(),
        getUpstreamEquipmentHoursSummary({ startUtc, endUtc }),
        getUpstreamDowntimeByEquipment({ startUtc, endUtc }),
        prisma.invoiceItem.findMany({
          where: {
            isActiveBilling: true,
            sourceType: { in: ['JOB', 'TOOL_RENTAL', 'ADDITIONAL_CHARGE'] },
            invoice: { status: { notIn: ['CANCELLED', 'DRAFT'] }, issuedAt: { gte: startUtc, lt: endUtc } },
          },
          select: { id: true, sourceId: true, primaryEquipmentCode: true, attachmentEquipmentCode: true },
        }),
      ]);
      const hrsMap = new Map(eqHours.map((h) => [h.equipmentCode, h]));
      const dtMap = new Map(eqDowntime.map((d) => [d.equipmentCode, d]));
      const jobsByCode = new Map();
      for (const it of billedItems) {
        const ref = it.sourceId || it.id;
        for (const code of [it.primaryEquipmentCode, it.attachmentEquipmentCode]) {
          if (!code) continue;
          if (!jobsByCode.has(code)) jobsByCode.set(code, new Set());
          jobsByCode.get(code).add(ref);
        }
      }
      const periodDays = Math.max(1, Math.round((endUtc.getTime() - startUtc.getTime()) / (24 * 60 * 60 * 1000)));
      const baseAvailHrs = periodDays * Number(utilizationPolicy?.standardDailyAvailableHours ?? 8);
      const excludeDowntime = utilizationPolicy?.excludeMaintenanceHours !== false;
      columns = [
        { key: 'code', label: 'Equipment Code' },
        { key: 'name', label: 'Equipment Name' },
        { key: 'category', label: 'Category' },
        { key: 'condition', label: 'Condition' },
        { key: 'completedJobs', label: 'Completed Jobs' },
        { key: 'engineHours', label: 'Engine Hrs (Period)' },
        { key: 'utilizedHours', label: 'Utilized Hrs' },
        { key: 'availableHours', label: 'Available Hrs' },
        { key: 'idleHours', label: 'Idle Hrs' },
        { key: 'utilizationPercent', label: 'Utilization %' },
      ];
      rows = eqCatalog
        .filter((eq) => eq.isActive && eq.condition !== 'RETIRED')
        .map((eq) => {
          const h = hrsMap.get(eq.equipmentCode);
          const dt = dtMap.get(eq.equipmentCode);
          const utilized = Number(h?.billableHours || 0);
          const availHrs = Math.max(0, baseAvailHrs - (excludeDowntime ? Number(dt?.breakdownHours || 0) : 0));
          const idle = Math.max(0, Number((availHrs - utilized).toFixed(1)));
          const pct = availHrs > 0 ? Math.min(100, Number(((utilized / availHrs) * 100).toFixed(1))) : 0;
          const completedJobs = jobsByCode.get(eq.equipmentCode)?.size || 0;
          return {
            code: eq.equipmentCode,
            name: eq.name,
            category: eq.category,
            condition: eq.condition,
            completedJobs,
            engineHours: Number(h?.engineHours || 0),
            utilizedHours: utilized,
            availableHours: availHrs,
            idleHours: idle,
            utilizationPercent: pct,
          };
        });
      if (type === 'idle-equipment') rows = rows.filter((r) => r.utilizedHours === 0 && r.completedJobs === 0);
      summary = { equipmentCount: rows.length, standardDailyAvailableHours: utilizationPolicy?.standardDailyAvailableHours ?? 8 };
      note = `Utilization (%) = Utilized Approved Billable Hours ÷ (${periodDays} days × ${utilizationPolicy?.standardDailyAvailableHours ?? 8} hrs/day${excludeDowntime ? ' − Breakdown Downtime Hours' : ''}). Retired/inactive equipment excluded; acre-billed equipment with completed jobs is excluded from idle-equipment.`;
      break;
    }

    case 'operator-payroll': {
      const payrollItems = await prisma.payrollItem.findMany({
        where: {
          periodEnd: { gte: startUtc, lt: endUtc },
          paymentStatus: { not: 'CANCELLED' },
          payroll: { status: { not: 'CANCELLED' } },
        },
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
      const expenses = await prisma.expense.findMany({ where: { category: 'DIESEL', status: { notIn: ['VOIDED', 'REJECTED'] }, expenseDate: { gte: startUtc, lt: endUtc } }, orderBy: { expenseDate: 'desc' } });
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
        where: { category: { in: ['MAINTENANCE', 'REPAIRS', 'SPARE_PARTS', 'LUBRICANTS'] }, status: { notIn: ['VOIDED', 'REJECTED'] }, expenseDate: { gte: startUtc, lt: endUtc } },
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
      const activeRows = rows.filter((r) => r.status !== 'REJECTED');
      summary = {
        expectedTotal: moneyNum(activeRows.reduce((a, r) => a.plus(r.expected), ZERO)),
        receivedTotal: moneyNum(activeRows.filter((r) => ['PARTIALLY_RECEIVED', 'RECEIVED'].includes(r.status)).reduce((a, r) => a.plus(r.received), ZERO)),
        pendingTotal: moneyNum(activeRows.reduce((a, r) => a.plus(r.pending), ZERO)),
      };
      note = 'LIVE SNAPSHOT: All subsidy claims (totals exclude REJECTED claims).';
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
      note = 'LIVE SNAPSHOT: Refundable security deposits are LIABILITIES, never rental revenue.';
      break;
    }

    case 'expense-summary': {
      const expenses = await prisma.expense.findMany({
        where: { status: { notIn: ['VOIDED', 'REJECTED'] }, expenseDate: { gte: startUtc, lt: endUtc } },
        orderBy: { expenseDate: 'desc' },
      });
      columns = [
        { key: 'expenseNumber', label: 'Expense #' },
        { key: 'date', label: 'Date (IST)' },
        { key: 'category', label: 'Category' },
        { key: 'expenseClass', label: 'Class' },
        { key: 'equipment', label: 'Equipment' },
        { key: 'amount', label: 'Amount (INR)' },
        { key: 'source', label: 'Source' },
        { key: 'status', label: 'Status' },
      ];
      rows = expenses.map((e) => ({
        expenseNumber: e.expenseNumber,
        date: formatIstDisplay(e.expenseDate),
        category: e.category,
        expenseClass: e.expenseClass,
        equipment: e.equipmentCodeSnapshot || '—',
        amount: moneyNum(e.amount),
        source: e.sourceModule,
        status: e.status,
      }));
      summary = {
        totalOperating: moneyNum(expenses.filter((e) => e.expenseClass === 'OPERATING').reduce((a, e) => a.plus(roundMoney(e.amount)), ZERO)),
        totalCapital: moneyNum(expenses.filter((e) => e.expenseClass === 'CAPITAL').reduce((a, e) => a.plus(roundMoney(e.amount)), ZERO)),
      };
      break;
    }

    case 'cash-movement': {
      const txns = await prisma.financialTransaction.findMany({
        where: { affectsCashFlow: true, occurredAt: { gte: startUtc, lt: endUtc } },
        orderBy: { occurredAt: 'desc' },
      });
      columns = [
        { key: 'txnNumber', label: 'Txn #' },
        { key: 'date', label: 'Date (IST)' },
        { key: 'type', label: 'Type' },
        { key: 'direction', label: 'Direction' },
        { key: 'description', label: 'Description' },
        { key: 'amount', label: 'Amount (INR)' },
      ];
      rows = txns.map((t) => ({
        txnNumber: t.txnNumber,
        date: formatIstDisplay(t.occurredAt),
        type: t.type,
        direction: t.direction,
        description: t.description,
        amount: moneyNum(t.amount),
      }));
      const inflow = txns.filter((t) => t.direction === 'CREDIT').reduce((a, t) => a.plus(roundMoney(t.amount)), ZERO);
      const outflow = txns.filter((t) => t.direction === 'DEBIT').reduce((a, t) => a.plus(roundMoney(t.amount)), ZERO);
      summary = { totalInflow: moneyNum(inflow), totalOutflow: moneyNum(outflow), netCashMovement: moneyNum(inflow.minus(outflow)) };
      break;
    }

    case 'deposit-refunds': {
      const entries = await prisma.depositLedgerEntry.findMany({
        where: { status: { in: ['SETTLED_PENDING_REFUND', 'REFUNDED'] } },
        orderBy: { updatedAt: 'desc' },
      });
      columns = [
        { key: 'settlementNumber', label: 'Settlement #' },
        { key: 'farmerName', label: 'Farmer' },
        { key: 'refundDue', label: 'Refund Due (INR)' },
        { key: 'refundConfirmed', label: 'Refund Confirmed (INR)' },
        { key: 'method', label: 'Method' },
        { key: 'reference', label: 'Reference' },
        { key: 'status', label: 'Status' },
      ];
      rows = entries.map((e) => ({
        settlementNumber: e.settlementNumber,
        farmerName: e.farmerNameSnapshot,
        refundDue: moneyNum(e.depositRefundDue),
        refundConfirmed: moneyNum(e.depositRefundConfirmed),
        method: e.refundMethod || '—',
        reference: e.refundReference || '—',
        status: e.status,
      }));
      summary = {
        pendingRefunds: moneyNum(entries.filter((e) => e.status === 'SETTLED_PENDING_REFUND').reduce((a, e) => a.plus(roundMoney(e.depositRefundDue)), ZERO)),
        confirmedRefunds: moneyNum(entries.filter((e) => e.status === 'REFUNDED').reduce((a, e) => a.plus(roundMoney(e.depositRefundConfirmed)), ZERO)),
      };
      note = 'LIVE SNAPSHOT: Pending and confirmed deposit refunds.';
      break;
    }

    case 'service-revenue': {
      const items = await prisma.invoiceItem.findMany({
        where: { isActiveBilling: true, sourceType: { in: ['JOB', 'TOOL_RENTAL', 'ADDITIONAL_CHARGE'] }, invoice: { status: { notIn: ['CANCELLED', 'DRAFT'] }, issuedAt: { gte: startUtc, lt: endUtc } } },
      });
      const map = new Map();
      for (const it of items) {
        const key = it.serviceName || it.serviceCode || 'Other';
        if (!map.has(key)) map.set(key, { serviceName: key, lines: 0, revenue: ZERO });
        const b = map.get(key);
        b.lines += 1;
        b.revenue = b.revenue.plus(roundMoney(it.lineTotal));
      }
      columns = [
        { key: 'serviceName', label: 'Rental Service' },
        { key: 'lines', label: 'Billed Jobs' },
        { key: 'revenue', label: 'Revenue (INR)' },
      ];
      rows = Array.from(map.values()).map((s) => ({ serviceName: s.serviceName, lines: s.lines, revenue: moneyNum(s.revenue) })).sort((a, b) => b.revenue - a.revenue);
      summary = { totalServiceRevenue: moneyNum(rows.reduce((a, r) => a.plus(r.revenue), ZERO)) };
      break;
    }

    case 'village-revenue':
    case 'farmer-revenue': {
      const invoices = await prisma.invoice.findMany({
        where: { status: { notIn: ['CANCELLED', 'DRAFT'] }, issuedAt: { gte: startUtc, lt: endUtc } },
      });
      const map = new Map();
      for (const i of invoices) {
        const key = type === 'village-revenue' ? i.villageNameSnapshot || 'Unassigned' : i.farmerId;
        const label = type === 'village-revenue' ? i.villageNameSnapshot || 'Unassigned' : i.farmerNameSnapshot;
        if (!map.has(key)) map.set(key, { key, label, invoices: 0, revenue: ZERO, collected: ZERO, outstanding: ZERO });
        const b = map.get(key);
        if (i.billingType !== 'ADJUSTMENT') {
          b.invoices += 1;
          b.collected = b.collected.plus(roundMoney(i.paidAmount));
          b.outstanding = b.outstanding.plus(roundMoney(i.outstandingAmount));
        }
        b.revenue = b.revenue.plus(roundMoney(i.totalAmount));
      }
      columns =
        type === 'village-revenue'
          ? [
              { key: 'label', label: 'Village' },
              { key: 'invoices', label: 'Invoices' },
              { key: 'revenue', label: 'Earned Revenue (INR)' },
              { key: 'collected', label: 'Collected (INR)' },
              { key: 'outstanding', label: 'Outstanding (INR)' },
            ]
          : [
              { key: 'farmerId', label: 'Farmer ID' },
              { key: 'label', label: 'Farmer' },
              { key: 'invoices', label: 'Invoices' },
              { key: 'revenue', label: 'Earned Revenue (INR)' },
              { key: 'collected', label: 'Collected (INR)' },
              { key: 'outstanding', label: 'Outstanding (INR)' },
            ];
      rows = Array.from(map.values())
        .map((x) => ({
          ...(type === 'farmer-revenue' ? { farmerId: x.key } : {}),
          label: x.label,
          invoices: x.invoices,
          revenue: moneyNum(x.revenue),
          collected: moneyNum(x.collected),
          outstanding: moneyNum(x.outstanding),
        }))
        .sort((a, b) => b.revenue - a.revenue);
      summary = { totalRevenue: moneyNum(rows.reduce((a, r) => a.plus(r.revenue), ZERO)) };
      break;
    }

    case 'breakdown-costs': {
      const expenses = await prisma.expense.findMany({
        where: { category: 'REPAIRS', status: { notIn: ['VOIDED', 'REJECTED'] }, expenseDate: { gte: startUtc, lt: endUtc } },
        orderBy: { expenseDate: 'desc' },
      });
      columns = [
        { key: 'expenseNumber', label: 'Expense #' },
        { key: 'date', label: 'Date (IST)' },
        { key: 'equipment', label: 'Equipment' },
        { key: 'description', label: 'Repair Description' },
        { key: 'amount', label: 'Cost (INR)' },
      ];
      rows = expenses.map((e) => ({ expenseNumber: e.expenseNumber, date: formatIstDisplay(e.expenseDate), equipment: e.equipmentCodeSnapshot || '—', description: e.description, amount: moneyNum(e.amount) }));
      summary = { totalRepairCost: moneyNum(rows.reduce((a, r) => a.plus(r.amount), ZERO)) };
      break;
    }

    case 'emi-schedule': {
      const emis = await prisma.eMIInstallment.findMany({
        include: { loan: { select: { loanNumber: true, lenderName: true, equipmentNameSnapshot: true } } },
        orderBy: { dueDate: 'asc' },
      });
      columns = [
        { key: 'loanNumber', label: 'Loan #' },
        { key: 'equipment', label: 'Equipment' },
        { key: 'installmentNumber', label: '#' },
        { key: 'dueDate', label: 'Due Date' },
        { key: 'principal', label: 'Principal (INR)' },
        { key: 'interest', label: 'Interest Expense (INR)' },
        { key: 'totalEmi', label: 'Total EMI (INR)' },
        { key: 'status', label: 'Status' },
      ];
      rows = emis.map((e) => ({
        loanNumber: e.loan.loanNumber,
        equipment: e.loan.equipmentNameSnapshot,
        installmentNumber: e.installmentNumber,
        dueDate: formatIstDisplay(e.dueDate),
        principal: moneyNum(e.principalComponent),
        interest: moneyNum(e.interestComponent),
        totalEmi: moneyNum(e.totalEmi),
        status: e.status,
      }));
      summary = {
        totalPrincipal: moneyNum(rows.reduce((a, r) => a.plus(r.principal), ZERO)),
        totalInterest: moneyNum(rows.reduce((a, r) => a.plus(r.interest), ZERO)),
      };
      note = 'LIVE SNAPSHOT: Full EMI repayment schedule across all active and historical loans.';
      break;
    }

    case 'seasonal-comparison': {
      const { getSeasonalComparison } = await import('../dashboard/analytics.service.js');
      const cmp = await getSeasonalComparison();
      columns = [
        { key: 'label', label: 'Season' },
        { key: 'startDateIst', label: 'Start' },
        { key: 'endDateIst', label: 'End' },
        { key: 'invoiceCount', label: 'Invoices' },
        { key: 'revenue', label: 'Revenue (INR)' },
        { key: 'collections', label: 'Collections (INR)' },
        { key: 'operatingExpenses', label: 'Operating Expenses (INR)' },
        { key: 'operatingSurplus', label: 'Operating Surplus (INR)' },
        { key: 'outstandingReceivables', label: 'Outstanding (INR)' },
      ];
      rows = cmp.seasons;
      summary = cmp.comparison;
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
      note = 'LIVE SNAPSHOT: Current loan principal balances and government subsidy claim status.';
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
