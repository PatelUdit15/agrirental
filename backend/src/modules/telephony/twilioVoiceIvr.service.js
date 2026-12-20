import crypto from 'node:crypto';
import pg from 'pg';
import twilio from 'twilio';
import { env } from '../../config/env.js';
import { prisma } from '../../config/db.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { normalizeIndianPhone } from './exotel.service.js';
import { getPublicBaseUrl } from './twilioVoice.service.js';

const VOICE_NAME = 'Polly.Aditi';
const MAX_MENU_REPEATS = 2;
const TIMEZONE = 'Asia/Kolkata';

let voicePool;
function getPool() {
  if (!voicePool) {
    voicePool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 5 });
  }
  return voicePool;
}

export async function closeVoiceIvrPool() {
  if (voicePool) {
    await voicePool.end().catch(() => {});
    voicePool = undefined;
  }
}

/**
 * Mapping of IVR digit -> rental_services code and billing semantics.
 */
export const SERVICE_MENU_MAP = Object.freeze({
  1: { code: 'SVC-ROTAVATOR', mode: 'HOURS', en: 'Tractor and Rotavator', hi: 'ट्रैक्टर और रोटावेटर' },
  2: { code: 'SVC-SEED-DRILL', mode: 'AREA', en: 'Seed Drill', hi: 'सीड ड्रिल' },
  3: { code: 'SVC-HARVESTER', mode: 'AREA', en: 'Combine Harvester', hi: 'कंबाइन हार्वेस्टर' },
  4: { code: 'SVC-STRAW-REAPER', mode: 'AREA', en: 'Straw Reaper', hi: 'स्ट्रॉ रीपर' },
  5: { code: 'SVC-SMALL-TOOL', mode: 'DAYS', en: 'Small agricultural tools', hi: 'छोटे कृषि उपकरण' },
});

const DATE_OPTIONS = Object.freeze({
  1: { code: 'TODAY', en: 'today', hi: 'आज' },
  2: { code: 'TOMORROW', en: 'tomorrow', hi: 'कल' },
  3: { code: 'NEXT_7_DAYS', en: 'within the next seven days', hi: 'अगले सात दिनों में' },
  4: { code: 'DISCUSS_WITH_MANAGER', en: 'another date to discuss with the manager', hi: 'मैनेजर से चर्चा के लिए अन्य तारीख' },
});

const UNIT_OPTIONS = Object.freeze({
  1: { code: 'ACRE', en: 'acres', hi: 'एकड़' },
  2: { code: 'BIGHA', en: 'bigha', hi: 'बीघा' },
  3: { code: 'UNSPECIFIED', en: 'unit to discuss with manager', hi: 'इकाई मैनेजर से तय करेंगे' },
});

const COPY = {
  en: {
    menuPrompt:
      'Press 1 for Tractor and Rotavator. ' +
      'Press 2 for Seed Drill. ' +
      'Press 3 for Combine Harvester. ' +
      'Press 4 for Straw Reaper. ' +
      'Press 5 for small agricultural tools. ' +
      'Press 6 to request a manager callback. ' +
      'Press 7 to repeat this menu. ' +
      'Press 0 to exit.',
    datePrompt: (svcName) =>
      `You selected ${svcName}. When do you need the service? ` +
      'Press 1 for today. ' +
      'Press 2 for tomorrow. ' +
      'Press 3 for within the next seven days. ' +
      'Press 4 to discuss another date with the manager.',
    qtyAreaPrompt:
      'Please enter your approximate field area using the keypad, followed by the hash key. ' +
      'Or press star to skip and discuss with the booking manager.',
    qtyHoursPrompt:
      'Please enter the estimated required working hours using the keypad, followed by the hash key. ' +
      'Or press star to skip and discuss with the booking manager.',
    qtyDaysPrompt:
      'Please enter the estimated number of rental days using the keypad, followed by the hash key. ' +
      'Or press star to skip and discuss with the booking manager.',
    unitPrompt: (qty) =>
      `You entered ${qty}. Which measurement unit is this? ` +
      'Press 1 for acres. ' +
      'Press 2 for bigha. ' +
      'Press 3 to skip and verify with the booking manager.',
    confirmPrompt: (summary) =>
      `Please confirm your request: ${summary}. ` +
      'Press 1 to submit the request. ' +
      'Press 2 to change your selection. ' +
      'Press 0 to cancel.',
    confirmedSuccess:
      'Your equipment booking request has been successfully received. ' +
      'Our booking manager will contact you after checking equipment availability. ' +
      'Thank you for choosing KrishiSetu.',
    callbackSuccess:
      'Your callback request has been recorded. Our booking manager will call you soon. ' +
      'Thank you for choosing KrishiSetu.',
    persistFailure:
      'Sorry, we could not save your booking request due to a technical issue. ' +
      'No request has been confirmed. Please try again later. Goodbye.',
    cancelled: 'Your request has been cancelled. No booking inquiry was created. Thank you for calling KrishiSetu. Goodbye.',
    timeout: 'We did not receive your selection. Thank you for calling KrishiSetu. Goodbye.',
    exit: 'Thank you for calling KrishiSetu. Goodbye.',
    invalid: (d) => `Invalid selection ${d}. `,
    invalidFinal: 'Invalid selection received again. Thank you for calling KrishiSetu. Goodbye.',
    maxRepeats: 'Maximum menu repeats reached. Our booking manager will assist you when you call again. Goodbye.',
  },
  hi: {
    menuPrompt:
      'ट्रैक्टर और रोटावेटर के लिए 1 दबाएं। ' +
      'सीड ड्रिल के लिए 2 दबाएं। ' +
      'कंबाइन हार्वेस्टर के लिए 3 दबाएं। ' +
      'स्ट्रॉ रीपर के लिए 4 दबाएं। ' +
      'छोटे कृषि उपकरणों के लिए 5 दबाएं। ' +
      'मैनेजर कॉलबैक के लिए 6 दबाएं। ' +
      'मेन्यू दोबारा सुनने के लिए 7 दबाएं। ' +
      'समाप्त करने के लिए 0 दबाएं।',
    datePrompt: (svcName) =>
      `आपने ${svcName} चुना है। आपको यह सेवा कब चाहिए? ` +
      'आज के लिए 1 दबाएं। ' +
      'कल के लिए 2 दबाएं। ' +
      'अगले सात दिनों के लिए 3 दबाएं। ' +
      'मैनेजर से अन्य तारीख तय करने के लिए 4 दबाएं।',
    qtyAreaPrompt:
      'कृपया अपने खेत का अनुमानित क्षेत्रफल कीपैड से दर्ज करें और हैश बटन दबाएं। ' +
      'या मैनेजर से चर्चा करने के लिए स्टार दबाएं।',
    qtyHoursPrompt:
      'कृपया अनुमानित काम के घंटे कीपैड से दर्ज करें और हैश बटन दबाएं। ' +
      'या मैनेजर से चर्चा करने के लिए स्टार दबाएं।',
    qtyDaysPrompt:
      'कृपया किराए के अनुमानित दिन कीपैड से दर्ज करें और हैश बटन दबाएं। ' +
      'या मैनेजर से चर्चा करने के लिए स्टार दबाएं।',
    unitPrompt: (qty) =>
      `आपने ${qty} दर्ज किया है। यह किस इकाई में है? ` +
      'एकड़ के लिए 1 दबाएं। ' +
      'बीघा के लिए 2 दबाएं। ' +
      'मैनेजर से तय करने के लिए 3 दबाएं।',
    confirmPrompt: (summary) =>
      `कृपया अपने अनुरोध की पुष्टि करें: ${summary}। ` +
      'अनुरोध भेजने के लिए 1 दबाएं। ' +
      'जानकारी बदलने के लिए 2 दबाएं। ' +
      'रद्द करने के लिए 0 दबाएं।',
    confirmedSuccess:
      'आपका बुकिंग अनुरोध सफलतापूर्वक प्राप्त हो गया है। ' +
      'हमारे बुकिंग मैनेजर मशीन की उपलब्धता जांचने के बाद आपसे संपर्क करेंगे। ' +
      'कृषि सेतु चुनने के लिए धन्यवाद।',
    callbackSuccess:
      'आपका कॉलबैक अनुरोध दर्ज हो गया है। हमारे बुकिंग मैनेजर जल्द ही आपसे संपर्क करेंगे। ' +
      'कृषि सेतु चुनने के लिए धन्यवाद।',
    persistFailure:
      'क्षमा करें, तकनीकी कारण से आपका अनुरोध सहेजा नहीं जा सका। ' +
      'कोई बुकिंग दर्ज नहीं हुई है। कृपया बाद में पुनः प्रयास करें। नमस्कार।',
    cancelled: 'आपका अनुरोध रद्द कर दिया गया है। कोई पूछताछ दर्ज नहीं हुई है। कृषि सेतु पर कॉल करने के लिए धन्यवाद। नमस्कार।',
    timeout: 'आपका कोई विकल्प प्राप्त नहीं हुआ। कृषि सेतु पर कॉल करने के लिए धन्यवाद। नमस्कार।',
    exit: 'कृषि सेतु पर कॉल करने के लिए धन्यवाद। नमस्कार।',
    invalid: (d) => `गलत विकल्प ${d}। `,
    invalidFinal: 'फिर से गलत विकल्प प्राप्त हुआ। कृषि सेतु पर कॉल करने के लिए धन्यवाद। नमस्कार।',
    maxRepeats: 'मेन्यू दोहराने की अधिकतम सीमा पूरी हो गई है। कृपया बाद में फिर कॉल करें। धन्यवाद।',
  },
};

function langCode(lang) {
  return lang === 'hi' ? 'hi-IN' : 'en-IN';
}

function safeLang(lang) {
  return lang === 'hi' ? 'hi' : 'en';
}

function maskPhone(val) {
  const s = String(val || '').trim();
  if (!s) return 'NONE';
  return s.length > 4 ? `***${s.slice(-4)}` : '***';
}

/**
 * Resolves relative date options strictly in Asia/Kolkata timezone.
 */
export function resolvePreferredDateRange(dateOpt, now = new Date()) {
  const opt = DATE_OPTIONS[dateOpt] || DATE_OPTIONS[4];
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = parseInt(parts.find((p) => p.type === 'year').value, 10);
  const m = parseInt(parts.find((p) => p.type === 'month').value, 10);
  const d = parseInt(parts.find((p) => p.type === 'day').value, 10);

  const mkIstStart = (dayOffset) => {
    const utc = new Date(Date.UTC(y, m - 1, d + dayOffset, 0, 0, 0) - 5.5 * 3600 * 1000);
    return utc;
  };

  if (opt.code === 'TODAY') {
    return { code: opt.code, start: mkIstStart(0), end: new Date(mkIstStart(1).getTime() - 1000), label: opt };
  }
  if (opt.code === 'TOMORROW') {
    return { code: opt.code, start: mkIstStart(1), end: new Date(mkIstStart(2).getTime() - 1000), label: opt };
  }
  if (opt.code === 'NEXT_7_DAYS') {
    return { code: opt.code, start: mkIstStart(0), end: new Date(mkIstStart(7).getTime() - 1000), label: opt };
  }
  return { code: 'DISCUSS_WITH_MANAGER', start: null, end: null, label: opt };
}

/**
 * Logs safe non-secret request diagnostics without exposing Auth Token or full phone numbers.
 */
export function logSafeTrialRequestDiagnostics(req, stage) {
  const sig = req.headers['x-twilio-signature'];
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  let sigValid = 'NO_SIG';
  if (sig && authToken) {
    const candidates = new Set();
    const base = process.env.PUBLIC_BASE_URL?.trim()?.replace(/\/+$/, '');
    if (base) candidates.add(`${base}${req.originalUrl}`);
    const fwdProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const fwdHost = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
    if (fwdHost) {
      candidates.add(`${fwdProto}://${fwdHost}${req.originalUrl}`);
      candidates.add(`https://${fwdHost}${req.originalUrl}`);
    }
    const params = req.method === 'POST' && req.body && typeof req.body === 'object' ? req.body : {};
    sigValid = Array.from(candidates).some((u) => twilio.validateRequest(authToken, sig, u, params))
      ? 'VALID'
      : 'INVALID';
  }
  const src = req.method === 'POST' ? (req.body || {}) : (req.query || {});
  console.info(
    `[twilio-ivr] stage=${stage} method=${req.method} path=${req.originalUrl} ` +
      `sig=${sig ? 'PRESENT' : 'MISSING'} sigCheck=${sigValid} ` +
      `CallSid=${src.CallSid || '-'} Direction=${src.Direction || '-'} From=${maskPhone(src.From)} To=${maskPhone(src.To)} ` +
      `Digits=${src.Digits ?? '-'}`
  );
}

/**
 * Determines which phone number represents the farmer.
 * For outbound calls (including Twilio Console custom calls), the farmer is the `To` recipient.
 */
export function resolveFarmerPhoneFromCall(body = {}) {
  const direction = String(body.Direction || '').toLowerCase();
  const twilioFrom = String(process.env.TWILIO_VOICE_NUMBER || process.env.TWILIO_PHONE_NUMBER || '').trim();
  const rawFrom = String(body.From || body.CallFrom || '').trim();
  const rawTo = String(body.To || body.CallTo || '').trim();

  const isOutbound =
    direction.startsWith('outbound') ||
    (twilioFrom && normalizeIndianPhone(rawFrom).normalized10 === normalizeIndianPhone(twilioFrom).normalized10);

  if (isOutbound && rawTo) {
    return { sourceField: 'To', direction: direction || 'outbound-api', phone: normalizeIndianPhone(rawTo) };
  }
  if (rawTo && !rawFrom) {
    return { sourceField: 'To', direction: direction || 'outbound-api', phone: normalizeIndianPhone(rawTo) };
  }
  return { sourceField: 'From', direction: direction || 'inbound', phone: normalizeIndianPhone(rawFrom) };
}

/**
 * Queries rental_services by code safely (returns null if unavailable).
 */
async function lookupServiceByCode(code) {
  try {
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT id, code, name, billing_unit, standard_rate, is_rate_configured
       FROM rental_services WHERE code = $1 LIMIT 1`,
      [code]
    );
    return rows[0] || null;
  } catch {
    return null;
  }
}

/**
 * Step 1: Bilingual language selection entry point (read-only, zero DB writes).
 */
export function buildLanguageSelectionTwiml({ req, retry = false }) {
  const base = getPublicBaseUrl(req);
  const actionUrl = `${base}/api/webhooks/twilio/voice-ivr/language${retry ? '?retry=1' : ''}`;
  const response = new twilio.twiml.VoiceResponse();

  const gather = response.gather({
    input: 'dtmf',
    numDigits: 1,
    timeout: 8,
    method: 'POST',
    action: actionUrl,
  });

  if (retry) {
    gather.say({ voice: VOICE_NAME, language: 'en-IN' }, 'Invalid selection.');
    gather.say({ voice: VOICE_NAME, language: 'hi-IN' }, 'गलत विकल्प।');
  } else {
    gather.say({ voice: VOICE_NAME, language: 'en-IN' }, 'Welcome to KrishiSetu Agricultural Equipment Rental.');
  }
  gather.say({ voice: VOICE_NAME, language: 'hi-IN' }, 'हिंदी के लिए एक दबाएं।');
  gather.say({ voice: VOICE_NAME, language: 'en-IN' }, 'For English, press two.');

  response.say({ voice: VOICE_NAME, language: 'en-IN' }, 'No input received. Thank you for calling KrishiSetu. Goodbye.');
  response.hangup();
  return response.toString();
}

/**
 * Step 2: Builds the 8-option equipment menu TwiML in the selected language.
 */
export function buildEquipmentMenuTwiml({ req, lang = 'en', repeats = 0, retry = false, prefixMessage = '' }) {
  const base = getPublicBaseUrl(req);
  const l = safeLang(lang);
  const copy = COPY[l];
  const lCode = langCode(l);
  const actionUrl = `${base}/api/webhooks/twilio/voice-ivr/menu?lang=${l}&repeats=${repeats}&retry=${retry ? 1 : 0}`;
  const response = new twilio.twiml.VoiceResponse();

  const gather = response.gather({
    input: 'dtmf',
    numDigits: 1,
    timeout: 9,
    method: 'POST',
    action: actionUrl,
  });
  gather.say({ voice: VOICE_NAME, language: lCode }, `${prefixMessage}${copy.menuPrompt}`);

  response.say({ voice: VOICE_NAME, language: lCode }, copy.timeout);
  response.hangup();
  return response.toString();
}

/**
 * Step 3: Preferred booking date TwiML.
 */
export function buildDatePromptTwiml({ req, lang = 'en', svc, retry = false, prefixMessage = '' }) {
  const base = getPublicBaseUrl(req);
  const l = safeLang(lang);
  const copy = COPY[l];
  const lCode = langCode(l);
  const svcInfo = SERVICE_MENU_MAP[svc];
  const actionUrl = `${base}/api/webhooks/twilio/voice-ivr/date?lang=${l}&svc=${svc}&retry=${retry ? 1 : 0}`;
  const response = new twilio.twiml.VoiceResponse();

  const gather = response.gather({
    input: 'dtmf',
    numDigits: 1,
    timeout: 8,
    method: 'POST',
    action: actionUrl,
  });
  gather.say({ voice: VOICE_NAME, language: lCode }, `${prefixMessage}${copy.datePrompt(svcInfo[l])}`);

  response.say({ voice: VOICE_NAME, language: lCode }, copy.timeout);
  response.hangup();
  return response.toString();
}

/**
 * Step 4: Field area / hours / days keypad collection TwiML.
 */
export function buildQuantityPromptTwiml({ req, lang = 'en', svc, dateOpt }) {
  const base = getPublicBaseUrl(req);
  const l = safeLang(lang);
  const copy = COPY[l];
  const lCode = langCode(l);
  const svcInfo = SERVICE_MENU_MAP[svc];
  const actionUrl = `${base}/api/webhooks/twilio/voice-ivr/quantity?lang=${l}&svc=${svc}&dateOpt=${dateOpt}`;
  const response = new twilio.twiml.VoiceResponse();

  const gather = response.gather({
    input: 'dtmf',
    finishOnKey: '#',
    numDigits: 5,
    timeout: 10,
    method: 'POST',
    action: actionUrl,
  });

  const prompt =
    svcInfo.mode === 'HOURS'
      ? copy.qtyHoursPrompt
      : svcInfo.mode === 'DAYS'
      ? copy.qtyDaysPrompt
      : copy.qtyAreaPrompt;

  gather.say({ voice: VOICE_NAME, language: lCode }, prompt);

  // If caller times out on optional quantity, jump straight to confirmation with skipped quantity
  const fallbackUrl = `${base}/api/webhooks/twilio/voice-ivr/quantity?lang=${l}&svc=${svc}&dateOpt=${dateOpt}&skipped=1`;
  response.redirect({ method: 'POST' }, fallbackUrl);
  return response.toString();
}

/**
 * Step 4b (area services only): Acre vs Bigha vs Skip unit TwiML.
 */
export function buildUnitPromptTwiml({ req, lang = 'en', svc, dateOpt, qty }) {
  const base = getPublicBaseUrl(req);
  const l = safeLang(lang);
  const copy = COPY[l];
  const lCode = langCode(l);
  const actionUrl = `${base}/api/webhooks/twilio/voice-ivr/unit?lang=${l}&svc=${svc}&dateOpt=${dateOpt}&qty=${encodeURIComponent(qty)}`;
  const response = new twilio.twiml.VoiceResponse();

  const gather = response.gather({
    input: 'dtmf',
    numDigits: 1,
    timeout: 8,
    method: 'POST',
    action: actionUrl,
  });
  gather.say({ voice: VOICE_NAME, language: lCode }, copy.unitPrompt(qty));

  const fallbackUrl = `${base}/api/webhooks/twilio/voice-ivr/unit?lang=${l}&svc=${svc}&dateOpt=${dateOpt}&qty=${encodeURIComponent(qty)}&skipped=1`;
  response.redirect({ method: 'POST' }, fallbackUrl);
  return response.toString();
}

/**
 * Step 5: Confirmation read-back TwiML.
 */
export function buildConfirmTwiml({ req, lang = 'en', svc, dateOpt, qty = '', unitOpt = '3' }) {
  const base = getPublicBaseUrl(req);
  const l = safeLang(lang);
  const copy = COPY[l];
  const lCode = langCode(l);
  const svcInfo = SERVICE_MENU_MAP[svc];
  const dateInfo = DATE_OPTIONS[dateOpt] || DATE_OPTIONS[4];
  const unitInfo = UNIT_OPTIONS[unitOpt] || UNIT_OPTIONS[3];

  let qtyPhrase = '';
  if (qty && Number(qty) > 0) {
    if (svcInfo.mode === 'HOURS') {
      qtyPhrase = l === 'hi' ? ` लगभग ${qty} घंटे के लिए` : ` for about ${qty} hours`;
    } else if (svcInfo.mode === 'DAYS') {
      qtyPhrase = l === 'hi' ? ` लगभग ${qty} दिन के लिए` : ` for about ${qty} days`;
    } else {
      qtyPhrase = l === 'hi' ? ` ${qty} ${unitInfo.hi} खेत के लिए` : ` for about ${qty} ${unitInfo.en}`;
    }
  } else {
    qtyPhrase = l === 'hi' ? ' (माप या अवधि मैनेजर से तय करेंगे)' : ' (quantity to discuss with manager)';
  }

  const promptText =
    l === 'hi'
      ? `आपने ${svcInfo.hi} चुना है। आपको ${dateInfo.hi}${qtyPhrase} मशीन चाहिए। अनुरोध भेजने के लिए एक दबाएं। जानकारी बदलने के लिए दो दबाएं। रद्द करने के लिए शून्य दबाएं।`
      : `You selected ${svcInfo.en}. You need the machine ${dateInfo.en}${qtyPhrase}. Press 1 to submit the request. Press 2 to change your selection. Press 0 to cancel.`;

  const qs = new URLSearchParams({ lang: l, svc: String(svc), dateOpt: String(dateOpt), qty: String(qty || ''), unitOpt: String(unitOpt || '3') });
  const actionUrl = `${base}/api/webhooks/twilio/voice-ivr/confirm?${qs.toString()}`;
  const response = new twilio.twiml.VoiceResponse();

  const gather = response.gather({
    input: 'dtmf',
    numDigits: 1,
    timeout: 10,
    method: 'POST',
    action: actionUrl,
  });
  gather.say({ voice: VOICE_NAME, language: lCode }, promptText);

  response.say({ voice: VOICE_NAME, language: lCode }, copy.timeout);
  response.hangup();
  return response.toString();
}

/**
 * Processes language Gather digit (`1` Hindi, `2` English).
 */
export function handleLanguageGather({ req, digits, retry = false }) {
  const d = String(digits ?? '').trim();
  if (d === '1' || d === '2') {
    const lang = d === '1' ? 'hi' : 'en';
    const welcome = lang === 'hi' ? 'आपने हिंदी चुनी है। ' : 'You selected English. ';
    return {
      lang,
      outcome: 'LANG_SELECTED',
      twiml: buildEquipmentMenuTwiml({ req, lang, repeats: 0, retry: false, prefixMessage: welcome }),
    };
  }

  if (!d) {
    const response = new twilio.twiml.VoiceResponse();
    response.say({ voice: VOICE_NAME, language: 'en-IN' }, 'No language selection received. Thank you for calling KrishiSetu. Goodbye.');
    response.hangup();
    return { lang: null, outcome: 'LANG_TIMEOUT', twiml: response.toString() };
  }

  if (!retry) {
    return {
      lang: null,
      outcome: 'LANG_INVALID_REPROMPT',
      twiml: buildLanguageSelectionTwiml({ req, retry: true }),
    };
  }

  const response = new twilio.twiml.VoiceResponse();
  response.say({ voice: VOICE_NAME, language: 'en-IN' }, 'Invalid language selection received again. Thank you for calling KrishiSetu. Goodbye.');
  response.hangup();
  return { lang: null, outcome: 'LANG_INVALID_HANGUP', twiml: response.toString() };
}

/**
 * Processes equipment menu Gather digit (`1`-`5` service flow, `6` callback inquiry, `7` repeat, `0` exit).
 */
export function handleEquipmentMenuGather({ req, digits, lang = 'en', repeats = 0, retry = false }) {
  const l = safeLang(lang);
  const copy = COPY[l];
  const lCode = langCode(l);
  const d = String(digits ?? '').trim();

  if (SERVICE_MENU_MAP[d]) {
    return {
      lang: l,
      digits: d,
      outcome: 'SERVICE_SELECTED',
      twiml: buildDatePromptTwiml({ req, lang: l, svc: d, retry: false }),
    };
  }

  if (d === '0') {
    const response = new twilio.twiml.VoiceResponse();
    response.say({ voice: VOICE_NAME, language: lCode }, copy.exit);
    response.hangup();
    return { lang: l, digits: d, outcome: 'EXIT', twiml: response.toString() };
  }

  if (d === '7') {
    if (repeats < MAX_MENU_REPEATS) {
      return {
        lang: l,
        digits: d,
        outcome: 'REPEAT_MENU',
        twiml: buildEquipmentMenuTwiml({ req, lang: l, repeats: repeats + 1, retry: false }),
      };
    }
    const response = new twilio.twiml.VoiceResponse();
    response.say({ voice: VOICE_NAME, language: lCode }, copy.maxRepeats);
    response.hangup();
    return { lang: l, digits: d, outcome: 'MAX_REPEATS_HANGUP', twiml: response.toString() };
  }

  if (!d) {
    const response = new twilio.twiml.VoiceResponse();
    response.say({ voice: VOICE_NAME, language: lCode }, copy.timeout);
    response.hangup();
    return { lang: l, digits: '', outcome: 'MENU_TIMEOUT', twiml: response.toString() };
  }

  if (!retry) {
    return {
      lang: l,
      digits: d,
      outcome: 'MENU_INVALID_REPROMPT',
      twiml: buildEquipmentMenuTwiml({
        req,
        lang: l,
        repeats,
        retry: true,
        prefixMessage: copy.invalid(d),
      }),
    };
  }

  const response = new twilio.twiml.VoiceResponse();
  response.say({ voice: VOICE_NAME, language: lCode }, copy.invalidFinal);
  response.hangup();
  return { lang: l, digits: d, outcome: 'MENU_INVALID_HANGUP', twiml: response.toString() };
}

/**
 * Records persistent call-session stage progress for verified Twilio Voice calls.
 * Never fails the call on non-critical logging errors; terminal transitions are enforced in persistVoiceBookingInquiry.
 */
export async function upsertVoiceSessionProgress({
  callSid,
  verifiedCall = null,
  authMethod = null,
  reqBody = {},
  stage,
  lang = null,
  svc = null,
  dateOpt = null,
  collectedData = null,
  confirmationStatus = null,
}) {
  if (!callSid) return null;
  try {
    const effective = verifiedCall
      ? { From: verifiedCall.from, To: verifiedCall.to, Direction: verifiedCall.direction, CallStatus: verifiedCall.status, CallDuration: verifiedCall.duration }
      : reqBody;
    const { phone } = resolveFarmerPhoneFromCall(effective);
    const pool = getPool();
    const tokenHash = crypto.createHash('sha256').update(`call:${callSid}`).digest('hex');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);

    let farmerId = null;
    let groupId = null;
    let fieldCount = null;
    if (phone.normalized10 && phone.normalized10.length === 10) {
      const fRes = await pool.query(
        `SELECT f.id,
                (SELECT fgm.group_id FROM farmer_group_members fgm WHERE fgm.farmer_id = f.id AND fgm.is_active = true LIMIT 1) AS group_id,
                (SELECT COUNT(*)::int FROM fields fl WHERE fl.farmer_id = f.id AND fl.is_active = true) AS field_count
         FROM farmers f
         WHERE f.is_active = true
           AND (
             RIGHT(REGEXP_REPLACE(COALESCE(f.phone, ''), '\\D', '', 'g'), 10) = $1
             OR RIGHT(REGEXP_REPLACE(COALESCE(f.alternate_phone, ''), '\\D', '', 'g'), 10) = $1
           )
         LIMIT 1`,
        [phone.normalized10]
      );
      if (fRes.rows[0]) {
        farmerId = fRes.rows[0].id;
        groupId = fRes.rows[0].group_id || null;
        fieldCount = fRes.rows[0].field_count;
      }
    }

    await pool.query(
      `INSERT INTO twilio_voice_sessions (
        id, token_hash, call_sid, scenario, farmer_id, farmer_group_id, field_count,
        target_phone_e164, target_phone_normalized, preferred_language,
        status, current_stage, selected_service_digit, selected_date_opt,
        confirmation_status, auth_method, verified_call_status, call_duration_seconds,
        initiation_mode, consent_confirmed, consent_at, collected_data,
        expires_at, created_at, updated_at
      ) VALUES (
        $1::uuid, $2, $3, 'COLLECT_REQUIREMENTS', $4::uuid, $5::uuid, $6,
        $7, $8, $9,
        'IN_PROGRESS', $10, $11, $12,
        COALESCE($13, 'PENDING'), $14, $15, $16,
        'CONSOLE_ASSISTED', true, NOW(), COALESCE($17::jsonb, '{}'::jsonb),
        $18::timestamptz, NOW(), NOW()
      )
      ON CONFLICT (call_sid) DO UPDATE SET
        farmer_id = COALESCE(EXCLUDED.farmer_id, twilio_voice_sessions.farmer_id),
        farmer_group_id = COALESCE(EXCLUDED.farmer_group_id, twilio_voice_sessions.farmer_group_id),
        field_count = COALESCE(EXCLUDED.field_count, twilio_voice_sessions.field_count),
        preferred_language = COALESCE($9, twilio_voice_sessions.preferred_language),
        current_stage = CASE
          WHEN twilio_voice_sessions.status IN ('COMPLETED', 'CANCELLED') THEN twilio_voice_sessions.current_stage
          ELSE EXCLUDED.current_stage
        END,
        selected_service_digit = COALESCE(EXCLUDED.selected_service_digit, twilio_voice_sessions.selected_service_digit),
        selected_date_opt = COALESCE(EXCLUDED.selected_date_opt, twilio_voice_sessions.selected_date_opt),
        confirmation_status = COALESCE($13, twilio_voice_sessions.confirmation_status),
        status = CASE
          WHEN $13 = 'CANCELLED' THEN 'CANCELLED'
          WHEN twilio_voice_sessions.status IN ('COMPLETED', 'CANCELLED') THEN twilio_voice_sessions.status
          ELSE 'IN_PROGRESS'
        END,
        auth_method = COALESCE(EXCLUDED.auth_method, twilio_voice_sessions.auth_method),
        verified_call_status = COALESCE(EXCLUDED.verified_call_status, twilio_voice_sessions.verified_call_status),
        call_duration_seconds = COALESCE(EXCLUDED.call_duration_seconds, twilio_voice_sessions.call_duration_seconds),
        collected_data = CASE
          WHEN $17::jsonb IS NOT NULL THEN twilio_voice_sessions.collected_data || $17::jsonb
          ELSE twilio_voice_sessions.collected_data
        END,
        updated_at = NOW()`,
      [
        crypto.randomUUID(),
        tokenHash,
        callSid,
        farmerId,
        groupId,
        fieldCount,
        phone.e164,
        phone.normalized10,
        lang || 'en',
        stage,
        svc ? String(svc) : null,
        dateOpt ? String(dateOpt) : null,
        confirmationStatus,
        authMethod,
        verifiedCall?.status || String(reqBody.CallStatus || '').toLowerCase() || null,
        verifiedCall?.duration ?? (reqBody.CallDuration ? parseInt(String(reqBody.CallDuration), 10) || null : null),
        collectedData ? JSON.stringify(collectedData) : null,
        expiresAt,
      ]
    );
  } catch (err) {
    console.warn('[twilio-ivr] Non-blocking session tracking warning:', err.message);
  }
}

/**
 * Transactional persistence of a confirmed Twilio Voice inquiry or callback request.
 * Strictly deduplicated by external_call_id / call_sid.
 */
export async function persistVoiceBookingInquiry({
  reqBody = {},
  verifiedCall = null,
  authMethod = null,
  lang = 'en',
  svc = null,
  dateOpt = '4',
  qty = '',
  unitOpt = '3',
  isCallbackOnly = false,
}) {
  const effectiveBody = verifiedCall
    ? {
        ...reqBody,
        CallSid: verifiedCall.sid,
        From: verifiedCall.from,
        To: verifiedCall.to,
        Direction: verifiedCall.direction,
        CallStatus: verifiedCall.status,
        CallDuration: verifiedCall.duration ?? reqBody.CallDuration,
      }
    : reqBody;
  const callSid = String(effectiveBody.CallSid || '').trim();
  if (!callSid) {
    const err = new Error('CallSid is required to persist a voice inquiry');
    err.statusCode = 400;
    err.code = 'MISSING_CALL_SID';
    throw err;
  }

  const l = safeLang(lang);
  const { sourceField, direction, phone } = resolveFarmerPhoneFromCall(effectiveBody);
  const svcInfo = svc ? SERVICE_MENU_MAP[svc] : null;
  const serviceRow = svcInfo ? await lookupServiceByCode(svcInfo.code) : null;
  const dateInfo = resolvePreferredDateRange(dateOpt);

  const numericQty = qty !== '' && qty !== '*' && /^\d+(\.\d+)?$/.test(String(qty).trim())
    ? parseFloat(String(qty).trim())
    : null;

  let measurementUnit = null;
  let durationValue = null;
  let durationUnit = null;
  const missingFields = [];

  if (isCallbackOnly) {
    missingFields.push('requested_service', 'preferred_date', 'field_id', 'estimated_quantity');
  } else if (svcInfo) {
    if (dateInfo.code === 'DISCUSS_WITH_MANAGER') {
      missingFields.push('preferred_date');
    }
    if (svcInfo.mode === 'HOURS') {
      durationValue = numericQty && numericQty > 0 ? numericQty : null;
      durationUnit = 'HOUR';
      if (!durationValue) missingFields.push('duration_value');
    } else if (svcInfo.mode === 'DAYS') {
      durationValue = numericQty && numericQty > 0 ? numericQty : null;
      durationUnit = 'DAY';
      if (!durationValue) missingFields.push('duration_value');
    } else {
      const unitObj = UNIT_OPTIONS[unitOpt] || UNIT_OPTIONS[3];
      measurementUnit = numericQty && numericQty > 0 ? unitObj.code : null;
      if (!numericQty || numericQty <= 0) {
        missingFields.push('estimated_quantity');
      } else if (unitObj.code === 'BIGHA') {
        // NEVER invent a bigha-to-acre conversion factor
        missingFields.push('unit_conversion_required');
      } else if (unitObj.code === 'UNSPECIFIED') {
        missingFields.push('measurement_unit');
      }
    }
  }

  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Duplicate check by call_sid
    const existingInq = await client.query(
      `SELECT id, code, farmer_id, status, lifecycle_stage FROM inquiries WHERE external_call_id = $1 LIMIT 1`,
      [callSid]
    );
    if (existingInq.rows.length > 0) {
      await client.query('COMMIT');
      return {
        deduplicated: true,
        inquiryId: existingInq.rows[0].id,
        inquiryCode: existingInq.rows[0].code,
        farmerId: existingInq.rows[0].farmer_id,
      };
    }

    // Identify farmer using the resolved phone (To for outbound calls!)
    let farmer = null;
    let fieldCount = 0;
    let singleFieldId = null;

    if (phone.normalized10 && phone.normalized10 !== 'UNKNOWN') {
      const fRes = await client.query(
        `SELECT f.id, f.code, f.full_name, f.phone, f.village_id, v.name AS village_name, v.district
         FROM farmers f
         LEFT JOIN villages v ON v.id = f.village_id
         WHERE f.is_active = true
           AND (
             RIGHT(REGEXP_REPLACE(COALESCE(f.phone, ''), '\\D', '', 'g'), 10) = $1
             OR RIGHT(REGEXP_REPLACE(COALESCE(f.alternate_phone, ''), '\\D', '', 'g'), 10) = $1
           )
         LIMIT 1`,
        [phone.normalized10]
      );
      farmer = fRes.rows[0] || null;
    }

    if (farmer) {
      const [fldRes, grpRes] = await Promise.all([
        client.query(`SELECT id FROM fields WHERE farmer_id = $1::uuid AND is_active = true`, [farmer.id]),
        client.query(
          `SELECT fg.id, fg.name FROM farmer_group_members fgm
           JOIN farmer_groups fg ON fg.id = fgm.group_id
           WHERE fgm.farmer_id = $1::uuid AND fgm.is_active = true LIMIT 1`,
          [farmer.id]
        ),
      ]);
      farmer.group_id = grpRes.rows[0]?.id || null;
      farmer.group_name = grpRes.rows[0]?.name || null;
      fieldCount = fldRes.rows.length;
      if (fieldCount === 1) {
        singleFieldId = fldRes.rows[0].id;
      } else if (fieldCount > 1) {
        missingFields.push('field_id');
      } else {
        missingFields.push('field_registration_required');
      }
    } else {
      missingFields.push('farmer_verification_required');
    }

    const inquiryId = crypto.randomUUID();
    const callLogId = crypto.randomUUID();
    const callbackTaskId = crypto.randomUUID();
    const inquiryCode = generateBusinessCode('INQ');
    const taskCode = generateBusinessCode('CBK');

    const extractedData = {
      source: 'TWILIO_VOICE',
      callSid,
      authMethod: authMethod || 'TWILIO_SIGNATURE',
      direction,
      phoneSourceField: sourceField,
      language: l,
      serviceCode: svcInfo?.code || null,
      serviceName: svcInfo?.en || null,
      datePreference: dateInfo.code,
      quantity: numericQty,
      measurementUnit,
      durationValue,
      durationUnit,
      isCallbackOnly,
      farmerMatched: Boolean(farmer),
      farmerFieldCount: fieldCount,
      farmerGroupId: farmer?.group_id || null,
      farmerGroupName: farmer?.group_name || null,
    };

    const notes = isCallbackOnly
      ? `Twilio Voice IVR callback request (${l.toUpperCase()}). CallSid: ${callSid}. Verify requirements with farmer.`
      : `Twilio Voice IVR booking request (${l.toUpperCase()}): ${svcInfo?.en || 'Service'}, Date: ${dateInfo.en}${
          numericQty ? `, Qty: ${numericQty} ${measurementUnit || durationUnit || ''}` : ''
        }. Pending manager verification — do not auto-confirm.`;

    const uniqueMissing = Array.from(new Set(missingFields));

    const inqRes = await client.query(
      `INSERT INTO inquiries (
        id, code, source, status, lifecycle_stage, phone, caller_name, received_at,
        farmer_id, village_id, field_id, farmer_group_id, district, requested_service_id,
        preferred_date_start, preferred_date_end,
        estimated_quantity, measurement_unit, duration_value, duration_unit,
        notes, provider, external_call_id, detected_language,
        extracted_data, missing_fields, ai_processing_status,
        is_simulated, is_read, created_at, updated_at
      ) VALUES (
        $1::uuid, $2, 'PHONE_CALL'::"InquirySource", 'NEW'::"InquiryStatus", 'PENDING_VERIFICATION',
        $3, $4, NOW(),
        $5::uuid, $6::uuid, $7::uuid, $8::uuid, $9, $10::uuid,
        $11::timestamptz, $12::timestamptz,
        $13::numeric, $14, $15::numeric, $16,
        $17, 'TWILIO_VOICE', $18, $19,
        $20::jsonb, $21::jsonb, $22,
        false, false, NOW(), NOW()
      )
      ON CONFLICT (external_call_id) WHERE external_call_id IS NOT NULL
      DO UPDATE SET updated_at = NOW()
      RETURNING id, code`,
      [
        inquiryId,
        inquiryCode,
        phone.e164,
        farmer?.full_name || null,
        farmer?.id || null,
        farmer?.village_id || null,
        singleFieldId,
        farmer?.group_id || null,
        farmer?.district || null,
        serviceRow?.id || null,
        dateInfo.start,
        dateInfo.end,
        svcInfo?.mode === 'AREA' && numericQty ? numericQty : null,
        measurementUnit,
        durationValue,
        durationUnit,
        notes,
        callSid,
        l,
        JSON.stringify(extractedData),
        JSON.stringify(uniqueMissing),
        isCallbackOnly ? 'CALLBACK_REQUESTED' : 'VOICE_IVR_COMPLETED',
      ]
    );

    const savedInq = inqRes.rows[0];

    await client.query(
      `INSERT INTO call_logs (
        id, provider, call_sid, direction, call_from_raw, call_from_normalized,
        call_to, call_status, duration_seconds, farmer_id, inquiry_id,
        is_missed_call, is_simulated, raw_payload, started_at, created_at, updated_at
      ) VALUES (
        $1::uuid, 'TWILIO_VOICE', $2, $3, $4, $5,
        $6, $7, $8, $9::uuid, $10::uuid,
        false, false, $11::jsonb, NOW(), NOW(), NOW()
      )
      ON CONFLICT (call_sid) DO UPDATE SET
        inquiry_id = COALESCE(call_logs.inquiry_id, EXCLUDED.inquiry_id),
        farmer_id = COALESCE(call_logs.farmer_id, EXCLUDED.farmer_id),
        updated_at = NOW()`,
      [
        callLogId,
        callSid,
        direction,
        String(effectiveBody.From || phone.raw || ''),
        phone.normalized10,
        String(effectiveBody.To || phone.e164 || ''),
        String(effectiveBody.CallStatus || 'completed').toLowerCase(),
        effectiveBody.CallDuration ? parseInt(String(effectiveBody.CallDuration), 10) || null : null,
        farmer?.id || null,
        savedInq.id,
        JSON.stringify({ ...extractedData, rawDirection: effectiveBody.Direction || null }),
      ]
    );

    await client.query(
      `INSERT INTO callback_tasks (
        id, task_code, provider, call_sid, inquiry_id, farmer_id,
        caller_phone, caller_name, status, priority, notes, is_simulated,
        created_at, updated_at
      ) VALUES (
        $1::uuid, $2, 'TWILIO_VOICE', $3, $4::uuid, $5::uuid,
        $6, $7, 'PENDING', $8, $9, false,
        NOW(), NOW()
      )
      ON CONFLICT DO NOTHING`,
      [
        callbackTaskId,
        taskCode,
        callSid,
        savedInq.id,
        farmer?.id || null,
        phone.e164,
        farmer?.full_name || null,
        isCallbackOnly ? 'HIGH' : 'MEDIUM',
        notes,
      ]
    );

    await client.query(
      `UPDATE twilio_voice_sessions
       SET status = 'COMPLETED',
           current_stage = 'COMPLETED',
           confirmation_status = 'CONFIRMED',
           inquiry_id = $2::uuid,
           farmer_id = COALESCE(farmer_id, $4::uuid),
           farmer_group_id = COALESCE(farmer_group_id, $5::uuid),
           field_count = COALESCE(field_count, $6),
           auth_method = COALESCE($7, auth_method),
           collected_data = $3::jsonb,
           consumed_at = NOW(),
           updated_at = NOW()
       WHERE call_sid = $1`,
      [
        callSid,
        savedInq.id,
        JSON.stringify(extractedData),
        farmer?.id || null,
        farmer?.group_id || null,
        fieldCount,
        authMethod || 'TWILIO_SIGNATURE',
      ]
    );

    await client.query('COMMIT');

    // Non-blocking notification to Booking Manager
    try {
      const dedupeKey = `twilio-voice:${callSid}`;
      const existingNtf = await prisma.notification.findUnique({ where: { dedupeKey } });
      if (!existingNtf) {
        const who = farmer ? `${farmer.full_name} (${farmer.code})` : `Unknown (${phone.e164})`;
        await prisma.notification.create({
          data: {
            code: generateBusinessCode('NTF'),
            eventType: isCallbackOnly ? 'TWILIO_VOICE_CALLBACK' : 'TWILIO_VOICE_BOOKING_INQUIRY',
            channel: 'IN_APP',
            language: l,
            recipientType: 'BOOKING_MANAGER',
            recipientName: 'Booking Manager',
            recipientAddress: process.env.BOOKING_MANAGER_PHONE || null,
            subject: isCallbackOnly ? `Voice Callback: ${who}` : `Voice Inquiry: ${svcInfo?.en || 'Service'} — ${who}`,
            message: notes,
            status: 'SENT',
            providerName: 'TWILIO_VOICE',
            triggerModule: 'telephony-twilio-voice',
            sourceEntityType: 'Inquiry',
            sourceEntityId: savedInq.id,
            dedupeKey,
            metadata: extractedData,
            sentAt: new Date(),
          },
        });
      }
    } catch (ntfErr) {
      console.warn('[twilio-ivr] Non-blocking notification error:', ntfErr.message);
    }

    return {
      deduplicated: false,
      inquiryId: savedInq.id,
      inquiryCode: savedInq.code,
      farmerId: farmer?.id || null,
      farmerName: farmer?.full_name || null,
      missingFields: uniqueMissing,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
