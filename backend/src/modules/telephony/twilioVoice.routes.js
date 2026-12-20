import express from 'express';
import rateLimit from 'express-rate-limit';
import twilio from 'twilio';
import {
  verifyTwilioVoiceSignature,
  getPublicBaseUrl,
  buildVoiceGreetingTwiml,
  buildVoiceGatherResponseTwiml,
} from './twilioVoice.service.js';

export const twilioVoiceRouter = express.Router();

const voiceLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

twilioVoiceRouter.use(voiceLimiter);

const STATIC_DIAGNOSTIC_TWIML = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>Welcome to KrishiSetu. Your custom voice integration is working.</Say>
  <Hangup/>
</Response>`;

// Public harmless static diagnostic endpoint (unsigned allowed ONLY here)
// GET /api/webhooks/twilio/voice-test
// POST /api/webhooks/twilio/voice-test
function handleVoiceDiagnosticTest(_req, res) {
  return res.status(200).type('text/xml; charset=utf-8').send(STATIC_DIAGNOSTIC_TWIML);
}

twilioVoiceRouter.get('/voice-test', handleVoiceDiagnosticTest);
twilioVoiceRouter.post('/voice-test', handleVoiceDiagnosticTest);

// ─────────────────────────────────────────────────────────────────────────────
// Isolated Read-Only Diagnostic Bilingual IVR (unsigned allowed ONLY here:
// ZERO DB access, ZERO mutations, ZERO sensitive data, ZERO outbound calls)
// ─────────────────────────────────────────────────────────────────────────────
const DIAG_VOICE = 'Polly.Aditi';

function handleDiagIvrEntry(req, res) {
  const base = getPublicBaseUrl(req);
  const response = new twilio.twiml.VoiceResponse();
  const gather = response.gather({
    input: 'dtmf',
    numDigits: 1,
    timeout: 8,
    method: 'POST',
    action: `${base}/api/webhooks/twilio/voice-ivr-test/language`,
  });
  gather.say({ voice: DIAG_VOICE, language: 'en-IN' }, 'Welcome to KrishiSetu.');
  gather.say({ voice: DIAG_VOICE, language: 'hi-IN' }, 'हिंदी के लिए एक दबाएं।');
  gather.say({ voice: DIAG_VOICE, language: 'en-IN' }, 'For English, press two.');

  response.say({ voice: DIAG_VOICE, language: 'en-IN' }, 'No input received. Thank you for calling KrishiSetu. Goodbye.');
  response.hangup();
  return res.status(200).type('text/xml; charset=utf-8').send(response.toString());
}

function handleDiagIvrLanguage(req, res) {
  const base = getPublicBaseUrl(req);
  const digits = String(req.body?.Digits ?? req.query?.Digits ?? '').trim();
  const response = new twilio.twiml.VoiceResponse();

  if (digits === '1') {
    const gather = response.gather({
      input: 'dtmf',
      numDigits: 1,
      timeout: 8,
      method: 'POST',
      action: `${base}/api/webhooks/twilio/voice-ivr-test/equipment?lang=hi`,
    });
    gather.say(
      { voice: DIAG_VOICE, language: 'hi-IN' },
      'आपने हिंदी भाषा चुनी है। ' +
        'ट्रैक्टर के लिए एक दबाएं। ' +
        'सीड ड्रिल के लिए दो दबाएं। ' +
        'हार्वेस्टर के लिए तीन दबाएं। ' +
        'कॉलबैक के लिए चार दबाएं।'
    );
    response.say({ voice: DIAG_VOICE, language: 'hi-IN' }, 'कोई विकल्प प्राप्त नहीं हुआ। कृषि सेतु पर कॉल करने के लिए धन्यवाद। नमस्कार।');
    response.hangup();
    return res.status(200).type('text/xml; charset=utf-8').send(response.toString());
  }

  if (digits === '2') {
    const gather = response.gather({
      input: 'dtmf',
      numDigits: 1,
      timeout: 8,
      method: 'POST',
      action: `${base}/api/webhooks/twilio/voice-ivr-test/equipment?lang=en`,
    });
    gather.say(
      { voice: DIAG_VOICE, language: 'en-IN' },
      'You selected English. ' +
        'Press one for tractor. ' +
        'Press two for seed drill. ' +
        'Press three for harvester. ' +
        'Press four to request a callback.'
    );
    response.say({ voice: DIAG_VOICE, language: 'en-IN' }, 'No input received. Thank you for calling KrishiSetu. Goodbye.');
    response.hangup();
    return res.status(200).type('text/xml; charset=utf-8').send(response.toString());
  }

  response.say({ voice: DIAG_VOICE, language: 'en-IN' }, 'Invalid language selection. Thank you for calling KrishiSetu. Goodbye.');
  response.hangup();
  return res.status(200).type('text/xml; charset=utf-8').send(response.toString());
}

function handleDiagIvrEquipment(req, res) {
  const digits = String(req.body?.Digits ?? req.query?.Digits ?? '').trim();
  const lang = String(req.query?.lang || 'en') === 'hi' ? 'hi' : 'en';
  const response = new twilio.twiml.VoiceResponse();

  const labels = {
    hi: {
      1: 'आपने ट्रैक्टर चुना है।',
      2: 'आपने सीड ड्रिल चुना है।',
      3: 'आपने हार्वेस्टर चुना है।',
      4: 'आपने कॉलबैक का अनुरोध किया है।',
      end: 'डायग्नोस्टिक कीपैड जांच सफल रही। कोई बुकिंग सहेजी नहीं गई है। धन्यवाद।',
      invalid: 'गलत विकल्प। कृषि सेतु पर कॉल करने के लिए धन्यवाद।',
    },
    en: {
      1: 'You selected tractor.',
      2: 'You selected seed drill.',
      3: 'You selected harvester.',
      4: 'You requested a callback.',
      end: 'Diagnostic keypad test succeeded. No booking was saved. Thank you.',
      invalid: 'Invalid selection. Thank you for calling KrishiSetu.',
    },
  };

  const copy = labels[lang];
  const lCode = lang === 'hi' ? 'hi-IN' : 'en-IN';
  response.say({ voice: DIAG_VOICE, language: lCode }, copy[digits] ? `${copy[digits]} ${copy.end}` : copy.invalid);
  response.hangup();
  return res.status(200).type('text/xml; charset=utf-8').send(response.toString());
}

twilioVoiceRouter.get('/voice-ivr-test', handleDiagIvrEntry);
twilioVoiceRouter.post('/voice-ivr-test', handleDiagIvrEntry);
twilioVoiceRouter.get('/voice-ivr-test/language', handleDiagIvrLanguage);
twilioVoiceRouter.post('/voice-ivr-test/language', handleDiagIvrLanguage);
twilioVoiceRouter.get('/voice-ivr-test/equipment', handleDiagIvrEquipment);
twilioVoiceRouter.post('/voice-ivr-test/equipment', handleDiagIvrEquipment);

// POST /api/webhooks/twilio/voice
twilioVoiceRouter.post('/voice', verifyTwilioVoiceSignature, (req, res) => {
  const publicBaseUrl = getPublicBaseUrl(req);
  const callSid = req.body?.CallSid || req.query?.CallSid || null;
  console.info(`[twilio-voice] Incoming voice webhook CallSid=${callSid || 'UNKNOWN'} actionBase=${publicBaseUrl}`);
  const twiml = buildVoiceGreetingTwiml({ publicBaseUrl });
  return res.status(200).type('text/xml; charset=utf-8').send(twiml);
});

// POST /api/webhooks/twilio/voice/gather
twilioVoiceRouter.post('/voice/gather', verifyTwilioVoiceSignature, (req, res) => {
  const publicBaseUrl = getPublicBaseUrl(req);
  const digits = req.body?.Digits ?? req.query?.Digits ?? '';
  const callSid = req.body?.CallSid ?? req.query?.CallSid ?? null;
  const retry = String(req.query?.retry || '') === '1';

  const result = buildVoiceGatherResponseTwiml({
    digits,
    callSid,
    retry,
    publicBaseUrl,
  });

  return res.status(200).type('text/xml; charset=utf-8').send(result.twiml);
});
