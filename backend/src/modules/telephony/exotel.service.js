import crypto from 'node:crypto';
import pg from 'pg';
import { env } from '../../config/env.js';
import { prisma } from '../../config/db.js';
import { generateBusinessCode } from '../../shared/codeGen.js';

let telephonyPool;
function getPool() {
  if (!telephonyPool) {
    telephonyPool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 5 });
  }
  return telephonyPool;
}

export async function closeTelephonyPool() {
  if (telephonyPool) {
    await telephonyPool.end().catch(() => {});
    telephonyPool = undefined;
  }
}

/**
 * Normalizes Indian phone numbers (e.g., "+91 98260-11001", "09826011001", "919826011001")
 * into canonical 10-digit mobile and E.164 "+91XXXXXXXXXX".
 */
export function normalizeIndianPhone(raw) {
  const input = String(raw || '').trim();
  const digits = input.replace(/\D/g, '');
  let normalized10 = digits;
  if (digits.length > 10 && digits.startsWith('91')) {
    normalized10 = digits.slice(-10);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    normalized10 = digits.slice(1);
  } else if (digits.length > 10) {
    normalized10 = digits.slice(-10);
  }
  const e164 = normalized10.length === 10 ? `+91${normalized10}` : input || 'UNKNOWN';
  return { raw: input || null, normalized10: normalized10 || 'UNKNOWN', e164 };
}

export function getExotelConfigStatus() {
  const required = [
    'EXOTEL_ACCOUNT_SID',
    'EXOTEL_API_KEY',
    'EXOTEL_API_TOKEN',
    'EXOTEL_PHONE_NUMBER',
    'EXOTEL_API_HOST',
    'PUBLIC_BASE_URL',
    'BOOKING_MANAGER_PHONE',
  ];
  const missingVars = required.filter((k) => !process.env[k] || !String(process.env[k]).trim());
  const webhookAuthConfigured = Boolean(
    process.env.EXOTEL_WEBHOOK_TOKEN?.trim() ||
      (process.env.EXOTEL_WEBHOOK_USER?.trim() && process.env.EXOTEL_WEBHOOK_PASS?.trim())
  );
  const provider = (process.env.VOICE_PROVIDER || 'exotel').toLowerCase();
  const isConfigured = missingVars.length === 0;

  return {
    provider,
    isConfigured,
    mode: isConfigured ? 'LIVE' : 'SIMULATED_READY',
    webhookAuthConfigured,
    webhookAuthMode: process.env.EXOTEL_WEBHOOK_TOKEN?.trim()
      ? 'TOKEN'
      : process.env.EXOTEL_WEBHOOK_USER?.trim() && process.env.EXOTEL_WEBHOOK_PASS?.trim()
      ? 'BASIC_AUTH'
      : process.env.EXOTEL_ALLOW_DEV_UNSIGNED === 'true'
      ? 'LOCAL_DEV_OPT_IN'
      : 'DISABLED_FAIL_CLOSED',
    publicBaseUrl: process.env.PUBLIC_BASE_URL?.trim() || null,
    exotelPhoneNumber: process.env.EXOTEL_PHONE_NUMBER?.trim() || null,
    webhookPaths: {
      voice: '/api/webhooks/exotel/voice',
      callStatus: '/api/webhooks/exotel/call-status',
    },
    supportedMethods: ['GET', 'POST'],
    realtimeTransport: 'POLLING_REFRESH (Socket.IO not installed in base stack)',
    missingVars,
  };
}

function timingSafeMatch(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies Exotel Passthru webhook auth using either:
 *  - EXOTEL_WEBHOOK_TOKEN (query `?token=...` OR header `x-exotel-webhook-token` / `x-webhook-token`)
 *  - HTTP Basic Auth (`EXOTEL_WEBHOOK_USER` + `EXOTEL_WEBHOOK_PASS`)
 * In non-production dev when neither is configured, allows request with explicit warning.
 */
export function verifyExotelWebhookAuth(req, res, next) {
  const configuredToken = process.env.EXOTEL_WEBHOOK_TOKEN?.trim();
  const basicUser = process.env.EXOTEL_WEBHOOK_USER?.trim();
  const basicPass = process.env.EXOTEL_WEBHOOK_PASS?.trim();

  if (configuredToken) {
    const provided =
      req.query?.token ||
      req.headers['x-exotel-webhook-token'] ||
      req.headers['x-webhook-token'] ||
      req.body?.token;
    if (!provided || !timingSafeMatch(provided, configuredToken)) {
      return res.status(401).json({
        success: false,
        code: 'WEBHOOK_UNAUTHORIZED',
        message: 'Invalid or missing Exotel webhook token',
      });
    }
    return next();
  }

  if (basicUser && basicPass) {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Basic ')) {
      return res.status(401).json({
        success: false,
        code: 'WEBHOOK_UNAUTHORIZED',
        message: 'Basic authentication required for Exotel webhook',
      });
    }
    const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
    const sepIdx = decoded.indexOf(':');
    const u = sepIdx >= 0 ? decoded.slice(0, sepIdx) : '';
    const p = sepIdx >= 0 ? decoded.slice(sepIdx + 1) : '';
    if (!timingSafeMatch(u, basicUser) || !timingSafeMatch(p, basicPass)) {
      return res.status(401).json({
        success: false,
        code: 'WEBHOOK_UNAUTHORIZED',
        message: 'Invalid Basic authentication credentials',
      });
    }
    return next();
  }

  // Fail closed by default so public tunnels (e.g. ngrok) can NEVER mutate DB records without auth.
  // Allow unsigned requests ONLY when explicitly opted in for direct localhost dev (no proxy headers).
  const allowLocalDev =
    env.NODE_ENV !== 'production' && process.env.EXOTEL_ALLOW_DEV_UNSIGNED === 'true';
  const remoteAddr = String(req.socket?.remoteAddress || '');
  const isLoopback =
    remoteAddr === '127.0.0.1' || remoteAddr === '::1' || remoteAddr === '::ffff:127.0.0.1';
  const hasProxyHeader = Boolean(
    req.headers['x-forwarded-for'] ||
      req.headers['x-forwarded-host'] ||
      req.headers['x-real-ip'] ||
      req.headers['forwarded']
  );

  if (allowLocalDev && isLoopback && !hasProxyHeader) {
    return next();
  }

  return res.status(503).json({
    success: false,
    code: 'WEBHOOK_AUTH_NOT_CONFIGURED',
    message:
      'Exotel webhook authentication is not configured. Set EXOTEL_WEBHOOK_TOKEN (or EXOTEL_WEBHOOK_USER/EXOTEL_WEBHOOK_PASS) before accepting webhook requests.',
  });
}

function extractExotelParams(req) {
  // Exotel Passthru sends GET query params; also support POST form/json bodies
  const merged = { ...(req.query || {}), ...(req.body || {}) };
  const callSid = String(merged.CallSid || merged.call_sid || merged.callSid || '').trim();
  const rawFrom = merged.CallFrom || merged.From || merged.call_from || merged.from || '';
  const rawTo = merged.CallTo || merged.To || merged.call_to || merged.to || '';
  const direction = String(merged.Direction || merged.direction || 'incoming').trim();
  const callStatus = String(merged.CallStatus || merged.Status || merged.call_status || 'ringing').trim().toLowerCase();
  const callType = String(merged.CallType || merged.call_type || '').trim() || null;
  const dialWhomNumber = merged.DialWhomNumber || merged.dial_whom_number || null;
  const durationRaw = merged.DialCallDuration ?? merged.Duration ?? merged.duration_seconds;
  const durationSeconds = durationRaw !== undefined && durationRaw !== '' ? parseInt(String(durationRaw), 10) : null;
  const recordingUrl = merged.RecordingUrl || merged.recording_url || null;
  const isSimulated =
    String(merged.isSimulated || merged.is_simulated || '').toLowerCase() === 'true' ||
    String(req.headers['x-simulated-webhook'] || '').toLowerCase() === 'true';

  return {
    callSid,
    phone: normalizeIndianPhone(rawFrom),
    callTo: rawTo ? String(rawTo).trim() : null,
    direction,
    callStatus,
    callType,
    dialWhomNumber: dialWhomNumber ? String(dialWhomNumber).trim() : null,
    durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : null,
    recordingUrl,
    isSimulated,
    rawPayload: merged,
  };
}

async function identifyFarmerByPhone(client, normalized10) {
  if (!normalized10 || normalized10 === 'UNKNOWN') return null;
  const { rows } = await client.query(
    `SELECT f.id, f.code, f.full_name, f.phone, f.alternate_phone, f.village_id, v.name AS village_name
     FROM farmers f
     LEFT JOIN villages v ON v.id = f.village_id
     WHERE f.is_active = true
       AND (
         RIGHT(REGEXP_REPLACE(COALESCE(f.phone, ''), '\\D', '', 'g'), 10) = $1
         OR RIGHT(REGEXP_REPLACE(COALESCE(f.alternate_phone, ''), '\\D', '', 'g'), 10) = $1
       )
     LIMIT 1`,
    [normalized10]
  );
  return rows[0] || null;
}

async function notifyBookingManager({ callSid, farmer, phone, inquiryId, isSimulated }) {
  const dedupeKey = `exotel-call:${callSid}`;
  const callerLabel = farmer
    ? `${farmer.full_name} (${farmer.code}${farmer.village_name ? `, ${farmer.village_name}` : ''})`
    : `Unknown Caller (${phone.e164})`;
  const modeTag = isSimulated ? '[SIMULATED] ' : '';

  try {
    const existing = await prisma.notification.findUnique({ where: { dedupeKey } });
    if (existing) return existing;

    return await prisma.notification.create({
      data: {
        code: generateBusinessCode('NTF'),
        eventType: 'EXOTEL_MISSED_CALL_CALLBACK',
        channel: 'IN_APP',
        language: 'en',
        recipientType: 'BOOKING_MANAGER',
        recipientName: 'Booking Manager',
        recipientAddress: process.env.BOOKING_MANAGER_PHONE || null,
        subject: `${modeTag}Callback Request: ${callerLabel}`,
        message: `${modeTag}Incoming Exotel call (${callSid}) from ${callerLabel}. Added as MISSED_CALL inquiry & pending callback task. Do not auto-confirm booking.`,
        status: 'SENT',
        providerName: isSimulated ? 'SIMULATED_ADAPTER' : 'EXOTEL_WEBHOOK',
        triggerModule: 'telephony-exotel',
        sourceEntityType: 'Inquiry',
        sourceEntityId: inquiryId || null,
        dedupeKey,
        metadata: { callSid, phone: phone.e164, farmerId: farmer?.id || null, isSimulated },
        sentAt: new Date(),
      },
    });
  } catch (err) {
    console.warn('[exotel] Non-blocking notification error:', err.message);
    return null;
  }
}

/**
 * Handles Exotel Passthru + Hangup inbound voice webhook.
 * Treats the call strictly as a MISSED_CALL callback request (NEVER auto-confirms a booking).
 */
export async function handleIncomingVoiceWebhook(req) {
  const parsed = extractExotelParams(req);
  if (!parsed.callSid) {
    const err = new Error('CallSid is required');
    err.statusCode = 400;
    err.code = 'MISSING_CALL_SID';
    throw err;
  }
  if (!parsed.phone.normalized10 || parsed.phone.normalized10 === 'UNKNOWN') {
    const err = new Error('CallFrom / From phone number is required');
    err.statusCode = 400;
    err.code = 'MISSING_CALL_FROM';
    throw err;
  }

  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Duplicate webhook protection by unique CallSid
    const existingLog = await client.query(
      `SELECT id, inquiry_id, farmer_id, call_status, is_simulated FROM call_logs WHERE call_sid = $1 LIMIT 1`,
      [parsed.callSid]
    );
    if (existingLog.rows.length > 0) {
      await client.query('COMMIT');
      return {
        deduplicated: true,
        callSid: parsed.callSid,
        callLogId: existingLog.rows[0].id,
        inquiryId: existingLog.rows[0].inquiry_id,
        farmerId: existingLog.rows[0].farmer_id,
        action: 'CALLBACK_ALREADY_RECORDED',
      };
    }

    const farmer = await identifyFarmerByPhone(client, parsed.phone.normalized10);
    const inquiryId = crypto.randomUUID();
    const callLogId = crypto.randomUUID();
    const callbackTaskId = crypto.randomUUID();
    const inquiryCode = generateBusinessCode('INQ');
    const taskCode = generateBusinessCode('CBK');
    const notes = parsed.isSimulated
      ? '[SIMULATED EXOTEL WEBHOOK] Passthru + Hangup callback request. Do not treat as a live call.'
      : 'Exotel Passthru + Hangup callback request. Call back farmer to collect booking details.';

    // 1. Create or reuse inquiry keyed by unique external_call_id = CallSid
    const inqRes = await client.query(
      `INSERT INTO inquiries (
        id, code, source, status, phone, caller_name, received_at,
        farmer_id, village_id, notes, provider, external_call_id,
        is_simulated, ai_processing_status, created_at, updated_at
      ) VALUES (
        $1::uuid, $2, 'MISSED_CALL'::"InquirySource", 'NEW'::"InquiryStatus", $3, $4, NOW(),
        $5::uuid, $6::uuid, $7, 'exotel', $8,
        $9, 'CALLBACK_REQUESTED', NOW(), NOW()
      )
      ON CONFLICT (external_call_id) WHERE external_call_id IS NOT NULL
      DO UPDATE SET updated_at = NOW()
      RETURNING id, code`,
      [
        inquiryId,
        inquiryCode,
        parsed.phone.e164,
        farmer ? farmer.full_name : null,
        farmer ? farmer.id : null,
        farmer ? farmer.village_id : null,
        notes,
        parsed.callSid,
        parsed.isSimulated,
      ]
    );
    const actualInquiryId = inqRes.rows[0].id;
    const actualInquiryCode = inqRes.rows[0].code;

    // 2. Log Exotel call record
    await client.query(
      `INSERT INTO call_logs (
        id, provider, call_sid, direction, call_from_raw, call_from_normalized,
        call_to, dial_whom_number, call_status, call_type, duration_seconds,
        recording_url, farmer_id, inquiry_id, is_missed_call, is_simulated,
        raw_payload, started_at, created_at, updated_at
      ) VALUES (
        $1::uuid, 'exotel', $2, $3, $4, $5,
        $6, $7, $8, $9, $10,
        $11, $12::uuid, $13::uuid, true, $14,
        $15::jsonb, NOW(), NOW(), NOW()
      )`,
      [
        callLogId,
        parsed.callSid,
        parsed.direction,
        parsed.phone.raw,
        parsed.phone.normalized10,
        parsed.callTo,
        parsed.dialWhomNumber,
        parsed.callStatus,
        parsed.callType,
        parsed.durationSeconds,
        parsed.recordingUrl,
        farmer ? farmer.id : null,
        actualInquiryId,
        parsed.isSimulated,
        JSON.stringify(parsed.rawPayload),
      ]
    );

    // 3. Automatically create pending callback task
    await client.query(
      `INSERT INTO callback_tasks (
        id, task_code, provider, call_sid, call_log_id, inquiry_id,
        farmer_id, caller_phone, caller_name, status, priority,
        notes, is_simulated, created_at, updated_at
      ) VALUES (
        $1::uuid, $2, 'exotel', $3, $4::uuid, $5::uuid,
        $6::uuid, $7, $8, 'PENDING', 'HIGH',
        $9, $10, NOW(), NOW()
      )
      ON CONFLICT (call_sid) DO NOTHING`,
      [
        callbackTaskId,
        taskCode,
        parsed.callSid,
        callLogId,
        actualInquiryId,
        farmer ? farmer.id : null,
        parsed.phone.e164,
        farmer ? farmer.full_name : 'Unknown Caller',
        notes,
        parsed.isSimulated,
      ]
    );

    await client.query('COMMIT');

    // 4. Notify Booking Manager via Daksh's shared notifications table
    await notifyBookingManager({
      callSid: parsed.callSid,
      farmer,
      phone: parsed.phone,
      inquiryId: actualInquiryId,
      isSimulated: parsed.isSimulated,
    });

    return {
      deduplicated: false,
      callSid: parsed.callSid,
      callLogId,
      inquiryId: actualInquiryId,
      inquiryCode: actualInquiryCode,
      callbackTaskCode: taskCode,
      farmerMatched: Boolean(farmer),
      farmer: farmer ? { id: farmer.id, code: farmer.code, name: farmer.full_name, village: farmer.village_name } : null,
      normalizedPhone: parsed.phone.e164,
      isSimulated: parsed.isSimulated,
      action: 'CALLBACK_REQUEST_CREATED',
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Handles Exotel call status callback updates (ringing, in-progress, completed, busy, failed, no-answer).
 */
export async function handleCallStatusWebhook(req) {
  const parsed = extractExotelParams(req);
  if (!parsed.callSid) {
    const err = new Error('CallSid is required');
    err.statusCode = 400;
    err.code = 'MISSING_CALL_SID';
    throw err;
  }

  const pool = getPool();
  const isMissed = ['no-answer', 'busy', 'failed', 'canceled', 'cancelled', 'missed'].includes(parsed.callStatus);
  const isEnded = isMissed || ['completed'].includes(parsed.callStatus);

  const existing = await pool.query(`SELECT id, inquiry_id, farmer_id FROM call_logs WHERE call_sid = $1 LIMIT 1`, [
    parsed.callSid,
  ]);

  if (existing.rows.length > 0) {
    await pool.query(
      `UPDATE call_logs
       SET call_status = $2,
           duration_seconds = COALESCE($3, duration_seconds),
           recording_url = COALESCE($4, recording_url),
           is_missed_call = CASE WHEN $5 THEN true ELSE is_missed_call END,
           ended_at = CASE WHEN $6 THEN COALESCE(ended_at, NOW()) ELSE ended_at END,
           raw_payload = COALESCE(raw_payload, '{}'::jsonb) || jsonb_build_object('lastStatusUpdate', $7::jsonb),
           updated_at = NOW()
       WHERE call_sid = $1`,
      [
        parsed.callSid,
        parsed.callStatus,
        parsed.durationSeconds,
        parsed.recordingUrl,
        isMissed,
        isEnded,
        JSON.stringify(parsed.rawPayload),
      ]
    );
    return {
      updated: true,
      callSid: parsed.callSid,
      callStatus: parsed.callStatus,
      isMissedCall: isMissed,
      durationSeconds: parsed.durationSeconds,
    };
  }

  // Status arrived before voice webhook — delegate to voice handler if phone exists
  if (parsed.phone.normalized10 !== 'UNKNOWN') {
    const created = await handleIncomingVoiceWebhook(req);
    return { updated: false, createdFromStatus: true, ...created };
  }

  return { updated: false, ignored: true, callSid: parsed.callSid, reason: 'No CallFrom or existing call log' };
}

export async function getCommunicationInbox({ status, limit = 50 } = {}) {
  const pool = getPool();
  const params = [Math.min(100, Math.max(1, Number(limit) || 50))];
  const cbWhere = status ? `WHERE ct.status = $2` : '';
  if (status) params.push(status);

  const [callsRes, callbacksRes, countsRes] = await Promise.all([
    pool.query(
      `SELECT cl.*, f.code AS farmer_code, f.full_name AS farmer_name, v.name AS village_name,
              i.code AS inquiry_code, i.status AS inquiry_status, i.converted_booking_id
       FROM call_logs cl
       LEFT JOIN farmers f ON f.id = cl.farmer_id
       LEFT JOIN villages v ON v.id = f.village_id
       LEFT JOIN inquiries i ON i.id = cl.inquiry_id
       ORDER BY cl.created_at DESC
       LIMIT $1`,
      [params[0]]
    ),
    pool.query(
      `SELECT ct.*, f.code AS farmer_code, f.full_name AS farmer_name, v.name AS village_name,
              i.code AS inquiry_code, i.status AS inquiry_status, i.converted_booking_id,
              cl.call_status, cl.duration_seconds, cl.started_at AS call_started_at
       FROM callback_tasks ct
       LEFT JOIN farmers f ON f.id = ct.farmer_id
       LEFT JOIN villages v ON v.id = f.village_id
       LEFT JOIN inquiries i ON i.id = ct.inquiry_id
       LEFT JOIN call_logs cl ON cl.id = ct.call_log_id
       ${cbWhere}
       ORDER BY
         CASE ct.status WHEN 'PENDING' THEN 0 WHEN 'IN_PROGRESS' THEN 1 WHEN 'RESCHEDULED' THEN 2 ELSE 3 END,
         ct.created_at DESC
       LIMIT $1`,
      params
    ),
    pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM call_logs) AS total_calls,
         (SELECT COUNT(*)::int FROM call_logs WHERE is_missed_call = true) AS missed_calls,
         (SELECT COUNT(*)::int FROM callback_tasks WHERE status = 'PENDING') AS pending_callbacks,
         (SELECT COUNT(*)::int FROM callback_tasks WHERE status = 'COMPLETED') AS completed_callbacks,
         (SELECT COUNT(*)::int FROM call_logs WHERE farmer_id IS NOT NULL) AS matched_farmers,
         (SELECT COUNT(*)::int FROM call_logs WHERE is_simulated = true) AS simulated_events`
    ),
  ]);

  return {
    provider: getExotelConfigStatus(),
    counts: countsRes.rows[0],
    calls: callsRes.rows,
    callbacks: callbacksRes.rows,
  };
}

export async function updateCallbackTask(id, payload, user) {
  const allowedStatuses = ['PENDING', 'IN_PROGRESS', 'COMPLETED', 'UNREACHABLE', 'RESCHEDULED'];
  if (payload.status && !allowedStatuses.includes(payload.status)) {
    const err = new Error(`Invalid status. Allowed: ${allowedStatuses.join(', ')}`);
    err.statusCode = 400;
    err.code = 'INVALID_STATUS';
    throw err;
  }

  const pool = getPool();
  const { rows } = await pool.query(
    `UPDATE callback_tasks
     SET status = COALESCE($2, status),
         outcome = COALESCE($3, outcome),
         notes = COALESCE($4, notes),
         assigned_to_user_id = COALESCE($5, assigned_to_user_id),
         attempt_count = CASE WHEN $6 THEN attempt_count + 1 ELSE attempt_count END,
         last_attempt_at = CASE WHEN $6 THEN NOW() ELSE last_attempt_at END,
         scheduled_for = COALESCE($7::timestamptz, scheduled_for),
         updated_at = NOW()
     WHERE id = $1::uuid
     RETURNING *`,
    [
      id,
      payload.status || null,
      payload.outcome || null,
      payload.notes ?? null,
      user?.id || null,
      Boolean(payload.logAttempt),
      payload.scheduledFor || null,
    ]
  );

  if (!rows.length) {
    const err = new Error('Callback task not found');
    err.statusCode = 404;
    err.code = 'NOT_FOUND';
    throw err;
  }

  // Reflect contact status on linked inquiry without auto-confirming any booking
  if (rows[0].inquiry_id && ['IN_PROGRESS', 'COMPLETED'].includes(payload.status)) {
    await pool.query(
      `UPDATE inquiries SET status = 'CONTACTED'::"InquiryStatus", updated_at = NOW()
       WHERE id = $1::uuid AND status = 'NEW'::"InquiryStatus"`,
      [rows[0].inquiry_id]
    );
  }

  return rows[0];
}
