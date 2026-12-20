import crypto from 'node:crypto';
import pg from 'pg';
import { env } from '../../config/env.js';
import { normalizeIndianPhone } from './exotel.service.js';
import { getPublicBaseUrl } from './twilioVoice.service.js';

let sessionPool;
function getPool() {
  if (!sessionPool) {
    sessionPool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 5 });
  }
  return sessionPool;
}

export async function closeVoiceSessionPool() {
  if (sessionPool) {
    await sessionPool.end().catch(() => {});
    sessionPool = undefined;
  }
}

export const VOICE_SCENARIOS = [
  'COLLECT_REQUIREMENTS',
  'BOOKING_CONFIRMED',
  'BOOKING_RESCHEDULED',
  'EQUIPMENT_DISPATCH',
  'BOOKING_REMINDER',
  'CALLBACK_REQUEST',
];

export function getTwilioVoiceConfigStatus(req) {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const voiceFrom = (process.env.TWILIO_VOICE_NUMBER || process.env.TWILIO_PHONE_NUMBER || '').trim();
  const baseUrl = getPublicBaseUrl(req);
  const customTwimlUrl = `${baseUrl}/api/webhooks/twilio/voice-ivr`;

  const missingVars = [];
  if (!sid) missingVars.push('TWILIO_ACCOUNT_SID');
  if (!token) missingVars.push('TWILIO_AUTH_TOKEN');
  if (!process.env.PUBLIC_BASE_URL?.trim()) missingVars.push('PUBLIC_BASE_URL');

  return {
    provider: 'TWILIO_VOICE',
    accountType: 'TRIAL',
    credentialsConfigured: Boolean(sid && token),
    voiceFromConfigured: voiceFrom || null,
    // Our verified live check showed incomingPhoneNumbers = [] on this trial account
    directApiOutboundSupported: false,
    directApiNote:
      'Twilio free trial account has no purchased Twilio phone number; use Console-Assisted custom TwiML calling.',
    initiationMode: 'CONSOLE_ASSISTED',
    customTwimlUrl,
    diagnosticUrl: `${baseUrl}/api/webhooks/twilio/voice-test`,
    webhookPaths: {
      entry: '/api/webhooks/twilio/voice-ivr',
      language: '/api/webhooks/twilio/voice-ivr/language',
      menu: '/api/webhooks/twilio/voice-ivr/menu',
      date: '/api/webhooks/twilio/voice-ivr/date',
      quantity: '/api/webhooks/twilio/voice-ivr/quantity',
      unit: '/api/webhooks/twilio/voice-ivr/unit',
      confirm: '/api/webhooks/twilio/voice-ivr/confirm',
    },
    missingVars,
  };
}

export async function listVoiceInquiries({ limit = 50 } = {}) {
  const pool = getPool();
  const safeLimit = Math.min(Math.max(parseInt(String(limit), 10) || 50, 1), 200);
  const { rows } = await pool.query(
    `SELECT i.id, i.code, i.source, i.status, i.lifecycle_stage, i.phone, i.caller_name,
            i.farmer_id, i.village_id, i.field_id, i.farmer_group_id, i.district, i.requested_service_id,
            i.preferred_date_start, i.preferred_date_end,
            i.estimated_quantity, i.measurement_unit, i.duration_value, i.duration_unit,
            i.detected_language, i.external_call_id, i.extracted_data, i.missing_fields,
            i.notes, i.ai_processing_status, i.is_read, i.reviewed_at, i.rejection_reason,
            i.archived_at, i.converted_booking_id, i.received_at, i.created_at,
            f.code AS farmer_code, f.full_name AS farmer_name,
            v.name AS village_name,
            fg.name AS group_name,
            rs.code AS service_code, rs.name AS service_name,
            cl.call_status, cl.duration_seconds,
            (SELECT COUNT(*)::int FROM inquiry_follow_ups fu WHERE fu.inquiry_id = i.id) AS follow_up_count
     FROM inquiries i
     LEFT JOIN farmers f ON f.id = i.farmer_id
     LEFT JOIN villages v ON v.id = i.village_id
     LEFT JOIN farmer_groups fg ON fg.id = i.farmer_group_id
     LEFT JOIN rental_services rs ON rs.id = i.requested_service_id
     LEFT JOIN call_logs cl ON cl.call_sid = i.external_call_id
     WHERE i.provider = 'TWILIO_VOICE'
     ORDER BY i.created_at DESC
     LIMIT $1`,
    [safeLimit]
  );
  return rows;
}

export async function listVoiceSessions({ limit = 30 } = {}) {
  const pool = getPool();
  const safeLimit = Math.min(Math.max(parseInt(String(limit), 10) || 30, 1), 100);
  const { rows } = await pool.query(
    `SELECT s.id, s.call_sid, s.scenario, s.farmer_id, s.farmer_group_id, s.field_count, s.booking_id,
            s.target_phone_e164, s.preferred_language, s.status, s.current_stage,
            s.selected_service_digit, s.selected_date_opt, s.confirmation_status,
            s.auth_method, s.verified_call_status, s.call_duration_seconds,
            s.initiation_mode, s.consent_confirmed, s.inquiry_id,
            s.error_message, s.expires_at, s.consumed_at, s.created_at,
            f.code AS farmer_code, f.full_name AS farmer_name,
            i.code AS inquiry_code
     FROM twilio_voice_sessions s
     LEFT JOIN farmers f ON f.id = s.farmer_id
     LEFT JOIN inquiries i ON i.id = s.inquiry_id
     ORDER BY s.created_at DESC
     LIMIT $1`,
    [safeLimit]
  );
  return rows;
}

export async function createManagerVoiceSession({
  farmerId = null,
  bookingId = null,
  targetPhone,
  preferredLanguage = 'hi',
  scenario = 'COLLECT_REQUIREMENTS',
  consentConfirmed = false,
  user = null,
  req = null,
}) {
  if (!consentConfirmed) {
    const err = new Error('Explicit farmer consent confirmation is required before preparing an outbound call.');
    err.statusCode = 400;
    err.code = 'CONSENT_REQUIRED';
    throw err;
  }

  const normalizedScenario = String(scenario || 'COLLECT_REQUIREMENTS').toUpperCase();
  if (!VOICE_SCENARIOS.includes(normalizedScenario)) {
    const err = new Error(`Invalid scenario. Allowed: ${VOICE_SCENARIOS.join(', ')}`);
    err.statusCode = 400;
    err.code = 'INVALID_SCENARIO';
    throw err;
  }

  const phone = normalizeIndianPhone(targetPhone);
  if (!phone.normalized10 || phone.normalized10.length !== 10) {
    const err = new Error('Valid 10-digit Indian mobile number is required.');
    err.statusCode = 400;
    err.code = 'INVALID_PHONE';
    throw err;
  }

  const pool = getPool();

  // Never allow communicating BOOKING_CONFIRMED unless the real booking in DB is confirmed/allocated
  if (normalizedScenario === 'BOOKING_CONFIRMED') {
    if (!bookingId) {
      const err = new Error('bookingId is required for BOOKING_CONFIRMED voice notification.');
      err.statusCode = 400;
      err.code = 'BOOKING_ID_REQUIRED';
      throw err;
    }
    const bRes = await pool.query(`SELECT id, status, code FROM bookings WHERE id = $1::uuid LIMIT 1`, [bookingId]);
    if (!bRes.rows.length || !['CONFIRMED', 'ALLOCATED', 'IN_PROGRESS'].includes(String(bRes.rows[0].status))) {
      const err = new Error('Cannot announce booking confirmation: booking is not confirmed in database.');
      err.statusCode = 400;
      err.code = 'BOOKING_NOT_CONFIRMED';
      throw err;
    }
  }

  const id = crypto.randomUUID();
  const rawToken = crypto.randomBytes(24).toString('base64url');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30-min short-lived session

  let resolvedFarmerId = farmerId || null;
  if (!resolvedFarmerId) {
    const fRes = await pool.query(
      `SELECT id FROM farmers
       WHERE is_active = true
         AND (
           RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $1
           OR RIGHT(REGEXP_REPLACE(COALESCE(alternate_phone, ''), '\\D', '', 'g'), 10) = $1
         )
       LIMIT 1`,
      [phone.normalized10]
    );
    resolvedFarmerId = fRes.rows[0]?.id || null;
  }

  const { rows } = await pool.query(
    `INSERT INTO twilio_voice_sessions (
      id, token_hash, scenario, farmer_id, booking_id,
      target_phone_e164, target_phone_normalized, preferred_language,
      status, initiation_mode, consent_confirmed, consent_at,
      created_by_user_id, expires_at, created_at, updated_at
    ) VALUES (
      $1::uuid, $2, $3, $4::uuid, $5::uuid,
      $6, $7, $8,
      'AWAITING_CONSOLE_CALL', 'CONSOLE_ASSISTED', true, NOW(),
      $9, $10::timestamptz, NOW(), NOW()
    )
    RETURNING id, scenario, farmer_id, target_phone_e164, preferred_language, status, initiation_mode, expires_at`,
    [
      id,
      tokenHash,
      normalizedScenario,
      resolvedFarmerId,
      bookingId || null,
      phone.e164,
      phone.normalized10,
      preferredLanguage === 'en' ? 'en' : 'hi',
      user?.id || null,
      expiresAt,
    ]
  );

  const baseUrl = getPublicBaseUrl(req);
  return {
    session: rows[0],
    customTwimlUrl: `${baseUrl}/api/webhooks/twilio/voice-ivr`,
    initiationMode: 'CONSOLE_ASSISTED',
    note: 'Session authorized for console-assisted calling. No outbound API call was placed automatically because this Twilio trial account has no purchased phone number.',
  };
}

export async function reviewVoiceInquiry(id, { action, rejectionReason = null }, user = null) {
  const pool = getPool();
  const normalized = String(action || '').toUpperCase();

  if (normalized === 'MARK_REVIEWED') {
    const { rows } = await pool.query(
      `UPDATE inquiries
       SET is_read = true, reviewed_at = NOW(), reviewed_by_user_id = $2, updated_at = NOW()
       WHERE id = $1::uuid
       RETURNING *`,
      [id, user?.id || null]
    );
    if (!rows.length) {
      const err = new Error('Voice inquiry not found');
      err.statusCode = 404;
      throw err;
    }
    return rows[0];
  }

  if (normalized === 'REJECT') {
    const { rows } = await pool.query(
      `UPDATE inquiries
       SET status = 'LOST'::"InquiryStatus",
           lifecycle_stage = 'REJECTED',
           rejection_reason = $2,
           reviewed_at = NOW(),
           reviewed_by_user_id = $3,
           updated_at = NOW()
       WHERE id = $1::uuid
       RETURNING *`,
      [id, rejectionReason || 'Rejected by Booking Manager', user?.id || null]
    );
    if (!rows.length) {
      const err = new Error('Voice inquiry not found');
      err.statusCode = 404;
      throw err;
    }
    return rows[0];
  }

  if (normalized === 'ARCHIVE') {
    const { rows } = await pool.query(
      `UPDATE inquiries
       SET status = 'CLOSED'::"InquiryStatus",
           lifecycle_stage = 'ARCHIVED',
           archived_at = NOW(),
           reviewed_at = NOW(),
           reviewed_by_user_id = $2,
           updated_at = NOW()
       WHERE id = $1::uuid
       RETURNING *`,
      [id, user?.id || null]
    );
    if (!rows.length) {
      const err = new Error('Voice inquiry not found');
      err.statusCode = 404;
      throw err;
    }
    return rows[0];
  }

  const err = new Error('Invalid action. Allowed: MARK_REVIEWED, REJECT, ARCHIVE');
  err.statusCode = 400;
  throw err;
}

/**
 * Generates an honest Hindi/English spoken script preview for a manager-authorized voice session,
 * reading live confirmed booking details from PostgreSQL when bookingId is linked.
 */
export async function getSessionTwimlPreview(sessionId) {
  const pool = getPool();
  const sRes = await pool.query(
    `SELECT s.*, f.full_name AS farmer_name, b.code AS booking_code, b.status AS booking_status,
            b.requested_start, rs.name AS service_name
     FROM twilio_voice_sessions s
     LEFT JOIN farmers f ON f.id = s.farmer_id
     LEFT JOIN bookings b ON b.id = s.booking_id
     LEFT JOIN rental_services rs ON rs.id = b.service_id
     WHERE s.id = $1::uuid LIMIT 1`,
    [sessionId]
  );
  if (!sRes.rows.length) {
    const err = new Error('Voice session not found');
    err.statusCode = 404;
    throw err;
  }
  const s = sRes.rows[0];
  const lang = s.preferred_language === 'en' ? 'en' : 'hi';
  const name = s.farmer_name || (lang === 'hi' ? 'किसान भाई' : 'Farmer');
  const svc = s.service_name || (lang === 'hi' ? 'कृषि उपकरण' : 'agricultural equipment');
  const bCode = s.booking_code || '';

  const scripts = {
    COLLECT_REQUIREMENTS: {
      hi: 'नमस्ते, कृषि सेतु में आपका स्वागत है। हिंदी के लिए 1 दबाएं। For English, press 2.',
      en: 'Welcome to KrishiSetu. Press 1 for Hindi. Press 2 for English.',
    },
    BOOKING_CONFIRMED: {
      hi: `नमस्ते ${name}, आपकी ${svc} बुकिंग (${bCode}) की पुष्टि हो चुकी है। कृषि सेतु चुनने के लिए धन्यवाद।`,
      en: `Hello ${name}, your ${svc} booking (${bCode}) is confirmed. Thank you for choosing KrishiSetu.`,
    },
    BOOKING_RESCHEDULED: {
      hi: `नमस्ते ${name}, आपकी बुकिंग (${bCode}) का समय बदला गया है। कृपया नया समय जांचने के लिए हमारे मैनेजर से संपर्क करें।`,
      en: `Hello ${name}, your booking (${bCode}) has been rescheduled. Please contact our manager for the updated schedule.`,
    },
    EQUIPMENT_DISPATCH: {
      hi: `नमस्ते ${name}, आपकी ${svc} मशीन (${bCode}) आपके खेत के लिए निकल चुकी है।`,
      en: `Hello ${name}, your ${svc} equipment (${bCode}) has been dispatched to your field.`,
    },
    BOOKING_REMINDER: {
      hi: `नमस्ते ${name}, आपकी आगामी ${svc} बुकिंग (${bCode}) की याद दिलाने के लिए यह कॉल है।`,
      en: `Hello ${name}, this is a reminder for your upcoming ${svc} booking (${bCode}).`,
    },
    CALLBACK_REQUEST: {
      hi: `नमस्ते ${name}, कृपया अपनी बुकिंग जानकारी के लिए हमारे बुकिंग मैनेजर से संपर्क करें।`,
      en: `Hello ${name}, please speak with our booking manager regarding your booking inquiry.`,
    },
  };

  if (s.scenario === 'BOOKING_CONFIRMED' && !['CONFIRMED', 'ALLOCATED', 'IN_PROGRESS'].includes(String(s.booking_status || ''))) {
    const err = new Error('Booking is not confirmed in database; cannot generate confirmation message.');
    err.statusCode = 400;
    err.code = 'BOOKING_NOT_CONFIRMED';
    throw err;
  }

  return {
    sessionId: s.id,
    scenario: s.scenario,
    language: lang,
    bookingCode: bCode || null,
    bookingStatus: s.booking_status || null,
    messageText: (scripts[s.scenario] || scripts.COLLECT_REQUIREMENTS)[lang],
  };
}
