import express from 'express';
import rateLimit from 'express-rate-limit';
import { verifyTwilioVoiceSignature } from './twilioVoice.service.js';
import {
  logSafeTrialRequestDiagnostics,
  buildLanguageSelectionTwiml,
  handleLanguageGather,
  handleEquipmentMenuGather,
} from './twilioVoiceIvr.service.js';

export const twilioVoiceIvrRouter = express.Router();

const ivrLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

twilioVoiceIvrRouter.use(ivrLimiter);

/**
 * Phase 1A read-only entry endpoint (allows unsigned Twilio Console reachability check;
 * performs ZERO database reads/writes and returns only bilingual language selection TwiML).
 * GET  /api/webhooks/twilio/voice-ivr
 * POST /api/webhooks/twilio/voice-ivr
 */
function handleIvrEntry(req, res) {
  logSafeTrialRequestDiagnostics(req, 'ENTRY');
  const twiml = buildLanguageSelectionTwiml({ req, retry: false });
  return res.status(200).type('text/xml; charset=utf-8').send(twiml);
}

twilioVoiceIvrRouter.get('/voice-ivr', handleIvrEntry);
twilioVoiceIvrRouter.post('/voice-ivr', handleIvrEntry);

/**
 * Phase 1A language keypad handler — strictly enforces official Twilio SDK signature validation.
 * POST /api/webhooks/twilio/voice-ivr/language
 */
twilioVoiceIvrRouter.post(
  '/voice-ivr/language',
  (req, _res, next) => {
    logSafeTrialRequestDiagnostics(req, 'LANGUAGE');
    next();
  },
  verifyTwilioVoiceSignature,
  (req, res) => {
    const digits = req.body?.Digits ?? req.query?.Digits ?? '';
    const retry = String(req.query?.retry || '') === '1';
    const result = handleLanguageGather({ req, digits, retry });
    return res.status(200).type('text/xml; charset=utf-8').send(result.twiml);
  }
);

/**
 * Phase 1A equipment menu keypad handler — strictly enforces official Twilio SDK signature validation.
 * POST /api/webhooks/twilio/voice-ivr/menu
 */
twilioVoiceIvrRouter.post(
  '/voice-ivr/menu',
  (req, _res, next) => {
    logSafeTrialRequestDiagnostics(req, 'MENU');
    next();
  },
  verifyTwilioVoiceSignature,
  (req, res) => {
    const digits = req.body?.Digits ?? req.query?.Digits ?? '';
    const lang = String(req.query?.lang || 'en') === 'hi' ? 'hi' : 'en';
    const repeats = parseInt(String(req.query?.repeats || '0'), 10) || 0;
    const retry = String(req.query?.retry || '') === '1';
    const result = handleEquipmentMenuGather({ req, digits, lang, repeats, retry });
    return res.status(200).type('text/xml; charset=utf-8').send(result.twiml);
  }
);
