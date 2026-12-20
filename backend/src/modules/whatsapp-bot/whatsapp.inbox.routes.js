import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requireRoles } from '../../middleware/rbac.js';
import { ROLES } from '../../config/constants.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import {
  confirmWhatsAppBooking,
  listWhatsAppInbox,
  rejectWhatsAppBooking,
} from './whatsapp.inbox.service.js';

const router = Router();
router.use(authenticate);

const READ_ROLES = [
  ROLES.SUPER_ADMIN,
  ROLES.BOOKING_MANAGER,
  ROLES.FLEET_MANAGER,
  ROLES.ACCOUNTANT,
];
const WRITE_ROLES = [
  ROLES.SUPER_ADMIN,
  ROLES.BOOKING_MANAGER,
  ROLES.FLEET_MANAGER,
];

router.get(
  '/',
  requireRoles(...READ_ROLES),
  asyncHandler(async (req, res) => {
    const data = await listWhatsAppInbox({
      status: req.query.status,
      limit: req.query.limit,
    });
    return sendSuccess(res, data, 'WhatsApp booking inbox loaded');
  })
);

router.post(
  '/:inquiryId/confirm',
  requireRoles(...WRITE_ROLES),
  asyncHandler(async (req, res) => {
    const data = await confirmWhatsAppBooking({
      inquiryId: req.params.inquiryId,
      agreedRateOverride: req.body?.agreedRateOverride,
      notes: req.body?.notes || '',
      user: req.user,
      req,
    });
    return sendSuccess(
      res,
      data,
      data.whatsappNotified
        ? `Booking ${data.bookingCode} confirmed & WhatsApp confirmation sent`
        : `Booking ${data.bookingCode} confirmed`
    );
  })
);

router.post(
  '/:inquiryId/reject',
  requireRoles(...WRITE_ROLES),
  asyncHandler(async (req, res) => {
    const data = await rejectWhatsAppBooking({
      inquiryId: req.params.inquiryId,
      reason: req.body?.reason || 'Slot unavailable',
      user: req.user,
      req,
    });
    return sendSuccess(res, data, 'WhatsApp booking request rejected');
  })
);

export default router;
