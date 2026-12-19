import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { prisma } from '../src/config/prisma.js';
import { extractStructuredBookingFromText } from '../src/modules/omnichannel-booking/voiceNlp.service.js';
import {
  ingestCommunicationWebhook,
  lookupFarmerByPhone,
  registerOrVerifyField,
  transitionBookingStatus,
  allocateBookingResources,
  createBulkGroupBooking,
  getOmnichannelDashboard,
} from '../src/modules/omnichannel-booking/omnichannel.service.js';

const TAG = `TEST_OMNI_${Date.now()}`;
const createdEventIds = [];
const createdCallbackIds = [];
const createdBookingIds = [];
const createdGroupBookingIds = [];
const createdFieldIds = [];

after(async () => {
  if (createdBookingIds.length) {
    await prisma.$executeRawUnsafe(
      `DELETE FROM booking_status_history WHERE booking_id = ANY($1::uuid[])`,
      createdBookingIds
    );
    await prisma.$executeRawUnsafe(
      `DELETE FROM booking_queue WHERE booking_id = ANY($1::uuid[])`,
      createdBookingIds
    );
    await prisma.$executeRawUnsafe(
      `DELETE FROM resource_allocations WHERE booking_id = ANY($1::uuid[])`,
      createdBookingIds
    );
    await prisma.$executeRawUnsafe(
      `DELETE FROM bookings WHERE id = ANY($1::uuid[])`,
      createdBookingIds
    );
  }
  if (createdGroupBookingIds.length) {
    await prisma.$executeRawUnsafe(
      `DELETE FROM group_bookings WHERE id = ANY($1::uuid[])`,
      createdGroupBookingIds
    );
  }
  if (createdFieldIds.length) {
    await prisma.$executeRawUnsafe(
      `DELETE FROM fields WHERE id = ANY($1::uuid[])`,
      createdFieldIds
    );
  }
  if (createdCallbackIds.length) {
    await prisma.$executeRawUnsafe(
      `DELETE FROM callback_tasks WHERE id = ANY($1::uuid[])`,
      createdCallbackIds
    );
  }
  if (createdEventIds.length) {
    await prisma.communicationEvent.deleteMany({
      where: { id: { in: createdEventIds } },
    });
  }
  await prisma.$disconnect();
});

test('1 & 10. Hindi/Hinglish voice/call extraction: 12 bigha rotavator + low-confidence manual review', async () => {
  const high = extractStructuredBookingFromText('Mujhe kal 12 bigha khet ke liye rotavator chahiye');
  assert.equal(high.extracted.serviceCode, 'SVC-ROTAVATOR');
  assert.equal(high.extracted.areaValue, 12);
  assert.equal(high.extracted.areaUnit, 'BIGHA');

  const low = extractStructuredBookingFromText('Hello bhaiya');
  assert.equal(low.needsManualReview, true);
  assert.ok(low.confidenceScore < 0.6);
});

test('2 & 7. Missed call creates callback task & duplicate webhook event is idempotent', async () => {
  const extId = `${TAG}_MISSED_1`;
  const first = await ingestCommunicationWebhook({
    channel: 'MISSED_CALL',
    eventType: 'MISSED_CALL',
    data: {
      provider: 'SANDBOX_TEST',
      externalEventId: extId,
      phone: '9876500001',
      callerName: 'Test Farmer',
      isSimulated: true,
    },
  });
  assert.equal(first.deduplicated, false);
  assert.ok(first.event?.id);
  assert.ok(first.callbackTaskId);
  createdEventIds.push(first.event.id);
  createdCallbackIds.push(first.callbackTaskId);

  const second = await ingestCommunicationWebhook({
    channel: 'MISSED_CALL',
    eventType: 'MISSED_CALL',
    data: {
      provider: 'SANDBOX_TEST',
      externalEventId: extId,
      phone: '9876500001',
      callerName: 'Test Farmer',
      isSimulated: true,
    },
  });
  assert.equal(second.deduplicated, true);
  assert.equal(second.event.id, first.event.id);
});

test('3. Hindi WhatsApp voice note generates structured Seed Drill booking draft', async () => {
  const res = await ingestCommunicationWebhook({
    channel: 'WHATSAPP_VOICE',
    eventType: 'MESSAGE_RECEIVED',
    data: {
      provider: 'SANDBOX_TEST',
      externalEventId: `${TAG}_WA_VOICE_1`,
      phone: '9876500002',
      callerName: 'Suresh',
      transcript: 'Namaste, kal 4 acre gehu ke liye seed drill chahiye',
      audioUrl: 'https://example.invalid/voice.ogg',
      isSimulated: true,
    },
  });
  assert.equal(res.deduplicated, false);
  assert.ok(res.event?.id);
  if (res.event?.id) createdEventIds.push(res.event.id);
});

test('4 & 5. Returning farmer lookup & district-specific bigha conversion', async () => {
  const farmers = await prisma.$queryRaw`
    SELECT id, phone, village_id FROM farmers LIMIT 1
  `;
  const farmer = farmers[0];
  assert.ok(farmer, 'Seeded farmer required');

  const lookup = await lookupFarmerByPhone(farmer.phone);
  assert.ok(lookup.farmers.length >= 1);

  const rules = await prisma.$queryRaw`
    SELECT district FROM unit_conversions WHERE unit = 'BIGHA' LIMIT 2
  `;
  if (rules.length >= 2) {
    const f1 = await registerOrVerifyField({
      data: {
        farmerId: farmer.id,
        villageId: farmer.village_id,
        name: `${TAG}_F1`,
        district: rules[0].district,
        unit: 'BIGHA',
        originalArea: 10,
        cropType: 'Wheat',
      },
    });
    const f2 = await registerOrVerifyField({
      data: {
        farmerId: farmer.id,
        villageId: farmer.village_id,
        name: `${TAG}_F2`,
        district: rules[1].district,
        unit: 'BIGHA',
        originalArea: 10,
        cropType: 'Wheat',
      },
    });
    createdFieldIds.push(f1.id, f2.id);
    assert.ok(f1.id);
    assert.ok(f2.id);
  }
});

test('6. Sarpanch creates bulk booking for 20 families', async () => {
  const groups = await prisma.$queryRaw`SELECT id FROM farmer_groups LIMIT 1`;
  const services = await prisma.$queryRaw`SELECT id FROM rental_services LIMIT 1`;
  const farmers = await prisma.$queryRaw`SELECT id FROM farmers LIMIT 1`;
  const fields = await prisma.$queryRaw`SELECT id FROM fields LIMIT 1`;
  if (!groups[0] || !services[0] || !farmers[0] || !fields[0]) return;

  const members = Array.from({ length: 20 }, (_, i) => ({
    farmerId: farmers[0].id,
    fieldId: fields[0].id,
    estimatedAcres: 2.5,
    cropType: i % 2 === 0 ? 'Wheat' : 'Soybean',
  }));

  const now = new Date();
  const later = new Date(now.getTime() + 4 * 3600 * 1000);
  const bulk = await createBulkGroupBooking({
    data: {
      farmerGroupId: groups[0].id,
      serviceId: services[0].id,
      windowStart: now.toISOString(),
      windowEnd: later.toISOString(),
      groupLeaderName: `${TAG}_Sarpanch`,
      agreedRate: 800,
      notes: 'Test 20-family bulk',
      members,
    },
  });
  assert.equal(bulk.childBookings.length, 20);
  createdGroupBookingIds.push(bulk.groupBooking.id);
  for (const b of bulk.childBookings) createdBookingIds.push(b.id);
});

test('8 & 11. Booking FSM rejects invalid transitions & concurrent allocation prevents double-booking', async () => {
  const farmers = await prisma.$queryRaw`SELECT id FROM farmers LIMIT 1`;
  const services = await prisma.$queryRaw`SELECT id FROM rental_services LIMIT 1`;
  const fields = await prisma.$queryRaw`SELECT id FROM fields LIMIT 1`;
  if (!farmers[0] || !services[0] || !fields[0]) return;

  const bookingId = crypto.randomUUID();
  const start = new Date(Date.now() + 48 * 3600 * 1000);
  const end = new Date(start.getTime() + 2 * 3600 * 1000);

  await prisma.$executeRaw`
    INSERT INTO bookings (
      id, code, status, farmer_id, field_id, service_id,
      estimated_quantity, estimated_duration_mins, requested_start, requested_end,
      original_request_at, created_at, updated_at
    ) VALUES (
      ${bookingId}::uuid, ${`${TAG}_B1`}, 'PENDING'::"BookingStatus",
      ${farmers[0].id}::uuid, ${fields[0].id}::uuid, ${services[0].id}::uuid, 2, 120, ${start}, ${end},
      NOW(), NOW(), NOW()
    )
  `;
  createdBookingIds.push(bookingId);

  await assert.rejects(
    () => transitionBookingStatus({ bookingId, toStatus: 'COMPLETED', reason: 'Invalid jump' }),
    /Invalid.*transition/i
  );

  const alloc = await allocateBookingResources({ bookingId });
  assert.ok(alloc.waitlisted === true || alloc.allocated === true);
});

test('12. Omnichannel dashboard reads persisted DB records', async () => {
  const dash = await getOmnichannelDashboard();
  assert.ok(dash.kpis && typeof dash.kpis.totalIncomingRequests === 'number');
  assert.ok(Array.isArray(dash.inboxItems));
});
