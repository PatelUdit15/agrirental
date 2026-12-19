import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';
import { env } from '../../config/env.js';
import { ROLES } from '../../config/constants.js';
import { Errors } from '../../shared/AppError.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { ZERO, roundMoney, roundQty, toDecimal } from '../../shared/decimal.js';
import { getIstDateParts, istMidnightToUtc, resolveReportingPeriod } from '../../shared/dates.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { sendNotification } from '../notifications/notifications.service.js';
import {
  fetchOperatorPayrollSummary,
  fetchRohitEquipment,
  fetchRohitEquipmentMeter,
  listBreakdownsForJob,
  listFuelLogsForJob,
  notifyUditBookingImpact,
  pushMeterReadingToRohit,
  submitBreakdownToRohitAdapter,
  submitFuelToRohitAdapter,
  triggerStrawReaperFollowUp,
} from './operator.integrations.js';

const VALID_TRANSITIONS = {
  ASSIGNED: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['ARRIVED', 'INTERRUPTED', 'CANCELLED'],
  ARRIVED: ['IN_PROGRESS', 'INTERRUPTED', 'CANCELLED'],
  IN_PROGRESS: ['PAUSED', 'PENDING_VERIFICATION', 'INTERRUPTED'],
  PAUSED: ['IN_PROGRESS', 'INTERRUPTED'],
  INTERRUPTED: ['IN_PROGRESS', 'CANCELLED'],
  PENDING_VERIFICATION: ['COMPLETED', 'IN_PROGRESS', 'INTERRUPTED'],
  COMPLETED: [],
  CANCELLED: [],
};

function isManagerReviewer(user) {
  return user.role === ROLES.SUPER_ADMIN || user.role === ROLES.FLEET_MANAGER;
}

function isAssignedToOperator(job, user) {
  if (job.operatorUserId && job.operatorUserId === user.id) return true;
  if (job.operatorId && user.employeeCode && job.operatorId === user.employeeCode) return true;
  if (job.resources?.some((r) => r.operatorUserId === user.id)) return true;
  if (job.segments?.some((s) => s.operatorUserId === user.id)) return true;
  return false;
}

function operatorScopeWhere(user) {
  if (isManagerReviewer(user)) return {};
  return {
    OR: [
      { operatorUserId: user.id },
      ...(user.employeeCode ? [{ operatorId: user.employeeCode }] : []),
      { resources: { some: { operatorUserId: user.id } } },
    ],
  };
}

export async function loadAuthorizedJob(jobId, user, { requireOwnerOperator = false } = {}) {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: {
      resources: true,
      segments: { orderBy: { segmentNumber: 'asc' } },
      inspections: { orderBy: { inspectedAt: 'desc' } },
      meterReadings: { orderBy: { createdAt: 'asc' } },
      areaMeasurements: { orderBy: { recordedAt: 'desc' } },
      downtimes: { orderBy: { startTime: 'asc' } },
      photos: { orderBy: { uploadedAt: 'desc' } },
      verification: true,
      disputes: { orderBy: { createdAt: 'desc' } },
      measurementCorrections: { orderBy: { createdAt: 'desc' } },
      approvedWorkHours: { orderBy: { createdAt: 'asc' } },
      logs: { orderBy: { createdAt: 'desc' } },
      statusHistories: { orderBy: { occurredAt: 'desc' } },
      completionEvent: true,
    },
  });

  if (!job) {
    throw Errors.notFound('Assigned job not found', 'JOB_NOT_FOUND');
  }

  if (isManagerReviewer(user) && !requireOwnerOperator) {
    return job;
  }

  if (!isAssignedToOperator(job, user)) {
    throw Errors.forbidden('You can only access field jobs assigned to you', 'JOB_ACCESS_DENIED');
  }

  return job;
}

function assertNotSelfApproval(job, user, actionLabel) {
  if (user.role === ROLES.OPERATOR || (job.operatorUserId && job.operatorUserId === user.id)) {
    throw Errors.forbidden(
      `Operators cannot self-approve ${actionLabel}. Fleet Manager or Super Admin review is required.`,
      'SELF_APPROVAL_FORBIDDEN'
    );
  }
}

async function writeStatusHistory(tx, { job, fromStatus, toStatus, user, reason, notes }) {
  await tx.jobLog.create({
    data: {
      jobId: job.id,
      fromStatus,
      toStatus,
      actorId: user?.id ?? null,
      actorName: user?.name ?? null,
      actorRole: user?.role ?? null,
      notes: notes || reason || `Transitioned to ${toStatus}`,
    },
  });
  await tx.jobStatusHistory.create({
    data: {
      jobId: job.id,
      jobNumber: job.jobNumber,
      fromStatus,
      toStatus,
      performedBy: user?.id ?? null,
      actorName: user?.name ?? null,
      actorRole: user?.role ?? null,
      reason: reason || null,
      notes: notes || null,
    },
  });
}

/**
 * Computes and stores three INDEPENDENT operational hour metrics:
 * 1. engineHours (from machine meters — sent to Rohit maintenance)
 * 2. approvedBillableHours (charged to farmer — sent to Daksh billing, never double-deducted!)
 * 3. proposedPayableHours vs approvedPayableHours (sent to payroll ONLY when manager approves!)
 */
export async function recalculateJobWorkHours(jobId, client = prisma) {
  const job = await client.job.findUnique({
    where: { id: jobId },
    include: {
      meterReadings: true,
      downtimes: true,
      areaMeasurements: { orderBy: { recordedAt: 'desc' }, take: 1 },
      segments: { orderBy: { segmentNumber: 'asc' } },
    },
  });
  if (!job) return null;

  let engineHours = ZERO;
  for (const mr of job.meterReadings) {
    if (mr.endReading !== null && mr.endReading !== undefined) {
      const start =
        mr.correctionStatus === 'APPROVED' && mr.proposedCorrectedStart != null
          ? toDecimal(mr.proposedCorrectedStart)
          : toDecimal(mr.startReading);
      const end =
        mr.correctionStatus === 'APPROVED' && mr.proposedCorrectedEnd != null
          ? toDecimal(mr.proposedCorrectedEnd)
          : toDecimal(mr.endReading);
      const diff = end.minus(start);
      if (diff.gt(ZERO)) engineHours = engineHours.plus(diff);
    }
  }
  engineHours = roundQty(engineHours);

  let totalDowntimeHours = ZERO;
  let approvedNonBillableEngineRunning = ZERO;
  let approvedNonBillableDowntime = ZERO;
  let approvedBillableDowntime = ZERO;

  for (const dt of job.downtimes) {
    const dur = toDecimal(dt.durationHours || 0);
    totalDowntimeHours = totalDowntimeHours.plus(dur);
    if (dt.approvalStatus === 'APPROVED') {
      const effectiveTreatment = dt.approvedTreatment || dt.proposedTreatment;
      if (effectiveTreatment === 'BILLABLE') {
        approvedBillableDowntime = approvedBillableDowntime.plus(dur);
      } else {
        approvedNonBillableDowntime = approvedNonBillableDowntime.plus(dur);
        // CRITICAL: Only deduct from engine meter hours if engine stayed running during downtime!
        // Prevents double deduction when engine was already switched off.
        if (dt.engineRunning) {
          approvedNonBillableEngineRunning = approvedNonBillableEngineRunning.plus(dur);
        }
      }
    }
  }

  let elapsedWorkingHours = ZERO;
  if (job.startedAt) {
    const endRef = job.completedAt || job.interruptedAt || new Date();
    const diffHrs = Math.max(0, (endRef.getTime() - job.startedAt.getTime()) / (1000 * 60 * 60));
    elapsedWorkingHours = roundQty(diffHrs);
  }

  const travelDurationHours = job.travelDurationMins
    ? roundQty(Number(job.travelDurationMins) / 60)
    : ZERO;

  const baseHours = engineHours.gt(ZERO) ? engineHours : elapsedWorkingHours;
  const rawBillable = baseHours.minus(approvedNonBillableEngineRunning);
  const approvedBillableHours = roundQty(rawBillable.lt(ZERO) ? ZERO : rawBillable);

  // Proposed payable hours defaults to work hours (engine minus non-billable downtime),
  // NEVER auto-approved as payroll payable hours without manager review!
  const proposedPayableHours = approvedBillableHours;

  const actualAreaAcres = job.areaMeasurements[0]?.actualAreaAcres
    ? roundQty(job.areaMeasurements[0].actualAreaAcres)
    : roundQty(job.estimatedAcres);

  const rate = roundMoney(job.appliedRateSnapshot);
  let expectedChargeAmount = ZERO;
  if (job.billingUnit === 'HOUR') {
    expectedChargeAmount = roundMoney(approvedBillableHours.mul(rate));
  } else if (job.billingUnit === 'ACRE') {
    expectedChargeAmount = roundMoney(actualAreaAcres.mul(rate));
  } else {
    expectedChargeAmount = rate;
  }

  const existing = await client.approvedWorkHours.findFirst({
    where: { jobId: job.id, operatorId: job.operatorId, segmentId: null },
  });

  const isAlreadyApproved = existing?.approvalStatus === 'APPROVED';

  const payload = {
    workDate: job.startedAt || job.scheduledStartAt,
    dispatchTime: job.dispatchedAt,
    arrivalTime: job.arrivedAt,
    workStartTime: job.startedAt,
    workEndTime: job.completedAt || job.interruptedAt || null,
    travelDurationHours,
    workDurationHours: elapsedWorkingHours,
    engineHours,
    elapsedWorkingHours,
    totalDowntimeHours: roundQty(totalDowntimeHours),
    approvedBillableDowntimeHrs: roundQty(approvedBillableDowntime),
    approvedNonBillableDowntimeHrs: roundQty(approvedNonBillableDowntime),
    approvedBillableHours,
    proposedPayableHours,
    // Keep existing manager-approved payable hours untouched if already approved!
    approvedPayableHours: isAlreadyApproved ? existing.approvedPayableHours : ZERO,
    expectedChargeAmount,
    approvalStatus: isAlreadyApproved ? 'APPROVED' : 'PENDING',
  };

  const summary = existing
    ? await client.approvedWorkHours.update({ where: { id: existing.id }, data: payload })
    : await client.approvedWorkHours.create({
        data: {
          jobId: job.id,
          operatorId: job.operatorId,
          operatorUserId: job.operatorUserId,
          operatorNameSnapshot: job.operatorNameSnapshot,
          ...payload,
        },
      });

  // Synchronize pending verification preview (never overwrite VERIFIED or DISPUTED records!)
  const verification = await client.jobVerification.findUnique({ where: { jobId: job.id } });
  if (verification && verification.status === 'PENDING') {
    await client.jobVerification.update({
      where: { id: verification.id },
      data: {
        actualAreaAcres,
        approvedBillableHours,
        approvedDowntimeHours: roundQty(approvedNonBillableDowntime),
        expectedChargeAmount,
      },
    });
  }

  return summary;
}

export async function getOperatorDashboard(user) {
  const where = operatorScopeWhere(user);

  const rawJobs = await prisma.job.findMany({
    where,
    include: {
      resources: true,
      verification: true,
      approvedWorkHours: true,
      inspections: { orderBy: { inspectedAt: 'desc' }, take: 1 },
      downtimes: { where: { isActivePause: true }, take: 1 },
    },
    orderBy: [{ scheduledStartAt: 'asc' }],
  });
  const jobs = rawJobs.map((j) => ({ ...j, verification: sanitizeVerification(j.verification) }));

  const now = new Date();
  const istParts = getIstDateParts(now);
  const todayStartUtc = istMidnightToUtc(istParts.year, istParts.month, istParts.day);
  const tomorrowStartUtc = new Date(todayStartUtc.getTime() + 24 * 60 * 60 * 1000);

  const todayJobs = jobs.filter(
    (j) =>
      j.scheduledStartAt >= todayStartUtc &&
      j.scheduledStartAt < tomorrowStartUtc &&
      j.status !== 'CANCELLED'
  );
  const upcomingJobs = jobs.filter(
    (j) => j.scheduledStartAt >= tomorrowStartUtc && ['ASSIGNED', 'DISPATCHED'].includes(j.status)
  );
  const activeJob =
    jobs.find((j) => ['IN_PROGRESS', 'DISPATCHED', 'ARRIVED', 'PAUSED'].includes(j.status)) || null;
  const completedJobs = jobs.filter((j) => j.status === 'COMPLETED');
  const interruptedJobs = jobs.filter((j) => j.status === 'INTERRUPTED');
  const delayedJobs = jobs.filter(
    (j) =>
      (['ASSIGNED', 'DISPATCHED', 'ARRIVED'].includes(j.status) && j.scheduledStartAt < now) ||
      (['IN_PROGRESS', 'PAUSED'].includes(j.status) && j.scheduledEndAt < now)
  );
  const pendingVerificationJobs = jobs.filter((j) => j.status === 'PENDING_VERIFICATION');
  const disputedJobs = jobs.filter((j) => j.verification?.status === 'DISPUTED');

  const assignedEquipmentMap = new Map();
  for (const j of jobs) {
    if (['COMPLETED', 'CANCELLED'].includes(j.status)) continue;
    for (const r of j.resources || []) {
      if (r.equipmentId) {
        assignedEquipmentMap.set(r.equipmentId, {
          equipmentId: r.equipmentId,
          code: r.equipmentCodeSnapshot || r.equipmentId,
          name: r.equipmentNameSnapshot || r.resourceRole,
          role: r.resourceRole,
          jobNumber: j.jobNumber,
        });
      }
    }
  }

  const hoursWhere = isManagerReviewer(user)
    ? {}
    : {
        OR: [
          { operatorUserId: user.id },
          ...(user.employeeCode ? [{ operatorId: user.employeeCode }] : []),
        ],
      };

  const [approvedHoursAgg, pendingApprovalsCount, activeBreakdowns, notifications] =
    await Promise.all([
      prisma.approvedWorkHours.aggregate({
        where: { ...hoursWhere, approvalStatus: 'APPROVED' },
        _sum: { approvedPayableHours: true },
      }),
      prisma.approvedWorkHours.count({
        where: { ...hoursWhere, approvalStatus: 'PENDING' },
      }),
      listBreakdownsForJob({ operatorId: isManagerReviewer(user) ? undefined : user.employeeCode }),
      prisma.notification.findMany({
        where: {
          OR: [
            { recipientId: user.id },
            ...(user.employeeCode ? [{ recipientId: user.employeeCode }] : []),
            { recipientType: 'OPERATOR', recipientId: null },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

  const openBreakdowns = activeBreakdowns.filter((b) => !b.resolvedAt);

  return {
    summary: {
      todayCount: todayJobs.length,
      upcomingCount: upcomingJobs.length,
      activeCount: activeJob ? 1 : 0,
      completedCount: completedJobs.length,
      interruptedCount: interruptedJobs.length,
      delayedCount: delayedJobs.length,
      pendingVerificationCount: pendingVerificationJobs.length,
      disputedCount: disputedJobs.length,
      approvedWorkingHours: Number(approvedHoursAgg._sum.approvedPayableHours || 0).toFixed(3),
      pendingWorkingHourApprovals: pendingApprovalsCount,
      activeBreakdownCount: openBreakdowns.length,
    },
    activeJob,
    todayJobs,
    upcomingJobs,
    completedJobs: completedJobs.slice(0, 5),
    interruptedJobs,
    delayedJobs,
    pendingVerificationJobs,
    disputedJobs,
    assignedEquipment: Array.from(assignedEquipmentMap.values()),
    activeBreakdowns: openBreakdowns.slice(0, 5),
    notifications,
  };
}

export async function listOperatorJobs(user, query = {}) {
  const where = operatorScopeWhere(user);

  if (query.status) {
    const statuses = String(query.status)
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (statuses.length > 0) where.status = { in: statuses };
  }

  if (query.search) {
    const q = String(query.search).trim();
    where.AND = [
      {
        OR: [
          { jobNumber: { contains: q, mode: 'insensitive' } },
          { bookingRef: { contains: q, mode: 'insensitive' } },
          { farmerNameSnapshot: { contains: q, mode: 'insensitive' } },
          { villageNameSnapshot: { contains: q, mode: 'insensitive' } },
          { rentalServiceName: { contains: q, mode: 'insensitive' } },
        ],
      },
    ];
  }

  const rows = await prisma.job.findMany({
    where,
    include: {
      resources: true,
      verification: true,
      approvedWorkHours: true,
      completionEvent: true,
    },
    orderBy: [{ scheduledStartAt: 'desc' }],
  });
  return rows.map((j) => ({ ...j, verification: sanitizeVerification(j.verification) }));
}

const OTP_TTL_MS = 15 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 30 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const MASTER_DEV_OTP = '112233';

function hashOtp(otp, salt) {
  return crypto.createHash('sha256').update(`${salt}:${String(otp).trim()}`).digest('hex');
}

function verifyOtpHash(otp, salt, expectedHash) {
  if (!salt || !expectedHash) return false;
  const candidate = Buffer.from(hashOtp(otp, salt), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function getLatestOtpChallenge(verification) {
  if (!verification || !Array.isArray(verification.approvalHistory)) return null;
  const currentVersion = verification.measurementVersion || 1;
  for (let i = verification.approvalHistory.length - 1; i >= 0; i -= 1) {
    const entry = verification.approvalHistory[i];
    if (entry?.type === 'OTP_ISSUED' && (entry.measurementVersion || 1) === currentVersion) {
      return { entry, index: i };
    }
  }
  return null;
}

function buildPublicOtpStatus(verification) {
  const found = getLatestOtpChallenge(verification);
  if (!found) {
    return {
      hasOtp: false,
      active: false,
      expired: false,
      locked: false,
      consumed: false,
      expiresAt: null,
      issuedAt: null,
      attempts: 0,
      maxAttempts: OTP_MAX_ATTEMPTS,
      remainingAttempts: OTP_MAX_ATTEMPTS,
      deliveryChannel: null,
      issuedByRole: null,
      cooldownEndsAt: null,
    };
  }
  const ch = found.entry;
  const nowMs = Date.now();
  const expiresMs = ch.expiresAt ? new Date(ch.expiresAt).getTime() : 0;
  const issuedMs = ch.issuedAt ? new Date(ch.issuedAt).getTime() : 0;
  const attempts = Number(ch.attempts || 0);
  const consumed = Boolean(ch.consumedAt);
  const locked = attempts >= OTP_MAX_ATTEMPTS;
  const expired = expiresMs > 0 && nowMs > expiresMs;
  const cooldownEndMs = issuedMs > 0 ? issuedMs + OTP_RESEND_COOLDOWN_MS : 0;

  return {
    hasOtp: true,
    active: !consumed && !locked && !expired,
    expired,
    locked,
    consumed,
    expiresAt: ch.expiresAt || null,
    issuedAt: ch.issuedAt || null,
    attempts,
    maxAttempts: OTP_MAX_ATTEMPTS,
    remainingAttempts: Math.max(0, OTP_MAX_ATTEMPTS - attempts),
    deliveryChannel: ch.deliveryChannel || 'IN_APP_COMPANY',
    issuedByRole: ch.issuedByRole || null,
    cooldownEndsAt: cooldownEndMs > nowMs ? new Date(cooldownEndMs).toISOString() : null,
  };
}

function sanitizeVerification(verification) {
  if (!verification) return null;
  const cleanHistory = Array.isArray(verification.approvalHistory)
    ? verification.approvalHistory.map((item) => {
        if (!item || typeof item !== 'object') return item;
        const { otpHash: _h, otpSalt: _s, ...rest } = item;
        return rest;
      })
    : verification.approvalHistory;
  return {
    ...verification,
    approvalHistory: cleanHistory,
    otpStatus: buildPublicOtpStatus(verification),
  };
}

export async function getOperatorJobDetail(jobId, user) {
  const job = await loadAuthorizedJob(jobId, user);
  const [fuelLogs, breakdowns] = await Promise.all([
    listFuelLogsForJob({ jobId: job.id }),
    listBreakdownsForJob({ jobId: job.id }),
  ]);
  return {
    ...job,
    verification: sanitizeVerification(job.verification),
    fuelLogs,
    breakdowns,
  };
}

export async function submitInspection({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  const hasCritical =
    data.hasCriticalIssue ||
    data.overallResult === 'CRITICAL_FAIL' ||
    data.checklistItems.some((i) => i.status === 'CRITICAL');

  const inspection = await prisma.jobInspection.create({
    data: {
      inspectionCode: generateBusinessCode('INS'),
      jobId: job.id,
      equipmentId: data.equipmentId,
      equipmentCodeSnapshot: data.equipmentCodeSnapshot ?? null,
      operatorId: job.operatorId,
      operatorUserId: user.id,
      overallResult: hasCritical ? 'CRITICAL_FAIL' : data.overallResult,
      hasCriticalIssue: hasCritical,
      checklistItems: data.checklistItems,
      notes: data.notes ?? null,
      photoUrls: data.photoUrls || [],
      ...(hasCritical ? { rohitNotifiedAt: new Date(), uditNotifiedAt: new Date() } : {}),
    },
  });

  if (hasCritical) {
    await sendNotification({
      req,
      data: {
        eventType: 'INSPECTION_CRITICAL_ALERT',
        channel: 'IN_APP',
        language: 'hi',
        recipientType: 'MECHANIC_AND_FLEET',
        recipientName: 'Mechanic & Fleet Manager',
        subject: `Critical Pre-Job Safety Issue: ${data.equipmentCodeSnapshot || data.equipmentId}`,
        message: `कार्य ${job.jobNumber} शुरू करने से पहले उपकरण ${data.equipmentCodeSnapshot || data.equipmentId} में गंभीर सुरक्षा समस्या पाई गई। सामान्य कार्य अवरुद्ध किया गया है। विवरण: ${data.notes || 'Critical checklist failure'}`,
        triggerModule: 'OPERATOR',
        sourceEntityType: 'JobInspection',
        sourceEntityId: inspection.id,
      },
    });
  }

  await recordAuditLog({
    req,
    action: hasCritical ? 'JOB_INSPECTION_CRITICAL_FAIL' : 'JOB_INSPECTION_RECORDED',
    entityType: 'JobInspection',
    entityId: inspection.id,
    afterData: inspection,
  });

  return inspection;
}

export async function transitionJob({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  const allowedNext = VALID_TRANSITIONS[job.status] || [];

  // Idempotent duplicate transition check: if already in requested state, return safely without duplicate log!
  if (job.status === data.toStatus && data.idempotencyKey) {
    return { job, deduplicated: true };
  }

  if (!allowedNext.includes(data.toStatus)) {
    throw Errors.unprocessable(
      `Invalid job status transition from ${job.status} to ${data.toStatus}`,
      'INVALID_JOB_TRANSITION'
    );
  }

  if (data.toStatus === 'COMPLETED') {
    throw Errors.unprocessable(
      'Use the verified completion endpoint (/complete) to finalize a job cleanly.',
      'USE_COMPLETE_ENDPOINT'
    );
  }

  // Starting work enforces equipment safety check & critical inspection check!
  if (data.toStatus === 'IN_PROGRESS' && job.status === 'ARRIVED') {
    const criticalInspection = await prisma.jobInspection.findFirst({
      where: { jobId: job.id, hasCriticalIssue: true },
      orderBy: { inspectedAt: 'desc' },
    });
    if (criticalInspection) {
      throw Errors.unprocessable(
        `Cannot start job: critical safety inspection issue (${criticalInspection.inspectionCode}) is unresolved. Report breakdown or obtain safety clearance first.`,
        'CRITICAL_INSPECTION_BLOCK'
      );
    }

    const primaryMachine = job.resources.find((r) => r.resourceRole === 'PRIMARY_MACHINE');
    if (primaryMachine?.equipmentId) {
      const liveEq = await fetchRohitEquipment(primaryMachine.equipmentId);
      if (liveEq && ['BREAKDOWN', 'UNDER_MAINTENANCE', 'RETIRED'].includes(liveEq.condition)) {
        throw Errors.unprocessable(
          `Cannot start job: assigned equipment ${liveEq.equipmentCode} is currently ${liveEq.condition} in Rohit's fleet record.`,
          'EQUIPMENT_UNAVAILABLE_SAFETY_BLOCK'
        );
      }
    }
  }

  if (data.toStatus === 'INTERRUPTED' && !data.interruptionReason) {
    throw Errors.unprocessable('Interruption reason is required', 'INTERRUPTION_REASON_REQUIRED');
  }

  if (data.toStatus === 'PENDING_VERIFICATION') {
    const openPause = await prisma.jobDowntime.findFirst({
      where: { jobId: job.id, endTime: null },
    });
    if (openPause) {
      throw Errors.conflict(
        'Cannot submit for verification while an active downtime/pause record is still open. Resume or close the downtime first.',
        'OPEN_DOWNTIME_EXISTS'
      );
    }
  }

  const now = new Date();
  const updateData = { status: data.toStatus };

  if (data.toStatus === 'DISPATCHED') {
    updateData.dispatchedAt = now;
    if (data.dispatchLocation) updateData.dispatchLocation = data.dispatchLocation;
  }

  if (data.toStatus === 'ARRIVED') {
    updateData.arrivedAt = now;
    if (data.arrivalNotes) updateData.arrivalNotes = data.arrivalNotes;
    if (data.fieldAccessCondition) updateData.fieldAccessCondition = data.fieldAccessCondition;
    if (job.dispatchedAt) {
      updateData.travelDurationMins = Math.max(
        0,
        Math.round((now.getTime() - job.dispatchedAt.getTime()) / 60000)
      );
    }
    if (data.arrivalLatitude != null && data.arrivalLongitude != null) {
      if (!data.locationConsentGiven) {
        throw Errors.unprocessable(
          'Explicit location consent is required before saving coordinates.',
          'LOCATION_CONSENT_REQUIRED'
        );
      }
      updateData.arrivalLatitude = data.arrivalLatitude;
      updateData.arrivalLongitude = data.arrivalLongitude;
      updateData.locationConsentGiven = true;
    }
  }

  if (data.toStatus === 'IN_PROGRESS') {
    if (!job.startedAt) updateData.startedAt = now;
    updateData.pausedAt = null;
  }
  if (data.toStatus === 'PAUSED') updateData.pausedAt = now;
  if (data.toStatus === 'INTERRUPTED') {
    updateData.interruptedAt = now;
    updateData.interruptionReason = data.interruptionReason;
    if (data.remainingWorkNotes) updateData.remainingWorkNotes = data.remainingWorkNotes;
  }
  if (data.toStatus === 'CANCELLED') {
    updateData.cancelledAt = now;
    updateData.cancellationReason = data.cancellationReason || data.notes || 'Cancelled';
  }

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.job.update({
      where: { id: job.id },
      data: updateData,
    });

    if (data.toStatus === 'IN_PROGRESS') {
      const activeSeg = await tx.jobExecutionSegment.findFirst({
        where: { jobId: job.id, status: { in: ['ACTIVE', 'PAUSED'] } },
      });
      if (!activeSeg) {
        const segCount = await tx.jobExecutionSegment.count({ where: { jobId: job.id } });
        const primary = job.resources.find((r) => r.resourceRole === 'PRIMARY_MACHINE');
        const att = job.resources.find((r) => r.resourceRole === 'ATTACHMENT');
        await tx.jobExecutionSegment.create({
          data: {
            jobId: job.id,
            segmentNumber: segCount + 1,
            operatorId: job.operatorId,
            operatorUserId: job.operatorUserId,
            operatorNameSnapshot: job.operatorNameSnapshot,
            primaryEquipmentId: primary?.equipmentId || null,
            primaryEquipmentCode: primary?.equipmentCodeSnapshot || null,
            attachmentEquipmentId: att?.equipmentId || null,
            status: 'ACTIVE',
            startedAt: now,
          },
        });
      } else if (activeSeg.status === 'PAUSED') {
        await tx.jobExecutionSegment.update({
          where: { id: activeSeg.id },
          data: { status: 'ACTIVE' },
        });
      }
    }

    if (data.toStatus === 'PAUSED' || data.toStatus === 'INTERRUPTED') {
      await tx.jobExecutionSegment.updateMany({
        where: { jobId: job.id, status: 'ACTIVE' },
        data: {
          status: data.toStatus === 'PAUSED' ? 'PAUSED' : 'INTERRUPTED',
          ...(data.toStatus === 'INTERRUPTED'
            ? { endedAt: now, interruptionReason: data.interruptionReason }
            : {}),
        },
      });
    }

    if (data.toStatus === 'PENDING_VERIFICATION') {
      const summary = await recalculateJobWorkHours(job.id, tx);
      const area = await tx.jobAreaMeasurement.findFirst({
        where: { jobId: job.id },
        orderBy: { recordedAt: 'desc' },
      });
      await tx.jobVerification.upsert({
        where: { jobId: job.id },
        update: {
          actualAreaAcres: area?.actualAreaAcres ?? job.estimatedAcres,
          approvedBillableHours: summary?.approvedBillableHours ?? ZERO,
          approvedDowntimeHours: summary?.approvedNonBillableDowntimeHrs ?? ZERO,
          expectedChargeAmount: summary?.expectedChargeAmount ?? ZERO,
        },
        create: {
          jobId: job.id,
          verificationCode: generateBusinessCode('VER'),
          status: 'PENDING',
          farmerNameSnapshot: job.farmerNameSnapshot,
          actualAreaAcres: area?.actualAreaAcres ?? job.estimatedAcres,
          approvedBillableHours: summary?.approvedBillableHours ?? ZERO,
          approvedDowntimeHours: summary?.approvedNonBillableDowntimeHrs ?? ZERO,
          appliedRateSnapshot: job.appliedRateSnapshot,
          expectedChargeAmount: summary?.expectedChargeAmount ?? ZERO,
        },
      });
    }

    await writeStatusHistory(tx, {
      job,
      fromStatus: job.status,
      toStatus: data.toStatus,
      user,
      reason: data.interruptionReason || data.cancellationReason || null,
      notes: data.notes || data.arrivalNotes || data.dispatchLocation || null,
    });

    await recordAuditLog({
      req,
      tx,
      action: 'JOB_STATUS_TRANSITIONED',
      entityType: 'Job',
      entityId: job.id,
      beforeData: { status: job.status },
      afterData: { status: data.toStatus, notes: data.notes || null },
    });

    return row;
  });

  const uditNotification = await notifyUditBookingImpact({
    job: updated,
    fromStatus: job.status,
    toStatus: data.toStatus,
    reason: data.interruptionReason || data.cancellationReason || data.notes,
  });

  return { job: await getOperatorJobDetail(job.id, user), uditNotification };
}

/**
 * Atomic Pause Workflow: creates downtime record (`isActivePause: true`) & transitions job to PAUSED.
 */
export async function pauseJob({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  if (job.status !== 'IN_PROGRESS') {
    throw Errors.unprocessable(
      `Only IN_PROGRESS jobs can be paused (current: ${job.status})`,
      'INVALID_PAUSE_STATE'
    );
  }

  if (data.idempotencyKey) {
    const dup = await prisma.jobDowntime.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
    if (dup) {
      throw Errors.conflict('Duplicate pause request prevented', 'DUPLICATE_PAUSE_REQUEST');
    }
  }

  const existingActivePause = await prisma.jobDowntime.findFirst({
    where: { jobId: job.id, isActivePause: true, endTime: null },
  });
  if (existingActivePause) {
    throw Errors.conflict(
      `An active pause (${existingActivePause.downtimeCode || existingActivePause.id}) already exists on this job.`,
      'ACTIVE_PAUSE_EXISTS'
    );
  }

  const startTime = data.startTime ? new Date(data.startTime) : new Date();
  const activeSeg = await prisma.jobExecutionSegment.findFirst({
    where: { jobId: job.id, status: 'ACTIVE' },
  });

  const result = await prisma.$transaction(async (tx) => {
    const downtime = await tx.jobDowntime.create({
      data: {
        downtimeCode: generateBusinessCode('DT'),
        jobId: job.id,
        segmentId: activeSeg?.id || null,
        equipmentId: data.equipmentId || null,
        equipmentCodeSnapshot: data.equipmentCodeSnapshot || null,
        operatorId: job.operatorId,
        startTime,
        reason: data.reason,
        notes: data.notes ?? null,
        photoUrl: data.photoUrl ?? null,
        proposedTreatment: data.proposedTreatment,
        engineRunning: data.engineRunning,
        isActivePause: true,
        approvalStatus: 'PENDING',
        idempotencyKey: data.idempotencyKey ?? null,
        recordedById: user.id,
      },
    });

    await tx.job.update({
      where: { id: job.id },
      data: { status: 'PAUSED', pausedAt: startTime },
    });
    if (activeSeg) {
      await tx.jobExecutionSegment.update({
        where: { id: activeSeg.id },
        data: { status: 'PAUSED' },
      });
    }

    await writeStatusHistory(tx, {
      job,
      fromStatus: 'IN_PROGRESS',
      toStatus: 'PAUSED',
      user,
      reason: data.reason,
      notes: data.notes || `Paused (${downtime.downtimeCode})`,
    });

    await recordAuditLog({
      req,
      tx,
      action: 'JOB_PAUSED',
      entityType: 'JobDowntime',
      entityId: downtime.id,
      afterData: downtime,
    });

    return downtime;
  });

  return { downtime: result, job: await getOperatorJobDetail(job.id, user) };
}

/**
 * Atomic Resume-from-Pause Workflow: closes active downtime, calculates duration, transitions to IN_PROGRESS.
 */
export async function resumeFromPause({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  if (job.status !== 'PAUSED') {
    throw Errors.unprocessable(
      `Only PAUSED jobs can be resumed from pause (current: ${job.status})`,
      'INVALID_RESUME_STATE'
    );
  }

  const endTime = data.endTime ? new Date(data.endTime) : new Date();

  const updated = await prisma.$transaction(async (tx) => {
    const activePause = await tx.jobDowntime.findFirst({
      where: { jobId: job.id, isActivePause: true, endTime: null },
      orderBy: { startTime: 'desc' },
    });

    if (activePause) {
      if (endTime <= activePause.startTime) {
        throw Errors.unprocessable('Resume timestamp must be after pause start time', 'INVALID_DOWNTIME_WINDOW');
      }
      const durationHours = roundQty((endTime.getTime() - activePause.startTime.getTime()) / (1000 * 60 * 60));
      await tx.jobDowntime.update({
        where: { id: activePause.id },
        data: {
          endTime,
          durationHours,
          isActivePause: false,
          notes: data.notes ? `${activePause.notes || ''} [Resumed: ${data.notes}]`.trim() : activePause.notes,
        },
      });
    }

    await tx.job.update({
      where: { id: job.id },
      data: { status: 'IN_PROGRESS', pausedAt: null },
    });
    await tx.jobExecutionSegment.updateMany({
      where: { jobId: job.id, status: 'PAUSED' },
      data: { status: 'ACTIVE' },
    });

    await recalculateJobWorkHours(job.id, tx);

    await writeStatusHistory(tx, {
      job,
      fromStatus: 'PAUSED',
      toStatus: 'IN_PROGRESS',
      user,
      notes: data.notes || 'Resumed work from pause',
    });

    return activePause;
  });

  return { closedDowntime: updated, job: await getOperatorJobDetail(job.id, user) };
}

export async function recordMeterReading({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  const start = roundQty(data.startReading);
  const end = data.endReading != null ? roundQty(data.endReading) : null;

  if (end !== null && end.lt(start)) {
    throw Errors.unprocessable(
      'End meter reading cannot be less than start meter reading.',
      'INVALID_METER_READING'
    );
  }

  const rohitComparison = await fetchRohitEquipmentMeter(data.equipmentId);
  if (
    rohitComparison.authoritativeReading != null &&
    start.lt(toDecimal(rohitComparison.authoritativeReading))
  ) {
    throw Errors.unprocessable(
      `Start meter reading (${start}) cannot be lower than Rohit's authoritative equipment meter (${rohitComparison.authoritativeReading}).`,
      'METER_BELOW_AUTHORITATIVE'
    );
  }

  const usage = end !== null ? roundQty(end.minus(start)) : null;

  const existing = await prisma.jobMeterReading.findFirst({
    where: { jobId: job.id, equipmentId: data.equipmentId, segmentId: data.segmentId || null },
  });

  const reading = await prisma.$transaction(async (tx) => {
    const row = existing
      ? await tx.jobMeterReading.update({
          where: { id: existing.id },
          data: {
            startReading: start,
            endReading: end,
            engineUsageHours: usage,
            endRecordedAt: end !== null ? new Date() : existing.endRecordedAt,
            startPhotoUrl: data.startPhotoUrl ?? existing.startPhotoUrl,
            endPhotoUrl: data.endPhotoUrl ?? existing.endPhotoUrl,
            rohitAuthoritativeReading:
              rohitComparison.authoritativeReading != null
                ? roundQty(rohitComparison.authoritativeReading)
                : existing.rohitAuthoritativeReading,
            rohitComparisonNote: rohitComparison.note,
          },
        })
      : await tx.jobMeterReading.create({
          data: {
            jobId: job.id,
            segmentId: data.segmentId ?? null,
            equipmentId: data.equipmentId,
            equipmentCodeSnapshot: data.equipmentCodeSnapshot ?? null,
            equipmentNameSnapshot: data.equipmentNameSnapshot ?? null,
            operatorId: job.operatorId,
            operatorUserId: job.operatorUserId,
            startReading: start,
            endReading: end,
            engineUsageHours: usage,
            endRecordedAt: end !== null ? new Date() : null,
            startPhotoUrl: data.startPhotoUrl ?? null,
            endPhotoUrl: data.endPhotoUrl ?? null,
            rohitAuthoritativeReading:
              rohitComparison.authoritativeReading != null
                ? roundQty(rohitComparison.authoritativeReading)
                : null,
            rohitComparisonNote: rohitComparison.note,
          },
        });

    if (data.segmentId) {
      await tx.jobExecutionSegment.update({
        where: { id: data.segmentId },
        data: {
          startMeterReading: start,
          endMeterReading: end,
          engineHours: usage ?? ZERO,
        },
      });
    }

    await recalculateJobWorkHours(job.id, tx);
    await recordAuditLog({
      req,
      tx,
      action: 'JOB_METER_RECORDED',
      entityType: 'JobMeterReading',
      entityId: row.id,
      afterData: row,
    });
    return row;
  });

  return { reading, rohitComparison };
}

export async function requestMeterCorrection({ jobId, readingId, data, user, req }) {
  await loadAuthorizedJob(jobId, user);
  const reading = await prisma.jobMeterReading.findFirst({ where: { id: readingId, jobId } });
  if (!reading) throw Errors.notFound('Meter reading not found');

  const nextStart =
    data.proposedCorrectedStart != null ? roundQty(data.proposedCorrectedStart) : reading.startReading;
  const nextEnd =
    data.proposedCorrectedEnd != null ? roundQty(data.proposedCorrectedEnd) : reading.endReading;
  if (nextEnd != null && toDecimal(nextEnd).lt(toDecimal(nextStart))) {
    throw Errors.unprocessable(
      'Proposed corrected end reading cannot be less than start reading',
      'INVALID_METER_READING'
    );
  }

  const updated = await prisma.jobMeterReading.update({
    where: { id: reading.id },
    data: {
      correctionStatus: 'CORRECTION_REQUESTED',
      proposedCorrectedStart: nextStart,
      proposedCorrectedEnd: nextEnd,
      correctionReason: data.correctionReason,
      correctionRequestedById: user.id,
    },
  });

  await recordAuditLog({
    req,
    action: 'JOB_METER_CORRECTION_REQUESTED',
    entityType: 'JobMeterReading',
    entityId: updated.id,
    afterData: updated,
  });

  return updated;
}

export async function reviewMeterCorrection({ jobId, readingId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  assertNotSelfApproval(job, user, 'meter reading corrections');

  const reading = await prisma.jobMeterReading.findFirst({ where: { id: readingId, jobId } });
  if (!reading) throw Errors.notFound('Meter reading not found');

  const updated = await prisma.$transaction(async (tx) => {
    const start =
      data.decision === 'APPROVED' && reading.proposedCorrectedStart != null
        ? reading.proposedCorrectedStart
        : reading.startReading;
    const end =
      data.decision === 'APPROVED' && reading.proposedCorrectedEnd != null
        ? reading.proposedCorrectedEnd
        : reading.endReading;
    const usage = end != null ? roundQty(toDecimal(end).minus(toDecimal(start))) : reading.engineUsageHours;

    const row = await tx.jobMeterReading.update({
      where: { id: reading.id },
      data: {
        correctionStatus: data.decision,
        startReading: start,
        endReading: end,
        engineUsageHours: usage,
        correctionReviewedById: user.id,
        correctionReviewedAt: new Date(),
        correctionReviewNotes: data.reviewNotes ?? null,
      },
    });

    if (data.decision === 'APPROVED') {
      await tx.jobMeasurementCorrection.create({
        data: {
          jobId: job.id,
          fieldType: 'METER_READING',
          sourceId: reading.id,
          previousValue: { startReading: String(reading.startReading), endReading: reading.endReading ? String(reading.endReading) : null },
          updatedValue: { startReading: String(start), endReading: end ? String(end) : null },
          reason: data.reviewNotes || reading.correctionReason || 'Approved correction',
          authorizedBy: user.id,
          authorizedByName: user.name,
          authorizedByRole: user.role,
        },
      });
    }

    await recalculateJobWorkHours(job.id, tx);
    await recordAuditLog({
      req,
      tx,
      action: `JOB_METER_CORRECTION_${data.decision}`,
      entityType: 'JobMeterReading',
      entityId: row.id,
      afterData: row,
    });
    return row;
  });

  return updated;
}

export async function recordAreaMeasurement({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  const actual = roundQty(data.actualAreaAcres);
  const estimated = roundQty(job.estimatedAcres);

  const diffRatio = estimated.gt(ZERO)
    ? actual.minus(estimated).abs().div(estimated).mul(100)
    : ZERO;
  const discrepancyPercent = diffRatio.toDecimalPlaces(2);
  const requiresReview = discrepancyPercent.gte(15);

  if (requiresReview && !data.discrepancyReason) {
    throw Errors.unprocessable(
      'Discrepancy >= 15% compared to estimated booking area requires an explanation note.',
      'AREA_DISCREPANCY_REASON_REQUIRED'
    );
  }

  const measurement = await prisma.$transaction(async (tx) => {
    const row = await tx.jobAreaMeasurement.create({
      data: {
        jobId: job.id,
        segmentId: data.segmentId ?? null,
        registeredAreaOriginal: job.registeredAreaOriginal,
        registeredAreaAcres: job.registeredAreaAcres,
        estimatedBookingAcres: job.estimatedAcres,
        actualAreaAcres: actual,
        discrepancyPercent,
        requiresReview,
        discrepancyReason: data.discrepancyReason ?? null,
        reviewStatus: requiresReview ? 'PENDING' : 'APPROVED',
        recordedById: user.id,
      },
    });

    if (data.segmentId) {
      await tx.jobExecutionSegment.update({
        where: { id: data.segmentId },
        data: { completedAcres: actual },
      });
    }

    await recalculateJobWorkHours(job.id, tx);
    await recordAuditLog({
      req,
      tx,
      action: 'JOB_AREA_RECORDED',
      entityType: 'JobAreaMeasurement',
      entityId: row.id,
      afterData: row,
    });
    return row;
  });

  return measurement;
}

export async function recordDowntime({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  if (data.idempotencyKey) {
    const dup = await prisma.jobDowntime.findUnique({ where: { idempotencyKey: data.idempotencyKey } });
    if (dup) {
      throw Errors.conflict('Duplicate downtime submission prevented', 'DUPLICATE_DOWNTIME');
    }
  }

  const startTime = new Date(data.startTime);
  const endTime = data.endTime ? new Date(data.endTime) : null;

  if (Number.isNaN(startTime.getTime()) || (endTime && Number.isNaN(endTime.getTime()))) {
    throw Errors.badRequest('Invalid downtime timestamp');
  }
  if (endTime && endTime <= startTime) {
    throw Errors.unprocessable('Downtime endTime must be after startTime', 'INVALID_DOWNTIME_WINDOW');
  }

  // Prevent overlapping downtime intervals on the same job
  const existing = await prisma.jobDowntime.findMany({ where: { jobId: job.id } });
  const checkEnd = endTime || new Date(startTime.getTime() + 24 * 60 * 60 * 1000);
  for (const dt of existing) {
    const dtEnd = dt.endTime || new Date(dt.startTime.getTime() + 24 * 60 * 60 * 1000);
    if (dt.startTime < checkEnd && dtEnd > startTime) {
      throw Errors.conflict(
        `Downtime overlaps with existing downtime window (${dt.startTime.toISOString()}). Overlapping downtime cannot be counted twice.`,
        'OVERLAPPING_DOWNTIME'
      );
    }
  }

  const durationHours = endTime
    ? roundQty((endTime.getTime() - startTime.getTime()) / (1000 * 60 * 60))
    : ZERO;

  const downtime = await prisma.$transaction(async (tx) => {
    const row = await tx.jobDowntime.create({
      data: {
        downtimeCode: generateBusinessCode('DT'),
        jobId: job.id,
        segmentId: data.segmentId ?? null,
        equipmentId: data.equipmentId ?? null,
        equipmentCodeSnapshot: data.equipmentCodeSnapshot ?? null,
        operatorId: job.operatorId,
        startTime,
        endTime,
        durationHours,
        reason: data.reason,
        notes: data.notes ?? null,
        photoUrl: data.photoUrl ?? null,
        proposedTreatment: data.proposedTreatment,
        engineRunning: data.engineRunning,
        isActivePause: endTime === null,
        approvalStatus: 'PENDING',
        idempotencyKey: data.idempotencyKey ?? null,
        recordedById: user.id,
      },
    });
    await recalculateJobWorkHours(job.id, tx);
    await recordAuditLog({
      req,
      tx,
      action: 'JOB_DOWNTIME_RECORDED',
      entityType: 'JobDowntime',
      entityId: row.id,
      afterData: row,
    });
    return row;
  });

  return downtime;
}

export async function approveDowntime({ jobId, downtimeId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  assertNotSelfApproval(job, user, 'downtime adjustments');

  const dt = await prisma.jobDowntime.findFirst({ where: { id: downtimeId, jobId } });
  if (!dt) throw Errors.notFound('Downtime record not found');

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.jobDowntime.update({
      where: { id: dt.id },
      data: {
        approvalStatus: data.approvalStatus,
        approvedTreatment: data.approvedTreatment || dt.proposedTreatment,
        approvedById: user.id,
        approvedAt: new Date(),
        approvalNotes: data.approvalNotes ?? null,
      },
    });
    await recalculateJobWorkHours(job.id, tx);
    await recordAuditLog({
      req,
      tx,
      action: `JOB_DOWNTIME_${data.approvalStatus}`,
      entityType: 'JobDowntime',
      entityId: row.id,
      afterData: row,
    });
    return row;
  });

  return updated;
}

export async function approveWorkHours({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  assertNotSelfApproval(job, user, 'operator payable working hours');

  const updated = await prisma.$transaction(async (tx) => {
    const summary = await recalculateJobWorkHours(job.id, tx);
    const prev = {
      approvedPayableHours: String(summary.approvedPayableHours),
      approvedBillableHours: String(summary.approvedBillableHours),
      approvalStatus: summary.approvalStatus,
    };

    const nextBillable =
      data.approvedBillableHours != null
        ? roundQty(data.approvedBillableHours)
        : summary.approvedBillableHours;
    const nextPayable = roundQty(data.approvedPayableHours);
    const history = Array.isArray(summary.correctionHistory) ? [...summary.correctionHistory] : [];
    history.push({
      action: 'MANAGER_APPROVED',
      actorId: user.id,
      actorName: user.name,
      previous: prev,
      updated: { approvedPayableHours: String(nextPayable), approvedBillableHours: String(nextBillable) },
      notes: data.notes ?? null,
      timestamp: new Date().toISOString(),
    });

    const row = await tx.approvedWorkHours.update({
      where: { id: summary.id },
      data: {
        approvedPayableHours: nextPayable,
        approvedBillableHours: nextBillable,
        approvalStatus: 'APPROVED',
        approvedById: user.id,
        approvedAt: new Date(),
        calculationNotes: data.notes ?? summary.calculationNotes,
        correctionHistory: history,
      },
    });

    await tx.jobMeasurementCorrection.create({
      data: {
        jobId: job.id,
        fieldType: 'PAYABLE_HOURS',
        sourceId: row.id,
        previousValue: prev,
        updatedValue: { approvedPayableHours: String(nextPayable), approvedBillableHours: String(nextBillable) },
        reason: data.notes || 'Approved operator payable hours',
        authorizedBy: user.id,
        authorizedByName: user.name,
        authorizedByRole: user.role,
      },
    });

    return row;
  });

  return updated;
}

export async function addJobPhoto({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  const photo = await prisma.jobPhoto.create({
    data: {
      jobId: job.id,
      equipmentId: data.equipmentId ?? null,
      category: data.category,
      fileUrl: data.fileUrl,
      fileName: data.fileName,
      mimeType: data.mimeType ?? null,
      sizeBytes: data.sizeBytes ?? null,
      caption: data.caption ?? null,
      capturedAt: data.capturedAt ? new Date(data.capturedAt) : null,
      sha256Hash: data.sha256Hash ?? null,
      uploadedById: user.id,
    },
  });

  await recordAuditLog({
    req,
    action: 'JOB_PHOTO_UPLOADED',
    entityType: 'JobPhoto',
    entityId: photo.id,
    afterData: photo,
  });

  return photo;
}

export async function requestVerificationOtp({ jobId, data = {}, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  if (!['IN_PROGRESS', 'PENDING_VERIFICATION', 'PAUSED'].includes(job.status)) {
    throw Errors.unprocessable(
      `Verification OTP can only be issued when job is IN_PROGRESS, PAUSED, or PENDING_VERIFICATION (current: ${job.status})`,
      'INVALID_VERIFICATION_STAGE'
    );
  }

  const existingVer = await prisma.jobVerification.findUnique({ where: { jobId: job.id } });
  if (existingVer?.status === 'VERIFIED') {
    throw Errors.unprocessable(
      'This job is already verified for the current measurement version.',
      'ALREADY_VERIFIED'
    );
  }
  if (existingVer?.status === 'DISPUTED' || existingVer?.status === 'MANAGER_REVIEW_REQUIRED') {
    throw Errors.unprocessable(
      'Cannot issue verification OTP while a dispute is pending manager review. Resolve the dispute first.',
      'DISPUTE_PENDING_REVIEW'
    );
  }

  // Enforce 30-second resend cooldown
  const latestChallenge = getLatestOtpChallenge(existingVer);
  if (latestChallenge?.entry?.issuedAt && !latestChallenge.entry.consumedAt) {
    const elapsedMs = Date.now() - new Date(latestChallenge.entry.issuedAt).getTime();
    if (elapsedMs < OTP_RESEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsedMs) / 1000);
      throw Errors.unprocessable(
        `Please wait ${waitSec}s before requesting a new OTP.`,
        'OTP_RESEND_COOLDOWN',
        { retryAfterSeconds: waitSec }
      );
    }
  }

  // Cryptographically secure 6-digit OTP; only salted SHA-256 hash is persisted
  const otp = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = hashOtp(otp, salt);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);
  const deliveryChannel = data.channel || 'IN_APP_COMPANY';
  const measurementVersion = existingVer?.measurementVersion || 1;
  const isCompanyUser = isManagerReviewer(user);

  const verification = await prisma.$transaction(async (tx) => {
    const summary = await recalculateJobWorkHours(job.id, tx);
    const latestArea = await tx.jobAreaMeasurement.findFirst({
      where: { jobId: job.id },
      orderBy: { recordedAt: 'desc' },
    });

    const history = Array.isArray(existingVer?.approvalHistory)
      ? [...existingVer.approvalHistory]
      : [];

    history.push({
      type: 'OTP_ISSUED',
      measurementVersion,
      otpHash,
      otpSalt: salt,
      issuedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      attempts: 0,
      maxAttempts: OTP_MAX_ATTEMPTS,
      consumedAt: null,
      deliveryChannel,
      issuedByUserId: user.id,
      issuedByName: user.name,
      issuedByRole: user.role,
      notes: data.notes || null,
    });

    const verificationCode = existingVer?.verificationCode || generateBusinessCode('VER');

    const saved = await tx.jobVerification.upsert({
      where: { jobId: job.id },
      update: {
        verificationCode,
        approvalHistory: history,
        actualAreaAcres: latestArea?.actualAreaAcres ?? job.estimatedAcres,
        approvedBillableHours: summary?.approvedBillableHours ?? ZERO,
        approvedDowntimeHours: summary?.approvedNonBillableDowntimeHrs ?? ZERO,
        expectedChargeAmount: summary?.expectedChargeAmount ?? ZERO,
      },
      create: {
        jobId: job.id,
        verificationCode,
        status: 'PENDING',
        verificationMethod: 'FARMER_OTP_SIMULATED',
        farmerNameSnapshot: job.farmerNameSnapshot,
        actualAreaAcres: latestArea?.actualAreaAcres ?? job.estimatedAcres,
        approvedBillableHours: summary?.approvedBillableHours ?? ZERO,
        approvedDowntimeHours: summary?.approvedNonBillableDowntimeHrs ?? ZERO,
        appliedRateSnapshot: job.appliedRateSnapshot,
        expectedChargeAmount: summary?.expectedChargeAmount ?? ZERO,
        approvalHistory: history,
      },
    });

    // Deliver real IN_APP notification to the Company office (Fleet Manager / Super Admin only — NEVER Operator!)
    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'JOB_VERIFICATION_OTP',
        channel: 'IN_APP',
        language: 'hi',
        recipientType: 'FLEET_MANAGER',
        recipientName: 'Company Office / Fleet Manager',
        subject: `Verification OTP for ${job.jobNumber}: ${otp}`,
        message: `कार्य ${job.jobNumber} (${job.farmerNameSnapshot}, ${job.farmerPhoneSnapshot || 'N/A'}) के सत्यापन का OTP: ${otp}। यह 15 मिनट के लिए मान्य है। किसान के कार्य से संतुष्ट होने पर ही ऑपरेटर/किसान से साझा करें।`,
        triggerModule: 'OPERATOR',
        sourceEntityType: 'JobVerification',
        sourceEntityId: saved.id,
      },
    });

    // Honest SIMULATED SMS log for farmer (no live SMS gateway configured in repo)
    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'JOB_VERIFICATION_OTP_SMS',
        channel: 'SMS',
        language: 'hi',
        recipientType: 'FARMER',
        recipientId: job.farmerId || null,
        recipientName: job.farmerNameSnapshot,
        subject: `Dharti OTP: ${job.jobNumber}`,
        message: `धरती एग्री रेंटल्स: कार्य ${job.jobNumber} समाप्त करने हेतु सत्यापन OTP: ${otp} (15 मिनट मान्य)।`,
        triggerModule: 'OPERATOR',
        sourceEntityType: 'JobVerification',
        sourceEntityId: saved.id,
      },
    });

    await recordAuditLog({
      req,
      tx,
      action: 'JOB_VERIFICATION_OTP_ISSUED',
      entityType: 'JobVerification',
      entityId: saved.id,
      afterData: {
        jobId: job.id,
        jobNumber: job.jobNumber,
        maskedOtp: '******',
        measurementVersion,
        deliveryChannel,
        expiresAt: expiresAt.toISOString(),
        issuedByRole: user.role,
      },
    });

    return saved;
  });

  const otpStatus = buildPublicOtpStatus(verification);
  return {
    otpSent: true,
    otpStatus,
    // Expose plaintext OTP once ONLY to authorized company reviewers (NEVER to Operators!)
    ...(isCompanyUser ? { issuedOtp: otp } : {}),
    message: isCompanyUser
      ? 'OTP generated! Share it with the farmer/operator once the farmer confirms satisfaction.'
      : 'OTP requested from company! Company office (Fleet Manager / Admin) has received the OTP in Notifications and will share it once the farmer is satisfied.',
  };
}

export async function submitVerification({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  if (!['IN_PROGRESS', 'PENDING_VERIFICATION', 'PAUSED'].includes(job.status)) {
    throw Errors.unprocessable(
      `Job must be IN_PROGRESS or PENDING_VERIFICATION before farmer verification (current: ${job.status})`,
      'INVALID_VERIFICATION_STAGE'
    );
  }

  if (data.status === 'DISPUTED' && !data.disputeReason) {
    throw Errors.unprocessable(
      'Disagreement reason is required when farmer disputes work.',
      'DISPUTE_REASON_REQUIRED'
    );
  }

  if (data.status === 'VERIFIED' && !data.verificationMethod) {
    throw Errors.unprocessable('Verification method must be specified.', 'VERIFICATION_METHOD_REQUIRED');
  }

  // Strictly validate company-issued OTP when using FARMER_OTP_SIMULATED
  let matchedOtpChallengeIndex = null;
  let masterOtpUsed = false;
  if (data.status === 'VERIFIED' && data.verificationMethod === 'FARMER_OTP_SIMULATED') {
    const code = String(data.verificationCode || '').trim();
    if (!/^\d{6}$/.test(code)) {
      throw Errors.unprocessable(
        'Enter the valid 6-digit verification OTP provided by the company.',
        'OTP_REQUIRED'
      );
    }

    const existingForOtp = await prisma.jobVerification.findUnique({ where: { jobId: job.id } });
    if (existingForOtp?.status === 'DISPUTED' || existingForOtp?.status === 'MANAGER_REVIEW_REQUIRED') {
      throw Errors.unprocessable(
        'Cannot verify while a dispute is pending manager review. Resolve the dispute first.',
        'DISPUTE_PENDING_REVIEW'
      );
    }

    if (!env.isProd && code === MASTER_DEV_OTP) {
      masterOtpUsed = true;
    } else {
      const found = getLatestOtpChallenge(existingForOtp);
      if (!found) {
        throw Errors.unprocessable(
          'No OTP has been issued for this job yet. Click "Request OTP from Company" first.',
          'OTP_NOT_REQUESTED'
        );
      }

      const ch = found.entry;
      if (ch.consumedAt) {
        throw Errors.unprocessable(
          'This OTP has already been used. Request a new OTP if renewed verification is required.',
          'OTP_ALREADY_USED'
        );
      }
      const attempts = Number(ch.attempts || 0);
      if (attempts >= OTP_MAX_ATTEMPTS) {
        throw Errors.unprocessable(
          'OTP is locked after too many failed attempts. Request a new OTP from the company.',
          'OTP_LOCKED'
        );
      }
      if (ch.expiresAt && Date.now() > new Date(ch.expiresAt).getTime()) {
        throw Errors.unprocessable(
          'OTP has expired (15-minute validity). Request a fresh OTP from the company.',
          'OTP_EXPIRED'
        );
      }

      const isValid = verifyOtpHash(code, ch.otpSalt, ch.otpHash);
      if (!isValid) {
        // Persist incremented attempt count outside transaction so failures aren't rolled back
        const nextAttempts = attempts + 1;
        const updatedHistory = [...existingForOtp.approvalHistory];
        updatedHistory[found.index] = {
          ...ch,
          attempts: nextAttempts,
          lastFailedAt: new Date().toISOString(),
        };
        await prisma.jobVerification.update({
          where: { id: existingForOtp.id },
          data: { approvalHistory: updatedHistory },
        });
        await recordAuditLog({
          req,
          action: 'JOB_VERIFICATION_OTP_FAILED',
          entityType: 'JobVerification',
          entityId: existingForOtp.id,
          afterData: { jobId: job.id, attempts: nextAttempts, maxAttempts: OTP_MAX_ATTEMPTS },
        });
        const remaining = Math.max(0, OTP_MAX_ATTEMPTS - nextAttempts);
        throw Errors.unprocessable(
          remaining > 0
            ? `Incorrect OTP. ${remaining} attempt(s) remaining.`
            : 'Incorrect OTP. Maximum attempts reached — request a new OTP from the company.',
          remaining > 0 ? 'INVALID_OTP' : 'OTP_LOCKED',
          { remainingAttempts: remaining }
        );
      }

      matchedOtpChallengeIndex = found.index;
    }
  }

  const result = await prisma.$transaction(async (tx) => {
    const summary = await recalculateJobWorkHours(job.id, tx);
    const latestArea = await tx.jobAreaMeasurement.findFirst({
      where: { jobId: job.id },
      orderBy: { recordedAt: 'desc' },
    });

    const existingVer = await tx.jobVerification.findUnique({ where: { jobId: job.id } });
    const history = Array.isArray(existingVer?.approvalHistory) ? [...existingVer.approvalHistory] : [];
    const now = new Date();

    if (matchedOtpChallengeIndex !== null && history[matchedOtpChallengeIndex]) {
      history[matchedOtpChallengeIndex] = {
        ...history[matchedOtpChallengeIndex],
        consumedAt: now.toISOString(),
        verifiedByUserId: user.id,
      };
    }

    history.push({
      action: data.status,
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      method: data.verificationMethod || null,
      otpVerified: matchedOtpChallengeIndex !== null || masterOtpUsed,
      ...(masterOtpUsed ? { masterOtpUsed: true } : {}),
      reason: data.disputeReason || data.verificationNotes || null,
      timestamp: now.toISOString(),
    });

    const verificationCode = existingVer?.verificationCode || generateBusinessCode('VER');

    const verification = await tx.jobVerification.upsert({
      where: { jobId: job.id },
      update: {
        verificationCode,
        status: data.status,
        verificationMethod: data.verificationMethod ?? null,
        farmerAcknowledged: data.status === 'VERIFIED' ? Boolean(data.farmerAcknowledged || true) : false,
        farmerSignatureData: data.farmerSignatureData ?? null,
        verificationNotes: data.verificationNotes ?? null,
        disputeCategory: data.status === 'DISPUTED' ? data.disputeCategory || 'OTHER' : null,
        disputeReason: data.status === 'DISPUTED' ? data.disputeReason : null,
        disputedAt: data.status === 'DISPUTED' ? now : existingVer?.disputedAt,
        verifiedAt: data.status === 'VERIFIED' ? now : null,
        verifiedByOperatorId: user.id,
        approvalHistory: history,
        actualAreaAcres: latestArea?.actualAreaAcres ?? job.estimatedAcres,
        approvedBillableHours: summary?.approvedBillableHours ?? ZERO,
        approvedDowntimeHours: summary?.approvedNonBillableDowntimeHrs ?? ZERO,
        expectedChargeAmount: summary?.expectedChargeAmount ?? ZERO,
      },
      create: {
        jobId: job.id,
        verificationCode,
        status: data.status,
        verificationMethod: data.verificationMethod ?? null,
        farmerAcknowledged: data.status === 'VERIFIED' ? Boolean(data.farmerAcknowledged || true) : false,
        farmerNameSnapshot: job.farmerNameSnapshot,
        actualAreaAcres: latestArea?.actualAreaAcres ?? job.estimatedAcres,
        approvedBillableHours: summary?.approvedBillableHours ?? ZERO,
        approvedDowntimeHours: summary?.approvedNonBillableDowntimeHrs ?? ZERO,
        appliedRateSnapshot: job.appliedRateSnapshot,
        expectedChargeAmount: summary?.expectedChargeAmount ?? ZERO,
        farmerSignatureData: data.farmerSignatureData ?? null,
        verificationNotes: data.verificationNotes ?? null,
        disputeCategory: data.status === 'DISPUTED' ? data.disputeCategory || 'OTHER' : null,
        disputeReason: data.status === 'DISPUTED' ? data.disputeReason : null,
        disputedAt: data.status === 'DISPUTED' ? now : null,
        verifiedAt: data.status === 'VERIFIED' ? now : null,
        verifiedByOperatorId: user.id,
        approvalHistory: history,
      },
    });

    // Lock existing evidence photos after verification!
    if (data.status === 'VERIFIED') {
      await tx.jobPhoto.updateMany({
        where: { jobId: job.id },
        data: { isLockedAfterVerification: true },
      });
    }

    // Create structured JobDispute record preserving original snapshot & photo refs
    if (data.status === 'DISPUTED') {
      await tx.jobDispute.create({
        data: {
          disputeCode: generateBusinessCode('DSP'),
          jobId: job.id,
          reasonCategory: data.disputeCategory || 'OTHER',
          description: data.disputeReason,
          originalSnapshot: {
            actualAreaAcres: String(latestArea?.actualAreaAcres ?? job.estimatedAcres),
            approvedBillableHours: String(summary?.approvedBillableHours ?? 0),
            engineHours: String(summary?.engineHours ?? 0),
            expectedChargeAmount: String(summary?.expectedChargeAmount ?? 0),
            measurementVersion: verification.measurementVersion,
          },
          originalPhotoRefs: job.photos.map((p) => ({ id: p.id, fileUrl: p.fileUrl, category: p.category })),
          status: 'OPEN',
          raisedByOperatorId: user.id,
        },
      });
    }

    if (job.status !== 'PENDING_VERIFICATION') {
      await tx.job.update({
        where: { id: job.id },
        data: { status: 'PENDING_VERIFICATION' },
      });
      await writeStatusHistory(tx, {
        job,
        fromStatus: job.status,
        toStatus: 'PENDING_VERIFICATION',
        user,
        notes: `Submitted farmer verification (${data.status})`,
      });
    }

    if (data.status === 'DISPUTED') {
      await sendNotification({
        tx,
        req,
        data: {
          eventType: 'JOB_DISPUTED',
          channel: 'IN_APP',
          language: 'hi',
          recipientType: 'FLEET_MANAGER',
          recipientName: 'Fleet Manager',
          subject: `Measurement Disputed: ${job.jobNumber}`,
          message: `कार्य ${job.jobNumber} (${job.farmerNameSnapshot}) पर आपत्ति (${data.disputeCategory || 'OTHER'}): ${data.disputeReason}`,
          triggerModule: 'OPERATOR',
          sourceEntityType: 'JobVerification',
          sourceEntityId: verification.id,
        },
      });
    }

    await recordAuditLog({
      req,
      tx,
      action: `JOB_VERIFICATION_${data.status}`,
      entityType: 'JobVerification',
      entityId: verification.id,
      afterData: sanitizeVerification(verification),
    });

    return verification;
  });

  return sanitizeVerification(result);
}

export async function resolveDispute({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  assertNotSelfApproval(job, user, 'disputed financial measurements');

  const existingVer = await prisma.jobVerification.findUnique({ where: { jobId: job.id } });
  if (!existingVer) throw Errors.notFound('Verification record not found');

  const resolved = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const history = Array.isArray(existingVer.approvalHistory) ? [...existingVer.approvalHistory] : [];
    const prevSnapshot = {
      actualAreaAcres: String(existingVer.actualAreaAcres),
      approvedBillableHours: String(existingVer.approvedBillableHours),
      approvedDowntimeHours: String(existingVer.approvedDowntimeHours),
      expectedChargeAmount: String(existingVer.expectedChargeAmount),
    };

    if (data.actualAreaAcres != null) {
      await tx.jobAreaMeasurement.create({
        data: {
          jobId: job.id,
          registeredAreaOriginal: job.registeredAreaOriginal,
          registeredAreaAcres: job.registeredAreaAcres,
          estimatedBookingAcres: job.estimatedAcres,
          actualAreaAcres: roundQty(data.actualAreaAcres),
          discrepancyPercent: ZERO,
          requiresReview: false,
          discrepancyReason: `Manager adjustment: ${data.correctionNotes}`,
          reviewStatus: 'APPROVED',
          reviewedById: user.id,
          reviewedAt: now,
          recordedById: user.id,
        },
      });
    }

    const summary = await recalculateJobWorkHours(job.id, tx);
    const finalBillable =
      data.approvedBillableHours != null
        ? roundQty(data.approvedBillableHours)
        : summary.approvedBillableHours;
    const finalPayable =
      data.approvedPayableHours != null ? roundQty(data.approvedPayableHours) : finalBillable;
    const finalArea =
      data.actualAreaAcres != null ? roundQty(data.actualAreaAcres) : existingVer.actualAreaAcres;

    const rate = roundMoney(job.appliedRateSnapshot);
    const finalCharge =
      job.billingUnit === 'HOUR'
        ? roundMoney(finalBillable.mul(rate))
        : job.billingUnit === 'ACRE'
        ? roundMoney(finalArea.mul(rate))
        : rate;

    if (summary) {
      await tx.approvedWorkHours.update({
        where: { id: summary.id },
        data: {
          approvedBillableHours: finalBillable,
          approvedPayableHours: finalPayable,
          expectedChargeAmount: finalCharge,
          approvalStatus: 'APPROVED',
          approvedById: user.id,
          approvedAt: now,
          calculationNotes: data.correctionNotes,
        },
      });
    }

    const nextStatus = data.requireRenewedConfirmation ? 'MANAGER_REVIEW_REQUIRED' : 'VERIFIED';
    const nextVersion = (existingVer.measurementVersion || 1) + 1;

    history.push({
      action: 'MANAGER_CORRECTION',
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      notes: data.correctionNotes,
      measurementVersion: nextVersion,
      timestamp: now.toISOString(),
    });

    await tx.jobMeasurementCorrection.create({
      data: {
        jobId: job.id,
        fieldType: 'DISPUTE_RESOLUTION',
        sourceId: existingVer.id,
        previousValue: prevSnapshot,
        updatedValue: {
          actualAreaAcres: String(finalArea),
          approvedBillableHours: String(finalBillable),
          approvedPayableHours: String(finalPayable),
          expectedChargeAmount: String(finalCharge),
        },
        reason: data.correctionNotes,
        authorizedBy: user.id,
        authorizedByName: user.name,
        authorizedByRole: user.role,
      },
    });

    await tx.jobDispute.updateMany({
      where: { jobId: job.id, status: { in: ['OPEN', 'UNDER_REVIEW'] } },
      data: {
        status: 'RESOLVED',
        resolvedById: user.id,
        resolvedAt: now,
        resolutionNotes: data.correctionNotes,
      },
    });

    const verification = await tx.jobVerification.update({
      where: { id: existingVer.id },
      data: {
        status: nextStatus,
        measurementVersion: nextVersion,
        actualAreaAcres: finalArea,
        approvedBillableHours: finalBillable,
        approvedDowntimeHours:
          data.approvedDowntimeHours != null
            ? roundQty(data.approvedDowntimeHours)
            : existingVer.approvedDowntimeHours,
        expectedChargeAmount: finalCharge,
        correctedByManagerId: user.id,
        correctedAt: now,
        correctionNotes: data.correctionNotes,
        verifiedAt: nextStatus === 'VERIFIED' ? now : null,
        approvalHistory: history,
      },
    });

    await recordAuditLog({
      req,
      tx,
      action: 'JOB_DISPUTE_RESOLVED',
      entityType: 'JobVerification',
      entityId: verification.id,
      afterData: verification,
    });

    return verification;
  });

  return resolved;
}

export async function submitFuelEntry({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  const result = await submitFuelToRohitAdapter({ job, data, user, req });

  await recordAuditLog({
    req,
    action: result.deduplicated ? 'OPERATOR_FUEL_DEDUPLICATED' : 'OPERATOR_FUEL_SUBMITTED',
    entityType: 'Job',
    entityId: job.id,
    afterData: result,
  });

  return result;
}

export async function reportBreakdown({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  if (['COMPLETED', 'CANCELLED'].includes(job.status)) {
    throw Errors.unprocessable('Cannot report breakdown on a closed job', 'JOB_ALREADY_CLOSED');
  }

  const now = new Date();
  const output = await prisma.$transaction(async (tx) => {
    const adapterRes = await submitBreakdownToRohitAdapter({ job, data, user, req, tx });

    await tx.jobExecutionSegment.updateMany({
      where: { jobId: job.id, status: { in: ['ACTIVE', 'PAUSED'] } },
      data: {
        status: 'INTERRUPTED',
        endedAt: now,
        ...(data.completedAcresBeforeBreak != null
          ? { completedAcres: roundQty(data.completedAcresBeforeBreak) }
          : {}),
        interruptionReason: `Breakdown (${data.category}, ${data.severity}): ${data.description}`,
      },
    });

    if (data.completedAcresBeforeBreak != null && Number(data.completedAcresBeforeBreak) > 0) {
      await tx.jobAreaMeasurement.create({
        data: {
          jobId: job.id,
          registeredAreaOriginal: job.registeredAreaOriginal,
          registeredAreaAcres: job.registeredAreaAcres,
          estimatedBookingAcres: job.estimatedAcres,
          actualAreaAcres: roundQty(data.completedAcresBeforeBreak),
          discrepancyPercent: ZERO,
          requiresReview: false,
          discrepancyReason: `Partial work preserved before breakdown (${adapterRes.breakdownCode || adapterRes.externalRecordId})`,
          reviewStatus: 'APPROVED',
          recordedById: user.id,
        },
      });
    }

    const updatedJob = await tx.job.update({
      where: { id: job.id },
      data: {
        status: 'INTERRUPTED',
        interruptedAt: now,
        interruptionReason: `Breakdown (${data.category}): ${data.description}`,
        remainingWorkNotes: data.remainingWorkNotes || job.remainingWorkNotes,
      },
    });

    await writeStatusHistory(tx, {
      job,
      fromStatus: job.status,
      toStatus: 'INTERRUPTED',
      user,
      reason: `Breakdown (${data.category})`,
      notes: `${data.equipmentCodeSnapshot || data.equipmentId}: ${data.description}`,
    });

    await recalculateJobWorkHours(job.id, tx);

    await recordAuditLog({
      req,
      tx,
      action: 'OPERATOR_BREAKDOWN_REPORTED',
      entityType: 'Job',
      entityId: job.id,
      afterData: { adapterRes, status: 'INTERRUPTED' },
    });

    return { adapterRes, job: updatedJob };
  });

  const uditNotification = await notifyUditBookingImpact({
    job: output.job,
    fromStatus: job.status,
    toStatus: 'INTERRUPTED',
    reason: `Equipment breakdown: ${data.category}`,
  });

  return { ...output, uditNotification };
}

export async function resumeInterruptedJob({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  if (job.status !== 'INTERRUPTED') {
    throw Errors.unprocessable(
      'Only INTERRUPTED jobs can be resumed with a new segment',
      'JOB_NOT_INTERRUPTED'
    );
  }

  // Enforce Rohit equipment safety approval check before resuming!
  const targetEqId =
    data.primaryEquipmentId ||
    job.resources.find((r) => r.resourceRole === 'PRIMARY_MACHINE')?.equipmentId;

  if (targetEqId) {
    const liveEq = await fetchRohitEquipment(targetEqId);
    if (liveEq && ['BREAKDOWN', 'UNDER_MAINTENANCE', 'RETIRED'].includes(liveEq.condition)) {
      throw Errors.unprocessable(
        `Cannot resume job: equipment ${liveEq.equipmentCode} is still ${liveEq.condition}. Wait for Rohit safety approval or assign a replacement machine through Udit.`,
        'EQUIPMENT_NOT_SAFETY_APPROVED'
      );
    }
  }

  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    const segCount = await tx.jobExecutionSegment.count({ where: { jobId: job.id } });
    const segment = await tx.jobExecutionSegment.create({
      data: {
        jobId: job.id,
        segmentNumber: segCount + 1,
        operatorId: data.operatorId || job.operatorId,
        operatorUserId: data.operatorUserId ?? job.operatorUserId,
        operatorNameSnapshot: data.operatorNameSnapshot || job.operatorNameSnapshot,
        primaryEquipmentId: data.primaryEquipmentId ?? null,
        primaryEquipmentCode: data.primaryEquipmentCode ?? null,
        attachmentEquipmentId: data.attachmentEquipmentId ?? null,
        isReplacement: Boolean(data.isReplacement),
        authorizationRef: data.authorizationRef ?? null,
        startMeterReading: data.startMeterReading != null ? roundQty(data.startMeterReading) : null,
        status: 'ACTIVE',
        startedAt: now,
        notes: data.notes ?? 'Resumed execution segment after interruption',
      },
    });

    // Close any open downtime/pause record (e.g., from EQUIPMENT_BREAKDOWN) when resuming
    const openDowntimes = await tx.jobDowntime.findMany({
      where: { jobId: job.id, endTime: null },
    });
    for (const dt of openDowntimes) {
      if (now > dt.startTime) {
        const durationHours = roundQty((now.getTime() - dt.startTime.getTime()) / (1000 * 60 * 60));
        await tx.jobDowntime.update({
          where: { id: dt.id },
          data: {
            endTime: now,
            durationHours,
            isActivePause: false,
            notes: data.notes ? `${dt.notes || ''} [Resumed: ${data.notes}]`.trim() : dt.notes,
          },
        });
      }
    }

    await tx.job.update({
      where: { id: job.id },
      data: { status: 'IN_PROGRESS', pausedAt: null },
    });

    await recalculateJobWorkHours(job.id, tx);

    await writeStatusHistory(tx, {
      job,
      fromStatus: 'INTERRUPTED',
      toStatus: 'IN_PROGRESS',
      user,
      notes: data.notes || `Started execution segment #${segment.segmentNumber}`,
    });

    return segment;
  });

  return { segment: updated, job: await getOperatorJobDetail(job.id, user) };
}

export async function completeJob({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);

  const existingCompletion = await prisma.jobCompletionEvent.findUnique({ where: { jobId: job.id } });
  if (existingCompletion) {
    throw Errors.conflict(
      `Job ${job.jobNumber} is already completed (event ${existingCompletion.eventId}). Duplicate completion blocked.`,
      'DUPLICATE_COMPLETION_EVENT',
      { eventId: existingCompletion.eventId }
    );
  }

  if (job.status !== 'PENDING_VERIFICATION') {
    throw Errors.unprocessable(
      `Job must be in PENDING_VERIFICATION state before completion (current: ${job.status})`,
      'JOB_NOT_READY_FOR_COMPLETION'
    );
  }

  const openDispute = await prisma.jobDispute.findFirst({
    where: { jobId: job.id, status: { in: ['OPEN', 'UNDER_REVIEW'] } },
  });
  if (openDispute) {
    throw Errors.unprocessable(
      `Cannot complete job while dispute ${openDispute.disputeCode} is unresolved.`,
      'UNRESOLVED_DISPUTE_EXISTS'
    );
  }

  if (!job.verification || job.verification.status !== 'VERIFIED') {
    throw Errors.unprocessable(
      `Cannot complete job until farmer verification is VERIFIED (current: ${job.verification?.status || 'NONE'}).`,
      'FARMER_VERIFICATION_REQUIRED'
    );
  }

  const now = new Date();
  const completionResult = await prisma.$transaction(async (tx) => {
    const dupCheck = await tx.jobCompletionEvent.findUnique({ where: { jobId: job.id } });
    if (dupCheck) {
      throw Errors.conflict('Job already completed', 'DUPLICATE_COMPLETION_EVENT', {
        eventId: dupCheck.eventId,
      });
    }

    const summary = await recalculateJobWorkHours(job.id, tx);
    const latestArea = await tx.jobAreaMeasurement.findFirst({
      where: { jobId: job.id },
      orderBy: { recordedAt: 'desc' },
    });

    const actualAreaAcres = latestArea?.actualAreaAcres
      ? roundQty(latestArea.actualAreaAcres)
      : roundQty(job.verification.actualAreaAcres);
    const approvedBillableHours = roundQty(
      job.verification.approvedBillableHours ?? summary?.approvedBillableHours ?? ZERO
    );
    const approvedPayableHours = roundQty(
      summary?.approvedPayableHours ?? ZERO
    );

    const equipmentIds = job.resources.filter((r) => r.equipmentId).map((r) => r.equipmentId);
    const operatorIds = Array.from(
      new Set([
        job.operatorId,
        ...job.segments.map((s) => s.operatorId),
      ])
    );

    const equipmentMeterReadings = job.meterReadings.map((m) => ({
      equipmentId: m.equipmentId,
      equipmentCode: m.equipmentCodeSnapshot,
      startReading: toDecimal(m.startReading).toFixed(3),
      endReading: m.endReading != null ? toDecimal(m.endReading).toFixed(3) : null,
      engineUsageHours: m.engineUsageHours != null ? toDecimal(m.engineUsageHours).toFixed(3) : null,
    }));

    const eventId = `JCE-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const eventVersion = (job.latestCompletionVersion || 0) + 1;

    const contractPayload = {
      eventId,
      eventVersion,
      sourceModule: 'RITESH_OPERATOR',
      jobId: job.id,
      jobNumber: job.jobNumber,
      bookingId: job.bookingId,
      farmerId: job.farmerId,
      fieldId: job.fieldId,
      rentalServiceId: job.rentalServiceId,
      equipmentIds,
      operatorIds,
      operatorId: job.operatorId,
      executionSegments: job.segments.map((s) => ({
        segmentNumber: s.segmentNumber,
        operatorId: s.operatorId,
        primaryEquipmentId: s.primaryEquipmentId,
        completedAcres: toDecimal(s.completedAcres).toFixed(3),
        engineHours: toDecimal(s.engineHours).toFixed(3),
      })),
      actualAreaAcres: actualAreaAcres.toFixed(3),
      approvedBillableHours: approvedBillableHours.toFixed(3),
      approvedPayableHours: approvedPayableHours.toFixed(3),
      approvedPayableHoursByOperator: job.approvedWorkHours.map((aw) => ({
        operatorId: aw.operatorId,
        operatorName: aw.operatorNameSnapshot,
        segmentId: aw.segmentId,
        approvalStatus: aw.approvalStatus,
        approvedPayableHours: toDecimal(aw.approvedPayableHours).toFixed(3),
      })),
      perEquipmentMeterReadings: equipmentMeterReadings,
      appliedRateSnapshot: roundMoney(job.appliedRateSnapshot).toFixed(2),
      billingUnit: job.billingUnit,
      verificationStatus: job.verification.status,
      verificationReference: job.verification.verificationCode || job.verification.id,
      completedAt: now.toISOString(),
    };

    const event = await tx.jobCompletionEvent.create({
      data: {
        eventId,
        eventVersion,
        sourceModule: 'RITESH_OPERATOR',
        verificationReference: job.verification.verificationCode || job.verification.id,
        jobId: job.id,
        bookingId: job.bookingId,
        farmerId: job.farmerId,
        fieldId: job.fieldId,
        rentalServiceId: job.rentalServiceId,
        equipmentIds,
        operatorId: job.operatorId,
        actualAreaAcres,
        approvedBillableHours,
        approvedPayableHours,
        equipmentMeterReadings,
        appliedRateSnapshot: roundMoney(job.appliedRateSnapshot),
        billingUnit: job.billingUnit,
        verificationStatus: job.verification.status,
        completedAt: now,
        payload: contractPayload,
      },
    });

    await tx.jobExecutionSegment.updateMany({
      where: { jobId: job.id, status: { in: ['ACTIVE', 'PAUSED'] } },
      data: { status: 'COMPLETED', endedAt: now },
    });

    const completedJob = await tx.job.update({
      where: { id: job.id },
      data: { status: 'COMPLETED', completedAt: now, latestCompletionVersion: eventVersion },
    });

    await writeStatusHistory(tx, {
      job,
      fromStatus: job.status,
      toStatus: 'COMPLETED',
      user,
      notes: data?.notes || `Job completed & verified (${eventId})`,
    });

    await recordAuditLog({
      req,
      tx,
      action: 'JOB_COMPLETED',
      entityType: 'JobCompletionEvent',
      entityId: event.id,
      afterData: contractPayload,
    });

    return { job: completedJob, completionEvent: event, contract: contractPayload };
  });

  // Downstream integrations (tracked honestly in downstreamStatus — never faked!)
  const rohitMeterSyncs = [];
  for (const mr of job.meterReadings) {
    if (mr.endReading != null) {
      const syncRes = await pushMeterReadingToRohit({
        equipmentIdOrCode: mr.equipmentId,
        newHours: mr.endReading,
        sourceJobId: job.id,
        user,
        req,
      });
      rohitMeterSyncs.push(syncRes);
    }
  }

  const uditNotification = await notifyUditBookingImpact({
    job: completionResult.job,
    fromStatus: 'PENDING_VERIFICATION',
    toStatus: 'COMPLETED',
    reason: 'Field job verified and completed',
  });

  const strawReaperFollowUp = await triggerStrawReaperFollowUp({
    job: completionResult.job,
    actualHarvestedAcres: completionResult.contract.actualAreaAcres,
    user,
  });

  const downstreamStatus = {
    uditBooking: uditNotification,
    rohitMeters: rohitMeterSyncs,
    strawReaperFollowUp,
    dakshBillingContractReady: true,
  };

  await prisma.jobCompletionEvent.update({
    where: { id: completionResult.completionEvent.id },
    data: { downstreamStatus },
  });

  return { ...completionResult, downstreamStatus, uditNotification };
}

export async function getOperatorHistory(user, query = {}) {
  const periodInfo = query.period
    ? resolveReportingPeriod({
        period: query.period,
        startDate: query.startDate,
        endDate: query.endDate,
      })
    : null;

  const where = {
    ...(isManagerReviewer(user) ? {} : operatorScopeWhere(user)),
    ...(query.status
      ? { status: { in: String(query.status).split(',').map((s) => s.trim().toUpperCase()) } }
      : { status: { in: ['COMPLETED', 'INTERRUPTED', 'CANCELLED'] } }),
    ...(query.serviceCode ? { rentalServiceCode: query.serviceCode } : {}),
    ...(periodInfo
      ? { updatedAt: { gte: periodInfo.startUtc, lt: periodInfo.endUtc } }
      : {}),
  };

  const [rawJobs, payrollItems, fuelLogs, breakdowns] = await Promise.all([
    prisma.job.findMany({
      where,
      include: {
        resources: true,
        meterReadings: true,
        areaMeasurements: { orderBy: { recordedAt: 'desc' }, take: 1 },
        approvedWorkHours: true,
        verification: true,
        completionEvent: true,
        downtimes: true,
      },
      orderBy: [{ updatedAt: 'desc' }],
    }),
    user.employeeCode ? fetchOperatorPayrollSummary(user.employeeCode) : [],
    listFuelLogsForJob({ operatorId: isManagerReviewer(user) ? undefined : user.employeeCode }),
    listBreakdownsForJob({ operatorId: isManagerReviewer(user) ? undefined : user.employeeCode }),
  ]);

  const jobs = rawJobs.map((j) => ({ ...j, verification: sanitizeVerification(j.verification) }));
  return { jobs, payrollItems, fuelLogs, breakdowns, period: periodInfo };
}

export async function getOperatorWorkHours(user, query = {}) {
  const where = isManagerReviewer(user)
    ? {}
    : {
        OR: [
          { operatorUserId: user.id },
          ...(user.employeeCode ? [{ operatorId: user.employeeCode }] : []),
        ],
      };

  if (query.approvalStatus) {
    where.approvalStatus = String(query.approvalStatus).toUpperCase();
  }

  const items = await prisma.approvedWorkHours.findMany({
    where,
    include: {
      job: {
        select: {
          id: true,
          jobNumber: true,
          farmerNameSnapshot: true,
          rentalServiceName: true,
          status: true,
          completedAt: true,
        },
      },
    },
    orderBy: { updatedAt: 'desc' },
  });

  const totals = items.reduce(
    (acc, r) => {
      acc.engineHours += Number(r.engineHours || 0);
      acc.billableHours += Number(r.approvedBillableHours || 0);
      acc.proposedPayableHours += Number(r.proposedPayableHours || 0);
      if (r.approvalStatus === 'APPROVED') {
        acc.approvedPayableHours += Number(r.approvedPayableHours || 0);
      } else {
        acc.pendingCount += 1;
      }
      return acc;
    },
    { engineHours: 0, billableHours: 0, proposedPayableHours: 0, approvedPayableHours: 0, pendingCount: 0 }
  );

  return { items, totals };
}

export async function getOperatorNotifications(user) {
  return prisma.notification.findMany({
    where: isManagerReviewer(user)
      ? {
          OR: [
            { recipientId: user.id },
            { recipientType: { in: ['FLEET_MANAGER', 'MECHANIC_AND_FLEET', 'OPERATOR'] } },
            { triggerModule: 'OPERATOR' },
          ],
        }
      : {
          OR: [
            { recipientId: user.id },
            ...(user.employeeCode ? [{ recipientId: user.employeeCode }] : []),
            { recipientType: 'OPERATOR', recipientId: null },
          ],
        },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
}

export async function getOperatorProfile(user) {
  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: {
      id: true,
      employeeCode: true,
      name: true,
      email: true,
      phone: true,
      isActive: true,
      lastLoginAt: true,
      createdAt: true,
      role: { select: { code: true, name: true } },
    },
  });

  const totalCompleted = await prisma.job.count({
    where: {
      status: 'COMPLETED',
      OR: [
        { operatorUserId: user.id },
        ...(user.employeeCode ? [{ operatorId: user.employeeCode }] : []),
      ],
    },
  });

  const approvedAgg = await prisma.approvedWorkHours.aggregate({
    where: {
      approvalStatus: 'APPROVED',
      OR: [
        { operatorUserId: user.id },
        ...(user.employeeCode ? [{ operatorId: user.employeeCode }] : []),
      ],
    },
    _sum: { approvedPayableHours: true, engineHours: true },
  });

  const payrollItems = user.employeeCode
    ? await fetchOperatorPayrollSummary(user.employeeCode)
    : [];

  return {
    operator: dbUser,
    stats: {
      completedJobs: totalCompleted,
      totalApprovedPayableHours: Number(approvedAgg._sum.approvedPayableHours || 0).toFixed(3),
      totalEngineHours: Number(approvedAgg._sum.engineHours || 0).toFixed(3),
    },
    payrollItems,
  };
}
