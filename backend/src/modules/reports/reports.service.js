import { prisma } from '../../config/db.js';
import { ZERO, roundMoney, moneyNum } from '../../shared/decimal.js';
import { resolveReportingPeriod, formatIstDisplay } from '../../shared/dates.js';
import { toCsv } from '../../shared/csv.js';
import { Errors } from '../../shared/AppError.js';
import { getSettingValue } from '../admin/admin.service.js';

export const REPORT_TYPES = [
  'revenue',
  'collections',
  'outstanding',
  'village-dues',
  'machine-revenue',
  'machine-costs',
  'machine-utilization',
  'idle-equipment',
  'operator-payroll',
  'fuel-costs',
  'maintenance-expenses',
  'loans-subsidies',
];

function applyAllocation(item, policy) {
  const lineRev = roundMoney(item.lineTotal);
  const rows = [];
  if (item.primaryEquipmentCode && item.attachmentEquipmentCode) {
    const pPct = policy.mode === 'PRIMARY_ONLY' ? 100 : Number(policy.primarySharePercent ?? 60);
    const aPct = policy.mode === 'PRIMARY_ONLY' ? 0 : 100 - pPct;
    const pRev = roundMoney(lineRev.mul(pPct).div(100));
    const aRev = roundMoney(lineRev.minus(pRev));
    rows.push({
      code: item.primaryEquipmentCode,
      name: item.primaryEquipmentName || item.primaryEquipmentCode,
      role: 'PRIMARY',
      sharePercent: pPct,
      allocatedRevenue: pRev,
      qty: Number(item.quantity),
      unit: item.billingUnit,
    });
    if (aPct > 0) {
      rows.push({
        code: item.attachmentEquipmentCode,
        name: item.attachmentEquipmentName || item.attachmentEquipmentCode,
        role: 'ATTACHMENT',
        sharePercent: aPct,
        allocatedRevenue: aRev,
        qty: Number(item.quantity),
        unit: item.billingUnit,
      });
    }
  } else if (item.primaryEquipmentCode || item.attachmentEquipmentCode) {
    const code = item.primaryEquipmentCode || item.attachmentEquipmentCode;
    rows.push({
      code,
      name: item.primaryEquipmentName || item.attachmentEquipmentName || code,
      role: item.primaryEquipmentCode ? 'PRIMARY' : 'ATTACHMENT',
      sharePercent: 100,
      allocatedRevenue: lineRev,
      qty: Number(item.quantity),
      unit: item.billingUnit,
    });
  } else {
    rows.push({
      code: item.serviceCode || 'UNASSIGNED',
      name: item.serviceName || 'General Service',
      role: 'SERVICE',
      sharePercent: 100,
      allocatedRevenue: lineRev,
      qty: Number(item.quantity),
      unit: item.billingUnit,
    });
  }
  return rows;
}

export async function generateReport(type, query = {}) {
  if (!REPORT_TYPES.includes(type)) {
    throw Errors.badRequest(`Unsupported report type "${type}". Valid types: ${REPORT_TYPES.join(', ')}`);
  }

  const seasonConfig = await getSettingValue('season_config', {});
  const periodInfo = resolveReportingPeriod(
    { period: query.period || 'season', startDate: query.startDate, endDate: query.endDate, seasonConfig },
    new Date()
  );
  const { startUtc, endUtc } = periodInfo;
  const allocationPolicy = (await getSettingValue('revenue_allocation_policy', {
    mode: 'WEIGHTED',
    primarySharePercent: 60,
    attachmentSharePercent: 40,
  })) || { mode: 'WEIGHTED', primarySharePercent: 60, attachmentSharePercent: 40 };

  let columns = [];
  let rows = [];
  let summary = {};
  let note = null;

  switch (type) {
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
      const earned = invoices.reduce((acc, i) => acc.plus(roundMoney(i.totalAmount)), ZERO);
      const paid = invoices.reduce((acc, i) => acc.plus(roundMoney(i.paidAmount)), ZERO);
      const out = invoices.reduce((acc, i) => acc.plus(roundMoney(i.outstandingAmount)), ZERO);
      summary = {
        earnedRevenue: moneyNum(earned),
        collectedAgainstInvoices: moneyNum(paid),
        outstandingForPeriod: moneyNum(out),
        count: rows.length,
      };
      note = 'Earned revenue reflects issued/adjusted invoices in the selected period, strictly separate from cash collections.';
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
      const total = payments.reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO);
      const cash = payments.filter((p) => p.method === 'CASH').reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO);
      const upi = payments.filter((p) => p.method === 'UPI').reduce((acc, p) => acc.plus(roundMoney(p.amount)), ZERO);
      summary = { totalCollections: moneyNum(total), cash: moneyNum(cash), upi: moneyNum(upi), count: rows.length };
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
      note = 'LIVE SNAPSHOT: All currently unpaid/partially paid invoices regardless of issue date.';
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
        { key: 'farmerCount', label: 'Farmers with Dues' },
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

    case 'machine-revenue': {
      const items = await prisma.invoiceItem.findMany({
        where: {
          isActiveBilling: true,
          sourceType: { in: ['JOB', 'TOOL_RENTAL', 'ADDITIONAL_CHARGE'] },
          invoice: { status: { not: 'CANCELLED' }, issuedAt: { gte: startUtc, lt: endUtc } },
        },
      });
      const map = new Map();
      for (const it of items) {
        for (const alloc of applyAllocation(it, allocationPolicy)) {
          if (!map.has(alloc.code)) {
            map.set(alloc.code, { code: alloc.code, name: alloc.name, role: alloc.role, revenue: ZERO, lines: 0 });
          }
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
      rows = Array.from(map.values())
        .map((m) => ({
          code: m.code,
          name: m.name,
          role: m.role,
          lines: m.lines,
          allocatedRevenue: moneyNum(m.revenue),
        }))
        .sort((a, b) => b.allocatedRevenue - a.allocatedRevenue);
      const totalAllocated = rows.reduce((a, r) => a.plus(r.allocatedRevenue), ZERO);
      summary = { totalAllocatedRevenue: moneyNum(totalAllocated), allocationPolicy };
      note = `Allocation policy: ${allocationPolicy.mode} (${allocationPolicy.primarySharePercent}% primary / ${allocationPolicy.attachmentSharePercent}% attachment). Prevents double-counting multi-machine jobs.`;
      break;
    }

    case 'machine-costs': {
      const expenses = await prisma.expense.findMany({
        where: { expenseClass: 'OPERATING', status: { not: 'VOIDED' }, expenseDate: { gte: startUtc, lt: endUtc } },
      });
      const map = new Map();
      for (const e of expenses) {
        const key = e.equipmentCodeSnapshot || 'GENERAL';
        if (!map.has(key)) {
          map.set(key, { code: key, name: e.equipmentNameSnapshot || key, diesel: ZERO, maintenance: ZERO, other: ZERO, total: ZERO });
        }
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
      rows = Array.from(map.values())
        .map((m) => ({
          code: m.code,
          name: m.name,
          diesel: moneyNum(m.diesel),
          maintenance: moneyNum(m.maintenance),
          other: moneyNum(m.other),
          total: moneyNum(m.total),
        }))
        .sort((a, b) => b.total - a.total);
      summary = { totalOperatingCost: moneyNum(rows.reduce((a, r) => a.plus(r.total), ZERO)) };
      note = 'Includes only OPERATING expenses. Capital purchases and loan principal repayments are excluded.';
      break;
    }

    case 'machine-utilization':
    case 'idle-equipment': {
      const items = await prisma.invoiceItem.findMany({
        where: {
          isActiveBilling: true,
          sourceType: 'JOB',
          invoice: { status: { not: 'CANCELLED' }, issuedAt: { gte: startUtc, lt: endUtc } },
        },
      });
      const map = new Map();
      for (const it of items) {
        const code = it.primaryEquipmentCode || it.attachmentEquipmentCode || it.serviceCode || 'UNASSIGNED';
        if (!map.has(code)) {
          map.set(code, { code, name: it.primaryEquipmentName || it.serviceName || code, jobs: 0, hours: ZERO, acres: ZERO });
        }
        const b = map.get(code);
        b.jobs += 1;
        if (it.billingUnit === 'HOUR') b.hours = b.hours.plus(it.quantity);
        if (it.billingUnit === 'ACRE') b.acres = b.acres.plus(it.quantity);
      }
      columns = [
        { key: 'code', label: 'Equipment Code' },
        { key: 'name', label: 'Equipment Name' },
        { key: 'jobs', label: 'Billed Jobs' },
        { key: 'hours', label: 'Billed Hours' },
        { key: 'acres', label: 'Billed Acres' },
      ];
      rows = Array.from(map.values()).map((b) => ({
        code: b.code,
        name: b.name,
        jobs: b.jobs,
        hours: Number(b.hours.toFixed(2)),
        acres: Number(b.acres.toFixed(2)),
      }));
      summary = { equipmentWithActivity: rows.length };
      note =
        'Full utilization % and idle equipment lists require upstream available operating hours and equipment master table from Udit/Ritesh. Showing verified billed activity from InvoiceItem records.';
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
      const expenses = await prisma.expense.findMany({
        where: { category: 'DIESEL', status: { not: 'VOIDED' }, expenseDate: { gte: startUtc, lt: endUtc } },
        orderBy: { expenseDate: 'desc' },
      });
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
        where: {
          category: { in: ['MAINTENANCE', 'REPAIRS', 'SPARE_PARTS'] },
          status: { not: 'VOIDED' },
          expenseDate: { gte: startUtc, lt: endUtc },
        },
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
        { key: 'paidOrExpected', label: 'Principal Paid / Expected Subsidy (INR)' },
        { key: 'outstandingOrReceived', label: 'Outstanding / Received (INR)' },
        { key: 'status', label: 'Status' },
      ];
      rows = [
        ...loans.map((l) => ({
          type: 'LOAN',
          reference: l.loanNumber,
          equipment: l.equipmentNameSnapshot,
          principalOrPurchase: moneyNum(l.principalAmount),
          paidOrExpected: moneyNum(l.totalPrincipalPaid),
          outstandingOrReceived: moneyNum(l.outstandingPrincipal),
          status: l.status,
        })),
        ...subsidies.map((s) => ({
          type: 'SUBSIDY',
          reference: s.claimNumber,
          equipment: s.equipmentNameSnapshot,
          principalOrPurchase: moneyNum(s.eligiblePurchaseAmount),
          paidOrExpected: moneyNum(s.expectedSubsidyAmount),
          outstandingOrReceived: moneyNum(s.receivedAmount),
          status: s.status,
        })),
      ];
      summary = {
        outstandingLoanPrincipal: moneyNum(loans.reduce((a, l) => a.plus(roundMoney(l.outstandingPrincipal)), ZERO)),
        expectedSubsidy: moneyNum(
          subsidies.filter((s) => s.status !== 'REJECTED').reduce((a, s) => a.plus(roundMoney(s.expectedSubsidyAmount)), ZERO)
        ),
        receivedSubsidy: moneyNum(
          subsidies.filter((s) => s.status === 'RECEIVED').reduce((a, s) => a.plus(roundMoney(s.receivedAmount)), ZERO)
        ),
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
