import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';
import { Errors } from '../../shared/AppError.js';
import { toDecimal } from '../../shared/decimal.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { sendNotification } from '../notifications/notifications.service.js';
import { transcribeAudioIfConfigured, extractStructuredBookingFromText } from './voiceNlp.service.js';

export function normalizeIndianPhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

export const VALID_BOOKING_TRANSITIONS = Object.freeze({
  RECEIVED: ['PENDING_DETAILS', 'READY_FOR_SCHEDULING', 'CANCELLED'],
  PENDING_DETAILS: ['READY_FOR_SCHEDULING', 'CANCELLED'],
  READY_FOR_SCHEDULING: ['WAITLISTED', 'ALLOCATED', 'CANCELLED'],
  WAITLISTED: ['ALLOCATED', 'RESCHEDULED', 'CANCELLED'],
  ALLOCATED: ['CONFIRMED', 'WAITLISTED', 'RESCHEDULED', 'CANCELLED'],
  CONFIRMED: ['IN_PROGRESS', 'RESCHEDULED', 'CANCELLED'],
  RESCHEDULED: ['READY_FOR_SCHEDULING', 'ALLOCATED', 'WAITLISTED', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
});

// ============================================================
// 1. OMNICHANNEL WEBHOOKS & REQUEST INBOX
// ============================================================

export async function ingestCommunicationWebhook({ channel, eventType, data, req = null }) {
  const provider = String(data.provider || 'SANDBOX').toUpperCase();
  const externalEventId = String(data.externalEventId || `${channel}-${crypto.randomUUID()}`);
  const idempotencyKey = `${provider}:${externalEventId}`;
  const phone = data.phone ? normalizeIndianPhone(data.phone) : null;

  // Idempotent check: duplicate webhook events must never create duplicate requests
  const existing = await prisma.communicationEvent.findUnique({ where: { idempotencyKey } });
  if (existing) {
    return { deduplicated: true, event: existing };
  }

  return prisma.$transaction(async (tx) => {
    const dupInTx = await tx.communicationEvent.findUnique({ where: { idempotencyKey } });
    if (dupInTx) return { deduplicated: true, event: dupInTx };

    // Try matching existing farmer by normalized phone
    const matchedFarmers = phone
      ? await tx.$queryRaw`
          SELECT id, code, full_name AS "fullName", village_id AS "villageId"
          FROM "farmers"
          WHERE RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = ${phone}
          ORDER BY created_at ASC
        `
      : [];
    const singleFarmer = matchedFarmers.length === 1 ? matchedFarmers[0] : null;

    // Optional Voice/Text NLP extraction
    let nlpResult = null;
    if (data.transcript || data.message || data.audioUrl) {
      const tr = await transcribeAudioIfConfigured({
        audioUrl: data.audioUrl,
        transcriptHint: data.transcript || data.message,
      });
      nlpResult = {
        ...tr,
        ...extractStructuredBookingFromText(tr.transcript, {
          callerName: data.callerName || singleFarmer?.fullName,
          phone,
        }),
      };
    }

    const inquiryId = crypto.randomUUID();
    const inquiryCode = generateBusinessCode('INQ');
    const extracted = nlpResult?.extracted || {};
    const missingFields = nlpResult?.missingFields || (eventType === 'MISSED_CALL' ? ['serviceCode', 'areaAndUnit', 'preferredDate'] : []);
    const needsReview = nlpResult ? nlpResult.needsManualReview : eventType === 'MISSED_CALL';

    // Resolve requested service if extracted
    let requestedServiceId = data.requestedServiceId || null;
    if (!requestedServiceId && extracted.serviceCode) {
      const svcRows = await tx.$queryRaw`
        SELECT id FROM "rental_services" WHERE code = ${extracted.serviceCode} LIMIT 1
      `;
      if (svcRows.length) requestedServiceId = svcRows[0].id;
    }

    const lifecycleStage = needsReview ? 'PENDING_DETAILS' : 'READY_FOR_SCHEDULING';
    const inquiryStatus = 'NEW';

    await tx.$executeRaw`
      INSERT INTO "inquiries" (
        id, code, source, status, phone, caller_name, received_at,
        farmer_id, village_id, requested_service_id, crop_type,
        preferred_date_start, preferred_time, estimated_quantity, measurement_unit,
        voice_note_reference, notes, provider, external_call_id,
        original_transcript, detected_language, extracted_data, missing_fields,
        ai_processing_status, is_simulated, booking_type, lifecycle_stage,
        created_at, updated_at
      )
      VALUES (
        ${inquiryId}::uuid, ${inquiryCode}, ${channel}::"InquirySource", ${inquiryStatus}::"InquiryStatus",
        ${phone || 'UNKNOWN'}, ${data.callerName || singleFarmer?.fullName || null}, NOW(),
        ${singleFarmer?.id || null}::uuid, ${singleFarmer?.villageId || null}::uuid,
        ${requestedServiceId}::uuid, ${extracted.cropType || null},
        ${extracted.preferredDate ? new Date(`${extracted.preferredDate}T00:00:00+05:30`) : null},
        ${extracted.preferredTime || null},
        ${extracted.areaValue !== null && extracted.areaValue !== undefined ? Number(extracted.areaValue) : null}::numeric,
        ${extracted.areaUnit || null},
        ${data.audioUrl || null}, ${data.notes || null}, ${provider}, ${externalEventId},
        ${nlpResult?.transcript || null}, ${nlpResult?.detectedLanguage || null},
        ${JSON.stringify(extracted)}::jsonb, ${JSON.stringify(missingFields)}::jsonb,
        ${nlpResult ? (needsReview ? 'NEEDS_REVIEW' : 'EXTRACTED') : 'NOT_APPLICABLE'},
        ${Boolean(data.isSimulated ?? provider === 'SANDBOX')},
        ${extracted.bookingType || 'INDIVIDUAL'}, ${lifecycleStage},
        NOW(), NOW()
      )
    `;

    // Voice transcription audit record
    let voiceRow = null;
    if (nlpResult) {
      voiceRow = await tx.voiceTranscription.create({
        data: {
          inquiryId,
          provider: nlpResult.provider,
          audioUrl: data.audioUrl || null,
          audioMimeType: data.audioMimeType || null,
          transcript: nlpResult.transcript,
          detectedLanguage: nlpResult.detectedLanguage,
          confidenceScore: nlpResult.confidenceScore,
          extractedJson: extracted,
          missingFields,
          needsManualReview: needsReview,
          status: needsReview ? 'NEEDS_REVIEW' : 'EXTRACTED',
        },
      });
    }

    // Missed call => automatically create pending callback task
    let callbackTaskId = null;
    if (eventType === 'MISSED_CALL') {
      callbackTaskId = crypto.randomUUID();
      const taskCode = generateBusinessCode('CBK');
      await tx.$executeRaw`
        INSERT INTO "callback_tasks" (
          id, task_code, provider, call_sid, inquiry_id, farmer_id,
          caller_phone, caller_name, status, priority, scheduled_for,
          is_simulated, notes, created_at, updated_at
        )
        VALUES (
          ${callbackTaskId}::uuid, ${taskCode}, ${provider}, ${externalEventId},
          ${inquiryId}::uuid, ${singleFarmer?.id || null}::uuid,
          ${phone || 'UNKNOWN'}, ${data.callerName || singleFarmer?.fullName || null},
          'PENDING', 'HIGH', NOW(), ${Boolean(data.isSimulated ?? provider === 'SANDBOX')},
          'Auto-created from missed call webhook', NOW(), NOW()
        )
      `;
    }

    const commEvent = await tx.communicationEvent.create({
      data: {
        provider,
        channel,
        externalEventId,
        idempotencyKey,
        eventType,
        phone,
        payload: data,
        status: 'PROCESSED',
        isSimulated: Boolean(data.isSimulated ?? provider === 'SANDBOX'),
        inquiryId,
        callbackTaskId,
        processedAt: new Date(),
      },
    });

    await recordAuditLog({
      req,
      module: 'omnichannel-booking',
      action: `WEBHOOK_${eventType}`,
      entityType: 'Inquiry',
      entityId: inquiryId,
      afterData: { inquiryCode, channel, phone, callbackTaskId, needsReview },
      tx,
    });

    return {
      deduplicated: false,
      event: commEvent,
      inquiry: { id: inquiryId, code: inquiryCode, lifecycleStage, missingFields, extracted },
      voiceTranscription: voiceRow,
      callbackTaskId,
    };
  });
}

// ============================================================
// 2. SMART FARMER IDENTIFICATION & DISTRICT AREA NORMALIZATION
// ============================================================

export async function lookupFarmerByPhone(rawPhone) {
  const phone = normalizeIndianPhone(rawPhone);
  if (!phone || phone.length < 10) {
    throw Errors.badRequest('Valid 10-digit mobile number is required', 'INVALID_PHONE');
  }
  const farmers = await prisma.$queryRaw`
    SELECT f.id, f.code, f.full_name AS "fullName", f.phone, f.alternate_phone AS "alternatePhone",
           f.village_id AS "villageId", v.name AS "villageName", v.district, v.state,
           f.primary_crop AS "primaryCrop", f.is_active AS "isActive"
    FROM "farmers" f
    LEFT JOIN "villages" v ON v.id = f.village_id
    WHERE RIGHT(REGEXP_REPLACE(f.phone, '[^0-9]', '', 'g'), 10) = ${phone}
       OR RIGHT(REGEXP_REPLACE(COALESCE(f.alternate_phone,''), '[^0-9]', '', 'g'), 10) = ${phone}
    ORDER BY f.created_at ASC
  `;

  const enriched = [];
  for (const farmer of farmers) {
    const [fields, recentBookings] = await Promise.all([
      prisma.$queryRaw`
        SELECT id, code, name, village_id AS "villageId",
               original_area::text AS "originalArea", original_unit::text AS "originalUnit",
               conversion_factor::text AS "conversionFactor",
               standardized_acres::text AS "standardizedAcres",
               crop_type AS "cropType", area_verified AS "areaVerified"
        FROM "fields"
        WHERE farmer_id = ${farmer.id}::uuid AND is_active = true
        ORDER BY created_at DESC
      `,
      prisma.$queryRaw`
        SELECT b.id, b.code, b.status::text AS status, b.requested_start AS "requestedStart",
               rs.name AS "serviceName", b.estimated_quantity::text AS "estimatedQuantity"
        FROM "bookings" b
        LEFT JOIN "rental_services" rs ON rs.id = b.service_id
        WHERE b.farmer_id = ${farmer.id}::uuid
        ORDER BY b.created_at DESC
        LIMIT 10
      `,
    ]);
    enriched.push({
      ...farmer,
      fields: fields.map((fl) => ({
        ...fl,
        originalArea: Number(fl.originalArea),
        conversionFactor: fl.conversionFactor ? Number(fl.conversionFactor) : null,
        standardizedAcres: Number(fl.standardizedAcres),
      })),
      recentBookings,
    });
  }

  return {
    normalizedPhone: phone,
    sharedNumberWarning: enriched.length > 1,
    isReturningFarmer: enriched.length > 0,
    farmers: enriched,
  };
}

export async function registerOrVerifyField({ data, req }) {
  const factorRows = await prisma.$queryRaw`
    SELECT id, to_acre_factor::text AS "toAcreFactor", label
    FROM "unit_conversions"
    WHERE LOWER(district) = LOWER(${data.district})
      AND unit::text = ${data.unit}
      AND is_active = true
      AND effective_from <= NOW()
      AND (effective_to IS NULL OR effective_to >= NOW())
    ORDER BY effective_from DESC
    LIMIT 1
  `;

  const hasVerifiedFactor = factorRows.length > 0;
  const factor = hasVerifiedFactor ? toDecimal(factorRows[0].toAcreFactor) : toDecimal(0);
  const originalArea = toDecimal(data.originalArea);
  const standardizedAcres = hasVerifiedFactor ? originalArea.mul(factor).toDecimalPlaces(3) : toDecimal(0);
  const id = crypto.randomUUID();
  const code = generateBusinessCode('FLD');

  await prisma.$executeRaw`
    INSERT INTO "fields" (
      id, code, name, farmer_id, village_id,
      original_area, original_unit, conversion_factor, standardized_acres,
      crop_type, area_verified, area_verification_notes, is_active, created_at, updated_at
    )
    VALUES (
      ${id}::uuid, ${code}, ${data.name}, ${data.farmerId}::uuid, ${data.villageId}::uuid,
      ${originalArea.toFixed(3)}::numeric, ${data.unit}::"LandUnit",
      ${factor.toFixed(6)}::numeric, ${standardizedAcres.toFixed(3)}::numeric,
      ${data.cropType || null}, ${hasVerifiedFactor},
      ${hasVerifiedFactor ? `Verified via ${factorRows[0].label || data.district}` : `Pending verification: no conversion factor for ${data.unit} in ${data.district}`},
      true, NOW(), NOW()
    )
  `;

  await recordAuditLog({
    req,
    module: 'omnichannel-booking',
    action: 'FIELD_REGISTERED',
    entityType: 'Field',
    entityId: id,
    afterData: { code, farmerId: data.farmerId, district: data.district, originalArea: data.originalArea, unit: data.unit, areaVerified: hasVerifiedFactor },
  });

  return {
    id,
    code,
    name: data.name,
    farmerId: data.farmerId,
    district: data.district,
    originalArea: Number(originalArea.toString()),
    originalUnit: data.unit,
    conversionFactor: hasVerifiedFactor ? Number(factor.toString()) : null,
    standardizedAcres: Number(standardizedAcres.toString()),
    areaVerified: hasVerifiedFactor,
    status: hasVerifiedFactor ? 'VERIFIED' : 'PENDING_VERIFICATION',
  };
}

// ============================================================
// 3. BOOKING FSM + EXPLAINABLE RESOURCE ALLOCATION + BULK GROUP
// ============================================================

export async function transitionBookingStatus({ bookingId, toStatus, reason, req }) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT id, code, status::text AS status
      FROM "bookings"
      WHERE id = ${bookingId}::uuid
      FOR UPDATE
    `;
    if (!rows.length) throw Errors.notFound('Booking not found');
    const booking = rows[0];
    const allowed = VALID_BOOKING_TRANSITIONS[booking.status] || [];
    if (!allowed.includes(toStatus)) {
      throw Errors.unprocessable(
        `Invalid booking transition ${booking.status} -> ${toStatus}. Allowed: ${allowed.join(', ') || 'NONE'}`,
        'INVALID_BOOKING_TRANSITION'
      );
    }

    await tx.$executeRaw`
      UPDATE "bookings"
      SET status = ${toStatus}::text::"BookingStatus", updated_at = NOW()
      WHERE id = ${bookingId}::uuid
    `;

    await tx.$executeRaw`
      INSERT INTO "booking_status_history" (
        id, booking_id, from_status, to_status, changed_by_id, changed_by_name, reason, created_at
      )
      VALUES (
        ${crypto.randomUUID()}::uuid, ${bookingId}::uuid, ${booking.status}, ${toStatus},
        ${req?.user?.id || null}::uuid, ${req?.user?.name || req?.user?.email || 'System'},
        ${reason || null}, NOW()
      )
    `;

    await recordAuditLog({
      req,
      module: 'omnichannel-booking',
      action: 'BOOKING_STATUS_CHANGED',
      entityType: 'Booking',
      entityId: bookingId,
      reason,
      beforeData: { status: booking.status },
      afterData: { status: toStatus },
      tx,
    });

    return { id: bookingId, code: booking.code, fromStatus: booking.status, toStatus };
  });
}

export async function allocateBookingResources({ bookingId, req }) {
  return prisma.$transaction(async (tx) => {
    const bRows = await tx.$queryRaw`
      SELECT b.id, b.code, b.status::text AS status, b.requested_start AS "requestedStart",
             b.requested_end AS "requestedEnd", b.estimated_duration_mins AS "durationMins",
             b.travel_before_minutes AS "travelBefore", b.travel_after_minutes AS "travelAfter",
             b.service_id AS "serviceId", b.farmer_id AS "farmerId",
             rs.code AS "serviceCode", rs.name AS "serviceName"
      FROM "bookings" b
      LEFT JOIN "rental_services" rs ON rs.id = b.service_id
      WHERE b.id = ${bookingId}::uuid
      FOR UPDATE OF b
    `;
    if (!bRows.length) throw Errors.notFound('Booking not found');
    const booking = bRows[0];

    const startTime = new Date(booking.requestedStart || Date.now());
    const endTime = new Date(booking.requestedEnd || startTime.getTime() + (booking.durationMins || 120) * 60 * 1000);
    const bufferStart = new Date(startTime.getTime() - (booking.travelBefore || 15) * 60 * 1000);
    const bufferEnd = new Date(endTime.getTime() + (booking.travelAfter || 15) * 60 * 1000);

    // Serialize resource checks for this time window
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('RESOURCE_ALLOCATOR_LOCK'))`;

    // Find active heavy machines not overlapping any ACTIVE allocation in [bufferStart, bufferEnd]
    const candidates = await tx.$queryRaw`
      SELECT e.id, e."equipmentCode", e.name, e.condition::text AS condition, e."currentEngineHours"::text AS "engineHours"
      FROM "equipment" e
      WHERE e."isActive" = true
        AND e.condition::text = 'ACTIVE'
        AND e.category::text = 'HEAVY_MACHINE'
        AND NOT EXISTS (
          SELECT 1 FROM "resource_allocations" ra
          WHERE ra.resource_id = e.id
            AND ra.status = 'ACTIVE'
            AND ra.start_time < ${bufferEnd}
            AND ra.end_time > ${bufferStart}
        )
      ORDER BY e."currentEngineHours" ASC
      LIMIT 10
    `;

    if (candidates.length === 0) {
      await tx.$executeRaw`
        UPDATE "bookings" SET status = 'WAITLISTED'::"BookingStatus", updated_at = NOW() WHERE id = ${bookingId}::uuid
      `;
      const altStart = new Date(endTime.getTime() + 60 * 60 * 1000);
      return {
        allocated: false,
        status: 'WAITLISTED',
        reason: 'No active machine available without overlap in requested window',
        suggestedAlternativeStart: altStart.toISOString(),
      };
    }

    // Weighted scoring (lower hours + ACTIVE condition => higher score)
    const scored = candidates
      .map((c, idx) => ({
        ...c,
        score: Number((100 - idx * 5).toFixed(1)),
        selectionReason: `Lowest engine hours (${Number(c.engineHours || 0)} hrs), ACTIVE condition, zero overlap`,
      }))
      .sort((a, b) => b.score - a.score);
    const chosen = scored[0];

    await tx.$executeRaw`
      INSERT INTO "resource_allocations" (
        id, resource_type, resource_id, resource_label,
        allocation_type, booking_id, start_time, end_time, status, notes, created_at, updated_at
      )
      VALUES (
        ${crypto.randomUUID()}::uuid, 'EQUIPMENT', ${chosen.id}::uuid,
        ${chosen.name}, 'BOOKING', ${bookingId}::uuid,
        ${bufferStart}, ${bufferEnd}, 'ACTIVE', ${chosen.selectionReason}, NOW(), NOW()
      )
    `;

    await tx.$executeRaw`
      UPDATE "bookings"
      SET status = 'CONFIRMED'::"BookingStatus",
          primary_equipment_id = ${chosen.id}::uuid,
          allocation_summary = ${JSON.stringify(chosen)}::jsonb,
          updated_at = NOW()
      WHERE id = ${bookingId}::uuid
    `;

    await tx.$executeRaw`
      INSERT INTO "booking_status_history" (
        id, booking_id, from_status, to_status, changed_by_id, changed_by_name, reason, created_at
      )
      VALUES (
        ${crypto.randomUUID()}::uuid, ${bookingId}::uuid, ${booking.status}, 'ALLOCATED',
        ${req?.user?.id || null}::uuid, ${req?.user?.name || req?.user?.email || 'System'},
        ${chosen.selectionReason}, NOW()
      )
    `;

    return {
      allocated: true,
      status: 'ALLOCATED',
      chosenEquipment: chosen,
      candidatesEvaluated: scored.length,
    };
  });
}

export async function createBulkGroupBooking({ data, req }) {
  return prisma.$transaction(async (tx) => {
    const groupBookingId = crypto.randomUUID();
    const groupCode = generateBusinessCode('GBK');
    const totalAcres = data.members.reduce((s, m) => s + Number(m.estimatedAcres || 0), 0);

    await tx.$executeRaw`
      INSERT INTO "group_bookings" (
        id, code, farmer_group_id, service_id, status,
        requested_window_start, requested_window_end, total_estimated_acres,
        original_request_at, group_leader_name, agreed_rate, notes,
        created_by_user_id, created_at, updated_at
      )
      VALUES (
        ${groupBookingId}::uuid, ${groupCode}, ${data.farmerGroupId}::uuid, ${data.serviceId}::uuid,
        'CONFIRMED', ${new Date(data.windowStart)}, ${new Date(data.windowEnd)},
        ${totalAcres}::numeric, NOW(), ${data.groupLeaderName || null},
        ${data.agreedRate ? Number(data.agreedRate) : null}::numeric,
        ${data.notes || null}, ${req?.user?.id || null}::uuid, NOW(), NOW()
      )
    `;

    const childBookings = [];
    let pos = 1;
    for (const member of data.members) {
      const bookingId = crypto.randomUUID();
      const bookingCode = generateBusinessCode('BK');
      const reqStart = new Date(member.requestedStart || data.windowStart);
      const reqEnd = new Date(member.requestedEnd || reqStart.getTime() + 120 * 60 * 1000);

      await tx.$executeRaw`
        INSERT INTO "bookings" (
          id, code, status, farmer_id, field_id, service_id, group_booking_id,
          estimated_quantity, estimated_duration_mins, requested_start, requested_end,
          original_request_at, crop_type, created_by_user_id, created_at, updated_at
        )
        VALUES (
          ${bookingId}::uuid, ${bookingCode}, 'PENDING'::"BookingStatus",
          ${member.farmerId}::uuid, ${member.fieldId ? member.fieldId : null}::uuid,
          ${data.serviceId}::uuid, ${groupBookingId}::uuid,
          ${Number(member.estimatedAcres)}::numeric, 120,
          ${reqStart}, ${reqEnd}, NOW(), ${member.cropType || null},
          ${req?.user?.id || null}::uuid, NOW(), NOW()
        )
      `;
      await tx.$executeRaw`
        INSERT INTO "booking_queue" (
          id, booking_id, original_request_at, queue_position, priority_score, created_at, updated_at
        )
        VALUES (
          ${crypto.randomUUID()}::uuid, ${bookingId}::uuid, NOW(), ${pos}::int, 100, NOW(), NOW()
        )
      `;
      pos += 1;
      childBookings.push({ id: bookingId, code: bookingCode, farmerId: member.farmerId });
    }

    await recordAuditLog({
      req,
      module: 'omnichannel-booking',
      action: 'BULK_GROUP_BOOKING_CREATED',
      entityType: 'GroupBooking',
      entityId: groupBookingId,
      afterData: { groupCode, memberCount: childBookings.length, totalAcres },
      tx,
    });

    return {
      groupBooking: { id: groupBookingId, code: groupCode, totalAcres, memberCount: childBookings.length },
      childBookings,
    };
  });
}

// ============================================================
// 4. BOOKING MANAGER DASHBOARD & INBOX QUERIES
// ============================================================

export async function getOmnichannelDashboard(query = {}) {
  const [
    inquiryStats,
    callbackPendingCount,
    voiceReviewCount,
    bookingStats,
    failedNotifsCount,
    inboxItems,
    callbacks,
    voiceNotes,
    bookings,
  ] = await Promise.all([
    prisma.$queryRaw`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE farmer_id IS NULL)::int AS "newFarmers",
        COUNT(*) FILTER (WHERE farmer_id IS NOT NULL)::int AS "returningFarmers",
        COUNT(*) FILTER (WHERE lifecycle_stage = 'PENDING_DETAILS')::int AS "missingDetails"
      FROM "inquiries"
    `,
    prisma.$queryRaw`SELECT COUNT(*)::int AS c FROM "callback_tasks" WHERE status = 'PENDING'`,
    prisma.voiceTranscription.count({ where: { needsManualReview: true } }),
    prisma.$queryRaw`
      SELECT
        COUNT(*) FILTER (WHERE booking_type::text = 'INDIVIDUAL')::int AS "individualBookings",
        COUNT(*) FILTER (WHERE booking_type::text = 'GROUP')::int AS "groupBookings",
        COUNT(*) FILTER (WHERE status::text = 'READY_FOR_SCHEDULING')::int AS "pendingAllocations",
        COUNT(*) FILTER (WHERE status::text = 'CONFIRMED')::int AS "confirmedBookings",
        COUNT(*) FILTER (WHERE status::text = 'WAITLISTED')::int AS "waitlistedBookings"
      FROM "bookings"
    `,
    prisma.notification.count({ where: { status: 'FAILED' } }),
    prisma.$queryRaw`
      SELECT id, code, source, status, phone, caller_name AS "callerName",
             lifecycle_stage AS "lifecycleStage", booking_type AS "bookingType",
             original_transcript AS transcript, missing_fields AS "missingFields",
             extracted_data AS "extractedData", is_simulated AS "isSimulated",
             received_at AS "receivedAt"
      FROM "inquiries"
      ORDER BY received_at DESC
      LIMIT 50
    `,
    prisma.$queryRaw`
      SELECT id, task_code AS "taskCode", caller_phone AS phone, caller_name AS "callerName",
             status, priority, scheduled_for AS "scheduledFor", notes, created_at AS "createdAt"
      FROM "callback_tasks"
      ORDER BY created_at DESC
      LIMIT 50
    `,
    prisma.voiceTranscription.findMany({ orderBy: { createdAt: 'desc' }, take: 30 }),
    prisma.$queryRaw`
      SELECT b.id, b.code, b.booking_type::text AS "bookingType", b.status::text AS status,
             b.estimated_quantity::text AS "estimatedQuantity", b.requested_start AS "requestedStart",
             f.full_name AS "farmerName", f.phone AS "farmerPhone",
             rs.name AS "serviceName"
      FROM "bookings" b
      LEFT JOIN "farmers" f ON f.id = b.farmer_id
      LEFT JOIN "rental_services" rs ON rs.id = b.service_id
      ORDER BY b.created_at DESC
      LIMIT 50
    `,
  ]);

  const inq = inquiryStats[0] || {};
  const bks = bookingStats[0] || {};

  return {
    kpis: {
      totalIncomingRequests: inq.total || 0,
      newFarmers: inq.newFarmers || 0,
      returningFarmers: inq.returningFarmers || 0,
      pendingCallbacks: callbackPendingCount[0]?.c || 0,
      unprocessedVoiceNotes: voiceReviewCount,
      requestsMissingInfo: inq.missingDetails || 0,
      individualBookings: bks.individualBookings || 0,
      groupBookings: bks.groupBookings || 0,
      pendingAllocations: bks.pendingAllocations || 0,
      confirmedBookings: bks.confirmedBookings || 0,
      waitlistedBookings: bks.waitlistedBookings || 0,
      failedNotifications: failedNotifsCount,
    },
    inboxItems,
    callbacks,
    voiceNotes,
    bookings,
    filtersApplied: query,
  };
}

export async function updateCallbackTask({ id, status, notes, req }) {
  await prisma.$executeRaw`
    UPDATE "callback_tasks"
    SET status = COALESCE(${status || null}, status),
        notes = COALESCE(${notes || null}, notes),
        last_attempt_at = NOW(),
        attempt_count = attempt_count + 1,
        updated_at = NOW()
    WHERE id = ${id}::uuid
  `;
  const rows = await prisma.$queryRaw`SELECT * FROM "callback_tasks" WHERE id = ${id}::uuid`;
  if (!rows.length) throw Errors.notFound('Callback task not found');
  await recordAuditLog({
    req,
    module: 'omnichannel-booking',
    action: 'CALLBACK_TASK_UPDATED',
    entityType: 'CallbackTask',
    entityId: id,
    afterData: { status: rows[0].status },
  });
  return rows[0];
}

export async function sendHindiBookingNotification({ farmerName, phone, templateCode, variables, req }) {
  return sendNotification({
    data: {
      templateCode,
      eventType: templateCode.replace(/_HI$/, ''),
      channel: 'WHATSAPP',
      language: 'hi',
      recipientType: 'FARMER',
      recipientName: farmerName,
      recipientAddress: phone || null,
      variables,
      triggerModule: 'OMNICHANNEL_BOOKING',
    },
    req,
  });
}
