import express from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate } from '../../middleware/auth.js';
import { requireRoles } from '../../middleware/rbac.js';
import { ROLES } from '../../config/constants.js';
import { sendSuccess, sendError } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import {
  verifyExotelWebhookAuth,
  handleIncomingVoiceWebhook,
  handleCallStatusWebhook,
  getExotelConfigStatus,
  getCommunicationInbox,
  updateCallbackTask,
} from './exotel.service.js';
import {
  getTwilioVoiceConfigStatus,
  listVoiceInquiries,
  listVoiceSessions,
  createManagerVoiceSession,
  reviewVoiceInquiry,
  getSessionTwimlPreview,
} from './twilioVoiceSession.service.js';
import {
  getTwilioSmsConfigStatus,
  previewSmsMessage,
  sendAuthorizedTwilioSms,
  listSmsHistory,
  refreshSmsDeliveryStatus,
} from './twilioSms.service.js';

// Public Exotel webhook router (mounted at /api/webhooks/exotel)
export const exotelWebhookRouter = express.Router();

const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
});

exotelWebhookRouter.use(webhookLimiter);
exotelWebhookRouter.use(verifyExotelWebhookAuth);

async function voiceHandler(req, res) {
  try {
    const result = await handleIncomingVoiceWebhook(req);
    return sendSuccess(res, result, result.deduplicated ? 'Duplicate webhook ignored' : 'Callback request recorded', 200);
  } catch (err) {
    return sendError(res, err.statusCode || 500, err.code || 'EXOTEL_WEBHOOK_ERROR', err.message);
  }
}

async function statusHandler(req, res) {
  try {
    const result = await handleCallStatusWebhook(req);
    return sendSuccess(res, result, 'Call status processed', 200);
  } catch (err) {
    return sendError(res, err.statusCode || 500, err.code || 'EXOTEL_STATUS_ERROR', err.message);
  }
}

// Exotel Passthru applets use HTTP GET by default; POST also supported for flexibility
exotelWebhookRouter.get('/voice', voiceHandler);
exotelWebhookRouter.post('/voice', voiceHandler);
exotelWebhookRouter.get('/call-status', statusHandler);
exotelWebhookRouter.post('/call-status', statusHandler);

// Protected Booking Manager Telephony API router (mounted at /api/v1/telephony)
export const telephonyApiRouter = express.Router();
telephonyApiRouter.use(authenticate);

const BOOKING_ACCESS = requireRoles(
  ROLES.SUPER_ADMIN,
  ROLES.BOOKING_MANAGER,
  ROLES.FLEET_MANAGER,
  ROLES.INVENTORY_MANAGER
);

telephonyApiRouter.get(
  '/status',
  BOOKING_ACCESS,
  asyncHandler(async (_req, res) => {
    sendSuccess(res, getExotelConfigStatus(), 'Telephony provider status loaded');
  })
);

telephonyApiRouter.get(
  '/inbox',
  BOOKING_ACCESS,
  asyncHandler(async (req, res) => {
    const data = await getCommunicationInbox({ status: req.query.status, limit: req.query.limit });
    sendSuccess(res, data, 'Communication inbox loaded');
  })
);

telephonyApiRouter.patch(
  '/callbacks/:id',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.BOOKING_MANAGER),
  asyncHandler(async (req, res) => {
    const updated = await updateCallbackTask(req.params.id, req.body || {}, req.user);
    sendSuccess(res, updated, 'Callback task updated');
  })
);

// Twilio Voice Phase 2 Booking Manager endpoints
telephonyApiRouter.get(
  '/twilio-voice/status',
  BOOKING_ACCESS,
  asyncHandler(async (req, res) => {
    sendSuccess(res, getTwilioVoiceConfigStatus(req), 'Twilio Voice status loaded');
  })
);

telephonyApiRouter.get(
  '/twilio-voice/inquiries',
  BOOKING_ACCESS,
  asyncHandler(async (req, res) => {
    const rows = await listVoiceInquiries({ limit: req.query.limit });
    sendSuccess(res, rows, 'Twilio Voice inquiries loaded');
  })
);

telephonyApiRouter.get(
  '/twilio-voice/sessions',
  BOOKING_ACCESS,
  asyncHandler(async (req, res) => {
    const rows = await listVoiceSessions({ limit: req.query.limit });
    sendSuccess(res, rows, 'Twilio Voice sessions loaded');
  })
);

telephonyApiRouter.post(
  '/twilio-voice/sessions',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.BOOKING_MANAGER),
  asyncHandler(async (req, res) => {
    const result = await createManagerVoiceSession({
      ...(req.body || {}),
      user: req.user,
      req,
    });
    sendSuccess(res, result, 'Console-assisted voice session authorized', 201);
  })
);

telephonyApiRouter.patch(
  '/twilio-voice/inquiries/:id',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.BOOKING_MANAGER),
  asyncHandler(async (req, res) => {
    const updated = await reviewVoiceInquiry(req.params.id, req.body || {}, req.user);
    sendSuccess(res, updated, 'Voice inquiry updated');
  })
);

telephonyApiRouter.get(
  '/twilio-voice/sessions/:id/twiml-preview',
  BOOKING_ACCESS,
  asyncHandler(async (req, res) => {
    const preview = await getSessionTwimlPreview(req.params.id);
    sendSuccess(res, preview, 'Voice notification preview generated');
  })
);

// Twilio SMS Integration APIs
telephonyApiRouter.get(
  '/sms/status',
  BOOKING_ACCESS,
  asyncHandler(async (_req, res) => {
    sendSuccess(res, getTwilioSmsConfigStatus(), 'Twilio SMS configuration status loaded');
  })
);

telephonyApiRouter.get(
  '/sms/history',
  BOOKING_ACCESS,
  asyncHandler(async (req, res) => {
    const rows = await listSmsHistory({ limit: req.query.limit, status: req.query.status });
    sendSuccess(res, rows, 'Twilio SMS history loaded');
  })
);

telephonyApiRouter.post(
  '/sms/preview',
  BOOKING_ACCESS,
  asyncHandler(async (req, res) => {
    const preview = previewSmsMessage(req.body || {});
    sendSuccess(res, preview, 'SMS preview generated');
  })
);

telephonyApiRouter.post(
  '/sms/send',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.BOOKING_MANAGER),
  asyncHandler(async (req, res) => {
    const result = await sendAuthorizedTwilioSms({ ...(req.body || {}), user: req.user });
    const code = result.accepted || result.deduplicated ? 200 : 502;
    sendSuccess(
      res,
      result,
      result.deduplicated
        ? 'Duplicate SMS prevented'
        : result.accepted
        ? 'SMS submitted to Twilio (not yet marked delivered)'
        : 'Twilio rejected SMS request',
      code
    );
  })
);

telephonyApiRouter.post(
  '/sms/:id/refresh-status',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.BOOKING_MANAGER),
  asyncHandler(async (req, res) => {
    const updated = await refreshSmsDeliveryStatus(req.params.id);
    sendSuccess(res, updated, 'SMS delivery status refreshed from Twilio');
  })
);
