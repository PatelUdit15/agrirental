import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

import { createApp } from '../src/app.js';
import { prisma } from '../src/config/db.js';
import { closeInspectionPool } from '../src/modules/integrations/upstreamAdapter.js';

const RUN_TAG = `P2-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
let server;
let baseUrl;
let adminToken;
let accountantToken;

const cleanup = {
  userIds: [],
  depositIds: [],
  invoiceIds: [],
  paymentIds: [],
  expenseIds: [],
  payrollIds: [],
  subsidyIds: [],
  notificationIds: [],
};

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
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
  adminToken = l1.body.data.accessToken;

  const acctEmail = `${RUN_TAG.toLowerCase()}-acct@dhartierp.local`;
  const u = await api('/admin/users', {
    method: 'POST',
    token: adminToken,
    body: { name: 'P2 Test Accountant', email: acctEmail, password: 'Password@123', roleCode: 'ACCOUNTANT' },
  });
  cleanup.userIds.push(u.body.data.id);
  const l2 = await api('/auth/login', { method: 'POST', body: { email: acctEmail, password: 'Password@123' } });
  accountantToken = l2.body.data.accessToken;
});

after(async () => {
  await prisma.financialTransaction.deleteMany({
    where: {
      OR: [
        { farmerId: { startsWith: RUN_TAG } },
        { description: { contains: RUN_TAG } },
        { referenceId: { in: [...cleanup.depositIds, ...cleanup.invoiceIds, ...cleanup.paymentIds, ...cleanup.expenseIds, ...cleanup.subsidyIds] } },
      ],
    },
  });
  if (cleanup.notificationIds.length) {
    await prisma.notification.deleteMany({ where: { id: { in: cleanup.notificationIds } } });
  }
  if (cleanup.depositIds.length) {
    await prisma.depositLedgerEntry.deleteMany({ where: { id: { in: cleanup.depositIds } } });
  }
  if (cleanup.paymentIds.length) {
    await prisma.payment.deleteMany({ where: { id: { in: cleanup.paymentIds } } });
  }
  if (cleanup.invoiceIds.length) {
    await prisma.invoice.deleteMany({ where: { id: { in: cleanup.invoiceIds } } });
  }
  if (cleanup.payrollIds.length) {
    await prisma.payroll.deleteMany({ where: { id: { in: cleanup.payrollIds } } });
  }
  if (cleanup.expenseIds.length) {
    await prisma.expense.deleteMany({ where: { id: { in: cleanup.expenseIds } } });
  }
  await prisma.expense.deleteMany({ where: { sourceRecordId: { in: cleanup.payrollIds } } });
  if (cleanup.subsidyIds.length) {
    await prisma.subsidyClaim.deleteMany({ where: { id: { in: cleanup.subsidyIds } } });
  }
  if (cleanup.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { actorId: { in: cleanup.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
  }
  server?.close();
  await closeInspectionPool();
  await prisma.$disconnect();
});

describe('Dharti ERP — Phase 2 Advanced Finance & Live Integration Suite', () => {
  it('P2-1. Live upstream integration feeds connect to Udit, Ritesh, and Rohit tables', async () => {
    const statusRes = await api('/integrations/status', { token: adminToken });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.data.integrations.udit_booking_fleet.connected, true);
    assert.equal(statusRes.body.data.integrations.ritesh_operator.connected, true);
    assert.equal(statusRes.body.data.integrations.rohit_assets_maintenance.connected, true);

    const dash = await api('/dashboard/owner?period=month', { token: adminToken });
    assert.equal(dash.status, 200);
    assert.equal(dash.body.data.filter.period, 'month');
    // Live counts come straight from PostgreSQL (non-null!)
    assert.ok(typeof dash.body.data.liveSnapshots.totalFarmers === 'number');
    assert.ok(typeof dash.body.data.liveSnapshots.totalEquipment === 'number');
    assert.ok(typeof dash.body.data.liveSnapshots.totalOperators === 'number');
    assert.ok(Array.isArray(dash.body.data.charts.equipmentUtilization));
    assert.ok(Array.isArray(dash.body.data.charts.seasonalPerformance));
    assert.ok(Array.isArray(dash.body.data.charts.revenueTrend));
    assert.ok(Array.isArray(dash.body.data.charts.serviceWiseRevenue));
    assert.ok(Array.isArray(dash.body.data.charts.fuelExpenseTrend));

    const eqRes = await api('/integrations/equipment', { token: adminToken });
    assert.equal(eqRes.status, 200);
    assert.ok(eqRes.body.data.items.length >= 1);
  });

  it('P2-2. Mandatory portable tool deposit scenario: sprayer 600 + 900 late + 400 damage, 1000 deposit -> 400 deduct, 600 refund, 1500 payable', async () => {
    const rentalId = `${RUN_TAG}-TOOL-SPR-1`;
    const settleRes = await api('/finance/deposits/settle', {
      method: 'POST',
      token: accountantToken,
      body: {
        toolRentalId: rentalId,
        toolRentalCode: `TR-${RUN_TAG}`,
        farmerId: `${RUN_TAG}-FRM-SPR`,
        farmerNameSnapshot: `Sprayer Farmer ${RUN_TAG}`,
        villageNameSnapshot: 'Village A',
        equipmentNameSnapshot: 'Battery Sprayer',
        normalRentalCharge: 600,
        lateRentalCharge: 900,
        approvedDamageCharge: 400,
        depositCollected: 1000,
        priorRentalPaid: 0,
        createRentalInvoice: true,
        idempotencyKey: `${RUN_TAG}-DEP-KEY-1`,
      },
    });
    assert.equal(settleRes.status, 201 === settleRes.status ? 201 : 200);
    const { settlement, linkedInvoice } = settleRes.body.data;
    cleanup.depositIds.push(settlement.id);
    if (linkedInvoice) cleanup.invoiceIds.push(linkedInvoice.id);

    assert.equal(Number(settlement.totalCharges), 1900);
    assert.equal(Number(settlement.depositCollected), 1000);
    assert.equal(Number(settlement.depositDeduction), 400);
    assert.equal(Number(settlement.depositRefundDue), 600);
    assert.equal(Number(settlement.remainingRentalPayable), 1500);
    assert.equal(settlement.status, 'SETTLED_PENDING_REFUND');
    // Linked invoice covers normal (600) + late (900) = 1500 ONLY (deducted 400 damage NOT double-counted!)
    assert.equal(Number(linkedInvoice.totalAmount), 1500);

    // Duplicate settlement blocked with 409
    const dupSettle = await api('/finance/deposits/settle', {
      method: 'POST',
      token: accountantToken,
      body: {
        toolRentalId: rentalId,
        farmerId: `${RUN_TAG}-FRM-SPR`,
        farmerNameSnapshot: `Sprayer Farmer ${RUN_TAG}`,
        normalRentalCharge: 600,
        lateRentalCharge: 900,
        approvedDamageCharge: 400,
        depositCollected: 1000,
      },
    });
    assert.equal(dupSettle.status, 409);
    assert.equal(dupSettle.body.code, 'DUPLICATE_DEPOSIT_SETTLEMENT');

    // Confirm actual refund payout of 600
    const refRes = await api(`/finance/deposits/${settlement.id}/confirm-refund`, {
      method: 'POST',
      token: accountantToken,
      body: { refundMethod: 'CASH', refundReference: `${RUN_TAG}-VCH-600` },
    });
    assert.equal(refRes.status, 200);
    assert.equal(refRes.body.data.status, 'REFUNDED');
    assert.equal(Number(refRes.body.data.depositRefundConfirmed), 600);

    // Duplicate refund confirmation blocked with 409
    const dupRef = await api(`/finance/deposits/${settlement.id}/confirm-refund`, {
      method: 'POST',
      token: accountantToken,
      body: { refundMethod: 'CASH', refundReference: `${RUN_TAG}-VCH-DUP` },
    });
    assert.equal(dupRef.status, 409);
  });

  it('P2-3. Fuel expense exact scenario (25L x 95 = 2,375) + duplicate block', async () => {
    const fRes = await api('/finance/expenses', {
      method: 'POST',
      token: accountantToken,
      body: {
        category: 'DIESEL',
        amount: 2375,
        quantity: 25,
        unitLabel: 'L',
        unitCost: 95,
        expenseDate: new Date().toISOString(),
        sourceModule: 'ROHIT_FUEL',
        sourceRecordId: `${RUN_TAG}-FL-25`,
        description: `Diesel 25L x 95 ${RUN_TAG}`,
      },
    });
    assert.equal(fRes.status, 201);
    assert.equal(Number(fRes.body.data.amount), 2375);
    cleanup.expenseIds.push(fRes.body.data.id);

    const dup = await api('/finance/expenses', {
      method: 'POST',
      token: accountantToken,
      body: {
        category: 'DIESEL',
        amount: 2375,
        expenseDate: new Date().toISOString(),
        sourceModule: 'ROHIT_FUEL',
        sourceRecordId: `${RUN_TAG}-FL-25`,
        description: `Dup ${RUN_TAG}`,
      },
    });
    assert.equal(dup.status, 409);
  });

  it('P2-4. Operator payroll exact scenario (180 hrs x 120 = 21,600) with allowances & deductions', async () => {
    const pr = await api('/finance/payroll', {
      method: 'POST',
      token: accountantToken,
      body: {
        periodLabel: `P2 Payroll ${RUN_TAG}`,
        periodStart: '2026-04-01T00:00:00.000Z',
        periodEnd: '2026-04-30T23:59:59.000Z',
        items: [
          {
            operatorId: `${RUN_TAG}-OP-180`,
            operatorNameSnapshot: 'Ritesh Test Op',
            approvedPayableHours: 180,
            hourlyWage: 120,
            allowancesAmount: 500,
            deductionsAmount: 200,
          },
        ],
      },
    });
    assert.equal(pr.status, 201);
    cleanup.payrollIds.push(pr.body.data.id);
    assert.equal(Number(pr.body.data.items[0].baseAmount), 21600);
    assert.equal(Number(pr.body.data.items[0].netAmount), 21900);
  });

  it('P2-5. Subsidy partial disbursement lifecycle (APPROVED -> PARTIALLY_RECEIVED -> RECEIVED) & pendingAmount', async () => {
    const c = await api('/finance/subsidies', {
      method: 'POST',
      token: accountantToken,
      body: {
        schemeName: `P2 Harvester ${RUN_TAG}`,
        equipmentNameSnapshot: 'Harvester P2',
        purchaseAmount: 2500000,
        eligiblePurchaseAmount: 2500000,
        subsidyPercentage: 40,
        applicationDate: new Date().toISOString(),
      },
    });
    assert.equal(c.status, 201);
    const id = c.body.data.id;
    cleanup.subsidyIds.push(id);

    await api(`/finance/subsidies/${id}/status`, { method: 'PATCH', token: accountantToken, body: { status: 'SUBMITTED' } });
    await api(`/finance/subsidies/${id}/status`, { method: 'PATCH', token: accountantToken, body: { status: 'UNDER_REVIEW' } });
    await api(`/finance/subsidies/${id}/status`, { method: 'PATCH', token: accountantToken, body: { status: 'APPROVED', approvedAmount: 1000000 } });

    const part = await api(`/finance/subsidies/${id}/status`, {
      method: 'PATCH',
      token: accountantToken,
      body: { status: 'PARTIALLY_RECEIVED', receivedAmount: 400000, receivedDate: new Date().toISOString() },
    });
    assert.equal(part.status, 200);
    assert.equal(Number(part.body.data.receivedAmount), 400000);

    const list = await api('/finance/subsidies', { token: accountantToken });
    const row = list.body.data.items.find((x) => x.id === id);
    assert.equal(row.pendingAmount, 600000);

    const full = await api(`/finance/subsidies/${id}/status`, {
      method: 'PATCH',
      token: accountantToken,
      body: { status: 'RECEIVED', receivedAmount: 1000000, receivedDate: new Date().toISOString() },
    });
    assert.equal(full.status, 200);
    assert.equal(Number(full.body.data.receivedAmount), 1000000);
  });

  it('P2-6. Notification dedupe, failure handling, retry, and read/unread', async () => {
    const dedupeKey = `${RUN_TAG}-NTF-DEDUPE`;
    const failRes = await api('/notifications/send', {
      method: 'POST',
      token: accountantToken,
      body: {
        eventType: 'PAYMENT_REMINDER',
        channel: 'SMS',
        language: 'hi',
        recipientName: 'Test Farmer',
        message: 'Test reminder',
        dedupeKey,
        simulateFailure: true,
      },
    });
    assert.equal(failRes.status, 201);
    const ntfId = failRes.body.data.id;
    cleanup.notificationIds.push(ntfId);
    assert.equal(failRes.body.data.status, 'FAILED');

    // Duplicate dedupeKey blocked (409)
    const dupNtf = await api('/notifications/send', {
      method: 'POST',
      token: accountantToken,
      body: {
        eventType: 'PAYMENT_REMINDER',
        channel: 'SMS',
        recipientName: 'Test Farmer',
        message: 'Dup reminder',
        dedupeKey,
      },
    });
    assert.equal(dupNtf.status, 409);

    // Retry failed notification -> SIMULATED, retryCount=1
    const retryRes = await api(`/notifications/${ntfId}/retry`, { method: 'POST', token: accountantToken });
    assert.equal(retryRes.status, 200);
    assert.equal(retryRes.body.data.status, 'SIMULATED');
    assert.equal(retryRes.body.data.retryCount, 1);

    // Mark read
    const readRes = await api(`/notifications/${ntfId}/read`, { method: 'PATCH', token: accountantToken });
    assert.equal(readRes.status, 200);
    assert.equal(readRes.body.data.isRead, true);
  });

  it('P2-7. All 15 Phase 2 reports generate successfully', async () => {
    const reportTypes = [
      'daily-summary',
      'weekly-summary',
      'seasonal-summary',
      'revenue',
      'collections',
      'outstanding',
      'village-dues',
      'machine-profitability',
      'machine-utilization',
      'fuel-costs',
      'maintenance-expenses',
      'operator-payroll',
      'loans-subsidies',
      'subsidy-claims',
      'deposit-liabilities',
    ];
    for (const rType of reportTypes) {
      const res = await api(`/reports/${rType}`, { token: adminToken });
      assert.equal(res.status, 200, `Report ${rType} failed with ${res.status}`);
      assert.ok(Array.isArray(res.body.data.columns));
      assert.ok(Array.isArray(res.body.data.rows));
    }
  });
});
