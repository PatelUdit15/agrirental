import { prisma } from '../../config/db.js';
import { Errors } from '../../shared/AppError.js';
import { roundMoney, roundQty } from '../../shared/decimal.js';

/**
 * Public Job Assignment Service exposed to Udit (Booking & Fleet Manager) and Daksh (Billing/Payroll).
 */
export async function createJobFromAssignment(assignment, tx = null) {
  const client = tx || prisma;

  if (!assignment?.bookingId || !assignment?.farmerId || !assignment?.operatorId) {
    throw Errors.badRequest('bookingId, farmerId, and operatorId are required to assign a field job');
  }

  const count = await client.job.count();
  const jobNumber = assignment.jobNumber || `JOB-${new Date().getUTCFullYear()}-${String(1001 + count).padStart(4, '0')}`;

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
      registeredAreaAcres: assignment.registeredAreaAcres != null ? roundQty(assignment.registeredAreaAcres) : null,
      estimatedAcres: roundQty(assignment.estimatedAcres),
      operatorId: assignment.operatorId,
      operatorUserId: assignment.operatorUserId ?? null,
      operatorCodeSnapshot: assignment.operatorCodeSnapshot ?? assignment.operatorId,
      operatorNameSnapshot: assignment.operatorNameSnapshot,
      fieldAccessNotes: assignment.fieldAccessNotes ?? null,
      status: 'ASSIGNED',
      scheduledStartAt: new Date(assignment.scheduledStartAt),
      scheduledEndAt: new Date(assignment.scheduledEndAt),
      isSeededAssignment: Boolean(assignment.isSeededAssignment),
      resources: assignment.resources?.length
        ? { create: assignment.resources }
        : undefined,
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
