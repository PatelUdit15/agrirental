import express from 'express';
import rateLimit from 'express-rate-limit';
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
