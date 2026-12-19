import express from 'express';
import rateLimit from 'express-rate-limit';
import { verifyTwilioSignatureMiddleware, handleTwilioWhatsappPhase0 } from './twilioWhatsapp.service.js';

export const twilioWhatsappRouter = express.Router();

const waLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

twilioWhatsappRouter.use(waLimiter);

// POST /api/webhooks/twilio/whatsapp
twilioWhatsappRouter.post('/whatsapp', verifyTwilioSignatureMiddleware, async (req, res) => {
  try {
    const result = await handleTwilioWhatsappPhase0(req);
    return res.status(200).type('text/xml; charset=utf-8').send(result.twiml);
  } catch (err) {
    return res.status(err.statusCode || 500).type('text/plain').send(err.message || 'Webhook error');
  }
});
