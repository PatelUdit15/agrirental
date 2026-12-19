import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { Errors } from '../../shared/AppError.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import { isCloudinaryConfigured, uploadBufferToCloudinary } from '../../shared/cloudinary.js';
import * as svc from './operator.service.js';
import { getJobCompletionContract } from './operator.publicService.js';

export const getDashboard = asyncHandler(async (req, res) => {
  const data = await svc.getOperatorDashboard(req.user);
  return sendSuccess(res, data, 'Operator dashboard loaded');
});

export const listJobs = asyncHandler(async (req, res) => {
  const data = await svc.listOperatorJobs(req.user, req.query);
  return sendSuccess(res, data, 'Assigned jobs loaded');
});

export const getJobDetail = asyncHandler(async (req, res) => {
  const data = await svc.getOperatorJobDetail(req.params.id, req.user);
  return sendSuccess(res, data, 'Job details loaded');
});

export const submitInspection = asyncHandler(async (req, res) => {
  const data = await svc.submitInspection({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Pre-job equipment inspection recorded', 201);
});

export const transitionJob = asyncHandler(async (req, res) => {
  const idempotencyKey = req.body.idempotencyKey || req.headers['idempotency-key'] || null;
  const data = await svc.transitionJob({
    jobId: req.params.id,
    data: { ...req.body, idempotencyKey },
    user: req.user,
    req,
  });
  return sendSuccess(res, data, `Job transitioned to ${req.body.toStatus}`);
});

export const pauseJob = asyncHandler(async (req, res) => {
  const idempotencyKey = req.body.idempotencyKey || req.headers['idempotency-key'] || null;
  const data = await svc.pauseJob({
    jobId: req.params.id,
    data: { ...req.body, idempotencyKey },
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Job paused and downtime started', 201);
});

export const resumeFromPause = asyncHandler(async (req, res) => {
  const data = await svc.resumeFromPause({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Job resumed from pause');
});

export const recordMeterReading = asyncHandler(async (req, res) => {
  const data = await svc.recordMeterReading({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Meter reading recorded');
});

export const requestMeterCorrection = asyncHandler(async (req, res) => {
  const data = await svc.requestMeterCorrection({
    jobId: req.params.id,
    readingId: req.params.readingId,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Meter correction requested for manager review');
});

export const reviewMeterCorrection = asyncHandler(async (req, res) => {
  const data = await svc.reviewMeterCorrection({
    jobId: req.params.id,
    readingId: req.params.readingId,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, `Meter correction ${req.body.decision.toLowerCase()}`);
});

export const recordAreaMeasurement = asyncHandler(async (req, res) => {
  const data = await svc.recordAreaMeasurement({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Actual area measurement recorded');
});

export const recordDowntime = asyncHandler(async (req, res) => {
  const idempotencyKey = req.body.idempotencyKey || req.headers['idempotency-key'] || null;
  const data = await svc.recordDowntime({
    jobId: req.params.id,
    data: { ...req.body, idempotencyKey },
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Downtime recorded', 201);
});

export const approveDowntime = asyncHandler(async (req, res) => {
  const data = await svc.approveDowntime({
    jobId: req.params.id,
    downtimeId: req.params.downtimeId,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, `Downtime ${req.body.approvalStatus.toLowerCase()}`);
});

export const approveWorkHours = asyncHandler(async (req, res) => {
  const data = await svc.approveWorkHours({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Operator payable hours approved');
});

export const getMediaStatus = asyncHandler(async (_req, res) => {
  const active = isCloudinaryConfigured();
  return sendSuccess(
    res,
    {
      provider: 'CLOUDINARY',
      cloudinaryConfigured: active,
      folder: active ? env.CLOUDINARY_FOLDER : null,
    },
    active
      ? 'Cloudinary media storage is active'
      : 'CLOUDINARY_URL is not configured in backend/.env'
  );
});

export const uploadJobPhotoFile = asyncHandler(async (req, res) => {
  await svc.loadAuthorizedJob(req.params.id, req.user);
  if (!req.file) {
    throw Errors.badRequest('Photo file is required', 'FILE_REQUIRED');
  }
  if (!isCloudinaryConfigured()) {
    throw Errors.badRequest(
      'Cloudinary is not configured. Set CLOUDINARY_URL in backend/.env and restart the server.',
      'CLOUDINARY_NOT_CONFIGURED'
    );
  }

  const fileBuffer = req.file.buffer;
  const sha256Hash = crypto.createHash('sha256').update(fileBuffer).digest('hex');
  const category = req.body.category || 'FIELD_COMPLETION';

  const uploaded = await uploadBufferToCloudinary({
    buffer: fileBuffer,
    folder: `jobs/${req.params.id}/${category.toLowerCase()}`,
    originalName: req.file.originalname,
    tags: ['operator-job', category.toLowerCase()],
  });

  const photo = await svc.addJobPhoto({
    jobId: req.params.id,
    data: {
      equipmentId: req.body.equipmentId || null,
      category,
      fileUrl: uploaded.secureUrl,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      sizeBytes: req.file.size,
      caption: req.body.caption || null,
      capturedAt: req.body.capturedAt || null,
      sha256Hash,
    },
    user: req.user,
    req,
  });

  return sendSuccess(
    res,
    { ...photo, storageProvider: 'CLOUDINARY', publicId: uploaded.publicId },
    'Photo uploaded to Cloudinary successfully',
    201
  );
});

export const addJobPhotoMetadata = asyncHandler(async (req, res) => {
  const photo = await svc.addJobPhoto({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, photo, 'Photo metadata recorded', 201);
});

export const requestVerificationOtp = asyncHandler(async (req, res) => {
  const data = await svc.requestVerificationOtp({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, data.message || 'Verification OTP issued by company');
});

export const submitVerification = asyncHandler(async (req, res) => {
  const data = await svc.submitVerification({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, `Farmer verification recorded (${req.body.status})`);
});

export const resolveDispute = asyncHandler(async (req, res) => {
  const data = await svc.resolveDispute({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Dispute reviewed and measurements updated');
});

export const submitFuel = asyncHandler(async (req, res) => {
  const idempotencyKey = req.body.idempotencyKey || req.headers['idempotency-key'] || null;
  const data = await svc.submitFuelEntry({
    jobId: req.params.id,
    data: { ...req.body, idempotencyKey },
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Fuel entry submitted via Rohit fuel service', data.deduplicated ? 200 : 201);
});

export const reportBreakdown = asyncHandler(async (req, res) => {
  const idempotencyKey = req.body.idempotencyKey || req.headers['idempotency-key'] || null;
  const data = await svc.reportBreakdown({
    jobId: req.params.id,
    data: { ...req.body, idempotencyKey },
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Breakdown reported and job interrupted safely', 201);
});

export const resumeSegment = asyncHandler(async (req, res) => {
  const data = await svc.resumeInterruptedJob({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'New execution segment started');
});

export const completeJob = asyncHandler(async (req, res) => {
  const data = await svc.completeJob({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Job completed and completion event persisted');
});

export const getCompletionContract = asyncHandler(async (req, res) => {
  await svc.loadAuthorizedJob(req.params.id, req.user);
  const data = await getJobCompletionContract(req.params.id);
  return sendSuccess(res, data, 'Job completion contract loaded');
});

export const getHistory = asyncHandler(async (req, res) => {
  const data = await svc.getOperatorHistory(req.user, req.query);
  return sendSuccess(res, data, 'Operator job history loaded');
});

export const getWorkHours = asyncHandler(async (req, res) => {
  const data = await svc.getOperatorWorkHours(req.user, req.query);
  return sendSuccess(res, data, 'Operator working hours loaded');
});

export const getNotifications = asyncHandler(async (req, res) => {
  const data = await svc.getOperatorNotifications(req.user);
  return sendSuccess(res, data, 'Operator notifications loaded');
});

export const getProfile = asyncHandler(async (req, res) => {
  const data = await svc.getOperatorProfile(req.user);
  return sendSuccess(res, data, 'Operator profile loaded');
});
