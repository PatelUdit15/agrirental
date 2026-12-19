/**
 * Breakdown Coordination Service — Owner: Udit
 * Consumes Rohit's breakdown/maintenance events, blocks equipment inside
 * ResourceAllocation, coordinates interruption with Ritesh, identifies affected
 * bookings, preserves queue priority, suggests replacement machines, and notifies farmers.
 */
import { prisma } from '../../../config/prisma.js';
import { AppError } from '../../../shared/apiResponse.js';
import { recordAuditLog } from '../../../shared/audit.js';
import { notificationAdapter } from '../../../adapters/daksh.notification.adapter.js';
import { jobsAdapter } from '../../../adapters/ritesh.jobs.adapter.js';
import { schedulingService } from './scheduling.service.js';

export const breakdownService = {
  async reportEquipmentBlock({ equipmentId, eventType = 'BREAKDOWN', severity = 'HIGH', description, blockedUntil }, user) {
    const eq = await prisma.extEquipmentRef.findUnique({ where: { id: equipmentId } });
    if (!eq) throw new AppError(404, 'EQUIPMENT_NOT_FOUND', 'Equipment reference not found.');

    const now = new Date();
    const until = new Date(blockedUntil);
    if (until <= now) {
      throw new AppError(422, 'INVALID_TIME_WINDOW', 'blockedUntil must be in the future.');
    }

    const result = await prisma.$transaction(async (tx) => {
      // 1. Update equipment status (Rohit dev contract)
      await tx.extEquipmentRef.update({
        where: { id: eq.id },
        data: { status: eventType === 'MAINTENANCE' ? 'MAINTENANCE' : 'BREAKDOWN' },
      });

      // 2. Record breakdown/maintenance event
      const evt = await tx.extBreakdownEvent.create({
        data: {
          equipmentId: eq.id,
          eventType,
          severity,
          description,
          reportedAt: now,
          blockedUntil: until,
        },
      });

      // 3. Find overlapping ACTIVE booking allocations on this equipment
      const overlappingAllocs = await tx.resourceAllocation.findMany({
        where: {
          resourceType: 'EQUIPMENT',
          resourceId: eq.id,
          status: 'ACTIVE',
          allocationType: 'BOOKING',
          startTime: { lt: until },
          endTime: { gt: now },
        },
        include: {
          booking: {
            include: {
              farmer: true,
              field: { include: { village: true } },
              service: { include: { requiredResources: true } },
            },
          },
        },
      });

      // 4. Release affected booking allocations (never delete historical rows!) and mark RESCHEDULE_REQUIRED
      const affected = [];
      for (const alloc of overlappingAllocs) {
        await tx.resourceAllocation.update({
          where: { id: alloc.id },
          data: { status: 'RELEASED', notes: `${alloc.notes || ''} [Released due to ${eventType} ${evt.id}]`.trim() },
        });
        if (alloc.booking && !['COMPLETED', 'CANCELLED'].includes(alloc.booking.status)) {
          await tx.booking.update({
            where: { id: alloc.booking.id },
            data: { status: 'RESCHEDULE_REQUIRED' },
          });
          await jobsAdapter.requestJobInterruption(tx, alloc.booking.id, `${eventType}: ${description}`);
          await tx.rescheduleHistory.create({
            data: {
              bookingId: alloc.booking.id,
              trigger: 'BREAKDOWN',
              previousStart: alloc.booking.requestedStart,
              previousEnd: alloc.booking.requestedEnd,
              preservedPriority: true,
              preservedRate: true,
              referenceId: evt.id,
              reason: `${eq.code} ${eventType}: ${description}`,
              performedByUserId: user?.id || null,
            },
          });
          await notificationAdapter.send(tx, {
            recipientType: 'FARMER',
            recipientId: alloc.booking.farmer.id,
            recipientName: alloc.booking.farmer.fullName,
            recipientAddress: alloc.booking.farmer.phone,
            channel: alloc.booking.farmer.communicationPreference === 'WHATSAPP' ? 'WHATSAPP' : 'SMS',
            template: 'EQUIPMENT_BREAKDOWN_RESCHEDULE',
            message: `Booking ${alloc.booking.code} is impacted by ${eq.code} ${eventType.toLowerCase()}. We are assigning an alternative machine with your queue priority preserved.`,
            sourceEntityType: 'Booking',
            sourceEntityId: alloc.booking.id,
            createdById: user?.id || null,
          });
          affected.push(alloc.booking);
        }
      }

      // 5. Insert authoritative BLOCK allocation inside PostgreSQL resource_allocations
      await tx.resourceAllocation.create({
        data: {
          resourceType: 'EQUIPMENT',
          resourceId: eq.id,
          resourceLabel: `${eq.code} - ${eq.name}`,
          resourceKind: eq.resourceKind,
          allocationType: eventType === 'MAINTENANCE' ? 'MAINTENANCE' : 'BREAKDOWN',
          referenceId: evt.id,
          startTime: now,
          endTime: until,
          status: 'ACTIVE',
          notes: description,
        },
      });

      await recordAuditLog(tx, {
        user,
        action: `EQUIPMENT_${eventType}_BLOCKED`,
        entityType: 'ExtEquipmentRef',
        entityId: eq.id,
        reason: description,
        after: { eventId: evt.id, blockedUntil: until.toISOString(), affectedBookingCount: affected.length },
      });

      return { event: evt, affectedBookings: affected };
    });

    // Suggest replacement compatible equipment for each affected booking
    const suggestions = [];
    for (const b of result.affectedBookings) {
      const check = await schedulingService.findFeasibleResources({
        service: b.service,
        field: b.field,
        requestedStart: b.requestedStart,
        requestedEnd: b.requestedEnd,
        excludeBookingId: b.id,
      });
      suggestions.push({
        bookingId: b.id,
        bookingCode: b.code,
        canSwapImmediately: check.available,
        suggestedEquipment: check.chosenEquipment.map((e) => ({ id: e.equipment.id, code: e.equipment.code, name: e.equipment.name })),
        suggestedOperator: check.chosenOperator?.operator ? { id: check.chosenOperator.operator.id, code: check.chosenOperator.operator.code, name: check.chosenOperator.operator.fullName } : null,
      });
    }

    return { ...result, suggestions };
  },

  async resolveEquipmentBlock(eventId, user) {
    const evt = await prisma.extBreakdownEvent.findUnique({ where: { id: eventId }, include: { equipment: true } });
    if (!evt) throw new AppError(404, 'EVENT_NOT_FOUND', 'Breakdown/maintenance event not found.');

    return prisma.$transaction(async (tx) => {
      const updatedEvt = await tx.extBreakdownEvent.update({
        where: { id: eventId },
        data: { isResolved: true, resolvedAt: new Date() },
      });
      await tx.resourceAllocation.updateMany({
        where: { referenceId: eventId, status: 'ACTIVE' },
        data: { status: 'RELEASED' },
      });
      const stillBlocked = await tx.extBreakdownEvent.count({
        where: { equipmentId: evt.equipmentId, isResolved: false },
      });
      if (stillBlocked === 0) {
        await tx.extEquipmentRef.update({
          where: { id: evt.equipmentId },
          data: { status: 'AVAILABLE' },
        });
      }
      await recordAuditLog(tx, {
        user,
        action: 'EQUIPMENT_BLOCK_RESOLVED',
        entityType: 'ExtBreakdownEvent',
        entityId: eventId,
      });
      return updatedEvt;
    });
  },
};

