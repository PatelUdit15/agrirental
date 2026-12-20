import crypto from 'node:crypto';
import pg from 'pg';
import { env } from '../../config/env.js';

const { Pool } = pg;

let pool;
function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 15000,
    });
  }
  return pool;
}

const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_PROCESSED_IDS = 30;

function last10Digits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function normalizeDisplayPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.startsWith('91') && digits.length === 12) return `+${digits}`;
  return digits ? `+${digits}` : '';
}

function round4(n) {
  return Math.round(Number(n || 0) * 10000) / 10000;
}

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

export async function getTableStatus() {
  const targets = [
    'whatsapp_sessions',
    'farmers',
    'villages',
    'unit_conversions',
    'rental_services',
    'inquiries',
    'bookings',
  ];
  const res = await getPool().query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [targets]
  );
  const present = new Set(res.rows.map((r) => r.table_name));
  return Object.fromEntries(targets.map((t) => [t, present.has(t)]));
}

export async function getSession(rawPhone) {
  const phone = String(rawPhone || '').replace(/\D/g, '');
  const res = await getPool().query(
    `SELECT phone, language, step, draft, last_message_id, processed_message_ids, updated_at
     FROM whatsapp_sessions WHERE phone = $1`,
    [phone]
  );
  if (res.rows.length === 0) {
    return {
      phone,
      language: 'en',
      step: 'IDLE',
      draft: {},
      lastMessageId: null,
      processedMessageIds: [],
      isExpired: false,
    };
  }
  const row = res.rows[0];
  const updatedMs = new Date(row.updated_at).getTime();
  const isExpired = Date.now() - updatedMs > SESSION_TTL_MS && row.step !== 'IDLE';
  return {
    phone: row.phone,
    language: row.language || 'en',
    step: isExpired ? 'IDLE' : row.step || 'IDLE',
    draft: isExpired ? {} : row.draft || {},
    lastMessageId: row.last_message_id || null,
    processedMessageIds: Array.isArray(row.processed_message_ids)
      ? row.processed_message_ids
      : [],
    isExpired,
  };
}

/**
 * Checks whether a messageId was already handled, and atomically records it.
 * Returns `true` if duplicate and should be ignored.
 */
export async function claimMessageId(rawPhone, messageId) {
  if (!messageId) return false;
  const phone = String(rawPhone || '').replace(/\D/g, '');
  const session = await getSession(phone);
  if (session.processedMessageIds.includes(messageId)) {
    return true;
  }
  const nextIds = [...session.processedMessageIds, messageId].slice(-MAX_PROCESSED_IDS);
  await getPool().query(
    `INSERT INTO whatsapp_sessions (phone, language, step, draft, last_message_id, processed_message_ids, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb, NOW())
     ON CONFLICT (phone) DO UPDATE SET
       last_message_id = EXCLUDED.last_message_id,
       processed_message_ids = EXCLUDED.processed_message_ids,
       updated_at = NOW()`,
    [
      phone,
      session.language,
      session.step,
      JSON.stringify(session.draft || {}),
      messageId,
      JSON.stringify(nextIds),
    ]
  );
  return false;
}

export async function saveSession(rawPhone, { language, step, draft, lastMessageId }) {
  const phone = String(rawPhone || '').replace(/\D/g, '');
  await getPool().query(
    `INSERT INTO whatsapp_sessions (phone, language, step, draft, last_message_id, updated_at)
     VALUES ($1, $2, $3, $4::jsonb, $5, NOW())
     ON CONFLICT (phone) DO UPDATE SET
       language = COALESCE(EXCLUDED.language, whatsapp_sessions.language),
       step = EXCLUDED.step,
       draft = EXCLUDED.draft,
       last_message_id = COALESCE(EXCLUDED.last_message_id, whatsapp_sessions.last_message_id),
       updated_at = NOW()`,
    [phone, language || 'en', step || 'IDLE', JSON.stringify(draft || {}), lastMessageId || null]
  );
}

export async function findFarmerByPhone(rawPhone) {
  const tail = last10Digits(rawPhone);
  if (!tail || tail.length < 7) return null;
  const res = await getPool().query(
    `SELECT f.id, f.code, f.full_name, f.phone, f.village_id, f.primary_crop,
            v.name AS village_name, v.district AS village_district
     FROM farmers f
     LEFT JOIN villages v ON v.id = f.village_id
     WHERE f.is_active = true
       AND RIGHT(REGEXP_REPLACE(f.phone, '[^0-9]', '', 'g'), 10) = $1
     LIMIT 1`,
    [tail]
  );
  return res.rows[0] || null;
}

export async function listActiveServices() {
  const res = await getPool().query(
    `SELECT id, code, name, billing_unit, standard_rate, includes_operator, includes_fuel,
            productivity_per_hour, default_setup_minutes, is_rate_configured
     FROM rental_services
     WHERE is_active = true
     ORDER BY is_rate_configured DESC, name ASC
     LIMIT 10`
  );
  return res.rows;
}

export async function listActiveVillages(limit = 10) {
  const res = await getPool().query(
    `SELECT id, code, name, district
     FROM villages
     WHERE is_active = true
     ORDER BY name ASC
     LIMIT $1`,
    [limit]
  );
  return res.rows;
}

export async function findVillageByText(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return null;
  const res = await getPool().query(
    `SELECT id, code, name, district
     FROM villages
     WHERE is_active = true
       AND (LOWER(name) = LOWER($1) OR LOWER(name) LIKE '%' || LOWER($1) || '%' OR LOWER(code) = LOWER($1))
     ORDER BY CASE WHEN LOWER(name) = LOWER($1) THEN 0 ELSE 1 END, name ASC
     LIMIT 1`,
    [cleaned]
  );
  return res.rows[0] || null;
}

export async function getConversionFactor(district, unit) {
  const upperUnit = String(unit || 'ACRE').toUpperCase();
  if (upperUnit === 'ACRE') return { factor: 1, district: district || 'Standard', unit: 'ACRE' };

  const targetDistrict = String(district || 'Indore').trim();
  const res = await getPool().query(
    `SELECT district, unit, to_acre_factor
     FROM unit_conversions
     WHERE is_active = true AND unit = $2::"LandUnit"
       AND (LOWER(district) = LOWER($1) OR LOWER(district) = 'indore')
     ORDER BY CASE WHEN LOWER(district) = LOWER($1) THEN 0 ELSE 1 END
     LIMIT 1`,
    [targetDistrict, upperUnit]
  );
  if (res.rows.length > 0) {
    return {
      factor: Number(res.rows[0].to_acre_factor),
      district: res.rows[0].district,
      unit: res.rows[0].unit,
    };
  }
  return { factor: null, district: targetDistrict, unit: upperUnit };
}

function generateInquiryCode() {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `INQ-WA-${datePart}-${rand}`;
}

function generateBookingCode() {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `BK-WA-${datePart}-${rand}`;
}

function toLandUnit(rawUnit) {
  const u = String(rawUnit || 'ACRE').toUpperCase();
  if (['ACRE', 'BIGHA', 'HECTARE', 'SQUARE_METER'].includes(u)) return u;
  return 'ACRE';
}

/**
 * Ensures a farmer and field exist inside a transaction client (reuses existing records by phone).
 */
export async function ensureFarmerAndField(
  client,
  {
    phone,
    callerName,
    farmerId = null,
    villageId = null,
    cropType = null,
    originalAreaValue = null,
    originalAreaUnit = 'ACRE',
    conversionFactor = 1,
    standardizedAcres = null,
  }
) {
  const storedPhone = normalizeDisplayPhone(phone);
  const tail = last10Digits(phone);

  // 1. Resolve village fallback if missing
  let resolvedVillageId = villageId;
  if (!resolvedVillageId) {
    const vRes = await client.query(
      `SELECT id FROM villages WHERE is_active = true ORDER BY name ASC LIMIT 1`
    );
    resolvedVillageId = vRes.rows[0]?.id || null;
  }
  if (!resolvedVillageId) {
    throw new Error('No active village available to create farmer profile');
  }

  // 2. Resolve or create Farmer
  let resolvedFarmerId = farmerId;
  if (!resolvedFarmerId && tail.length >= 7) {
    const fFind = await client.query(
      `SELECT id, village_id FROM farmers
       WHERE RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = $1
       LIMIT 1`,
      [tail]
    );
    if (fFind.rows.length > 0) {
      resolvedFarmerId = fFind.rows[0].id;
      if (!villageId && fFind.rows[0].village_id) {
        resolvedVillageId = fFind.rows[0].village_id;
      }
    }
  }

  if (!resolvedFarmerId) {
    const fCode = `FRM-WA-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const fIns = await client.query(
      `INSERT INTO farmers (
         id, code, full_name, phone, village_id, primary_crop,
         communication_preference, notes, is_active, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6,
         'WHATSAPP'::"CommunicationPreference", 'Auto-created from WhatsApp booking request',
         true, NOW(), NOW()
       )
       RETURNING id`,
      [
        crypto.randomUUID(),
        fCode,
        callerName || 'WhatsApp Farmer',
        storedPhone || `+91${tail}`,
        resolvedVillageId,
        cropType || null,
      ]
    );
    resolvedFarmerId = fIns.rows[0].id;
  }

  // 3. Resolve or create Field
  const fldFind = await client.query(
    `SELECT id FROM fields WHERE farmer_id = $1 AND is_active = true ORDER BY created_at ASC LIMIT 1`,
    [resolvedFarmerId]
  );
  let resolvedFieldId = fldFind.rows[0]?.id || null;

  if (!resolvedFieldId) {
    const safeUnit = toLandUnit(originalAreaUnit);
    const stdAcres = round4(standardizedAcres ?? originalAreaValue ?? 1) || 1;
    const origVal = round4(originalAreaValue ?? stdAcres) || stdAcres;
    const factor = Number(conversionFactor) > 0 ? Number(conversionFactor) : 1;
    const fldCode = `FLD-WA-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

    const fldIns = await client.query(
      `INSERT INTO fields (
         id, code, name, farmer_id, village_id,
         original_area, original_unit, conversion_factor, standardized_acres,
         crop_type, access_instructions, is_active, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6, $7::"LandUnit", $8, $9,
         $10, 'Captured via WhatsApp chatbot — confirm boundary on arrival',
         true, NOW(), NOW()
       )
       RETURNING id`,
      [
        crypto.randomUUID(),
        fldCode,
        `${callerName || 'Farmer'} Field`,
        resolvedFarmerId,
        resolvedVillageId,
        origVal,
        safeUnit,
        factor,
        stdAcres,
        cropType || null,
      ]
    );
    resolvedFieldId = fldIns.rows[0].id;
  }

  return { farmerId: resolvedFarmerId, fieldId: resolvedFieldId, villageId: resolvedVillageId, storedPhone };
}

export function estimateBookingDurationMins(service, quantity) {
  const qty = Number(quantity || 1);
  if (service?.billing_unit === 'PER_HOUR') {
    return Math.max(30, Math.ceil(Math.max(0.5, qty) * 60));
  }
  if (service?.billing_unit === 'PER_DAY') {
    return Math.max(1, qty) * 24 * 60;
  }
  const prod = Math.max(0.25, Number(service?.productivity_per_hour || 1.25));
  return Math.max(30, Math.ceil((qty / prod) * 60));
}

/**
 * Atomically creates:
 * 1) Farmer & Field (reused if already registered)
 * 2) Pending Booking (`status = 'PENDING'`, `booking_type = 'INQUIRY'`)
 * 3) Rate snapshot (ONLY when service rate is configured — never invents Straw Reaper rate)
 * 4) `booking_status_history` entry (`null -> PENDING`)
 * 5) Linked `inquiries` row (`converted_booking_id = booking.id`, `status = 'NEW'`)
 */
export async function createWhatsAppPendingBookingAndInquiry({
  phone,
  source = 'WHATSAPP_TEXT',
  callerName,
  farmerId = null,
  villageId = null,
  serviceId = null,
  cropType = null,
  preferredDateStart = null,
  estimatedQuantity = 1,
  originalAreaValue = null,
  originalAreaUnit = 'ACRE',
  conversionFactor = 1,
  standardizedAcres = null,
  voiceNoteReference = null,
  notes = null,
  idempotencyKey = null,
}) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');

    // Load service for accurate duration & rate snapshot
    let service = null;
    if (serviceId) {
      const sRes = await client.query(
        `SELECT id, code, name, billing_unit::text AS billing_unit, standard_rate,
                includes_operator, includes_fuel, productivity_per_hour,
                default_setup_minutes, is_rate_configured
         FROM rental_services WHERE id = $1::uuid LIMIT 1`,
        [serviceId]
      );
      service = sRes.rows[0] || null;
    }

    const resolved = await ensureFarmerAndField(client, {
      phone,
      callerName,
      farmerId,
      villageId,
      cropType,
      originalAreaValue,
      originalAreaUnit,
      conversionFactor,
      standardizedAcres,
    });

    let booking = null;
    if (service) {
      const bookingId = crypto.randomUUID();
      const bookingCode = generateBookingCode();
      const qty = Math.max(0.01, Number(estimatedQuantity || 1));
      const durationMins = estimateBookingDurationMins(service, qty);
      const startAt = preferredDateStart ? new Date(preferredDateStart) : new Date();
      const endAt = new Date(startAt.getTime() + durationMins * 60 * 1000);
      const setupMins = Number(service.default_setup_minutes || 15);

      const bIns = await client.query(
        `INSERT INTO bookings (
           id, code, booking_type, status, farmer_id, field_id, service_id,
           estimated_quantity, estimated_duration_mins, setup_minutes,
           requested_start, requested_end, original_request_at,
           crop_type, urgency, booking_stage, is_draft, notes,
           idempotency_key, created_by_user_id, created_at, updated_at
         ) VALUES (
           $1, $2, 'INQUIRY'::"BookingType", 'PENDING'::"BookingStatus", $3, $4, $5,
           $6, $7, $8,
           $9, $10, NOW(),
           $11, 'NORMAL', 'PENDING_ALLOCATION', false, $12,
           $13, 'WHATSAPP_BOT', NOW(), NOW()
         )
         RETURNING id, code, status::text AS status, estimated_quantity, requested_start, requested_end`,
        [
          bookingId,
          bookingCode,
          resolved.farmerId,
          resolved.fieldId,
          service.id,
          qty,
          durationMins,
          setupMins,
          startAt,
          endAt,
          cropType || null,
          notes || 'Pending booking from WhatsApp chatbot',
          idempotencyKey || `wa-${crypto.randomUUID()}`,
        ]
      );
      booking = bIns.rows[0];

      // Capture rate snapshot ONLY if configured (never invent Straw Reaper rate)
      if (service.is_rate_configured && service.standard_rate != null) {
        const rate = Number(service.standard_rate);
        const estAmount = round2(rate * qty);
        await client.query(
          `INSERT INTO booking_rate_snapshots (
             id, booking_id, service_id, billing_unit, applied_rate,
             rate_source, includes_operator, includes_fuel, estimated_amount, captured_at
           ) VALUES ($1,$2,$3,$4::"service_billing_unit",$5,'STANDARD',$6,$7,$8,NOW())`,
          [
            crypto.randomUUID(),
            booking.id,
            service.id,
            service.billing_unit,
            rate,
            Boolean(service.includes_operator),
            Boolean(service.includes_fuel),
            estAmount,
          ]
        );
      }

      // Record booking status history
      await client.query(
        `INSERT INTO booking_status_history (
           id, booking_id, from_status, to_status, from_stage, to_stage,
           changed_by_id, changed_by_name, reason, metadata, created_at
         ) VALUES ($1,$2,NULL,'PENDING',NULL,'PENDING_ALLOCATION','WHATSAPP_BOT','WhatsApp Chatbot','Booking submitted via WhatsApp — awaiting manual confirmation by Booking Manager',$3::jsonb,NOW())`,
        [
          crypto.randomUUID(),
          booking.id,
          JSON.stringify({ source, phone: resolved.storedPhone }),
        ]
      );
    }

    const inquiryId = crypto.randomUUID();
    const inquiryCode = generateInquiryCode();
    const iIns = await client.query(
      `INSERT INTO inquiries (
         id, code, source, status, phone, caller_name, received_at,
         farmer_id, village_id, field_id, requested_service_id, crop_type,
         preferred_date_start, estimated_quantity, voice_note_reference,
         converted_booking_id, notes, created_at, updated_at
       ) VALUES (
         $1, $2, $3::"InquirySource", 'NEW'::"InquiryStatus", $4, $5, NOW(),
         $6, $7, $8, $9, $10,
         $11, $12, $13,
         $14, $15, NOW(), NOW()
       )
       RETURNING id, code, source, status, phone, caller_name, crop_type,
                 preferred_date_start, estimated_quantity, voice_note_reference,
                 converted_booking_id, notes, received_at`,
      [
        inquiryId,
        inquiryCode,
        source,
        resolved.storedPhone,
        callerName || null,
        resolved.farmerId,
        resolved.villageId,
        resolved.fieldId,
        service?.id || serviceId || null,
        cropType || null,
        preferredDateStart ? new Date(preferredDateStart) : null,
        estimatedQuantity != null ? Number(estimatedQuantity) : null,
        voiceNoteReference || null,
        booking?.id || null,
        notes || null,
      ]
    );

    await client.query('COMMIT');
    return { inquiry: iIns.rows[0], booking };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function getLatestInquiryByPhone(rawPhone) {
  const tail = last10Digits(rawPhone);
  if (!tail || tail.length < 7) return null;
  const res = await getPool().query(
    `SELECT i.code, i.source, i.status, i.caller_name, i.crop_type,
            i.estimated_quantity, i.preferred_date_start, i.received_at,
            rs.name AS service_name, v.name AS village_name,
            b.code AS booking_code, b.status::text AS booking_status
     FROM inquiries i
     LEFT JOIN rental_services rs ON rs.id = i.requested_service_id
     LEFT JOIN villages v ON v.id = i.village_id
     LEFT JOIN bookings b ON b.id = i.converted_booking_id
     WHERE RIGHT(REGEXP_REPLACE(i.phone, '[^0-9]', '', 'g'), 10) = $1
     ORDER BY i.received_at DESC
     LIMIT 1`,
    [tail]
  );
  return res.rows[0] || null;
}

export async function getFarmerWhatsAppPrefs(rawPhone) {
  const tail = last10Digits(rawPhone);
  if (!tail || tail.length < 7) {
    return { language: 'en', replyToJid: null };
  }
  const res = await getPool().query(
    `SELECT language, draft->>'_replyToJid' AS reply_to_jid
     FROM whatsapp_sessions
     WHERE RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = $1
     ORDER BY updated_at DESC
     LIMIT 1`,
    [tail]
  );
  return {
    language: res.rows[0]?.language || 'en',
    replyToJid: res.rows[0]?.reply_to_jid || null,
  };
}

export { getPool };
