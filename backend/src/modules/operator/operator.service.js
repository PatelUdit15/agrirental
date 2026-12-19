import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';
import { ROLES } from '../../config/constants.js';
import { Errors } from '../../shared/AppError.js';
import { ZERO, roundMoney, roundQty, toDecimal } from '../../shared/decimal.js';
import { getIstDateParts, istMidnightToUtc } from '../../shared/dates.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { sendNotification } from '../notifications/notifications.service.js';
import {
  fetchOperatorPayrollSummary,
  fetchRohitEquipmentMeter,
  notifyUditBookingImpact,
  submitBreakdownToRohitAdapter,
  submitFuelToRohitAdapter,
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
  if (job.resources?.some((r) => r.operatorUserId === user.id || (user.employeeCode && r.operatorId === user.employeeCode))) return true;
  if (job.segments?.some((s) => s.operatorUserId === user.id || (user.employeeCode && s.operatorId === user.employeeCode))) return true;
  return false;
}

function buildOperatorOwnershipFilter(user) {
  return {
    OR: [
      { operatorUserId: user.id },
      ...(user.employeeCode ? [{ operatorId: user.employeeCode }] : []),
      { resources: { some: { operatorUserId: user.id } } },
      { segments: { some: { operatorUserId: user.id } } },
      ...(user.employeeCode ? [{ segments: { some: { operatorId: user.employeeCode } } }] : []),
    ],
  };
}

function assertJobMutable(job, actionLabel = 'modify') {
  if (['COMPLETED', 'CANCELLED'].includes(job.status)) {
    throw Errors.unprocessable(
      `Cannot ${actionLabel} on a closed job (status: ${job.status}).`,
      'JOB_ALREADY_CLOSED'
    );
  }
}

export async function loadAuthorizedJob(jobId, user, { requireOwnerOperator = false } = {}) {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: {
      resources: true,
      segments: { orderBy: { segmentNumber: 'asc' } },
      meterReadings: { orderBy: { createdAt: 'asc' } },
      areaMeasurements: { orderBy: { recordedAt: 'desc' } },
      downtimes: { orderBy: { startTime: 'asc' } },
      photos: { orderBy: { uploadedAt: 'desc' } },
      verification: true,
      approvedWorkHours: { orderBy: { createdAt: 'asc' } },
      logs: { orderBy: { createdAt: 'desc' } },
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
  const matchesOperatorId = Boolean(
    job.operatorId && user.employeeCode && job.operatorId === user.employeeCode
  );
  if (
    user.role === ROLES.OPERATOR ||
    (job.operatorUserId && job.operatorUserId === user.id) ||
    (!job.operatorUserId && matchesOperatorId) ||
    matchesOperatorId
  ) {
    throw Errors.forbidden(
      `Operators cannot self-approve ${actionLabel}. Fleet Manager or Super Admin review is required.`,
      'SELF_APPROVAL_FORBIDDEN'
    );
  }
}

export async function recalculateJobWorkHours(jobId, client = prisma) {
  // Always hold a transaction-scoped FOR UPDATE lock on the parent job row so concurrent
  // recalculations cannot insert duplicate NULL-segment approved_work_hours rows.
  if (client === prisma) {
    return prisma.$transaction((tx) => recalculateJobWorkHours(jobId, tx));
  }

  await client.$queryRaw`SELECT id FROM "jobs" WHERE id = ${jobId}::uuid FOR UPDATE`;

  const job = await client.job.findUnique({
    where: { id: jobId },
    include: {
      meterReadings: true,
      downtimes: true,
      areaMeasurements: { orderBy: { recordedAt: 'desc' }, take: 1 },
      segments: { orderBy: { segmentNumber: 'asc' } },
      verification: true,
    },
  });
  if (!job) return null;

  let engineHours = ZERO;
  for (const mr of job.meterReadings) {
    if (mr.endReading !== null && mr.endReading !== undefined) {
      const start = mr.correctionStatus === 'APPROVED' && mr.proposedCorrectedStart != null
        ? toDecimal(mr.proposedCorrectedStart)
        : toDecimal(mr.startReading);
      const end = mr.correctionStatus === 'APPROVED' && mr.proposedCorrectedEnd != null
        ? toDecimal(mr.proposedCorrectedEnd)
        : toDecimal(mr.endReading);
      const diff = end.minus(start);
      if (diff.gt(ZERO)) engineHours = engineHours.plus(diff);
    }
  }
  engineHours = roundQty(engineHours);

  let totalDowntimeHours = ZERO;
  let approvedNonBillableEngineRunning = ZERO;
  let approvedDowntimeHours = ZERO;
  let hasPartialDowntime = false;

  for (const dt of job.downtimes) {
    const dur = toDecimal(dt.durationHours || 0);
    totalDowntimeHours = totalDowntimeHours.plus(dur);
    if (dt.approvalStatus === 'APPROVED' && dt.proposedTreatment !== 'BILLABLE') {
      // Documented rule: PARTIAL downtime splits 50% non-billable / 50% billable since no override column exists.
      const nonBillablePortion = dt.proposedTreatment === 'PARTIAL' ? roundQty(dur.mul('0.5')) : dur;
      if (dt.proposedTreatment === 'PARTIAL') hasPartialDowntime = true;
      approvedDowntimeHours = approvedDowntimeHours.plus(nonBillablePortion);
      // Avoid double-deduction when engine meter hours are used: only subtract engine-running downtime.
      if (dt.engineRunning) {
        approvedNonBillableEngineRunning = approvedNonBillableEngineRunning.plus(nonBillablePortion);
      }
    }
  }

  let elapsedWorkingHours = ZERO;
  if (job.segments && job.segments.length > 0) {
    const nowMs = Date.now();
    let totalMs = 0;
    for (const seg of job.segments) {
      const startMs = new Date(seg.startedAt).getTime();
      const endMs = seg.endedAt
        ? new Date(seg.endedAt).getTime()
        : job.completedAt
        ? new Date(job.completedAt).getTime()
        : job.status === 'PAUSED' && job.pausedAt
        ? new Date(job.pausedAt).getTime()
        : job.status === 'INTERRUPTED' && job.interruptedAt
        ? new Date(job.interruptedAt).getTime()
        : nowMs;
      if (endMs > startMs) totalMs += endMs - startMs;
    }
    elapsedWorkingHours = roundQty(totalMs / (1000 * 60 * 60));
  } else if (job.startedAt) {
    const endRef =
      job.completedAt ||
      (job.status === 'INTERRUPTED' ? job.interruptedAt : null) ||
      (job.status === 'PAUSED' ? job.pausedAt : null) ||
      new Date();
    const diffHrs = Math.max(0, (endRef.getTime() - job.startedAt.getTime()) / (1000 * 60 * 60));
    elapsedWorkingHours = roundQty(diffHrs);
  }

  const hasEngineMeter = engineHours.gt(ZERO);
  const baseHours = hasEngineMeter ? engineHours : elapsedWorkingHours;
  // When using engine meter readings, deduct only engine-running non-billable downtime.
  // When falling back to wall-clock elapsed hours (no meter readings), deduct all approved non-billable downtime.
  const deductibleDowntime = hasEngineMeter ? approvedNonBillableEngineRunning : approvedDowntimeHours;
  const rawBillable = baseHours.minus(deductibleDowntime);
  const approvedBillableHours = roundQty(rawBillable.lt(ZERO) ? ZERO : rawBillable);
  const approvedPayableHours = approvedBillableHours;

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

  const hasPendingDowntime = job.downtimes.some((d) => d.approvalStatus === 'PENDING');
  const isManagerApproved = Boolean(existing?.approvedById && existing?.approvalStatus === 'APPROVED');
  const isVerifiedOrManagerApproved =
    !hasPendingDowntime && (job.verification?.status === 'VERIFIED' || isManagerApproved);

  const payload = isManagerApproved
    ? {
        // Preserve manager dispute-resolved hours & charge; only keep diagnostic totals fresh.
        engineHours,
        elapsedWorkingHours,
        totalDowntimeHours: roundQty(totalDowntimeHours),
        approvedNonBillableDowntimeHrs: roundQty(approvedDowntimeHours),
      }
    : {
        engineHours,
        elapsedWorkingHours,
        totalDowntimeHours: roundQty(totalDowntimeHours),
        approvedNonBillableDowntimeHrs: roundQty(approvedDowntimeHours),
        approvedBillableHours,
        approvedPayableHours,
        expectedChargeAmount,
        approvalStatus: isVerifiedOrManagerApproved ? 'APPROVED' : 'PENDING',
        ...(hasPartialDowntime && !existing?.calculationNotes
          ? { calculationNotes: 'PARTIAL downtime treated as 50% non-billable / 50% billable.' }
          : {}),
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

  // Keep pending verification preview synchronized if not yet finalized/disputed
  const verification = job.verification;
  if (verification && verification.status === 'PENDING') {
    await client.jobVerification.update({
      where: { id: verification.id },
      data: {
        actualAreaAcres,
        approvedBillableHours,
        approvedDowntimeHours: roundQty(approvedDowntimeHours),
        expectedChargeAmount,
      },
    });
  }

  return summary;
}

export async function getOperatorDashboard(user) {
  const where = isManagerReviewer(user) ? {} : buildOperatorOwnershipFilter(user);

  const jobs = await prisma.job.findMany({
    where,
    include: {
      resources: true,
      verification: true,
      approvedWorkHours: true,
    },
    orderBy: [{ scheduledStartAt: 'asc' }],
  });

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
  const activeJob = jobs.find((j) => ['IN_PROGRESS', 'DISPATCHED', 'ARRIVED', 'PAUSED'].includes(j.status)) || null;
  const completedJobs = jobs.filter((j) => j.status === 'COMPLETED');
  const delayedJobs = jobs.filter(
    (j) =>
      (['ASSIGNED', 'DISPATCHED', 'ARRIVED'].includes(j.status) && j.scheduledStartAt < now) ||
      (['IN_PROGRESS', 'PAUSED'].includes(j.status) && j.scheduledEndAt < now)
  );
  const pendingVerificationJobs = jobs.filter((j) => j.status === 'PENDING_VERIFICATION');

  const approvedHoursAgg = await prisma.approvedWorkHours.aggregate({
    where: {
      approvalStatus: 'APPROVED',
      ...(isManagerReviewer(user)
        ? {}
        : {
            OR: [
              { operatorUserId: user.id },
              ...(user.employeeCode ? [{ operatorId: user.employeeCode }] : []),
            ],
          }),
    },
    _sum: { approvedPayableHours: true },
  });

  const notificationOr = [
    { recipientId: user.id },
    ...(user.employeeCode ? [{ recipientId: user.employeeCode }] : []),
  ];
  if (isManagerReviewer(user)) {
    notificationOr.push({ recipientType: 'FLEET_MANAGER' }, { recipientType: 'MECHANIC_AND_FLEET' });
  }
  const notifications = await prisma.notification.findMany({
    where: { OR: notificationOr },
    orderBy: { createdAt: 'desc' },
    take: 8,
  });

  return {
    summary: {
      todayCount: todayJobs.length,
      upcomingCount: upcomingJobs.length,
      activeCount: activeJob ? 1 : 0,
      completedCount: completedJobs.length,
      delayedCount: delayedJobs.length,
      pendingVerificationCount: pendingVerificationJobs.length,
      approvedWorkingHours: Number(approvedHoursAgg._sum.approvedPayableHours || 0).toFixed(3),
    },
    activeJob,
    todayJobs,
    upcomingJobs,
    completedJobs: completedJobs.slice(0, 5),
    delayedJobs,
    pendingVerificationJobs,
    notifications,
  };
}

export async function listOperatorJobs(user, query = {}) {
  const where = isManagerReviewer(user) ? {} : buildOperatorOwnershipFilter(user);

  if (query.status) {
    const statuses = String(query.status)
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (statuses.length > 0) {
      where.status = { in: statuses };
    }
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

  const jobs = await prisma.job.findMany({
    where,
    include: {
      resources: true,
      verification: true,
      approvedWorkHours: true,
      completionEvent: true,
    },
    orderBy: [{ scheduledStartAt: 'desc' }],
  });

  return jobs;
}

export async function getOperatorJobDetail(jobId, user) {
  return loadAuthorizedJob(jobId, user);
}

export async function transitionJob({ jobId, data, user, req }) {
  await loadAuthorizedJob(jobId, user);

  if (data.toStatus === 'CANCELLED' && user.role === ROLES.OPERATOR) {
    throw Errors.forbidden(
      'Operators cannot cancel jobs. Fleet Manager or Super Admin approval is required.',
      'CANCEL_FORBIDDEN'
    );
  }

  if (data.toStatus === 'COMPLETED') {
    throw Errors.unprocessable(
      'Use the verified completion endpoint (/complete) to finalize a job cleanly.',
      'USE_COMPLETE_ENDPOINT'
    );
  }

  if (data.toStatus === 'INTERRUPTED' && !data.interruptionReason) {
    throw Errors.unprocessable('Interruption reason is required', 'INTERRUPTION_REASON_REQUIRED');
  }

  const now = new Date();
  const { updated, previousStatus } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "jobs" WHERE id = ${jobId}::uuid FOR UPDATE`;
    const job = await tx.job.findUnique({
      where: { id: jobId },
      include: { resources: true },
    });
    if (!job) throw Errors.notFound('Assigned job not found', 'JOB_NOT_FOUND');

    const allowedNext = VALID_TRANSITIONS[job.status] || [];
    if (!allowedNext.includes(data.toStatus)) {
      throw Errors.unprocessable(
        `Invalid job status transition from ${job.status} to ${data.toStatus}`,
        'INVALID_JOB_TRANSITION'
      );
    }

    const updateData = { status: data.toStatus };
    if (data.toStatus === 'DISPATCHED') updateData.dispatchedAt = now;
    if (data.toStatus === 'ARRIVED') {
      updateData.arrivedAt = now;
      if (data.arrivalNotes) updateData.arrivalNotes = data.arrivalNotes;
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

    const row = await tx.job.update({
      where: { id: job.id },
      data: updateData,
    });

    if (job.status === 'PENDING_VERIFICATION' && data.toStatus === 'IN_PROGRESS') {
      const existingVer = await tx.jobVerification.findUnique({ where: { jobId: job.id } });
      if (existingVer) {
        await tx.jobVerification.update({
          where: { id: existingVer.id },
          data: { status: 'PENDING', verifiedAt: null },
        });
      }
    }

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
          ...(data.toStatus === 'INTERRUPTED' ? { endedAt: now, interruptionReason: data.interruptionReason } : {}),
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

    await tx.jobLog.create({
      data: {
        jobId: job.id,
        fromStatus: job.status,
        toStatus: data.toStatus,
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        notes: data.notes || data.arrivalNotes || data.interruptionReason || `Transitioned to ${data.toStatus}`,
      },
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

    return { updated: row, previousStatus: job.status };
  });

  const uditNotification = await notifyUditBookingImpact({
    job: updated,
    fromStatus: previousStatus,
    toStatus: data.toStatus,
    reason: data.interruptionReason || data.cancellationReason || data.notes,
  });

  return { job: await loadAuthorizedJob(updated.id, user), uditNotification };
}

export async function recordMeterReading({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  assertJobMutable(job, 'record meter readings');

  const validEquipmentIds = new Set([
    ...job.resources.map((r) => r.equipmentId).filter(Boolean),
    ...job.segments.flatMap((s) => [s.primaryEquipmentId, s.attachmentEquipmentId]).filter(Boolean),
  ]);
  if (validEquipmentIds.size > 0 && !validEquipmentIds.has(data.equipmentId)) {
    throw Errors.unprocessable(
      `Equipment ${data.equipmentId} is not assigned to job ${job.jobNumber}.`,
      'EQUIPMENT_NOT_ASSIGNED_TO_JOB'
    );
  }

  const start = roundQty(data.startReading);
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

  const reading = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "jobs" WHERE id = ${job.id}::uuid FOR UPDATE`;
    const freshJob = await tx.job.findUnique({ where: { id: job.id }, select: { status: true } });
    assertJobMutable(freshJob, 'record meter readings');

    const existing = await tx.jobMeterReading.findFirst({
      where: { jobId: job.id, equipmentId: data.equipmentId, segmentId: data.segmentId || null },
    });

    const end =
      data.endReading === undefined
        ? existing?.endReading != null
          ? roundQty(existing.endReading)
          : null
        : data.endReading !== null
        ? roundQty(data.endReading)
        : null;

    if (end !== null && end.lt(start)) {
      throw Errors.unprocessable(
        'End meter reading cannot be less than start meter reading.',
        'INVALID_METER_READING'
      );
    }

    const usage = end !== null ? roundQty(end.minus(start)) : null;

    const row = existing
      ? await tx.jobMeterReading.update({
          where: { id: existing.id },
          data: {
            startReading: start,
            endReading: end,
            engineUsageHours: usage,
            endRecordedAt: data.endReading != null ? new Date() : existing.endRecordedAt,
            startPhotoUrl: data.startPhotoUrl ?? existing.startPhotoUrl,
            endPhotoUrl: data.endPhotoUrl ?? existing.endPhotoUrl,
            rohitAuthoritativeReading: rohitComparison.authoritativeReading != null
              ? roundQty(rohitComparison.authoritativeReading)
              : existing.rohitAuthoritativeReading,
            rohitComparisonNote: rohitComparison.note,
            correctionStatus: 'RECORDED',
            proposedCorrectedStart: null,
            proposedCorrectedEnd: null,
            correctionReason: null,
            correctionRequestedById: null,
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
            rohitAuthoritativeReading: rohitComparison.authoritativeReading != null
              ? roundQty(rohitComparison.authoritativeReading)
              : null,
            rohitComparisonNote: rohitComparison.note,
          },
        });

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
  const job = await loadAuthorizedJob(jobId, user);
  assertJobMutable(job, 'request meter corrections');

  const reading = await prisma.jobMeterReading.findFirst({ where: { id: readingId, jobId } });
  if (!reading) throw Errors.notFound('Meter reading not found');

  const nextStart = data.proposedCorrectedStart != null ? roundQty(data.proposedCorrectedStart) : reading.startReading;
  const nextEnd = data.proposedCorrectedEnd != null ? roundQty(data.proposedCorrectedEnd) : reading.endReading;
  if (nextEnd != null && toDecimal(nextEnd).lt(toDecimal(nextStart))) {
    throw Errors.unprocessable('Proposed corrected end reading cannot be less than start reading', 'INVALID_METER_READING');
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
  assertJobMutable(job, 'review meter corrections');
  assertNotSelfApproval(job, user, 'meter reading corrections');

  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "jobs" WHERE id = ${job.id}::uuid FOR UPDATE`;
    const reading = await tx.jobMeterReading.findFirst({ where: { id: readingId, jobId } });
    if (!reading) throw Errors.notFound('Meter reading not found');

    if (reading.correctionStatus !== 'CORRECTION_REQUESTED') {
      throw Errors.unprocessable(
        'Meter reading does not have a pending correction request.',
        'NO_PENDING_CORRECTION'
      );
    }
    if (reading.correctionRequestedById && reading.correctionRequestedById === user.id) {
      throw Errors.forbidden(
        'You cannot review your own meter correction request.',
        'SELF_APPROVAL_FORBIDDEN'
      );
    }

    const start = data.decision === 'APPROVED' && reading.proposedCorrectedStart != null
      ? reading.proposedCorrectedStart
      : reading.startReading;
    const end = data.decision === 'APPROVED' && reading.proposedCorrectedEnd != null
      ? reading.proposedCorrectedEnd
      : reading.endReading;
    if (end != null && toDecimal(end).lt(toDecimal(start))) {
      throw Errors.unprocessable('Corrected end reading cannot be less than start reading.', 'INVALID_METER_READING');
    }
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
  assertJobMutable(job, 'record area measurements');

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

export async function reviewAreaMeasurement({ jobId, measurementId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  assertJobMutable(job, 'review area measurements');
  assertNotSelfApproval(job, user, 'area discrepancy reviews');

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "jobs" WHERE id = ${job.id}::uuid FOR UPDATE`;
    const measurement = await tx.jobAreaMeasurement.findFirst({ where: { id: measurementId, jobId } });
    if (!measurement) throw Errors.notFound('Area measurement not found');
    if (measurement.reviewStatus !== 'PENDING') {
      throw Errors.unprocessable('Area measurement is not pending review.', 'AREA_NOT_PENDING_REVIEW');
    }
    if (measurement.recordedById && measurement.recordedById === user.id) {
      throw Errors.forbidden('You cannot review your own area measurement.', 'SELF_APPROVAL_FORBIDDEN');
    }

    const row = await tx.jobAreaMeasurement.update({
      where: { id: measurement.id },
      data: {
        reviewStatus: data.decision,
        reviewedById: user.id,
        reviewedAt: new Date(),
        reviewNotes: data.reviewNotes ?? null,
      },
    });
    await recalculateJobWorkHours(job.id, tx);
    await recordAuditLog({
      req,
      tx,
      action: `JOB_AREA_${data.decision}`,
      entityType: 'JobAreaMeasurement',
      entityId: row.id,
      afterData: row,
    });
    return row;
  });
}

export async function recordDowntime({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  assertJobMutable(job, 'record downtime');

  const startTime = new Date(data.startTime);
  const endTime = data.endTime ? new Date(data.endTime) : null;

  if (Number.isNaN(startTime.getTime()) || (endTime && Number.isNaN(endTime.getTime()))) {
    throw Errors.badRequest('Invalid downtime timestamp');
  }
  if (endTime && endTime <= startTime) {
    throw Errors.unprocessable('Downtime endTime must be after startTime', 'INVALID_DOWNTIME_WINDOW');
  }

  const durationHours = endTime
    ? roundQty((endTime.getTime() - startTime.getTime()) / (1000 * 60 * 60))
    : ZERO;

  const downtime = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "jobs" WHERE id = ${job.id}::uuid FOR UPDATE`;
    const freshJob = await tx.job.findUnique({ where: { id: job.id }, select: { status: true } });
    assertJobMutable(freshJob, 'record downtime');

    // Prevent overlapping downtime intervals on the same job (checked atomically under row lock)
    const existing = await tx.jobDowntime.findMany({ where: { jobId: job.id } });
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

    const row = await tx.jobDowntime.create({
      data: {
        jobId: job.id,
        segmentId: data.segmentId ?? null,
        startTime,
        endTime,
        durationHours,
        reason: data.reason,
        notes: data.notes ?? null,
        photoUrl: data.photoUrl ?? null,
        proposedTreatment: data.proposedTreatment,
        engineRunning: data.engineRunning,
        approvalStatus: 'PENDING',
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
  assertJobMutable(job, 'approve downtime');
  assertNotSelfApproval(job, user, 'downtime adjustments');

  const dt = await prisma.jobDowntime.findFirst({ where: { id: downtimeId, jobId } });
  if (!dt) throw Errors.notFound('Downtime record not found');

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.jobDowntime.update({
      where: { id: dt.id },
      data: {
        approvalStatus: data.approvalStatus,
        proposedTreatment: data.approvedTreatment || dt.proposedTreatment,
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

export async function addJobPhoto({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  assertJobMutable(job, 'upload photos');
  const photo = await prisma.jobPhoto.create({
    data: {
      jobId: job.id,
      category: data.category,
      fileUrl: data.fileUrl,
      fileName: data.fileName,
      mimeType: data.mimeType ?? null,
      sizeBytes: data.sizeBytes ?? null,
      caption: data.caption ?? null,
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

export async function submitVerification({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  if (!['IN_PROGRESS', 'PENDING_VERIFICATION', 'PAUSED'].includes(job.status)) {
    throw Errors.unprocessable(
      `Job must be IN_PROGRESS or PENDING_VERIFICATION before farmer verification (current: ${job.status})`,
      'INVALID_VERIFICATION_STAGE'
    );
  }

  if (data.status === 'DISPUTED' && !data.disputeReason) {
    throw Errors.unprocessable('Disagreement reason is required when farmer disputes work.', 'DISPUTE_REASON_REQUIRED');
  }

  if (data.status === 'VERIFIED' && !data.verificationMethod) {
    throw Errors.unprocessable('Verification method must be specified.', 'VERIFICATION_METHOD_REQUIRED');
  }

  if (data.status === 'VERIFIED' && data.verificationMethod === 'MANAGER_OVERRIDE' && user.role === ROLES.OPERATOR) {
    throw Errors.forbidden(
      'Operators cannot use MANAGER_OVERRIDE verification method.',
      'MANAGER_OVERRIDE_FORBIDDEN'
    );
  }

  if (data.status === 'VERIFIED' && data.verificationMethod === 'FARMER_OTP_SIMULATED' && !data.verificationCode) {
    throw Errors.unprocessable(
      'Verification code is required for FARMER_OTP_SIMULATED verification.',
      'VERIFICATION_CODE_REQUIRED'
    );
  }

  if (data.status === 'VERIFIED' && data.verificationMethod === 'ONSCREEN_SIGNATURE' && !data.farmerSignatureData) {
    throw Errors.unprocessable(
      'Farmer signature data is required for ONSCREEN_SIGNATURE verification.',
      'SIGNATURE_REQUIRED'
    );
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
    const hasManagerOverride = Boolean(existingVer?.correctedByManagerId);

    history.push({
      action: data.status,
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      method: data.verificationMethod || null,
      reason: data.disputeReason || data.verificationNotes || null,
      timestamp: now.toISOString(),
    });

    const verification = await tx.jobVerification.upsert({
      where: { jobId: job.id },
      update: {
        status: data.status,
        verificationMethod: data.verificationMethod ?? null,
        farmerSignatureData: data.farmerSignatureData ?? null,
        verificationCode: data.verificationCode ?? null,
        verificationNotes: data.verificationNotes ?? null,
        disputeReason: data.status === 'DISPUTED' ? data.disputeReason : null,
        disputedAt: data.status === 'DISPUTED' ? now : existingVer?.disputedAt,
        verifiedAt: data.status === 'VERIFIED' ? now : null,
        verifiedByOperatorId: user.id,
        approvalHistory: history,
        actualAreaAcres: hasManagerOverride
          ? existingVer.actualAreaAcres
          : latestArea?.actualAreaAcres ?? job.estimatedAcres,
        approvedBillableHours: hasManagerOverride
          ? existingVer.approvedBillableHours
          : summary?.approvedBillableHours ?? ZERO,
        approvedDowntimeHours: hasManagerOverride
          ? existingVer.approvedDowntimeHours
          : summary?.approvedNonBillableDowntimeHrs ?? ZERO,
        expectedChargeAmount: hasManagerOverride
          ? existingVer.expectedChargeAmount
          : summary?.expectedChargeAmount ?? ZERO,
      },
      create: {
        jobId: job.id,
        status: data.status,
        verificationMethod: data.verificationMethod ?? null,
        farmerNameSnapshot: job.farmerNameSnapshot,
        actualAreaAcres: latestArea?.actualAreaAcres ?? job.estimatedAcres,
        approvedBillableHours: summary?.approvedBillableHours ?? ZERO,
        approvedDowntimeHours: summary?.approvedNonBillableDowntimeHrs ?? ZERO,
        appliedRateSnapshot: job.appliedRateSnapshot,
        expectedChargeAmount: summary?.expectedChargeAmount ?? ZERO,
        farmerSignatureData: data.farmerSignatureData ?? null,
        verificationCode: data.verificationCode ?? null,
        verificationNotes: data.verificationNotes ?? null,
        disputeReason: data.status === 'DISPUTED' ? data.disputeReason : null,
        disputedAt: data.status === 'DISPUTED' ? now : null,
        verifiedAt: data.status === 'VERIFIED' ? now : null,
        verifiedByOperatorId: user.id,
        approvalHistory: history,
      },
    });

    if (job.status !== 'PENDING_VERIFICATION') {
      await tx.job.update({
        where: { id: job.id },
        data: { status: 'PENDING_VERIFICATION' },
      });
      await tx.jobLog.create({
        data: {
          jobId: job.id,
          fromStatus: job.status,
          toStatus: 'PENDING_VERIFICATION',
          actorId: user.id,
          actorName: user.name,
          actorRole: user.role,
          notes: `Submitted farmer verification (${data.status})`,
        },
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
          message: `कार्य ${job.jobNumber} (${job.farmerNameSnapshot}) पर आपत्ति: ${data.disputeReason}`,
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
      afterData: verification,
    });

    return verification;
  });

  return result;
}

export async function resolveDispute({ jobId, data, user, req }) {
  const job = await loadAuthorizedJob(jobId, user);
  assertJobMutable(job, 'resolve disputes');
  assertNotSelfApproval(job, user, 'disputed financial measurements');

  const existingVer = await prisma.jobVerification.findUnique({ where: { jobId: job.id } });
  if (!existingVer) throw Errors.notFound('Verification record not found');

  const resolved = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const history = Array.isArray(existingVer.approvalHistory) ? [...existingVer.approvalHistory] : [];
    history.push({
      action: 'MANAGER_CORRECTION',
      actorId: user.id,
      actorName: user.name,
      actorRole: user.role,
      notes: data.correctionNotes,
      timestamp: now.toISOString(),
    });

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
    const finalBillable = data.approvedBillableHours != null
      ? roundQty(data.approvedBillableHours)
      : summary.approvedBillableHours;
    const finalPayable = data.approvedPayableHours != null
      ? roundQty(data.approvedPayableHours)
      : finalBillable;
    const finalArea = data.actualAreaAcres != null
      ? roundQty(data.actualAreaAcres)
      : existingVer.actualAreaAcres;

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

    const verification = await tx.jobVerification.update({
      where: { id: existingVer.id },
      data: {
        status: nextStatus,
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
  const result = await submitFuelToRohitAdapter({ job, data, req });

  await recordAuditLog({
    req,
    action: 'OPERATOR_FUEL_SUBMITTED',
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
    const adapterRes = await submitBreakdownToRohitAdapter({ job, data, req, tx });

    await tx.jobExecutionSegment.updateMany({
      where: { jobId: job.id, status: { in: ['ACTIVE', 'PAUSED'] } },
      data: {
        status: 'INTERRUPTED',
        endedAt: now,
        interruptionReason: `Breakdown (${data.category}): ${data.description}`,
      },
    });

    const updatedJob = await tx.job.update({
      where: { id: job.id },
      data: {
        status: 'INTERRUPTED',
        interruptedAt: now,
        interruptionReason: `Breakdown (${data.category}): ${data.description}`,
        remainingWorkNotes: data.remainingWorkNotes || job.remainingWorkNotes,
      },
    });

    await tx.jobLog.create({
      data: {
        jobId: job.id,
        fromStatus: job.status,
        toStatus: 'INTERRUPTED',
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        notes: `Machine breakdown reported (${data.equipmentCodeSnapshot || data.equipmentId}): ${data.description}`,
        metadata: adapterRes,
      },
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
    throw Errors.unprocessable('Only INTERRUPTED jobs can be resumed with a new segment', 'JOB_NOT_INTERRUPTED');
  }

  const isReassigningOperator = Boolean(
    (data.operatorId && data.operatorId !== job.operatorId) ||
    (data.operatorUserId && data.operatorUserId !== job.operatorUserId) ||
    (data.operatorNameSnapshot && data.operatorNameSnapshot !== job.operatorNameSnapshot)
  );
  const isReassigningEquipment = Boolean(
    data.primaryEquipmentId || data.primaryEquipmentCode || data.attachmentEquipmentId
  );
  if (user.role === ROLES.OPERATOR && (isReassigningOperator || isReassigningEquipment)) {
    throw Errors.forbidden(
      'Operators cannot reassign operator or equipment when resuming an interrupted job.',
      'REASSIGNMENT_FORBIDDEN'
    );
  }

  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "jobs" WHERE id = ${job.id}::uuid FOR UPDATE`;
    const freshJob = await tx.job.findUnique({ where: { id: job.id } });
    if (!freshJob || freshJob.status !== 'INTERRUPTED') {
      throw Errors.unprocessable('Only INTERRUPTED jobs can be resumed with a new segment', 'JOB_NOT_INTERRUPTED');
    }

    const nextOperatorId = data.operatorId || freshJob.operatorId;
    const nextOperatorUserId = data.operatorUserId !== undefined ? data.operatorUserId : freshJob.operatorUserId;
    const nextOperatorName = data.operatorNameSnapshot || freshJob.operatorNameSnapshot;

    const segCount = await tx.jobExecutionSegment.count({ where: { jobId: job.id } });
    const segment = await tx.jobExecutionSegment.create({
      data: {
        jobId: job.id,
        segmentNumber: segCount + 1,
        operatorId: nextOperatorId,
        operatorUserId: nextOperatorUserId,
        operatorNameSnapshot: nextOperatorName,
        primaryEquipmentId: data.primaryEquipmentId ?? null,
        primaryEquipmentCode: data.primaryEquipmentCode ?? null,
        attachmentEquipmentId: data.attachmentEquipmentId ?? null,
        status: 'ACTIVE',
        startedAt: now,
        notes: data.notes ?? 'Resumed execution segment after interruption',
      },
    });

    await tx.job.update({
      where: { id: job.id },
      data: {
        status: 'IN_PROGRESS',
        pausedAt: null,
        ...(isReassigningOperator
          ? {
              operatorId: nextOperatorId,
              operatorUserId: nextOperatorUserId,
              operatorNameSnapshot: nextOperatorName,
            }
          : {}),
      },
    });

    await tx.jobLog.create({
      data: {
        jobId: job.id,
        fromStatus: 'INTERRUPTED',
        toStatus: 'IN_PROGRESS',
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        notes: data.notes || `Started execution segment #${segment.segmentNumber}`,
      },
    });

    return segment;
  });

  return { segment: updated, job: await loadAuthorizedJob(job.id, user) };
}

export async function completeJob({ jobId, data, user, req }) {
  await loadAuthorizedJob(jobId, user);

  const now = new Date();
  const completionResult = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "jobs" WHERE id = ${jobId}::uuid FOR UPDATE`;

    const freshJob = await tx.job.findUnique({
      where: { id: jobId },
      include: {
        resources: true,
        meterReadings: { orderBy: { createdAt: 'asc' } },
        areaMeasurements: { orderBy: { recordedAt: 'desc' }, take: 1 },
        downtimes: true,
        verification: true,
        approvedWorkHours: { orderBy: { createdAt: 'asc' } },
        completionEvent: true,
      },
    });
    if (!freshJob) {
      throw Errors.notFound('Assigned job not found', 'JOB_NOT_FOUND');
    }

    const dupCheck = freshJob.completionEvent;
    if (dupCheck) {
      if (data?.idempotencyKey && dupCheck.payload?.idempotencyKey === data.idempotencyKey) {
        return {
          job: freshJob,
          completionEvent: dupCheck,
          contract: dupCheck.payload,
          deduplicated: true,
        };
      }
      throw Errors.conflict(
        `Job ${freshJob.jobNumber} is already completed (event ${dupCheck.eventId}). Duplicate completion blocked.`,
        'DUPLICATE_COMPLETION_EVENT',
        { eventId: dupCheck.eventId }
      );
    }

    if (freshJob.status !== 'PENDING_VERIFICATION') {
      throw Errors.unprocessable(
        `Job must be in PENDING_VERIFICATION state before completion (current: ${freshJob.status})`,
        'JOB_NOT_READY_FOR_COMPLETION'
      );
    }

    if (!freshJob.verification || freshJob.verification.status !== 'VERIFIED') {
      throw Errors.unprocessable(
        `Cannot complete job until farmer verification is VERIFIED (current: ${freshJob.verification?.status || 'NONE'}).`,
        'FARMER_VERIFICATION_REQUIRED'
      );
    }

    if (freshJob.downtimes.some((d) => d.approvalStatus === 'PENDING')) {
      throw Errors.unprocessable(
        'Cannot complete job while downtime entries are still PENDING approval.',
        'PENDING_DOWNTIME_APPROVAL'
      );
    }

    if (freshJob.meterReadings.some((m) => m.endReading === null || m.endReading === undefined)) {
      throw Errors.unprocessable(
        'Cannot complete job until all meter readings have an endReading recorded.',
        'INCOMPLETE_METER_READINGS'
      );
    }

    const latestArea = freshJob.areaMeasurements[0] || null;
    if (latestArea && latestArea.requiresReview && latestArea.reviewStatus !== 'APPROVED') {
      throw Errors.unprocessable(
        'Area discrepancy >= 15% requires manager review and approval before completing the job.',
        'AREA_REVIEW_REQUIRED'
      );
    }

    const existingSummary = freshJob.approvedWorkHours.find(
      (aw) => aw.operatorId === freshJob.operatorId && aw.segmentId === null
    );
    const isManagerResolved = Boolean(
      freshJob.verification.correctedByManagerId ||
      (existingSummary?.approvedById && existingSummary?.approvalStatus === 'APPROVED')
    );

    // Preserve manager dispute-resolved approvedWorkHours & verification.actualAreaAcres
    let summary = existingSummary || null;
    if (!isManagerResolved) {
      summary = await recalculateJobWorkHours(freshJob.id, tx);
    }

    const actualAreaAcres = isManagerResolved
      ? roundQty(freshJob.verification.actualAreaAcres)
      : latestArea?.actualAreaAcres
      ? roundQty(latestArea.actualAreaAcres)
      : roundQty(freshJob.verification.actualAreaAcres);
    const approvedBillableHours = isManagerResolved
      ? roundQty(existingSummary?.approvedBillableHours ?? freshJob.verification.approvedBillableHours ?? ZERO)
      : roundQty(freshJob.verification.approvedBillableHours ?? summary?.approvedBillableHours ?? ZERO);
    const approvedPayableHours = roundQty(
      summary?.approvedPayableHours ?? approvedBillableHours
    );

    const freshApprovedWorkHours = await tx.approvedWorkHours.findMany({
      where: { jobId: freshJob.id },
      orderBy: { createdAt: 'asc' },
    });

    const equipmentIds = freshJob.resources
      .filter((r) => r.equipmentId)
      .map((r) => r.equipmentId);

    const equipmentMeterReadings = freshJob.meterReadings.map((m) => ({
      equipmentId: m.equipmentId,
      equipmentCode: m.equipmentCodeSnapshot,
      startReading: toDecimal(m.startReading).toFixed(3),
      endReading: m.endReading != null ? toDecimal(m.endReading).toFixed(3) : null,
      engineUsageHours: m.engineUsageHours != null ? toDecimal(m.engineUsageHours).toFixed(3) : null,
    }));

    const eventId = `JCE-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const contractPayload = {
      eventId,
      jobId: freshJob.id,
      jobNumber: freshJob.jobNumber,
      bookingId: freshJob.bookingId,
      farmerId: freshJob.farmerId,
      fieldId: freshJob.fieldId,
      rentalServiceId: freshJob.rentalServiceId,
      equipmentIds,
      operatorId: freshJob.operatorId,
      actualAreaAcres: actualAreaAcres.toFixed(3),
      approvedBillableHours: approvedBillableHours.toFixed(3),
      approvedPayableHours: approvedPayableHours.toFixed(3),
      perEquipmentMeterReadings: equipmentMeterReadings,
      appliedRateSnapshot: roundMoney(freshJob.appliedRateSnapshot).toFixed(2),
      billingUnit: freshJob.billingUnit,
      verificationStatus: freshJob.verification.status,
      completedAt: now.toISOString(),
      ...(data?.idempotencyKey ? { idempotencyKey: data.idempotencyKey } : {}),
      payableHourRecords: freshApprovedWorkHours.map((aw) => ({
        operatorId: aw.operatorId,
        operatorName: aw.operatorNameSnapshot,
        segmentId: aw.segmentId,
        approvedPayableHours: toDecimal(aw.approvedPayableHours).toFixed(3),
      })),
    };

    const event = await tx.jobCompletionEvent.create({
      data: {
        eventId,
        jobId: freshJob.id,
        bookingId: freshJob.bookingId,
        farmerId: freshJob.farmerId,
        fieldId: freshJob.fieldId,
        rentalServiceId: freshJob.rentalServiceId,
        equipmentIds,
        operatorId: freshJob.operatorId,
        actualAreaAcres,
        approvedBillableHours,
        approvedPayableHours,
        equipmentMeterReadings,
        appliedRateSnapshot: roundMoney(freshJob.appliedRateSnapshot),
        billingUnit: freshJob.billingUnit,
        verificationStatus: freshJob.verification.status,
        completedAt: now,
        payload: contractPayload,
      },
    });

    await tx.jobExecutionSegment.updateMany({
      where: { jobId: freshJob.id, status: { in: ['ACTIVE', 'PAUSED'] } },
      data: { status: 'COMPLETED', endedAt: now },
    });

    const completedJob = await tx.job.update({
      where: { id: freshJob.id },
      data: { status: 'COMPLETED', completedAt: now },
    });

    await tx.jobLog.create({
      data: {
        jobId: freshJob.id,
        fromStatus: freshJob.status,
        toStatus: 'COMPLETED',
        actorId: user.id,
        actorName: user.name,
        actorRole: user.role,
        notes: data?.notes || `Job completed & verified (${eventId})`,
      },
    });

    await recordAuditLog({
      req,
      tx,
      action: 'JOB_COMPLETED',
      entityType: 'JobCompletionEvent',
      entityId: event.id,
      afterData: contractPayload,
    });

    return { job: completedJob, completionEvent: event, contract: contractPayload, deduplicated: false };
  });

  if (completionResult.deduplicated) {
    return completionResult;
  }

  const uditNotification = await notifyUditBookingImpact({
    job: completionResult.job,
    fromStatus: 'PENDING_VERIFICATION',
    toStatus: 'COMPLETED',
    reason: 'Field job verified and completed',
  });

  return { ...completionResult, uditNotification };
}

export async function getOperatorHistory(user) {
  const jobs = await prisma.job.findMany({
    where: {
      status: { in: ['COMPLETED', 'INTERRUPTED', 'CANCELLED'] },
      ...(isManagerReviewer(user) ? {} : buildOperatorOwnershipFilter(user)),
    },
    include: {
      resources: true,
      meterReadings: true,
      areaMeasurements: { orderBy: { recordedAt: 'desc' }, take: 1 },
      approvedWorkHours: true,
      verification: true,
      completionEvent: true,
    },
    orderBy: [{ updatedAt: 'desc' }],
  });

  const payrollItems = user.employeeCode
    ? await fetchOperatorPayrollSummary(user.employeeCode)
    : [];

  return { jobs, payrollItems };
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
