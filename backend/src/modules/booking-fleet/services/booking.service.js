/**
 * Booking Service — Owner: Udit
 * Handles direct, inquiry-based, group-child, and follow-up bookings.
 * STRICT RULE: Never creates a financial invoice at booking confirmation.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../../config/prisma.js';
import { AppError } from '../../../shared/apiResponse.js';
import { generateRefCode } from '../../../shared/refCode.js';
import { recordAuditLog } from '../../../shared/audit.js';
import { notificationAdapter } from '../../../adapters/daksh.notification.adapter.js';
import { jobsAdapter } from '../../../adapters/ritesh.jobs.adapter.js';
import { pricingService } from './pricing.service.js';
import { schedulingService } from './scheduling.service.js';
import { followupService } from './followup.service.js';

async function getNextQueuePosition(tx) {
  const agg = await tx.bookingQueue.aggregate({
    _max: { queuePosition: true },
  });
  return (agg._max.queuePosition || 0) + 1;
}

export const bookingService = {
  async createBooking(payload, user, options = {}) {
    const {
      farmerId,
      fieldId,
      serviceId,
      groupBookingId = null,
      bookingType = 'DIRECT',
      estimatedQuantity,
      requestedStart,
      requestedEnd = null,
      autoConfirm = false,
      preferredEquipmentIds = null,
      preferredOperatorId = null,
      notes = null,
      idempotencyKey = null,
      originalRequestAt = null,
    } = payload;

    // Idempotency guard for duplicate submissions
    if (idempotencyKey) {
      const existing = await prisma.booking.findUnique({
        where: { idempotencyKey },
        include: { rateSnapshot: true, allocations: true, queueEntry: true, jobHandoff: true },
      });
      if (existing) return { booking: existing, idempotentHit: true };
    }

    const [farmer, field, service] = await Promise.all([
      prisma.farmer.findUnique({ where: { id: farmerId }, include: { village: true } }),
      prisma.field.findUnique({ where: { id: fieldId }, include: { village: true } }),
      prisma.rentalService.findUnique({ where: { id: serviceId }, include: { requiredResources: true } }),
    ]);

    if (!farmer) throw new AppError(404, 'FARMER_NOT_FOUND', 'Farmer not found.');
    if (!field || field.farmerId !== farmerId) {
      throw new AppError(400, 'INVALID_FIELD', 'Selected field does not belong to this farmer.');
    }
    if (!service || !service.isActive) {
      throw new AppError(404, 'SERVICE_NOT_FOUND', 'Rental service not found or inactive.');
    }

    const estQty = new Prisma.Decimal(estimatedQuantity);
    if (estQty.lte(0)) {
      throw new AppError(422, 'INVALID_QUANTITY', 'Estimated quantity must be greater than zero.');
    }

    const start = new Date(requestedStart);
    const durationMins = requestedEnd
      ? Math.max(30, Math.round((new Date(requestedEnd).getTime() - start.getTime()) / 60000))
      : await pricingService.estimateDurationMinutes(service, estQty);
    const end = requestedEnd ? new Date(requestedEnd) : new Date(start.getTime() + durationMins * 60000);
    if (end <= start) {
      throw new AppError(422, 'INVALID_TIME_WINDOW', 'Booking end time must be after start time.');
    }

    // Resolve groupId if groupBookingId provided
    let groupId = null;
    if (groupBookingId) {
      const gb = await prisma.groupBooking.findUnique({ where: { id: groupBookingId } });
      if (!gb) throw new AppError(404, 'GROUP_BOOKING_NOT_FOUND', 'Parent group booking not found.');
      groupId = gb.farmerGroupId;
    }

    const resolvedRate = await pricingService.resolveRate({
      serviceId,
      groupId,
      farmerId,
      effectiveDate: start,
    });

    const booking = await prisma.$transaction(async (tx) => {
      const queuePos = await getNextQueuePosition(tx);
      const created = await tx.booking.create({
        data: {
          code: generateRefCode('BKG'),
          bookingType,
          status: 'PENDING',
          farmerId,
          fieldId,
          serviceId,
          groupBookingId,
          estimatedQuantity: estQty,
          estimatedDurationMins: durationMins,
          setupMinutes: service.defaultSetupMinutes,
          requestedStart: start,
          requestedEnd: end,
          originalRequestAt: originalRequestAt ? new Date(originalRequestAt) : new Date(),
          notes,
          idempotencyKey,
          createdByUserId: user?.id || null,
        },
      });

      await tx.bookingQueue.create({
        data: {
          bookingId: created.id,
          originalRequestAt: created.originalRequestAt,
          queuePosition: queuePos,
          priorityScore: 0,
          status: 'QUEUED',
        },
      });

      await recordAuditLog(tx, {
        user,
        action: 'BOOKING_CREATED',
        entityType: 'Booking',
        entityId: created.id,
        after: { code: created.code, service: service.code, status: created.status },
      });

      return created;
    });

    if (autoConfirm && !options.skipAutoConfirm) {
      if (!resolvedRate.isConfigured) {
        return this.waitlistBooking(
          booking.id,
          `Rate for ${service.name} is not yet configured.`,
          user
        );
      }
      try {
        return await this.confirmBooking(
          booking.id,
          { preferredEquipmentIds, preferredOperatorId },
          user
        );
      } catch (err) {
        if (err.statusCode === 409 && options.fallbackToWaitlist) {
          return this.waitlistBooking(booking.id, err.message, user, err.details?.alternatives || []);
        }
        throw err;
      }
    }

    const full = await prisma.booking.findUnique({
      where: { id: booking.id },
      include: {
        farmer: { include: { village: true } },
        field: { include: { village: true } },
        service: true,
        rateSnapshot: true,
        allocations: true,
        queueEntry: true,
        jobHandoff: true,
      },
    });
    return { booking: full, resolvedRate };
  },

  /**
   * Concurrency-safe atomic booking confirmation.
   * Locks all required resources deterministically inside a PostgreSQL transaction,
   * inserts active ResourceAllocations (backed by btree_gist EXCLUDE constraint),
   * snapshots pricing, hands off job to Ritesh's adapter, and simulates notification.
   * NEVER creates a financial invoice.
   */
  async confirmBooking(bookingId, { preferredEquipmentIds = null, preferredOperatorId = null } = {}, user) {
    const existing = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        farmer: true,
        field: { include: { village: true } },
        service: { include: { requiredResources: true } },
        groupBooking: true,
        rateSnapshot: true,
        queueEntry: true,
      },
    });
    if (!existing) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    if (existing.status === 'CONFIRMED') {
      return { booking: existing, alreadyConfirmed: true };
    }
    if (['COMPLETED', 'CANCELLED', 'IN_PROGRESS'].includes(existing.status)) {
      throw new AppError(400, 'INVALID_STATE_TRANSITION', `Cannot confirm booking in ${existing.status} status.`);
    }

    // Resolve rate (preserve existing snapshot during reschedule if present!)
    const resolvedRate = existing.rateSnapshot
      ? {
          isConfigured: true,
          billingUnit: existing.rateSnapshot.billingUnit,
          appliedRate: existing.rateSnapshot.appliedRate.toString(),
          rateSource: existing.rateSnapshot.rateSource,
          groupRateId: existing.rateSnapshot.groupRateId,
          includesOperator: existing.rateSnapshot.includesOperator,
          includesFuel: existing.rateSnapshot.includesFuel,
        }
      : await pricingService.resolveRate({
          serviceId: existing.serviceId,
          groupId: existing.groupBooking?.farmerGroupId || null,
          farmerId: existing.farmerId,
          effectiveDate: existing.requestedStart,
        });

    if (!resolvedRate.isConfigured) {
      throw new AppError(
        422,
        'RATE_NOT_CONFIGURED',
        `Rental rate for ${existing.service.name} is not configured. Configure the rate before confirming.`
      );
    }

    try {
      const confirmed = await prisma.$transaction(
        async (tx) => {
          // 1. Check availability inside the transaction
          const plan = await schedulingService.findFeasibleResources(
            {
              service: existing.service,
              field: existing.field,
              requestedStart: existing.requestedStart,
              requestedEnd: existing.requestedEnd,
              preferredEquipmentIds,
              preferredOperatorId,
              excludeBookingId: existing.id,
              setupMinutes: existing.setupMinutes,
            },
            tx
          );

          if (!plan.available) {
            const alternatives = await schedulingService.suggestAlternativeSlots(
              {
                service: existing.service,
                field: existing.field,
                requestedStart: existing.requestedStart,
                durationMinutes: existing.estimatedDurationMins,
                excludeBookingId: existing.id,
              },
              tx
            );
            throw new AppError(
              409,
              'RESOURCE_CONFLICT',
              plan.conflicts.join(' '),
              { conflicts: plan.conflicts, alternatives }
            );
          }

          // 2. Build deterministic lock list and acquire pg_advisory_xact_lock in sorted order
          const lockTargets = [
            ...plan.chosenEquipment.map((e) => ({ resourceType: 'EQUIPMENT', resourceId: e.equipment.id })),
            ...(plan.chosenOperator
              ? [{ resourceType: 'OPERATOR', resourceId: plan.chosenOperator.operator.id }]
              : []),
          ];
          await schedulingService.lockResourcesDeterministically(tx, lockTargets);

          // 3. Re-release any prior active allocations for THIS booking (e.g., on reschedule)
          await tx.resourceAllocation.updateMany({
            where: { bookingId: existing.id, status: 'ACTIVE' },
            data: { status: 'RELEASED' },
          });

          // 4. Insert authoritative ACTIVE allocations (enforced by PostgreSQL btree_gist EXCLUDE constraint!)
          for (const e of plan.chosenEquipment) {
            await tx.resourceAllocation.create({
              data: {
                resourceType: 'EQUIPMENT',
                resourceId: e.equipment.id,
                resourceLabel: `${e.equipment.code} - ${e.equipment.name}`,
                resourceKind: e.equipment.resourceKind,
                allocationType: 'BOOKING',
                bookingId: existing.id,
                startTime: e.effectiveStart,
                endTime: e.effectiveEnd,
                status: 'ACTIVE',
                notes: `Booking ${existing.code} (incl. ${e.travelBeforeMinutes}m pre-travel, ${plan.setupMinutes}m setup, ${e.travelAfterMinutes}m post-travel)`,
              },
            });
          }

          if (plan.chosenOperator) {
            await tx.resourceAllocation.create({
              data: {
                resourceType: 'OPERATOR',
                resourceId: plan.chosenOperator.operator.id,
                resourceLabel: `${plan.chosenOperator.operator.code} - ${plan.chosenOperator.operator.fullName}`,
                resourceKind: 'OPERATOR',
                allocationType: 'BOOKING',
                bookingId: existing.id,
                startTime: plan.chosenOperator.effectiveStart,
                endTime: plan.chosenOperator.effectiveEnd,
                status: 'ACTIVE',
                notes: `Booking ${existing.code} operator assignment`,
              },
            });
          }

          // 5. Snapshot rate immutably if not already snapshotted
          const estAmount = pricingService.calculateEstimatedAmount(
            resolvedRate.appliedRate,
            existing.estimatedQuantity
          );
          const snapshot = existing.rateSnapshot
            ? existing.rateSnapshot
            : await tx.bookingRateSnapshot.create({
                data: {
                  bookingId: existing.id,
                  serviceId: existing.serviceId,
                  billingUnit: resolvedRate.billingUnit,
                  appliedRate: resolvedRate.appliedRate,
                  rateSource: resolvedRate.rateSource,
                  groupRateId: resolvedRate.groupRateId,
                  includesOperator: resolvedRate.includesOperator,
                  includesFuel: resolvedRate.includesFuel,
                  estimatedAmount: estAmount,
                },
              });

          // 6. Update booking status & travel buffers
          const updated = await tx.booking.update({
            where: { id: existing.id },
            data: {
              status: 'CONFIRMED',
              travelBeforeMinutes: plan.travelBeforeMinutes,
              travelAfterMinutes: plan.travelAfterMinutes,
            },
          });

          // 7. Update queue status
          await tx.bookingQueue.updateMany({
            where: { bookingId: existing.id },
            data: { status: 'CONFIRMED', waitlistReason: null },
          });

          // 8. Hand off field job to Ritesh's adapter
          await jobsAdapter.createJobHandoff(tx, {
            booking: updated,
            field: existing.field,
            operatorId: plan.chosenOperator?.operator.id || null,
            equipmentIds: plan.chosenEquipment.map((e) => ({
              id: e.equipment.id,
              code: e.equipment.code,
              name: e.equipment.name,
              kind: e.equipment.resourceKind,
            })),
            rateSnapshot: {
              billingUnit: snapshot.billingUnit,
              appliedRate: snapshot.appliedRate.toString(),
              rateSource: snapshot.rateSource,
              includesOperator: snapshot.includesOperator,
              includesFuel: snapshot.includesFuel,
            },
          });

          // 9. Simulated notification via Daksh's live notifications table
          await notificationAdapter.send(tx, {
            recipientType: 'FARMER',
            recipientId: existing.farmer.id,
            recipientName: existing.farmer.fullName,
            recipientAddress: existing.farmer.phone,
            channel: existing.farmer.communicationPreference === 'WHATSAPP' ? 'WHATSAPP' : 'SMS',
            template: 'BOOKING_CONFIRMED',
            message: `Booking ${existing.code} for ${existing.service.name} is confirmed.`,
            sourceEntityType: 'Booking',
            sourceEntityId: existing.id,
            createdById: user?.id || null,
          });

          await recordAuditLog(tx, {
            user,
            action: 'BOOKING_CONFIRMED',
            entityType: 'Booking',
            entityId: existing.id,
            before: { status: existing.status },
            after: {
              status: 'CONFIRMED',
              equipment: plan.chosenEquipment.map((e) => e.equipment.code),
              operator: plan.chosenOperator?.operator.code || null,
              appliedRate: snapshot.appliedRate.toString(),
              travelUsedFallback: plan.travelUsedFallback,
            },
          });

          return updated;
        },
        { maxWait: 10000, timeout: 15000 }
      );

      const full = await prisma.booking.findUnique({
        where: { id: confirmed.id },
        include: {
          farmer: { include: { village: true } },
          field: { include: { village: true } },
          service: true,
          rateSnapshot: true,
          allocations: { where: { status: 'ACTIVE' } },
          queueEntry: true,
          jobHandoff: true,
        },
      });
      return { booking: full };
    } catch (err) {
      const pgCode = err?.code || err?.meta?.code;
      if (pgCode === '23P01' || String(err?.message || '').includes('no_overlapping_active_allocations')) {
        throw new AppError(
          409,
          'RESOURCE_CONFLICT',
          'Concurrent booking conflict detected by PostgreSQL exclusion constraint. Please pick another slot.'
        );
      }
      throw err;
    }
  },

  async waitlistBooking(bookingId, reason, user, alternatives = []) {
    const updated = await prisma.$transaction(async (tx) => {
      const b = await tx.booking.update({
        where: { id: bookingId },
        data: { status: 'WAITLISTED' },
      });
      await tx.bookingQueue.updateMany({
        where: { bookingId },
        data: {
          status: 'WAITLISTED',
          waitlistReason: reason,
          alternativeSlots: alternatives.length ? alternatives : undefined,
        },
      });
      await recordAuditLog(tx, {
        user,
        action: 'BOOKING_WAITLISTED',
        entityType: 'Booking',
        entityId: bookingId,
        reason,
      });
      return b;
    });

    const full = await prisma.booking.findUnique({
      where: { id: updated.id },
      include: { farmer: true, field: true, service: true, queueEntry: true },
    });
    return { booking: full, alternatives };
  },

  async cancelBooking(bookingId, reason, user) {
    const existing = await prisma.booking.findUnique({ where: { id: bookingId } });
    if (!existing) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    if (existing.status === 'COMPLETED') {
      throw new AppError(400, 'INVALID_STATE_TRANSITION', 'Completed bookings cannot be cancelled.');
    }

    return prisma.$transaction(async (tx) => {
      await tx.resourceAllocation.updateMany({
        where: { bookingId, status: 'ACTIVE' },
        data: { status: 'RELEASED' },
      });
      await jobsAdapter.cancelJobHandoff(tx, bookingId, reason);
      await tx.bookingQueue.updateMany({
        where: { bookingId },
        data: { status: 'CANCELLED' },
      });
      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: { status: 'CANCELLED', cancellationReason: reason || 'Cancelled by manager' },
        include: { farmer: true, field: true, service: true },
      });
      await recordAuditLog(tx, {
        user,
        action: 'BOOKING_CANCELLED',
        entityType: 'Booking',
        entityId: bookingId,
        reason,
        before: { status: existing.status },
        after: { status: 'CANCELLED' },
      });
      return updated;
    });
  },

  async rescheduleBooking(
    bookingId,
    { newStart, newEnd = null, trigger = 'MANUAL', reason, referenceId = null, preferredEquipmentIds = null, preferredOperatorId = null },
    user
  ) {
    const existing = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { service: { include: { requiredResources: true } }, field: true, rateSnapshot: true, farmer: true },
    });
    if (!existing) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    if (['COMPLETED', 'CANCELLED'].includes(existing.status)) {
      throw new AppError(400, 'INVALID_STATE_TRANSITION', `Cannot reschedule a ${existing.status} booking.`);
    }

    const start = new Date(newStart);
    const end = newEnd
      ? new Date(newEnd)
      : new Date(start.getTime() + existing.estimatedDurationMins * 60000);
    if (end <= start) {
      throw new AppError(422, 'INVALID_TIME_WINDOW', 'Rescheduled end time must be after start time.');
    }

    const prevStart = existing.requestedStart;
    const prevEnd = existing.requestedEnd;

    // Validate new window BEFORE releasing old slot so booking never loses its slot on conflict
    const check = await schedulingService.findFeasibleResources({
      service: existing.service,
      field: existing.field,
      requestedStart: start,
      requestedEnd: end,
      preferredEquipmentIds,
      preferredOperatorId,
      excludeBookingId: existing.id,
      setupMinutes: existing.setupMinutes,
    });

    if (!check.available) {
      const alternatives = await schedulingService.suggestAlternativeSlots({
        service: existing.service,
        field: existing.field,
        requestedStart: start,
        durationMinutes: existing.estimatedDurationMins,
        excludeBookingId: existing.id,
      });
      throw new AppError(409, 'RESOURCE_CONFLICT', check.conflicts.join(' '), {
        conflicts: check.conflicts,
        alternatives,
      });
    }

    await prisma.$transaction(async (tx) => {
      await tx.booking.update({
        where: { id: bookingId },
        data: { requestedStart: start, requestedEnd: end, status: 'RESCHEDULE_REQUIRED' },
      });
      await tx.rescheduleHistory.create({
        data: {
          bookingId,
          trigger,
          previousStart: prevStart,
          previousEnd: prevEnd,
          newStart: start,
          newEnd: end,
          preservedPriority: true, // NEVER lose original queue priority!
          preservedRate: true,     // NEVER lose agreed pricing snapshot!
          referenceId,
          reason,
          performedByUserId: user?.id || null,
        },
      });
    });

    // Atomically lock new resources & update allocations (preserves originalRequestAt & rateSnapshot!)
    return this.confirmBooking(bookingId, { preferredEquipmentIds, preferredOperatorId }, user);
  },

  /**
   * Idempotent consumer for Ritesh's verified Job completion event.
   * Updates booking to COMPLETED, releases equipment only when physically completed,
   * and triggers linked Straw Reaper booking when service is Combine Harvester.
   */
  async handleJobCompletedEvent({ bookingId, completionEventId, actualAcres, actualHours, completedAt = new Date(), releaseResources = true }, user) {
    const existingHandoff = await prisma.extJobHandoff.findUnique({
      where: { bookingId },
      include: { booking: { include: { service: true, farmer: true, field: true } } },
    });
    if (!existingHandoff) {
      throw new AppError(404, 'JOB_HANDOFF_NOT_FOUND', 'No job handoff found for this booking.');
    }

    // Idempotency check
    if (existingHandoff.completionEventId === completionEventId) {
      return { idempotentHit: true, booking: existingHandoff.booking, linkedBooking: null };
    }

    const booking = await prisma.$transaction(async (tx) => {
      await tx.extJobHandoff.update({
        where: { id: existingHandoff.id },
        data: {
          status: 'COMPLETED',
          completionEventId,
          actualAcres: actualAcres !== undefined && actualAcres !== null ? new Prisma.Decimal(actualAcres) : null,
          actualHours: actualHours !== undefined && actualHours !== null ? new Prisma.Decimal(actualHours) : null,
          completedAt: new Date(completedAt),
        },
      });

      if (releaseResources) {
        await tx.resourceAllocation.updateMany({
          where: { bookingId, status: 'ACTIVE' },
          data: { status: 'RELEASED' },
        });
      }

      await tx.bookingQueue.updateMany({
        where: { bookingId },
        data: { status: 'COMPLETED' },
      });

      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: 'COMPLETED',
          actualCompletedAt: new Date(completedAt),
        },
        include: { service: true, farmer: true, field: true, rateSnapshot: true },
      });

      await recordAuditLog(tx, {
        user,
        action: 'BOOKING_COMPLETED_FROM_JOB',
        entityType: 'Booking',
        entityId: bookingId,
        after: { completionEventId, actualAcres, actualHours, releaseResources },
      });

      return updated;
    });

    // Trigger linked Straw Reaper booking after Combine Harvester verified completion
    let linkedBooking = null;
    if (booking.service.code === 'SVC-HARVESTER') {
      const harvestedAcres = actualAcres ?? booking.estimatedQuantity.toString();
      linkedBooking = await followupService.createStrawReaperFollowUp(
        { sourceBookingId: booking.id, actualHarvestedAcres: harvestedAcres },
        user
      );
    }

    return { booking, linkedBooking, idempotentHit: false };
  },
};

