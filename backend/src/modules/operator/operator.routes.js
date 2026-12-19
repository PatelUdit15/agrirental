import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { uploadSingleDocument } from '../../middleware/upload.js';
import * as ctrl from './operator.controller.js';
import * as schema from './operator.validation.js';

const router = Router();
router.use(authenticate);

// Authenticated file fetch for uploaded job/meter/downtime photos
router.get('/uploads/:filename', requirePermissions('operator:jobs:read'), ctrl.serveUploadedFile);

// Dashboard, history & profile
router.get('/dashboard', requirePermissions('operator:jobs:read'), ctrl.getDashboard);
router.get('/history', requirePermissions('operator:jobs:read'), ctrl.getHistory);
router.get('/profile', requirePermissions('operator:jobs:read'), ctrl.getProfile);

// Jobs list & detail
router.get('/jobs', requirePermissions('operator:jobs:read'), ctrl.listJobs);
router.get('/jobs/:id', requirePermissions('operator:jobs:read'), ctrl.getJobDetail);
router.get('/jobs/:id/completion-contract', requirePermissions('operator:jobs:read'), ctrl.getCompletionContract);

// Lifecycle transitions
router.post(
  '/jobs/:id/transition',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.transitionJobSchema }),
  ctrl.transitionJob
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
router.post(
  '/jobs/:id/area/:measurementId/review',
  requirePermissions('operator:jobs:review'),
  validate({ body: schema.areaReviewSchema }),
  ctrl.reviewAreaMeasurement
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

// Photos (authorize job ownership BEFORE writing file to disk)
router.post(
  '/jobs/:id/photos/upload',
  requirePermissions('operator:jobs:execute'),
  ctrl.authorizeJobAccess,
  uploadSingleDocument,
  ctrl.uploadJobPhotoFile
);
router.post(
  '/jobs/:id/photos',
  requirePermissions('operator:jobs:execute'),
  validate({ body: schema.photoCreateSchema }),
  ctrl.addJobPhotoMetadata
);

// Farmer verification & manager dispute resolution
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

// Fuel & breakdown adapters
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
