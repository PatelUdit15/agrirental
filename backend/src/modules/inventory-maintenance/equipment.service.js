import { prisma } from '../../config/db.js';
import { Errors as errors } from '../../shared/AppError.js';
import { parsePagination as _baseParsePagination, buildPaginationMeta as buildMeta } from '../../shared/apiResponse.js';
function parsePagination(q = {}, allowed = ['createdAt']) { const p = _baseParsePagination(q, 20, 100); return { ...p, search: typeof q.search === 'string' ? q.search.trim() : '', sortBy: allowed.includes(q.sortBy) ? q.sortBy : allowed[0], sortOrder: q.sortOrder === 'asc' ? 'asc' : 'desc' }; }
import crypto from 'node:crypto';
const generateIdempotencyKey = (scope, part) => `${scope}:${part || crypto.randomUUID()}`;
import { toDecimal } from '../../shared/decimal.js';
import * as schedulingAdapter from './adapters/schedulingAdapter.js';
import { recordAuditLog } from '../../middleware/audit.js';
const auditAdapter = { recordAudit: ({ user, action, entityType, entityId, beforeData, afterData, req }) => recordAuditLog({ req, actor: user, action, entityType, entityId, beforeData, afterData }).catch(() => {}) };

function computeMaintenanceStatus(currentHours, lastServiceHours, intervalHours, upcomingThreshold = 25) {
  const current = Number(currentHours);
  const last = Number(lastServiceHours);
  const interval = Number(intervalHours);
  const nextDue = last + interval;
  const remaining = nextDue - current;
  let status = 'OK';
  if (remaining < 0) status = 'OVERDUE';
  else if (remaining === 0) status = 'DUE';
  else if (remaining <= Number(upcomingThreshold)) status = 'UPCOMING';
  return { nextDueHours: nextDue, remainingHours: remaining, overdueHours: remaining < 0 ? Math.abs(remaining) : 0, status };
}

async function listEquipmentTypes({ category, includeInactive = false } = {}) {
  const where = {};
  if (category) where.category = category;
  if (!includeInactive) where.isActive = true;
  return prisma.equipmentType.findMany({
    where,
    orderBy: [{ category: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { equipment: true } } },
  });
}

async function createEquipmentType(data, user, req) {
  const created = await prisma.equipmentType.create({ data });
  await auditAdapter.recordAudit({
    user,
    action: 'EQUIPMENT_TYPE_CREATED',
    entityType: 'EquipmentType',
    entityId: created.id,
    afterData: created,
    req,
  });
  return created;
}

async function updateEquipmentType(id, data, user, req) {
  const existing = await prisma.equipmentType.findUnique({ where: { id } });
  if (!existing) throw errors.notFound('Equipment type not found');
  const updated = await prisma.equipmentType.update({ where: { id }, data });
  await auditAdapter.recordAudit({
    user,
    action: 'EQUIPMENT_TYPE_UPDATED',
    entityType: 'EquipmentType',
    entityId: id,
    beforeData: existing,
    afterData: updated,
    req,
  });
  return updated;
}

async function listEquipment(query = {}) {
  const { page, limit, skip, search, sortBy, sortOrder } = parsePagination(query, [
    'createdAt',
    'equipmentCode',
    'name',
    'currentEngineHours',
  ]);

  const where = {};
  if (query.category) where.category = query.category;
  if (query.condition) where.condition = query.condition;
  if (query.equipmentTypeId) where.equipmentTypeId = query.equipmentTypeId;
  if (query.includeInactive !== 'true') where.isActive = true;
  if (search) {
    where.OR = [
      { equipmentCode: { contains: search, mode: 'insensitive' } },
      { name: { contains: search, mode: 'insensitive' } },
      { manufacturer: { contains: search, mode: 'insensitive' } },
      { model: { contains: search, mode: 'insensitive' } },
      { serialOrRegistrationNo: { contains: search, mode: 'insensitive' } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.equipment.findMany({
      where,
      skip,
      take: limit,
      orderBy: { [sortBy]: sortOrder },
      include: {
        equipmentType: true,
        toolRentals: {
          where: { status: { in: ['CHECKED_OUT', 'OVERDUE'] } },
          take: 1,
          select: { id: true, rentalCode: true, farmerId: true, farmerNameSnapshot: true, expectedReturnAt: true, status: true },
        },
      },
    }),
    prisma.equipment.count({ where }),
  ]);

  const scheduling = await schedulingAdapter.getEquipmentReservationStates(items);
  const enriched = items.map((eq) => {
    const activeRental = eq.toolRentals?.[0] || null;
    let reservationState = scheduling.states[eq.id]?.reservationStatus || 'AVAILABLE';
    if (eq.category === 'PORTABLE_TOOL' && activeRental) {
      reservationState = activeRental.status === 'OVERDUE' ? 'OVERDUE_RENTED' : 'CHECKED_OUT';
    }
    const maintenanceInfo =
      eq.maintenanceIntervalHours != null
        ? computeMaintenanceStatus(eq.currentEngineHours, eq.lastServiceEngineHours, eq.maintenanceIntervalHours)
        : null;
    return {
      ...eq,
      reservationStatus: reservationState,
      schedulingSimulated: scheduling.isSimulated,
      activeRental,
      maintenanceInfo,
    };
  });

  return { items: enriched, meta: buildMeta(page, limit, total) };
}

async function getEquipmentById(id) {
  const eq = await prisma.equipment.findUnique({
    where: { id },
    include: {
      equipmentType: {
        include: {
          primaryCompat: { include: { attachmentType: true } },
          attachmentCompat: { include: { primaryType: true } },
        },
      },
      meterHistory: { orderBy: { recordedAt: 'desc' }, take: 25 },
      maintenanceSchedules: { orderBy: { nextDueHours: 'asc' } },
      maintenanceRecords: { orderBy: { createdAt: 'desc' }, take: 15 },
      breakdownReports: {
        orderBy: { reportedAt: 'desc' },
        take: 15,
        include: { repairTask: true },
      },
      fuelLogs: { orderBy: { filledAt: 'desc' }, take: 15 },
      toolRentals: { orderBy: { checkedOutAt: 'desc' }, take: 15, include: { deposit: true } },
    },
  });
  if (!eq) throw errors.notFound('Equipment not found');

  const scheduling = await schedulingAdapter.getEquipmentReservationStates([eq]);
  const maintenanceInfo =
    eq.maintenanceIntervalHours != null
      ? computeMaintenanceStatus(eq.currentEngineHours, eq.lastServiceEngineHours, eq.maintenanceIntervalHours)
      : null;

  return {
    ...eq,
    reservationStatus: scheduling.states[eq.id]?.reservationStatus || 'AVAILABLE',
    schedulingSimulated: scheduling.isSimulated,
    maintenanceInfo,
  };
}

async function createEquipment(data, user, req) {
  const eqType = await prisma.equipmentType.findUnique({ where: { id: data.equipmentTypeId } });
  if (!eqType) throw errors.notFound('Equipment type not found');

  if (data.category !== eqType.category) {
    throw errors.unprocessable(
      `Equipment category (${data.category}) must match equipment type category (${eqType.category}).`,
      'EQUIPMENT_CATEGORY_MISMATCH'
    );
  }

  const initialHours = data.initialEngineHours ?? data.currentEngineHours ?? 0;
  const currentHours = data.currentEngineHours ?? initialHours;
  if (toDecimal(currentHours).lt(toDecimal(initialHours))) {
    throw errors.unprocessable(
      `Current engine hours (${currentHours}) cannot be less than initial engine hours (${initialHours}).`,
      'INVALID_INITIAL_HOURS'
    );
  }

  const created = await prisma.$transaction(async (tx) => {
    const eq = await tx.equipment.create({
      data: {
        equipmentCode: data.equipmentCode,
        name: data.name,
        category: data.category,
        equipmentTypeId: data.equipmentTypeId,
        manufacturer: data.manufacturer || null,
        model: data.model || null,
        serialOrRegistrationNo: data.serialOrRegistrationNo || null,
        purchaseDate: data.purchaseDate ? new Date(data.purchaseDate) : null,
        purchaseCost: data.purchaseCost != null ? toDecimal(data.purchaseCost) : null,
        initialEngineHours: toDecimal(initialHours),
        currentEngineHours: toDecimal(currentHours),
        lastServiceEngineHours: toDecimal(data.lastServiceEngineHours ?? 0),
        maintenanceIntervalHours:
          data.maintenanceIntervalHours != null
            ? toDecimal(data.maintenanceIntervalHours)
            : eqType.defaultIntervalHrs,
        condition: data.condition || 'ACTIVE',
        dailyRate:
          data.dailyRate != null
            ? toDecimal(data.dailyRate)
            : eqType.defaultDailyRate,
        securityDeposit:
          data.securityDeposit != null
            ? toDecimal(data.securityDeposit)
            : eqType.defaultDeposit,
        photoUrls: data.photoUrls || [],
        notes: data.notes || null,
      },
      include: { equipmentType: true },
    });

    await tx.equipmentMeterHistory.create({
      data: {
        equipmentId: eq.id,
        previousHours: toDecimal(0),
        newHours: toDecimal(currentHours),
        deltaHours: toDecimal(currentHours),
        source: 'INITIAL',
        idempotencyKey: generateIdempotencyKey('meter-init', eq.id),
        approvedById: user?.id || null,
        reason: 'Initial asset registration meter reading',
      },
    });

    return eq;
  });

  await auditAdapter.recordAudit({
    user,
    action: 'EQUIPMENT_CREATED',
    entityType: 'Equipment',
    entityId: created.id,
    afterData: { equipmentCode: created.equipmentCode, category: created.category, condition: created.condition },
    req,
  });

  return created;
}

async function updateEquipment(id, data, user, req) {
  const existing = await prisma.equipment.findUnique({ where: { id } });
  if (!existing) throw errors.notFound('Equipment not found');

  // Engine hours, condition, initial/last service hours, category & type must go through dedicated workflows
  const updateData = { ...data };
  delete updateData.currentEngineHours;
  delete updateData.condition;
  delete updateData.initialEngineHours;
  delete updateData.lastServiceEngineHours;
  delete updateData.category;
  delete updateData.equipmentTypeId;
  if (updateData.purchaseDate) updateData.purchaseDate = new Date(updateData.purchaseDate);

  const updated = await prisma.equipment.update({
    where: { id },
    data: updateData,
    include: { equipmentType: true },
  });

  await auditAdapter.recordAudit({
    user,
    action: 'EQUIPMENT_UPDATED',
    entityType: 'Equipment',
    entityId: id,
    beforeData: { name: existing.name, notes: existing.notes },
    afterData: { name: updated.name, notes: updated.notes },
    req,
  });

  return updated;
}

async function updateEquipmentCondition(id, { condition, reason }, user, req) {
  const existing = await prisma.equipment.findUnique({ where: { id } });
  if (!existing) throw errors.notFound('Equipment not found');

  // Guard RETIRED -> ACTIVE reactivation strictly to SUPER_ADMIN
  if (existing.condition === 'RETIRED' && condition === 'ACTIVE' && user?.role !== 'SUPER_ADMIN') {
    throw errors.forbidden(
      'Only SUPER_ADMIN can reactivate a RETIRED equipment asset.',
      'RETIRED_REACTIVATION_FORBIDDEN'
    );
  }

  // Prevent releasing equipment from BREAKDOWN/UNDER_MAINTENANCE while an unclosed repair (including REPAIRED) or IN_PROGRESS maintenance exists
  if (condition === 'ACTIVE' && ['BREAKDOWN', 'UNDER_MAINTENANCE'].includes(existing.condition)) {
    const openRepair = await prisma.repairTask.findFirst({
      where: {
        equipmentId: id,
        status: { not: 'CLOSED' },
      },
    });
    if (openRepair) {
      throw errors.unprocessable(
        `Cannot mark ${existing.equipmentCode} ACTIVE while repair ${openRepair.repairCode} is ${openRepair.status}. Complete and safety-approve the repair first.`
      );
    }
    const activeMaintenance = await prisma.maintenanceRecord.findFirst({
      where: { equipmentId: id, status: 'IN_PROGRESS' },
    });
    if (activeMaintenance) {
      throw errors.unprocessable(
        `Cannot mark ${existing.equipmentCode} ACTIVE while maintenance ${activeMaintenance.maintenanceCode} is IN_PROGRESS.`
      );
    }
  }

  // Prevent taking a checked-out portable tool offline silently
  if (existing.category === 'PORTABLE_TOOL' && condition !== 'ACTIVE') {
    const activeRental = await prisma.toolRental.findFirst({
      where: { equipmentId: id, status: { in: ['CHECKED_OUT', 'OVERDUE'] } },
    });
    if (activeRental) {
      throw errors.conflict(
        `Cannot change tool condition to ${condition} while checked out under ${activeRental.rentalCode}.`
      );
    }
  }

  const updated = await prisma.equipment.update({
    where: { id },
    data: { condition },
  });

  if (condition !== 'ACTIVE') {
    await schedulingAdapter.createSchedulingBlock({
      equipmentId: id,
      startTime: new Date().toISOString(),
      reason: `${condition}: ${reason}`,
      referenceCode: existing.equipmentCode,
      type: condition === 'BREAKDOWN' ? 'BREAKDOWN' : 'MAINTENANCE',
    });
  } else {
    const lastBlock =
      (await prisma.maintenanceRecord.findFirst({
        where: { equipmentId: id, schedulingBlockRef: { not: null } },
        orderBy: { updatedAt: 'desc' },
        select: { schedulingBlockRef: true },
      })) ||
      (await prisma.breakdownReport.findFirst({
        where: { equipmentId: id, schedulingBlockRef: { not: null } },
        orderBy: { updatedAt: 'desc' },
        select: { schedulingBlockRef: true },
      }));
    await schedulingAdapter.releaseSchedulingBlock({
      blockRef: lastBlock?.schedulingBlockRef || null,
      equipmentId: id,
      reason,
    });
  }

  await auditAdapter.recordAudit({
    user,
    action: 'EQUIPMENT_CONDITION_CHANGED',
    entityType: 'Equipment',
    entityId: id,
    beforeData: { condition: existing.condition },
    afterData: { condition, reason },
    req,
  });

  return updated;
}

async function listCompatibilities() {
  return prisma.equipmentCompatibility.findMany({
    where: { isActive: true },
    include: { primaryType: true, attachmentType: true },
    orderBy: { createdAt: 'desc' },
  });
}

async function createCompatibility(data, user, req) {
  if (data.primaryTypeId === data.attachmentTypeId) {
    throw errors.badRequest('Primary equipment type and attachment type must be different.');
  }
  const created = await prisma.equipmentCompatibility.create({
    data,
    include: { primaryType: true, attachmentType: true },
  });
  await auditAdapter.recordAudit({
    user,
    action: 'COMPATIBILITY_CREATED',
    entityType: 'EquipmentCompatibility',
    entityId: created.id,
    afterData: created,
    req,
  });
  return created;
}

async function deleteCompatibility(id, user, req) {
  const existing = await prisma.equipmentCompatibility.findUnique({ where: { id } });
  if (!existing) throw errors.notFound('Compatibility rule not found');
  await prisma.equipmentCompatibility.delete({ where: { id } });
  await auditAdapter.recordAudit({
    user,
    action: 'COMPATIBILITY_DELETED',
    entityType: 'EquipmentCompatibility',
    entityId: id,
    beforeData: existing,
    req,
  });
  return { deleted: true };
}

async function recordMeterReading(equipmentId, payload, user, req) {
  const idempotencyKey =
    payload.idempotencyKey ||
    (payload.sourceJobId ? `job-meter:${payload.sourceJobId}:${equipmentId}` : generateIdempotencyKey('meter', `${equipmentId}-${Date.now()}`));

  const result = await prisma.$transaction(async (tx) => {
    const eqRows = await tx.$queryRaw`
      SELECT id, "equipmentCode", "currentEngineHours"
      FROM equipment WHERE id = ${equipmentId}::uuid FOR UPDATE
    `;
    if (!eqRows.length) throw errors.notFound('Equipment not found');

    // Check idempotency key inside the locked transaction to prevent duplicate inserts under race conditions
    const existingLog = await tx.equipmentMeterHistory.findUnique({ where: { idempotencyKey } });
    if (existingLog) {
      const eq = await tx.equipment.findUnique({ where: { id: equipmentId } });
      return { meterEntry: existingLog, equipment: eq, deduplicated: true };
    }

    const prev = Number(eqRows[0].currentEngineHours);
    const next = Number(payload.newHours);

    const allowDecrease =
      payload.source === 'APPROVED_CORRECTION' ||
      payload.source === 'METER_REPLACEMENT' ||
      payload.isCorrection === true;

    if (next < prev && !allowDecrease) {
      throw errors.unprocessable(
        `New meter reading (${next} hrs) cannot be lower than current reading (${prev} hrs) without an approved correction or meter replacement workflow.`,
        'METER_READING_DECREASE'
      );
    }

    if (next < prev && allowDecrease && user?.role === 'MECHANIC') {
      throw errors.forbidden(
        'Mechanics cannot perform meter rollback corrections. Manager approval is required.',
        'METER_CORRECTION_FORBIDDEN'
      );
    }

    if (allowDecrease && (!payload.reason || payload.reason.trim().length < 5)) {
      throw errors.badRequest('A reason (min 5 chars) is required for meter corrections or replacements.');
    }

    const delta = next - prev;
    const meterEntry = await tx.equipmentMeterHistory.create({
      data: {
        equipmentId,
        previousHours: toDecimal(prev),
        newHours: toDecimal(next),
        deltaHours: toDecimal(delta),
        source: payload.source || 'MANUAL_READING',
        sourceJobId: payload.sourceJobId || null,
        idempotencyKey,
        isCorrection: allowDecrease,
        approvedById: allowDecrease ? user?.id || null : null,
        reason: payload.reason || null,
        recordedAt: payload.recordedAt ? new Date(payload.recordedAt) : new Date(),
      },
    });

    const equipment = await tx.equipment.update({
      where: { id: equipmentId },
      data: { currentEngineHours: toDecimal(next) },
    });

    // Recompute all active preventive maintenance schedules for this machine
    const schedules = await tx.maintenanceSchedule.findMany({
      where: { equipmentId, isActive: true },
    });
    for (const sched of schedules) {
      const info = computeMaintenanceStatus(
        next,
        sched.lastServiceHours,
        sched.intervalHours,
        sched.upcomingThreshold
      );
      await tx.maintenanceSchedule.update({
        where: { id: sched.id },
        data: { status: info.status },
      });
    }

    return { meterEntry, equipment, deduplicated: false };
  });

  await auditAdapter.recordAudit({
    user,
    action: payload.isCorrection ? 'METER_CORRECTED' : 'METER_UPDATED',
    entityType: 'Equipment',
    entityId: equipmentId,
    beforeData: { currentEngineHours: Number(result.meterEntry.previousHours) },
    afterData: { currentEngineHours: Number(result.meterEntry.newHours), source: payload.source, reason: payload.reason },
    req,
  });

  return result;
}

// Backend compatibility validation exposed to Udit's scheduling engine
async function validateEquipmentCompatibility({ primaryEquipmentId, attachmentEquipmentId }) {
  const [primary, attachment] = await Promise.all([
    prisma.equipment.findUnique({ where: { id: primaryEquipmentId }, include: { equipmentType: true } }),
    prisma.equipment.findUnique({ where: { id: attachmentEquipmentId }, include: { equipmentType: true } }),
  ]);
  if (!primary) throw errors.notFound('Primary equipment not found');
  if (!attachment) throw errors.notFound('Attachment equipment not found');

  const reasons = [];
  if (primary.condition !== 'ACTIVE') reasons.push(`Primary ${primary.equipmentCode} is ${primary.condition}`);
  if (attachment.condition !== 'ACTIVE') reasons.push(`Attachment ${attachment.equipmentCode} is ${attachment.condition}`);

  const rule = await prisma.equipmentCompatibility.findFirst({
    where: {
      primaryTypeId: primary.equipmentTypeId,
      attachmentTypeId: attachment.equipmentTypeId,
      isActive: true,
    },
  });
  if (!rule) {
    reasons.push(
      `Incompatible combination: ${primary.equipmentType?.name} cannot operate ${attachment.equipmentType?.name}`
    );
  }

  return {
    compatible: reasons.length === 0,
    reasons,
    primary: { id: primary.id, equipmentCode: primary.equipmentCode, condition: primary.condition },
    attachment: { id: attachment.id, equipmentCode: attachment.equipmentCode, condition: attachment.condition },
  };
}

// Time-based availability combining condition + Udit resource_allocations + active tool custody
async function getEquipmentTimeAvailability({ equipmentId, startTime, endTime }) {
  const eq = await prisma.equipment.findUnique({ where: { id: equipmentId }, include: { equipmentType: true } });
  if (!eq) throw errors.notFound('Equipment not found');

  if (eq.condition !== 'ACTIVE') {
    return { available: false, status: eq.condition, reasons: [`Equipment condition is ${eq.condition}`] };
  }
  if (eq.category === 'PORTABLE_TOOL') {
    const active = await prisma.toolRental.findFirst({
      where: { equipmentId, status: { in: ['CHECKED_OUT', 'OVERDUE'] } },
    });
    if (active) {
      return {
        available: false,
        status: active.status,
        reasons: [`Tool is currently checked out under ${active.rentalCode} to ${active.farmerNameSnapshot}`],
      };
    }
  }
  const overlap = await schedulingAdapter.checkBookingOverlap({ equipmentId, startTime, endTime });
  if (overlap.hasOverlap) {
    return {
      available: false,
      status: 'RESERVED',
      reasons: [`Overlaps ${overlap.conflictingBookings.length} active allocation(s) in scheduling engine`],
      conflictingBookings: overlap.conflictingBookings,
    };
  }
  return { available: true, status: 'AVAILABLE', reasons: [], schedulingSimulated: overlap.isSimulated };
}

// Public contract for Udit's scheduling engine
async function getSchedulingFleetContract() {
  const [equipment, compatibilities] = await Promise.all([
    prisma.equipment.findMany({
      where: { isActive: true },
      include: { equipmentType: true },
      orderBy: { equipmentCode: 'asc' },
    }),
    prisma.equipmentCompatibility.findMany({
      where: { isActive: true },
      include: { primaryType: true, attachmentType: true },
    }),
  ]);
  return { equipment, compatibilities };
}

export {
  computeMaintenanceStatus,
  listEquipmentTypes,
  createEquipmentType,
  updateEquipmentType,
  listEquipment,
  getEquipmentById,
  createEquipment,
  updateEquipment,
  updateEquipmentCondition,
  listCompatibilities,
  createCompatibility,
  deleteCompatibility,
  recordMeterReading,
  validateEquipmentCompatibility,
  getEquipmentTimeAvailability,
  getSchedulingFleetContract,
};

