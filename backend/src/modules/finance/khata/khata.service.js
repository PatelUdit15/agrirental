import { prisma } from '../../../config/db.js';
import { ZERO, roundMoney, moneyNum } from '../../../shared/decimal.js';
import { Errors } from '../../../shared/AppError.js';
import { parsePagination, buildPaginationMeta } from '../../../shared/apiResponse.js';
import { sendNotification } from '../../notifications/notifications.service.js';
import { recordAuditLog } from '../../../middleware/audit.js';
import { getUpstreamFarmerDirectory } from '../../integrations/upstreamAdapter.js';
import { getSettingValue } from '../../admin/admin.service.js';
import { istStartOfTodayUtc, istDateKey } from '../finance.validation.js';
import { parseIstDateStringToUtcStart } from '../../../shared/dates.js';

function normalizeVillageKey(villageId, villageName) {
  if (villageId && String(villageId).trim()) return `id:${String(villageId).trim()}`;
  const name = (villageName || 'Unassigned').trim().toLowerCase();
  return `name:${name || 'unassigned'}`;
}

export async function listFarmerKhata(query = {}) {
  const todayStart = istStartOfTodayUtc();
  const { page, limit, skip } = parsePagination(query, 500, 1000);

  const [ledgerTxns, invoices, payments, farmerDir] = await Promise.all([
    prisma.financialTransaction.findMany({
      where: { affectsFarmerLedger: true, farmerId: { not: null } },
      select: {
        farmerId: true,
        farmerNameSnapshot: true,
        villageId: true,
        villageNameSnapshot: true,
        type: true,
        direction: true,
        amount: true,
        occurredAt: true,
      },
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.invoice.findMany({
      where: { status: { not: 'CANCELLED' } },
      orderBy: { issuedAt: 'desc' }, // Latest snapshot first
    }),
    prisma.payment.findMany({
      where: { status: 'CONFIRMED' },
      orderBy: { collectedAt: 'desc' }, // Latest payment first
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
    } else {
      const cur = map.get(farmerId);
      if (cur.farmerName === cur.farmerId && name) cur.farmerName = name;
      if (!cur.villageId && villageId) cur.villageId = villageId;
      if ((!cur.villageName || cur.villageName === 'Unassigned') && villageName) cur.villageName = villageName;
    }
    return map.get(farmerId);
  };

  // Seed latest snapshot metadata from invoices (sorted issuedAt DESC)
  for (const inv of invoices) {
    const f = ensureFarmer(inv.farmerId, inv.farmerNameSnapshot, inv.villageId, inv.villageNameSnapshot);
    if (inv.billingType !== 'ADJUSTMENT') {
      f.invoiceCount += 1;
      const out = roundMoney(inv.outstandingAmount);
      if (out.gt(ZERO)) {
        f.openInvoiceCount += 1;
        if (inv.dueDate && inv.dueDate < todayStart) {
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

  // Seed latest payment date/amount and metadata from payments (sorted collectedAt DESC)
  for (const pay of payments) {
    const f = ensureFarmer(pay.farmerId, pay.farmerNameSnapshot, pay.villageId, pay.villageNameSnapshot);
    if (!f.lastPaymentDate || pay.collectedAt > f.lastPaymentDate) {
      f.lastPaymentDate = pay.collectedAt;
      f.lastPaymentAmount = roundMoney(pay.amount);
    }
  }

  // Authoritative balances from FinancialTransaction ledger (matches getFarmerLedger exactly)
  for (const txn of ledgerTxns) {
    const f = ensureFarmer(txn.farmerId, txn.farmerNameSnapshot, txn.villageId, txn.villageNameSnapshot);
    const amt = roundMoney(txn.amount);
    if (txn.type === 'PAYMENT_CREDIT') {
      f.totalPaid = f.totalPaid.plus(amt);
    } else if (txn.type === 'PAYMENT_REVERSAL_DEBIT') {
      f.totalPaid = f.totalPaid.minus(amt);
    } else if (txn.direction === 'DEBIT') {
      f.totalInvoiced = f.totalInvoiced.plus(amt);
    } else {
      f.totalInvoiced = f.totalInvoiced.minus(amt);
    }
  }

  let allItems = Array.from(map.values()).map((f) => {
    const totalInvoicedDec = roundMoney(f.totalInvoiced);
    const totalPaidDec = roundMoney(f.totalPaid);
    const balanceDec = roundMoney(totalInvoicedDec.minus(totalPaidDec));
    const cappedOverdueDec = balanceDec.lte(ZERO)
      ? ZERO
      : f.overdueAmount.gt(balanceDec)
      ? balanceDec
      : roundMoney(f.overdueAmount);

    const out = moneyNum(balanceDec);
    const paid = moneyNum(totalPaidDec);
    const overdue = moneyNum(cappedOverdueDec);
    const paymentStatus = out <= 0 ? 'PAID' : paid > 0 ? 'PARTIALLY_PAID' : 'UNPAID';

    return {
      ...f,
      totalInvoiced: moneyNum(totalInvoicedDec),
      totalPaid: paid,
      outstandingBalance: out,
      overdueAmount: overdue,
      isOverdue: overdue > 0,
      paymentStatus,
      lastPaymentAmount: f.lastPaymentAmount ? moneyNum(f.lastPaymentAmount) : null,
      _totalInvoicedDec: totalInvoicedDec,
      _totalPaidDec: totalPaidDec,
      _balanceDec: balanceDec,
      _overdueDec: cappedOverdueDec,
    };
  });

  if (query.search) {
    const s = String(query.search).toLowerCase();
    allItems = allItems.filter(
      (f) =>
        f.farmerName.toLowerCase().includes(s) ||
        f.farmerId.toLowerCase().includes(s) ||
        f.villageName.toLowerCase().includes(s)
    );
  }
  if (query.village) {
    const v = String(query.village).trim().toLowerCase();
    allItems = allItems.filter((f) => f.villageName.trim().toLowerCase() === v || f.villageId === query.village);
  }
  if (query.onlyOutstanding === 'true') {
    allItems = allItems.filter((f) => f.outstandingBalance > 0);
  }
  if (query.onlyOverdue === 'true') {
    allItems = allItems.filter((f) => f.overdueAmount > 0);
  }

  allItems.sort((a, b) => b.outstandingBalance - a.outstandingBalance);

  const summary = {
    totalFarmers: allItems.length,
    totalInvoiced: moneyNum(allItems.reduce((acc, i) => acc.plus(i._totalInvoicedDec), ZERO)),
    totalCollected: moneyNum(allItems.reduce((acc, i) => acc.plus(i._totalPaidDec), ZERO)),
    totalOutstanding: moneyNum(allItems.reduce((acc, i) => acc.plus(i._balanceDec), ZERO)),
    totalOverdue: moneyNum(allItems.reduce((acc, i) => acc.plus(i._overdueDec), ZERO)),
  };

  const paged = allItems.slice(skip, skip + limit).map(
    ({ _totalInvoicedDec, _totalPaidDec, _balanceDec, _overdueDec, ...rest }) => rest
  );

  return {
    items: paged,
    summary,
    pagination: buildPaginationMeta(page, limit, allItems.length),
  };
}

export async function getFarmerLedger(farmerId) {
  const [txns, invoices, payments, reminderHistory, farmerDir] = await Promise.all([
    prisma.financialTransaction.findMany({
      where: { farmerId, affectsFarmerLedger: true },
      orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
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
  const todayStart = istStartOfTodayUtc();
  const [invoices, payments, ledgerGrouped] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
        billingType: { not: 'ADJUSTMENT' },
        outstandingAmount: { gt: 0 },
      },
      orderBy: { dueDate: 'asc' },
    }),
    prisma.payment.findMany({
      where: { status: 'CONFIRMED' },
      select: { farmerId: true, villageId: true, villageNameSnapshot: true, collectedAt: true, amount: true, unallocatedAmount: true },
      orderBy: { collectedAt: 'desc' },
    }),
    prisma.financialTransaction.groupBy({
      by: ['farmerId', 'direction'],
      where: { affectsFarmerLedger: true, farmerId: { not: null } },
      _sum: { amount: true },
    }),
  ]);

  // Compute authoritative balance per farmer from ledger (covers unallocated payments + unapplied credits)
  const ledgerBalanceByFarmer = new Map();
  for (const row of ledgerGrouped) {
    const prev = ledgerBalanceByFarmer.get(row.farmerId) || ZERO;
    const amt = roundMoney(row._sum.amount || ZERO);
    ledgerBalanceByFarmer.set(row.farmerId, row.direction === 'DEBIT' ? prev.plus(amt) : prev.minus(amt));
  }

  const lastColByVillage = new Map();
  for (const p of payments) {
    const vKey = normalizeVillageKey(p.villageId, p.villageNameSnapshot);
    if (!lastColByVillage.has(vKey)) lastColByVillage.set(vKey, p.collectedAt);
  }

  const villageMap = new Map();
  const aging = { current: ZERO, days1to30: ZERO, days31to60: ZERO, days61to90: ZERO, days90Plus: ZERO };
  const openSumByFarmer = new Map();
  const farmerPrimaryVillage = new Map();
  const farmerAgingBuckets = new Map();

  for (const inv of invoices) {
    const vKey = normalizeVillageKey(inv.villageId, inv.villageNameSnapshot);
    const displayName = (inv.villageNameSnapshot || 'Unassigned').trim() || 'Unassigned';
    if (!villageMap.has(vKey)) {
      villageMap.set(vKey, {
        villageName: displayName,
        villageId: inv.villageId || null,
        farmerIds: new Set(),
        openInvoiceCount: 0,
        outstandingAmount: ZERO,
        overdueAmount: ZERO,
        upcomingDueAmount: ZERO,
        unappliedCreditOffset: ZERO,
        lastCollectionDate: lastColByVillage.get(vKey) || null,
      });
    }
    const bucket = villageMap.get(vKey);
    const out = roundMoney(inv.outstandingAmount);
    bucket.farmerIds.add(inv.farmerId);
    bucket.openInvoiceCount += 1;
    bucket.outstandingAmount = bucket.outstandingAmount.plus(out);

    openSumByFarmer.set(inv.farmerId, (openSumByFarmer.get(inv.farmerId) || ZERO).plus(out));
    if (!farmerPrimaryVillage.has(inv.farmerId)) farmerPrimaryVillage.set(inv.farmerId, vKey);

    if (!farmerAgingBuckets.has(inv.farmerId)) {
      farmerAgingBuckets.set(inv.farmerId, { current: ZERO, days1to30: ZERO, days31to60: ZERO, days61to90: ZERO, days90Plus: ZERO });
    }
    const fAging = farmerAgingBuckets.get(inv.farmerId);

    if (inv.dueDate && inv.dueDate < todayStart) {
      bucket.overdueAmount = bucket.overdueAmount.plus(out);
      const dueIstStart = parseIstDateStringToUtcStart(istDateKey(inv.dueDate));
      const overdueDays = Math.max(1, Math.floor((todayStart.getTime() - dueIstStart.getTime()) / (24 * 60 * 60 * 1000)));
      if (overdueDays <= 30) {
        aging.days1to30 = aging.days1to30.plus(out);
        fAging.days1to30 = fAging.days1to30.plus(out);
      } else if (overdueDays <= 60) {
        aging.days31to60 = aging.days31to60.plus(out);
        fAging.days31to60 = fAging.days31to60.plus(out);
      } else if (overdueDays <= 90) {
        aging.days61to90 = aging.days61to90.plus(out);
        fAging.days61to90 = fAging.days61to90.plus(out);
      } else {
        aging.days90Plus = aging.days90Plus.plus(out);
        fAging.days90Plus = fAging.days90Plus.plus(out);
      }
    } else {
      bucket.upcomingDueAmount = bucket.upcomingDueAmount.plus(out);
      aging.current = aging.current.plus(out);
      fAging.current = fAging.current.plus(out);
    }
  }

  // Apply unallocated confirmed payments and unapplied credit adjustments against village buckets & aging
  for (const [farmerId, openSum] of openSumByFarmer.entries()) {
    const ledgerBal = roundMoney(ledgerBalanceByFarmer.get(farmerId) ?? openSum);
    const effectiveBal = ledgerBal.lt(ZERO) ? ZERO : ledgerBal;
    const creditOffset = roundMoney(openSum.minus(effectiveBal));
    if (creditOffset.lte(ZERO)) continue;

    const vKey = farmerPrimaryVillage.get(farmerId);
    const bucket = villageMap.get(vKey);
    const fAging = farmerAgingBuckets.get(farmerId);
    let remaining = creditOffset;

    if (bucket) {
      bucket.unappliedCreditOffset = bucket.unappliedCreditOffset.plus(creditOffset);
      bucket.outstandingAmount = roundMoney(bucket.outstandingAmount.minus(creditOffset));
      if (bucket.outstandingAmount.lt(ZERO)) bucket.outstandingAmount = ZERO;

      const fromUpcoming = remaining.lte(bucket.upcomingDueAmount) ? remaining : bucket.upcomingDueAmount;
      bucket.upcomingDueAmount = roundMoney(bucket.upcomingDueAmount.minus(fromUpcoming));
      const fromOverdue = roundMoney(remaining.minus(fromUpcoming));
      if (fromOverdue.gt(ZERO)) {
        bucket.overdueAmount = roundMoney(bucket.overdueAmount.minus(fromOverdue));
        if (bucket.overdueAmount.lt(ZERO)) bucket.overdueAmount = ZERO;
      }
    }

    // Reduce aging starting from current -> oldest bucket
    for (const k of ['current', 'days1to30', 'days31to60', 'days61to90', 'days90Plus']) {
      if (remaining.lte(ZERO)) break;
      const take = remaining.lte(fAging[k]) ? remaining : fAging[k];
      aging[k] = roundMoney(aging[k].minus(take));
      if (aging[k].lt(ZERO)) aging[k] = ZERO;
      remaining = roundMoney(remaining.minus(take));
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
      upcomingDueAmount: moneyNum(v.upcomingDueAmount),
      unappliedCreditOffset: moneyNum(v.unappliedCreditOffset),
      lastCollectionDate: v.lastCollectionDate,
    }))
    .sort((a, b) => b.outstandingAmount - a.outstandingAmount);

  return {
    villages,
    aging: {
      current: moneyNum(aging.current),
      days1to30: moneyNum(aging.days1to30),
      days31to60: moneyNum(aging.days31to60),
      days61to90: moneyNum(aging.days61to90),
      days90Plus: moneyNum(aging.days90Plus),
    },
    totalReceivable: moneyNum(villages.reduce((acc, v) => acc.plus(v.outstandingAmount), ZERO)),
    totalOverdue: moneyNum(villages.reduce((acc, v) => acc.plus(v.overdueAmount), ZERO)),
    openInvoices: invoices,
  };
}

export async function sendPaymentReminder({ farmerId, phone, channel = 'WHATSAPP', language = 'hi', req }) {
  const ledger = await getFarmerLedger(farmerId);
  const outstanding = ledger.currentBalance;

  // Do NOT send outstanding payment reminders for fully paid accounts
  if (outstanding <= 0) {
    throw Errors.unprocessable(
      `Farmer ${ledger.farmerName} has no outstanding balance (balance: ₹0). Reminder not sent.`,
      'INVOICE_ALREADY_PAID'
    );
  }

  // Pick the oldest overdue / earliest due open invoice (never newest!)
  const openInvoices = ledger.invoices
    .filter((i) => i.billingType !== 'ADJUSTMENT' && Number(i.outstandingAmount) > 0)
    .sort((a, b) => {
      const aDue = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      const bDue = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
      if (aDue !== bDue) return aDue - bDue;
      return new Date(a.issuedAt).getTime() - new Date(b.issuedAt).getTime();
    });

  const openInv = openInvoices[0] || null;
  const invoiceText = openInv
    ? language === 'hi'
      ? ` (बिल संख्या: ${openInv.invoiceNumber})`
      : ` (Invoice: ${openInv.invoiceNumber})`
    : '';

  const dedupeKey = `PAY_REM:${farmerId}:${istDateKey(new Date())}:${openInv?.id || 'ALL'}`;

  const ntf = await sendNotification({
    data: {
      templateCode: language === 'hi' ? 'PAYMENT_REMINDER_HI' : 'PAYMENT_REMINDER_EN',
      eventType: 'PAYMENT_REMINDER',
      channel,
      language,
      recipientType: 'FARMER',
      recipientId: farmerId,
      recipientName: ledger.farmerName,
      recipientAddress: phone || ledger.phone || null,
      dedupeKey,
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

  try {
    await recordAuditLog({
      req,
      module: 'finance',
      action: 'PAYMENT_REMINDER_SENT',
      entityType: 'Notification',
      entityId: ntf.id,
      afterData: { farmerId, invoiceId: openInv?.id || null, outstandingAmount: outstanding.toFixed(2), status: ntf.status },
    });
  } catch (err) {
    console.warn(`[khata] Failed to record audit log for reminder ${ntf.id}:`, err.message);
  }

  return ntf;
}

export async function runScheduledPaymentReminders({ req }) {
  const policy = (await getSettingValue('payment_reminder_policy', {
    daysBeforeDue: 3,
    followUpIntervalDays: 7,
    defaultChannel: 'WHATSAPP',
    defaultLanguage: 'hi',
  })) || {};
  const intervalDays = Number(policy.followUpIntervalDays ?? 7);
  const since = new Date(Date.now() - intervalDays * 24 * 60 * 60 * 1000);
  const horizon = new Date(Date.now() + Number(policy.daysBeforeDue ?? 3) * 24 * 60 * 60 * 1000);

  const dueInvoices = await prisma.invoice.findMany({
    where: {
      status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
      billingType: { not: 'ADJUSTMENT' },
      outstandingAmount: { gt: 0 },
      dueDate: { lte: horizon },
    },
    orderBy: { dueDate: 'asc' },
  });

  const sent = [];
  const skipped = [];
  const seenFarmers = new Set();

  for (const inv of dueInvoices) {
    if (seenFarmers.has(inv.farmerId)) continue;
    seenFarmers.add(inv.farmerId);

    // Exclude FAILED reminders so failed attempts are retried
    const recent = await prisma.notification.findFirst({
      where: {
        eventType: 'PAYMENT_REMINDER',
        recipientId: inv.farmerId,
        status: { not: 'FAILED' },
        createdAt: { gte: since },
      },
    });
    if (recent) {
      skipped.push({ farmerId: inv.farmerId, reason: 'RECENT_REMINDER_WITHIN_INTERVAL' });
      continue;
    }

    try {
      const ntf = await sendPaymentReminder({
        farmerId: inv.farmerId,
        channel: policy.defaultChannel || 'WHATSAPP',
        language: policy.defaultLanguage || 'hi',
        req,
      });
      sent.push({ farmerId: inv.farmerId, notificationCode: ntf.code, status: ntf.status });
    } catch (err) {
      skipped.push({ farmerId: inv.farmerId, reason: err.message });
    }
  }

  return { evaluatedInvoices: dueInvoices.length, sentCount: sent.length, skippedCount: skipped.length, sent, skipped };
}
