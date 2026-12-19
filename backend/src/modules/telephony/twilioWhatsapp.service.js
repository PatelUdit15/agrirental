import crypto from 'node:crypto';
import pg from 'pg';
import { env } from '../../config/env.js';

let waPool;
function getPool() {
  if (!waPool) {
    waPool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 4 });
  }
  return waPool;
}

export async function closeWhatsappPool() {
  if (waPool) {
    await waPool.end().catch(() => {});
    waPool = undefined;
  }
}

export function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildTwimlMessage(text) {
  if (!text) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n<Response></Response>';
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<Response>\n  <Message>${escapeXml(text)}</Message>\n</Response>`;
}

/**
 * Computes official Twilio HMAC-SHA1 signature for a POST form-urlencoded webhook:
 *   data = fullUrl + sorted(key + value)
 *   sig  = base64(HMAC-SHA1(authToken, data))
 */
export function computeTwilioSignature(authToken, url, params = {}) {
  const keys = Object.keys(params).sort();
  let data = url;
  for (const key of keys) {
    const val = params[key];
    data += key + (val === undefined || val === null ? '' : String(val));
  }
  return crypto.createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

export function resolveTwilioWebhookUrl(req) {
  const base = process.env.PUBLIC_BASE_URL?.trim()?.replace(/\/+$/, '');
  if (base) {
    return `${base}${req.originalUrl}`;
  }
  const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
  const host = req.headers['x-forwarded-host'] || req.get('host');
  return `${proto}://${host}${req.originalUrl}`;
}

export function verifyTwilioSignatureMiddleware(req, res, next) {
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const forceValidate = String(process.env.TWILIO_VALIDATE_SIGNATURE || '').toLowerCase() === 'true';

  if (!authToken) {
    if (env.NODE_ENV === 'production' || forceValidate) {
      return res.status(503).type('text/plain').send('TWILIO_AUTH_TOKEN is required for signature validation');
    }
    return next();
  }

  const signature = req.headers['x-twilio-signature'];
  if (!signature || typeof signature !== 'string') {
    return res.status(403).type('text/plain').send('Missing X-Twilio-Signature header');
  }

  const url = resolveTwilioWebhookUrl(req);
  const expected = computeTwilioSignature(authToken, url, req.body || {});
  const bufA = Buffer.from(signature);
  const bufB = Buffer.from(expected);

  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return res.status(403).type('text/plain').send('Invalid Twilio webhook signature');
  }

  return next();
}

const PHASE0_GREETING =
  'Welcome to KrishiSetu! Select your preferred language:\n1. Hindi\n2. English';

/**
 * Phase 0 WhatsApp handler:
 * - Deduplicates by unique MessageSid
 * - Replies with exact Phase 0 language-selection TwiML when user sends "Hi" (or initial greeting)
 * - Returns empty <Response></Response> on duplicate retries
 */
export async function handleTwilioWhatsappPhase0(req) {
  const body = req.body || {};
  const messageSid = String(body.MessageSid || body.SmsSid || '').trim();
  const fromNumber = String(body.From || '').trim();
  const toNumber = String(body.To || '').trim() || null;
  const profileName = String(body.ProfileName || '').trim() || null;
  const text = String(body.Body || '').trim();
  const numMedia = parseInt(String(body.NumMedia || '0'), 10) || 0;
  const isSimulated = String(req.headers['x-simulated-webhook'] || '').toLowerCase() === 'true';

  if (!messageSid || !fromNumber) {
    const err = new Error('MessageSid and From are required');
    err.statusCode = 400;
    throw err;
  }

  const pool = getPool();

  // Phase 0 reply rule
  const normalized = text.toLowerCase();
  let replyText = PHASE0_GREETING;
  if (normalized === '1' || normalized === 'hindi') {
    replyText = 'आपने हिंदी चुनी है। (Phase 0 verified — full booking flow coming in Phase 1.)';
  } else if (normalized === '2' || normalized === 'english') {
    replyText = 'You selected English. (Phase 0 verified — full booking flow coming in Phase 1.)';
  }

  const ins = await pool.query(
    `INSERT INTO whatsapp_messages (
      id, provider, message_sid, from_number, to_number, profile_name,
      body, num_media, reply_sent, is_simulated, raw_payload, received_at
    ) VALUES (
      $1::uuid, 'twilio', $2, $3, $4, $5,
      $6, $7, $8, $9, $10::jsonb, NOW()
    )
    ON CONFLICT (message_sid) DO NOTHING
    RETURNING id`,
    [
      crypto.randomUUID(),
      messageSid,
      fromNumber,
      toNumber,
      profileName,
      text,
      numMedia,
      replyText,
      isSimulated,
      JSON.stringify(body),
    ]
  );

  // Duplicate MessageSid retry -> empty TwiML so Twilio does not double-reply
  if (ins.rowCount === 0) {
    return {
      deduplicated: true,
      messageSid,
      twiml: buildTwimlMessage(null),
    };
  }

  return {
    deduplicated: false,
    messageSid,
    fromNumber,
    replyText,
    twiml: buildTwimlMessage(replyText),
  };
}
