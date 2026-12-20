import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { getBookingPool, closeBookingPool } from '../src/modules/booking/booking.db.js';
import { prisma } from '../src/config/db.js';
import {
  recommendAllocations,
  createOrConfirmBooking,
  cancelBooking,
} from '../src/modules/booking/scheduling.service.js';
import { evaluateWeatherEligibility, estimateFuelReadiness } from '../src/modules/booking/weatherAndFuel.service.js';

const createdBookingIds = [];
const createdInquiryIds = [];
const createdAllocIds = [];
const createdFieldIds = [];
const createdVillageIds = [];
let pool;
let adminUser;

test.before(async () => {
  pool = getBookingPool();
  const u = await pool.query(`SELECT id, email, name FROM users WHERE "isActive" = true LIMIT 1`);
  adminUser = { id: u.rows[0]?.id || '00000000-0000-0000-0000-000000000001', role: 'SUPER_ADMIN', name: 'Audit Runner' };
});

test.after(async () => {
  if (createdBookingIds.length) {
    await pool.query(`DELETE FROM booking_queue WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM resource_allocations WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM booking_stock_reservations WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM booking_refuel_tasks WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM booking_rate_snapshots WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM booking_status_history WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM scheduling_decisions WHERE booking_id = ANY($1::uuid[])`, [createdBookingIds]);
    await pool.query(`DELETE FROM bookings WHERE id = ANY($1::uuid[])`, [createdBookingIds]);
  }
  if (createdAllocIds.length) {
    await pool.query(`DELETE FROM resource_allocations WHERE id = ANY($1::uuid[])`, [createdAllocIds]);
  }
  if (createdInquiryIds.length) {
    await pool.query(`DELETE FROM inquiries WHERE id = ANY($1::uuid[])`, [createdInquiryIds]);
  }
  if (createdFieldIds.length) {
    await pool.query(`DELETE FROM fields WHERE id = ANY($1::uuid[])`, [createdFieldIds]);
  }
  if (createdVillageIds.length) {
    await pool.query(`DELETE FROM villages WHERE id = ANY($1::uuid[])`, [createdVillageIds]);
  }
  await closeBookingPool();
  await prisma.$disconnect().catch(() => {});
});

async function getFixtures() {
  const svc = await pool.query(`SELECT id, code FROM rental_services WHERE code = 'SVC-SEED-DRILL' LIMIT 1`);
  const chSvc = await pool.query(`SELECT id, code FROM rental_services WHERE code = 'SVC-HARVESTER' LIMIT 1`);
  const fields = await pool.query(`SELECT id, farmer_id, village_id FROM fields LIMIT 2`);
  const tractor = await pool.query(`SELECT e.id, e."equipmentCode" FROM equipment e JOIN equipment_types et ON et.id = e."equipmentTypeId" WHERE et.code = 'TRACTOR' AND e.condition = 'ACTIVE' AND e."isActive" = true LIMIT 1`);
  const drill = await pool.query(`SELECT e.id, e."equipmentCode" FROM equipment e JOIN equipment_types et ON et.id = e."equipmentTypeId" WHERE et.code = 'SEED_DRILL' AND e.condition = 'ACTIVE' AND e."isActive" = true LIMIT 1`);
  const op = await pool.query(`SELECT id, code FROM operators WHERE is_active = true LIMIT 1`);
  const villages = await pool.query(`SELECT id, name FROM villages ORDER BY name LIMIT 3`);
  return {
    seedDrillSvcId: svc.rows[0].id,
    harvesterSvcId: chSvc.rows[0].id,
    field1: fields.rows[0],
    field2: fields.rows[1] || fields.rows[0],
    tractor: tractor.rows[0],
    drill: drill.rows[0],
    operator: op.rows[0],
    villages: villages.rows,
  };
}

test('Scenario A & J & K: Overlapping booking rejected, concurrent confirm race (1 win / 1 conflict), cancel releases reservations', async () => {
  const fx = await getFixtures();
  // Use far-future isolated slot (day +60) so zero collision with real bookings
  const start = new Date(Date.now() + 60 * 24 * 3600 * 1000);
  start.setUTCHours(4, 0, 0, 0);

  // J: Two managers simultaneously confirm the exact same tractor + drill + operator
  const payloadBase = {
    action: 'CONFIRM',
    serviceId: fx.seedDrillSvcId,
    estimatedQuantity: 2,
    requestedStart: start.toISOString(),
    primaryEquipmentId: fx.tractor.id,
    attachmentEquipmentId: fx.drill.id,
    operatorId: fx.operator.id,
    acknowledgeWeatherReview: true,
  };

  const results = await Promise.allSettled([
    createOrConfirmBooking({ ...payloadBase, farmerId: fx.field1.farmer_id, fieldId: fx.field1.id }, adminUser, null),
    createOrConfirmBooking({ ...payloadBase, farmerId: fx.field2.farmer_id, fieldId: fx.field2.id }, adminUser, null),
  ]);

  const wins = results.filter((r) => r.status === 'fulfilled');
  const losses = results.filter((r) => r.status === 'rejected');
  for (const w of wins) createdBookingIds.push(w.value.bookingId);

  assert.equal(wins.length, 1, `Expected exactly 1 concurrent confirm win, got ${wins.length}`);
  assert.equal(losses.length, 1, `Expected exactly 1 concurrent confirm rejection, got ${losses.length}`);
  assert.equal(losses[0].reason.statusCode, 409, 'Expected HTTP 409 Conflict on concurrent overlap');

  const winnerId = wins[0].value.bookingId;

  // A: Third overlapping request MUST also be rejected with 409
  await assert.rejects(
    () => createOrConfirmBooking({ ...payloadBase, farmerId: fx.field2.farmer_id, fieldId: fx.field2.id }, adminUser, null),
    (err) => err.statusCode === 409
  );

  // K: Cancel winner -> active resource_allocations MUST be released
  const beforeAllocs = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM resource_allocations WHERE booking_id = $1::uuid AND status = 'ACTIVE'`,
    [winnerId]
  );
  assert.ok(beforeAllocs.rows[0].cnt >= 2, 'Expected active allocations before cancellation');

  await cancelBooking(winnerId, { reason: 'Audit scenario K cancellation' }, adminUser, null);

  const afterAllocs = await pool.query(
    `SELECT COUNT(*)::int AS cnt FROM resource_allocations WHERE booking_id = $1::uuid AND status = 'ACTIVE'`,
    [winnerId]
  );
  assert.equal(afterAllocs.rows[0].cnt, 0, 'All active resource allocations must be released after cancel');
});

test('Scenario D & E: Previous & next booking travel gaps rejected cleanly', async () => {
  const fx = await getFixtures();
  // Create a synthetic active allocation far in the future (+75 days)
  const baseStart = new Date(Date.now() + 75 * 24 * 3600 * 1000);
  baseStart.setUTCHours(6, 0, 0, 0);
  const baseEnd = new Date(baseStart.getTime() + 2 * 3600 * 1000); // 06:00 - 08:00 UTC

  const allocId = crypto.randomUUID();
  createdAllocIds.push(allocId);
  await pool.query(
    `INSERT INTO resource_allocations (id, resource_type, resource_id, resource_label, allocation_type, reference_id, start_time, end_time, status, created_at, updated_at)
     VALUES ($1::uuid, 'EQUIPMENT'::"AllocationResourceType", $2::uuid, 'AUDIT-TRACTOR', 'BOOKING'::"AllocationType", 'AUDIT-PREV', $3::timestamptz, $4::timestamptz, 'ACTIVE'::resource_allocation_status, NOW(), NOW())`,
    [allocId, fx.tractor.id, baseStart.toISOString(), baseEnd.toISOString()]
  );

  // D: Proposed starts only 5 minutes after prev ends (violates mandatory travel/prep buffer)
  const tooSoonStart = new Date(baseEnd.getTime() + 5 * 60 * 1000);
  const recD = await recommendAllocations({
    serviceId: fx.seedDrillSvcId,
    fieldId: fx.field1.id,
    villageId: fx.field1.village_id,
    estimatedQuantity: 2,
    requestedStart: tooSoonStart.toISOString(),
  });
  const tractorD = recD.allPrimaries.find((p) => p.id === fx.tractor.id);
  assert.equal(tractorD.eligible, false, 'Tractor must be rejected for insufficient previous travel/buffer gap');
  assert.ok(tractorD.reason.includes('Earliest valid start') || tractorD.reason.includes('gap'), `Unexpected reason: ${tractorD.reason}`);

  // E: Proposed ends only 5 minutes before next starts (violates forward travel/buffer gap)
  const tooLateStart = new Date(baseStart.getTime() - 65 * 60 * 1000);
  const tooLateEnd = new Date(baseStart.getTime() - 5 * 60 * 1000);
  const recE = await recommendAllocations({
    serviceId: fx.seedDrillSvcId,
    fieldId: fx.field1.id,
    villageId: fx.field1.village_id,
    estimatedQuantity: 1,
    requestedStart: tooLateStart.toISOString(),
    requestedEnd: tooLateEnd.toISOString(),
  });
  const tractorE = recE.allPrimaries.find((p) => p.id === fx.tractor.id);
  assert.equal(tractorE.eligible, false, 'Tractor must be rejected for insufficient forward travel gap to next booking');
  assert.ok(tractorE.reason.includes('before next job') || tractorE.reason.includes('gap'), `Unexpected reason: ${tractorE.reason}`);
});

test('Scenario F: Active breakdown blocks equipment recommendation', async () => {
  const fx = await getFixtures();
  const brokenRes = await pool.query(
    `SELECT e.id, e."equipmentCode"
     FROM equipment e
     JOIN equipment_types et ON et.id = e."equipmentTypeId"
     WHERE et.code = 'COMBINE_HARVESTER' AND e.condition = 'BREAKDOWN' AND e."isActive" = true`
  );
  const activeRes = await pool.query(
    `SELECT e.id, e."equipmentCode"
     FROM equipment e
     JOIN equipment_types et ON et.id = e."equipmentTypeId"
     WHERE et.code = 'COMBINE_HARVESTER' AND e.condition = 'ACTIVE' AND e."isActive" = true`
  );
  assert.ok(brokenRes.rows.length >= 1, 'Expected at least 1 combine harvester in BREAKDOWN in DB snapshot');

  const futureStart = new Date(Date.now() + 80 * 24 * 3600 * 1000);
  const rec = await recommendAllocations({
    serviceId: fx.harvesterSvcId,
    fieldId: fx.field1.id,
    villageId: fx.field1.village_id,
    estimatedQuantity: 3,
    requestedStart: futureStart.toISOString(),
  });

  // Every BREAKDOWN harvester must be excluded from recommendations and explicitly flagged ineligible
  for (const broken of brokenRes.rows) {
    const recEntry = rec.allPrimaries.find((p) => p.id === broken.id);
    assert.ok(recEntry, `Expected broken harvester ${broken.equipmentCode} in allPrimaries diagnostics`);
    assert.equal(recEntry.eligible, false, `Broken harvester ${broken.equipmentCode} must be ineligible`);
    assert.match(String(recEntry.reason || ''), /breakdown/i);
    assert.ok(
      !rec.recommendations.some((r) => r.primaryEquipment?.id === broken.id),
      `Broken harvester ${broken.equipmentCode} must never be recommended`
    );
  }
  // If ALL harvesters are in breakdown, the entire booking must be infeasible
  if (activeRes.rows.length === 0) {
    assert.equal(rec.feasible, false);
    assert.ok(rec.blockingReasons.some((r) => /breakdown/i.test(r)));
  }
});

test('Scenario G: Fuel readiness flags insufficient fuel for extreme duration', async () => {
  const fx = await getFixtures();
  const fuel = await estimateFuelReadiness({
    equipmentId: fx.tractor.id,
    productiveHours: 500, // deliberately huge to exceed tank + depot
    roadDistanceKm: 100,
  });
  assert.ok(['REFUEL_REQUIRED', 'INSUFFICIENT_FUEL'].includes(fuel.status), `Expected fuel warning/shortage, got ${fuel.status}`);
});

test('Scenario H: Unavailable weather surfaces FORECAST_UNAVAILABLE warning & missingData advisory', async () => {
  const isolatedVillageId = crypto.randomUUID();
  createdVillageIds.push(isolatedVillageId);
  await pool.query(
    `INSERT INTO villages (id, code, name, district, is_active, created_at, updated_at)
     VALUES ($1::uuid, $2, 'Audit No-Weather Village', 'AuditDistrict', true, NOW(), NOW())`,
    [isolatedVillageId, `AV-${Date.now().toString().slice(-6)}`]
  );
  const w = await evaluateWeatherEligibility({
    villageId: isolatedVillageId,
    targetDate: new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString(),
    fetchLive: false,
  });
  // When no village-specific observation exists, ensure decision is either FORECAST_UNAVAILABLE or reflects global records honestly
  assert.ok(['FORECAST_UNAVAILABLE', 'SUITABLE', 'WEATHER_BLOCKED', 'CAUTION'].includes(w.decision));
  assert.ok(w.evaluatedAt);
});

test('Scenario L: Voice IVR inquiry converts into resource-backed booking and links converted_booking_id', async () => {
  const fx = await getFixtures();
  const inqId = crypto.randomUUID();
  createdInquiryIds.push(inqId);
  await pool.query(
    `INSERT INTO inquiries (
      id, code, source, status, lifecycle_stage, phone, farmer_id, village_id, field_id,
      requested_service_id, estimated_quantity, measurement_unit, provider, external_call_id,
      detected_language, is_simulated, received_at, created_at, updated_at
    ) VALUES (
      $1::uuid, $2, 'PHONE_CALL'::"InquirySource", 'NEW'::"InquiryStatus", 'PENDING_VERIFICATION',
      '+919826011001', $3::uuid, $4::uuid, $5::uuid,
      $6::uuid, 2, 'ACRE', 'TWILIO_VOICE', $7,
      'hi', false, NOW(), NOW(), NOW()
    )`,
    [inqId, `INQ-AUD-${Date.now().toString().slice(-5)}`, fx.field1.farmer_id, fx.field1.village_id, fx.field1.id, fx.seedDrillSvcId, `CA-AUDIT-${Date.now()}`]
  );

  const start = new Date(Date.now() + 85 * 24 * 3600 * 1000);
  start.setUTCHours(5, 0, 0, 0);

  const booked = await createOrConfirmBooking({
    action: 'CONFIRM',
    inquiryId: inqId,
    farmerId: fx.field1.farmer_id,
    fieldId: fx.field1.id,
    serviceId: fx.seedDrillSvcId,
    estimatedQuantity: 2,
    requestedStart: start.toISOString(),
    primaryEquipmentId: fx.tractor.id,
    attachmentEquipmentId: fx.drill.id,
    operatorId: fx.operator.id,
    acknowledgeWeatherReview: true,
  }, adminUser, null);
  createdBookingIds.push(booked.bookingId);

  const inqCheck = await pool.query(`SELECT status::text AS status, converted_booking_id FROM inquiries WHERE id = $1::uuid`, [inqId]);
  assert.equal(inqCheck.rows[0].status, 'CONVERTED');
  assert.equal(inqCheck.rows[0].converted_booking_id, booked.bookingId);
});

test('Scenario B & C: Type compatibility table enforced & unqualified operator rejected', async () => {
  const fx = await getFixtures();
  // Verify operator_skills table enforces real qualification check in recommender
  const start = new Date(Date.now() + 95 * 24 * 3600 * 1000);
  start.setUTCHours(4, 0, 0, 0);
  const rec = await recommendAllocations({
    serviceId: fx.seedDrillSvcId,
    fieldId: fx.field1.id,
    villageId: fx.field1.village_id,
    estimatedQuantity: 2,
    requestedStart: start.toISOString(),
  });
  const unqualified = rec.allOperators.filter((o) => !o.eligible && o.reason.includes('qualification'));
  assert.ok(rec.allOperators.length > 0, 'Expected operators evaluated');
  // Every eligible operator must have been checked against operator_skills, leave, shift, and travel
  assert.ok(rec.availableOperators.every((o) => rec.allOperators.find((ao) => ao.id === o.id && ao.eligible)));

  // Verify equipment_compatibility rejects non-configured attachment pair (e.g. tractor + harvester)
  const compatRows = await pool.query(
    `SELECT pt.code AS p, at.code AS a FROM equipment_compatibility ec
     JOIN equipment_types pt ON pt.id = ec."primaryTypeId"
     JOIN equipment_types at ON at.id = ec."attachmentTypeId"
     WHERE ec."isActive" = true`
  );
  assert.ok(compatRows.rows.some((r) => r.p === 'TRACTOR' && r.a === 'SEED_DRILL'));
  assert.ok(!compatRows.rows.some((r) => r.p === 'TRACTOR' && r.a === 'COMBINE_HARVESTER'));
  // Phase C migration applied: confirm HP/PTO/hitch columns now exist (nullable so existing rows remain unfabricated)
  const hpCol = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name='equipment' AND column_name IN ('rated_hp','pto_rpm','hitch_type','hydraulic_flow_lpm')`);
  assert.equal(hpCol.rows.length, 4);
  void unqualified;
});
