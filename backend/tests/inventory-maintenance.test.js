import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

import { env } from '../src/config/env.js';
import { prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { calculateSettlementAmounts } from '../src/modules/inventory-maintenance/tools.service.js';
import { computeMaintenanceStatus } from '../src/modules/inventory-maintenance/equipment.service.js';
import { ALLOWED_REPAIR_TRANSITIONS } from '../src/modules/inventory-maintenance/maintenance.service.js';
import { closeIntegrationPool } from '../src/modules/inventory-maintenance/adapters/integrationPool.js';

let server;
let baseUrl;
let adminToken;
let tempMechUserId;
let mechToken;

async function api(path, { method = 'GET', body, token = adminToken } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

test.before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}/api/v1`;

  // Real JWT for existing Daksh SUPER_ADMIN account
  const admin = await prisma.user.findUnique({ where: { email: 'admin@dhartierp.local' } });
  assert.ok(admin, 'Expected admin@dhartierp.local in shared DB');
  adminToken = jwt.sign({ sub: admin.id }, env.JWT_ACCESS_SECRET, { expiresIn: '10m' });

  // Temporary MECHANIC user for RBAC test (deleted in test.after)
  const mechRole = await prisma.role.findUnique({ where: { code: 'MECHANIC' } });
  const temp = await prisma.user.create({
    data: {
      employeeCode: `TMP-MECH-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      name: 'Temp Test Mechanic',
      email: `tmp-mech-${crypto.randomUUID()}@dhartierp.local`,
      passwordHash: 'not-used-jwt-signed',
      roleId: mechRole.id,
      isActive: true,
    },
  });
  tempMechUserId = temp.id;
  mechToken = jwt.sign({ sub: temp.id }, env.JWT_ACCESS_SECRET, { expiresIn: '10m' });
});

test.after(async () => {
  if (tempMechUserId) {
    await prisma.user.delete({ where: { id: tempMechUserId } }).catch(() => {});
  }
  await new Promise((resolve) => server.close(resolve));
  await closeIntegrationPool();
  await prisma.$disconnect();
});

test('1. Late charge and deposit settlement math matches rohit.md §8', () => {
  const calc = calculateSettlementAmounts({
    plannedDays: 2,
    lateDays: 3,
    dailyRate: 300,
    lateDailyRate: 300,
    securityDeposit: 1000,
    approvedDamageCharge: 400,
  });
  assert.equal(calc.plannedRentalCharge, 600);
  assert.equal(calc.lateRentalCharge, 900);
  assert.equal(calc.depositDeduction, 400);
  assert.equal(calc.depositRefund, 600);
  assert.equal(calc.totalPayableCharge, 1900);
});

test('2. Engine-hour overdue calculation matches rohit.md §12 (80 hrs overdue)', () => {
  const calc = computeMaintenanceStatus(1580, 1250, 250, 25);
  assert.equal(calc.nextDueHours, 1500);
  assert.equal(calc.overdueHours, 80);
  assert.equal(calc.status, 'OVERDUE');
});

test('3. Repair transition matrix blocks skipping REPORTED -> CLOSED', () => {
  assert.equal(ALLOWED_REPAIR_TRANSITIONS.REPORTED.includes('CLOSED'), false);
});

test('4. Daksh health endpoint + live Udit tables (farmers, operators, scheduling) integrate cleanly', async () => {
  const health = await api('/health', { token: null });
  assert.equal(health.status, 200);
  assert.equal(health.json.data.database, 'connected');

  const farmers = await api('/adapters/farmers');
  assert.equal(farmers.status, 200);
  assert.equal(farmers.json.data.isSimulated, false);
  assert.equal(farmers.json.data.source, 'LIVE_UDIT_FARMERS_TABLE');
  assert.ok(farmers.json.data.items.length >= 1, 'Expected live farmers from Udit table');

  const ops = await api('/adapters/operators');
  assert.equal(ops.status, 200);
  assert.equal(ops.json.data.source, 'LIVE_UDIT_OPERATORS_TABLE');
  assert.equal(ops.json.data.items.length, 10);

  const dash = await api('/inventory/dashboard');
  assert.equal(dash.status, 200);
  assert.equal(dash.json.data.schedulingSimulated, false);
  const byType = Object.fromEntries(dash.json.data.equipmentByType.map((x) => [x.name, x.count]));
  assert.equal(byType['Tractor'], 8);
  assert.ok(byType['Seed Drill'] >= 5);
  assert.equal(byType['Combine Harvester'], 2);
  assert.equal(byType['Straw Reaper'], 2);
});

test('5. Unauthenticated request to protected inventory route is rejected with 401', async () => {
  const res = await api('/equipment', { token: null });
  assert.equal(res.status, 401);
});

test('6. Concurrent tool checkout prevents double checkout (one 201, one 409) using live Udit farmer', async () => {
  const toolsRes = await api('/tools');
  const availableTool = toolsRes.json.data.find((t) => t.availability === 'AVAILABLE');
  assert.ok(availableTool);

  const farmersRes = await api('/adapters/farmers');
  const liveFarmer = farmersRes.json.data.items[0];
  assert.ok(liveFarmer);

  const payload = {
    equipmentId: availableTool.id,
    farmerId: liveFarmer.id,
    farmerNameSnapshot: liveFarmer.name,
    expectedReturnAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString(),
    conditionGrade: 'GOOD',
    depositConfirmed: true,
    securityDeposit: availableTool.securityDeposit != null ? Number(availableTool.securityDeposit) : 1000,
  };

  const [r1, r2] = await Promise.all([
    api('/tool-rentals/checkout', { method: 'POST', body: payload }),
    api('/tool-rentals/checkout', { method: 'POST', body: payload }),
  ]);

  assert.deepEqual([r1.status, r2.status].sort(), [201, 409]);

  const created = r1.status === 201 ? r1.json.data : r2.json.data;
  try {
    const retRes = await api(`/tool-rentals/${created.id}/return`, {
      method: 'POST',
      body: {
        conditionGrade: 'DAMAGED',
        damageFound: true,
        approvedDamageCharge: 400,
        damageApproved: true,
        approveForReuse: false,
      },
    });
    assert.equal(retRes.status, 200);
    assert.equal(retRes.json.data.equipment.condition, 'UNDER_MAINTENANCE');
  } finally {
    await prisma.toolRental.delete({ where: { id: created.id } }).catch(() => {});
    await prisma.equipment.update({ where: { id: availableTool.id }, data: { condition: 'ACTIVE' } }).catch(() => {});
  }
});

test('7. Negative spare part stock rejected with 409 INSUFFICIENT_STOCK', async () => {
  const partsRes = await api('/spare-parts');
  const belt = partsRes.json.data.items.find((p) => p.partCode === 'SP-BLT-001');
  const res = await api('/stock-movements', {
    method: 'POST',
    body: { sparePartId: belt.id, movementType: 'ISSUE', quantity: Number(belt.currentStock) + 1, reason: 'Out of stock test' },
  });
  assert.equal(res.status, 409);
  assert.equal(res.json.code, 'INSUFFICIENT_STOCK');
});

test('8. RBAC blocks MECHANIC from creating suppliers & RECEIPT stock movements (403)', async () => {
  const supRes = await api('/suppliers', {
    method: 'POST',
    token: mechToken,
    body: { supplierCode: 'SUP-BLK-1', name: 'Blocked Supplier' },
  });
  assert.equal(supRes.status, 403);

  const partsRes = await api('/spare-parts', { token: mechToken });
  const oil = partsRes.json.data.items.find((p) => p.partCode === 'SP-OIL-001');
  const mvRes = await api('/stock-movements', {
    method: 'POST',
    token: mechToken,
    body: { sparePartId: oil.id, movementType: 'RECEIPT', quantity: 2 },
  });
  assert.equal(mvRes.status, 403);
});

test('9. Duplicate fuel log deduplicated, decreasing meter blocked, unsafe repair close blocked', async () => {
  const eqRes = await api('/equipment?search=EQ-TR-002');
  const tr = eqRes.json.data.items.find((e) => e.equipmentCode === 'EQ-TR-002');
  const key = `merge-fuel-${crypto.randomUUID()}`;
  const f1 = await api('/fuel-logs', { method: 'POST', body: { equipmentId: tr.id, litres: 10, unitPrice: 90, idempotencyKey: key } });
  const createdFuelId = f1.json?.data?.fuelLog?.id;
  try {
    const f2 = await api('/fuel-logs', { method: 'POST', body: { equipmentId: tr.id, litres: 10, unitPrice: 90, idempotencyKey: key } });
    assert.equal(f1.status, 201);
    assert.equal(f2.status, 200);
    assert.equal(f2.json.data.deduplicated, true);
  } finally {
    if (createdFuelId) {
      await prisma.expense.deleteMany({ where: { sourceModule: 'ROHIT_FUEL', sourceRecordId: createdFuelId } }).catch(() => {});
      await prisma.fuelLog.delete({ where: { id: createdFuelId } }).catch(() => {});
    }
  }

  const eqCh = await api('/equipment?search=EQ-CH-001');
  const ch1 = eqCh.json.data.items.find((e) => e.equipmentCode === 'EQ-CH-001');
  const badMeter = await api(`/equipment/${ch1.id}/meter-readings`, { method: 'POST', body: { newHours: 1000 } });
  assert.equal(badMeter.status, 422);
  assert.equal(badMeter.json.code, 'METER_READING_DECREASE');

  const repRes = await api('/repairs');
  const targetRepair = repRes.json.data.find((r) => r.repairCode === 'REP-2026-CH01');
  assert.ok(targetRepair, 'Expected seeded repair REP-2026-CH01');
  const badClose = await api(`/repairs/${targetRepair.id}`, {
    method: 'PATCH',
    token: adminToken,
    body: { status: 'CLOSED', safetyCheckApproved: true },
  });
  assert.equal(badClose.status, 422);
});
