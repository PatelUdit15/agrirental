import { prisma } from '../../config/db.js';
import { Errors } from '../../shared/AppError.js';
import { roundMoney, roundQty } from '../../shared/decimal.js';

/**
 * Public Job Assignment Service exposed to Udit (Booking & Fleet Manager) and Daksh (Billing/Payroll).
 * Idempotent via `assignmentIdempotencyKey` (or `bookingId` + `operatorId` check) to prevent duplicates.
 */
export async function createJobFromAssignment(assignment, tx = null) {
  const client = tx || prisma;

  if (!assignment?.bookingId || !assignment?.farmerId || !assignment?.operatorId) {
    throw Errors.badRequest('bookingId, farmerId, and operatorId are required to assign a field job');
  }

  const idemKey = assignment.assignmentIdempotencyKey || null;
  if (idemKey) {
    const dup = await client.job.findUnique({
      where: { assignmentIdempotencyKey: idemKey },
      include: { resources: true },
    });
    if (dup) {
      throw Errors.conflict(
        `Duplicate job assignment prevented. Job ${dup.jobNumber} already exists for this assignment key.`,
        'DUPLICATE_JOB_ASSIGNMENT',
        { existingJobId: dup.id, jobNumber: dup.jobNumber }
      );
    }
  }

  const count = await client.job.count();
  const jobNumber =
    assignment.jobNumber || `JOB-${new Date().getUTCFullYear()}-${String(1001 + count).padStart(4, '0')}`;

  const job = await client.job.create({
    data: {
      jobNumber,
      bookingId: assignment.bookingId,
      bookingRef: assignment.bookingRef || assignment.bookingId,
      farmerId: assignment.farmerId,
      farmerNameSnapshot: assignment.farmerNameSnapshot,
      farmerPhoneSnapshot: assignment.farmerPhoneSnapshot ?? null,
      villageId: assignment.villageId ?? null,
      villageNameSnapshot: assignment.villageNameSnapshot,
      fieldId: assignment.fieldId,
      fieldNameSnapshot: assignment.fieldNameSnapshot,
      cropType: assignment.cropType || 'Soybean',
      rentalServiceId: assignment.rentalServiceId,
      rentalServiceCode: assignment.rentalServiceCode,
      rentalServiceName: assignment.rentalServiceName,
      billingUnit: assignment.billingUnit,
      appliedRateSnapshot: roundMoney(assignment.appliedRateSnapshot),
      registeredAreaOriginal: assignment.registeredAreaOriginal ?? null,
      originalAreaValue: assignment.originalAreaValue != null ? roundQty(assignment.originalAreaValue) : null,
      originalAreaUnit: assignment.originalAreaUnit ?? null,
      conversionFactorUsed: assignment.conversionFactorUsed != null ? assignment.conversionFactorUsed : null,
      registeredAreaAcres: assignment.registeredAreaAcres != null ? roundQty(assignment.registeredAreaAcres) : null,
      estimatedAcres: roundQty(assignment.estimatedAcres),
      estimatedDurationMins: assignment.estimatedDurationMins ?? null,
      specialInstructions: assignment.specialInstructions ?? null,
      operatorId: assignment.operatorId,
      operatorUserId: assignment.operatorUserId ?? null,
      operatorCodeSnapshot: assignment.operatorCodeSnapshot ?? assignment.operatorId,
      operatorNameSnapshot: assignment.operatorNameSnapshot,
      fieldAccessNotes: assignment.fieldAccessNotes ?? null,
      assignmentIdempotencyKey: idemKey,
      status: 'ASSIGNED',
      scheduledStartAt: new Date(assignment.scheduledStartAt),
      scheduledEndAt: new Date(assignment.scheduledEndAt),
      isSeededAssignment: Boolean(assignment.isSeededAssignment),
      resources: assignment.resources?.length ? { create: assignment.resources } : undefined,
      logs: {
        create: {
          fromStatus: null,
          toStatus: 'ASSIGNED',
          actorId: assignment.assignedById ?? null,
          actorName: assignment.assignedByName ?? 'Booking Allocation',
          actorRole: assignment.assignedByRole ?? 'FLEET_MANAGER',
          notes: `Job created from booking ${assignment.bookingRef || assignment.bookingId}`,
        },
      },
      statusHistories: {
        create: {
          jobNumber,
          fromStatus: null,
          toStatus: 'ASSIGNED',
          performedBy: assignment.assignedById ?? null,
          actorName: assignment.assignedByName ?? 'Booking Allocation',
          actorRole: assignment.assignedByRole ?? 'FLEET_MANAGER',
          notes: `Job created from booking ${assignment.bookingRef || assignment.bookingId}`,
        },
      },
    },
    include: { resources: true },
  });

  return job;
}

export async function getJobsByBooking(bookingId) {
  return prisma.job.findMany({
    where: { bookingId },
    include: {
      resources: true,
      verification: true,
      approvedWorkHours: true,
      completionEvent: true,
    },
    orderBy: { createdAt: 'asc' },
  });
}

export async function getJobCompletionContract(jobId) {
  const event = await prisma.jobCompletionEvent.findUnique({ where: { jobId } });
  if (!event) {
    throw Errors.notFound('Job completion contract not yet generated for this job');
  }
  return event.payload;
}

/**
 * Matches docs/integration-contracts.md — returns ONLY manager-approved payable hours for payroll.
 */
export async function getApprovedOperatorHours({ operatorId, periodStart, periodEnd }) {
  const where = {
    approvalStatus: 'APPROVED',
    ...(operatorId ? { operatorId } : {}),
    ...(periodStart || periodEnd
      ? {
          workDate: {
            ...(periodStart ? { gte: new Date(periodStart) } : {}),
            ...(periodEnd ? { lte: new Date(periodEnd) } : {}),
          },
        }
      : {}),
  };

  const rows = await prisma.approvedWorkHours.findMany({
    where,
    include: { job: { select: { id: true, jobNumber: true, completedAt: true } } },
    orderBy: { createdAt: 'desc' },
  });

  const totalApprovedPayableHours = rows.reduce(
    (sum, r) => sum + Number(r.approvedPayableHours || 0),
    0
  );

  return {
    items: rows,
    totalApprovedPayableHours: totalApprovedPayableHours.toFixed(3),
  };
}
