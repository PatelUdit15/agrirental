import { prisma } from '../../../config/db.js';
import { ZERO, roundMoney, moneyNum } from '../../../shared/decimal.js';
import { sendNotification } from '../../notifications/notifications.service.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { getUpstreamFarmerDirectory } from '../../integrations/upstreamAdapter.js';

export async function listFarmerKhata(query = {}) {
  const now = new Date();
  const [invoices, payments, farmerDir] = await Promise.all([
    prisma.invoice.findMany({
      where: { status: { not: 'CANCELLED' } },
      orderBy: { issuedAt: 'asc' },
    }),
    prisma.payment.findMany({
      where: { status: 'CONFIRMED' },
      orderBy: { collectedAt: 'desc' },
    }),
    getUpstreamFarmerDirectory(),
  ]);

  const map = new Map();

  const ensureFarmer = (farmerId, name, villageId, villageName) => {
    if (!map.has(farmerId)) {
      const upstream = farmerDir.get(farmerId);
      map.set(farmerId, {
        farmerId,
        farmerName: name || upstream?.fullName || farmerId,
        phone: upstream?.phone || null,
        villageId: villageId || null,
        villageName: villageName || upstream?.villageName || 'Unassigned',
        totalInvoiced: ZERO,
        totalPaid: ZERO,
        outstandingBalance: ZERO,
        overdueAmount: ZERO,
        nextDueDate: null,
        expectedMandiDate: null,
        lastPaymentDate: null,
        lastPaymentAmount: null,
        invoiceCount: 0,
        openInvoiceCount: 0,
      });
    }
    return map.get(farmerId);
  };

  for (const inv of invoices) {
    const f = ensureFarmer(inv.farmerId, inv.farmerNameSnapshot, inv.villageId, inv.villageNameSnapshot);
    if (inv.billingType !== 'ADJUSTMENT') {
      f.invoiceCount += 1;
      f.totalInvoiced = f.totalInvoiced.plus(roundMoney(inv.totalAmount));
      const out = roundMoney(inv.outstandingAmount);
      f.outstandingBalance = f.outstandingBalance.plus(out);
      if (out.gt(ZERO)) {
        f.openInvoiceCount += 1;
        if (inv.dueDate && inv.dueDate < now) {
          f.overdueAmount = f.overdueAmount.plus(out);
        }
        if (inv.dueDate && (!f.nextDueDate || inv.dueDate < f.nextDueDate)) {
          f.nextDueDate = inv.dueDate;
        }
        if (inv.expectedMandiDate && (!f.expectedMandiDate || inv.expectedMandiDate < f.expectedMandiDate)) {
          f.expectedMandiDate = inv.expectedMandiDate;
        }
      }
    }
  }

  for (const pay of payments) {
    const f = ensureFarmer(pay.farmerId, pay.farmerNameSnapshot, pay.villageId, pay.villageNameSnapshot);
    f.totalPaid = f.totalPaid.plus(roundMoney(pay.amount));
    if (!f.lastPaymentDate || pay.collectedAt > f.lastPaymentDate) {
      f.lastPaymentDate = pay.collectedAt;
      f.lastPaymentAmount = roundMoney(pay.amount);
    }
  }

  let items = Array.from(map.values()).map((f) => {
    const out = moneyNum(f.outstandingBalance);
    const paid = moneyNum(f.totalPaid);
    const overdue = moneyNum(f.overdueAmount);
    const paymentStatus = out <= 0 ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'UNPAID';
    return {
      ...f,
      totalInvoiced: moneyNum(f.totalInvoiced),
      totalPaid: paid,
      outstandingBalance: out,
      overdueAmount: overdue,
      isOverdue: overdue > 0,
      paymentStatus,
      lastPaymentAmount: f.lastPaymentAmount ? moneyNum(f.lastPaymentAmount) : null,
    };
  });

  if (query.search) {
    const s = query.search.toLowerCase();
    items = items.filter(
      (f) =>
        f.farmerName.toLowerCase().includes(s) ||
        f.farmerId.toLowerCase().includes(s) ||
        f.villageName.toLowerCase().includes(s)
    );
  }
  if (query.village) {
    const v = query.village.toLowerCase();
    items = items.filter((f) => f.villageName.toLowerCase() === v || f.villageId === query.village);
  }
  if (query.onlyOutstanding === 'true') {
    items = items.filter((f) => f.outstandingBalance > 0);
  }
  if (query.onlyOverdue === 'true') {
    items = items.filter((f) => f.overdueAmount > 0);
  }

  items.sort((a, b) => b.outstandingBalance - a.outstandingBalance);

  const summary = {
    totalFarmers: items.length,
    totalInvoiced: moneyNum(items.reduce((acc, i) => acc.plus(i.totalInvoiced), ZERO)),
    totalCollected: moneyNum(items.reduce((acc, i) => acc.plus(i.totalPaid), ZERO)),
    totalOutstanding: moneyNum(items.reduce((acc, i) => acc.plus(i.outstandingBalance), ZERO)),
    totalOverdue: moneyNum(items.reduce((acc, i) => acc.plus(i.overdueAmount), ZERO)),
  };

  return { items, summary };
}

export async function getFarmerLedger(farmerId) {
  const [txns, invoices, payments, reminderHistory, farmerDir] = await Promise.all([
    prisma.financialTransaction.findMany({
      where: { farmerId, affectsFarmerLedger: true },
      orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.invoice.findMany({
      where: { farmerId, status: { not: 'CANCELLED' } },
      orderBy: { issuedAt: 'desc' },
    }),
    prisma.payment.findMany({
      where: { farmerId },
      orderBy: { collectedAt: 'desc' },
    }),
    prisma.notification.findMany({
      where: {
        OR: [
          { recipientId: farmerId },
          { sourceEntityType: 'Farmer', sourceEntityId: farmerId },
        ],
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    }),
    getUpstreamFarmerDirectory(),
  ]);

  let runningBalance = ZERO;
  const ledger = txns.map((t) => {
    const amt = roundMoney(t.amount);
    if (t.direction === 'DEBIT') {
      runningBalance = runningBalance.plus(amt);
    } else {
      runningBalance = runningBalance.minus(amt);
    }
    return {
      id: t.id,
      txnNumber: t.txnNumber,
      occurredAt: t.occurredAt,
      type: t.type,
      description: t.description,
      debit: t.direction === 'DEBIT' ? moneyNum(amt) : 0,
      credit: t.direction === 'CREDIT' ? moneyNum(amt) : 0,
      runningBalance: moneyNum(runningBalance),
      referenceType: t.referenceType,
      referenceId: t.referenceId,
    };
  });

  const farmerMeta = invoices[0] || payments[0] || null;
  const upstreamFarmer = farmerDir.get(farmerId);
  const creditHistory = payments.filter((p) => p.method === 'CREDIT_HARVEST');

  return {
    farmerId,
    farmerName: farmerMeta?.farmerNameSnapshot || upstreamFarmer?.fullName || farmerId,
    phone: upstreamFarmer?.phone || null,
    villageName: farmerMeta?.villageNameSnapshot || upstreamFarmer?.villageName || 'Unassigned',
    currentBalance: moneyNum(runningBalance),
    ledger,
    invoices,
    creditHistory,
    payments,
    reminderHistory,
  };
}

export async function getReceivablesByVillage() {
  const now = new Date();
  const invoices = await prisma.invoice.findMany({
    where: {
      status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
      billingType: { not: 'ADJUSTMENT' },
      outstandingAmount: { gt: 0 },
    },
    orderBy: { dueDate: 'asc' },
  });

  const villageMap = new Map();
  const aging = { current: ZERO, days1to30: ZERO, days31to60: ZERO, days60Plus: ZERO };

  for (const inv of invoices) {
    const vKey = inv.villageNameSnapshot || 'Unassigned';
    if (!villageMap.has(vKey)) {
      villageMap.set(vKey, {
        villageName: vKey,
        villageId: inv.villageId,
        farmerIds: new Set(),
        openInvoiceCount: 0,
        outstandingAmount: ZERO,
        overdueAmount: ZERO,
      });
    }
    const bucket = villageMap.get(vKey);
    const out = roundMoney(inv.outstandingAmount);
    bucket.farmerIds.add(inv.farmerId);
    bucket.openInvoiceCount += 1;
    bucket.outstandingAmount = bucket.outstandingAmount.plus(out);

    if (inv.dueDate && inv.dueDate < now) {
      bucket.overdueAmount = bucket.overdueAmount.plus(out);
      const overdueDays = Math.floor((now.getTime() - inv.dueDate.getTime()) / (24 * 60 * 60 * 1000));
      if (overdueDays <= 30) aging.days1to30 = aging.days1to30.plus(out);
      else if (overdueDays <= 60) aging.days31to60 = aging.days31to60.plus(out);
      else aging.days60Plus = aging.days60Plus.plus(out);
    } else {
      aging.current = aging.current.plus(out);
    }
  }

  const villages = Array.from(villageMap.values())
    .map((v) => ({
      villageName: v.villageName,
      villageId: v.villageId,
      farmerCount: v.farmerIds.size,
      openInvoiceCount: v.openInvoiceCount,
      outstandingAmount: moneyNum(v.outstandingAmount),
      overdueAmount: moneyNum(v.overdueAmount),
    }))
    .sort((a, b) => b.outstandingAmount - a.outstandingAmount);

  return {
    villages,
    aging: {
      current: moneyNum(aging.current),
      days1to30: moneyNum(aging.days1to30),
      days31to60: moneyNum(aging.days31to60),
      days60Plus: moneyNum(aging.days60Plus),
    },
    totalReceivable: moneyNum(villages.reduce((acc, v) => acc.plus(v.outstandingAmount), ZERO)),
    totalOverdue: moneyNum(villages.reduce((acc, v) => acc.plus(v.overdueAmount), ZERO)),
    openInvoices: invoices,
  };
}

export async function sendPaymentReminder({ farmerId, phone, channel = 'WHATSAPP', language = 'hi', req }) {
  const ledger = await getFarmerLedger(farmerId);
  const outstanding = ledger.currentBalance;
  const openInv = ledger.invoices.find((i) => Number(i.outstandingAmount) > 0);

  const invoiceText = openInv
    ? language === 'hi'
      ? ` (बिल संख्या: ${openInv.invoiceNumber})`
      : ` (Invoice: ${openInv.invoiceNumber})`
    : '';

  const ntf = await sendNotification({
    data: {
      templateCode: language === 'hi' ? 'PAYMENT_REMINDER_HI' : 'PAYMENT_REMINDER_EN',
      eventType: 'PAYMENT_REMINDER',
      channel,
      language,
      recipientType: 'FARMER',
      recipientId: farmerId,
      recipientName: ledger.farmerName,
      recipientAddress: phone || null,
      variables: {
        farmerName: ledger.farmerName,
        outstandingAmount: outstanding.toFixed(2),
        invoiceText,
      },
      triggerModule: 'FINANCE_KHATA',
      sourceEntityType: 'Farmer',
      sourceEntityId: farmerId,
    },
    req,
  });

  await recordAuditLog({
    req,
    action: 'PAYMENT_REMINDER_SENT',
    entityType: 'Notification',
    entityId: ntf.id,
    afterData: { farmerId, outstandingAmount: outstanding.toFixed(2), status: ntf.status },
  });

  return ntf;
}
