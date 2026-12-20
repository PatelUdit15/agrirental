import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/db.js';
import { getBookingPool, closeBookingPool } from '../src/modules/booking/booking.db.js';
import { closeInspectionPool } from '../src/modules/integrations/upstreamAdapter.js';
import { closeIntegrationPool } from '../src/modules/inventory-maintenance/adapters/integrationPool.js';
import { closeTelephonyPool } from '../src/modules/telephony/exotel.service.js';
import { closeVoiceIvrPool } from '../src/modules/telephony/twilioVoiceIvr.service.js';
import { closeWhatsappPool } from '../src/modules/telephony/twilioWhatsapp.service.js';
import { convertAreaToAcres, computeGeoJsonPolygonArea, estimateTravel } from '../src/modules/booking/geoAndUnits.service.js';
import { estimateFuelReadiness } from '../src/modules/booking/weatherAndFuel.service.js';

let server;
let baseUrl;
let adminToken;
let bookingToken;
let operatorToken;

const createdBookingIds = [];
const createdGroupBookingIds = [];
const createdInquiryIds = [];
const createdFarmerIds = [];
const createdFieldIds = [];

function signUser(u) {
  return jwt.sign({ sub: u.id, role: u.role.code, email: u.email }, env.JWT_ACCESS_SECRET, { expiresIn: '1h' });
}

async function apiReq(method, path, { token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test.before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const [adminUser, bookingUser, opUser] = await Promise.all([
    prisma.user.findFirst({ where: { role: { code: 'SUPER_ADMIN' }, isActive: true }, include: { role: true } }),
    prisma.user.findFirst({ where: { role: { code: 'BOOKING_MANAGER' }, isActive: true }, include: { role: true } }),
    prisma.user.findFirst({ where: { role: { code: 'OPERATOR' }, isActive: true }, include: { role: true } }),
  ]);
  adminToken = signUser(adminUser);
  bookingToken = signUser(bookingUser);
  operatorToken = signUser(opUser);
});

test.after(async () => {
  const pool = getBookingPool();
  // Clean up test records safely in dependency order (never touch real business data!)
  for (const bid of createdBookingIds) {
    await pool.query(`DELETE FROM linked_bookings WHERE source_booking_id = $1::uuid OR child_booking_id = $1::uuid`, [bid]).catch(() => {});
    await pool.query(`DELETE FROM resource_allocations WHERE booking_id = $1::uuid`, [bid]).catch(() => {});
    const rsv = await pool.query(`SELECT resource_ref_id, quantity_reserved FROM booking_stock_reservations WHERE booking_id = $1::uuid AND resource_kind = 'DIESEL_DEPOT' AND status = 'ACTIVE'`, [bid]);
    for (const r of rsv.rows) {
      await pool.query(`UPDATE diesel_depot_stock SET reserved_litres = GREATEST(0, reserved_litres - $2) WHERE id = $1::uuid`, [r.resource_ref_id, r.quantity_reserved]).catch(() => {});
    }
    await pool.query(`DELETE FROM booking_refuel_tasks WHERE booking_id = $1::uuid`, [bid]).catch(() => {});
    await pool.query(`DELETE FROM booking_stock_reservations WHERE booking_id = $1::uuid`, [bid]).catch(() => {});
    await pool.query(`DELETE FROM booking_rate_snapshots WHERE booking_id = $1::uuid`, [bid]).catch(() => {});
    await pool.query(`DELETE FROM booking_queue WHERE booking_id = $1::uuid`, [bid]).catch(() => {});
    await pool.query(`DELETE FROM bookings WHERE id = $1::uuid`, [bid]).catch(() => {});
  }
  for (const gbid of createdGroupBookingIds) {
    const kids = await pool.query(`SELECT id FROM bookings WHERE group_booking_id = $1::uuid`, [gbid]);
    for (const k of kids.rows) {
      await pool.query(`DELETE FROM booking_rate_snapshots WHERE booking_id = $1::uuid`, [k.id]).catch(() => {});
      await pool.query(`DELETE FROM booking_queue WHERE booking_id = $1::uuid`, [k.id]).catch(() => {});
      await pool.query(`DELETE FROM bookings WHERE id = $1::uuid`, [k.id]).catch(() => {});
    }
    await pool.query(`DELETE FROM group_bookings WHERE id = $1::uuid`, [gbid]).catch(() => {});
  }
  for (const iid of createdInquiryIds) {
    await pool.query(`DELETE FROM inquiry_follow_ups WHERE inquiry_id = $1::uuid`, [iid]).catch(() => {});
    await pool.query(`DELETE FROM inquiries WHERE id = $1::uuid`, [iid]).catch(() => {});
  }
  for (const fid of createdFieldIds) {
    await pool.query(`DELETE FROM fields WHERE id = $1::uuid`, [fid]).catch(() => {});
  }
  for (const frid of createdFarmerIds) {
    await pool.query(`DELETE FROM farmers WHERE id = $1::uuid`, [frid]).catch(() => {});
  }
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(resolve));
  await closeBookingPool();
  await Promise.allSettled([
    closeInspectionPool(),
    closeIntegrationPool(),
    closeTelephonyPool(),
    closeVoiceIvrPool(),
    closeWhatsappPool(),
  ]);
  await prisma.$disconnect().catch(() => {});
});

test('1. District-specific bigha conversion preserves factor and flags missing district rule', async () => {
  const indore = await convertAreaToAcres({ originalArea: 12, unit: 'BIGHA', district: 'Indore' });
  assert.equal(indore.verified, true);
  assert.equal(indore.standardizedAcres, 7.5);
  assert.equal(indore.conversionFactor, 0.625);

  const dewas = await convertAreaToAcres({ originalArea: 8, unit: 'BIGHA', district: 'Dewas' });
  assert.equal(dewas.verified, true);
  assert.equal(dewas.standardizedAcres, 4.5);

  const missing = await convertAreaToAcres({ originalArea: 10, unit: 'BIGHA', district: 'UnknownDistrictXYZ' });
  assert.equal(missing.verified, false);
  assert.equal(missing.standardizedAcres, null);
  assert.equal(missing.source, 'MISSING_RULE');
});

test('2. Geodesic polygon area calculation matches 1 acre = 4,046.8564224 m² and rejects self-intersection', () => {
  // ~100m x 100m square near Indore => ~10,000 m² ≈ 2.47 acres
  const sq = {
    type: 'Polygon',
    coordinates: [[[75.8280, 22.9710], [75.828975, 22.9710], [75.828975, 22.9719], [75.8280, 22.9719]]],
  };
  const stats = computeGeoJsonPolygonArea(sq);
  assert.ok(stats.acres > 2.2 && stats.acres < 2.7, `Expected ~2.47 acres, got ${stats.acres}`);
  assert.equal(stats.isEstimated, true);

  // Bowtie self-intersecting polygon must be rejected
  const bowtie = {
    type: 'Polygon',
    coordinates: [[[75.82, 22.97], [75.83, 22.98], [75.83, 22.97], [75.82, 22.98]]],
  };
  assert.throws(() => computeGeoJsonPolygonArea(bowtie), /self-intersecting/i);
});

test('3. Travel estimation uses village matrix or Haversine fallback with mandatory buffers', async () => {
  const pool = getBookingPool();
  const vs = await pool.query(`SELECT id, name FROM villages WHERE name IN ('Sanwer', 'Depalpur')`);
  const a = vs.rows.find((v) => v.name === 'Sanwer');
  const b = vs.rows.find((v) => v.name === 'Depalpur');
  const est = await estimateTravel({ originVillageId: a.id, destinationVillageId: b.id, prepMinutes: 10, safetyBufferMinutes: 15 });
  assert.ok(est.distanceKm > 0);
  assert.ok(est.requiredGapMinutes >= est.travelMinutes + 25);
});

test('4. Auth & RBAC enforcement: 401 unauth, 403 operator, 403 booking manager queue override', async () => {
  const unauth = await apiReq('GET', '/api/v1/booking/dashboard');
  assert.equal(unauth.status, 401);

  const opDeny = await apiReq('POST', '/api/v1/booking/inquiries', {
    token: operatorToken,
    body: { phone: '9899998888', callerName: 'Should Fail' },
  });
  assert.equal(opDeny.status, 403);

  const overrideDeny = await apiReq('POST', '/api/v1/booking/queue/00000000-0000-0000-0000-000000000001/override', {
    token: bookingToken,
    body: { priorityScore: 999, reason: 'Try jump queue' },
  });
  assert.equal(overrideDeny.status, 403);
});

test('5. Live Command Center Dashboard, Reference, Weather, Readiness, Timeline & Reports return 200', async () => {
  for (const path of [
    '/api/v1/booking/reference',
    '/api/v1/booking/dashboard',
    '/api/v1/booking/weather',
    '/api/v1/booking/readiness',
    '/api/v1/booking/scheduling/timeline',
    '/api/v1/booking/reports',
    '/api/v1/booking/queue',
  ]) {
    const r = await apiReq('GET', path, { token: bookingToken });
    assert.equal(r.status, 200, `${path} returned ${r.status}`);
    assert.equal(r.json.success, true);
  }
});

test('6. Manual inquiry lifecycle, duplicate farmer rejection & unpowered attachment fuel check', async () => {
  const ref = (await apiReq('GET', '/api/v1/booking/reference', { token: bookingToken })).json.data;
  const sanwer = ref.villages.find((v) => v.name === 'Sanwer') || ref.villages[0];
  const rotSvc = ref.services.find((s) => s.code === 'SVC-ROTAVATOR');
  const pool = getBookingPool();
  const existingFarmer = (await pool.query(`SELECT id, phone FROM farmers WHERE is_active = true ORDER BY code LIMIT 1`)).rows[0];
  assert.ok(existingFarmer, 'Expected at least 1 active farmer in DB');
  const existingPhone10 = String(existingFarmer.phone).replace(/\D/g, '').slice(-10);

  const inq = await apiReq('POST', '/api/v1/booking/inquiries', {
    token: bookingToken,
    body: { source: 'PHONE_CALL', phone: existingPhone10, callerName: 'Test Caller', villageId: sanwer.id, requestedServiceId: rotSvc.id, notes: '12 bigha rotavator test' },
  });
  assert.equal(inq.status, 201);
  createdInquiryIds.push(inq.json.data.id);
  // Auto-matched existing active farmer by normalized Indian phone number
  assert.equal(inq.json.data.farmer_id, existingFarmer.id);

  // Duplicate phone farmer registration must return 409
  const dup = await apiReq('POST', '/api/v1/booking/farmers', {
    token: bookingToken,
    body: { fullName: 'Duplicate Test', phone: existingPhone10, villageId: sanwer.id },
  });
  assert.equal(dup.status, 409);

  // Attachment fuel check must be NOT_APPLICABLE (never double-counted)
  const att = await pool.query(`SELECT e.id FROM equipment e WHERE e.category = 'ATTACHMENT' LIMIT 1`);
  const fuelAtt = await estimateFuelReadiness({ equipmentId: att.rows[0].id, productiveHours: 5, roadDistanceKm: 10 });
  assert.equal(fuelAtt.status, 'NOT_APPLICABLE');
  assert.equal(fuelAtt.totalEstimatedFuelL, 0);
});

test('7. Smart scheduler + concurrent double-booking race prevention (one 201, one 409) + travel conflict (409)', async () => {
  const ref = (await apiReq('GET', '/api/v1/booking/reference', { token: bookingToken })).json.data;
  const rotSvc = ref.services.find((s) => s.code === 'SVC-ROTAVATOR');
  const farmers = (await apiReq('GET', '/api/v1/booking/farmers', { token: bookingToken })).json.data;
  const fields = (await apiReq('GET', '/api/v1/booking/fields', { token: bookingToken })).json.data;

  const sanwerField = fields.find((f) => f.village_name === 'Sanwer') || fields[0];
  const distantField = fields.find((f) => f.village_name === 'Depalpur' || f.village_name === 'Kshipra') || fields[fields.length - 1];
  const farmerA = farmers.find((f) => f.id === sanwerField.farmer_id) || farmers[0];
  const farmerB = farmers.find((f) => f.id === distantField.farmer_id) || farmers[1] || farmers[0];

  // Pick a clean future window 14 days from now to avoid hitting any existing seeded block
  const slotStart = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  slotStart.setUTCHours(4, 30, 0, 0); // 10:00 AM IST
  const slotEnd = new Date(slotStart.getTime() + 2 * 60 * 60 * 1000);

  const rec = await apiReq('POST', '/api/v1/booking/scheduling/recommend', {
    token: bookingToken,
    body: {
      serviceId: rotSvc.id,
      fieldId: sanwerField.id,
      cropType: 'Wheat',
      estimatedQuantity: 2,
      requestedStart: slotStart.toISOString(),
    },
  });
  assert.equal(rec.status, 200);
  assert.ok(rec.json.data.recommendations.length > 0, `Expected feasible recommendations, got blockers: ${JSON.stringify(rec.json.data.blockingReasons)}`);

  const top = rec.json.data.recommendations[0];
  assert.ok(top.explanation && top.explanation.length > 20);

  // Fire TWO simultaneous confirm requests on the EXACT same tractor + attachment + operator + slot!
  const payloadBase = {
    action: 'CONFIRM',
    farmerId: farmerA.id,
    fieldId: sanwerField.id,
    serviceId: rotSvc.id,
    estimatedQuantity: 2,
    requestedStart: slotStart.toISOString(),
    requestedEnd: slotEnd.toISOString(),
    primaryEquipmentId: top.primaryEquipment.id,
    attachmentEquipmentId: top.attachmentEquipment?.id || null,
    operatorId: top.operator?.id || null,
    acknowledgeWeatherReview: true,
  };

  const [r1, r2] = await Promise.all([
    apiReq('POST', '/api/v1/booking/bookings', { token: bookingToken, body: payloadBase }),
    apiReq('POST', '/api/v1/booking/bookings', { token: bookingToken, body: payloadBase }),
  ]);

  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 409], `Expected [201, 409] on concurrent confirm, got ${JSON.stringify(statuses)}`);
  const winner = r1.status === 201 ? r1.json.data : r2.json.data;
  createdBookingIds.push(winner.bookingId);

  // Now attempt a booking 15 minutes AFTER winner ends in a distant village → must reject with travel buffer conflict!
  if (distantField.village_id !== sanwerField.village_id) {
    const tooCloseStart = new Date(slotEnd.getTime() + 15 * 60 * 1000);
    const tooCloseEnd = new Date(tooCloseStart.getTime() + 60 * 60 * 1000);
    const travelClash = await apiReq('POST', '/api/v1/booking/bookings', {
      token: bookingToken,
      body: {
        ...payloadBase,
        farmerId: farmerB.id,
        fieldId: distantField.id,
        requestedStart: tooCloseStart.toISOString(),
        requestedEnd: tooCloseEnd.toISOString(),
      },
    });
    assert.equal(travelClash.status, 409, `Expected 409 travel conflict, got ${travelClash.status}`);
    assert.equal(travelClash.json.code, 'SCHEDULING_TRAVEL_CONFLICT');
  }

  // Cancel winner and verify atomic release!
  const cancel = await apiReq('POST', `/api/v1/booking/bookings/${winner.bookingId}/cancel`, {
    token: bookingToken,
    body: { reason: 'Automated test cleanup' },
  });
  assert.equal(cancel.status, 200);
  assert.equal(cancel.json.data.cancelled, true);
});

test('8. Bulk Sarpanch booking creates parent + separate child bookings and rejects duplicates', async () => {
  const ref = (await apiReq('GET', '/api/v1/booking/reference', { token: bookingToken })).json.data;
  const groups = (await apiReq('GET', '/api/v1/booking/groups', { token: bookingToken })).json.data;
  const sdSvc = ref.services.find((s) => s.code === 'SVC-SEED-DRILL');
  const fields = (await apiReq('GET', '/api/v1/booking/fields', { token: bookingToken })).json.data;

  assert.ok(groups.length > 0 && fields.length >= 2);
  const f1 = fields[0];
  const f2 = fields[1];

  // Duplicate farmer+field must be rejected
  const dupBulk = await apiReq('POST', '/api/v1/booking/bulk-bookings', {
    token: bookingToken,
    body: {
      farmerGroupId: groups[0].id,
      serviceId: sdSvc.id,
      items: [
        { farmerId: f1.farmer_id, fieldId: f1.id },
        { farmerId: f1.farmer_id, fieldId: f1.id },
      ],
    },
  });
  assert.equal(dupBulk.status, 400);

  const okBulk = await apiReq('POST', '/api/v1/booking/bulk-bookings', {
    token: bookingToken,
    body: {
      farmerGroupId: groups[0].id,
      serviceId: sdSvc.id,
      agreedRateOverride: 800,
      items: [
        { farmerId: f1.farmer_id, fieldId: f1.id, estimatedQuantity: 4 },
        { farmerId: f2.farmer_id, fieldId: f2.id, estimatedQuantity: 5 },
      ],
    },
  });
  assert.equal(okBulk.status, 201);
  createdGroupBookingIds.push(okBulk.json.data.groupBookingId);
  assert.equal(okBulk.json.data.summary.totalFarmers, 2);
  assert.equal(okBulk.json.data.summary.totalAcres, 9);
  assert.equal(okBulk.json.data.summary.totalEstimatedAmount, 7200);
});

test('9. Completing Combine Harvester booking creates linked Straw Reaper follow-up (PENDING_RATE)', async () => {
  const ref = (await apiReq('GET', '/api/v1/booking/reference', { token: bookingToken })).json.data;
  const harvSvc = ref.services.find((s) => s.code === 'SVC-HARVESTER');
  const fields = (await apiReq('GET', '/api/v1/booking/fields', { token: bookingToken })).json.data;
  const f = fields[0];

  const start = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
  const draft = await apiReq('POST', '/api/v1/booking/bookings', {
    token: bookingToken,
    body: {
      action: 'DRAFT',
      farmerId: f.farmer_id,
      fieldId: f.id,
      serviceId: harvSvc.id,
      estimatedQuantity: 5,
      requestedStart: start.toISOString(),
    },
  });
  assert.equal(draft.status, 201);
  createdBookingIds.push(draft.json.data.bookingId);

  const comp = await apiReq('POST', `/api/v1/booking/bookings/${draft.json.data.bookingId}/complete`, {
    token: bookingToken,
    body: { actualQuantity: 5, createStrawReaperFollowUp: true },
  });
  assert.equal(comp.status, 200);
  assert.ok(comp.json.data.linkedFollowUp?.childBookingId);
  createdBookingIds.push(comp.json.data.linkedFollowUp.childBookingId);
});
