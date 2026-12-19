import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

import { createApp } from '../src/app.js';
import { prisma } from '../src/config/db.js';
import { closeInspectionPool } from '../src/modules/integrations/upstreamAdapter.js';

const RUN_TAG = `P3-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
let server;
let baseUrl;
let adminToken;
let adminUserId;
let accountantToken;

const cleanup = {
  userIds: [],
  depositIds: [],
  invoiceIds: [],
  paymentIds: [],
  expenseIds: [],
  eventIds: [],
  notificationIds: [],
};

async function api(path, { method = 'GET', token, body, headers: extraHeaders = {} } = {}) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, body: json };
}

before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  const adminEmail = process.env.SEED_DEFAULT_ADMIN_EMAIL || 'admin@dhartierp.local';
  const adminPassword = process.env.SEED_DEFAULT_ADMIN_PASSWORD || 'ChangeMe@12345';
  const l1 = await api('/auth/login', { method: 'POST', body: { email: adminEmail, password: adminPassword } });
  assert.equal(l1.status, 200, 'Admin login failed');
  adminToken = l1.body.data.accessToken;
  adminUserId = l1.body.data.user.id;

  const acctEmail = `${RUN_TAG.toLowerCase()}-acct@dhartierp.local`;
  const u = await api('/admin/users', {
    method: 'POST',
    token: adminToken,
    body: { name: 'P3 Test Accountant', email: acctEmail, password: 'Password@123', roleCode: 'ACCOUNTANT' },
  });
  assert.equal(u.status, 201, `Create accountant failed: ${JSON.stringify(u.body)}`);
  cleanup.userIds.push(u.body.data.id);

  const l2 = await api('/auth/login', { method: 'POST', body: { email: acctEmail, password: 'Password@123' } });
  assert.equal(l2.status, 200, 'Accountant login failed');
  accountantToken = l2.body.data.accessToken;
});

after(async () => {
  // Remove financial transactions created by this test run only
  await prisma.financialTransaction.deleteMany({
    where: {
      OR: [
        { farmerId: { startsWith: RUN_TAG } },
        { description: { contains: RUN_TAG } },
        {
          referenceId: {
            in: [
              ...cleanup.depositIds,
              ...cleanup.invoiceIds,
              ...cleanup.paymentIds,
              ...cleanup.expenseIds,
            ],
          },
        },
      ],
    },
  });

  if (cleanup.notificationIds.length) {
    await prisma.notification.deleteMany({ where: { id: { in: cleanup.notificationIds } } });
  }
  await prisma.notification.deleteMany({ where: { recipientId: { startsWith: RUN_TAG } } });

  if (cleanup.eventIds.length) {
    await prisma.processedEvent.deleteMany({ where: { id: { in: cleanup.eventIds } } });
  }
  await prisma.processedEvent.deleteMany({ where: { eventId: { startsWith: RUN_TAG } } });

  if (cleanup.depositIds.length) {
    await prisma.depositLedgerEntry.deleteMany({ where: { id: { in: cleanup.depositIds } } });
  }
  if (cleanup.paymentIds.length) {
    await prisma.payment.deleteMany({ where: { id: { in: cleanup.paymentIds } } });
  }
  if (cleanup.invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: cleanup.invoiceIds } } });
  }
  if (cleanup.expenseIds.length) {
    await prisma.expense.deleteMany({ where: { id: { in: cleanup.expenseIds } } });
  }
  await prisma.expense.deleteMany({ where: { sourceRecordId: { startsWith: RUN_TAG } } });

  if (cleanup.userIds.length) {
    await prisma.refreshToken.deleteMany({ where: { userId: { in: cleanup.userIds } } });
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: cleanup.userIds } }, { entityId: { in: cleanup.userIds } }] },
    });
    await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
  }
  await prisma.auditLog.deleteMany({ where: { requestRef: { startsWith: RUN_TAG } } });
  await prisma.auditLog.deleteMany({
    where: {
      entityId: { in: [...cleanup.depositIds, ...cleanup.invoiceIds, ...cleanup.paymentIds, ...cleanup.expenseIds, ...cleanup.eventIds] },
    },
  });

  server?.close();
  await closeInspectionPool();
  await prisma.$disconnect();
});

describe('Dharti ERP — Phase 3 Advanced Admin, Finance, Reconciliation & Analytics', () => {
  it('P3-1. Last active SUPER_ADMIN cannot be deactivated or demoted', async () => {
    const superAdminRole = await prisma.role.findUnique({ where: { code: 'SUPER_ADMIN' } });
    const activeSuperAdmins = await prisma.user.count({
      where: { roleId: superAdminRole.id, isActive: true },
    });

    if (activeSuperAdmins === 1) {
      const deact = await api(`/admin/users/${adminUserId}/status`, {
        method: 'PATCH',
        token: adminToken,
        body: { isActive: false },
      });
      assert.equal(deact.status, 400);
      assert.equal(deact.body.code, 'SELF_DEACTIVATION_BLOCKED');

      const demote = await api(`/admin/users/${adminUserId}`, {
        method: 'PATCH',
        token: adminToken,
        body: { roleCode: 'ACCOUNTANT' },
      });
      assert.equal(demote.status, 409);
      assert.equal(demote.body.code, 'LAST_SUPER_ADMIN_PROTECTED');
    } else {
      assert.ok(activeSuperAdmins >= 1, 'Expected at least one active SUPER_ADMIN');
    }
  });

  it('P3-2. Revoke sessions, user activity, X-Request-Id & audit filters (module, actorRole)', async () => {
    const reqId = `${RUN_TAG}-REQ-001`;
    const tempEmail = `${RUN_TAG.toLowerCase()}-tmp@dhartierp.local`;
    const created = await api('/admin/users', {
      method: 'POST',
      token: adminToken,
      headers: { 'x-request-id': reqId },
      body: { name: 'P3 Session User', email: tempEmail, password: 'Password@123', roleCode: 'BOOKING_MANAGER' },
    });
    assert.equal(created.status, 201);
    assert.equal(created.headers.get('x-request-id'), reqId);
    const uid = created.body.data.id;
    cleanup.userIds.push(uid);

    const login = await api('/auth/login', { method: 'POST', body: { email: tempEmail, password: 'Password@123' } });
    assert.equal(login.status, 200);

    const revoke = await api(`/admin/users/${uid}/revoke-sessions`, { method: 'POST', token: adminToken });
    assert.equal(revoke.status, 200);
    assert.ok(revoke.body.data.revokedSessions >= 1);

    const act = await api(`/admin/users/${uid}/activity`, { token: adminToken });
    assert.equal(act.status, 200);
    assert.equal(act.body.data.user.id, uid);
    assert.ok(Array.isArray(act.body.data.activity));

    const logs = await api('/admin/audit-logs?module=admin&actorRole=SUPER_ADMIN&limit=50', { token: adminToken });
    assert.equal(logs.status, 200);
    assert.ok(logs.body.data.items.some((l) => l.requestRef === reqId));
  });

  it('P3-3. Unresolved notification template variables are rejected with 422', async () => {
    const res = await api('/notifications/send', {
      method: 'POST',
      token: adminToken,
      body: {
        templateCode: 'PAYMENT_REMINDER_HI',
        eventType: 'PAYMENT_REMINDER',
        channel: 'WHATSAPP',
        language: 'hi',
        recipientType: 'FARMER',
        recipientId: `${RUN_TAG}-F-MISS`,
        recipientName: 'Ramesh Test',
        variables: { farmerName: 'Ramesh Test' }, // missing outstandingAmount & invoiceText
      },
    });
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'UNRESOLVED_TEMPLATE_VARIABLES');
  });

  it('P3-4. Paid-invoice reminder is blocked (422 INVOICE_ALREADY_PAID)', async () => {
    const farmerId = `${RUN_TAG}-F-PAID`;
    const invRes = await api('/finance/invoices', {
      method: 'POST',
      token: accountantToken,
      body: {
        farmerId,
        farmerNameSnapshot: 'Paid Farmer',
        villageNameSnapshot: 'Palda',
        items: [
          {
            sourceType: 'JOB',
            sourceId: `${RUN_TAG}-JOB-PAID`,
            serviceCode: 'SEED_DRILL',
            serviceName: 'Seed Drill',
            billingUnit: 'ACRE',
            quantity: 2,
            unitRate: 900,
            isVerifiedWork: true,
          },
        ],
      },
    });
    assert.equal(invRes.status, 201);
    const invId = invRes.body.data.id;
    cleanup.invoiceIds.push(invId);

    const payRes = await api('/finance/payments', {
      method: 'POST',
      token: accountantToken,
      body: {
        farmerId,
        farmerNameSnapshot: 'Paid Farmer',
        villageNameSnapshot: 'Palda',
        method: 'CASH',
        amount: 1800,
        allocations: [{ invoiceId: invId, amount: 1800 }],
      },
    });
    assert.equal(payRes.status, 201);
    cleanup.paymentIds.push(payRes.body.data.id);

    const rem = await api(`/finance/khata/${encodeURIComponent(farmerId)}/remind`, {
      method: 'POST',
      token: accountantToken,
      body: { channel: 'WHATSAPP', language: 'hi' },
    });
    assert.equal(rem.status, 422);
    assert.equal(rem.body.code, 'INVOICE_ALREADY_PAID');
  });

  it('P3-5. Durable ProcessedEvent: ingest, dedupe (409), simulate failure -> FAILED -> retry -> PROCESSED', async () => {
    const evOkId = `${RUN_TAG}-EVT-FUEL-1`;
    const r1 = await api('/integrations/events', {
      method: 'POST',
      token: accountantToken,
      body: {
        eventId: evOkId,
        eventType: 'FUEL_LOG_APPROVED',
        sourceModule: 'ROHIT_FUEL',
        sourceEntityType: 'FuelLog',
        sourceEntityRef: `${RUN_TAG}-FUEL-SRC-1`,
        payload: {
          litres: 25,
          unitPrice: 95,
          totalCost: 2375,
          equipmentCode: 'TRC-P3',
          description: `${RUN_TAG} Diesel 25L x 95`,
        },
      },
    });
    assert.equal(r1.status, 201);
    assert.equal(r1.body.data.status, 'PROCESSED');
    cleanup.eventIds.push(r1.body.data.id);

    // Duplicate must return 409
    const rDup = await api('/integrations/events', {
      method: 'POST',
      token: accountantToken,
      body: {
        eventId: evOkId,
        eventType: 'FUEL_LOG_APPROVED',
        sourceModule: 'ROHIT_FUEL',
        sourceEntityRef: `${RUN_TAG}-FUEL-SRC-1`,
        payload: { totalCost: 2375 },
      },
    });
    assert.equal(rDup.status, 409);
    assert.equal(rDup.body.code, 'DUPLICATE_EVENT');

    // Simulated failure -> 202 FAILED -> retry -> PROCESSED
    const evFailId = `${RUN_TAG}-EVT-FAIL-1`;
    const rFail = await api('/integrations/events', {
      method: 'POST',
      token: accountantToken,
      body: {
        eventId: evFailId,
        eventType: 'MAINTENANCE_COMPLETED',
        sourceModule: 'ROHIT_MAINTENANCE',
        sourceEntityRef: `${RUN_TAG}-MAINT-SRC-1`,
        simulateFailure: true,
        payload: {
          totalCost: 1500,
          equipmentCode: 'TRC-P3',
          description: `${RUN_TAG} Belt service`,
        },
      },
    });
    assert.equal(rFail.status, 202);
    assert.equal(rFail.body.data.status, 'FAILED');
    cleanup.eventIds.push(rFail.body.data.id);

    const rRetry = await api(`/integrations/events/${rFail.body.data.id}/retry`, {
      method: 'POST',
      token: accountantToken,
    });
    assert.equal(rRetry.status, 200);
    assert.equal(rRetry.body.data.status, 'PROCESSED');
    assert.ok(rRetry.body.data.retryCount >= 1);

    const evList = await api('/integrations/events', { token: accountantToken });
    assert.equal(evList.status, 200);
    assert.ok(evList.body.data.items.some((e) => e.eventId === evOkId));
  });

  it('P3-6. Damage exceeding deposit (₹1,400 damage, ₹1,000 deposit => ₹1,000 deducted, ₹0 refund, ₹400 excess)', async () => {
    const res = await api('/finance/deposits/settle', {
      method: 'POST',
      token: accountantToken,
      body: {
        toolRentalId: `${RUN_TAG}-TOOL-DMG`,
        toolRentalCode: `${RUN_TAG}-TR-01`,
        farmerId: `${RUN_TAG}-F-DMG`,
        farmerNameSnapshot: 'Damage Farmer',
        villageNameSnapshot: 'Khajrana',
        equipmentNameSnapshot: 'Battery Sprayer',
        normalRentalCharge: 600,
        lateRentalCharge: 0,
        approvedDamageCharge: 1400,
        depositCollected: 1000,
        priorRentalPaid: 0,
        createRentalInvoice: true,
      },
    });
    assert.equal(res.status, 200);
    const { settlement, linkedInvoice } = res.body.data;
    cleanup.depositIds.push(settlement.id);
    if (linkedInvoice?.id) cleanup.invoiceIds.push(linkedInvoice.id);

    assert.equal(Number(settlement.depositDeduction), 1000);
    assert.equal(Number(settlement.depositRefundDue), 0);
    assert.equal(Number(settlement.excessDamagePayable), 400);
    assert.equal(Number(settlement.remainingRentalPayable), 1000); // 600 normal + 400 excess damage
    assert.equal(settlement.status, 'FORFEITED');
    assert.equal(Number(linkedInvoice.totalAmount), 1000);
  });

  it('P3-7. Expense approve (RECORDED -> APPROVED) and reject (reverses ledger & excludes from total)', async () => {
    // 1. Insert RECORDED expense directly and approve via API
    const recExp = await prisma.expense.create({
      data: {
        expenseNumber: `${RUN_TAG}-EXP-REC`,
        category: 'LUBRICANTS',
        expenseClass: 'OPERATING',
        amount: 750,
        expenseDate: new Date(),
        status: 'RECORDED',
        sourceModule: 'MANUAL',
        description: `${RUN_TAG} Engine oil lubricant pending approval`,
      },
    });
    cleanup.expenseIds.push(recExp.id);

    const appRes = await api(`/finance/expenses/${recExp.id}/approve`, {
      method: 'POST',
      token: accountantToken,
    });
    assert.equal(appRes.status, 200);
    assert.equal(appRes.body.data.status, 'APPROVED');
    const createdTxn = await prisma.financialTransaction.findUnique({
      where: { idempotencyKey: `EXP_TXN:${recExp.id}` },
    });
    assert.ok(createdTxn, 'Expected EXP_TXN financial transaction upon approval');

    // 2. Create API expense (APPROVED) and reject it
    const expRes = await api('/finance/expenses', {
      method: 'POST',
      token: accountantToken,
      body: {
        category: 'ADMINISTRATIVE',
        expenseClass: 'OPERATING',
        amount: 1200,
        expenseDate: new Date().toISOString(),
        description: `${RUN_TAG} Stationery claim to reject`,
      },
    });
    assert.equal(expRes.status, 201);
    cleanup.expenseIds.push(expRes.body.data.id);

    const rejRes = await api(`/finance/expenses/${expRes.body.data.id}/reject`, {
      method: 'POST',
      token: accountantToken,
      body: { reason: 'Missing vendor bill receipt' },
    });
    assert.equal(rejRes.status, 200);
    assert.equal(rejRes.body.data.status, 'REJECTED');

    const revTxn = await prisma.financialTransaction.findUnique({
      where: { idempotencyKey: `EXP_REJECT:${expRes.body.data.id}` },
    });
    assert.ok(revTxn, 'Expected EXP_REJECT reversing financial transaction');
    assert.equal(revTxn.direction, 'CREDIT');

    const listRes = await api(`/finance/expenses?search=${RUN_TAG}`, { token: accountantToken });
    assert.equal(listRes.status, 200);
    // Only LUBRICANTS (750) + FUEL (2375) + MAINT (1500) = 4625; rejected 1200 excluded!
    assert.equal(listRes.body.data.summary.totalOperating, 4625);
  });

  it('P3-8. 5-bucket receivable aging, upcomingDueAmount, lastCollectionDate & scheduled reminders', async () => {
    const farmerId = `${RUN_TAG}-F-AGED`;
    const due95DaysAgo = new Date(Date.now() - 95 * 24 * 60 * 60 * 1000).toISOString();
    const inv = await api('/finance/invoices', {
      method: 'POST',
      token: accountantToken,
      body: {
        farmerId,
        farmerNameSnapshot: 'Aged Farmer',
        villageNameSnapshot: `V-${RUN_TAG}`,
        dueDate: due95DaysAgo,
        items: [
          {
            sourceType: 'JOB',
            sourceId: `${RUN_TAG}-JOB-OLD`,
            serviceCode: 'COMBINE_HARVESTER',
            serviceName: 'Combine Harvester',
            billingUnit: 'ACRE',
            quantity: 1,
            unitRate: 2000,
            isVerifiedWork: true,
          },
        ],
      },
    });
    assert.equal(inv.status, 201);
    cleanup.invoiceIds.push(inv.body.data.id);

    const rec = await api('/finance/receivables', { token: accountantToken });
    assert.equal(rec.status, 200);
    for (const bucket of ['current', 'days1to30', 'days31to60', 'days61to90', 'days90Plus']) {
      assert.equal(typeof rec.body.data.aging[bucket], 'number', `Missing aging bucket ${bucket}`);
    }
    assert.ok(rec.body.data.aging.days90Plus >= 2000);
    const vRow = rec.body.data.villages.find((v) => v.villageName === `V-${RUN_TAG}`);
    assert.ok(vRow);
    assert.equal(vRow.overdueAmount, 2000);
    assert.equal(vRow.upcomingDueAmount, 0);

    const sched = await api('/finance/khata/reminders/run-scheduled', { method: 'POST', token: accountantToken });
    assert.equal(sched.status, 200);
    assert.ok(sched.body.data.sentCount >= 1);
  });

  it('P3-9. Live 12-point reconciliation, accountant dashboard, seasonal comparison, equipment perf & owner summary', async () => {
    const [recon, acct, seasonal, eqPerf, ownerSum, emiSched] = await Promise.all([
      api('/finance/reconciliation', { token: accountantToken }),
      api('/dashboard/accountant', { token: accountantToken }),
      api('/dashboard/seasonal-comparison', { token: accountantToken }),
      api('/dashboard/equipment-performance?period=season', { token: adminToken }),
      api('/dashboard/owner-summary?period=season', { token: adminToken }),
      api('/finance/loans/emis/schedule', { token: accountantToken }),
    ]);

    assert.equal(recon.status, 200);
    assert.equal(recon.body.data.summary.duplicateInvoiceSourcesCount, 0);
    assert.ok('verifiedJobsWithoutInvoices' in recon.body.data.checks);
    assert.ok('failedEvents' in recon.body.data.checks);

    assert.equal(acct.status, 200);
    assert.equal(typeof acct.body.data.metrics.outstandingReceivables, 'number');
    assert.equal(typeof acct.body.data.metrics.todayCashCollections, 'number');

    assert.equal(seasonal.status, 200);
    assert.equal(seasonal.body.data.seasons.length, 2);

    assert.equal(eqPerf.status, 200);
    assert.ok(Array.isArray(eqPerf.body.data.machines));

    assert.equal(ownerSum.status, 200);
    assert.equal(typeof ownerSum.body.data.questions.earnedRevenue, 'number');
    assert.equal(typeof ownerSum.body.data.questions.refundableDepositsHeld, 'number');

    assert.equal(emiSched.status, 200);
    assert.ok(Array.isArray(emiSched.body.data.items));
  });

  it('P3-10. Date filters (yesterday, year, soybean, wheat) & Phase 3 reports + CSV export', async () => {
    for (const p of ['yesterday', 'year', 'soybean', 'wheat']) {
      const d = await api(`/dashboard/owner?period=${p}`, { token: adminToken });
      assert.equal(d.status, 200, `Dashboard failed for period=${p}`);
      assert.equal(d.body.data.filter.period, p);
    }

    const reportTypes = [
      'expense-summary',
      'cash-movement',
      'deposit-refunds',
      'service-revenue',
      'village-revenue',
      'farmer-revenue',
      'breakdown-costs',
      'emi-schedule',
      'soybean-season',
      'wheat-season',
      'seasonal-comparison',
    ];
    for (const rt of reportTypes) {
      const r = await api(`/reports/${rt}?period=year`, { token: accountantToken });
      assert.equal(r.status, 200, `Report ${rt} failed: ${JSON.stringify(r.body)}`);
      assert.ok(Array.isArray(r.body.data.columns));
      assert.ok(Array.isArray(r.body.data.rows));
    }

    const csv = await api('/reports/expense-summary/export?period=year', { token: accountantToken });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type') || '', /text\/csv/);
  });

  it('P3-11. Guard check: Accountant cannot access admin-only owner-summary or users list', async () => {
    const r1 = await api('/dashboard/owner-summary', { token: accountantToken });
    assert.equal(r1.status, 403);
    const r2 = await api('/admin/users', { token: accountantToken });
    assert.equal(r2.status, 403);
  });
});
