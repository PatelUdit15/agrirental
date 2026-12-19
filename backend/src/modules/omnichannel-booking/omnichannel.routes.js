import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { uuidParamSchema } from '../../shared/validators.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import * as svc from './omnichannel.service.js';
import { transcribeAudioIfConfigured, extractStructuredBookingFromText } from './voiceNlp.service.js';

const router = Router();

const webhookSchema = z.object({
  provider: z.string().trim().max(60).optional().default('SANDBOX'),
  externalEventId: z.string().trim().max(160).optional(),
  phone: z.string().trim().max(30).optional(),
  callerName: z.string().trim().max(150).optional().nullable(),
  transcript: z.string().trim().max(2000).optional().nullable(),
  message: z.string().trim().max(2000).optional().nullable(),
  audioUrl: z.string().trim().max(500).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  isSimulated: z.boolean().optional().default(true),
});

const verifyWebhookSecret = (req, res, next) => {
  const configured = process.env.OMNICHANNEL_WEBHOOK_SECRET;
  if (configured && req.headers['x-webhook-secret'] !== configured && !req.headers.authorization) {
    return res.status(401).json({ success: false, code: 'INVALID_WEBHOOK_SIGNATURE', message: 'Invalid webhook secret' });
  }
  return next();
};

// Provider-independent webhooks (supports sandbox simulator + external telephony/WhatsApp)
router.post('/webhooks/call', verifyWebhookSecret, validate({ body: webhookSchema }), asyncHandler(async (req, res) => {
  const result = await svc.ingestCommunicationWebhook({ channel: 'PHONE_CALL', eventType: 'INCOMING_CALL', data: req.body });
  return sendSuccess(res, result, result.deduplicated ? 'Duplicate webhook ignored' : 'Call request captured', result.deduplicated ? 200 : 201);
}));

router.post('/webhooks/missed-call', verifyWebhookSecret, validate({ body: webhookSchema }), asyncHandler(async (req, res) => {
  const result = await svc.ingestCommunicationWebhook({ channel: 'MISSED_CALL', eventType: 'MISSED_CALL', data: req.body });
  return sendSuccess(res, result, result.deduplicated ? 'Duplicate missed-call ignored' : 'Missed call logged & callback task created', result.deduplicated ? 200 : 201);
}));

router.post('/webhooks/whatsapp', verifyWebhookSecret, validate({ body: webhookSchema }), asyncHandler(async (req, res) => {
  const channel = req.body.audioUrl ? 'WHATSAPP_VOICE' : 'WHATSAPP_TEXT';
  const result = await svc.ingestCommunicationWebhook({ channel, eventType: 'WHATSAPP_MESSAGE', data: req.body });
  return sendSuccess(res, result, result.deduplicated ? 'Duplicate WhatsApp message ignored' : 'WhatsApp request processed', result.deduplicated ? 200 : 201);
}));

// Authenticated staff endpoints
router.use(authenticate);

router.get('/dashboard', asyncHandler(async (req, res) => {
  const data = await svc.getOmnichannelDashboard(req.query);
  return sendSuccess(res, data, 'Booking Manager Omnichannel Dashboard loaded');
}));

router.post('/voice/extract', asyncHandler(async (req, res) => {
  const tr = await transcribeAudioIfConfigured({ audioUrl: req.body.audioUrl, transcriptHint: req.body.transcript });
  const parsed = extractStructuredBookingFromText(tr.transcript, { callerName: req.body.callerName, phone: req.body.phone });
  return sendSuccess(res, { ...tr, ...parsed }, 'Voice / Hindi text extracted to structured booking draft');
}));

router.get('/farmers/lookup', asyncHandler(async (req, res) => {
  const result = await svc.lookupFarmerByPhone(req.query.phone);
  return sendSuccess(res, result, 'Farmer lookup completed');
}));

router.post('/fields/register', asyncHandler(async (req, res) => {
  const field = await svc.registerOrVerifyField({ data: req.body, req });
  return sendSuccess(res, field, 'Field registered with district land normalization', 201);
}));

router.patch('/callbacks/:id', validate({ params: uuidParamSchema }), asyncHandler(async (req, res) => {
  const row = await svc.updateCallbackTask({ id: req.params.id, status: req.body.status, notes: req.body.notes, req });
  return sendSuccess(res, row, 'Callback task updated');
}));

router.post('/bookings/:id/transition', validate({ params: uuidParamSchema }), asyncHandler(async (req, res) => {
  const resObj = await svc.transitionBookingStatus({ bookingId: req.params.id, toStatus: req.body.toStatus, reason: req.body.reason, req });
  return sendSuccess(res, resObj, 'Booking status transitioned');
}));

router.post('/bookings/:id/allocate', validate({ params: uuidParamSchema }), asyncHandler(async (req, res) => {
  const resObj = await svc.allocateBookingResources({ bookingId: req.params.id, req });
  return sendSuccess(res, resObj, resObj.allocated ? 'Resources allocated explainably' : 'Placed in waitlist');
}));

router.post('/group-bookings/bulk', asyncHandler(async (req, res) => {
  const resObj = await svc.createBulkGroupBooking({ data: req.body, req });
  return sendSuccess(res, resObj, 'Bulk Sarpanch group booking created', 201);
}));

router.post('/notifications/hindi', requirePermissions('notifications:send'), asyncHandler(async (req, res) => {
  const ntf = await svc.sendHindiBookingNotification({ ...req.body, req });
  return sendSuccess(res, ntf, 'Hindi booking notification dispatched', 201);
}));

export default router;
