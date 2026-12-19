import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

import { env } from '../src/config/env.js';
import { prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { closeIntegrationPool } from '../src/modules/inventory-maintenance/adapters/integrationPool.js';

let server;
let baseUrl;
let adminToken;
let mechAToken;
let mechBToken;
let mechAId;
let mechBId;

async function api(path, { method = 'GET', body, token = adminToken } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('text/csv') ? await res.text() : await res.json();
  return { status: res.status, ct, data };
}

test.before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  const admin = await prisma.user.findUnique({ where: { email: 'admin@dhartierp.local' } });
  adminToken = jwt.sign({ sub: admin.id }, env.JWT_ACCESS_SECRET, { expiresIn: '15m' });

  const mechRole = await prisma.role.findUnique({ where: { code: 'MECHANIC' } });
  const a = await prisma.user.create({
    data: { employeeCode: `TMP-MA-${crypto.randomBytes(2).toString('hex').toUpperCase()}`, name: 'Test Mech A', email: `ma-${crypto.randomUUID()}@dhartierp.local`, passwordHash: 'x', roleId: mechRole.id },
  });
  const b = await prisma.user.create({
    data: { employeeCode: `TMP-MB-${crypto.randomBytes(2).toString('hex').toUpperCase()}`, name: 'Test Mech B', email: `mb-${crypto.randomUUID()}@dhartierp.local`, passwordHash: 'x', roleId: mechRole.id },
  });
  mechAId = a.id;
  mechBId = b.id;
  mechAToken = jwt.sign({ sub: a.id }, env.JWT_ACCESS_SECRET, { expiresIn: '15m' });
  mechBToken = jwt.sign({ sub: b.id }, env.JWT_ACCESS_SECRET, { expiresIn: '15m' });
});

test.after(async () => {
  await prisma.user.deleteMany({ where: { id: { in: [mechAId, mechBId].filter(Boolean) } } }).catch(() => {});
  await new Promise((resolve) => server.close(resolve));
  await closeIntegrationPool();
  await prisma.$disconnect();
});

test('Scenario A1: Deposit gate blocks checkout, checklists load, concurrent checkout allows only 1', async () => {
  const tpl = await api('/tools/checklist-template/BATTERY_SPRAYER');
  assert.equal(tpl.status, 200);
  assert.ok(tpl.data.data.tankCondition);

  const tools = await api('/tools');
  const tool = tools.data.data.find((t) => t.availability === 'AVAILABLE');
  const farmers = await api('/adapters/farmers');
  const farmer = farmers.data.data.items[0];
  assert.ok(tool && farmer);

  // Blocked when depositConfirmed = false
  const blocked = await api('/tool-rentals/checkout', {
    method: 'POST',
    body: {
      equipmentId: tool.id,
      farmerId: farmer.id,
      expectedReturnAt: new Date(Date.now() + 2 * 86400000).toISOString(),
      depositConfirmed: false,
    },
  });
  assert.equal(blocked.status, 422);
  assert.equal(blocked.data.code, 'DEPOSIT_CONFIRMATION_REQUIRED');

  // Parallel checkout race -> exactly one 201 and one 409
  const checkoutBody = {
    equipmentId: tool.id,
    farmerId: farmer.id,
    checkedOutAt: new Date(Date.now() - 5 * 86400000).toISOString(),
    expectedReturnAt: new Date(Date.now() - 3 * 86400000).toISOString(),
    dailyRate: 300,
    securityDeposit: 1000,
    depositConfirmed: true,
    farmerAcknowledged: true,
    checklist: { tankCondition: 'OK', batteryCondition: 'OK' },
  };
  const [r1, r2] = await Promise.all([
    api('/tool-rentals/checkout', { method: 'POST', body: checkoutBody }),
    api('/tool-rentals/checkout', { method: 'POST', body: checkoutBody }),
  ]);
  assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);

  const created = r1.status === 201 ? r1.data.data : r2.data.data;

  // Unapproved damage rejected
  const unapp = await api(`/tool-rentals/${created.id}/return`, {
    method: 'POST',
    body: { conditionGrade: 'DAMAGED', damageFound: true, approvedDamageCharge: 400, damageApproved: false },
  });
  assert.equal(unapp.status, 422);

  // Valid Whitefly return: 2d planned + 3d late + ₹400 damage = ₹600 refund, ₹1,500 rental payable, PENDING_FINANCE
  const ret = await api(`/tool-rentals/${created.id}/return`, {
    method: 'POST',
    body: {
      actualReturnAt: new Date().toISOString(),
      conditionGrade: 'DAMAGED',
      damageFound: true,
      approvedDamageCharge: 400,
      damageApproved: true,
      previouslyPaidAmount: 0,
      approveForReuse: false,
    },
  });
  assert.equal(ret.status, 200);
  assert.equal(Number(ret.data.data.plannedRentalCharge), 600);
  assert.equal(Number(ret.data.data.lateRentalCharge), 900);
  assert.equal(Number(ret.data.data.depositRefund), 600);
  assert.equal(Number(ret.data.data.remainingRentalPayable), 1500);
  assert.equal(ret.data.data.refundStatus, 'PENDING_FINANCE');
  assert.equal(ret.data.data.equipment.condition, 'UNDER_MAINTENANCE');

  // Duplicate return blocked
  const dup = await api(`/tool-rentals/${created.id}/return`, {
    method: 'POST',
    body: { conditionGrade: 'GOOD' },
  });
  assert.equal(dup.status, 409);

  await prisma.toolRental.delete({ where: { id: created.id } });
  await prisma.equipment.update({ where: { id: tool.id }, data: { condition: 'ACTIVE' } });
});

test('Scenario B1: Concurrent spare part consumption (3 belts, 2+2 parallel -> one 201, one 409)', async () => {
  const part = await prisma.sparePart.create({
    data: {
      partCode: `TMP-BLT-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      name: 'Temp Concurrency Belt',
      unit: 'PCS',
      currentStock: 3,
      minStock: 1,
      unitCost: 1850,
    },
  });

  try {
    const reqBody = { sparePartId: part.id, movementType: 'ISSUE', quantity: 2, reason: 'Concurrency test' };
    const [r1, r2] = await Promise.all([
      api('/stock-movements', { method: 'POST', body: reqBody }),
      api('/stock-movements', { method: 'POST', body: reqBody }),
    ]);
    assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);

    const winner = r1.status === 201 ? r1.data.data.movement : r2.data.data.movement;
    assert.equal(Number(winner.previousStock), 3);
    assert.equal(Number(winner.balanceAfter), 1);

    const refreshed = await prisma.sparePart.findUnique({ where: { id: part.id } });
    assert.equal(Number(refreshed.currentStock), 1);
  } finally {
    await prisma.stockMovement.deleteMany({ where: { sparePartId: part.id } });
    await prisma.sparePart.delete({ where: { id: part.id } });
  }
});

test('Scenario B2: Compatibility validation rejects Tractor + Harvester, accepts Tractor + Seed Drill', async () => {
  const eqRes = await api('/equipment?limit=50');
  const eqs = eqRes.data.data.items;
  const tractor = eqs.find((e) => e.equipmentCode === 'EQ-TR-001');
  const seedDrill = eqs.find((e) => e.equipmentCode === 'EQ-SD-001');
  const harvester = eqs.find((e) => e.equipmentCode === 'EQ-CH-002');

  const ok = await api('/equipment-compatibility/validate', {
    method: 'POST',
    body: { primaryEquipmentId: tractor.id, attachmentEquipmentId: seedDrill.id },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.data.compatible, true);

  const bad = await api('/equipment-compatibility/validate', {
    method: 'POST',
    body: { primaryEquipmentId: tractor.id, attachmentEquipmentId: harvester.id },
  });
  assert.equal(bad.status, 200);
  assert.equal(bad.data.data.compatible, false);
});

test('Scenario B3: Unauthorized mechanic cannot modify another mechanic repair (403)', async () => {
  const ch = await prisma.equipment.findFirst({ where: { equipmentCode: 'EQ-CH-002' } });
  const brk = await prisma.breakdownReport.create({
    data: {
      breakdownCode: `TMP-BRK-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      idempotencyKey: `tmp-brk-${crypto.randomUUID()}`,
      equipmentId: ch.id,
      description: 'Temp RBAC test breakdown',
      severity: 'LOW',
      assignedMechanicId: mechAId,
    },
  });
  const rep = await prisma.repairTask.create({
    data: {
      repairCode: `TMP-REP-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      breakdownReportId: brk.id,
      equipmentId: ch.id,
      status: 'ASSIGNED',
      assignedMechanicId: mechAId,
    },
  });

  try {
    const blocked = await api(`/repairs/${rep.id}`, {
      method: 'PATCH',
      token: mechBToken,
      body: { diagnosis: 'Unauthorized edit' },
    });
    assert.equal(blocked.status, 403);

    const allowed = await api(`/repairs/${rep.id}`, {
      method: 'PATCH',
      token: mechAToken,
      body: { status: 'IN_PROGRESS', diagnosis: 'Authorized Mech A edit' },
    });
    assert.equal(allowed.status, 200);
  } finally {
    await prisma.repairTask.delete({ where: { id: rep.id } });
    await prisma.breakdownReport.delete({ where: { id: brk.id } });
  }
});

test('Scenario C: Fuel 25L @ ₹95 = ₹2,375 syncs idempotently to Daksh public.expenses once', async () => {
  const tr = await prisma.equipment.findFirst({ where: { equipmentCode: 'EQ-TR-003' } });
  const key = `phase2-fuel-${crypto.randomUUID()}`;

  const f1 = await api('/fuel-logs', {
    method: 'POST',
    body: { equipmentId: tr.id, litres: 25, unitPrice: 95, idempotencyKey: key, fuelStation: 'Indore Kisan Diesel' },
  });
  const f2 = await api('/fuel-logs', {
    method: 'POST',
    body: { equipmentId: tr.id, litres: 25, unitPrice: 95, idempotencyKey: key, fuelStation: 'Indore Kisan Diesel' },
  });

  assert.equal(f1.status, 201);
  assert.equal(Number(f1.data.data.fuelLog.totalCost), 2375);
  assert.equal(f1.data.data.expenseSync.synced, true);
  assert.equal(f2.status, 200);
  assert.equal(f2.data.data.deduplicated, true);

  const expenseCount = await prisma.expense.count({
    where: { sourceModule: 'ROHIT_FUEL', sourceRecordId: f1.data.data.fuelLog.id },
  });
  assert.equal(expenseCount, 1);

  const sumRes = await api('/fuel-logs/summary?groupBy=equipment');
  assert.equal(sumRes.status, 200);
  assert.ok(sumRes.data.data.length >= 1);

  await prisma.expense.deleteMany({ where: { sourceModule: 'ROHIT_FUEL', sourceRecordId: f1.data.data.fuelLog.id } });
  await prisma.fuelLog.delete({ where: { id: f1.data.data.fuelLog.id } });
});

test('Seasonal Readiness and CSV Export return live PostgreSQL data', async () => {
  const sr = await api('/inventory/seasonal-readiness?season=rabi');
  assert.equal(sr.status, 200);
  assert.equal(typeof sr.data.data.readinessScore, 'number');
  assert.ok(sr.data.data.formula.includes('readinessScore'));
  assert.equal(typeof sr.data.data.summary.overdueMaintenance, 'number');

  const csv = await api('/inventory-reports/equipment-inventory?format=csv');
  assert.equal(csv.status, 200);
  assert.ok(csv.ct.includes('text/csv'));
  assert.ok(csv.data.includes('EQ-CH-001'));
});
