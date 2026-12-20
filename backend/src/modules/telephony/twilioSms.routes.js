import express from 'express';
import rateLimit from 'express-rate-limit';
import { verifyTwilioVoiceSignature } from './twilioVoice.service.js';
import { handleTwilioSmsStatusCallback } from './twilioSms.service.js';

export const twilioSmsWebhookRouter = express.Router();

const smsLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

twilioSmsWebhookRouter.use(smsLimiter);

/**
 * Signed Twilio SMS status callback webhook.
 * POST /api/webhooks/twilio/sms-status
 */
twilioSmsWebhookRouter.post('/sms-status', verifyTwilioVoiceSignature, async (req, res) => {
  try {
    const result = await handleTwilioSmsStatusCallback(req.body || {});
    return res.status(200).json({ success: true, ...result });
  } catch (err) {
    console.error('[twilio-sms] Status callback error:', err.message);
    return res.status(500).json({ success: false, message: 'Failed to process SMS status callback' });
  }
});
