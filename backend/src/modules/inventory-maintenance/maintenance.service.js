import { prisma } from '../../config/db.js';
import { Errors as errors } from '../../shared/AppError.js';
import { parsePagination as _baseParsePagination, buildPaginationMeta as buildMeta } from '../../shared/apiResponse.js';
function parsePagination(q = {}, allowed = ['createdAt']) { const p = _baseParsePagination(q, 20, 100); return { ...p, search: typeof q.search === 'string' ? q.search.trim() : '', sortBy: allowed.includes(q.sortBy) ? q.sortBy : allowed[0], sortOrder: q.sortOrder === 'asc' ? 'asc' : 'desc' }; }
import crypto from 'node:crypto';
import { generateBusinessCode } from '../../shared/codeGen.js';
const generateIdempotencyKey = (scope, part) => `${scope}:${part || crypto.randomUUID()}`;
import { toDecimal, moneyNum as toMoneyNumber } from '../../shared/decimal.js';
import { computeMaintenanceStatus } from './equipment.service.js';
import * as schedulingAdapter from './adapters/schedulingAdapter.js';
import * as notificationAdapter from './adapters/notificationAdapter.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { syncApprovedExpense } from './adapters/financeAdapter.js';
const auditAdapter = { recordAudit: ({ user, action, entityType, entityId, beforeData, afterData, req }) => recordAuditLog({ req, actor: user, action, entityType, entityId, beforeData, afterData }).catch(() => {}) };

// Strict repair lifecycle transitions from rohit.md §15
const ALLOWED_REPAIR_TRANSITIONS = {
  REPORTED: ['ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_PARTS'],
  ASSIGNED: ['IN_PROGRESS', 'WAITING_FOR_PARTS'],
  IN_PROGRESS: ['WAITING_FOR_PARTS', 'REPAIRED'],
  WAITING_FOR_PARTS: ['IN_PROGRESS', 'REPAIRED'],
  REPAIRED: ['CLOSED', 'IN_PROGRESS'],
  CLOSED: [],
};

async function listMaintenanceSchedules(query = {}) {
  const where = { isActive: true };
  if (query.equipmentId) where.equipmentId = query.equipmentId;
  if (query.status) where.status = query.status;

  const schedules = await prisma.maintenanceSchedule.findMany({
    where,
    include: { equipment: { include: { equipmentType: true } } },
    orderBy: [{ status: 'desc' }, { nextDueHours: 'asc' }],
  });

  // Always return live computed metrics based on authoritative currentEngineHours
  return schedules.map((s) => {
    const calc = computeMaintenanceStatus(
      s.equipment.currentEngineHours,
      s.lastServiceHours,
      s.intervalHours,
      s.upcomingThreshold
    );
    return {
      ...s,
      currentEngineHours: toMoneyNumber(s.equipment.currentEngineHours),
      nextDueHours: calc.nextDueHours,
      remainingHours: calc.remainingHours,
      overdueHours: calc.overdueHours,
      status: calc.status,
    };
  });
}

async function createMaintenanceSchedule(payload, user, req) {
  const eq = await prisma.equipment.findUnique({ where: { id: payload.equipmentId } });
  if (!eq) throw errors.notFound('Equipment not found');

  const lastService = payload.lastServiceHours ?? toMoneyNumber(eq.lastServiceEngineHours);
  const calc = computeMaintenanceStatus(
    eq.currentEngineHours,
    lastService,
    payload.intervalHours,
    payload.upcomingThreshold
  );

  const created = await prisma.maintenanceSchedule.create({
    data: {
      scheduleCode: generateBusinessCode('MS'),
      equipmentId: payload.equipmentId,
      maintenanceType: payload.maintenanceType,
      title: payload.title,
      lastServiceHours: toDecimal(lastService),
      intervalHours: toDecimal(payload.intervalHours),
      nextDueHours: toDecimal(calc.nextDueHours),
      upcomingThreshold: toDecimal(payload.upcomingThreshold),
      status: calc.status,
      assignedMechanicId: payload.assignedMechanicId || null,
      assignedMechanic: payload.assignedMechanic || null,
      notes: payload.notes || null,
    },
    include: { equipment: true },
  });

  await auditAdapter.recordAudit({
    user,
    action: 'MAINTENANCE_SCHEDULE_CREATED',
    entityType: 'MaintenanceSchedule',
    entityId: created.id,
    afterData: { scheduleCode: created.scheduleCode, nextDueHours: calc.nextDueHours, status: calc.status },
    req,
  });

  return created;
}

async function listMaintenanceRecords(query = {}) {
  const { page, limit, skip } = parsePagination(query, ['createdAt', 'scheduledStart', 'completedAt']);
  const where = {};
  if (query.equipmentId) where.equipmentId = query.equipmentId;
  if (query.status) where.status = query.status;
  if (query.maintenanceType) where.maintenanceType = query.maintenanceType;

  const [items, total] = await Promise.all([
    prisma.maintenanceRecord.findMany({
      where,
      skip,
      take: limit,
      orderBy: { createdAt: 'desc' },
      include: { equipment: { include: { equipmentType: true } }, schedule: true },
    }),
    prisma.maintenanceRecord.count({ where }),
  ]);

  return { items, meta: buildMeta(page, limit, total) };
}

async function createMaintenanceRecord(payload, user, req) {
  const eq = await prisma.equipment.findUnique({ where: { id: payload.equipmentId } });
  if (!eq) throw errors.notFound('Equipment not found');

  let schedulingBlockRef = null;
  if (payload.scheduledStart && payload.scheduledEnd) {
    // Coordinate overlap check with Udit's scheduling authority
    const overlap = await schedulingAdapter.checkBookingOverlap({
      equipmentId: payload.equipmentId,
      startTime: payload.scheduledStart,
      endTime: payload.scheduledEnd,
    });
    if (overlap.hasOverlap) {
      throw errors.conflict(`Maintenance window overlaps ${overlap.conflictingBookings.length} confirmed booking(s). Reschedule affected bookings with Fleet Manager first.`
      );
    }

    const block = await schedulingAdapter.createSchedulingBlock({
      equipmentId: payload.equipmentId,
      startTime: payload.scheduledStart,
      endTime: payload.scheduledEnd,
      reason: `Scheduled ${payload.maintenanceType}`,
      referenceCode: eq.equipmentCode,
    });
    schedulingBlockRef = block.blockRef;
  }

  const totalCost = Number((Number(payload.labourCost || 0) + Number(payload.partsCost || 0)).toFixed(2));

  const record = await prisma.$transaction(async (tx) => {
    const rec = await tx.maintenanceRecord.create({
      data: {
        maintenanceCode: generateBusinessCode('MNT'),
        equipmentId: payload.equipmentId,
        scheduleId: payload.scheduleId || null,
        maintenanceType: payload.maintenanceType,
        status: payload.scheduledStart ? 'SCHEDULED' : 'IN_PROGRESS',
        assignedMechanicId: payload.assignedMechanicId || null,
        assignedMechanicName: payload.assignedMechanicName || null,
        scheduledStart: payload.scheduledStart ? new Date(payload.scheduledStart) : null,
        scheduledEnd: payload.scheduledEnd ? new Date(payload.scheduledEnd) : null,
        meterReadingAtService:
          payload.meterReadingAtService != null ? toDecimal(payload.meterReadingAtService) : eq.currentEngineHours,
        workPerformed: payload.workPerformed || null,
        labourCost: toDecimal(payload.labourCost || 0),
        partsCost: toDecimal(payload.partsCost || 0),
        totalCost: toDecimal(totalCost),
        schedulingBlockRef,
        notes: payload.notes || null,
        createdById: user?.id || null,
      },
      include: { equipment: true },
    });

    if (eq.condition === 'ACTIVE') {
      await tx.equipment.update({
        where: { id: eq.id },
        data: { condition: 'UNDER_MAINTENANCE' },
      });
    }

    return rec;
  });

  await auditAdapter.recordAudit({
    user,
    action: 'MAINTENANCE_RECORD_CREATED',
    entityType: 'MaintenanceRecord',
    entityId: record.id,
    afterData: { maintenanceCode: record.maintenanceCode, equipmentCode: eq.equipmentCode },
    req,
  });

  return record;
}

async function completeMaintenanceRecord(id, payload, user, req) {
  const existing = await prisma.maintenanceRecord.findUnique({
    where: { id },
    include: { equipment: true, schedule: true },
  });
  if (!existing) throw errors.notFound('Maintenance record not found');
  if (existing.status === 'COMPLETED') {
    throw errors.conflict('Maintenance record is already completed.');
  }

  const serviceMeter =
    payload.meterReadingAtService != null
      ? Number(payload.meterReadingAtService)
      : toMoneyNumber(existing.equipment.currentEngineHours);

  const totalCost = Number((Number(payload.labourCost || 0) + Number(payload.partsCost || 0)).toFixed(2));

  const updated = await prisma.$transaction(async (tx) => {
    const rec = await tx.maintenanceRecord.update({
      where: { id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        safetyCheckApproved: Boolean(payload.safetyCheckApproved !== false),
        safetyApprovedById: payload.safetyCheckApproved !== false ? user?.id || null : null,
        meterReadingAtService: toDecimal(serviceMeter),
        workPerformed: payload.workPerformed,
        labourCost: toDecimal(payload.labourCost || 0),
        partsCost: toDecimal(payload.partsCost || 0),
        totalCost: toDecimal(totalCost),
        notes: payload.notes ?? existing.notes,
      },
      include: { equipment: true },
    });

    // Update equipment last service hours & return to ACTIVE if no open repairs remain
    const openRepair = await tx.repairTask.findFirst({
      where: { equipmentId: existing.equipmentId, status: { notIn: ['REPAIRED', 'CLOSED'] } },
    });

    await tx.equipment.update({
      where: { id: existing.equipmentId },
      data: {
        lastServiceEngineHours: toDecimal(serviceMeter),
        currentEngineHours:
          serviceMeter > toMoneyNumber(existing.equipment.currentEngineHours)
            ? toDecimal(serviceMeter)
            : existing.equipment.currentEngineHours,
        condition: openRepair ? existing.equipment.condition : 'ACTIVE',
      },
    });

    if (existing.scheduleId && existing.schedule) {
      const nextDue = serviceMeter + toMoneyNumber(existing.schedule.intervalHours);
      await tx.maintenanceSchedule.update({
        where: { id: existing.scheduleId },
        data: {
          lastServiceHours: toDecimal(serviceMeter),
          nextDueHours: toDecimal(nextDue),
          status: 'OK',
        },
      });
    }

    return rec;
  });

  if (existing.schedulingBlockRef) {
    await schedulingAdapter.releaseSchedulingBlock({
      blockRef: existing.schedulingBlockRef,
      equipmentId: existing.equipmentId,
      reason: `Maintenance ${existing.maintenanceCode} completed`,
    });
  }

  await auditAdapter.recordAudit({
    user,
    action: 'MAINTENANCE_COMPLETED',
    entityType: 'MaintenanceRecord',
    entityId: id,
    afterData: { maintenanceCode: updated.maintenanceCode, totalCost, serviceMeter },
    req,
  });

  return updated;
}

async function listBreakdowns(query = {}) {
  const where = {};
  if (query.equipmentId) where.equipmentId = query.equipmentId;
  if (query.severity) where.severity = query.severity;
  if (query.openOnly === 'true') {
    where.resolvedAt = null;
  }

  return prisma.breakdownReport.findMany({
    where,
    orderBy: { reportedAt: 'desc' },
    include: {
      equipment: { include: { equipmentType: true } },
      repairTask: { include: { stockMovements: { include: { sparePart: true } } } },
    },
  });
}

async function reportBreakdown(payload, user, req) {
  const idempotencyKey =
    payload.idempotencyKey ||
    (payload.activeJobId
      ? `breakdown:${payload.equipmentId}:${payload.activeJobId}`
      : generateIdempotencyKey('breakdown', `${payload.equipmentId}-${Date.now()}`));

  const existing = await prisma.breakdownReport.findUnique({
    where: { idempotencyKey },
    include: { equipment: true, repairTask: true },
  });
  if (existing) {
    return { breakdown: existing, deduplicated: true };
  }

  const eq = await prisma.equipment.findUnique({ where: { id: payload.equipmentId } });
  if (!eq) throw errors.notFound('Equipment not found');

  // Block scheduling immediately via Udit's contract — unknown ETA keeps machine blocked!
  const block = await schedulingAdapter.createSchedulingBlock({
    equipmentId: eq.id,
    startTime: new Date().toISOString(),
    endTime: payload.estimatedReadyAt || null,
    reason: `Breakdown: ${payload.description}`,
    referenceCode: eq.equipmentCode,
  });

  const breakdown = await prisma.$transaction(async (tx) => {
    const brk = await tx.breakdownReport.create({
      data: {
        breakdownCode: generateBusinessCode('BRK'),
        idempotencyKey,
        equipmentId: eq.id,
        activeJobId: payload.activeJobId || null,
        reportedByOperatorId: payload.reportedByOperatorId || null,
        reportedByName: payload.reportedByName || user?.name || 'Operator',
        description: payload.description,
        breakdownCategory: payload.breakdownCategory || null,
        severity: payload.severity || 'HIGH',
        meterReadingAtBreak:
          payload.meterReadingAtBreak != null ? toDecimal(payload.meterReadingAtBreak) : eq.currentEngineHours,
        locationText: payload.locationText || null,
        photoUrls: payload.photoUrls || [],
        assignedMechanicId: payload.assignedMechanicId || null,
        assignedMechanicName: payload.assignedMechanicName || null,
        estimatedRepairHours:
          payload.estimatedRepairHours != null ? toDecimal(payload.estimatedRepairHours) : null,
        estimatedReadyAt: payload.estimatedReadyAt ? new Date(payload.estimatedReadyAt) : null,
        schedulingBlockRef: block.blockRef,
        affectedBookingCount: block.affectedBookingCount || 0,
      },
    });

    await tx.repairTask.create({
      data: {
        repairCode: generateBusinessCode('REP'),
        breakdownReportId: brk.id,
        equipmentId: eq.id,
        status: payload.assignedMechanicId ? 'ASSIGNED' : 'REPORTED',
        assignedMechanicId: payload.assignedMechanicId || null,
        assignedMechanicName: payload.assignedMechanicName || null,
        estimatedRepairHours:
          payload.estimatedRepairHours != null ? toDecimal(payload.estimatedRepairHours) : null,
      },
    });

    // Immediately mark machine BREAKDOWN so no new bookings can allocate it
    await tx.equipment.update({
      where: { id: eq.id },
      data: { condition: 'BREAKDOWN' },
    });

    return tx.breakdownReport.findUnique({
      where: { id: brk.id },
      include: { equipment: true, repairTask: true },
    });
  });

  // Notify mechanic & alert team through Daksh's shared notification infrastructure (simulated adapter)
  await notificationAdapter.sendNotification({
    eventType: 'BREAKDOWN_ALERT',
    channel: 'SMS',
    language: 'hi',
    recipientType: 'MECHANIC',
    recipientId: payload.assignedMechanicId || null,
    recipientName: payload.assignedMechanicName || 'Mechanic Team',
    message: `ब्रेकडाउन अलर्ट: ${eq.name} (${eq.equipmentCode}) - ${payload.description}. स्थान: ${payload.locationText || 'फील्ड'}.`,
    sourceEntityType: 'BreakdownReport',
    sourceEntityId: breakdown.id,
    metadata: { severity: payload.severity, affectedBookingCount: block.affectedBookingCount },
  });

  await auditAdapter.recordAudit({
    user,
    action: 'BREAKDOWN_REPORTED',
    entityType: 'BreakdownReport',
    entityId: breakdown.id,
    afterData: {
      breakdownCode: breakdown.breakdownCode,
      equipmentCode: eq.equipmentCode,
      severity: breakdown.severity,
      blockRef: block.blockRef,
    },
    req,
  });

  return { breakdown, deduplicated: false };
}

async function listRepairs(query = {}) {
  const where = {};
  if (query.status) where.status = query.status;
  if (query.equipmentId) where.equipmentId = query.equipmentId;
  if (query.assignedMechanicId) where.assignedMechanicId = query.assignedMechanicId;

  return prisma.repairTask.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      breakdownReport: { include: { equipment: { include: { equipmentType: true } } } },
      stockMovements: { include: { sparePart: true } },
    },
  });
}

async function getRepairById(id) {
  const repair = await prisma.repairTask.findUnique({
    where: { id },
    include: {
      breakdownReport: { include: { equipment: { include: { equipmentType: true } } } },
      stockMovements: { include: { sparePart: true }, orderBy: { performedAt: 'desc' } },
    },
  });
  if (!repair) throw errors.notFound('Repair task not found');
  return {
    ...repair,
    allowedNextStatuses: ALLOWED_REPAIR_TRANSITIONS[repair.status] || [],
  };
}

async function updateRepairTask(id, payload, user, req) {
  const existing = await prisma.repairTask.findUnique({
    where: { id },
    include: { breakdownReport: { include: { equipment: true } }, stockMovements: true },
  });
  if (!existing) throw errors.notFound('Repair task not found');

  // Phase 2 §16 / §29: Record-level authorization — a MECHANIC can only modify their assigned or unassigned repairs
  if (
    user?.role === 'MECHANIC' &&
    existing.assignedMechanicId &&
    existing.assignedMechanicId !== user.id &&
    existing.assignedMechanicId !== user.employeeCode
  ) {
    throw errors.forbidden(
      'You are not authorized to modify another mechanic\'s assigned repair record.',
      'MECHANIC_RECORD_FORBIDDEN'
    );
  }

  if (payload.status && payload.status !== existing.status) {
    const allowed = ALLOWED_REPAIR_TRANSITIONS[existing.status] || [];
    if (!allowed.includes(payload.status)) {
      throw errors.unprocessable(
        `Cannot transition repair from ${existing.status} to ${payload.status}. Allowed: ${allowed.join(', ') || 'none'}.`,
        'INVALID_REPAIR_TRANSITION'
      );
    }
  }

  const nextStatus = payload.status || existing.status;
  const safetyApproved = payload.safetyCheckApproved ?? existing.safetyCheckApproved;

  // Do NOT release equipment until repair completion AND safety check are approved
  if (nextStatus === 'CLOSED' && !safetyApproved) {
    throw errors.unprocessable('Equipment cannot be released or repair closed without safetyCheckApproved = true.', 'SAFETY_CHECK_REQUIRED');
  }

  const partsCost = existing.stockMovements
    .filter((m) => m.movementType === 'REPAIR_CONSUMPTION')
    .reduce((sum, m) => sum + toMoneyNumber(m.totalCost), 0);
  const labourCost = payload.labourCost != null ? Number(payload.labourCost) : toMoneyNumber(existing.labourCost);
  const externalRepairCost =
    payload.externalRepairCost != null ? Number(payload.externalRepairCost) : toMoneyNumber(existing.externalRepairCost);
  const totalCost = Number((labourCost + partsCost + externalRepairCost).toFixed(2));

  const updated = await prisma.$transaction(async (tx) => {
    const rep = await tx.repairTask.update({
      where: { id },
      data: {
        status: nextStatus,
        assignedMechanicId: payload.assignedMechanicId ?? existing.assignedMechanicId,
        assignedMechanicName: payload.assignedMechanicName ?? existing.assignedMechanicName,
        diagnosis: payload.diagnosis ?? existing.diagnosis,
        rootCause: payload.rootCause ?? existing.rootCause,
        workPerformed: payload.workPerformed ?? existing.workPerformed,
        repairInstructions: payload.repairInstructions ?? existing.repairInstructions,
        requiredPartsNote: payload.requiredPartsNote ?? existing.requiredPartsNote,
        labourHours: payload.labourHours != null ? toDecimal(payload.labourHours) : existing.labourHours,
        labourCost: toDecimal(labourCost),
        partsCost: toDecimal(partsCost),
        externalRepairCost: toDecimal(externalRepairCost),
        totalCost: toDecimal(totalCost),
        safetyInspectionResult: payload.safetyInspectionResult ?? existing.safetyInspectionResult,
        estimatedRepairHours:
          payload.estimatedRepairHours != null
            ? toDecimal(payload.estimatedRepairHours)
            : existing.estimatedRepairHours,
        finalCondition: payload.finalCondition ?? existing.finalCondition,
        safetyCheckApproved: safetyApproved,
        safetyApprovedById:
          payload.safetyCheckApproved && !existing.safetyCheckApproved
            ? user?.id || null
            : existing.safetyApprovedById,
        safetyApprovedAt:
          payload.safetyCheckApproved && !existing.safetyCheckApproved
            ? new Date()
            : existing.safetyApprovedAt,
        completedAt: nextStatus === 'REPAIRED' && !existing.completedAt ? new Date() : existing.completedAt,
        closedAt: nextStatus === 'CLOSED' ? new Date() : existing.closedAt,
        notes: payload.notes ?? existing.notes,
      },
      include: {
        breakdownReport: { include: { equipment: true } },
        stockMovements: { include: { sparePart: true } },
      },
    });

    if (nextStatus === 'CLOSED' && safetyApproved) {
      await tx.breakdownReport.update({
        where: { id: existing.breakdownReportId },
        data: { resolvedAt: new Date() },
      });

      // Return equipment to ACTIVE only when no other open breakdown repairs exist
      const otherOpen = await tx.repairTask.findFirst({
        where: {
          equipmentId: existing.equipmentId,
          id: { not: existing.id },
          status: { not: 'CLOSED' },
        },
      });
      if (!otherOpen) {
        await tx.equipment.update({
          where: { id: existing.equipmentId },
          data: { condition: 'ACTIVE' },
        });
      }
    }

    return rep;
  });

  if (nextStatus === 'CLOSED' && safetyApproved) {
    // Release ONLY this repair's block (never unrelated maintenance/booking blocks!)
    await schedulingAdapter.releaseSchedulingBlock({
      blockRef: existing.breakdownReport.schedulingBlockRef,
      equipmentId: existing.equipmentId,
      reason: `Repair ${existing.repairCode} completed and safety-approved`,
    });

    // Sync idempotent repair expense to Daksh's Finance module
    if (totalCost > 0) {
      const expenseSync = await syncApprovedExpense({
        sourceModule: 'ROHIT_MAINTENANCE',
        sourceRecordId: `repair:${id}`,
        category: 'REPAIRS',
        amount: totalCost,
        equipment: existing.breakdownReport.equipment,
        description: `Repair ${existing.repairCode} on ${existing.breakdownReport.equipment.equipmentCode}`,
        req,
      });
      if (expenseSync.expenseId) {
        await prisma.repairTask.update({
          where: { id },
          data: { expenseId: expenseSync.expenseId, expenseSyncedAt: new Date() },
        });
      }
    }

    await notificationAdapter.sendNotification({
      eventType: 'EQUIPMENT_OPERATIONAL',
      channel: 'IN_APP',
      language: 'en',
      recipientType: 'FLEET_MANAGER',
      recipientName: 'Fleet Manager (Udit)',
      message: `${existing.breakdownReport.equipment.name} (${existing.breakdownReport.equipment.equipmentCode}) repair ${existing.repairCode} is closed & safety-approved. Equipment is operational again.`,
      sourceEntityType: 'RepairTask',
      sourceEntityId: id,
    });
  }

  await auditAdapter.recordAudit({
    user,
    action: 'REPAIR_UPDATED',
    entityType: 'RepairTask',
    entityId: id,
    beforeData: { status: existing.status, safetyCheckApproved: existing.safetyCheckApproved },
    afterData: { status: nextStatus, safetyCheckApproved: safetyApproved, totalCost },
    req,
  });

  return { ...updated, allowedNextStatuses: ALLOWED_REPAIR_TRANSITIONS[updated.status] || [] };
}


export { ALLOWED_REPAIR_TRANSITIONS, listMaintenanceSchedules, createMaintenanceSchedule, listMaintenanceRecords, createMaintenanceRecord, completeMaintenanceRecord, listBreakdowns, reportBreakdown, listRepairs, getRepairById, updateRepairTask };

