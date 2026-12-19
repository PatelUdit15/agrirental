import path from 'node:path';
import fs from 'node:fs';
import { env } from '../../config/env.js';
import { Errors } from '../../shared/AppError.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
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
  await svc.loadAuthorizedJob(req.params.id, req.user);
  if (!req.file) {
    throw Errors.badRequest('Photo file is required', 'FILE_REQUIRED');
  }
  const fileUrl = `/api/v1/operator/uploads/${path.basename(req.file.filename)}`;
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
  const safeName = path.basename(req.params.filename || '');
  if (!safeName) throw Errors.badRequest('Invalid filename');
  const fullPath = path.resolve(env.UPLOAD_DIR, safeName);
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
