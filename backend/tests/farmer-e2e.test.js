import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/db.js';

const TAG = `FARMER_E2E_${Date.now()}`;
let server;
let baseUrl;
let token;
let farmerId;

const createdFieldIds = [];
const createdBookingIds = [];
const createdToolRequestIds = [];
const createdReschedIds = [];

async function apiFetch(path, options = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

before(async () => {
  const app = createApp();
  server = app.listen(0);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}/api/v1`;
});

after(async () => {
  if (createdReschedIds.length) {
    await prisma.$executeRawUnsafe(
      `DELETE FROM "farmer_reschedule_requests" WHERE id = ANY($1::uuid[])`,
      createdReschedIds
    );
  }
  if (createdBookingIds.length) {
    await prisma.notification.deleteMany({
      where: { sourceEntityId: { in: createdBookingIds } },
    });
    await prisma.$executeRawUnsafe(
      `DELETE FROM "farmer_reschedule_requests" WHERE booking_id = ANY($1::uuid[])`,
      createdBookingIds
    );
    await prisma.$executeRawUnsafe(
      `DELETE FROM "booking_rate_snapshots" WHERE booking_id = ANY($1::uuid[])`,
      createdBookingIds
    );
    await prisma.$executeRawUnsafe(
      `DELETE FROM "booking_queue" WHERE booking_id = ANY($1::uuid[])`,
      createdBookingIds
    );
    await prisma.$executeRawUnsafe(
      `DELETE FROM "bookings" WHERE id = ANY($1::uuid[])`,
      createdBookingIds
    );
  }
  if (createdToolRequestIds.length) {
    await prisma.notification.deleteMany({
      where: { sourceEntityId: { in: createdToolRequestIds } },
    });
    await prisma.$executeRawUnsafe(
      `DELETE FROM "farmer_tool_requests" WHERE id = ANY($1::uuid[])`,
      createdToolRequestIds
    );
  }
  if (createdFieldIds.length) {
    await prisma.$executeRawUnsafe(
      `DELETE FROM "fields" WHERE id = ANY($1::uuid[])`,
      createdFieldIds
    );
  }
  // Reset demo farmer language preference back to hi
  if (farmerId) {
    await prisma.user.updateMany({
      where: { email: 'farmer@dhartierp.local' },
      data: { preferredLanguage: 'hi' },
    });
  }
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
});

test('1. Farmer logs in via unified /auth/login and gets FARMER role + farmerId', async () => {
  const res = await apiFetch('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'farmer@dhartierp.local', password: 'Farmer@123' }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.user.role, 'FARMER');
  assert.ok(res.body.data.user.farmerId, 'farmerId must be returned');
  token = res.body.data.accessToken;
  farmerId = res.body.data.user.farmerId;
});

test('2. RBAC blocks FARMER from staff admin/finance write & list endpoints', async () => {
  const adminRes = await apiFetch('/admin/users');
  assert.equal(adminRes.status, 403);
  const invRes = await apiFetch('/finance/invoices');
  assert.equal(invRes.status, 403);
  const payRes = await apiFetch('/finance/payments', { method: 'POST', body: JSON.stringify({}) });
  assert.equal(payRes.status, 403);
});

test('3. Multi-language preference persists (gu -> hi)', async () => {
  const setGu = await apiFetch('/farmer/preferences', {
    method: 'PATCH',
    body: JSON.stringify({ preferredLanguage: 'gu' }),
  });
  assert.equal(setGu.status, 200);
  assert.equal(setGu.body.data.preferredLanguage, 'gu');

  const check = await apiFetch('/farmer/preferences');
  assert.equal(check.status, 200);
  assert.equal(check.body.data.preferredLanguage, 'gu');

  const setHi = await apiFetch('/farmer/preferences', {
    method: 'PATCH',
    body: JSON.stringify({ preferredLanguage: 'hi' }),
  });
  assert.equal(setHi.status, 200);
  assert.equal(setHi.body.data.preferredLanguage, 'hi');
});

test('4. Farmer dashboard returns real KPIs and ignores foreign ?farmerId spoofing', async () => {
  const res = await apiFetch('/farmer/dashboard?farmerId=5b652440-9183-4f6f-af0a-7906cae31056');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.farmer.id, farmerId, 'FARMER must not spoof another farmerId');
  assert.equal(typeof res.body.data.kpis.totalFields, 'number');
  assert.equal(typeof res.body.data.kpis.outstandingBalance, 'number');
});

test('5. My Fields: district-specific Bigha->Acre conversion, duplicate check, and update', async () => {
  const villages = await apiFetch('/farmer/reference/villages');
  assert.equal(villages.status, 200);
  assert.ok(villages.body.data.items.length > 0);
  const indoreVillage = villages.body.data.items.find((v) => v.district === 'Indore') || villages.body.data.items[0];

  const preview = await apiFetch('/farmer/fields/convert-preview', {
    method: 'POST',
    body: JSON.stringify({ villageId: indoreVillage.id, originalArea: 10, originalUnit: 'BIGHA' }),
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.ok(Number(preview.body.data.standardizedAcres) > 0);

  const created = await apiFetch('/farmer/fields', {
    method: 'POST',
    body: JSON.stringify({
      name: `${TAG}_Plot`,
      villageId: indoreVillage.id,
      originalArea: 10,
      originalUnit: 'BIGHA',
      cropType: 'Wheat',
    }),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  createdFieldIds.push(created.body.data.id);

  const dup = await apiFetch('/farmer/fields', {
    method: 'POST',
    body: JSON.stringify({
      name: `${TAG}_Plot`,
      villageId: indoreVillage.id,
      originalArea: 5,
      originalUnit: 'BIGHA',
    }),
  });
  assert.equal(dup.status, 409, 'Duplicate field name must be rejected');

  const updated = await apiFetch(`/farmer/fields/${created.body.data.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ cropType: 'Soybean', originalArea: 12 }),
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.data.cropType, 'Soybean');
  assert.equal(updated.body.data.originalArea, 12);

  // Verify cross-farmer field update isolation
  const foreignFields = await prisma.$queryRaw`
    SELECT id FROM "fields" WHERE farmer_id <> ${farmerId}::uuid AND is_active = true LIMIT 1
  `;
  if (foreignFields.length) {
    const hack = await apiFetch(`/farmer/fields/${foreignFields[0].id}`, {
      method: 'PATCH',
      body: JSON.stringify({ cropType: 'Hacked' }),
    });
    assert.equal(hack.status, 403, 'Must forbid editing another farmer field');
  }
});

test('6. Book Equipment: estimate, idempotency, duplicate prevention, live tracking, reschedule request & cancel', async () => {
  const services = await apiFetch('/farmer/services');
  assert.equal(services.status, 200);
  const configured = services.body.data.items.find((s) => s.resolvedRate?.isConfigured);
  assert.ok(configured, 'Need at least one configured rental service');
  const testFieldId = createdFieldIds[0];
  assert.ok(testFieldId);

  const est = await apiFetch('/farmer/bookings/estimate', {
    method: 'POST',
    body: JSON.stringify({ serviceId: configured.id, fieldId: testFieldId, estimatedQuantity: 3 }),
  });
  assert.equal(est.status, 200, JSON.stringify(est.body));
  assert.ok(est.body.data.estimatedAmount > 0);

  const targetDate = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  const idemKey = `${TAG}_IDEM_1`;

  const created = await apiFetch('/farmer/bookings', {
    method: 'POST',
    body: JSON.stringify({
      serviceId: configured.id,
      fieldId: testFieldId,
      cropType: 'Soybean',
      estimatedQuantity: 3,
      requestedStart: targetDate,
      idempotencyKey: idemKey,
    }),
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const bookingId = created.body.data.booking.id;
  createdBookingIds.push(bookingId);
  assert.equal(created.body.data.booking.lifecycleStatus, 'REQUESTED');
  assert.ok(created.body.data.booking.queuePosition >= 1);

  // Idempotent retry
  const retry = await apiFetch('/farmer/bookings', {
    method: 'POST',
    body: JSON.stringify({
      serviceId: configured.id,
      fieldId: testFieldId,
      estimatedQuantity: 3,
      requestedStart: targetDate,
      idempotencyKey: idemKey,
    }),
  });
  assert.equal(retry.status, 200);
  assert.equal(retry.body.data.deduplicated, true);

  // Duplicate booking same day with different key
  const dup = await apiFetch('/farmer/bookings', {
    method: 'POST',
    body: JSON.stringify({
      serviceId: configured.id,
      fieldId: testFieldId,
      estimatedQuantity: 3,
      requestedStart: targetDate,
      idempotencyKey: `${TAG}_IDEM_2`,
    }),
  });
  assert.equal(dup.status, 409, 'Duplicate booking on same day must be rejected');

  // Reschedule request
  const rReq = await apiFetch(`/farmer/bookings/${bookingId}/reschedule-request`, {
    method: 'POST',
    body: JSON.stringify({
      requestedStart: new Date(Date.now() + 9 * 24 * 3600 * 1000).toISOString(),
      reason: 'Need two days for soil preparation',
    }),
  });
  assert.equal(rReq.status, 201, JSON.stringify(rReq.body));
  createdReschedIds.push(rReq.body.data.id);

  // Cancel booking
  const cancelled = await apiFetch(`/farmer/bookings/${bookingId}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason: 'E2E test cleanup cancel' }),
  });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.equal(cancelled.body.data.lifecycleStatus, 'CANCELLED');
});

test('7. Tool rentals, finance/Khata, work verifications, straw reaper & notifications all return live data', async () => {
  const [tools, avail, fin, inv, pay, khata, ver, straw, ntf] = await Promise.all([
    apiFetch('/farmer/tool-rentals'),
    apiFetch('/farmer/tools/available'),
    apiFetch('/farmer/finance/summary'),
    apiFetch('/farmer/finance/invoices'),
    apiFetch('/farmer/finance/payments'),
    apiFetch('/farmer/finance/khata'),
    apiFetch('/farmer/work-verifications'),
    apiFetch('/farmer/straw-reaper-followups'),
    apiFetch('/farmer/notifications'),
  ]);

  assert.equal(tools.status, 200, JSON.stringify(tools.body));
  assert.equal(avail.status, 200, JSON.stringify(avail.body));
  assert.equal(fin.status, 200, JSON.stringify(fin.body));
  assert.equal(inv.status, 200, JSON.stringify(inv.body));
  assert.equal(pay.status, 200, JSON.stringify(pay.body));
  assert.equal(khata.status, 200, JSON.stringify(khata.body));
  assert.equal(ver.status, 200, JSON.stringify(ver.body));
  assert.equal(straw.status, 200, JSON.stringify(straw.body));
  assert.equal(ntf.status, 200, JSON.stringify(ntf.body));
  assert.ok(Array.isArray(ntf.body.data.items));
  assert.ok(ntf.body.data.items.length >= 1, 'Expected booking notifications from step 6');

  // If an available tool exists, test request + duplicate prevention
  const firstAvail = avail.body.data.items.find((x) => x.isAvailable);
  if (firstAvail) {
    const start = new Date(Date.now() + 5 * 24 * 3600 * 1000).toISOString();
    const tr = await apiFetch('/farmer/tool-requests', {
      method: 'POST',
      body: JSON.stringify({
        equipmentId: firstAvail.id,
        requestedStartDate: start,
        requestedDays: 2,
        idempotencyKey: `${TAG}_TRQ_1`,
      }),
    });
    assert.equal(tr.status, 201, JSON.stringify(tr.body));
    createdToolRequestIds.push(tr.body.data.request.id);

    const trDup = await apiFetch('/farmer/tool-requests', {
      method: 'POST',
      body: JSON.stringify({
        equipmentId: firstAvail.id,
        requestedStartDate: start,
        requestedDays: 2,
        idempotencyKey: `${TAG}_TRQ_2`,
      }),
    });
    assert.equal(trDup.status, 409, 'Duplicate pending tool request must be rejected');
  }
});
