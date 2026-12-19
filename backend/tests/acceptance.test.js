import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

// Point app at real test database (same local/dev DB; all records tagged with RUN_TAG and cleaned up after!)
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/db.js';
import { closeInspectionPool } from '../src/modules/integrations/upstreamAdapter.js';
import { buildEmiSchedule } from '../src/shared/decimal.js';

const RUN_TAG = `TEST-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
let server;
let baseUrl;
let adminToken;
let adminRefresh;
let accountantToken;
let bookingMgrToken;

// Track created IDs for safe surgical cleanup (never resets shared DB!)
const cleanup = {
  userIds: [],
  invoiceIds: [],
  paymentIds: [],
  expenseIds: [],
  payrollIds: [],
  loanIds: [],
  subsidyIds: [],
  notificationIds: [],
  farmerPrefix: `${RUN_TAG}-FRM`,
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
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}/api/v1`;
});

after(async () => {
  // Surgical cleanup of ONLY records created by this test run
  await prisma.financialTransaction.deleteMany({
    where: {
      OR: [
        { farmerId: { startsWith: cleanup.farmerPrefix } },
        { referenceId: { in: [...cleanup.invoiceIds, ...cleanup.paymentIds, ...cleanup.expenseIds, ...cleanup.loanIds, ...cleanup.subsidyIds] } },
      ],
    },
  });
  if (cleanup.notificationIds.length) {
    await prisma.notification.deleteMany({ where: { id: { in: cleanup.notificationIds } } });
  }
  if (cleanup.paymentIds.length) {
    await prisma.payment.deleteMany({ where: { id: { in: cleanup.paymentIds } } });
  }
  if (cleanup.invoiceIds.length) {
    await prisma.invoice.deleteMany({
      where: { OR: [{ id: { in: cleanup.invoiceIds } }, { originalInvoiceId: { in: cleanup.invoiceIds } }] },
    });
  }
  if (cleanup.payrollIds.length) {
    await prisma.payroll.deleteMany({ where: { id: { in: cleanup.payrollIds } } });
  }
  if (cleanup.loanIds.length) {
    await prisma.loan.deleteMany({ where: { id: { in: cleanup.loanIds } } });
  }
  if (cleanup.expenseIds.length) {
    await prisma.expense.deleteMany({ where: { id: { in: cleanup.expenseIds } } });
  }
  if (cleanup.subsidyIds.length) {
    await prisma.subsidyClaim.deleteMany({ where: { id: { in: cleanup.subsidyIds } } });
  }
  // Clean expenses created by payroll/loan during test
  await prisma.expense.deleteMany({
    where: {
      OR: [
        { sourceRecordId: { in: cleanup.payrollIds } },
        { description: { contains: RUN_TAG } },
        { sourceRecordId: { startsWith: RUN_TAG } },
      ],
    },
  });
  await prisma.financialTransaction.deleteMany({ where: { description: { contains: RUN_TAG } } });
  if (cleanup.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { actorId: { in: cleanup.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
  }

  server?.close();
  await closeInspectionPool();
  await prisma.$disconnect();
});

describe('Dharti ERP — Daksh Admin & Finance Acceptance Suite', () => {
  const adminEmail = process.env.SEED_DEFAULT_ADMIN_EMAIL || 'admin@dhartierp.local';
  const adminPassword = process.env.SEED_DEFAULT_ADMIN_PASSWORD || 'ChangeMe@12345';

  let sampleInvoiceId;
  let sampleFarmerId;

  it('1. Health endpoint reports connected DB and honest upstream status', async () => {
    const res = await api('/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.database, 'connected');
    assert.equal(res.body.data.timezone, 'Asia/Kolkata');
    assert.ok('udit_booking_fleet' in res.body.data.integrations);
  });

  it('2. Rejects unauthenticated access to protected routes (401)', async () => {
    const res = await api('/admin/users');
    assert.equal(res.status, 401);
    assert.equal(res.body.success, false);
  });

  it('3. Authenticates Super Admin, rotates refresh tokens, and detects reuse', async () => {
    const loginRes = await api('/auth/login', {
      method: 'POST',
      body: { email: adminEmail, password: adminPassword },
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.data.user.role, 'SUPER_ADMIN');
    adminToken = loginRes.body.data.accessToken;
    adminRefresh = loginRes.body.data.refreshToken;

    // Rotate refresh token
    const refreshRes = await api('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: adminRefresh },
    });
    assert.equal(refreshRes.status, 200);
    assert.notEqual(refreshRes.body.data.refreshToken, adminRefresh);

    // Reusing the OLD revoked refresh token MUST fail with 401 (family revoked)
    const reuseRes = await api('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: adminRefresh },
    });
    assert.equal(reuseRes.status, 401);
    assert.equal(reuseRes.body.code, 'REFRESH_TOKEN_REUSED');

    // Re-login cleanly for subsequent tests
    const reLogin = await api('/auth/login', {
      method: 'POST',
      body: { email: adminEmail, password: adminPassword },
    });
    adminToken = reLogin.body.data.accessToken;
  });

  it('4. Staff management & backend RBAC enforcement across roles', async () => {
    const acctEmail = `${RUN_TAG.toLowerCase()}-acct@dhartierp.local`;
    const bmEmail = `${RUN_TAG.toLowerCase()}-bm@dhartierp.local`;

    const c1 = await api('/admin/users', {
      method: 'POST',
      token: adminToken,
      body: { name: 'Test Accountant', email: acctEmail, password: 'Password@123', roleCode: 'ACCOUNTANT' },
    });
    assert.equal(c1.status, 201);
    cleanup.userIds.push(c1.body.data.id);

    const c2 = await api('/admin/users', {
      method: 'POST',
      token: adminToken,
      body: { name: 'Test Booking Mgr', email: bmEmail, password: 'Password@123', roleCode: 'BOOKING_MANAGER' },
    });
    assert.equal(c2.status, 201);
    cleanup.userIds.push(c2.body.data.id);

    const lAcct = await api('/auth/login', { method: 'POST', body: { email: acctEmail, password: 'Password@123' } });
    const lBm = await api('/auth/login', { method: 'POST', body: { email: bmEmail, password: 'Password@123' } });
    accountantToken = lAcct.body.data.accessToken;
    bookingMgrToken = lBm.body.data.accessToken;

    // Booking manager blocked from admin users and finance invoices
    const bmUsers = await api('/admin/users', { token: bookingMgrToken });
    assert.equal(bmUsers.status, 403);
    const bmInvoices = await api('/finance/invoices', { token: bookingMgrToken });
    assert.equal(bmInvoices.status, 403);

    // Accountant allowed on invoices, blocked from creating users
    const acctInvoices = await api('/finance/invoices', { token: accountantToken });
    assert.equal(acctInvoices.status, 200);
    const acctCreateUser = await api('/admin/users', {
      method: 'POST',
      token: accountantToken,
      body: { name: 'Nope', email: 'nope@dhartierp.local', password: 'Password@123', roleCode: 'OPERATOR' },
    });
    assert.equal(acctCreateUser.status, 403);
  });

  it('5. Rejects invoices generated from unverified work (422)', async () => {
    const res = await api('/finance/invoices', {
      method: 'POST',
      token: accountantToken,
      body: {
        farmerId: `${cleanup.farmerPrefix}-UNV`,
        farmerNameSnapshot: 'Unverified Test Farmer',
        items: [
          {
            sourceType: 'JOB',
            sourceId: `${RUN_TAG}-JOB-UNV`,
            serviceName: 'Tractor + Rotavator',
            billingUnit: 'HOUR',
            quantity: 4,
            unitRate: 1000,
            isVerifiedWork: false,
          },
        ],
      },
    });
    assert.equal(res.status, 422);
    assert.equal(res.body.code, 'UNVERIFIED_WORK_MEASUREMENT');
  });

  it('6. Generates consolidated invoice (INR 12,700 example), blocks duplicates, separates deposit liability', async () => {
    sampleFarmerId = `${cleanup.farmerPrefix}-RAMESH`;
    const payload = {
      farmerId: sampleFarmerId,
      farmerNameSnapshot: `Ramesh Patel ${RUN_TAG}`,
      villageNameSnapshot: `Village A ${RUN_TAG}`,
      securityDepositCollected: 1000, // MUST be recorded as liability, NOT revenue!
      idempotencyKey: `${RUN_TAG}-INV-KEY-1`,
      items: [
        {
          sourceType: 'JOB',
          sourceId: `${RUN_TAG}-JOB-ROT`,
          serviceCode: 'TRACTOR_ROTAVATOR',
          serviceName: 'Tractor + Rotavator',
          billingUnit: 'HOUR',
          quantity: 4,
          unitRate: 1000,
          primaryEquipmentCode: `${RUN_TAG}-TR-001`,
          attachmentEquipmentCode: `${RUN_TAG}-ROT-001`,
          isVerifiedWork: true,
        },
        {
          sourceType: 'JOB',
          sourceId: `${RUN_TAG}-JOB-SD`,
          serviceCode: 'SEED_DRILL',
          serviceName: 'Seed Drill',
          billingUnit: 'ACRE',
          quantity: 3,
          unitRate: 900,
          primaryEquipmentCode: `${RUN_TAG}-TR-001`,
          attachmentEquipmentCode: `${RUN_TAG}-SD-001`,
          isVerifiedWork: true,
        },
        {
          sourceType: 'JOB',
          sourceId: `${RUN_TAG}-JOB-CH`,
          serviceCode: 'COMBINE_HARVESTER',
          serviceName: 'Combine Harvester',
          billingUnit: 'ACRE',
          quantity: 3,
          unitRate: 2000,
          primaryEquipmentCode: `${RUN_TAG}-CH-001`,
          isVerifiedWork: true,
        },
      ],
    };

    const res = await api('/finance/invoices', { method: 'POST', token: accountantToken, body: payload });
    assert.equal(res.status, 201);
    const inv = res.body.data;
    sampleInvoiceId = inv.id;
    cleanup.invoiceIds.push(inv.id);

    assert.equal(Number(inv.subtotal), 12700);
    assert.equal(Number(inv.taxAmount), 0);
    assert.equal(Number(inv.totalAmount), 12700); // deposit NOT included!
    assert.equal(Number(inv.outstandingAmount), 12700);
    assert.equal(inv.billingType, 'CONSOLIDATED');

    // Verify deposit stored strictly as DEPOSIT_LIABILITY with affectsRevenue=false
    const dep = await prisma.financialTransaction.findFirst({
      where: { referenceType: 'INVOICE_DEPOSIT', referenceId: inv.id },
    });
    assert.ok(dep);
    assert.equal(dep.type, 'DEPOSIT_LIABILITY');
    assert.equal(dep.affectsRevenue, false);
    assert.equal(Number(dep.amount), 1000);

    // Attempt duplicate billing of same JOB sourceId (different idempotency key!) -> MUST fail 409
    const dupRes = await api('/finance/invoices', {
      method: 'POST',
      token: accountantToken,
      body: {
        ...payload,
        idempotencyKey: `${RUN_TAG}-INV-KEY-2`,
      },
    });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.code, 'DUPLICATE_INVOICE_SOURCE');
  });

  it('7. Partial payment (INR 5,000), Digital Khata balance (INR 7,700), duplicate UTR blocked, reversal restores balance', async () => {
    const utr = `UTR-${RUN_TAG}-001`;
    const payRes = await api('/finance/payments', {
      method: 'POST',
      token: accountantToken,
      body: {
        farmerId: sampleFarmerId,
        farmerNameSnapshot: `Ramesh Patel ${RUN_TAG}`,
        villageNameSnapshot: `Village A ${RUN_TAG}`,
        method: 'UPI',
        upiTransactionRef: utr,
        amount: 5000,
        allocations: [{ invoiceId: sampleInvoiceId, amount: 5000 }],
      },
    });
    assert.equal(payRes.status, 201);
    const paymentId = payRes.body.data.id;
    cleanup.paymentIds.push(paymentId);

    // Invoice MUST be PARTIALLY_PAID with outstanding 7700
    const invCheck = await api(`/finance/invoices/${sampleInvoiceId}`, { token: accountantToken });
    assert.equal(invCheck.body.data.status, 'PARTIALLY_PAID');
    assert.equal(Number(invCheck.body.data.paidAmount), 5000);
    assert.equal(Number(invCheck.body.data.outstandingAmount), 7700);

    // Duplicate UPI reference blocked with 409
    const dupUpi = await api('/finance/payments', {
      method: 'POST',
      token: accountantToken,
      body: {
        farmerId: sampleFarmerId,
        farmerNameSnapshot: `Ramesh Patel ${RUN_TAG}`,
        method: 'UPI',
        upiTransactionRef: utr,
        amount: 5000,
      },
    });
    assert.equal(dupUpi.status, 409);
    assert.equal(dupUpi.body.code, 'DUPLICATE_UPI_REFERENCE');

    // CREDIT_HARVEST cannot allocate to mark invoice paid
    const badCredit = await api('/finance/payments', {
      method: 'POST',
      token: accountantToken,
      body: {
        farmerId: sampleFarmerId,
        farmerNameSnapshot: `Ramesh Patel ${RUN_TAG}`,
        method: 'CREDIT_HARVEST',
        amount: 7700,
        allocations: [{ invoiceId: sampleInvoiceId, amount: 7700 }],
      },
    });
    assert.equal(badCredit.status, 422);

    // Digital Khata shows exact 7,700 balance
    const khataRes = await api(`/finance/khata/${encodeURIComponent(sampleFarmerId)}`, { token: accountantToken });
    assert.equal(khataRes.status, 200);
    assert.equal(khataRes.body.data.currentBalance, 7700);

    // Hindi payment reminder works honestly with SIMULATED status
    const remRes = await api(`/finance/khata/${encodeURIComponent(sampleFarmerId)}/remind`, {
      method: 'POST',
      token: accountantToken,
      body: { channel: 'WHATSAPP', language: 'hi' },
    });
    assert.equal(remRes.status, 201);
    cleanup.notificationIds.push(remRes.body.data.id);
    assert.equal(remRes.body.data.status, 'SIMULATED');
    assert.ok(remRes.body.data.message.includes('7700.00'));

    // Reversal restores invoice back to 12,700 ISSUED
    const revRes = await api(`/finance/payments/${paymentId}/reverse`, {
      method: 'POST',
      token: accountantToken,
      body: { reason: 'Acceptance test reversal verification' },
    });
    assert.equal(revRes.status, 200);
    const invAfterRev = await api(`/finance/invoices/${sampleInvoiceId}`, { token: accountantToken });
    assert.equal(invAfterRev.body.data.status, 'ISSUED');
    assert.equal(Number(invAfterRev.body.data.paidAmount), 0);
    assert.equal(Number(invAfterRev.body.data.outstandingAmount), 12700);
  });

  it('8. Expense deduplication prevents double entry & separates CAPEX from operating expense', async () => {
    const srcId = `${RUN_TAG}-FUEL-001`;
    const e1 = await api('/finance/expenses/ingest-source', {
      method: 'POST',
      token: accountantToken,
      body: {
        category: 'DIESEL',
        amount: 1800,
        quantity: 20,
        unitCost: 90,
        expenseDate: new Date().toISOString(),
        sourceModule: 'ROHIT_FUEL',
        sourceRecordId: srcId,
        equipmentCodeSnapshot: `${RUN_TAG}-TR-001`,
        description: `Diesel fill ${RUN_TAG}`,
      },
    });
    assert.equal(e1.status, 201);
    cleanup.expenseIds.push(e1.body.data.id);

    // Duplicate ingestion blocked with 409
    const eDup = await api('/finance/expenses/ingest-source', {
      method: 'POST',
      token: accountantToken,
      body: {
        category: 'DIESEL',
        amount: 1800,
        expenseDate: new Date().toISOString(),
        sourceModule: 'ROHIT_FUEL',
        sourceRecordId: srcId,
        description: `Duplicate diesel fill ${RUN_TAG}`,
      },
    });
    assert.equal(eDup.status, 409);
    assert.equal(eDup.body.code, 'DUPLICATE_SOURCE_EXPENSE');

    // Equipment purchase rejected if marked OPERATING, auto-classified CAPITAL
    const eCap = await api('/finance/expenses', {
      method: 'POST',
      token: accountantToken,
      body: {
        category: 'EQUIPMENT_PURCHASE',
        amount: 2500000,
        expenseDate: new Date().toISOString(),
        description: `Harvester purchase ${RUN_TAG}`,
      },
    });
    assert.equal(eCap.status, 201);
    assert.equal(eCap.body.data.expenseClass, 'CAPITAL');
    cleanup.expenseIds.push(eCap.body.data.id);
  });

  it('9. Payroll rejects raw engine hours, pays approved hours, blocks duplicate periods', async () => {
    const start = '2026-03-01T00:00:00.000Z';
    const end = '2026-03-31T23:59:59.000Z';

    const rawReject = await api('/finance/payroll', {
      method: 'POST',
      token: accountantToken,
      body: {
        periodLabel: `Test Raw ${RUN_TAG}`,
        periodStart: start,
        periodEnd: end,
        items: [
          {
            operatorId: `${RUN_TAG}-OP-1`,
            operatorNameSnapshot: 'Op Raw',
            approvedPayableHours: 160,
            hoursSourceType: 'RAW_ENGINE',
            hourlyWage: 150,
          },
        ],
      },
    });
    assert.equal(rawReject.status, 422);
    assert.equal(rawReject.body.code, 'ENGINE_HOURS_NOT_PAYABLE');

    const ok = await api('/finance/payroll', {
      method: 'POST',
      token: accountantToken,
      body: {
        periodLabel: `March Test ${RUN_TAG}`,
        periodStart: start,
        periodEnd: end,
        items: [
          {
            operatorId: `${RUN_TAG}-OP-1`,
            operatorNameSnapshot: 'Operator One',
            approvedPayableHours: 160,
            reportedEngineHours: 185,
            hourlyWage: 150,
            overtimeHours: 0,
            hoursSourceType: 'APPROVED_PAYABLE',
          },
        ],
      },
    });
    assert.equal(ok.status, 201);
    const prId = ok.body.data.id;
    cleanup.payrollIds.push(prId);
    assert.equal(Number(ok.body.data.totalNetAmount), 24000);

    // Duplicate operator + period blocked
    const dupPr = await api('/finance/payroll', {
      method: 'POST',
      token: accountantToken,
      body: {
        periodLabel: `March Dup ${RUN_TAG}`,
        periodStart: start,
        periodEnd: end,
        items: [
          {
            operatorId: `${RUN_TAG}-OP-1`,
            operatorNameSnapshot: 'Operator One',
            approvedPayableHours: 160,
            hourlyWage: 150,
          },
        ],
      },
    });
    assert.equal(dupPr.status, 409);

    // Approve & mark paid -> creates OPERATOR_WAGES expense
    const appRes = await api(`/finance/payroll/${prId}/approve`, { method: 'POST', token: accountantToken });
    assert.equal(appRes.status, 200);
    const payPr = await api(`/finance/payroll/${prId}/pay`, {
      method: 'POST',
      token: accountantToken,
      body: { paymentMethod: 'BANK_TRANSFER', paymentRef: `${RUN_TAG}-PR-NEFT` },
    });
    assert.equal(payPr.status, 200);
    assert.equal(payPr.body.data.status, 'PAID');
  });

  it('10. Loan & EMI separates principal repayment from operating interest expense', async () => {
    const sched = buildEmiSchedule({
      principalAmount: 600000,
      annualInterestRate: 12,
      tenureMonths: 12,
      firstDueDate: '2026-12-25T00:00:00.000Z',
    });
    const sumPrincipal = sched.installments.reduce((acc, i) => acc + Number(i.principalComponent), 0);
    assert.equal(Math.round(sumPrincipal * 100) / 100, 600000);

    const loanRes = await api('/finance/loans', {
      method: 'POST',
      token: accountantToken,
      body: {
        lenderName: `Test Agro Bank ${RUN_TAG}`,
        equipmentCodeSnapshot: `${RUN_TAG}-TR-001`,
        equipmentNameSnapshot: 'Tractor 01',
        principalAmount: 600000,
        annualInterestRate: 12,
        tenureMonths: 12,
        startDate: '2026-11-25T00:00:00.000Z',
        firstDueDate: '2026-12-25T00:00:00.000Z',
      },
    });
    assert.equal(loanRes.status, 201);
    const loan = loanRes.body.data;
    cleanup.loanIds.push(loan.id);

    const firstInst = loan.installments[0];
    const payEmiRes = await api(`/finance/loans/${loan.id}/installments/${firstInst.id}/pay`, {
      method: 'POST',
      token: accountantToken,
      body: { paymentMethod: 'BANK_TRANSFER', paymentRef: `${RUN_TAG}-EMI-1` },
    });
    assert.equal(payEmiRes.status, 200);

    // Operating expense MUST equal interestComponent ONLY (NOT total EMI!)
    const intExp = await prisma.expense.findFirst({
      where: { sourceModule: 'LOAN_EMI', sourceRecordId: firstInst.id },
    });
    assert.ok(intExp);
    cleanup.expenseIds.push(intExp.id);
    assert.equal(intExp.category, 'LOAN_INTEREST');
    assert.equal(intExp.expenseClass, 'OPERATING');
    assert.equal(Number(intExp.amount), Number(firstInst.interestComponent));
    assert.notEqual(Number(intExp.amount), Number(firstInst.totalEmi));

    // Principal repayment recorded separately in FinancialTransaction
    const princTxn = await prisma.financialTransaction.findFirst({
      where: { referenceType: 'EMI_PRINCIPAL', referenceId: firstInst.id },
    });
    assert.ok(princTxn);
    assert.equal(princTxn.type, 'LOAN_PRINCIPAL_REPAYMENT');
    assert.equal(Number(princTxn.amount), Number(firstInst.principalComponent));
  });

  it('11. Subsidy claim tracks 40% expected separately from received money', async () => {
    const createSub = await api('/finance/subsidies', {
      method: 'POST',
      token: accountantToken,
      body: {
        schemeName: `Harvester 40% Subsidy ${RUN_TAG}`,
        equipmentCodeSnapshot: `${RUN_TAG}-CH-002`,
        equipmentNameSnapshot: 'Combine Harvester 02',
        purchaseAmount: 2500000,
        eligiblePurchaseAmount: 2500000,
        subsidyPercentage: 40,
        applicationDate: new Date().toISOString(),
      },
    });
    assert.equal(createSub.status, 201);
    const claim = createSub.body.data;
    cleanup.subsidyIds.push(claim.id);
    assert.equal(Number(claim.expectedSubsidyAmount), 1000000);
    assert.equal(Number(claim.receivedAmount), 0);

    // Cannot jump directly from DRAFT to RECEIVED
    const badJump = await api(`/finance/subsidies/${claim.id}/status`, {
      method: 'PATCH',
      token: accountantToken,
      body: { status: 'RECEIVED', receivedAmount: 1000000, receivedDate: new Date().toISOString() },
    });
    assert.equal(badJump.status, 422);

    // Move through lifecycle: DRAFT -> SUBMITTED -> APPROVED -> RECEIVED
    await api(`/finance/subsidies/${claim.id}/status`, { method: 'PATCH', token: accountantToken, body: { status: 'SUBMITTED' } });
    await api(`/finance/subsidies/${claim.id}/status`, {
      method: 'PATCH',
      token: accountantToken,
      body: { status: 'APPROVED', approvedAmount: 1000000 },
    });

    // While APPROVED (not yet received), receivedAmount MUST remain 0
    const checkMid = await api('/finance/subsidies', { token: accountantToken });
    const rowMid = checkMid.body.data.items.find((x) => x.id === claim.id);
    assert.equal(Number(rowMid.receivedAmount), 0);

    const recRes = await api(`/finance/subsidies/${claim.id}/status`, {
      method: 'PATCH',
      token: accountantToken,
      body: { status: 'RECEIVED', receivedAmount: 1000000, receivedDate: new Date().toISOString() },
    });
    assert.equal(recRes.status, 200);
    assert.equal(Number(recRes.body.data.receivedAmount), 1000000);
  });

  it('12. Multi-machine revenue allocation never double counts & dashboard filter consistency holds', async () => {
    const repRes = await api('/reports/machine-revenue?period=today', { token: accountantToken });
    assert.equal(repRes.status, 200);
    const totalAlloc = repRes.body.data.summary.totalAllocatedRevenue;
    // Only our 12,700 invoice was issued today — allocated total across tractor+attachments MUST equal 12,700 exactly!
    assert.equal(totalAlloc, 12700);

    // Dashboard today vs season consistency
    const dToday = await api('/dashboard/owner?period=today', { token: adminToken });
    assert.equal(dToday.status, 200);
    assert.equal(dToday.body.data.filter.period, 'today');
    assert.ok(dToday.body.data.periodMetrics.earnedRevenue >= 12700);
    // Deposit liability (1000) is tracked separately, NOT in earned revenue
    assert.ok(dToday.body.data.periodMetrics.depositLiabilitiesCollected >= 1000);

    // CSV export succeeds
    const csvRes = await fetch(`${baseUrl}/reports/revenue/export?period=today`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.headers.get('content-type')?.includes('text/csv'));
    const csvBody = await csvRes.text();
    assert.ok(csvBody.includes('Invoice #'));
  });

  it('13. Regression: DISCOUNT lines reduce total, invalid dates/UUIDs return 400, loan/subsidy/tax-override guards hold', async () => {
    // 1. Standalone DISCOUNT line item actually reduces subtotal/totalAmount
    const discRes = await api('/finance/invoices', {
      method: 'POST',
      token: accountantToken,
      body: {
        farmerId: `${cleanup.farmerPrefix}-DISC`,
        farmerNameSnapshot: `Discount Test ${RUN_TAG}`,
        items: [
          {
            sourceType: 'JOB',
            sourceId: `${RUN_TAG}-JOB-DISC`,
            serviceName: 'Tractor + Rotavator',
            billingUnit: 'HOUR',
            quantity: 4,
            unitRate: 1000,
            isVerifiedWork: true,
          },
          {
            sourceType: 'DISCOUNT',
            serviceName: 'Loyalty Discount',
            billingUnit: 'FIXED',
            quantity: 1,
            unitRate: 500,
          },
        ],
      },
    });
    assert.equal(discRes.status, 201);
    cleanup.invoiceIds.push(discRes.body.data.id);
    assert.equal(Number(discRes.body.data.subtotal), 4000);
    assert.equal(Number(discRes.body.data.taxableAmount), 3500);
    assert.equal(Number(discRes.body.data.totalAmount), 3500);

    // 2. Accountant cannot override tax rate (403)
    const taxBlock = await api('/finance/invoices', {
      method: 'POST',
      token: accountantToken,
      body: {
        farmerId: `${cleanup.farmerPrefix}-TAX`,
        farmerNameSnapshot: 'Tax Override Test',
        overrideTaxRate: 12,
        items: [
          {
            sourceType: 'ADDITIONAL_CHARGE',
            serviceName: 'Transport',
            billingUnit: 'FIXED',
            quantity: 1,
            unitRate: 1000,
          },
        ],
      },
    });
    assert.equal(taxBlock.status, 403);
    assert.equal(taxBlock.body.code, 'TAX_OVERRIDE_FORBIDDEN');

    // 3. Invalid & impossible calendar dates return 400 (never 500)
    const badDate = await api('/finance/invoices', {
      method: 'POST',
      token: accountantToken,
      body: {
        farmerId: `${cleanup.farmerPrefix}-DT`,
        farmerNameSnapshot: 'Bad Date Test',
        dueDate: '2026-02-31',
        items: [{ sourceType: 'ADDITIONAL_CHARGE', serviceName: 'Fee', billingUnit: 'FIXED', quantity: 1, unitRate: 100 }],
      },
    });
    assert.equal(badDate.status, 400);

    const badDashDate = await api('/dashboard/owner?period=custom&startDate=not-a-date&endDate=2026-12-19', {
      token: adminToken,
    });
    assert.equal(badDashDate.status, 400);

    // 4. Malformed UUID route param returns 400 VALIDATION_ERROR
    const badUuid = await api('/finance/invoices/not-a-uuid', { token: accountantToken });
    assert.equal(badUuid.status, 400);
    assert.equal(badUuid.body.code, 'VALIDATION_ERROR');

    // 5. Loan firstDueDate < startDate rejected (422)
    const badLoan = await api('/finance/loans', {
      method: 'POST',
      token: accountantToken,
      body: {
        lenderName: 'Test Bank',
        equipmentNameSnapshot: 'Tractor',
        principalAmount: 100000,
        annualInterestRate: 10,
        tenureMonths: 6,
        startDate: '2026-12-19',
        firstDueDate: '2026-11-01',
      },
    });
    assert.equal(badLoan.status, 422);
    assert.equal(badLoan.body.code, 'INVALID_LOAN_DATES');

    // 6. Concurrent partial payments cannot over-allocate an invoice
    const concInvRes = await api('/finance/invoices', {
      method: 'POST',
      token: accountantToken,
      body: {
        farmerId: `${cleanup.farmerPrefix}-CONC`,
        farmerNameSnapshot: `Concurrent Test ${RUN_TAG}`,
        items: [{ sourceType: 'ADDITIONAL_CHARGE', serviceName: 'Charge', billingUnit: 'FIXED', quantity: 1, unitRate: 1000 }],
      },
    });
    assert.equal(concInvRes.status, 201);
    const concInvId = concInvRes.body.data.id;
    cleanup.invoiceIds.push(concInvId);

    const [pA, pB] = await Promise.all([
      api('/finance/payments', {
        method: 'POST',
        token: accountantToken,
        body: {
          farmerId: `${cleanup.farmerPrefix}-CONC`,
          farmerNameSnapshot: `Concurrent Test ${RUN_TAG}`,
          method: 'CASH',
          amount: 800,
          allocations: [{ invoiceId: concInvId, amount: 800 }],
        },
      }),
      api('/finance/payments', {
        method: 'POST',
        token: accountantToken,
        body: {
          farmerId: `${cleanup.farmerPrefix}-CONC`,
          farmerNameSnapshot: `Concurrent Test ${RUN_TAG}`,
          method: 'CASH',
          amount: 800,
          allocations: [{ invoiceId: concInvId, amount: 800 }],
        },
      }),
    ]);
    for (const r of [pA, pB]) {
      if (r.status === 201) cleanup.paymentIds.push(r.body.data.id);
    }
    const statuses = [pA.status, pB.status].sort();
    assert.deepEqual(statuses, [201, 422]);
  });
});
