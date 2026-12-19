import twilio from 'twilio';
import { getPublicBaseUrl } from './twilioVoice.service.js';

const VOICE_NAME = 'Polly.Aditi';
const MAX_MENU_REPEATS = 2;

const MENU_TEXT = {
  en: {
    prompt:
      'Press 1 for Tractor and Rotavator. ' +
      'Press 2 for Seed Drill. ' +
      'Press 3 for Combine Harvester. ' +
      'Press 4 for Straw Reaper. ' +
      'Press 5 for small agricultural tools. ' +
      'Press 6 to request a manager callback. ' +
      'Press 7 to repeat this menu. ' +
      'Press 0 to exit.',
    timeout: 'We did not receive your selection. Thank you for calling KrishiSetu. Goodbye.',
    exit: 'Thank you for calling KrishiSetu. Goodbye.',
    invalid: (d) => `Invalid selection ${d}. `,
    invalidFinal: 'Invalid selection received again. Thank you for calling KrishiSetu. Goodbye.',
    maxRepeats: 'Maximum menu repeats reached. Our booking manager will assist you when you call again. Goodbye.',
    options: {
      1: 'You selected Tractor and Rotavator.',
      2: 'You selected Seed Drill.',
      3: 'You selected Combine Harvester.',
      4: 'You selected Straw Reaper.',
      5: 'You selected small agricultural tools.',
      6: 'You requested a manager callback.',
    },
    phase1aNote: 'Phase 1A keypad verification is successful. No booking or inquiry has been saved yet. Thank you for choosing KrishiSetu. Goodbye.',
  },
  hi: {
    prompt:
      'ट्रैक्टर और रोटावेटर के लिए 1 दबाएं। ' +
      'सीड ड्रिल के लिए 2 दबाएं। ' +
      'कंबाइन हार्वेस्टर के लिए 3 दबाएं। ' +
      'स्ट्रॉ रीपर के लिए 4 दबाएं। ' +
      'छोटे कृषि उपकरणों के लिए 5 दबाएं। ' +
      'मैनेजर कॉलबैक के लिए 6 दबाएं। ' +
      'मेन्यू दोबारा सुनने के लिए 7 दबाएं। ' +
      'समाप्त करने के लिए 0 दबाएं।',
    timeout: 'आपका कोई विकल्प प्राप्त नहीं हुआ। कृषि सेतु पर कॉल करने के लिए धन्यवाद। नमस्कार।',
    exit: 'कृषि सेतु पर कॉल करने के लिए धन्यवाद। नमस्कार।',
    invalid: (d) => `गलत विकल्प ${d}। `,
    invalidFinal: 'फिर से गलत विकल्प प्राप्त हुआ। कृषि सेतु पर कॉल करने के लिए धन्यवाद। नमस्कार।',
    maxRepeats: 'मेन्यू दोहराने की अधिकतम सीमा पूरी हो गई है। कृपया बाद में फिर कॉल करें। धन्यवाद।',
    options: {
      1: 'आपने ट्रैक्टर और रोटावेटर चुना है।',
      2: 'आपने सीड ड्रिल चुना है।',
      3: 'आपने कंबाइन हार्वेस्टर चुना है।',
      4: 'आपने स्ट्रॉ रीपर चुना है।',
      5: 'आपने छोटे कृषि उपकरण चुने हैं।',
      6: 'आपने मैनेजर कॉलबैक का अनुरोध किया है।',
    },
    phase1aNote: 'फेज 1ए कीपैड जांच सफल रही। अभी कोई बुकिंग या पूछताछ सहेजी नहीं गई है। कृषि सेतु चुनने के लिए धन्यवाद। नमस्कार।',
  },
};

function langCode(lang) {
  return lang === 'hi' ? 'hi-IN' : 'en-IN';
}

function maskPhone(val) {
  const s = String(val || '').trim();
  if (!s) return 'NONE';
  return s.length > 4 ? `***${s.slice(-4)}` : '***';
}

/**
 * Logs safe non-secret request diagnostics so we can inspect Twilio trial proxy behavior
 * without ever exposing Auth Token, full phone numbers, or sensitive data.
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
    `[twilio-ivr-1a] stage=${stage} method=${req.method} path=${req.originalUrl} ` +
      `sig=${sig ? 'PRESENT' : 'MISSING'} sigCheck=${sigValid} ` +
      `fwdProto=${req.headers['x-forwarded-proto'] || '-'} fwdHost=${req.headers['x-forwarded-host'] || '-'} ` +
      `ua=${String(req.headers['user-agent'] || '-').slice(0, 48)} ` +
      `CallSid=${src.CallSid || '-'} From=${maskPhone(src.From)} To=${maskPhone(src.To)} ` +
      `Digits=${src.Digits ?? '-'}`
  );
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
  const copy = MENU_TEXT[lang === 'hi' ? 'hi' : 'en'];
  const lCode = langCode(lang);
  const actionUrl = `${base}/api/webhooks/twilio/voice-ivr/menu?lang=${lang === 'hi' ? 'hi' : 'en'}&repeats=${repeats}&retry=${retry ? 1 : 0}`;
  const response = new twilio.twiml.VoiceResponse();

  const gather = response.gather({
    input: 'dtmf',
    numDigits: 1,
    timeout: 9,
    method: 'POST',
    action: actionUrl,
  });
  gather.say({ voice: VOICE_NAME, language: lCode }, `${prefixMessage}${copy.prompt}`);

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
 * Processes equipment menu Gather digit (`1`-`6`, `7` repeat, `0` exit).
 * Phase 1A: strictly read-only acknowledgement (NO DB mutations until live keypad test verified!).
 */
export function handleEquipmentMenuGather({ req, digits, lang = 'en', repeats = 0, retry = false }) {
  const safeLang = lang === 'hi' ? 'hi' : 'en';
  const copy = MENU_TEXT[safeLang];
  const lCode = langCode(safeLang);
  const d = String(digits ?? '').trim();

  if (copy.options[d]) {
    const response = new twilio.twiml.VoiceResponse();
    response.say({ voice: VOICE_NAME, language: lCode }, `${copy.options[d]} ${copy.phase1aNote}`);
    response.hangup();
    return { lang: safeLang, digits: d, outcome: 'MENU_SELECTED_READONLY', twiml: response.toString() };
  }

  if (d === '0') {
    const response = new twilio.twiml.VoiceResponse();
    response.say({ voice: VOICE_NAME, language: lCode }, copy.exit);
    response.hangup();
    return { lang: safeLang, digits: d, outcome: 'EXIT', twiml: response.toString() };
  }

  if (d === '7') {
    if (repeats < MAX_MENU_REPEATS) {
      return {
        lang: safeLang,
        digits: d,
        outcome: 'REPEAT_MENU',
        twiml: buildEquipmentMenuTwiml({ req, lang: safeLang, repeats: repeats + 1, retry: false }),
      };
    }
    const response = new twilio.twiml.VoiceResponse();
    response.say({ voice: VOICE_NAME, language: lCode }, copy.maxRepeats);
    response.hangup();
    return { lang: safeLang, digits: d, outcome: 'MAX_REPEATS_HANGUP', twiml: response.toString() };
  }

  if (!d) {
    const response = new twilio.twiml.VoiceResponse();
    response.say({ voice: VOICE_NAME, language: lCode }, copy.timeout);
    response.hangup();
    return { lang: safeLang, digits: '', outcome: 'MENU_TIMEOUT', twiml: response.toString() };
  }

  if (!retry) {
    return {
      lang: safeLang,
      digits: d,
      outcome: 'MENU_INVALID_REPROMPT',
      twiml: buildEquipmentMenuTwiml({
        req,
        lang: safeLang,
        repeats,
        retry: true,
        prefixMessage: copy.invalid(d),
      }),
    };
  }

  const response = new twilio.twiml.VoiceResponse();
  response.say({ voice: VOICE_NAME, language: lCode }, copy.invalidFinal);
  response.hangup();
  return { lang: safeLang, digits: d, outcome: 'MENU_INVALID_HANGUP', twiml: response.toString() };
}
