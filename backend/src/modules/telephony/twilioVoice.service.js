import twilio from 'twilio';

const DEFAULT_PUBLIC_BASE_URL = 'https://rundown-manhole-daredevil.ngrok-free.dev';

export function getPublicBaseUrl(req) {
  const configured = process.env.PUBLIC_BASE_URL?.trim()?.replace(/\/+$/, '');
  if (configured) return configured;

  if (req) {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
    if (host) return `${proto}://${host}`;
  }
  return DEFAULT_PUBLIC_BASE_URL;
}

/**
 * Collects exact candidate URLs a Twilio proxy/tunnel (e.g., ngrok) could have signed,
 * without ever bypassing signature validation.
 */
function buildCandidateWebhookUrls(req) {
  const urls = new Set();
  const originalUrl = req.originalUrl || '';

  const configuredBase = process.env.PUBLIC_BASE_URL?.trim()?.replace(/\/+$/, '');
  if (configuredBase) {
    urls.add(`${configuredBase}${originalUrl}`);
  }

  const fwdProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const fwdHost = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  if (fwdHost) {
    urls.add(`${fwdProto}://${fwdHost}${originalUrl}`);
    urls.add(`https://${fwdHost}${originalUrl}`);
  }

  return Array.from(urls);
}

/**
 * Validates incoming Twilio webhooks using the official `twilio` SDK (`twilio.validateRequest`).
 * Never disables validation: returns 503 if auth token missing, 403 if header missing/invalid.
 */
export function verifyTwilioVoiceSignature(req, res, next) {
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (!authToken) {
    return res.status(503).type('text/plain').send('TWILIO_AUTH_TOKEN is required for Twilio webhook validation');
  }

  const signature = req.headers['x-twilio-signature'];
  if (!signature || typeof signature !== 'string') {
    return res.status(403).type('text/plain').send('Missing X-Twilio-Signature header');
  }

  const candidates = buildCandidateWebhookUrls(req);
  const params = req.body && typeof req.body === 'object' ? req.body : {};

  const isValid = candidates.some((url) => twilio.validateRequest(authToken, signature, url, params));
  if (!isValid) {
    return res.status(403).type('text/plain').send('Invalid Twilio webhook signature');
  }

  return next();
}

const CALL_SID_RE = /^CA[0-9a-f]{32}$/i;

/**
 * Dual-mode Twilio Voice verifier for multi-stage IVR endpoints:
 *   Mode A: Official `X-Twilio-Signature` HMAC validation (`twilio.validateRequest`).
 *   Mode B: When Twilio's free-trial Custom TwiML proxy (`TwilioProxy/1.1`) omits the
 *           signature header, independently verifies the live 128-bit CallSid directly
 *           against Twilio's authenticated Calls REST API and binds the caller/recipient
 *           numbers to Twilio's authoritative response (never trusting spoofable POST body).
 *           Replays of completed/failed/foreign/fake CallSids are strictly rejected with 403.
 */
export async function verifyTwilioVoiceOrLiveCall(req, res, next) {
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const signature = req.headers['x-twilio-signature'];

  // Mode A: Standard cryptographic Twilio webhook signature
  if (signature && typeof signature === 'string') {
    if (!authToken) {
      return res.status(503).type('text/plain').send('TWILIO_AUTH_TOKEN is required for Twilio webhook validation');
    }
    const candidates = buildCandidateWebhookUrls(req);
    const params = req.body && typeof req.body === 'object' ? req.body : {};
    const isValid = candidates.some((url) => twilio.validateRequest(authToken, signature, url, params));
    if (!isValid) {
      return res.status(403).type('text/plain').send('Invalid Twilio webhook signature');
    }
    req.twilioAuthMethod = 'TWILIO_SIGNATURE';
    req.twilioVerifiedCall = null;
    return next();
  }

  // Mode B: Independent live Call REST API verification (for unsigned Twilio Trial Custom TwiML proxy)
  const callSid = String(req.body?.CallSid || req.query?.CallSid || '').trim();
  if (!callSid || !CALL_SID_RE.test(callSid)) {
    return res.status(403).type('text/plain').send('Missing X-Twilio-Signature header');
  }
  if (!accountSid || !authToken) {
    return res.status(403).type('text/plain').send('Missing X-Twilio-Signature header');
  }

  try {
    const client = twilio(accountSid, authToken);
    const fetchWithTimeout = () =>
      Promise.race([
        client.calls(callSid).fetch(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('TWILIO_API_TIMEOUT')), 7000)),
      ]);
    let call;
    try {
      call = await fetchWithTimeout();
    } catch (firstErr) {
      if (firstErr.message !== 'TWILIO_API_TIMEOUT') throw firstErr;
      call = await fetchWithTimeout();
    }

    if (!call || call.accountSid !== accountSid) {
      return res.status(403).type('text/plain').send('CallSid does not belong to configured Twilio account');
    }
    if (!['in-progress', 'ringing', 'queued'].includes(String(call.status || '').toLowerCase())) {
      return res.status(403).type('text/plain').send(`CallSid is not active (status=${call.status})`);
    }

    req.twilioAuthMethod = 'TWILIO_CALL_API_VERIFIED';
    req.twilioVerifiedCall = {
      sid: call.sid,
      from: call.from,
      to: call.to,
      direction: call.direction,
      status: call.status,
      duration: call.duration != null ? parseInt(String(call.duration), 10) || null : null,
    };
    return next();
  } catch (err) {
    console.warn(`[twilio-voice] Live CallSid verification rejected CallSid=${callSid.slice(0, 10)}...: ${err.message}`);
    return res.status(403).type('text/plain').send('Unable to verify live Twilio CallSid');
  }
}

/**
 * Builds Phase 0 Voice greeting TwiML using official `twilio.twiml.VoiceResponse`.
 * Uses only trial-supported verbs/attributes: <Response>, <Gather>, <Say>, <Hangup>.
 */
export function buildVoiceGreetingTwiml({ publicBaseUrl }) {
  const response = new twilio.twiml.VoiceResponse();
  const gatherUrl = `${String(publicBaseUrl).replace(/\/+$/, '')}/api/webhooks/twilio/voice/gather`;

  const gather = response.gather({
    input: 'dtmf',
    numDigits: 1,
    timeout: 8,
    method: 'POST',
    action: gatherUrl,
  });

  gather.say(
    'Welcome to KrishiSetu Agricultural Equipment Rental. ' +
      'Press 1 for tractor booking. ' +
      'Press 2 for seed drill booking. ' +
      'Press 3 for harvester booking. ' +
      'Press 4 to request a callback.'
  );

  // Graceful timeout handling if caller presses nothing
  response.say('We did not receive any keypad input. Thank you for calling KrishiSetu. Goodbye.');
  response.hangup();

  return response.toString();
}

const OPTION_MESSAGES = Object.freeze({
  1: 'You selected tractor booking.',
  2: 'You selected seed drill booking.',
  3: 'You selected harvester booking.',
  4: 'You requested a callback.',
});

/**
 * Builds Gather response TwiML for Digits 1-4, timeouts, and invalid keypad selections.
 */
export function buildVoiceGatherResponseTwiml({ digits, callSid, retry = false, publicBaseUrl }) {
  const response = new twilio.twiml.VoiceResponse();
  const cleanedDigits = String(digits ?? '').trim();

  if (OPTION_MESSAGES[cleanedDigits]) {
    response.say(`${OPTION_MESSAGES[cleanedDigits]} Thank you for calling KrishiSetu. Goodbye.`);
    response.hangup();
    console.info(`[twilio-voice] CallSid=${callSid || 'UNKNOWN'} Digits=${cleanedDigits} outcome=SELECTED`);
    return {
      digits: cleanedDigits,
      callSid: callSid || null,
      outcome: 'SELECTED',
      twiml: response.toString(),
    };
  }

  // Timeout / empty Digits
  if (!cleanedDigits) {
    response.say('No selection was received. Thank you for calling KrishiSetu. Goodbye.');
    response.hangup();
    console.info(`[twilio-voice] CallSid=${callSid || 'UNKNOWN'} Digits="" outcome=TIMEOUT`);
    return {
      digits: '',
      callSid: callSid || null,
      outcome: 'TIMEOUT',
      twiml: response.toString(),
    };
  }

  // Invalid keypad digit (re-prompt once, then end call gracefully)
  if (!retry) {
    const gatherUrl = `${String(publicBaseUrl).replace(/\/+$/, '')}/api/webhooks/twilio/voice/gather?retry=1`;
    const gather = response.gather({
      input: 'dtmf',
      numDigits: 1,
      timeout: 8,
      method: 'POST',
      action: gatherUrl,
    });
    gather.say(
      `Invalid selection. You pressed ${cleanedDigits}. ` +
        'Press 1 for tractor booking. ' +
        'Press 2 for seed drill booking. ' +
        'Press 3 for harvester booking. ' +
        'Press 4 to request a callback.'
    );
    response.say('No valid selection was received. Thank you for calling KrishiSetu. Goodbye.');
    response.hangup();
    console.info(`[twilio-voice] CallSid=${callSid || 'UNKNOWN'} Digits=${cleanedDigits} outcome=INVALID_REPROMPT`);
    return {
      digits: cleanedDigits,
      callSid: callSid || null,
      outcome: 'INVALID_REPROMPT',
      twiml: response.toString(),
    };
  }

  response.say('Invalid selection received again. Thank you for calling KrishiSetu. Goodbye.');
  response.hangup();
  console.info(`[twilio-voice] CallSid=${callSid || 'UNKNOWN'} Digits=${cleanedDigits} outcome=INVALID_HANGUP`);
  return {
    digits: cleanedDigits,
    callSid: callSid || null,
    outcome: 'INVALID_HANGUP',
    twiml: response.toString(),
  };
}
