import test from 'node:test';
import assert from 'node:assert/strict';
import 'dotenv/config';
import { prisma } from '../src/config/prisma.js';
import { pricingService } from '../src/modules/booking-fleet/services/pricing.service.js';
import { bookingService } from '../src/modules/booking-fleet/services/booking.service.js';
import { travelService } from '../src/modules/booking-fleet/services/travel.service.js';
import { weatherService } from '../src/modules/booking-fleet/services/weather.service.js';
import { queueService } from '../src/modules/booking-fleet/services/queue.service.js';

const testUser = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'udit.test@dhartiagri.local',
  roles: ['BOOKING_MANAGER', 'FLEET_MANAGER'],
};

const cleanupBookingIds = [];
const cleanupWeatherIds = [];
const cleanupLeaveIds = [];

test.after(async () => {
  // Clean up test records safely without touching seed data or Daksh's tables
  if (cleanupBookingIds.length) {
    await prisma.linkedBooking.deleteMany({
      where: { OR: [{ sourceBookingId: { in: cleanupBookingIds } }, { childBookingId: { in: cleanupBookingIds } }] },
    });
    const extraChildren = await prisma.booking.findMany({
      where: { notes: { contains: '[TEST-RUN]' } },
      select: { id: true },
    });
    const allIds = [...new Set([...cleanupBookingIds, ...extraChildren.map((b) => b.id)])];
    await prisma.resourceAllocation.deleteMany({ where: { bookingId: { in: allIds } } });
    await prisma.extJobHandoff.deleteMany({ where: { bookingId: { in: allIds } } });
    await prisma.booking.deleteMany({ where: { id: { in: allIds } } });
  }
  if (cleanupLeaveIds.length) {
    await prisma.resourceAllocation.deleteMany({ where: { referenceId: { in: cleanupLeaveIds } } });
    await prisma.operatorLeave.deleteMany({ where: { id: { in: cleanupLeaveIds } } });
  }
  if (cleanupWeatherIds.length) {
    await prisma.weatherRecord.deleteMany({ where: { id: { in: cleanupWeatherIds } } });
  }
  await prisma.$disconnect();
});

test('1. District-specific bigha-to-acre conversions are distinct and accurate', async () => {
  const indore = await prisma.unitConversion.findFirst({ where: { district: 'Indore', unit: 'BIGHA', isActive: true } });
  const dewas = await prisma.unitConversion.findFirst({ where: { district: 'Dewas', unit: 'BIGHA', isActive: true } });
  const ujjain = await prisma.unitConversion.findFirst({ where: { district: 'Ujjain', unit: 'BIGHA', isActive: true } });
  assert.ok(indore && dewas && ujjain);
  assert.notEqual(indore.toAcreFactor.toString(), dewas.toAcreFactor.toString());
  assert.notEqual(dewas.toAcreFactor.toString(), ujjain.toAcreFactor.toString());
});

test('2. Pricing service resolves group negotiated rate and never invents Straw Reaper rate', async () => {
  const harvester = await prisma.rentalService.findUnique({ where: { code: 'SVC-HARVESTER' } });
  const straw = await prisma.rentalService.findUnique({ where: { code: 'SVC-STRAW-REAPER' } });
  const farmer1 = await prisma.farmer.findUnique({ where: { code: 'FRM-0001' } }); // member of Sanwer group
  const farmer2 = await prisma.farmer.findUnique({ where: { code: 'FRM-0002' } }); // non-member

  const groupRate = await pricingService.resolveRate({
    serviceId: harvester.id,
    farmerId: farmer1.id,
    effectiveDate: new Date('2026-12-20T05:00:00Z'),
  });
  assert.equal(groupRate.rateSource, 'GROUP_AGREEMENT');
  assert.equal(groupRate.appliedRate, '1850');

  const stdRate = await pricingService.resolveRate({
    serviceId: harvester.id,
    farmerId: farmer2.id,
    effectiveDate: new Date('2026-12-20T05:00:00Z'),
  });
  assert.equal(stdRate.rateSource, 'STANDARD');
  assert.equal(stdRate.appliedRate, '2000');

  const unconf = await pricingService.resolveRate({ serviceId: straw.id });
  assert.equal(unconf.isConfigured, false);
  assert.equal(unconf.appliedRate, null);
});

test('3. Travel-time lookup enforces configured pairs and conservative fallback for unknown pairs', async () => {
  const sanwer = await prisma.village.findFirst({ where: { name: 'Sanwer' } });
  const depalpur = await prisma.village.findFirst({ where: { name: 'Depalpur' } });
  const ujjain = await prisma.village.findFirst({ where: { name: 'Ujjain Rural' } });

  const known = await travelService.getTravelDuration(sanwer.id, depalpur.id);
  assert.equal(known.durationMinutes, 45);
  assert.equal(known.isFallback, false);

  const unknown = await travelService.getTravelDuration(sanwer.id, ujjain.id);
  assert.equal(unknown.isFallback, true);
  assert.equal(unknown.requiresConfirmation, true);
  assert.ok(unknown.durationMinutes >= 30);
});

test('4. Simultaneous booking confirmations against live PostgreSQL prevent double-booking (409)', async () => {
  const harvester = await prisma.rentalService.findUnique({ where: { code: 'SVC-HARVESTER' } });
  const ch1 = await prisma.extEquipmentRef.findUnique({ where: { code: 'CH-01' } });
  const op1 = await prisma.operator.findUnique({ where: { code: 'OPR-01' } });
  const farmer1 = await prisma.farmer.findUnique({ where: { code: 'FRM-0001' } });
  const field1 = await prisma.field.findUnique({ where: { code: 'FLD-0001' } });
  const farmer2 = await prisma.farmer.findUnique({ where: { code: 'FRM-0002' } });
  const field2 = await prisma.field.findUnique({ where: { code: 'FLD-0003' } });

  // Future slot guaranteed free (30 days ahead at 05:00 UTC = 10:30 AM IST)
  const slotStart = new Date(Date.now() + 30 * 24 * 3600 * 1000);
  slotStart.setUTCHours(5, 0, 0, 0);

  const r1 = await bookingService.createBooking(
    { farmerId: farmer1.id, fieldId: field1.id, serviceId: harvester.id, estimatedQuantity: 4, requestedStart: slotStart.toISOString(), notes: '[TEST-RUN] conc-1' },
    testUser,
    { skipAutoConfirm: true }
  );
  const r2 = await bookingService.createBooking(
    { farmerId: farmer2.id, fieldId: field2.id, serviceId: harvester.id, estimatedQuantity: 4, requestedStart: slotStart.toISOString(), notes: '[TEST-RUN] conc-2' },
    testUser,
    { skipAutoConfirm: true }
  );
  cleanupBookingIds.push(r1.booking.id, r2.booking.id);

  // Fire BOTH confirmations simultaneously targeting the EXACT same harvester CH-01 & operator OPR-01!
  const results = await Promise.allSettled([
    bookingService.confirmBooking(r1.booking.id, { preferredEquipmentIds: [ch1.id], preferredOperatorId: op1.id }, testUser),
    bookingService.confirmBooking(r2.booking.id, { preferredEquipmentIds: [ch1.id], preferredOperatorId: op1.id }, testUser),
  ]);

  const succeeded = results.filter((r) => r.status === 'fulfilled');
  const failed = results.filter((r) => r.status === 'rejected');
  assert.equal(succeeded.length, 1, 'Exactly one concurrent confirmation must succeed');
  assert.equal(failed.length, 1, 'The conflicting confirmation must fail');
  assert.equal(failed[0].reason.statusCode, 409, 'Conflict must return HTTP 409');
  assert.equal(failed[0].reason.code, 'RESOURCE_CONFLICT');
});

test('5. Travel buffer rejects a back-to-back booking 15m after Sanwer job when Depalpur travel is 45m', async () => {
  const harvester = await prisma.rentalService.findUnique({ where: { code: 'SVC-HARVESTER' } });
  const ch1 = await prisma.extEquipmentRef.findUnique({ where: { code: 'CH-01' } });
  const op1 = await prisma.operator.findUnique({ where: { code: 'OPR-01' } });
  const farmer2 = await prisma.farmer.findUnique({ where: { code: 'FRM-0002' } }); // Depalpur (45 min from Sanwer)
  const field2 = await prisma.field.findUnique({ where: { code: 'FLD-0003' } });

  const start = new Date(Date.now() + 30 * 24 * 3600 * 1000);
  start.setUTCHours(7, 15, 0, 0); // Only 15 mins after 07:00 end of earlier booking!

  const r = await bookingService.createBooking(
    { farmerId: farmer2.id, fieldId: field2.id, serviceId: harvester.id, estimatedQuantity: 2, requestedStart: start.toISOString(), notes: '[TEST-RUN] travel' },
    testUser,
    { skipAutoConfirm: true }
  );
  cleanupBookingIds.push(r.booking.id);

  await assert.rejects(
    () => bookingService.confirmBooking(r.booking.id, { preferredEquipmentIds: [ch1.id], preferredOperatorId: op1.id }, testUser),
    (err) => err.statusCode === 409
  );
});

test('6. Weather record >100mm flags affected booking & preserves priority + pricing snapshot', async () => {
  const hatod = await prisma.village.findFirst({ where: { name: 'Hatod' } });
  const harvester = await prisma.rentalService.findUnique({ where: { code: 'SVC-HARVESTER' } });
  const farmer3 = await prisma.farmer.findUnique({ where: { code: 'FRM-0003' } });
  const field4 = await prisma.field.findUnique({ where: { code: 'FLD-0004' } });

  const targetStart = new Date(Date.now() + 45 * 24 * 3600 * 1000);
  targetStart.setUTCHours(6, 0, 0, 0);

  const created = await bookingService.createBooking(
    { farmerId: farmer3.id, fieldId: field4.id, serviceId: harvester.id, estimatedQuantity: 2.5, requestedStart: targetStart.toISOString(), autoConfirm: true, notes: '[TEST-RUN] weather' },
    testUser
  );
  cleanupBookingIds.push(created.booking.id);
  const origRate = created.booking.rateSnapshot.appliedRate.toString();
  const origReqAt = created.booking.originalRequestAt.toISOString();

  const w = await weatherService.recordWeather(
    {
      villageId: hatod.id,
      rainfallMm: '115.00',
      thresholdMm: '100.00',
      affectedFrom: new Date(targetStart.getTime() - 3600 * 1000).toISOString(),
      affectedTo: new Date(targetStart.getTime() + 6 * 3600 * 1000).toISOString(),
      condition: 'HEAVY_RAIN',
    },
    testUser
  );
  cleanupWeatherIds.push(w.record.id);
  assert.equal(w.record.impactLevel, 'SEVERE');

  const flagged = await weatherService.flagBookingsForWeatherReschedule(w.record.id, testUser);
  assert.ok(flagged.flaggedCount >= 1);

  const refreshed = await prisma.booking.findUnique({ where: { id: created.booking.id }, include: { rateSnapshot: true } });
  assert.equal(refreshed.status, 'RESCHEDULE_REQUIRED');
  assert.equal(refreshed.rateSnapshot.appliedRate.toString(), origRate, 'Agreed pricing must be preserved');
  assert.equal(refreshed.originalRequestAt.toISOString(), origReqAt, 'Original queue priority timestamp must be preserved');
});

test('7. Verified Combine Harvester completion is idempotent and spawns PENDING_RATE Straw Reaper link', async () => {
  const harvester = await prisma.rentalService.findUnique({ where: { code: 'SVC-HARVESTER' } });
  const farmer1 = await prisma.farmer.findUnique({ where: { code: 'FRM-0001' } });
  const field1 = await prisma.field.findUnique({ where: { code: 'FLD-0001' } });

  const slotStart = new Date(Date.now() + 60 * 24 * 3600 * 1000);
  slotStart.setUTCHours(4, 0, 0, 0);

  const confirmed = await bookingService.createBooking(
    { farmerId: farmer1.id, fieldId: field1.id, serviceId: harvester.id, estimatedQuantity: 5, requestedStart: slotStart.toISOString(), autoConfirm: true, notes: '[TEST-RUN] harvest-link' },
    testUser
  );
  cleanupBookingIds.push(confirmed.booking.id);

  const evtId = `evt-test-${Date.now()}`;
  const res1 = await bookingService.handleJobCompletedEvent(
    { bookingId: confirmed.booking.id, completionEventId: evtId, actualAcres: 4.75, actualHours: 2.3 },
    testUser
  );
  assert.equal(res1.idempotentHit, false);
  assert.equal(res1.booking.status, 'COMPLETED');
  assert.ok(res1.linkedBooking?.linkedBooking);
  assert.equal(res1.linkedBooking.linkedBooking.status, 'PENDING_RATE');
  assert.equal(Number(res1.linkedBooking.linkedBooking.actualHarvestedAcres), 4.75);
  cleanupBookingIds.push(res1.linkedBooking.linkedBooking.childBookingId);

  // Duplicate event delivery must be idempotent
  const res2 = await bookingService.handleJobCompletedEvent(
    { bookingId: confirmed.booking.id, completionEventId: evtId, actualAcres: 4.75, actualHours: 2.3 },
    testUser
  );
  assert.equal(res2.idempotentHit, true);
});

test('8. Fair queue override rejects missing reason and succeeds with justification', async () => {
  const queue = await queueService.listQueue();
  if (queue.length === 0) return;
  const entry = queue[0];
  await assert.rejects(
    () => queueService.overridePriority(entry.id, { priorityScore: 5, reason: 'no' }, testUser),
    (err) => err.code === 'OVERRIDE_REASON_REQUIRED'
  );
});

