import path from 'node:path';
import fs from 'node:fs';
import { prisma } from '../../config/db.js';
import { ROLES } from '../../config/constants.js';
import { env } from '../../config/env.js';
import { Errors } from '../../shared/AppError.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import * as svc from './operator.service.js';
import { getJobCompletionContract } from './operator.publicService.js';

export const authorizeJobAccess = asyncHandler(async (req, _res, next) => {
  await svc.loadAuthorizedJob(req.params.id, req.user);
  next();
});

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

export const transitionJob = asyncHandler(async (req, res) => {
  const data = await svc.transitionJob({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, `Job transitioned to ${req.body.toStatus}`);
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

export const reviewAreaMeasurement = asyncHandler(async (req, res) => {
  const data = await svc.reviewAreaMeasurement({
    jobId: req.params.id,
    measurementId: req.params.measurementId,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, `Area measurement ${req.body.decision.toLowerCase()}`);
});

export const recordDowntime = asyncHandler(async (req, res) => {
  const data = await svc.recordDowntime({
    jobId: req.params.id,
    data: req.body,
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

export const uploadJobPhotoFile = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw Errors.badRequest('Photo file is required', 'FILE_REQUIRED');
  }
  const fileUrl = `/api/v1/operator/uploads/${path.basename(req.file.filename)}`;
  try {
    const photo = await svc.addJobPhoto({
      jobId: req.params.id,
      data: {
        category: req.body.category || 'FIELD_COMPLETION',
        fileUrl,
        fileName: req.file.originalname,
        mimeType: req.file.mimetype,
        sizeBytes: req.file.size,
        caption: req.body.caption || null,
      },
      user: req.user,
      req,
    });
    return sendSuccess(res, photo, 'Photo uploaded successfully', 201);
  } catch (err) {
    await fs.promises.unlink(req.file.path).catch(() => {});
    throw err;
  }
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

export const serveUploadedFile = asyncHandler(async (req, res) => {
  const rawName = String(req.params.filename || '');
  const safeName = path.basename(rawName);
  if (!safeName || safeName !== rawName || safeName.includes('\0') || safeName === '.' || safeName === '..') {
    throw Errors.badRequest('Invalid filename');
  }

  const uploadRoot = path.resolve(env.UPLOAD_DIR);
  const fullPath = path.resolve(uploadRoot, safeName);
  if (!fullPath.startsWith(uploadRoot + path.sep)) {
    throw Errors.forbidden('Access denied', 'INVALID_FILE_PATH');
  }

  const privilegedRoles = new Set([ROLES.SUPER_ADMIN, ROLES.FLEET_MANAGER, ROLES.ACCOUNTANT]);
  if (!privilegedRoles.has(req.user.role)) {
    const fileUrl = `/api/v1/operator/uploads/${safeName}`;
    const photo = await prisma.jobPhoto.findFirst({ where: { fileUrl } });
    if (!photo) {
      throw Errors.forbidden('You are not authorized to access this file', 'FILE_ACCESS_DENIED');
    }
    await svc.loadAuthorizedJob(photo.jobId, req.user);
  }

  if (!fs.existsSync(fullPath)) {
    throw Errors.notFound('Uploaded file not found');
  }
  return res.sendFile(fullPath);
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
  const data = await svc.submitFuelEntry({
    jobId: req.params.id,
    data: req.body,
    user: req.user,
    req,
  });
  return sendSuccess(res, data, 'Fuel entry submitted via Rohit adapter', 201);
});

export const reportBreakdown = asyncHandler(async (req, res) => {
  const data = await svc.reportBreakdown({
    jobId: req.params.id,
    data: req.body,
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
  const data = await svc.getOperatorHistory(req.user);
  return sendSuccess(res, data, 'Operator job history loaded');
});

export const getProfile = asyncHandler(async (req, res) => {
  const data = await svc.getOperatorProfile(req.user);
  return sendSuccess(res, data, 'Operator profile loaded');
});
