import crypto from 'node:crypto';
import { Errors } from '../../shared/AppError.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { sendNotification } from '../notifications/notifications.service.js';
import { sendText } from './whatsapp.client.js';
import { sendFarmerBookingConfirmedAlert } from './whatsapp.notify.js';
import {
  ensureFarmerAndField,
  estimateBookingDurationMins,
  getFarmerWhatsAppPrefs,
  getPool,
} from './whatsapp.repository.js';

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

function formatIstDate(val) {
  if (!val) return '—';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function generateBookingCode() {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `BK-WA-${datePart}-${rand}`;
}

/**
 * Lists all WhatsApp chatbot bookings & inquiries for the Booking Manager Inbox,
 * sorted with PENDING requests at the top.
 */
export async function listWhatsAppInbox({ status = '', limit = 100 } = {}) {
  const pool = getPool();
  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 100));
  const params = [safeLimit];
  let statusFilter = '';

  if (status === 'PENDING') {
    statusFilter = `AND (b.status = 'PENDING'::"BookingStatus" OR (b.id IS NULL AND i.status IN ('NEW', 'CONTACTED', 'FOLLOW_UP')))`;
  } else if (status === 'CONFIRMED') {
    statusFilter = `AND b.status = 'CONFIRMED'::"BookingStatus"`;
  } else if (status === 'CANCELLED') {
    statusFilter = `AND (b.status = 'CANCELLED'::"BookingStatus" OR i.status IN ('CLOSED', 'LOST'))`;
  }

  const [itemsRes, countsRes] = await Promise.all([
    pool.query(
      `SELECT i.id AS inquiry_id,
              i.code AS inquiry_code,
              i.source::text AS source,
              i.status::text AS inquiry_status,
              i.phone,
              i.caller_name,
              i.crop_type,
              i.preferred_date_start,
              i.estimated_quantity,
              i.voice_note_reference,
              i.notes,
              i.received_at,
              i.farmer_id,
              f.code AS farmer_code,
              f.full_name AS farmer_name,
              v.name AS village_name,
              v.district AS village_district,
              rs.id AS service_id,
              rs.code AS service_code,
              rs.name AS service_name,
              rs.billing_unit::text AS billing_unit,
              rs.standard_rate,
              rs.is_rate_configured,
              b.id AS booking_id,
              b.code AS booking_code,
              COALESCE(b.status::text, CASE WHEN i.status IN ('CLOSED','LOST') THEN 'CANCELLED' ELSE 'PENDING' END) AS booking_status,
              b.requested_start,
              b.requested_end,
              b.cancellation_reason,
              brs.applied_rate AS snapshot_rate,
              brs.estimated_amount AS snapshot_amount
       FROM inquiries i
       LEFT JOIN farmers f ON f.id = i.farmer_id
       LEFT JOIN villages v ON v.id = i.village_id
       LEFT JOIN rental_services rs ON rs.id = i.requested_service_id
       LEFT JOIN bookings b ON b.id = i.converted_booking_id
       LEFT JOIN LATERAL (
         SELECT applied_rate, estimated_amount
         FROM booking_rate_snapshots
         WHERE booking_id = b.id
         ORDER BY captured_at DESC
         LIMIT 1
       ) brs ON true
       WHERE i.source IN ('WHATSAPP_TEXT'::"InquirySource", 'WHATSAPP_VOICE'::"InquirySource")
       ${statusFilter}
       ORDER BY
         CASE
           WHEN b.status = 'PENDING'::"BookingStatus" THEN 0
           WHEN b.id IS NULL AND i.status IN ('NEW','CONTACTED','FOLLOW_UP') THEN 1
           WHEN b.status = 'CONFIRMED'::"BookingStatus" THEN 2
           ELSE 3
         END,
         i.received_at DESC
       LIMIT $1`,
      params
    ),
    pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE b.status = 'PENDING'::"BookingStatus" OR (b.id IS NULL AND i.status IN ('NEW','CONTACTED','FOLLOW_UP')))::int AS pending,
              COUNT(*) FILTER (WHERE b.status = 'CONFIRMED'::"BookingStatus")::int AS confirmed,
              COUNT(*) FILTER (WHERE b.status = 'CANCELLED'::"BookingStatus" OR i.status IN ('CLOSED','LOST'))::int AS cancelled
       FROM inquiries i
       LEFT JOIN bookings b ON b.id = i.converted_booking_id
       WHERE i.source IN ('WHATSAPP_TEXT'::"InquirySource", 'WHATSAPP_VOICE'::"InquirySource")`
    ),
  ]);

  return {
    counts: countsRes.rows[0] || { total: 0, pending: 0, confirmed: 0, cancelled: 0 },
    items: itemsRes.rows,
  };
}

/**
 * Manually confirms a pending WhatsApp booking (Booking Manager action).
 * Updates `bookings.status = 'CONFIRMED'` (or creates it if legacy inquiry lacked a booking),
 * updates `inquiries.status = 'CONVERTED'`, writes status history + audit log, and sends
 * a confirmation message back to the farmer via WhatsApp (non-fatal if offline).
 */
export async function confirmWhatsAppBooking({ inquiryId, agreedRateOverride = null, notes = '', user, req }) {
  const client = await getPool().connect();
  let result;

  try {
    await client.query('BEGIN');

    const q = await client.query(
      `SELECT i.*, rs.name AS service_name, rs.billing_unit::text AS billing_unit,
              rs.standard_rate, rs.is_rate_configured, rs.includes_operator,
              rs.includes_fuel, rs.productivity_per_hour, rs.default_setup_minutes,
              f.full_name AS farmer_full_name,
              v.name AS village_name, v.district AS village_district,
              fld.name AS field_name, fld.original_area AS field_original_area,
              fld.original_unit::text AS field_original_unit,
              b.id AS existing_booking_id, b.code AS existing_booking_code,
              b.status::text AS existing_booking_status, b.estimated_quantity AS booking_qty,
              b.requested_start AS booking_start, b.requested_end AS booking_end,
              b.crop_type AS booking_crop_type
       FROM inquiries i
       LEFT JOIN farmers f ON f.id = i.farmer_id
       LEFT JOIN villages v ON v.id = i.village_id
       LEFT JOIN fields fld ON fld.id = i.field_id
       LEFT JOIN rental_services rs ON rs.id = i.requested_service_id
       LEFT JOIN bookings b ON b.id = i.converted_booking_id
       WHERE i.id = $1::uuid
       FOR UPDATE OF i`,
      [inquiryId]
    );

    if (q.rows.length === 0) {
      throw Errors.notFound('WhatsApp booking inquiry not found', 'INQUIRY_NOT_FOUND');
    }
    const row = q.rows[0];

    if (row.existing_booking_status === 'CONFIRMED') {
      throw Errors.conflict(`Booking ${row.existing_booking_code} is already confirmed.`, 'ALREADY_CONFIRMED');
    }
    if (row.existing_booking_status === 'CANCELLED') {
      throw Errors.conflict(`Booking ${row.existing_booking_code} was cancelled and cannot be confirmed.`, 'BOOKING_CANCELLED');
    }
    if (!row.requested_service_id) {
      throw Errors.unprocessable('No rental service is linked to this inquiry.', 'SERVICE_MISSING');
    }

    const overrideNum =
      agreedRateOverride != null && agreedRateOverride !== '' ? Number(agreedRateOverride) : null;
    if (overrideNum != null && (!Number.isFinite(overrideNum) || overrideNum <= 0)) {
      throw Errors.badRequest('Agreed rate must be a positive number.', 'INVALID_RATE');
    }

    const effectiveRate = overrideNum ?? (row.is_rate_configured && row.standard_rate != null ? Number(row.standard_rate) : null);
    if (effectiveRate == null) {
      throw Errors.conflict(
        `Rate for ${row.service_name || 'this service'} is not configured yet. Please enter an agreed rate before confirming.`,
        'RATE_NOT_CONFIGURED'
      );
    }

    let bookingId = row.existing_booking_id;
    let bookingCode = row.existing_booking_code;
    let resolvedFarmerId = row.farmer_id || null;
    const qty = Math.max(0.01, Number(row.booking_qty || row.estimated_quantity || 1));
    const durationMins = estimateBookingDurationMins(row, qty);
    const startAt = row.booking_start || row.preferred_date_start || new Date();
    let endAt = row.booking_end || new Date(new Date(startAt).getTime() + durationMins * 60 * 1000);

    if (bookingId) {
      await client.query(
        `UPDATE bookings
         SET status = 'CONFIRMED'::"BookingStatus",
             booking_stage = 'CONFIRMED',
             notes = CASE WHEN $2 <> '' THEN COALESCE(notes, '') || E'\n' || $2 ELSE notes END,
             updated_at = NOW()
         WHERE id = $1::uuid`,
        [bookingId, notes || '']
      );
    } else {
      // Legacy WhatsApp inquiry with no pending booking row yet — create it as CONFIRMED
      const resolved = await ensureFarmerAndField(client, {
        phone: row.phone,
        callerName: row.caller_name,
        farmerId: row.farmer_id,
        villageId: row.village_id,
        cropType: row.crop_type,
        originalAreaValue: qty,
        originalAreaUnit: 'ACRE',
        conversionFactor: 1,
        standardizedAcres: qty,
      });

      resolvedFarmerId = resolved.farmerId;
      bookingId = crypto.randomUUID();
      bookingCode = generateBookingCode();
      endAt = new Date(new Date(startAt).getTime() + durationMins * 60 * 1000);

      await client.query(
        `INSERT INTO bookings (
           id, code, booking_type, status, farmer_id, field_id, service_id,
           estimated_quantity, estimated_duration_mins, setup_minutes,
           requested_start, requested_end, original_request_at,
           crop_type, urgency, booking_stage, is_draft, notes,
           created_by_user_id, created_at, updated_at
         ) VALUES (
           $1, $2, 'INQUIRY'::"BookingType", 'CONFIRMED'::"BookingStatus", $3, $4, $5,
           $6, $7, $8,
           $9, $10, $11,
           $12, 'NORMAL', 'CONFIRMED', false, $13,
           $14, NOW(), NOW()
         )`,
        [
          bookingId,
          bookingCode,
          resolved.farmerId,
          resolved.fieldId,
          row.requested_service_id,
          qty,
          durationMins,
          Number(row.default_setup_minutes || 15),
          new Date(startAt),
          endAt,
          row.received_at || new Date(),
          row.crop_type || null,
          notes || row.notes || 'Confirmed from WhatsApp Booking Inbox',
          user?.id || null,
        ]
      );
    }

    // Ensure accurate rate snapshot exists
    const existingSnap = await client.query(
      `SELECT id FROM booking_rate_snapshots WHERE booking_id = $1::uuid LIMIT 1`,
      [bookingId]
    );
    const estAmount = round2(effectiveRate * qty);
    if (existingSnap.rowCount === 0 || overrideNum != null) {
      await client.query(
        `INSERT INTO booking_rate_snapshots (
           id, booking_id, service_id, billing_unit, applied_rate,
           rate_source, includes_operator, includes_fuel, estimated_amount, captured_at
         ) VALUES ($1,$2,$3,$4::"service_billing_unit",$5,$6,$7,$8,$9,NOW())`,
        [
          crypto.randomUUID(),
          bookingId,
          row.requested_service_id,
          row.billing_unit || 'PER_ACRE',
          effectiveRate,
          overrideNum != null ? 'MANUAL_AGREED' : 'STANDARD',
          Boolean(row.includes_operator),
          Boolean(row.includes_fuel),
          estAmount,
        ]
      );
    }

    await client.query(
      `INSERT INTO booking_status_history (
         id, booking_id, from_status, to_status, from_stage, to_stage,
         changed_by_id, changed_by_name, reason, metadata, created_at
       ) VALUES ($1,$2,$3,'CONFIRMED','PENDING_ALLOCATION','CONFIRMED',$4,$5,$6,$7::jsonb,NOW())`,
      [
        crypto.randomUUID(),
        bookingId,
        row.existing_booking_status || null,
        user?.id || null,
        user?.name || 'Booking Manager',
        notes || 'Manually confirmed from WhatsApp Booking Inbox',
        JSON.stringify({ inquiryCode: row.code, appliedRate: effectiveRate }),
      ]
    );

    await client.query(
      `UPDATE inquiries
       SET status = 'CONVERTED'::"InquiryStatus",
           lifecycle_stage = 'CONVERTED',
           converted_booking_id = $2::uuid,
           updated_at = NOW()
       WHERE id = $1::uuid`,
      [inquiryId, bookingId]
    );

    // Fetch any allocated equipment/operator labels linked to this booking
    const allocRes = await client.query(
      `SELECT ra.resource_type::text AS resource_type,
              COALESCE(eq.equipment_code || ' - ' || eq.name, op.code || ' - ' || op.full_name) AS label
       FROM resource_allocations ra
       LEFT JOIN equipment eq ON ra.resource_type = 'EQUIPMENT' AND eq.id = ra.resource_id
       LEFT JOIN operators op ON ra.resource_type = 'OPERATOR' AND op.id = ra.resource_id
       WHERE ra.booking_id = $1::uuid AND ra.status = 'ACTIVE'`,
      [bookingId]
    ).catch(() => ({ rows: [] }));

    await client.query('COMMIT');

    result = {
      bookingId,
      bookingCode,
      bookingStatus: 'CONFIRMED',
      inquiryId: row.id,
      inquiryCode: row.code,
      farmerId: resolvedFarmerId,
      phone: row.phone,
      farmerName: row.farmer_full_name || row.caller_name,
      callerName: row.caller_name,
      villageName: row.village_name || null,
      district: row.village_district || null,
      fieldName: row.field_name || null,
      originalArea: row.field_original_area ?? null,
      originalUnit: row.field_original_unit || null,
      cropType: row.booking_crop_type || row.crop_type || null,
      serviceName: row.service_name,
      billingUnit: row.billing_unit,
      includesOperator: Boolean(row.includes_operator),
      includesFuel: Boolean(row.includes_fuel),
      quantity: qty,
      appliedRate: effectiveRate,
      estimatedAmount: estAmount,
      preferredDate: startAt,
      scheduledStart: startAt,
      scheduledEnd: endAt,
      confirmedBy: user?.name || user?.email || 'Booking Manager',
      equipmentList: allocRes.rows.filter((a) => a.resource_type === 'EQUIPMENT').map((a) => a.label),
      operatorList: allocRes.rows.filter((a) => a.resource_type === 'OPERATOR').map((a) => a.label),
      notes: notes || null,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  // Send detailed booking confirmation alert to farmer (WhatsApp + Farmer Portal IN_APP)
  const alertRes = await sendFarmerBookingConfirmedAlert(result, {
    req,
    createdById: user?.id || null,
  });

  await recordAuditLog({
    req,
    action: 'WHATSAPP_BOOKING_CONFIRMED',
    entityType: 'Booking',
    entityId: result.bookingId,
    afterData: {
      bookingCode: result.bookingCode,
      appliedRate: result.appliedRate,
      estimatedAmount: result.estimatedAmount,
      whatsappNotified: alertRes.whatsappNotified,
      farmerInAppNotified: alertRes.farmerInAppNotified,
    },
  }).catch(() => {});

  await sendNotification({
    req,
    data: {
      eventType: 'WHATSAPP_BOOKING_CONFIRMED',
      channel: 'IN_APP',
      language: 'en',
      recipientType: 'FLEET_MANAGER',
      recipientName: 'Fleet Manager',
      subject: `WhatsApp Booking Confirmed: ${result.bookingCode}`,
      message: `${result.confirmedBy} confirmed ${result.bookingCode} (${result.farmerName || result.phone}) for ${result.serviceName} on ${formatIstDate(result.preferredDate)}.`,
      triggerModule: 'WHATSAPP_BOT',
      sourceEntityType: 'Booking',
      sourceEntityId: result.bookingId,
    },
  }).catch(() => {});

  return {
    ...result,
    whatsappNotified: alertRes.whatsappNotified,
    farmerInAppNotified: alertRes.farmerInAppNotified,
  };
}

/**
 * Manually rejects/cancels a pending WhatsApp booking and notifies the farmer on WhatsApp.
 */
export async function rejectWhatsAppBooking({ inquiryId, reason = 'Slot unavailable', user, req }) {
  const client = await getPool().connect();
  let result;

  try {
    await client.query('BEGIN');

    const q = await client.query(
      `SELECT i.*, rs.name AS service_name,
              b.id AS existing_booking_id, b.code AS existing_booking_code,
              b.status::text AS existing_booking_status
       FROM inquiries i
       LEFT JOIN rental_services rs ON rs.id = i.requested_service_id
       LEFT JOIN bookings b ON b.id = i.converted_booking_id
       WHERE i.id = $1::uuid
       FOR UPDATE OF i`,
      [inquiryId]
    );

    if (q.rows.length === 0) {
      throw Errors.notFound('WhatsApp booking inquiry not found', 'INQUIRY_NOT_FOUND');
    }
    const row = q.rows[0];

    if (row.existing_booking_id) {
      await client.query(
        `UPDATE bookings
         SET status = 'CANCELLED'::"BookingStatus",
             cancellation_reason = $2,
             updated_at = NOW()
         WHERE id = $1::uuid`,
        [row.existing_booking_id, reason]
      );
      await client.query(
        `INSERT INTO booking_status_history (
           id, booking_id, from_status, to_status, changed_by_id, changed_by_name, reason, created_at
         ) VALUES ($1,$2,$3,'CANCELLED',$4,$5,$6,NOW())`,
        [
          crypto.randomUUID(),
          row.existing_booking_id,
          row.existing_booking_status || 'PENDING',
          user?.id || null,
          user?.name || 'Booking Manager',
          reason,
        ]
      );
    }

    await client.query(
      `UPDATE inquiries
       SET status = 'CLOSED'::"InquiryStatus",
           notes = COALESCE(notes, '') || E'\n' || $2,
           updated_at = NOW()
       WHERE id = $1::uuid`,
      [inquiryId, `Rejected by ${user?.name || 'Booking Manager'}: ${reason}`]
    );

    await client.query('COMMIT');

    result = {
      inquiryId: row.id,
      inquiryCode: row.code,
      bookingId: row.existing_booking_id || null,
      bookingCode: row.existing_booking_code || null,
      bookingStatus: 'CANCELLED',
      phone: row.phone,
      serviceName: row.service_name,
      reason,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  const prefs = await getFarmerWhatsAppPrefs(result.phone).catch(() => ({ language: 'en', replyToJid: null }));
  const waRes = await sendText(
    result.phone,
    [
      '❌ *Booking Request Not Confirmed — Dharti Agri Rentals*',
      result.bookingCode ? `Booking ID: ${result.bookingCode}` : `Inquiry Ref: ${result.inquiryCode}`,
      `Reason: ${reason}`,
      '',
      'Send "Hi" anytime to choose another date or equipment.',
    ].join('\n'),
    { replyToJid: prefs.replyToJid || undefined }
  ).catch(() => ({ ok: false }));

  await recordAuditLog({
    req,
    action: 'WHATSAPP_BOOKING_REJECTED',
    entityType: result.bookingId ? 'Booking' : 'Inquiry',
    entityId: result.bookingId || result.inquiryId,
    reason,
    afterData: { ...result, whatsappNotified: Boolean(waRes?.ok && !waRes?.dryRun) },
  }).catch(() => {});

  return {
    ...result,
    whatsappNotified: Boolean(waRes?.ok && !waRes?.dryRun),
  };
}
