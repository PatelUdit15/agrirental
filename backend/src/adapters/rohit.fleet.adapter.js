/**
 * DEV ADAPTER — Owner: Rohit (Inventory Manager & Mechanic)
 *
 * Reads physical equipment master records (ext_equipment_refs) and
 * breakdown/maintenance events (ext_breakdown_events).
 * Udit does NOT duplicate physical equipment registration.
 * Replace with Rohit's production equipment/maintenance service once merged.
 */
import { prisma } from '../config/prisma.js';

export const fleetAdapter = {
  async listEquipment({ resourceKind, status, compatibilityTag, includeInactive = false } = {}) {
    const where = {};
    if (!includeInactive) where.isActive = true;
    if (resourceKind) where.resourceKind = resourceKind;
    if (status) where.status = status;
    if (compatibilityTag) where.compatibilityTag = compatibilityTag;

    return prisma.extEquipmentRef.findMany({
      where,
      orderBy: [{ resourceKind: 'asc' }, { code: 'asc' }],
    });
  },

  async getEquipmentByIds(ids, txOrClient = prisma) {
    if (!ids.length) return [];
    return txOrClient.extEquipmentRef.findMany({
      where: { id: { in: ids } },
    });
  },

  async listBreakdowns({ includeResolved = false } = {}) {
    return prisma.extBreakdownEvent.findMany({
      where: includeResolved ? {} : { isResolved: false },
      include: { equipment: true },
      orderBy: { reportedAt: 'desc' },
    });
  },

  async getActiveBlocksForEquipment(equipmentId, txOrClient = prisma) {
    return txOrClient.extBreakdownEvent.findMany({
      where: { equipmentId, isResolved: false },
    });
  },
};

