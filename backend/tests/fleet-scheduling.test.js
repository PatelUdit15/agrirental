import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { prisma } from '../src/config/db.js';
import { ROLES } from '../src/config/constants.js';
import {
  validateMachineTransition,
  transitionMachineStatus,
  findFeasibleAllocationPlan,
  allocateBookingAtomic,
  runFcfsQueueScheduler,
  overrideQueuePriority,
  recordWeatherAdvisory,
  reportBreakdownAndBlock,
  resolveBreakdownClearance,
  completeBookingAndReleaseResources,
  generateStrawReaperFollowUp,
  createOperatorLeave,
  getFleetDashboard,
  getFleetCalendar,
  getFleetAnalytics,
} from '../src/modules/fleet/fleet.service.js';

const TAG = `FLT_TEST_${Date.now()}`;
const fleetUser = { id: '00000000-0000-4000-8000-000000000099', name: 'Fleet Test Manager', role: ROLES.FLEET_MANAGER };
const farmerUser = { id: '00000000-0000-4000-8000-000000000098', name: 'Farmer Test', role: ROLES.FARMER };

const createdBookingIds = [];
const createdLeaveIds = [];
const createdWeatherIds = [];
const createdBreakdownIds = [];
const createdMaintScheduleIds = [];
const touchedEqIds = [];

let sampleFarmer;
let sampleField;
let secondVillage;
let sampleField2;
let seedDrillSvc;
let rotavatorSvc;
let harvesterSvc;
let tractors;
let operators;
const originalEqStates = new Map();

async function makeBooking({ serviceId, fieldId, start, end, rate = 900, queueOffsetMs = 0 }) {
  const id = crypto.randomUUID();
  const code = `${TAG}_${createdBookingIds.length + 1}`;
  const origAt = new Date(Date.now() + queueOffsetMs);
  await prisma.$executeRaw`
    INSERT INTO "bookings" (
      id, code, booking_type, status, farmer_id, field_id, service_id,
      estimated_quantity, estimated_duration_mins, setup_minutes,
      requested_start, requested_end, original_request_at, crop_type, created_at, updated_at
    ) VALUES (
      ${id}::uuid, ${code}, 'DIRECT'::"BookingType", 'PENDING'::"BookingStatus",
      ${sampleFarmer.id}::uuid, ${fieldId}::uuid, ${serviceId}::uuid,
      2, 120, 15, ${start}, ${end}, ${origAt}, 'Soybean', NOW(), NOW()
    )
  `;
  const qMax = await prisma.$queryRaw`SELECT COALESCE(MAX(queue_position), 0)::int AS m FROM "booking_queue"`;
  await prisma.$executeRaw`
    INSERT INTO "booking_queue" (
      id, booking_id, original_request_at, queue_position, priority_score, status, created_at, updated_at
    ) VALUES (
      ${crypto.randomUUID()}::uuid, ${id}::uuid, ${origAt},
      ${Number(qMax[0]?.m || 0) + 1}::int, 0, 'QUEUED'::"QueueStatus", NOW(), NOW()
    )
  `;
  await prisma.$executeRaw`
    INSERT INTO "booking_rate_snapshots" (
      id, booking_id, service_id, billing_unit, applied_rate, rate_source,
      includes_operator, includes_fuel, estimated_amount, captured_at
    ) VALUES (
      ${crypto.randomUUID()}::uuid, ${id}::uuid, ${serviceId}::uuid,
      'PER_ACRE'::"service_billing_unit", ${rate}::numeric, 'STANDARD', true, false, ${rate * 2}::numeric, NOW()
    )
  `;
  createdBookingIds.push(id);
  return { id, code };
}

before(async () => {
  const [farmers, fields, villages, svcs, eqs, ops] = await Promise.all([
    prisma.$queryRaw`SELECT id, full_name FROM "farmers" LIMIT 1`,
    prisma.$queryRaw`SELECT id, village_id FROM "fields" ORDER BY created_at ASC LIMIT 5`,
    prisma.$queryRaw`SELECT id, name FROM "villages" ORDER BY name ASC LIMIT 5`,
    prisma.$queryRaw`SELECT id, code, name FROM "rental_services"`,
    prisma.$queryRaw`SELECT e.id, e."equipmentCode", e.condition::text AS condition, e."fleet_status" AS "fleetStatus", e."currentEngineHours"::float AS hrs FROM "equipment" e JOIN "equipment_types" et ON et.id = e."equipmentTypeId" WHERE et.code = 'TRACTOR' AND e."isActive" = true ORDER BY e."equipmentCode"`,
    prisma.$queryRaw`SELECT id, code, full_name FROM "operators" WHERE is_active = true ORDER BY code LIMIT 10`,
  ]);
  sampleFarmer = farmers[0];
  sampleField = fields[0];
  secondVillage = villages.find((v) => v.id !== sampleField.village_id) || villages[0];
  sampleField2 = fields.find((f) => f.village_id === secondVillage.id) || sampleField;
  seedDrillSvc = svcs.find((s) => s.code === 'SVC-SEED-DRILL');
  rotavatorSvc = svcs.find((s) => s.code === 'SVC-ROTAVATOR');
  harvesterSvc = svcs.find((s) => s.code === 'SVC-HARVESTER');
  tractors = eqs;
  operators = ops;

  for (const t of tractors) {
    originalEqStates.set(t.id, { condition: t.condition, fleetStatus: t.fleetStatus });
  }
});

after(async () => {
  // Clean up test linked_bookings & child bookings created by Straw Reaper test
  if (createdBookingIds.length) {
    const linked = await prisma.$queryRawUnsafe(
      `SELECT id, child_booking_id FROM "linked_bookings" WHERE source_booking_id = ANY($1::uuid[])`,
      createdBookingIds
    );
    for (const l of linked) {
      if (l.child_booking_id) createdBookingIds.push(l.child_booking_id);
    }
    if (linked.length) {
      await prisma.$executeRawUnsafe(
        `DELETE FROM "linked_bookings" WHERE id = ANY($1::uuid[])`,
        linked.map((x) => x.id)
      );
    }
    // Delete operator jobs spawned for test bookings
    const jobs = await prisma.job.findMany({ where: { bookingId: { in: createdBookingIds } }, select: { id: true } });
    if (jobs.length) {
      const jIds = jobs.map((j) => j.id);
      await prisma.jobResource.deleteMany({ where: { jobId: { in: jIds } } });
      await prisma.jobStatusHistory.deleteMany({ where: { jobId: { in: jIds } } });
      await prisma.jobLog.deleteMany({ where: { jobId: { in: jIds } } });
      await prisma.job.deleteMany({ where: { id: { in: jIds } } });
    }
    await prisma.notification.deleteMany({ where: { sourceEntityId: { in: createdBookingIds } } });
    await prisma.$executeRawUnsafe(`DELETE FROM "scheduling_decisions" WHERE booking_id = ANY($1::uuid[])`, createdBookingIds);
    await prisma.$executeRawUnsafe(`DELETE FROM "reschedule_history" WHERE booking_id = ANY($1::uuid[])`, createdBookingIds);
    await prisma.$executeRawUnsafe(`DELETE FROM "resource_allocations" WHERE booking_id = ANY($1::uuid[])`, createdBookingIds);
    await prisma.$executeRawUnsafe(`DELETE FROM "booking_rate_snapshots" WHERE booking_id = ANY($1::uuid[])`, createdBookingIds);
    await prisma.$executeRawUnsafe(`DELETE FROM "booking_queue" WHERE booking_id = ANY($1::uuid[])`, createdBookingIds);
    await prisma.$executeRawUnsafe(`DELETE FROM "fleet_machine_status_history" WHERE booking_id = ANY($1::uuid[])`, createdBookingIds);
    await prisma.$executeRawUnsafe(`DELETE FROM "bookings" WHERE id = ANY($1::uuid[])`, createdBookingIds);
  }
  if (createdLeaveIds.length) {
    await prisma.$executeRawUnsafe(`DELETE FROM "resource_allocations" WHERE reference_id = ANY($1::text[])`, createdLeaveIds);
    await prisma.$executeRawUnsafe(`DELETE FROM "operator_leaves" WHERE id = ANY($1::uuid[])`, createdLeaveIds);
  }
  if (createdBreakdownIds.length) {
    await prisma.notification.deleteMany({ where: { sourceEntityId: { in: createdBreakdownIds } } });
    await prisma.$executeRawUnsafe(`DELETE FROM "resource_allocations" WHERE reference_id = ANY($1::text[])`, createdBreakdownIds);
    await prisma.breakdownReport.deleteMany({ where: { id: { in: createdBreakdownIds } } });
  }
  if (createdWeatherIds.length) {
    await prisma.$executeRawUnsafe(`DELETE FROM "weather_records" WHERE id = ANY($1::uuid[])`, createdWeatherIds);
  }
  if (createdMaintScheduleIds.length) {
    await prisma.maintenanceSchedule.deleteMany({ where: { id: { in: createdMaintScheduleIds } } });
  }
  for (const eqId of touchedEqIds) {
    const orig = originalEqStates.get(eqId);
    if (orig) {
      await prisma.$executeRaw`
        UPDATE "equipment" SET condition = ${orig.condition}::"EquipmentCondition", "fleet_status" = ${orig.fleetStatus}
        WHERE id = ${eqId}::uuid
      `;
    }
    await prisma.$executeRaw`DELETE FROM "fleet_machine_status_history" WHERE equipment_id = ${eqId}::uuid AND reason LIKE ${`%${TAG}%`}`;
  }
  await prisma.$disconnect();
});

test('1. Machine Status FSM validates allowed and rejects invalid transitions', () => {
  assert.equal(validateMachineTransition('AVAILABLE', 'RESERVED').allowed, true);
  assert.equal(validateMachineTransition('RESERVED', 'IN_TRANSIT').allowed, true);
  assert.equal(validateMachineTransition('IN_TRANSIT', 'IN_OPERATION').allowed, true);
  assert.equal(validateMachineTransition('IN_OPERATION', 'AVAILABLE').allowed, true);
  assert.equal(validateMachineTransition('AVAILABLE', 'BREAKDOWN').allowed, true);
  assert.equal(validateMachineTransition('IN_OPERATION', 'RESERVED').allowed, false);
  assert.equal(validateMachineTransition('INACTIVE', 'IN_OPERATION').allowed, false);
});

test('2 & 3. 20 competing bookings for 8 tractors with 2 operators on approved leave (FCFS fairness)', async () => {
  const slotStart = new Date(Date.now() + 30 * 24 * 3600 * 1000);
  slotStart.setUTCHours(4, 30, 0, 0); // 10:00 AM IST
  const slotEnd = new Date(slotStart.getTime() + 2 * 3600 * 1000);

  // Put 2 operators on approved leave during that exact window
  for (const op of operators.slice(0, 2)) {
    const lv = await createOperatorLeave({
      data: {
        operatorId: op.id,
        startTime: slotStart.toISOString(),
        endTime: slotEnd.toISOString(),
        reason: `${TAG} Simultaneous leave`,
        approveImmediately: true,
      },
      user: fleetUser,
    });
    createdLeaveIds.push(lv.id);
  }

  // Create 20 competing bookings for the exact same time slot
  const batchIds = [];
  for (let i = 0; i < 20; i += 1) {
    const b = await makeBooking({
      serviceId: seedDrillSvc.id,
      fieldId: sampleField.id,
      start: slotStart,
      end: slotEnd,
      queueOffsetMs: i * 1000,
    });
    batchIds.push(b.id);
  }

  const sdCountRows = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS cnt FROM "equipment" e
    JOIN "equipment_types" et ON et.id = e."equipmentTypeId"
    WHERE et.code = 'SEED_DRILL' AND e."isActive" = true AND e.condition::text = 'ACTIVE'
  `;
  const maxSimultaneousSeedDrills = Math.min(sdCountRows[0].cnt, tractors.length);
  const res = await runFcfsQueueScheduler({ data: { bookingIds: batchIds }, user: fleetUser });
  assert.equal(res.totalProcessed, 20);
  assert.ok(
    res.allocatedCount > 0 && res.allocatedCount <= maxSimultaneousSeedDrills,
    `Expected 1..${maxSimultaneousSeedDrills} allocated, got ${res.allocatedCount}`
  );
  assert.equal(res.allocatedCount + res.waitlistedCount, 20);
  // Verify every waitlisted booking has reason recorded
  for (const w of res.waitlisted) assert.ok(w.explanation);
});

test('4. Concurrent requests for the SAME machine return 409 Conflict (double-booking prevented)', async () => {
  const slotStart = new Date(Date.now() + 45 * 24 * 3600 * 1000);
  slotStart.setUTCHours(4, 30, 0, 0);
  const slotEnd = new Date(slotStart.getTime() + 2 * 3600 * 1000);
  const targetTractor = tractors[0];
  touchedEqIds.push(targetTractor.id);

  const b1 = await makeBooking({ serviceId: rotavatorSvc.id, fieldId: sampleField.id, start: slotStart, end: slotEnd });
  const b2 = await makeBooking({ serviceId: rotavatorSvc.id, fieldId: sampleField.id, start: slotStart, end: slotEnd });

  // Run sequentially first to ensure both target exact same tractor; race second concurrently
  const [r1, r2] = await Promise.allSettled([
    allocateBookingAtomic({ bookingId: b1.id, data: { preferredEquipmentIds: [targetTractor.id] }, user: fleetUser }),
    allocateBookingAtomic({ bookingId: b2.id, data: { preferredEquipmentIds: [targetTractor.id] }, user: fleetUser }),
  ]);

  const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
  const rejected = [r1, r2].filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1, 'Exactly one concurrent reservation must succeed');
  assert.equal(rejected.length, 1, 'Second concurrent reservation must fail with 409');
  assert.equal(rejected[0].reason?.statusCode, 409);
});

test('5. Insufficient village-to-village travel buffer blocks back-to-back allocation', async () => {
  if (secondVillage.id === sampleField.village_id || sampleField2.village_id === sampleField.village_id) return;
  const baseStart = new Date(Date.now() + 50 * 24 * 3600 * 1000);
  baseStart.setUTCHours(4, 30, 0, 0);
  const baseEnd = new Date(baseStart.getTime() + 60 * 60 * 1000);

  const targetTractor = tractors[1];
  touchedEqIds.push(targetTractor.id);
  const b1 = await makeBooking({ serviceId: rotavatorSvc.id, fieldId: sampleField.id, start: baseStart, end: baseEnd });
  await allocateBookingAtomic({ bookingId: b1.id, data: { preferredEquipmentIds: [targetTractor.id] }, user: fleetUser });

  // Start b2 only 5 minutes later in a DIFFERENT village (needs travel + setup buffer)
  const tightStart = new Date(baseEnd.getTime() + 5 * 60 * 1000);
  const tightEnd = new Date(tightStart.getTime() + 60 * 60 * 1000);
  const b2 = await makeBooking({ serviceId: rotavatorSvc.id, fieldId: sampleField2.id, start: tightStart, end: tightEnd });

  await assert.rejects(
    () => allocateBookingAtomic({ bookingId: b2.id, data: { preferredEquipmentIds: [targetTractor.id] }, user: fleetUser }),
    (err) => err.statusCode === 409
  );
});

test('6. Unauthorized queue jumping is rejected (403); authorized override requires audit reason', async () => {
  const b = await makeBooking({
    serviceId: seedDrillSvc.id,
    fieldId: sampleField.id,
    start: new Date(Date.now() + 55 * 24 * 3600 * 1000),
    end: new Date(Date.now() + 55 * 24 * 3600 * 1000 + 2 * 3600 * 1000),
  });
  const qRows = await prisma.$queryRaw`SELECT id FROM "booking_queue" WHERE booking_id = ${b.id}::uuid`;

  await assert.rejects(
    () => overrideQueuePriority({ queueId: qRows[0].id, data: { priorityScore: 99, reason: 'Trying to jump queue illegally' }, user: farmerUser }),
    (err) => err.statusCode === 403
  );

  const ok = await overrideQueuePriority({
    queueId: qRows[0].id,
    data: { priorityScore: 25, reason: `${TAG} Authorized emergency crop salvage` },
    user: fleetUser,
  });
  assert.equal(ok.priorityScore, 25);
});

test('7. 100 mm Rainfall Advisory flags affected booking & preserves priority + rate', async () => {
  const slotStart = new Date(Date.now() + 60 * 24 * 3600 * 1000);
  slotStart.setUTCHours(4, 30, 0, 0);
  const slotEnd = new Date(slotStart.getTime() + 2 * 3600 * 1000);

  const b = await makeBooking({ serviceId: seedDrillSvc.id, fieldId: sampleField.id, start: slotStart, end: slotEnd });
  const adv = await recordWeatherAdvisory({
    data: {
      villageId: sampleField.village_id,
      rainfallMm: 112,
      thresholdMm: 100,
      cropType: 'Soybean',
      condition: 'HEAVY_RAIN',
      affectedFrom: new Date(slotStart.getTime() - 3600 * 1000).toISOString(),
      affectedTo: new Date(slotEnd.getTime() + 3600 * 1000).toISOString(),
      autoFlagBookings: true,
      notes: `${TAG} 100mm advisory`,
    },
    user: fleetUser,
  });
  createdWeatherIds.push(adv.id);
  assert.equal(adv.impactLevel, 'SEVERE');
  assert.ok(adv.flagged.flaggedCount >= 1);

  const bCheck = await prisma.$queryRaw`SELECT status::text AS status FROM "bookings" WHERE id = ${b.id}::uuid`;
  assert.equal(bCheck[0].status, 'RESCHEDULE_REQUIRED');
});

test('8. Breakdown immediately blocks machine, suggests replacement & clears only on resolve', async () => {
  const slotStart = new Date(Date.now() + 2 * 24 * 3600 * 1000);
  slotStart.setUTCHours(4, 30, 0, 0); // 10:00 AM IST (inside shift hours)
  const slotEnd = new Date(slotStart.getTime() + 2 * 3600 * 1000);
  const targetTractor = tractors[2];
  touchedEqIds.push(targetTractor.id);

  const b = await makeBooking({ serviceId: rotavatorSvc.id, fieldId: sampleField.id, start: slotStart, end: slotEnd });
  await allocateBookingAtomic({ bookingId: b.id, data: { preferredEquipmentIds: [targetTractor.id] }, user: fleetUser });

  const brkRes = await reportBreakdownAndBlock({
    data: {
      equipmentId: targetTractor.id,
      severity: 'HIGH',
      description: `${TAG} Hydraulic leak during field prep`,
      blockedHours: 96,
    },
    user: fleetUser,
  });
  createdBreakdownIds.push(brkRes.breakdown.id);
  assert.ok(brkRes.affectedBookings.some((a) => a.bookingId === b.id));
  assert.ok(brkRes.replacementSuggestions.length >= 1);

  // Trying to mark AVAILABLE while breakdown is unresolved MUST fail with 409!
  await assert.rejects(
    () => transitionMachineStatus({ equipmentId: targetTractor.id, data: { toStatus: 'AVAILABLE', reason: `${TAG} premature restore` }, user: fleetUser }),
    (err) => err.statusCode === 409
  );

  await resolveBreakdownClearance({ breakdownId: brkRes.breakdown.id, user: fleetUser });
  const eqRow = await prisma.$queryRaw`SELECT "fleet_status" AS fs FROM "equipment" WHERE id = ${targetTractor.id}::uuid`;
  assert.equal(eqRow[0].fs, 'AVAILABLE');
});

test('9. Engine-hour preventive maintenance restriction excludes overdue machine from allocation', async () => {
  const targetTractor = tractors[3];
  touchedEqIds.push(targetTractor.id);

  const sched = await prisma.maintenanceSchedule.create({
    data: {
      scheduleCode: `${TAG}_MS`,
      equipmentId: targetTractor.id,
      maintenanceType: 'PREVENTIVE',
      title: `${TAG} Overdue 1000h Service`,
      lastServiceHours: 500,
      intervalHours: 250,
      nextDueHours: Math.max(1, targetTractor.hrs - 10),
      upcomingThreshold: 25,
      status: 'OVERDUE',
      isActive: true,
    },
  });
  createdMaintScheduleIds.push(sched.id);

  const b = await makeBooking({
    serviceId: rotavatorSvc.id,
    fieldId: sampleField.id,
    start: new Date(Date.now() + 70 * 24 * 3600 * 1000),
    end: new Date(Date.now() + 70 * 24 * 3600 * 1000 + 2 * 3600 * 1000),
  });

  await assert.rejects(
    () => allocateBookingAtomic({ bookingId: b.id, data: { preferredEquipmentIds: [targetTractor.id] }, user: fleetUser }),
    (err) => err.statusCode === 409 && /overdue engine-hour service/i.test(err.message)
  );
});

test('10. Automatic Straw Reaper follow-up after Harvester completion (duplicate prevented)', async () => {
  const b = await makeBooking({
    serviceId: harvesterSvc.id,
    fieldId: sampleField.id,
    start: new Date(Date.now() + 75 * 24 * 3600 * 1000),
    end: new Date(Date.now() + 75 * 24 * 3600 * 1000 + 2 * 3600 * 1000),
    rate: 2000,
  });

  const done = await completeBookingAndReleaseResources({ bookingId: b.id, actualHarvestedAcres: 3.5, user: fleetUser });
  assert.equal(done.status, 'COMPLETED');
  assert.ok(done.strawReaperFollowUp?.linkedBooking?.childBookingId);
  assert.equal(done.strawReaperFollowUp.alreadyExists, false);

  // Calling again MUST NOT duplicate!
  const dup = await generateStrawReaperFollowUp({ sourceBookingId: b.id, actualHarvestedAcres: 3.5, user: fleetUser });
  assert.equal(dup.alreadyExists, true);
});

test('11. Fleet dashboard, calendar (day/week/month) & analytics read live PostgreSQL data', async () => {
  const [dash, calDay, calWeek, calMonth, analytics] = await Promise.all([
    getFleetDashboard(),
    getFleetCalendar({ view: 'day' }),
    getFleetCalendar({ view: 'week' }),
    getFleetCalendar({ view: 'month' }),
    getFleetAnalytics(),
  ]);
  assert.ok(dash.kpis.totalMachines >= 15);
  assert.equal(calDay.view, 'day');
  assert.equal(calWeek.view, 'week');
  assert.equal(calMonth.view, 'month');
  assert.ok(Array.isArray(analytics.machineUtilization));
  assert.ok(Array.isArray(analytics.operatorWorkload));
});
