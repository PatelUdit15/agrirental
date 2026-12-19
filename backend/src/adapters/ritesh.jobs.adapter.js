/**
 * DEV ADAPTER — Owner: Ritesh (Machine Operator / Job Execution)
 *
 * Creates job handoff records at booking confirmation and exposes interruption
 * coordination on breakdowns. Ritesh owns actual field execution, meter readings,
 * photos, downtime and farmer verification.
 * Replace with Ritesh's production Job service once merged.
 */
import { prisma } from '../config/prisma.js';
import { generateRefCode } from '../shared/refCode.js';

export const jobsAdapter = {
  async createJobHandoff(tx, { booking, field, operatorId, equipmentIds, rateSnapshot }) {
    const existing = await tx.extJobHandoff.findUnique({
      where: { bookingId: booking.id },
    });
    if (existing) {
      return tx.extJobHandoff.update({
        where: { id: existing.id },
        data: {
          operatorId: operatorId || null,
          assignedEquipmentIds: equipmentIds,
          scheduledStart: booking.requestedStart,
          scheduledEnd: booking.requestedEnd,
          accessInstructions: field?.accessInstructions || null,
          rateSnapshot: rateSnapshot || undefined,
          status: 'ASSIGNED',
        },
      });
    }

    return tx.extJobHandoff.create({
      data: {
        bookingId: booking.id,
        jobCode: generateRefCode('JOB'),
        farmerId: booking.farmerId,
        fieldId: booking.fieldId,
        operatorId: operatorId || null,
        assignedEquipmentIds: equipmentIds,
        scheduledStart: booking.requestedStart,
        scheduledEnd: booking.requestedEnd,
        serviceId: booking.serviceId,
        estimatedQuantity: booking.estimatedQuantity,
        accessInstructions: field?.accessInstructions || null,
        rateSnapshot: rateSnapshot || undefined,
        status: 'ASSIGNED',
        sourceOwner: 'RITESH_DEV_ADAPTER',
      },
    });
  },

  async cancelJobHandoff(tx, bookingId, reason) {
    const existing = await tx.extJobHandoff.findUnique({ where: { bookingId } });
    if (!existing || existing.status === 'COMPLETED') return existing;
    return tx.extJobHandoff.update({
      where: { id: existing.id },
      data: { status: 'CANCELLED', interruptionReason: reason || 'Booking cancelled' },
    });
  },

  async requestJobInterruption(tx, bookingId, reason) {
    const existing = await tx.extJobHandoff.findUnique({ where: { bookingId } });
    if (!existing || existing.status === 'COMPLETED') return existing;
    return tx.extJobHandoff.update({
      where: { id: existing.id },
      data: { status: 'INTERRUPTED', interruptionReason: reason },
    });
  },

  async listJobHandoffs(where = {}) {
    return prisma.extJobHandoff.findMany({
      where,
      orderBy: { scheduledStart: 'asc' },
    });
  },
};

