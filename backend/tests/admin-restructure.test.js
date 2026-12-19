import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

import { createApp } from '../src/app.js';
import { prisma } from '../src/config/db.js';
import { closeInspectionPool } from '../src/modules/integrations/upstreamAdapter.js';

const RUN_TAG = `ADM-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
let server;
let baseUrl;
let adminToken;
let accountantToken;

const cleanup = {
  userIds: [],
  villageIds: [],
  conversionIds: [],
  seasonIds: [],
  cropIds: [],
  equipmentTypeIds: [],
  groupRateIds: [],
  rateHistoryIds: [],
  createdServiceIds: [],
  expenseIds: [],
  restoredServices: [],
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
  assert.equal(l1.status, 200, 'Admin login failed');
  adminToken = l1.body.data.accessToken;

  const acctEmail = `${RUN_TAG.toLowerCase()}-acct@dhartierp.local`;
  const u = await api('/admin/users', {
    method: 'POST',
    token: adminToken,
    body: { name: 'ADM Test Accountant', email: acctEmail, password: 'Password@123', roleCode: 'ACCOUNTANT' },
  });
  assert.equal(u.status, 201);
  cleanup.userIds.push(u.body.data.id);

  const l2 = await api('/auth/login', { method: 'POST', body: { email: acctEmail, password: 'Password@123' } });
  assert.equal(l2.status, 200);
  accountantToken = l2.body.data.accessToken;
});

after(async () => {
  for (const rs of cleanup.restoredServices) {
    await prisma.$executeRaw`
      UPDATE "rental_services"
      SET standard_rate = ${rs.standardRate}::numeric,
          is_rate_configured = ${rs.isRateConfigured},
          updated_at = NOW()
      WHERE id = ${rs.id}::uuid
    `;
  }
  if (cleanup.rateHistoryIds.length) {
    await prisma.rentalRateHistory.deleteMany({ where: { id: { in: cleanup.rateHistoryIds } } });
  }
  if (cleanup.createdServiceIds.length) {
    await prisma.rentalRateHistory.deleteMany({ where: { serviceId: { in: cleanup.createdServiceIds } } });
    await prisma.$executeRawUnsafe(
      `DELETE FROM "rental_services" WHERE id = ANY($1::uuid[])`,
      cleanup.createdServiceIds
    );
  }
  if (cleanup.groupRateIds.length) {
    await prisma.$executeRawUnsafe(
      `DELETE FROM "group_rates" WHERE id = ANY($1::uuid[])`,
      cleanup.groupRateIds
    );
  }
  if (cleanup.cropIds.length) {
    await prisma.crop.deleteMany({ where: { id: { in: cleanup.cropIds } } });
  }
  if (cleanup.seasonIds.length) {
    await prisma.season.deleteMany({ where: { id: { in: cleanup.seasonIds } } });
  }
  if (cleanup.equipmentTypeIds.length) {
    await prisma.equipmentType.deleteMany({ where: { id: { in: cleanup.equipmentTypeIds } } });
  }
  if (cleanup.conversionIds.length) {
    await prisma.$executeRawUnsafe(
      `DELETE FROM "unit_conversions" WHERE id = ANY($1::uuid[])`,
      cleanup.conversionIds
    );
  }
  if (cleanup.villageIds.length) {
    await prisma.$executeRawUnsafe(
      `DELETE FROM "village_travel_times" WHERE destination_village_id = ANY($1::uuid[])`,
      cleanup.villageIds
    );
    await prisma.$executeRawUnsafe(
      `DELETE FROM "villages" WHERE id = ANY($1::uuid[])`,
      cleanup.villageIds
    );
  }
  if (cleanup.expenseIds.length) {
    await prisma.financialTransaction.deleteMany({ where: { referenceId: { in: cleanup.expenseIds } } });
    await prisma.expense.deleteMany({ where: { id: { in: cleanup.expenseIds } } });
  }
  if (cleanup.userIds.length) {
    await prisma.refreshToken.deleteMany({ where: { userId: { in: cleanup.userIds } } });
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: cleanup.userIds } }, { entityId: { in: cleanup.userIds } }] },
    });
    await prisma.user.deleteMany({ where: { id: { in: cleanup.userIds } } });
  }
  await prisma.auditLog.deleteMany({
    where: {
      entityId: {
        in: [
          ...cleanup.villageIds,
          ...cleanup.conversionIds,
          ...cleanup.seasonIds,
          ...cleanup.cropIds,
          ...cleanup.equipmentTypeIds,
          ...cleanup.groupRateIds,
          ...cleanup.expenseIds,
        ],
      },
    },
  });

  server?.close();
  await closeInspectionPool();
  await prisma.$disconnect();
});

describe('Dharti ERP — Super Admin Restructure (Master Data, Pricing & Governance)', () => {
  it('ADM-1. Villages CRUD reuses live villages + village_travel_times tables', async () => {
    const createRes = await api('/admin/master-data/villages', {
      method: 'POST',
      token: adminToken,
      body: {
        code: `V-${RUN_TAG}`,
        name: `Test Village ${RUN_TAG}`,
        district: 'Indore',
        tehsil: 'Sanwer',
        state: 'Madhya Pradesh',
        distanceKm: 14.5,
        travelMinutes: 28,
        isActive: true,
      },
    });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    cleanup.villageIds.push(createRes.body.data.id);

    const listRes = await api(`/admin/master-data/villages?search=${RUN_TAG}`, { token: adminToken });
    assert.equal(listRes.status, 200);
    const hit = listRes.body.data.items.find((v) => v.id === createRes.body.data.id);
    assert.ok(hit);
    assert.equal(hit.distanceKm, 14.5);

    const upd = await api(`/admin/master-data/villages/${hit.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { isActive: false },
    });
    assert.equal(upd.status, 200);
    assert.equal(upd.body.data.isActive, false);
  });

  it('ADM-2. Area conversions reuse unit_conversions and accurately convert Indore Bigha -> Acres', async () => {
    const conv = await api('/admin/master-data/area-conversions/convert', {
      method: 'POST',
      token: adminToken,
      body: { district: 'Indore', unit: 'BIGHA', value: 8 },
    });
    assert.equal(conv.status, 200, JSON.stringify(conv.body));
    assert.equal(conv.body.data.canonicalAcres, 5); // 8 * 0.625 = 5 acres
    assert.equal(conv.body.data.originalUnit, 'BIGHA');

    const ruleRes = await api('/admin/master-data/area-conversions', {
      method: 'POST',
      token: adminToken,
      body: {
        district: `Dist-${RUN_TAG}`,
        unit: 'BIGHA',
        toAcreFactor: 0.75,
        label: `${RUN_TAG} Test Bigha`,
      },
    });
    assert.equal(ruleRes.status, 201, JSON.stringify(ruleRes.body));
    cleanup.conversionIds.push(ruleRes.body.data.id);

    const customConv = await api('/admin/master-data/area-conversions/convert', {
      method: 'POST',
      token: adminToken,
      body: { district: `Dist-${RUN_TAG}`, unit: 'BIGHA', value: 4 },
    });
    assert.equal(customConv.status, 200);
    assert.equal(customConv.body.data.canonicalAcres, 3);
  });

  it('ADM-3. Farming Seasons & Crops CRUD persist and link cleanly', async () => {
    const sRes = await api('/admin/master-data/seasons', {
      method: 'POST',
      token: adminToken,
      body: { code: `S-${RUN_TAG}`, name: `Season ${RUN_TAG}`, startMonthDay: '06-01', endMonthDay: '10-31' },
    });
    assert.equal(sRes.status, 201, JSON.stringify(sRes.body));
    cleanup.seasonIds.push(sRes.body.data.id);

    const cRes = await api('/admin/master-data/crops', {
      method: 'POST',
      token: adminToken,
      body: { code: `C-${RUN_TAG}`, name: `Crop ${RUN_TAG}`, seasonId: sRes.body.data.id },
    });
    assert.equal(cRes.status, 201, JSON.stringify(cRes.body));
    cleanup.cropIds.push(cRes.body.data.id);

    const listCrops = await api(`/admin/master-data/crops?seasonId=${sRes.body.data.id}`, { token: accountantToken });
    assert.equal(listCrops.status, 200);
    assert.equal(listCrops.body.data.items.length, 1);
  });

  it('ADM-4. Equipment Categories reuse live equipment_types table', async () => {
    const createRes = await api('/admin/master-data/equipment-categories', {
      method: 'POST',
      token: adminToken,
      body: {
        code: `ET-${RUN_TAG}`,
        name: `Category ${RUN_TAG}`,
        category: 'ATTACHMENT',
        requiresOperator: false,
        defaultIntervalHrs: 250,
      },
    });
    assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
    cleanup.equipmentTypeIds.push(createRes.body.data.id);

    const listRes = await api('/admin/master-data/equipment-categories', { token: adminToken });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.body.data.items.some((e) => e.id === createRes.body.data.id));
  });

  it('ADM-5. Rental Pricing updates live rental_services and appends effective-dated rental_rate_history', async () => {
    const listBefore = await api('/admin/pricing/services', { token: adminToken });
    assert.equal(listBefore.status, 200);
    const svc = listBefore.body.data.items.find((s) => s.code === 'SVC-STRAW-REAPER');
    assert.ok(svc, 'Expected seeded SVC-STRAW-REAPER');
    const prevRate = svc.standardRate;
    cleanup.restoredServices.push({ id: svc.id, standardRate: prevRate, isRateConfigured: svc.isRateConfigured });

    const upd = await api(`/admin/pricing/services/${svc.id}`, {
      method: 'PUT',
      token: adminToken,
      body: {
        standardRate: 1450,
        changeReason: `${RUN_TAG} Straw reaper seasonal rate test`,
      },
    });
    assert.equal(upd.status, 200, JSON.stringify(upd.body));
    assert.equal(upd.body.data.service.standardRate, 1450);
    assert.ok(upd.body.data.historyEntry.id);
    cleanup.rateHistoryIds.push(upd.body.data.historyEntry.id);

    const contracts = await api('/admin/pricing/contracts', { token: adminToken });
    assert.equal(contracts.status, 200);
    assert.equal(contracts.body.data.roles.length, 7);
  });

  it('ADM-6. Group Pricing CRUD reuses live group_rates + farmer_groups', async () => {
    const gp = await api('/admin/pricing/groups', { token: adminToken });
    assert.equal(gp.status, 200);
    if (gp.body.data.groups.length > 0 && gp.body.data.services.length > 0) {
      const created = await api('/admin/pricing/groups', {
        method: 'POST',
        token: adminToken,
        body: {
          groupId: gp.body.data.groups[0].id,
          serviceId: gp.body.data.services[0].id,
          agreedRate: 850,
          billingUnit: gp.body.data.services[0].billingUnit,
          notes: `${RUN_TAG} Test negotiated rate`,
        },
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      cleanup.groupRateIds.push(created.body.data.id);
    }
  });

  it('ADM-7. INSURANCE expense category works and Accountant cannot mutate admin master-data/pricing (403)', async () => {
    const exp = await api('/finance/expenses', {
      method: 'POST',
      token: accountantToken,
      body: {
        category: 'INSURANCE',
        expenseClass: 'OPERATING',
        amount: 3200,
        expenseDate: new Date().toISOString(),
        description: `${RUN_TAG} Tractor insurance renewal`,
      },
    });
    assert.equal(exp.status, 201, JSON.stringify(exp.body));
    cleanup.expenseIds.push(exp.body.data.id);

    const f1 = await api('/admin/master-data/villages', {
      method: 'POST',
      token: accountantToken,
      body: { code: `BLK-${RUN_TAG}`, name: 'Blocked Village', district: 'Indore' },
    });
    assert.equal(f1.status, 403);

    const f2 = await api('/admin/master-data/seasons', {
      method: 'POST',
      token: accountantToken,
      body: { code: `BLK-${RUN_TAG}`, name: 'Blocked Season', startMonthDay: '06-01', endMonthDay: '10-31' },
    });
    assert.equal(f2.status, 403);

    const f3 = await api('/admin/pricing/groups', {
      method: 'POST',
      token: accountantToken,
      body: { groupId: crypto.randomUUID(), serviceId: crypto.randomUUID(), agreedRate: 500, billingUnit: 'PER_ACRE' },
    });
    assert.equal(f3.status, 403);
  });

  it('ADM-8. Auto-generated ABC_XYZ_0XX village codes, MP/Gujarat locations, auto codes & Add Rental Pricing', async () => {
    // 1. Locations catalog returns only Madhya Pradesh & Gujarat
    const loc = await api('/admin/master-data/locations', { token: adminToken });
    assert.equal(loc.status, 200);
    assert.deepEqual(loc.body.data.states, ['Madhya Pradesh', 'Gujarat']);
    assert.ok(loc.body.data.districtsByState['Madhya Pradesh'].includes('Indore'));
    assert.ok(loc.body.data.districtsByState.Gujarat.includes('Ahmedabad'));

    // Unsupported state rejected
    const badState = await api('/admin/master-data/villages', {
      method: 'POST',
      token: adminToken,
      body: { name: 'PuneTest', state: 'Maharashtra', district: 'Pune' },
    });
    assert.equal(badState.status, 400);

    // 2. Auto-generated sequential village codes (ABC_XYZ_0XX)
    const v1 = await api('/admin/master-data/villages', {
      method: 'POST',
      token: adminToken,
      body: { name: `Zqv${RUN_TAG}`, state: 'Gujarat', district: 'Ahmedabad' },
    });
    assert.equal(v1.status, 201, JSON.stringify(v1.body));
    cleanup.villageIds.push(v1.body.data.id);
    assert.match(v1.body.data.code, /^ZQV_AHM_\d{3}$/);

    const v2 = await api('/admin/master-data/villages', {
      method: 'POST',
      token: adminToken,
      body: { name: `Zqvw${RUN_TAG}`, state: 'Gujarat', district: 'Ahmedabad' },
    });
    assert.equal(v2.status, 201, JSON.stringify(v2.body));
    cleanup.villageIds.push(v2.body.data.id);
    assert.match(v2.body.data.code, /^ZQV_AHM_\d{3}$/);
    const n1 = Number(v1.body.data.code.split('_')[2]);
    const n2 = Number(v2.body.data.code.split('_')[2]);
    assert.equal(n2, n1 + 1);

    // 3. Auto-generated codes for season, crop, equipment category
    const sAuto = await api('/admin/master-data/seasons', {
      method: 'POST',
      token: adminToken,
      body: { name: `Auto Season ${RUN_TAG}`, startMonthDay: '07-01', endMonthDay: '09-30' },
    });
    assert.equal(sAuto.status, 201, JSON.stringify(sAuto.body));
    cleanup.seasonIds.push(sAuto.body.data.id);
    assert.ok(sAuto.body.data.code);

    const cAuto = await api('/admin/master-data/crops', {
      method: 'POST',
      token: adminToken,
      body: { name: `Auto Crop ${RUN_TAG}`, seasonId: sAuto.body.data.id },
    });
    assert.equal(cAuto.status, 201, JSON.stringify(cAuto.body));
    cleanup.cropIds.push(cAuto.body.data.id);
    assert.ok(cAuto.body.data.code);

    const etAuto = await api('/admin/master-data/equipment-categories', {
      method: 'POST',
      token: adminToken,
      body: { name: `Auto Cat ${RUN_TAG}`, category: 'ATTACHMENT' },
    });
    assert.equal(etAuto.status, 201, JSON.stringify(etAuto.body));
    cleanup.equipmentTypeIds.push(etAuto.body.data.id);
    assert.ok(etAuto.body.data.code.startsWith('ET_'));

    // 4. Add Rental Pricing (POST /admin/pricing/services)
    const rs = await api('/admin/pricing/services', {
      method: 'POST',
      token: adminToken,
      body: {
        name: `Laser Leveler ${RUN_TAG}`,
        billingUnit: 'PER_HOUR',
        standardRate: 1200,
        defaultDepositAmount: 500,
        includesOperator: true,
        includesFuel: false,
        changeReason: 'New seasonal service pricing',
      },
    });
    assert.equal(rs.status, 201, JSON.stringify(rs.body));
    cleanup.createdServiceIds.push(rs.body.data.service.id);
    assert.equal(rs.body.data.service.standardRate, 1200);
    assert.equal(rs.body.data.service.defaultDepositAmount, 500);
    assert.ok(rs.body.data.historyEntry.id);
  });
});
