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
