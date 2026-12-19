import { prisma } from '../../../config/prisma.js';
import { AppError } from '../../../shared/apiResponse.js';
import { recordAuditLog } from '../../../shared/audit.js';

export const queueService = {
  async listQueue({ status } = {}) {
    const where = status ? { status } : { status: { in: ['QUEUED', 'WAITLISTED', 'PROMOTED'] } };
    const items = await prisma.bookingQueue.findMany({
      where,
      include: {
        booking: {
          include: {
            farmer: { select: { id: true, code: true, fullName: true, phone: true } },
            field: { select: { id: true, code: true, name: true, standardizedAcres: true, village: { select: { id: true, name: true } } } },
            service: { select: { id: true, code: true, name: true, billingUnit: true } },
            groupBooking: { select: { id: true, code: true } },
          },
        },
      },
      orderBy: [{ priorityScore: 'desc' }, { originalRequestAt: 'asc' }],
    });

    // Assign live computed fair rank (1-based)
    return items.map((entry, idx) => ({
      ...entry,
      effectiveRank: idx + 1,
    }));
  },

  async overridePriority(queueId, { priorityScore, reason }, user) {
    if (!reason || reason.trim().length < 5) {
      throw new AppError(422, 'OVERRIDE_REASON_REQUIRED', 'A clear override reason (min 5 characters) is mandatory.');
    }

    const existing = await prisma.bookingQueue.findUnique({ where: { id: queueId } });
    if (!existing) throw new AppError(404, 'QUEUE_ENTRY_NOT_FOUND', 'Queue entry not found.');

    return prisma.$transaction(async (tx) => {
      const updated = await tx.bookingQueue.update({
        where: { id: queueId },
        data: {
          priorityScore: Number(priorityScore),
          priorityOverrideBy: user?.id || 'UNKNOWN',
          priorityOverrideAt: new Date(),
          overrideReason: reason.trim(),
        },
        include: { booking: { select: { id: true, code: true } } },
      });

      await recordAuditLog(tx, {
        user,
        action: 'QUEUE_PRIORITY_OVERRIDE',
        entityType: 'BookingQueue',
        entityId: queueId,
        reason: reason.trim(),
        before: { priorityScore: existing.priorityScore },
        after: { priorityScore: updated.priorityScore, bookingCode: updated.booking.code },
      });

      return updated;
    });
  },

  async promoteQueueEntry(queueId, user) {
    const existing = await prisma.bookingQueue.findUnique({
      where: { id: queueId },
      include: { booking: true },
    });
    if (!existing) throw new AppError(404, 'QUEUE_ENTRY_NOT_FOUND', 'Queue entry not found.');

    return prisma.$transaction(async (tx) => {
      const updated = await tx.bookingQueue.update({
        where: { id: queueId },
        data: { status: 'PROMOTED' },
      });
      await recordAuditLog(tx, {
        user,
        action: 'QUEUE_ENTRY_PROMOTED',
        entityType: 'BookingQueue',
        entityId: queueId,
        after: { bookingCode: existing.booking.code },
      });
      return updated;
    });
  },
};

