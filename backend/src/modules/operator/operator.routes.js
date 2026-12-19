import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions, requireRoles } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { uploadSingleMediaMemory } from '../../middleware/upload.js';
import * as ctrl from './operator.controller.js';
import * as schema from './operator.validation.js';

const router = Router();
router.use(authenticate);

// Media storage status (Cloudinary only)
router.get('/media/status', requirePermissions('operator:jobs:read'), ctrl.getMediaStatus);

// Dashboard, history, work-hours, notifications & profile
router.get('/dashboard', requirePermissions('operator:jobs:read'), ctrl.getDashboard);
router.get('/history', requirePermissions('operator:jobs:read'), ctrl.getHistory);
router.get('/work-hours', requirePermissions('operator:jobs:read'), ctrl.getWorkHours);
router.get('/notifications', requirePermissions('operator:jobs:read'), ctrl.getNotifications);
router.get('/profile', requirePermissions('operator:jobs:read'), ctrl.getProfile);

// Jobs list & detail
router.get('/jobs', requirePermissions('operator:jobs:read'), ctrl.listJobs);
router.get('/jobs/:id', requirePermissions('operator:jobs:read'), ctrl.getJobDetail);
router.get('/jobs/:id/completion-contract', requirePermissions('operator:jobs:read'), ctrl.getCompletionContract);

// Pre-job safety inspection
router.post(
  '/jobs/:id/inspection',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.inspectionSchema }),
  ctrl.submitInspection
);

// Lifecycle transitions + atomic pause/resume
router.post(
  '/jobs/:id/transition',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.transitionJobSchema }),
  ctrl.transitionJob
);
router.post(
  '/jobs/:id/pause',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.pauseJobSchema }),
  ctrl.pauseJob
);
router.post(
  '/jobs/:id/resume-pause',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.resumeFromPauseSchema }),
  ctrl.resumeFromPause
);

// Engine-hour meter readings & correction workflow
router.post(
  '/jobs/:id/meters',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.meterReadingSchema }),
  ctrl.recordMeterReading
);
router.post(
  '/jobs/:id/meters/:readingId/correction-request',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.meterCorrectionRequestSchema }),
  ctrl.requestMeterCorrection
);
router.post(
  '/jobs/:id/meters/:readingId/correction-review',
  requirePermissions('operator:jobs:review'),
  validate({ body: schema.meterCorrectionReviewSchema }),
  ctrl.reviewMeterCorrection
);

// Area measurements
router.post(
  '/jobs/:id/area',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.areaMeasurementSchema }),
  ctrl.recordAreaMeasurement
);

// Downtime recording & manager approval
router.post(
  '/jobs/:id/downtimes',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.downtimeCreateSchema }),
  ctrl.recordDowntime
);
router.post(
  '/jobs/:id/downtimes/:downtimeId/approve',
  requirePermissions('operator:jobs:review'),
  validate({ body: schema.downtimeApproveSchema }),
  ctrl.approveDowntime
);

// Approved operator payable hours (manager-only!)
router.post(
  '/jobs/:id/work-hours/approve',
  requirePermissions('operator:jobs:review'),
  validate({ body: schema.workHoursApproveSchema }),
  ctrl.approveWorkHours
);

// Photos (multipart upload streamed directly to Cloudinary)
router.post(
  '/jobs/:id/photos/upload',
  requirePermissions('operator:jobs:execute'),
  uploadSingleMediaMemory,
  ctrl.uploadJobPhotoFile
);
router.post(
  '/jobs/:id/photos',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.photoCreateSchema }),
  ctrl.addJobPhotoMetadata
);

// Farmer verification, company-issued OTP & manager dispute resolution
router.post(
  '/jobs/:id/verification/otp/request',
  requireRoles(ROLES.OPERATOR, ROLES.FLEET_MANAGER, ROLES.SUPER_ADMIN),
  validate({ body: schema.verificationOtpRequestSchema }),
  ctrl.requestVerificationOtp
);
router.post(
  '/jobs/:id/verification',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.verificationSubmitSchema }),
  ctrl.submitVerification
);
router.post(
  '/jobs/:id/dispute/resolve',
  requirePermissions('operator:jobs:review'),
  validate({ body: schema.disputeResolveSchema }),
  ctrl.resolveDispute
);

// Fuel & breakdown (wired to live Rohit services!)
router.post(
  '/jobs/:id/fuel',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.fuelSubmitSchema }),
  ctrl.submitFuel
);
router.post(
  '/jobs/:id/breakdown',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.breakdownReportSchema }),
  ctrl.reportBreakdown
);

// Resume interrupted job with new segment & idempotent completion
router.post(
  '/jobs/:id/resume',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.resumeSegmentSchema }),
  ctrl.resumeSegment
);
router.post(
  '/jobs/:id/complete',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.completeJobSchema }),
  ctrl.completeJob
);

export default router;
