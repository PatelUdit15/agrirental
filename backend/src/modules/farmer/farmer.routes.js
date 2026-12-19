import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/auth.js';
import { requireRoles } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { uuidParamSchema } from '../../shared/validators.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import * as svc from './farmer.service.js';
import * as v from './farmer.validation.js';

const router = Router();
router.use(authenticate);
router.use(requireRoles(ROLES.FARMER, ROLES.SUPER_ADMIN));

const requestedFarmerIdOf = (req) =>
  req.user.role === ROLES.SUPER_ADMIN ? req.query.farmerId || null : null;

// Language preferences
router.get(
  '/preferences',
  asyncHandler(async (req, res) => {
    sendSuccess(res, await svc.getPreferences(req.user), 'Preferences loaded');
  })
);
router.patch(
  '/preferences',
  validate({ body: v.updatePreferencesSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.updatePreferences({ user: req.user, preferredLanguage: req.body.preferredLanguage }),
      'Language preference saved'
    );
  })
);

// Dashboard
router.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.getFarmerDashboard({ user: req.user, requestedFarmerId: requestedFarmerIdOf(req) }),
      'Farmer dashboard loaded'
    );
  })
);

// Reference master data for My Fields (read-only)
router.get(
  '/reference/villages',
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await svc.listReferenceVillages(), 'Villages loaded');
  })
);
router.get(
  '/reference/conversions',
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await svc.listReferenceConversions(), 'District conversions loaded');
  })
);
router.get(
  '/reference/crops',
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await svc.listReferenceCrops(), 'Crops loaded');
  })
);

// My Fields
router.get(
  '/fields',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.listFarmerFields({ user: req.user, requestedFarmerId: requestedFarmerIdOf(req) }),
      'Fields loaded'
    );
  })
);
router.post(
  '/fields/convert-preview',
  validate({ body: v.convertPreviewSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await svc.previewAreaConversion({ data: req.body }), 'Area converted');
  })
);
router.post(
  '/fields',
  validate({ body: v.createFieldSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.createFarmerField({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        data: req.body,
        req,
      }),
      'Field saved successfully',
      201
    );
  })
);
router.patch(
  '/fields/:id',
  validate({ params: uuidParamSchema, body: v.updateFieldSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.updateFarmerField({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        fieldId: req.params.id,
        data: req.body,
        req,
      }),
      'Field updated successfully'
    );
  })
);

// Equipment Services, Farmer Groups & Booking Requests
router.get(
  '/services',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.listFarmerServices({ user: req.user, requestedFarmerId: requestedFarmerIdOf(req) }),
      'Rental services loaded'
    );
  })
);
router.get(
  '/groups',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.listFarmerGroups({ user: req.user, requestedFarmerId: requestedFarmerIdOf(req) }),
      'Farmer groups loaded'
    );
  })
);
router.post(
  '/bookings/estimate',
  validate({ body: v.estimateBookingSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.estimateFarmerBooking({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        data: req.body,
      }),
      'Charge estimate calculated'
    );
  })
);
router.post(
  '/bookings',
  validate({ body: v.createBookingRequestSchema }),
  asyncHandler(async (req, res) => {
    const result = await svc.createFarmerBookingRequest({
      user: req.user,
      requestedFarmerId: requestedFarmerIdOf(req),
      data: req.body,
      req,
    });
    sendSuccess(
      res,
      result,
      result.deduplicated ? 'Booking request already submitted' : 'Booking request submitted',
      result.deduplicated ? 200 : 201
    );
  })
);
router.post(
  '/bookings/group',
  validate({ body: v.createGroupBookingRequestSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.createFarmerGroupBookingRequest({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        data: req.body,
        req,
      }),
      'Group booking request submitted',
      201
    );
  })
);

// My Bookings & Live Tracking
router.get(
  '/bookings',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.listFarmerBookings({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        status: req.query.status || null,
      }),
      'Bookings loaded'
    );
  })
);
router.get(
  '/bookings/:id',
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.getFarmerBookingDetail({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        bookingId: req.params.id,
      }),
      'Booking details loaded'
    );
  })
);
router.post(
  '/bookings/:id/cancel',
  validate({ params: uuidParamSchema, body: v.cancelBookingSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.cancelFarmerBooking({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        bookingId: req.params.id,
        reason: req.body.reason,
        req,
      }),
      'Booking cancelled'
    );
  })
);
router.post(
  '/bookings/:id/reschedule-request',
  validate({ params: uuidParamSchema, body: v.rescheduleRequestSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.requestFarmerBookingReschedule({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        bookingId: req.params.id,
        data: req.body,
        req,
      }),
      'Reschedule request submitted',
      201
    );
  })
);

// Work Verification
router.get(
  '/work-verifications',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.listFarmerWorkVerifications({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
      }),
      'Work verifications loaded'
    );
  })
);
router.post(
  '/work-verifications/:id/confirm',
  validate({ params: uuidParamSchema, body: v.confirmWorkSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.confirmFarmerWork({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        jobId: req.params.id,
        data: req.body,
        req,
      }),
      'Work confirmed successfully'
    );
  })
);
router.post(
  '/work-verifications/:id/dispute',
  validate({ params: uuidParamSchema, body: v.disputeWorkSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.disputeFarmerWork({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        jobId: req.params.id,
        data: req.body,
        req,
      }),
      'Dispute submitted for review',
      201
    );
  })
);

// My Tool Rentals & Requests
router.get(
  '/tools/available',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.listAvailableTools({ user: req.user, requestedFarmerId: requestedFarmerIdOf(req) }),
      'Available tools loaded'
    );
  })
);
router.get(
  '/tool-rentals',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.getFarmerToolRentals({ user: req.user, requestedFarmerId: requestedFarmerIdOf(req) }),
      'Tool rentals loaded'
    );
  })
);
router.post(
  '/tool-requests',
  validate({ body: v.createToolRequestSchema }),
  asyncHandler(async (req, res) => {
    const result = await svc.createFarmerToolRequest({
      user: req.user,
      requestedFarmerId: requestedFarmerIdOf(req),
      data: req.body,
      req,
    });
    sendSuccess(
      res,
      result,
      result.deduplicated ? 'Tool request already submitted' : 'Tool request submitted',
      result.deduplicated ? 200 : 201
    );
  })
);

// Invoices, Payments & Digital Khata (strictly read-only!)
router.get(
  '/finance/summary',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.getFarmerFinanceSummary({ user: req.user, requestedFarmerId: requestedFarmerIdOf(req) }),
      'Finance summary loaded'
    );
  })
);
router.get(
  '/finance/invoices',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.listFarmerInvoices({ user: req.user, requestedFarmerId: requestedFarmerIdOf(req) }),
      'Invoices loaded'
    );
  })
);
router.get(
  '/finance/invoices/:id',
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.getFarmerInvoiceDetail({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        invoiceId: req.params.id,
      }),
      'Invoice details loaded'
    );
  })
);
router.get(
  '/finance/payments',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.listFarmerPayments({ user: req.user, requestedFarmerId: requestedFarmerIdOf(req) }),
      'Payments loaded'
    );
  })
);
router.get(
  '/finance/khata',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.getFarmerKhataLedger({ user: req.user, requestedFarmerId: requestedFarmerIdOf(req) }),
      'Digital Khata loaded'
    );
  })
);

// Automatic Straw Reaper Follow-up
router.get(
  '/straw-reaper-followups',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.getFarmerStrawReaperFollowUps({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
      }),
      'Straw Reaper follow-ups loaded'
    );
  })
);

// Farmer Notifications
router.get(
  '/notifications',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.listFarmerNotifications({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        limit: req.query.limit,
      }),
      'Notifications loaded'
    );
  })
);
router.post(
  '/notifications/read-all',
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.markAllFarmerNotificationsRead({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
      }),
      'All notifications marked as read'
    );
  })
);
router.patch(
  '/notifications/:id/read',
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.markFarmerNotificationRead({
        user: req.user,
        requestedFarmerId: requestedFarmerIdOf(req),
        notificationId: req.params.id,
      }),
      'Notification marked as read'
    );
  })
);

export default router;
