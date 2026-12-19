import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';
import { ROLES } from '../../config/constants.js';
import { Errors } from '../../shared/AppError.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { ZERO, toDecimal, roundMoney, roundQty } from '../../shared/decimal.js';
import { getIstDateParts } from '../../shared/dates.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { sendNotification } from '../notifications/notifications.service.js';
import { createJobFromAssignment } from '../operator/operator.publicService.js';

const DEFAULT_TRAVEL_MINUTES = 30;
const MS_MIN = 60 * 1000;
const MS_HOUR = 60 * MS_MIN;

// ============================================================
// 1. MACHINE STATUS FINITE STATE MACHINE (Backend-Enforced)
// ============================================================

export const MACHINE_FSM = Object.freeze({
  AVAILABLE: ['RESERVED', 'IN_TRANSIT', 'IN_OPERATION', 'BREAKDOWN', 'MAINTENANCE', 'INACTIVE'],
  RESERVED: ['IN_TRANSIT', 'IN_OPERATION', 'AVAILABLE', 'BREAKDOWN', 'MAINTENANCE'],
  IN_TRANSIT: ['IN_OPERATION', 'AVAILABLE', 'BREAKDOWN', 'MAINTENANCE'],
  IN_OPERATION: ['AVAILABLE', 'BREAKDOWN', 'MAINTENANCE'],
  BREAKDOWN: ['MAINTENANCE', 'AVAILABLE', 'INACTIVE'],
  MAINTENANCE: ['AVAILABLE', 'BREAKDOWN', 'INACTIVE'],
  INACTIVE: ['AVAILABLE', 'MAINTENANCE'],
});

export function validateMachineTransition(fromStatus, toStatus) {
  const from = String(fromStatus || 'AVAILABLE').toUpperCase();
  const to = String(toStatus || '').toUpperCase();
  if (from === to) return { allowed: true, noop: true };
  const allowedTargets = MACHINE_FSM[from] || [];
  return {
    allowed: allowedTargets.includes(to),
    noop: false,
    allowedTargets,
  };
}

function lockKey(resourceType, resourceId) {
  return `${resourceType}:${resourceId}`;
}

function istDayAndMinutes(date) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(date)).map((p) => [p.type, p.value]));
  const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const h = parts.hour === '24' ? 0 : Number(parts.hour);
  const m = Number(parts.minute);
  return {
    dayOfWeek: dayMap[parts.weekday] ?? 1,
    minutes: h * 60 + m,
  };
}

function parseHhmm(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function intervalsOverlap(aStart, aEnd, bStart, bEnd) {
  return new Date(aStart) < new Date(bEnd) && new Date(aEnd) > new Date(bStart);
}

function mapTypeCodeToResourceKind(typeCode) {
  const tc = String(typeCode || '').toUpperCase();
  if (tc.includes('TRACTOR')) return 'TRACTOR';
  if (tc.includes('ROTAVATOR')) return 'ROTAVATOR';
  if (tc.includes('SEED')) return 'SEED_DRILL';
  if (tc.includes('HARVEST') || tc.includes('COMBINE')) return 'COMBINE_HARVESTER';
  if (tc.includes('STRAW') || tc.includes('REAPER')) return 'STRAW_REAPER';
  return 'SMALL_TOOL';
}

function isPgExclusionViolation(err) {
  const code = err?.code || err?.meta?.code;
  const msg = String(err?.message || '');
  return (
    code === '23P01' ||
    msg.includes('23P01') ||
    msg.includes('no_overlapping_active_allocations') ||
    msg.includes('conflicting key value violates exclusion constraint')
  );
}

async function recordMachineStatusChange(tx, { equipmentId, fromStatus, toStatus, reason, bookingId = null, jobId = null, currentVillageId = undefined, user = null }) {
  await tx.$executeRaw`
    UPDATE "equipment"
    SET "fleet_status" = ${toStatus},
        "current_village_id" = COALESCE(${currentVillageId ?? null}::uuid, "current_village_id"),
        "updatedAt" = NOW()
    WHERE id = ${equipmentId}::uuid
  `;
  await tx.$executeRaw`
    INSERT INTO "fleet_machine_status_history" (
      id, equipment_id, from_status, to_status, reason, booking_id, job_id,
      actor_id, actor_name, actor_role, created_at
    )
    VALUES (
      ${crypto.randomUUID()}::uuid, ${equipmentId}::uuid, ${fromStatus}, ${toStatus},
      ${reason || null}, ${bookingId || null}::uuid, ${jobId || null}::uuid,
      ${user?.id || null}::uuid, ${user?.name || 'System'}, ${user?.role || 'SYSTEM'}, NOW()
    )
  `;
}

export async function transitionMachineStatus({ equipmentId, data, user, req }) {
  const rows = await prisma.$queryRaw`
    SELECT id, "equipmentCode", name, condition::text AS condition, "fleet_status" AS "fleetStatus"
    FROM "equipment" WHERE id = ${equipmentId}::uuid LIMIT 1
  `;
  if (!rows.length) throw Errors.notFound('Machine not found', 'EQUIPMENT_NOT_FOUND');
  const eq = rows[0];

  const check = validateMachineTransition(eq.fleetStatus, data.toStatus);
  if (!check.allowed) {
    throw Errors.unprocessable(
      `Invalid machine status transition: ${eq.fleetStatus} → ${data.toStatus}. Allowed: ${(check.allowedTargets || []).join(', ') || 'none'}.`,
      'INVALID_MACHINE_TRANSITION'
    );
  }

  // Maintenance clearance gate: cannot restore BREAKDOWN/MAINTENANCE -> AVAILABLE while open blocks exist!
  if (data.toStatus === 'AVAILABLE' && ['BREAKDOWN', 'MAINTENANCE'].includes(eq.fleetStatus)) {
    const [openBreakdowns, openMaint] = await Promise.all([
      prisma.breakdownReport.count({ where: { equipmentId, resolvedAt: null } }),
      prisma.maintenanceRecord.count({
        where: { equipmentId, status: { in: ['SCHEDULED', 'IN_PROGRESS'] } },
      }),
    ]);
    if (openBreakdowns > 0) {
      throw Errors.conflict(
        `Cannot mark ${eq.equipmentCode} AVAILABLE: ${openBreakdowns} unresolved breakdown report(s) require maintenance clearance first.`,
        'MAINTENANCE_CLEARANCE_REQUIRED'
      );
    }
    if (openMaint > 0) {
      throw Errors.conflict(
        `Cannot mark ${eq.equipmentCode} AVAILABLE: ${openMaint} active maintenance record(s) must be completed first.`,
        'MAINTENANCE_CLEARANCE_REQUIRED'
      );
    }
  }

  await prisma.$transaction(async (tx) => {
    await recordMachineStatusChange(tx, {
      equipmentId,
      fromStatus: eq.fleetStatus,
      toStatus: data.toStatus,
      reason: data.reason,
      bookingId: data.bookingId || null,
      jobId: data.jobId || null,
      currentVillageId: data.currentVillageId ?? undefined,
      user,
    });

    await recordAuditLog({
      req,
      tx,
      action: 'MACHINE_STATUS_TRANSITION',
      entityType: 'Equipment',
      entityId: equipmentId,
      beforeData: { fleetStatus: eq.fleetStatus },
      afterData: { fleetStatus: data.toStatus, reason: data.reason },
    });
  });

  return {
    equipmentId,
    equipmentCode: eq.equipmentCode,
    fromStatus: eq.fleetStatus,
    toStatus: data.toStatus,
    reason: data.reason,
  };
}

// ============================================================
// 2. TRAVEL TIME & MAINTENANCE RESTRICTION HELPERS
// ============================================================

export async function getTravelDurationMinutes(originVillageId, destinationVillageId, client = prisma) {
  if (!originVillageId || !destinationVillageId || originVillageId === destinationVillageId) {
    return { minutes: 0, distanceKm: 0, isConfirmed: true, usedFallback: false };
  }
  const rows = await client.$queryRaw`
    SELECT duration_minutes AS minutes, distance_km AS "distanceKm", is_confirmed AS "isConfirmed"
    FROM "village_travel_times"
    WHERE (origin_village_id = ${originVillageId}::uuid AND destination_village_id = ${destinationVillageId}::uuid)
       OR (origin_village_id = ${destinationVillageId}::uuid AND destination_village_id = ${originVillageId}::uuid)
    ORDER BY (origin_village_id = ${originVillageId}::uuid) DESC
    LIMIT 1
  `;
  if (!rows.length) {
    return { minutes: DEFAULT_TRAVEL_MINUTES, distanceKm: null, isConfirmed: false, usedFallback: true };
  }
  return {
    minutes: Number(rows[0].minutes),
    distanceKm: rows[0].distanceKm != null ? Number(rows[0].distanceKm) : null,
    isConfirmed: Boolean(rows[0].isConfirmed),
    usedFallback: false,
  };
}

async function loadMaintenanceOverdueSet(client = prisma) {
  const rows = await client.$queryRaw`
    SELECT ms."equipmentId", ms."scheduleCode", ms.title,
           ms."nextDueHours"::float AS "nextDueHours",
           e."currentEngineHours"::float AS "currentEngineHours"
    FROM "maintenance_schedules" ms
    JOIN "equipment" e ON e.id = ms."equipmentId"
    WHERE ms."isActive" = true
      AND ms.status::text IN ('DUE', 'OVERDUE')
      AND e."currentEngineHours" >= ms."nextDueHours"
  `;
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.equipmentId)) map.set(r.equipmentId, []);
    map.get(r.equipmentId).push(r);
  }
  return map;
}

// ============================================================
// 3. INTELLIGENT MULTI-RESOURCE ALLOCATION ENGINE
// ============================================================

async function loadBookingWithContext(bookingId, client = prisma) {
  const rows = await client.$queryRaw`
    SELECT b.id, b.code, b.booking_type::text AS "bookingType", b.status::text AS status,
           b.farmer_id AS "farmerId", b.field_id AS "fieldId", b.service_id AS "serviceId",
           b.group_booking_id AS "groupBookingId",
           b.estimated_quantity::float AS "estimatedQuantity",
           b.estimated_duration_mins AS "estimatedDurationMins",
           b.setup_minutes AS "setupMinutes",
           b.requested_start AS "requestedStart", b.requested_end AS "requestedEnd",
           b.original_request_at AS "originalRequestAt",
           b.crop_type AS "cropType", b.notes,
           f.full_name AS "farmerName", f.phone AS "farmerPhone", f.communication_preference::text AS "commPref",
           fl.name AS "fieldName", fl.village_id AS "villageId",
           fl.standardized_acres::float AS "standardizedAcres",
           fl.original_area::float AS "originalArea", fl.original_unit::text AS "originalUnit",
           fl.conversion_factor::float AS "conversionFactor",
           v.name AS "villageName", v.district,
           rs.code AS "serviceCode", rs.name AS "serviceName",
           rs.billing_unit::text AS "billingUnit",
           rs.standard_rate::float AS "standardRate",
           rs.default_setup_minutes AS "defaultSetupMinutes",
           brs.applied_rate::float AS "snapshotRate",
           brs.rate_source AS "snapshotRateSource",
           brs.billing_unit::text AS "snapshotBillingUnit",
           bq.id AS "queueId", bq.queue_position AS "queuePosition", bq.priority_score AS "priorityScore"
    FROM "bookings" b
    JOIN "farmers" f ON f.id = b.farmer_id
    JOIN "fields" fl ON fl.id = b.field_id
    JOIN "villages" v ON v.id = fl.village_id
    JOIN "rental_services" rs ON rs.id = b.service_id
    LEFT JOIN "booking_rate_snapshots" brs ON brs.booking_id = b.id
    LEFT JOIN "booking_queue" bq ON bq.booking_id = b.id
    WHERE b.id = ${bookingId}::uuid
    LIMIT 1
  `;
  if (!rows.length) return null;
  const booking = rows[0];
  booking.requiredResources = await client.$queryRaw`
    SELECT resource_kind::text AS "resourceKind", quantity, is_mandatory AS "isMandatory", compatibility_tag AS "compatibilityTag"
    FROM "service_resources"
    WHERE service_id = ${booking.serviceId}::uuid
    ORDER BY (resource_kind::text = 'TRACTOR') DESC, (resource_kind::text = 'COMBINE_HARVESTER') DESC
  `;
  return booking;
}

export async function findFeasibleAllocationPlan(
  {
    booking,
    requestedStart = null,
    requestedEnd = null,
    preferredEquipmentIds = null,
    preferredOperatorId = null,
    excludeBookingId = null,
  },
  client = prisma
) {
  const start = new Date(requestedStart || booking.requestedStart);
  const end = new Date(requestedEnd || booking.requestedEnd);
  const setupMins = Number(booking.setupMinutes ?? booking.defaultSetupMinutes ?? 15);
  const cushionMs = 4 * MS_HOUR;

  const [equipmentRows, compatRows, operatorRows, skillsRows, shiftRows, leaveRows, allocRows, maintOverdueMap, openBreakdowns] =
    await Promise.all([
      client.$queryRaw`
        SELECT e.id, e."equipmentCode", e.name, e.category::text AS category,
               e.condition::text AS condition, e."fleet_status" AS "fleetStatus",
               e."currentEngineHours"::float AS "currentEngineHours",
               e."equipmentTypeId", e."current_village_id" AS "currentVillageId",
               et.code AS "typeCode", et.name AS "typeName"
        FROM "equipment" e
        JOIN "equipment_types" et ON et.id = e."equipmentTypeId"
        WHERE e."isActive" = true AND e.category::text IN ('HEAVY_MACHINE', 'ATTACHMENT')
        ORDER BY e."equipmentCode" ASC
      `,
      client.$queryRaw`
        SELECT "primaryTypeId", "attachmentTypeId" FROM "equipment_compatibility" WHERE "isActive" = true
      `,
      client.$queryRaw`
        SELECT o.id, o.code, o.external_staff_id AS "externalStaffId", o.full_name AS "fullName",
               o.phone, o.home_village_id AS "homeVillageId", o.working_days AS "workingDays", o.is_active AS "isActive"
        FROM "operators" o
        WHERE o.is_active = true
        ORDER BY o.code ASC
      `,
      client.$queryRaw`
        SELECT operator_id AS "operatorId", resource_kind::text AS "resourceKind" FROM "operator_skills"
      `,
      client.$queryRaw`
        SELECT operator_id AS "operatorId", day_of_week AS "dayOfWeek",
               start_time AS "startTime", end_time AS "endTime", is_active AS "isActive"
        FROM "operator_shifts" WHERE is_active = true
      `,
      client.$queryRaw`
        SELECT operator_id AS "operatorId", start_time AS "startTime", end_time AS "endTime", reason
        FROM "operator_leaves"
        WHERE status::text = 'APPROVED'
          AND start_time < ${new Date(end.getTime() + cushionMs)}
          AND end_time > ${new Date(start.getTime() - cushionMs)}
      `,
      client.$queryRaw`
        SELECT ra.resource_type::text AS "resourceType", ra.resource_id AS "resourceId",
               ra.allocation_type::text AS "allocationType", ra.booking_id AS "bookingId",
               ra.start_time AS "startTime", ra.end_time AS "endTime",
               fl.village_id AS "villageId"
        FROM "resource_allocations" ra
        LEFT JOIN "bookings" b ON b.id = ra.booking_id
        LEFT JOIN "fields" fl ON fl.id = b.field_id
        WHERE ra.status::text = 'ACTIVE'
          AND ra.start_time < ${new Date(end.getTime() + cushionMs)}
          AND ra.end_time > ${new Date(start.getTime() - cushionMs)}
      `,
      loadMaintenanceOverdueSet(client),
      client.$queryRaw`SELECT DISTINCT "equipmentId" FROM "breakdown_reports" WHERE "resolvedAt" IS NULL`,
    ]);

  const brokenSet = new Set(openBreakdowns.map((r) => r.equipmentId));
  const activeAllocs = excludeBookingId
    ? allocRows.filter((a) => !a.bookingId || a.bookingId !== excludeBookingId)
    : allocRows;

  // Map equipment compatibility: primaryTypeId -> Set(attachmentTypeId)
  const compatMap = new Map();
  for (const c of compatRows) {
    if (!compatMap.has(c.primaryTypeId)) compatMap.set(c.primaryTypeId, new Set());
    compatMap.get(c.primaryTypeId).add(c.attachmentTypeId);
  }

  const required = booking.requiredResources || [];
  const equipmentNeeds = required.filter((r) => r.resourceKind !== 'OPERATOR');
  const needsOperator = required.some((r) => r.resourceKind === 'OPERATOR');
  const requiredKinds = equipmentNeeds.map((r) => r.resourceKind);

  const enrichedEquipment = equipmentRows.map((eq) => ({
    ...eq,
    resourceKind: mapTypeCodeToResourceKind(eq.typeCode),
    overdueMaint: maintOverdueMap.get(eq.id) || [],
    hasOpenBreakdown: brokenSet.has(eq.id),
  }));

  const isEquipmentBlockedOrOverdue = (eq) => {
    if (eq.condition !== 'ACTIVE') return `condition is ${eq.condition}`;
    if (['BREAKDOWN', 'MAINTENANCE', 'INACTIVE'].includes(eq.fleetStatus)) return `status is ${eq.fleetStatus}`;
    if (eq.hasOpenBreakdown) return 'unresolved breakdown report';
    if (eq.overdueMaint.length > 0) {
      return `overdue engine-hour service (${eq.currentEngineHours} >= ${eq.overdueMaint[0].nextDueHours} hrs)`;
    }
    return null;
  };

  const computeTravelWindow = async (resourceType, resourceId, homeVillageId) => {
    const prevBooking = activeAllocs
      .filter((a) => a.resourceType === resourceType && a.resourceId === resourceId && a.allocationType === 'BOOKING' && new Date(a.endTime) <= start)
      .sort((a, b) => new Date(b.endTime) - new Date(a.endTime))[0];

    const nextBooking = activeAllocs
      .filter((a) => a.resourceType === resourceType && a.resourceId === resourceId && a.allocationType === 'BOOKING' && new Date(a.startTime) >= end)
      .sort((a, b) => new Date(a.startTime) - new Date(b.startTime))[0];

    const prevVillage = prevBooking?.villageId || homeVillageId || booking.villageId;
    const before = await getTravelDurationMinutes(prevVillage, booking.villageId, client);
    const after = nextBooking?.villageId
      ? await getTravelDurationMinutes(booking.villageId, nextBooking.villageId, client)
      : { minutes: 0, distanceKm: 0, isConfirmed: true, usedFallback: false };

    const bufferStart = new Date(start.getTime() - (before.minutes + setupMins) * MS_MIN);
    const bufferEnd = new Date(end.getTime() + after.minutes * MS_MIN);

    const conflict = activeAllocs.find(
      (a) => a.resourceType === resourceType && a.resourceId === resourceId && intervalsOverlap(a.startTime, a.endTime, bufferStart, bufferEnd)
    );

    return {
      beforeMinutes: before.minutes,
      afterMinutes: after.minutes,
      usedFallback: before.usedFallback || after.usedFallback,
      bufferStart,
      bufferEnd,
      conflict: conflict || null,
    };
  };

  const conflicts = [];
  const chosenEquipment = [];
  let maxTravelBefore = 0;
  let maxTravelAfter = 0;
  let primaryChosen = null;

  for (const need of equipmentNeeds) {
    let candidates = enrichedEquipment.filter((eq) => eq.resourceKind === need.resourceKind);
    if (preferredEquipmentIds?.length) {
      const prefMatches = candidates.filter((eq) => preferredEquipmentIds.includes(eq.id));
      if (prefMatches.length) candidates = prefMatches;
    }

    const scored = [];
    for (const eq of candidates) {
      const blockReason = isEquipmentBlockedOrOverdue(eq);
      if (blockReason) {
        conflicts.push(`${eq.equipmentCode}: ${blockReason}`);
        continue;
      }

      // Attachment compatibility check against chosen primary machine
      if (primaryChosen && eq.category === 'ATTACHMENT' && compatMap.size > 0) {
        const compatSet = compatMap.get(primaryChosen.equipmentTypeId);
        if (compatSet && compatSet.size > 0 && !compatSet.has(eq.equipmentTypeId)) {
          conflicts.push(`${eq.equipmentCode}: incompatible with ${primaryChosen.equipmentCode}`);
          continue;
        }
      }

      const travel = await computeTravelWindow('EQUIPMENT', eq.id, eq.currentVillageId);
      if (travel.conflict) {
        const kindLabel = travel.conflict.allocationType === 'BOOKING' ? 'overlapping reservation (incl. travel/setup buffer)' : `${travel.conflict.allocationType} block`;
        conflicts.push(`${eq.equipmentCode}: ${kindLabel}`);
        continue;
      }

      // Weighted score: lower travel, lower engine hours (balance fleet), home village match
      const travelPenalty = (travel.beforeMinutes + travel.afterMinutes) * 0.6;
      const enginePenalty = (eq.currentEngineHours || 0) * 0.005;
      const sameVillageBonus = eq.currentVillageId && eq.currentVillageId === booking.villageId ? 20 : 0;
      const score = Number((100 + sameVillageBonus - travelPenalty - enginePenalty).toFixed(2));
      scored.push({ eq, travel, score });
    }

    scored.sort((a, b) => b.score - a.score);
    if (!scored.length) {
      conflicts.push(`No available ${need.resourceKind} for requested time window (including travel & maintenance constraints).`);
    } else {
      const best = scored[0];
      if (!primaryChosen && best.eq.category === 'HEAVY_MACHINE') primaryChosen = best.eq;
      maxTravelBefore = Math.max(maxTravelBefore, best.travel.beforeMinutes);
      maxTravelAfter = Math.max(maxTravelAfter, best.travel.afterMinutes);
      chosenEquipment.push({
        equipment: best.eq,
        travel: best.travel,
        score: best.score,
        selectionReason: `${best.eq.equipmentCode} selected (score ${best.score}, travel ${best.travel.beforeMinutes}m before / ${best.travel.afterMinutes}m after, engine ${best.eq.currentEngineHours}h).`,
        alternatives: scored.slice(1, 4).map((x) => ({
          id: x.eq.id,
          code: x.eq.equipmentCode,
          name: x.eq.name,
          score: x.score,
          travelMinutes: x.travel.beforeMinutes,
        })),
      });
    }
  }

  let chosenOperator = null;
  const operatorAlternatives = [];
  if (needsOperator) {
    let ops = operatorRows;
    if (preferredOperatorId) {
      const pref = ops.filter((o) => o.id === preferredOperatorId);
      if (pref.length) ops = pref;
    }

    const istStart = istDayAndMinutes(start);
    const istEnd = istDayAndMinutes(end);
    const scoredOps = [];

    for (const op of ops) {
      const opSkills = new Set(skillsRows.filter((s) => s.operatorId === op.id).map((s) => s.resourceKind));
      const missingSkill = requiredKinds.find((rk) => !opSkills.has(rk));
      if (missingSkill) {
        conflicts.push(`${op.code}: missing skill ${missingSkill}`);
        continue;
      }

      const workDays = Array.isArray(op.workingDays) ? op.workingDays : [1, 2, 3, 4, 5, 6];
      if (!workDays.includes(istStart.dayOfWeek)) {
        conflicts.push(`${op.code}: outside working days`);
        continue;
      }

      const activeShifts = shiftRows.filter((s) => s.operatorId === op.id && (s.dayOfWeek === null || s.dayOfWeek === istStart.dayOfWeek));
      if (activeShifts.length) {
        const sM = istStart.minutes;
        const eM = istEnd.dayOfWeek === istStart.dayOfWeek ? istEnd.minutes : 24 * 60;
        const fits = activeShifts.some((s) => sM >= parseHhmm(s.startTime) && eM <= parseHhmm(s.endTime));
        if (!fits) {
          conflicts.push(`${op.code}: outside shift hours`);
          continue;
        }
      }

      const onLeave = leaveRows.find((l) => l.operatorId === op.id && intervalsOverlap(l.startTime, l.endTime, start, end));
      if (onLeave) {
        conflicts.push(`${op.code}: approved leave (${onLeave.reason})`);
        continue;
      }

      const travel = await computeTravelWindow('OPERATOR', op.id, op.homeVillageId);
      if (travel.conflict) {
        conflicts.push(`${op.code}: overlapping assignment (incl. travel buffer)`);
        continue;
      }

      const homeBonus = op.homeVillageId && op.homeVillageId === booking.villageId ? 25 : 0;
      const travelPenalty = (travel.beforeMinutes + travel.afterMinutes) * 0.5;
      const score = Number((100 + homeBonus - travelPenalty).toFixed(2));
      scoredOps.push({ op, travel, score });
    }

    scoredOps.sort((a, b) => b.score - a.score);
    if (!scoredOps.length) {
      conflicts.push('No qualified operator available for requested slot (leave, shift, or overlapping job).');
    } else {
      const bestOp = scoredOps[0];
      maxTravelBefore = Math.max(maxTravelBefore, bestOp.travel.beforeMinutes);
      maxTravelAfter = Math.max(maxTravelAfter, bestOp.travel.afterMinutes);
      chosenOperator = {
        operator: bestOp.op,
        travel: bestOp.travel,
        score: bestOp.score,
        selectionReason: `${bestOp.op.fullName} (${bestOp.op.code}) qualified for ${requiredKinds.join(' + ')} (score ${bestOp.score}, travel ${bestOp.travel.beforeMinutes}m).`,
      };
      operatorAlternatives.push(
        ...scoredOps.slice(1, 4).map((x) => ({
          id: x.op.id,
          code: x.op.code,
          name: x.op.fullName,
          score: x.score,
        }))
      );
    }
  }

  const allEquipmentMet = chosenEquipment.length === equipmentNeeds.length;
  const operatorMet = !needsOperator || Boolean(chosenOperator);
  const available = allEquipmentMet && operatorMet;

  return {
    available,
    requestedStart: start,
    requestedEnd: end,
    setupMinutes: setupMins,
    travelBeforeMinutes: maxTravelBefore,
    travelAfterMinutes: maxTravelAfter,
    chosenEquipment,
    chosenOperator,
    operatorAlternatives,
    conflicts: [...new Set(conflicts)].slice(0, 12),
    explanation: available
      ? `Feasible allocation found: ${chosenEquipment.map((e) => e.equipment.equipmentCode).join(' + ')}${chosenOperator ? ` with ${chosenOperator.operator.fullName}` : ''}. Travel buffer: ${maxTravelBefore}m before / ${maxTravelAfter}m after + ${setupMins}m setup.`
      : `Unavailable: ${[...new Set(conflicts)].slice(0, 3).join('; ')}`,
  };
}

export async function suggestAlternativeSlots({ booking, fromStart = null, maxSlots = 3 }, client = prisma) {
  const base = new Date(fromStart || booking.requestedStart);
  const durMs = Math.max(30 * MS_MIN, (booking.estimatedDurationMins || 120) * MS_MIN);
  const slots = [];
  // Probe next 7 days at morning/afternoon slots (08:00, 11:00, 14:00 IST)
  for (let dayOffset = 0; dayOffset < 7 && slots.length < maxSlots; dayOffset += 1) {
    for (const hour of [8, 11, 14]) {
      const candidateStart = new Date(base);
      candidateStart.setUTCHours(hour - 5, 30, 0, 0); // IST -> UTC
      candidateStart.setUTCDate(candidateStart.getUTCDate() + dayOffset);
      if (candidateStart <= new Date(Date.now() - 10 * MS_MIN)) continue;
      const candidateEnd = new Date(candidateStart.getTime() + durMs);
      const check = await findFeasibleAllocationPlan(
        { booking, requestedStart: candidateStart, requestedEnd: candidateEnd },
        client
      );
      if (check.available) {
        slots.push({
          start: candidateStart.toISOString(),
          end: candidateEnd.toISOString(),
          equipment: check.chosenEquipment.map((e) => e.equipment.equipmentCode),
          operator: check.chosenOperator?.operator?.fullName || null,
          explanation: check.explanation,
        });
        if (slots.length >= maxSlots) break;
      }
    }
  }
  return slots;
}

export async function suggestAllocationsForBooking({ bookingId }) {
  const booking = await loadBookingWithContext(bookingId);
  if (!booking) throw Errors.notFound('Booking not found', 'BOOKING_NOT_FOUND');
  const plan = await findFeasibleAllocationPlan({ booking });
  const alternatives = plan.available ? [] : await suggestAlternativeSlots({ booking });
  return { booking, plan, alternativeSlots: alternatives };
}

// ============================================================
// 4. ATOMIC DOUBLE-BOOKING PREVENTION + JOB HANDOFF
// ============================================================

export async function allocateBookingAtomic({ bookingId, data = {}, user, req = null }) {
  const booking = await loadBookingWithContext(bookingId);
  if (!booking) throw Errors.notFound('Booking not found', 'BOOKING_NOT_FOUND');
  if (['COMPLETED', 'CANCELLED'].includes(booking.status)) {
    throw Errors.unprocessable(`Cannot allocate a ${booking.status} booking.`, 'INVALID_BOOKING_STATUS');
  }

  const reqStart = data.requestedStart ? new Date(data.requestedStart) : new Date(booking.requestedStart);
  const reqEnd = data.requestedEnd
    ? new Date(data.requestedEnd)
    : new Date(reqStart.getTime() + Math.max(30, booking.estimatedDurationMins || 120) * MS_MIN);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const plan = await findFeasibleAllocationPlan(
        {
          booking,
          requestedStart: reqStart,
          requestedEnd: reqEnd,
          preferredEquipmentIds: data.preferredEquipmentIds || null,
          preferredOperatorId: data.preferredOperatorId || null,
          excludeBookingId: booking.id,
        },
        tx
      );

      if (!plan.available) {
        const alternatives = await suggestAlternativeSlots({ booking, fromStart: reqStart }, tx);
        if (data.fallbackToWaitlist) {
          await tx.$executeRaw`
            UPDATE "bookings"
            SET status = 'WAITLISTED'::"BookingStatus", updated_at = NOW()
            WHERE id = ${booking.id}::uuid
          `;
          await tx.$executeRaw`
            UPDATE "booking_queue"
            SET status = 'WAITLISTED'::"QueueStatus",
                waitlist_reason = ${plan.explanation},
                alternative_slots = ${JSON.stringify(alternatives)}::jsonb,
                updated_at = NOW()
            WHERE booking_id = ${booking.id}::uuid
          `;
          await tx.$executeRaw`
            INSERT INTO "scheduling_decisions" (
              id, booking_id, decision_type, alternatives_payload, explanation,
              hard_constraints_passed, blocking_reasons, decided_by_id, created_at
            )
            VALUES (
              ${crypto.randomUUID()}::uuid, ${booking.id}::uuid, 'WAITLISTED',
              ${JSON.stringify(alternatives)}::jsonb, ${plan.explanation},
              false, ${JSON.stringify(plan.conflicts)}::jsonb, ${user?.id || null}, NOW()
            )
          `;
          return { waitlisted: true, bookingCode: booking.code, explanation: plan.explanation, alternatives };
        }

        throw Errors.conflict(
          plan.explanation,
          'RESOURCE_CONFLICT',
          { conflicts: plan.conflicts, alternatives }
        );
      }

      // Acquire deterministic PostgreSQL advisory locks sorted by resource_lock_key
      const keysToLock = [
        ...plan.chosenEquipment.map((e) => lockKey('EQUIPMENT', e.equipment.id)),
        ...(plan.chosenOperator ? [lockKey('OPERATOR', plan.chosenOperator.operator.id)] : []),
      ].sort();

      for (const key of keysToLock) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      }

      // Release prior ACTIVE allocations belonging strictly to THIS booking (e.g. reschedule/re-allocation)
      await tx.$executeRaw`
        UPDATE "resource_allocations"
        SET status = 'RELEASED'::"resource_allocation_status", updated_at = NOW()
        WHERE booking_id = ${booking.id}::uuid AND status::text = 'ACTIVE'
      `;

      // Insert ALL required resource allocations atomically with resource_lock_key for GiST EXCLUDE constraint!
      const bufStart = new Date(reqStart.getTime() - (plan.travelBeforeMinutes + plan.setupMinutes) * MS_MIN);
      const bufEnd = new Date(reqEnd.getTime() + plan.travelAfterMinutes * MS_MIN);

      for (const item of plan.chosenEquipment) {
        const lk = lockKey('EQUIPMENT', item.equipment.id);
        await tx.$executeRaw`
          INSERT INTO "resource_allocations" (
            id, resource_type, resource_id, resource_label, resource_kind,
            allocation_type, booking_id, start_time, end_time, status, notes,
            resource_lock_key, created_at, updated_at
          )
          VALUES (
            ${crypto.randomUUID()}::uuid, 'EQUIPMENT'::"AllocationResourceType",
            ${item.equipment.id}::uuid, ${`${item.equipment.equipmentCode} - ${item.equipment.name}`},
            ${item.equipment.resourceKind}::"ResourceKind",
            'BOOKING'::"AllocationType", ${booking.id}::uuid,
            ${bufStart}, ${bufEnd}, 'ACTIVE'::"resource_allocation_status",
            ${item.selectionReason}, ${lk}, NOW(), NOW()
          )
        `;

        if (item.equipment.fleetStatus === 'AVAILABLE') {
          await recordMachineStatusChange(tx, {
            equipmentId: item.equipment.id,
            fromStatus: item.equipment.fleetStatus,
            toStatus: 'RESERVED',
            reason: `Reserved for booking ${booking.code}`,
            bookingId: booking.id,
            user,
          });
        }
      }

      if (plan.chosenOperator) {
        const op = plan.chosenOperator.operator;
        const lk = lockKey('OPERATOR', op.id);
        await tx.$executeRaw`
          INSERT INTO "resource_allocations" (
            id, resource_type, resource_id, resource_label, resource_kind,
            allocation_type, booking_id, start_time, end_time, status, notes,
            resource_lock_key, created_at, updated_at
          )
          VALUES (
            ${crypto.randomUUID()}::uuid, 'OPERATOR'::"AllocationResourceType",
            ${op.id}::uuid, ${`${op.fullName} (${op.code})`},
            'OPERATOR'::"ResourceKind",
            'BOOKING'::"AllocationType", ${booking.id}::uuid,
            ${bufStart}, ${bufEnd}, 'ACTIVE'::"resource_allocation_status",
            ${plan.chosenOperator.selectionReason}, ${lk}, NOW(), NOW()
          )
        `;
      }

      const primaryEq = plan.chosenEquipment.find((e) => e.equipment.category === 'HEAVY_MACHINE')?.equipment || plan.chosenEquipment[0]?.equipment || null;
      const attachEq = plan.chosenEquipment.find((e) => e.equipment.category === 'ATTACHMENT')?.equipment || null;

      await tx.$executeRaw`
        UPDATE "bookings"
        SET status = 'CONFIRMED'::"BookingStatus",
            booking_stage = 'ALLOCATED',
            requested_start = ${reqStart},
            requested_end = ${reqEnd},
            travel_before_minutes = ${plan.travelBeforeMinutes}::int,
            travel_after_minutes = ${plan.travelAfterMinutes}::int,
            primary_equipment_id = ${primaryEq?.id || null}::uuid,
            attachment_equipment_id = ${attachEq?.id || null}::uuid,
            operator_id = ${plan.chosenOperator?.operator?.id || null}::uuid,
            allocation_summary = ${JSON.stringify({
              explanation: plan.explanation,
              equipment: plan.chosenEquipment.map((e) => ({ id: e.equipment.id, code: e.equipment.equipmentCode, name: e.equipment.name, score: e.score })),
              operator: plan.chosenOperator ? { id: plan.chosenOperator.operator.id, code: plan.chosenOperator.operator.code, name: plan.chosenOperator.operator.fullName } : null,
            })}::jsonb,
            updated_at = NOW()
        WHERE id = ${booking.id}::uuid
      `;

      await tx.$executeRaw`
        UPDATE "booking_queue"
        SET status = 'CONFIRMED'::"QueueStatus", waitlist_reason = NULL, updated_at = NOW()
        WHERE booking_id = ${booking.id}::uuid
      `;

      await tx.$executeRaw`
        INSERT INTO "scheduling_decisions" (
          id, booking_id, decision_type, selected_payload, explanation,
          hard_constraints_passed, score, decided_by_id, created_at
        )
        VALUES (
          ${crypto.randomUUID()}::uuid, ${booking.id}::uuid, 'ALLOCATED',
          ${JSON.stringify({
            equipment: plan.chosenEquipment.map((e) => e.equipment.equipmentCode),
            operator: plan.chosenOperator?.operator?.code || null,
            travelBeforeMinutes: plan.travelBeforeMinutes,
            travelAfterMinutes: plan.travelAfterMinutes,
          })}::jsonb,
          ${plan.explanation}, true,
          ${plan.chosenEquipment[0]?.score || 100}::numeric, ${user?.id || null}, NOW()
        )
      `;

      // Automatically hand off ASSIGNED job to Ritesh's Operator module (idempotent!)
      let job = null;
      const existingJob = await tx.job.findFirst({ where: { bookingId: booking.id } });
      if (!existingJob && plan.chosenOperator) {
        const op = plan.chosenOperator.operator;
        const opUser = await tx.user.findFirst({
          where: { OR: [{ employeeCode: op.externalStaffId }, { employeeCode: op.code }] },
          select: { id: true },
        });
        const jobResources = [
          ...plan.chosenEquipment.map((e) => ({
            resourceRole: e.equipment.category === 'ATTACHMENT' ? 'ATTACHMENT' : 'PRIMARY_MACHINE',
            equipmentId: e.equipment.id,
            equipmentCodeSnapshot: e.equipment.equipmentCode,
            equipmentNameSnapshot: e.equipment.name,
            isPrimary: e.equipment.category !== 'ATTACHMENT',
          })),
          {
            resourceRole: 'OPERATOR',
            operatorId: op.code,
            operatorUserId: opUser?.id || null,
            operatorNameSnapshot: op.fullName,
            isPrimary: false,
          },
        ];

        const bUnit = booking.billingUnit === 'PER_HOUR' ? 'HOUR' : booking.billingUnit === 'PER_DAY' ? 'DAY' : 'ACRE';
        job = await createJobFromAssignment(
          {
            bookingId: booking.id,
            bookingRef: booking.code,
            farmerId: booking.farmerId,
            farmerNameSnapshot: booking.farmerName,
            farmerPhoneSnapshot: booking.farmerPhone,
            villageId: booking.villageId,
            villageNameSnapshot: booking.villageName,
            fieldId: booking.fieldId,
            fieldNameSnapshot: booking.fieldName,
            cropType: booking.cropType || 'Soybean',
            rentalServiceId: booking.serviceId,
            rentalServiceCode: booking.serviceCode,
            rentalServiceName: booking.serviceName,
            billingUnit: bUnit,
            appliedRateSnapshot: booking.snapshotRate ?? booking.standardRate ?? 0,
            registeredAreaOriginal: `${booking.originalArea} ${booking.originalUnit}`,
            originalAreaValue: booking.originalArea,
            originalAreaUnit: booking.originalUnit,
            conversionFactorUsed: booking.conversionFactor,
            registeredAreaAcres: booking.standardizedAcres,
            estimatedAcres: booking.standardizedAcres || booking.estimatedQuantity,
            estimatedDurationMins: booking.estimatedDurationMins,
            operatorId: op.code,
            operatorUserId: opUser?.id || null,
            operatorCodeSnapshot: op.code,
            operatorNameSnapshot: op.fullName,
            assignmentIdempotencyKey: `booking-confirm:${booking.id}`,
            scheduledStartAt: reqStart,
            scheduledEndAt: reqEnd,
            assignedById: user?.id || null,
            assignedByName: user?.name || 'Fleet Manager',
            assignedByRole: user?.role || ROLES.FLEET_MANAGER,
            resources: jobResources,
          },
          tx
        );
      } else {
        job = existingJob;
      }

      // Simple Hindi confirmation notification to Farmer
      await sendNotification({
        tx,
        req,
        data: {
          eventType: 'BOOKING_CONFIRMED',
          channel: 'IN_APP',
          language: 'hi',
          recipientType: 'FARMER',
          recipientId: booking.farmerId,
          recipientName: booking.farmerName,
          recipientAddress: booking.farmerPhone,
          subject: `बुकिंग पुष्टि: ${booking.code}`,
          message: `नमस्ते ${booking.farmerName} जी, आपकी ${booking.serviceName} की बुकिंग (${booking.code}) पक्की हो गई है। मशीन: ${plan.chosenEquipment.map((e) => e.equipment.equipmentCode).join(' + ')}। ऑपरेटर: ${plan.chosenOperator?.operator?.fullName || 'निर्धारित'}।`,
          triggerModule: 'FLEET_MANAGER',
          sourceEntityType: 'Booking',
          sourceEntityId: booking.id,
          dedupeKey: `fleet-confirm:${booking.id}:${reqStart.toISOString()}`,
        },
      });

      await recordAuditLog({
        req,
        tx,
        action: 'BOOKING_RESOURCES_ALLOCATED',
        entityType: 'Booking',
        entityId: booking.id,
        afterData: {
          bookingCode: booking.code,
          equipment: plan.chosenEquipment.map((e) => e.equipment.equipmentCode),
          operator: plan.chosenOperator?.operator?.code || null,
          travelBeforeMinutes: plan.travelBeforeMinutes,
          jobNumber: job?.jobNumber || null,
        },
      });

      return {
        waitlisted: false,
        bookingId: booking.id,
        bookingCode: booking.code,
        status: 'CONFIRMED',
        jobId: job?.id || null,
        jobNumber: job?.jobNumber || null,
        plan,
      };
    });

    return result;
  } catch (err) {
    if (isPgExclusionViolation(err)) {
      throw Errors.conflict(
        'Concurrent allocation conflict detected by PostgreSQL exclusion constraint. Please choose another slot or machine.',
        'RESOURCE_CONFLICT'
      );
    }
    throw err;
  }
}

// ============================================================
// 5. FAIR FCFS QUEUE & COMPETING BOOKINGS SCHEDULER
// ============================================================

export async function listQueue({ status = null } = {}) {
  const rows = await prisma.$queryRaw`
    SELECT bq.id, bq.booking_id AS "bookingId", bq.original_request_at AS "originalRequestAt",
           bq.queue_position AS "queuePosition", bq.priority_score AS "priorityScore",
           bq.status::text AS status, bq.waitlist_reason AS "waitlistReason",
           bq.priority_override_by AS "priorityOverrideBy", bq.override_reason AS "overrideReason",
           bq.alternative_slots AS "alternativeSlots",
           b.code AS "bookingCode", b.status::text AS "bookingStatus",
           b.requested_start AS "requestedStart", b.requested_end AS "requestedEnd",
           b.estimated_quantity::float AS "estimatedQuantity",
           f.full_name AS "farmerName", f.phone AS "farmerPhone",
           fl.name AS "fieldName", v.name AS "villageName",
           rs.name AS "serviceName", rs.code AS "serviceCode",
           brs.applied_rate::float AS "appliedRate", brs.rate_source AS "rateSource"
    FROM "booking_queue" bq
    JOIN "bookings" b ON b.id = bq.booking_id
    JOIN "farmers" f ON f.id = b.farmer_id
    JOIN "fields" fl ON fl.id = b.field_id
    JOIN "villages" v ON v.id = fl.village_id
    JOIN "rental_services" rs ON rs.id = b.service_id
    LEFT JOIN "booking_rate_snapshots" brs ON brs.booking_id = b.id
    ORDER BY bq.priority_score DESC, bq.original_request_at ASC, bq.queue_position ASC
  `;
  return {
    items: status ? rows.filter((r) => r.status === String(status).toUpperCase()) : rows,
  };
}

export async function runFcfsQueueScheduler({ data = {}, user, req = null }) {
  const queueRes = await listQueue();
  let targets = queueRes.items.filter((q) => ['QUEUED', 'WAITLISTED', 'PROMOTED'].includes(q.status) && ['PENDING', 'WAITLISTED', 'RESCHEDULE_REQUIRED'].includes(q.bookingStatus));
  if (data.bookingIds?.length) {
    const idSet = new Set(data.bookingIds);
    targets = targets.filter((t) => idSet.has(t.bookingId));
  }

  const allocated = [];
  const waitlisted = [];

  for (const entry of targets) {
    if (data.dryRun) {
      const booking = await loadBookingWithContext(entry.bookingId);
      const plan = await findFeasibleAllocationPlan({ booking });
      if (plan.available) allocated.push({ bookingId: entry.bookingId, bookingCode: entry.bookingCode, equipment: plan.chosenEquipment.map((e) => e.equipment.equipmentCode), operator: plan.chosenOperator?.operator?.code });
      else waitlisted.push({ bookingId: entry.bookingId, bookingCode: entry.bookingCode, reason: plan.explanation });
      continue;
    }

    const res = await allocateBookingAtomic({
      bookingId: entry.bookingId,
      data: { fallbackToWaitlist: true },
      user,
      req,
    });
    if (res.waitlisted) waitlisted.push(res);
    else allocated.push(res);
  }

  return {
    totalProcessed: targets.length,
    allocatedCount: allocated.length,
    waitlistedCount: waitlisted.length,
    allocated,
    waitlisted,
  };
}

export async function overrideQueuePriority({ queueId, data, user, req }) {
  if (![ROLES.SUPER_ADMIN, ROLES.FLEET_MANAGER].includes(user?.role)) {
    throw Errors.forbidden('Unauthorized queue priority override. Only Fleet Manager or Super Admin may override with an audit reason.', 'QUEUE_OVERRIDE_FORBIDDEN');
  }

  const rows = await prisma.$queryRaw`
    SELECT id, booking_id AS "bookingId", priority_score AS "priorityScore" FROM "booking_queue" WHERE id = ${queueId}::uuid LIMIT 1
  `;
  if (!rows.length) throw Errors.notFound('Queue entry not found', 'QUEUE_ENTRY_NOT_FOUND');

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "booking_queue"
      SET priority_score = ${data.priorityScore}::int,
          priority_override_by = ${user.id},
          priority_override_at = NOW(),
          override_reason = ${data.reason},
          updated_at = NOW()
      WHERE id = ${queueId}::uuid
    `;
    await recordAuditLog({
      req,
      tx,
      action: 'QUEUE_PRIORITY_OVERRIDDEN',
      entityType: 'BookingQueue',
      entityId: queueId,
      beforeData: { priorityScore: rows[0].priorityScore },
      afterData: { priorityScore: data.priorityScore, reason: data.reason },
    });
  });

  return { queueId, priorityScore: data.priorityScore, reason: data.reason };
}

// ============================================================
// 6. RESCHEDULING (Preserves Queue Priority & Rate Snapshot)
// ============================================================

export async function rescheduleBookingAtomic({ bookingId, data, user, req = null }) {
  const booking = await loadBookingWithContext(bookingId);
  if (!booking) throw Errors.notFound('Booking not found', 'BOOKING_NOT_FOUND');

  const newStart = new Date(data.newStart);
  const newEnd = data.newEnd
    ? new Date(data.newEnd)
    : new Date(newStart.getTime() + Math.max(30, booking.estimatedDurationMins || 120) * MS_MIN);

  const alloc = await allocateBookingAtomic({
    bookingId,
    data: {
      requestedStart: newStart.toISOString(),
      requestedEnd: newEnd.toISOString(),
      preferredEquipmentIds: data.preferredEquipmentIds,
      preferredOperatorId: data.preferredOperatorId,
      fallbackToWaitlist: false,
    },
    user,
    req,
  });

  await prisma.$executeRaw`
    INSERT INTO "reschedule_history" (
      id, booking_id, trigger, previous_start, previous_end, new_start, new_end,
      preserved_priority, preserved_rate, reason, performed_by_user_id, created_at
    )
    VALUES (
      ${crypto.randomUUID()}::uuid, ${bookingId}::uuid, ${data.trigger}::"RescheduleTrigger",
      ${new Date(booking.requestedStart)}, ${new Date(booking.requestedEnd)},
      ${newStart}, ${newEnd}, true, true, ${data.reason}, ${user?.id || null}, NOW()
    )
  `;

  return { ...alloc, preservedPriority: true, preservedRate: true };
}

// ============================================================
// 7. RAIN-BASED DYNAMIC RESCHEDULING (100 mm Advisory)
// ============================================================

export async function recordWeatherAdvisory({ data, user, req = null }) {
  const impactLevel =
    data.rainfallMm >= data.thresholdMm
      ? 'SEVERE'
      : data.rainfallMm >= data.thresholdMm * 0.5
      ? 'MODERATE'
      : data.rainfallMm > 0
      ? 'LOW'
      : 'NONE';

  const id = crypto.randomUUID();
  const code = generateBusinessCode('WTH');
  const recordedDate = new Date();
  const affectedFrom = data.affectedFrom ? new Date(data.affectedFrom) : recordedDate;
  const affectedTo = data.affectedTo ? new Date(data.affectedTo) : new Date(affectedFrom.getTime() + 24 * MS_HOUR);

  await prisma.$executeRaw`
    INSERT INTO "weather_records" (
      id, code, village_id, recorded_date, rainfall_mm, threshold_mm,
      crop_type, condition, impact_level, affected_from, affected_to,
      notes, recorded_by_user_id, created_at
    )
    VALUES (
      ${id}::uuid, ${code}, ${data.villageId}::uuid, ${recordedDate},
      ${data.rainfallMm}::numeric, ${data.thresholdMm}::numeric,
      ${data.cropType || null}, ${data.condition}, ${impactLevel}::"WeatherImpactLevel",
      ${affectedFrom}, ${affectedTo}, ${data.notes || null}, ${user?.id || null}, NOW()
    )
  `;

  let flagged = { flaggedCount: 0, bookings: [] };
  if (data.autoFlagBookings && ['SEVERE', 'MODERATE'].includes(impactLevel)) {
    flagged = await flagBookingsForWeatherAdvisory({ weatherRecordId: id, user, req });
  }

  return { id, code, impactLevel, rainfallMm: data.rainfallMm, thresholdMm: data.thresholdMm, flagged };
}

export async function flagBookingsForWeatherAdvisory({ weatherRecordId, user, req = null }) {
  const wRows = await prisma.$queryRaw`
    SELECT w.id, w.code, w.village_id AS "villageId", w.rainfall_mm::float AS "rainfallMm",
           w.threshold_mm::float AS "thresholdMm", w.crop_type AS "cropType",
           w.affected_from AS "affectedFrom", w.affected_to AS "affectedTo",
           v.name AS "villageName"
    FROM "weather_records" w
    JOIN "villages" v ON v.id = w.village_id
    WHERE w.id = ${weatherRecordId}::uuid LIMIT 1
  `;
  if (!wRows.length) throw Errors.notFound('Weather record not found');
  const wr = wRows[0];

  const affected = await prisma.$queryRaw`
    SELECT b.id, b.code, b.farmer_id AS "farmerId", b.requested_start AS "requestedStart",
           b.requested_end AS "requestedEnd", b.operator_id AS "operatorId",
           f.full_name AS "farmerName", f.phone AS "farmerPhone"
    FROM "bookings" b
    JOIN "fields" fl ON fl.id = b.field_id
    JOIN "farmers" f ON f.id = b.farmer_id
    WHERE fl.village_id = ${wr.villageId}::uuid
      AND b.status::text IN ('PENDING', 'CONFIRMED', 'WAITLISTED')
      AND b.requested_start < ${new Date(wr.affectedTo)}
      AND b.requested_end > ${new Date(wr.affectedFrom)}
  `;

  const results = [];
  for (const row of affected) {
    const fullBooking = await loadBookingWithContext(row.id);
    const alternatives = await suggestAlternativeSlots({ booking: fullBooking, fromStart: wr.affectedTo });

    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        UPDATE "resource_allocations" SET status = 'RELEASED'::"resource_allocation_status", updated_at = NOW()
        WHERE booking_id = ${row.id}::uuid AND status::text = 'ACTIVE'
      `;
      await tx.$executeRaw`
        UPDATE "bookings" SET status = 'RESCHEDULE_REQUIRED'::"BookingStatus", weather_decision = 'RAIN_DELAYED', updated_at = NOW()
        WHERE id = ${row.id}::uuid
      `;
      await tx.$executeRaw`
        INSERT INTO "reschedule_history" (
          id, booking_id, trigger, previous_start, previous_end,
          preserved_priority, preserved_rate, reference_id, reason, performed_by_user_id, created_at
        )
        VALUES (
          ${crypto.randomUUID()}::uuid, ${row.id}::uuid, 'WEATHER'::"RescheduleTrigger",
          ${new Date(row.requestedStart)}, ${new Date(row.requestedEnd)},
          true, true, ${wr.id},
          ${`${wr.rainfallMm} mm rainfall advisory in ${wr.villageName} (threshold ${wr.thresholdMm} mm)`},
          ${user?.id || null}, NOW()
        )
      `;

      await sendNotification({
        tx,
        req,
        data: {
          eventType: 'WEATHER_RESCHEDULE',
          channel: 'IN_APP',
          language: 'hi',
          recipientType: 'FARMER',
          recipientId: row.farmerId,
          recipientName: row.farmerName,
          recipientAddress: row.farmerPhone,
          subject: `मौसम सूचना: बुकिंग ${row.code}`,
          message: `नमस्ते ${row.farmerName} जी, ${wr.villageName} में ${wr.rainfallMm} मिमी बारिश के कारण आपकी बुकिंग (${row.code}) पुनर्निर्धारित की जाएगी। आपका कतार क्रम और तय किराया सुरक्षित है।`,
          triggerModule: 'FLEET_MANAGER',
          sourceEntityType: 'Booking',
          sourceEntityId: row.id,
        },
      });
    });

    results.push({ bookingId: row.id, bookingCode: row.code, alternatives });
  }

  return { flaggedCount: results.length, bookings: results };
}

// ============================================================
// 8. BREAKDOWN BLOCKING & REPLACEMENT SUGGESTIONS
// ============================================================

export async function reportBreakdownAndBlock({ data, user, req = null }) {
  const eqRows = await prisma.$queryRaw`
    SELECT id, "equipmentCode", name, "fleet_status" AS "fleetStatus",
           "currentEngineHours"::float AS "currentEngineHours"
    FROM "equipment" WHERE id = ${data.equipmentId}::uuid LIMIT 1
  `;
  if (!eqRows.length) throw Errors.notFound('Machine not found', 'EQUIPMENT_NOT_FOUND');
  const eq = eqRows[0];

  const now = new Date();
  const blockedUntil = data.blockedUntil
    ? new Date(data.blockedUntil)
    : new Date(now.getTime() + (data.blockedHours || 24) * MS_HOUR);

  const txResult = await prisma.$transaction(async (tx) => {
    await tx.equipment.update({
      where: { id: eq.id },
      data: { condition: 'BREAKDOWN' },
    });
    await recordMachineStatusChange(tx, {
      equipmentId: eq.id,
      fromStatus: eq.fleetStatus,
      toStatus: 'BREAKDOWN',
      reason: data.description,
      user,
    });

    const br = await tx.breakdownReport.create({
      data: {
        breakdownCode: generateBusinessCode('BRK'),
        idempotencyKey: `fleet-brk-${eq.id}-${now.getTime()}`,
        equipmentId: eq.id,
        reportedByOperatorId: user?.employeeCode || null,
        reportedByName: user?.name || 'Fleet Manager',
        description: data.description,
        severity: data.severity,
        meterReadingAtBreak: data.meterReadingAtBreak != null ? toDecimal(data.meterReadingAtBreak) : toDecimal(eq.currentEngineHours || 0),
        locationText: data.locationText || null,
        estimatedReadyAt: blockedUntil,
      },
    });

    // Find overlapping ACTIVE booking allocations
    const overlapping = await tx.$queryRaw`
      SELECT ra.id AS "allocId", ra.booking_id AS "bookingId",
             b.code AS "bookingCode", b.farmer_id AS "farmerId",
             b.requested_start AS "requestedStart", b.requested_end AS "requestedEnd",
             f.full_name AS "farmerName", f.phone AS "farmerPhone"
      FROM "resource_allocations" ra
      JOIN "bookings" b ON b.id = ra.booking_id
      JOIN "farmers" f ON f.id = b.farmer_id
      WHERE ra.resource_type::text = 'EQUIPMENT'
        AND ra.resource_id = ${eq.id}::uuid
        AND ra.allocation_type::text = 'BOOKING'
        AND ra.status::text = 'ACTIVE'
        AND ra.start_time < ${blockedUntil}
        AND ra.end_time > ${now}
    `;

    for (const ov of overlapping) {
      await tx.$executeRaw`
        UPDATE "resource_allocations" SET status = 'RELEASED'::"resource_allocation_status", updated_at = NOW()
        WHERE id = ${ov.allocId}::uuid
      `;
      await tx.$executeRaw`
        UPDATE "bookings" SET status = 'RESCHEDULE_REQUIRED'::"BookingStatus", updated_at = NOW()
        WHERE id = ${ov.bookingId}::uuid AND status::text NOT IN ('COMPLETED', 'CANCELLED')
      `;
      await tx.$executeRaw`
        INSERT INTO "reschedule_history" (
          id, booking_id, trigger, previous_start, previous_end,
          preserved_priority, preserved_rate, reference_id, reason, performed_by_user_id, created_at
        )
        VALUES (
          ${crypto.randomUUID()}::uuid, ${ov.bookingId}::uuid, 'BREAKDOWN'::"RescheduleTrigger",
          ${new Date(ov.requestedStart)}, ${new Date(ov.requestedEnd)},
          true, true, ${br.id}, ${`${eq.equipmentCode} breakdown: ${data.description}`},
          ${user?.id || null}, NOW()
        )
      `;

      // Interrupt active operator job while preserving partial work
      await tx.job.updateMany({
        where: { bookingId: ov.bookingId, status: { in: ['ASSIGNED', 'DISPATCHED', 'ARRIVED', 'IN_PROGRESS', 'PAUSED'] } },
        data: { status: 'INTERRUPTED' },
      });

      await sendNotification({
        tx,
        req,
        data: {
          eventType: 'BREAKDOWN_ALERT',
          channel: 'IN_APP',
          language: 'hi',
          recipientType: 'FARMER',
          recipientId: ov.farmerId,
          recipientName: ov.farmerName,
          recipientAddress: ov.farmerPhone,
          subject: `मशीन खराबी सूचना (${ov.bookingCode})`,
          message: `नमस्ते ${ov.farmerName} जी, मशीन ${eq.equipmentCode} में खराबी आई है। हम शीघ्र ही दूसरी मशीन भेजेंगे। आपका कतार क्रम व पहले से किया गया कार्य सुरक्षित है।`,
          triggerModule: 'FLEET_MANAGER',
          sourceEntityType: 'Booking',
          sourceEntityId: ov.bookingId,
        },
      });
    }

    // Insert authoritative BREAKDOWN block into resource_allocations (prevents new allocations!)
    await tx.$executeRaw`
      INSERT INTO "resource_allocations" (
        id, resource_type, resource_id, resource_label,
        allocation_type, reference_id, start_time, end_time, status, notes,
        resource_lock_key, created_at, updated_at
      )
      VALUES (
        ${crypto.randomUUID()}::uuid, 'EQUIPMENT'::"AllocationResourceType",
        ${eq.id}::uuid, ${`${eq.equipmentCode} - ${eq.name}`},
        'BREAKDOWN'::"AllocationType", ${br.id},
        ${now}, ${blockedUntil}, 'ACTIVE'::"resource_allocation_status",
        ${data.description}, ${lockKey('EQUIPMENT', eq.id)}, NOW(), NOW()
      )
    `;

    await tx.breakdownReport.update({
      where: { id: br.id },
      data: { affectedBookingCount: overlapping.length },
    });

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'BREAKDOWN_ALERT',
        channel: 'IN_APP',
        language: 'hi',
        recipientType: 'FLEET_MANAGER',
        recipientName: 'Fleet & Maintenance Manager',
        subject: `Breakdown Block: ${eq.equipmentCode}`,
        message: `मशीन ${eq.equipmentCode} खराब हुई (${data.severity}): ${data.description}। प्रभावित बुकिंग: ${overlapping.length}।`,
        triggerModule: 'FLEET_MANAGER',
        sourceEntityType: 'BreakdownReport',
        sourceEntityId: br.id,
      },
    });

    return { breakdown: br, affectedBookings: overlapping };
  });

  // Compute replacement machine suggestions for each affected booking
  const replacementSuggestions = [];
  for (const ov of txResult.affectedBookings) {
    const b = await loadBookingWithContext(ov.bookingId);
    const plan = await findFeasibleAllocationPlan({ booking: b, excludeBookingId: b.id });
    replacementSuggestions.push({
      bookingId: ov.bookingId,
      bookingCode: ov.bookingCode,
      canReplaceImmediately: plan.available,
      suggestedEquipment: plan.chosenEquipment.map((e) => ({ id: e.equipment.id, code: e.equipment.equipmentCode, name: e.equipment.name })),
      suggestedOperator: plan.chosenOperator?.operator || null,
      explanation: plan.explanation,
    });
  }

  return { ...txResult, replacementSuggestions };
}

export async function resolveBreakdownClearance({ breakdownId, user, req = null }) {
  const br = await prisma.breakdownReport.findUnique({ where: { id: breakdownId } });
  if (!br) throw Errors.notFound('Breakdown report not found');

  await prisma.$transaction(async (tx) => {
    await tx.breakdownReport.update({
      where: { id: breakdownId },
      data: { resolvedAt: new Date() },
    });
    await tx.$executeRaw`
      UPDATE "resource_allocations"
      SET status = 'RELEASED'::"resource_allocation_status", updated_at = NOW()
      WHERE reference_id = ${breakdownId} AND status::text = 'ACTIVE'
    `;
    const otherOpen = await tx.breakdownReport.count({
      where: { equipmentId: br.equipmentId, resolvedAt: null, id: { not: breakdownId } },
    });
    if (otherOpen === 0) {
      await tx.equipment.update({ where: { id: br.equipmentId }, data: { condition: 'ACTIVE' } });
      await recordMachineStatusChange(tx, {
        equipmentId: br.equipmentId,
        fromStatus: 'BREAKDOWN',
        toStatus: 'AVAILABLE',
        reason: `Breakdown ${br.breakdownCode} resolved & maintenance cleared`,
        user,
      });
    }
    await recordAuditLog({
      req,
      tx,
      action: 'BREAKDOWN_CLEARED_MACHINE_AVAILABLE',
      entityType: 'BreakdownReport',
      entityId: breakdownId,
      afterData: { equipmentId: br.equipmentId, breakdownCode: br.breakdownCode },
    });
  });

  return { breakdownId, resolved: true };
}

// ============================================================
// 9. AUTOMATIC STRAW REAPER FOLLOW-UP & COMPLETION SYNC
// ============================================================

export async function generateStrawReaperFollowUp({ sourceBookingId, actualHarvestedAcres = null, user = null, req = null }) {
  const existing = await prisma.$queryRaw`
    SELECT id, code, status::text AS status, child_booking_id AS "childBookingId"
    FROM "linked_bookings"
    WHERE source_booking_id = ${sourceBookingId}::uuid
      AND link_type::text = 'STRAW_REAPER_AFTER_HARVEST'
    LIMIT 1
  `;
  if (existing.length) {
    return { alreadyExists: true, linkedBooking: existing[0] };
  }

  const source = await loadBookingWithContext(sourceBookingId);
  if (!source) throw Errors.notFound('Source harvesting booking not found');

  const strawRows = await prisma.$queryRaw`
    SELECT id, code, name, standard_rate::float AS "standardRate",
           productivity_per_hour::float AS "productivityPerHour",
           is_rate_configured AS "isRateConfigured", default_setup_minutes AS "defaultSetupMinutes"
    FROM "rental_services" WHERE code = 'SVC-STRAW-REAPER' LIMIT 1
  `;
  if (!strawRows.length) throw Errors.notFound('SVC-STRAW-REAPER service not found');
  const strawSvc = strawRows[0];

  const acres = Number(actualHarvestedAcres ?? source.standardizedAcres ?? source.estimatedQuantity ?? 1);
  const prod = strawSvc.productivityPerHour || 1.5;
  const durMins = Math.max(30, Math.ceil((acres / prod) * 60));
  const desiredStart = new Date(Date.now() + 24 * MS_HOUR);
  const desiredEnd = new Date(desiredStart.getTime() + durMins * MS_MIN);

  const linkId = crypto.randomUUID();
  const linkCode = generateBusinessCode('LKB');
  const childBookingId = crypto.randomUUID();
  const childBookingCode = generateBusinessCode('BKG');
  const linkStatus = strawSvc.isRateConfigured && strawSvc.standardRate != null ? 'PENDING' : 'PENDING_RATE';
  const reason =
    linkStatus === 'PENDING_RATE'
      ? 'Straw Reaper rate is not yet configured. Approve rate before confirming.'
      : `Automatically generated after Combine Harvester job ${source.code} (${acres} actual acres).`;

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO "bookings" (
        id, code, booking_type, status, farmer_id, field_id, service_id,
        estimated_quantity, estimated_duration_mins, setup_minutes,
        requested_start, requested_end, original_request_at,
        crop_type, notes, created_by_user_id, created_at, updated_at
      )
      VALUES (
        ${childBookingId}::uuid, ${childBookingCode}, 'FOLLOW_UP'::"BookingType", 'PENDING'::"BookingStatus",
        ${source.farmerId}::uuid, ${source.fieldId}::uuid, ${strawSvc.id}::uuid,
        ${acres}::numeric, ${durMins}::int, ${strawSvc.defaultSetupMinutes || 15}::int,
        ${desiredStart}, ${desiredEnd}, NOW(),
        ${source.cropType || 'Wheat'}, ${reason}, ${user?.id || null}, NOW(), NOW()
      )
    `;

    const qMax = await tx.$queryRaw`SELECT COALESCE(MAX(queue_position), 0)::int AS "maxPos" FROM "booking_queue"`;
    await tx.$executeRaw`
      INSERT INTO "booking_queue" (
        id, booking_id, original_request_at, queue_position, priority_score, status, waitlist_reason, created_at, updated_at
      )
      VALUES (
        ${crypto.randomUUID()}::uuid, ${childBookingId}::uuid, NOW(),
        ${Number(qMax[0]?.maxPos || 0) + 1}::int, 0, 'QUEUED'::"QueueStatus",
        ${linkStatus === 'PENDING_RATE' ? reason : null}, NOW(), NOW()
      )
    `;

    await tx.$executeRaw`
      INSERT INTO "linked_bookings" (
        id, code, source_booking_id, child_booking_id, link_type,
        actual_harvested_acres, status, reason, created_at, updated_at
      )
      VALUES (
        ${linkId}::uuid, ${linkCode}, ${source.id}::uuid, ${childBookingId}::uuid,
        'STRAW_REAPER_AFTER_HARVEST'::"LinkedBookingType", ${acres}::numeric,
        ${linkStatus}::"LinkedBookingStatus", ${reason}, NOW(), NOW()
      )
    `;

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'STRAW_REAPER_FOLLOWUP',
        channel: 'IN_APP',
        language: 'hi',
        recipientType: 'FARMER',
        recipientId: source.farmerId,
        recipientName: source.farmerName,
        recipientAddress: source.farmerPhone,
        subject: `स्ट्रॉ रीपर फॉलो-अप: ${linkCode}`,
        message: `नमस्ते ${source.farmerName} जी, आपकी हार्वेस्टिंग (${source.code}, ${acres} एकड़) पूर्ण होने के बाद स्ट्रॉ रीपर बुकिंग अनुरोध (${childBookingCode}) स्वतः बना दिया गया है।`,
        triggerModule: 'FLEET_MANAGER',
        sourceEntityType: 'LinkedBooking',
        sourceEntityId: linkId,
      },
    });
  });

  return {
    alreadyExists: false,
    linkedBooking: { id: linkId, code: linkCode, status: linkStatus, childBookingId, childBookingCode, actualHarvestedAcres: acres },
  };
}

export async function completeBookingAndReleaseResources({ bookingId, actualHarvestedAcres = null, user = null, req = null }) {
  const booking = await loadBookingWithContext(bookingId);
  if (!booking) throw Errors.notFound('Booking not found');

  await prisma.$transaction(async (tx) => {
    const activeEqRows = await tx.$queryRaw`
      SELECT DISTINCT resource_id AS id FROM "resource_allocations"
      WHERE booking_id = ${bookingId}::uuid AND resource_type::text = 'EQUIPMENT' AND status::text = 'ACTIVE'
    `;

    // Release ONLY this booking's allocations (future reservations remain intact!)
    await tx.$executeRaw`
      UPDATE "resource_allocations"
      SET status = 'RELEASED'::"resource_allocation_status", updated_at = NOW()
      WHERE booking_id = ${bookingId}::uuid AND status::text = 'ACTIVE'
    `;
    await tx.$executeRaw`
      UPDATE "bookings"
      SET status = 'COMPLETED'::"BookingStatus", actual_completed_at = NOW(), updated_at = NOW()
      WHERE id = ${bookingId}::uuid
    `;
    await tx.$executeRaw`
      UPDATE "booking_queue"
      SET status = 'COMPLETED'::"QueueStatus", updated_at = NOW()
      WHERE booking_id = ${bookingId}::uuid
    `;

    for (const eq of activeEqRows) {
      const nextUpcoming = await tx.$queryRaw`
        SELECT id FROM "resource_allocations"
        WHERE resource_type::text = 'EQUIPMENT' AND resource_id = ${eq.id}::uuid
          AND status::text = 'ACTIVE' AND end_time > NOW()
        LIMIT 1
      `;
      const curRow = await tx.$queryRaw`SELECT "fleet_status" AS "fleetStatus" FROM "equipment" WHERE id = ${eq.id}::uuid`;
      const curStatus = curRow[0]?.fleetStatus || 'AVAILABLE';
      const targetStatus = ['BREAKDOWN', 'MAINTENANCE', 'INACTIVE'].includes(curStatus)
        ? curStatus
        : nextUpcoming.length > 0
        ? 'RESERVED'
        : 'AVAILABLE';
      if (targetStatus !== curStatus) {
        await recordMachineStatusChange(tx, {
          equipmentId: eq.id,
          fromStatus: curStatus,
          toStatus: targetStatus,
          reason: `Released after booking ${booking.code} completion`,
          bookingId,
          user,
        });
      }
    }
  });

  // Automatic Straw Reaper follow-up after Combine Harvester completion
  let strawReaperFollowUp = null;
  if (booking.serviceCode === 'SVC-HARVESTER' || /combine|harvester/i.test(booking.serviceName)) {
    strawReaperFollowUp = await generateStrawReaperFollowUp({
      sourceBookingId: bookingId,
      actualHarvestedAcres: actualHarvestedAcres ?? booking.standardizedAcres,
      user,
      req,
    });
  }

  return { bookingId, status: 'COMPLETED', strawReaperFollowUp };
}

// ============================================================
// 10. DASHBOARD, MACHINES, OPERATORS, CALENDAR & ANALYTICS
// ============================================================

export async function getFleetDashboard() {
  const now = new Date();
  const [machineRows, operatorCountRows, leaveCountRows, bookingStats, allocCount, overdueMaint, openBreakdowns, recentJobs, villageDemand] =
    await Promise.all([
      prisma.$queryRaw`
        SELECT e.id, e."equipmentCode", e.name, e.category::text AS category,
               e.condition::text AS condition, e."fleet_status" AS "fleetStatus",
               e."currentEngineHours"::float AS "currentEngineHours",
               et.code AS "typeCode", et.name AS "typeName"
        FROM "equipment" e
        JOIN "equipment_types" et ON et.id = e."equipmentTypeId"
        WHERE e."isActive" = true AND e.category::text IN ('HEAVY_MACHINE', 'ATTACHMENT')
        ORDER BY e."equipmentCode" ASC
      `,
      prisma.$queryRaw`SELECT COUNT(*)::int AS cnt FROM "operators" WHERE is_active = true`,
      prisma.$queryRaw`
        SELECT COUNT(DISTINCT operator_id)::int AS cnt FROM "operator_leaves"
        WHERE status::text = 'APPROVED' AND start_time <= ${now} AND end_time >= ${now}
      `,
      prisma.$queryRaw`
        SELECT status::text AS status, COUNT(*)::int AS cnt FROM "bookings" GROUP BY status::text
      `,
      prisma.$queryRaw`
        SELECT COUNT(*)::int AS cnt FROM "resource_allocations"
        WHERE status::text = 'ACTIVE' AND allocation_type::text = 'BOOKING' AND end_time > ${now}
      `,
      loadMaintenanceOverdueSet(),
      prisma.breakdownReport.findMany({
        where: { resolvedAt: null },
        include: { equipment: { select: { equipmentCode: true, name: true } } },
        orderBy: { reportedAt: 'desc' },
        take: 10,
      }),
      prisma.job.findMany({
        orderBy: { scheduledStartAt: 'desc' },
        take: 6,
        select: { id: true, jobNumber: true, status: true, rentalServiceName: true, operatorNameSnapshot: true, villageNameSnapshot: true, scheduledStartAt: true },
      }),
      prisma.$queryRaw`
        SELECT v.name AS village, COUNT(*)::int AS bookings
        FROM "bookings" b
        JOIN "fields" fl ON fl.id = b.field_id
        JOIN "villages" v ON v.id = fl.village_id
        WHERE b.status::text <> 'CANCELLED'
        GROUP BY v.name
        ORDER BY bookings DESC
        LIMIT 8
      `,
    ]);

  const counts = { total: machineRows.length, AVAILABLE: 0, RESERVED: 0, IN_TRANSIT: 0, IN_OPERATION: 0, BREAKDOWN: 0, MAINTENANCE: 0, INACTIVE: 0 };
  for (const m of machineRows) {
    if (counts[m.fleetStatus] !== undefined) counts[m.fleetStatus] += 1;
  }

  const bMap = Object.fromEntries(bookingStats.map((r) => [r.status, r.cnt]));
  const totalOps = operatorCountRows[0]?.cnt ?? 0;
  const onLeaveOps = leaveCountRows[0]?.cnt ?? 0;

  return {
    kpis: {
      totalMachines: counts.total,
      availableMachines: counts.AVAILABLE,
      reservedMachines: counts.RESERVED,
      operatingMachines: counts.IN_TRANSIT + counts.IN_OPERATION,
      brokenMachines: counts.BREAKDOWN,
      maintenanceMachines: counts.MAINTENANCE,
      inactiveMachines: counts.INACTIVE,
      totalOperators: totalOps,
      availableOperators: Math.max(0, totalOps - onLeaveOps),
      pendingBookings: bMap.PENDING || 0,
      waitlistedBookings: bMap.WAITLISTED || 0,
      confirmedBookings: bMap.CONFIRMED || 0,
      rescheduleRequired: bMap.RESCHEDULE_REQUIRED || 0,
      upcomingAllocations: allocCount[0]?.cnt ?? 0,
      overdueMaintenanceCount: overdueMaint.size,
      activeBreakdownsCount: openBreakdowns.length,
    },
    machines: machineRows.map((m) => ({
      ...m,
      overdueMaintenance: overdueMaint.has(m.id),
    })),
    openBreakdowns,
    recentJobs,
    villageDemand,
  };
}

export async function listFleetMachines() {
  const [rows, overdueMap] = await Promise.all([
    prisma.$queryRaw`
      SELECT e.id, e."equipmentCode", e.name, e.category::text AS category,
             e.condition::text AS condition, e."fleet_status" AS "fleetStatus",
             e."currentEngineHours"::float AS "currentEngineHours",
             e."maintenanceIntervalHours"::float AS "maintenanceIntervalHours",
             e."current_village_id" AS "currentVillageId",
             et.code AS "typeCode", et.name AS "typeName",
             v.name AS "currentVillageName"
      FROM "equipment" e
      JOIN "equipment_types" et ON et.id = e."equipmentTypeId"
      LEFT JOIN "villages" v ON v.id = e."current_village_id"
      WHERE e."isActive" = true AND e.category::text IN ('HEAVY_MACHINE', 'ATTACHMENT')
      ORDER BY e."equipmentCode" ASC
    `,
    loadMaintenanceOverdueSet(),
  ]);
  return {
    items: rows.map((m) => ({
      ...m,
      overdueMaintenance: overdueMap.has(m.id),
      overdueDetails: overdueMap.get(m.id) || [],
      allowedTransitions: MACHINE_FSM[m.fleetStatus] || [],
    })),
  };
}

export async function getMachineHistory({ equipmentId }) {
  const [statusHistory, allocations] = await Promise.all([
    prisma.$queryRaw`
      SELECT id, from_status AS "fromStatus", to_status AS "toStatus",
             reason, booking_id AS "bookingId", actor_name AS "actorName",
             actor_role AS "actorRole", created_at AS "createdAt"
      FROM "fleet_machine_status_history"
      WHERE equipment_id = ${equipmentId}::uuid
      ORDER BY created_at DESC
      LIMIT 50
    `,
    prisma.$queryRaw`
      SELECT ra.id, ra.allocation_type::text AS "allocationType", ra.start_time AS "startTime",
             ra.end_time AS "endTime", ra.status::text AS status, ra.notes,
             b.code AS "bookingCode"
      FROM "resource_allocations" ra
      LEFT JOIN "bookings" b ON b.id = ra.booking_id
      WHERE ra.resource_type::text = 'EQUIPMENT' AND ra.resource_id = ${equipmentId}::uuid
      ORDER BY ra.start_time DESC
      LIMIT 50
    `,
  ]);
  return { statusHistory, allocations };
}

export async function listFleetOperators() {
  const [ops, skills, shifts, leaves, allocCounts] = await Promise.all([
    prisma.$queryRaw`
      SELECT o.id, o.code, o.external_staff_id AS "externalStaffId", o.full_name AS "fullName",
             o.phone, o.home_village_id AS "homeVillageId", o.working_days AS "workingDays",
             o.is_active AS "isActive", v.name AS "homeVillageName"
      FROM "operators" o
      LEFT JOIN "villages" v ON v.id = o.home_village_id
      ORDER BY o.code ASC
    `,
    prisma.$queryRaw`SELECT operator_id AS "operatorId", resource_kind::text AS "resourceKind" FROM "operator_skills"`,
    prisma.$queryRaw`SELECT operator_id AS "operatorId", shift_name AS "shiftName", start_time AS "startTime", end_time AS "endTime" FROM "operator_shifts" WHERE is_active = true`,
    prisma.$queryRaw`SELECT id, operator_id AS "operatorId", start_time AS "startTime", end_time AS "endTime", reason, status::text AS status FROM "operator_leaves" ORDER BY start_time DESC`,
    prisma.$queryRaw`
      SELECT resource_id AS "operatorId", COUNT(*)::int AS cnt
      FROM "resource_allocations"
      WHERE resource_type::text = 'OPERATOR' AND allocation_type::text = 'BOOKING' AND status::text = 'ACTIVE'
      GROUP BY resource_id
    `,
  ]);
  const cntMap = new Map(allocCounts.map((r) => [r.operatorId, r.cnt]));
  return {
    items: ops.map((o) => ({
      ...o,
      skills: skills.filter((s) => s.operatorId === o.id).map((s) => s.resourceKind),
      shifts: shifts.filter((s) => s.operatorId === o.id),
      leaves: leaves.filter((l) => l.operatorId === o.id),
      activeAssignments: cntMap.get(o.id) || 0,
    })),
  };
}

export async function createOperatorLeave({ data, user, req }) {
  const start = new Date(data.startTime);
  const end = new Date(data.endTime);
  if (end <= start) throw Errors.unprocessable('Leave end time must be after start time.');
  const id = crypto.randomUUID();
  await prisma.$executeRaw`
    INSERT INTO "operator_leaves" (
      id, operator_id, start_time, end_time, reason, status,
      approved_by_user_id, approved_at, created_at, updated_at
    )
    VALUES (
      ${id}::uuid, ${data.operatorId}::uuid, ${start}, ${end}, ${data.reason},
      ${data.approveImmediately ? 'APPROVED' : 'PENDING'}::"LeaveStatus",
      ${data.approveImmediately ? user?.id || null : null},
      ${data.approveImmediately ? new Date() : null}, NOW(), NOW()
    )
  `;
  if (data.approveImmediately) {
    await approveOperatorLeave({ leaveId: id, user, req });
  }
  return { id, status: data.approveImmediately ? 'APPROVED' : 'PENDING' };
}

export async function approveOperatorLeave({ leaveId, user, req }) {
  const rows = await prisma.$queryRaw`
    SELECT id, operator_id AS "operatorId", start_time AS "startTime", end_time AS "endTime", reason
    FROM "operator_leaves" WHERE id = ${leaveId}::uuid LIMIT 1
  `;
  if (!rows.length) throw Errors.notFound('Leave record not found');
  const lv = rows[0];

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "operator_leaves" SET status = 'APPROVED'::"LeaveStatus", approved_by_user_id = ${user?.id || null}, approved_at = NOW(), updated_at = NOW()
      WHERE id = ${leaveId}::uuid
    `;
    const exists = await tx.$queryRaw`SELECT id FROM "resource_allocations" WHERE reference_id = ${leaveId} AND status::text = 'ACTIVE' LIMIT 1`;
    if (!exists.length) {
      await tx.$executeRaw`
        INSERT INTO "resource_allocations" (
          id, resource_type, resource_id, resource_label, resource_kind,
          allocation_type, reference_id, start_time, end_time, status, notes,
          resource_lock_key, created_at, updated_at
        )
        VALUES (
          ${crypto.randomUUID()}::uuid, 'OPERATOR'::"AllocationResourceType",
          ${lv.operatorId}::uuid, 'Operator Approved Leave', 'OPERATOR'::"ResourceKind",
          'LEAVE'::"AllocationType", ${leaveId},
          ${new Date(lv.startTime)}, ${new Date(lv.endTime)},
          'ACTIVE'::"resource_allocation_status", ${lv.reason},
          ${lockKey('OPERATOR', lv.operatorId)}, NOW(), NOW()
        )
      `;
    }
    await recordAuditLog({
      req,
      tx,
      action: 'OPERATOR_LEAVE_APPROVED',
      entityType: 'OperatorLeave',
      entityId: leaveId,
      afterData: lv,
    });
  });
  return { leaveId, status: 'APPROVED' };
}

export async function getFleetCalendar({ view = 'week', from = null, to = null }) {
  const startDate = from ? new Date(from) : new Date(Date.now() - 24 * MS_HOUR);
  const defaultSpanDays = view === 'day' ? 1 : view === 'month' ? 30 : 7;
  const endDate = to ? new Date(to) : new Date(startDate.getTime() + defaultSpanDays * 24 * MS_HOUR);

  const allocations = await prisma.$queryRaw`
    SELECT ra.id, ra.resource_type::text AS "resourceType", ra.resource_id AS "resourceId",
           ra.resource_label AS "resourceLabel", ra.resource_kind::text AS "resourceKind",
           ra.allocation_type::text AS "allocationType", ra.booking_id AS "bookingId",
           ra.start_time AS "startTime", ra.end_time AS "endTime",
           ra.status::text AS status, ra.notes,
           b.code AS "bookingCode", f.full_name AS "farmerName", v.name AS "villageName"
    FROM "resource_allocations" ra
    LEFT JOIN "bookings" b ON b.id = ra.booking_id
    LEFT JOIN "farmers" f ON f.id = b.farmer_id
    LEFT JOIN "fields" fl ON fl.id = b.field_id
    LEFT JOIN "villages" v ON v.id = fl.village_id
    WHERE ra.status::text = 'ACTIVE'
      AND ra.start_time < ${endDate}
      AND ra.end_time > ${startDate}
    ORDER BY ra.start_time ASC
  `;
  return { view, from: startDate, to: endDate, allocations };
}

export async function listTravelTimes() {
  const items = await prisma.$queryRaw`
    SELECT tt.id, tt.origin_village_id AS "originVillageId", tt.destination_village_id AS "destinationVillageId",
           tt.duration_minutes AS "durationMinutes", tt.distance_km::float AS "distanceKm",
           tt.is_confirmed AS "isConfirmed", tt.notes,
           v1.name AS "originVillageName", v2.name AS "destinationVillageName"
    FROM "village_travel_times" tt
    JOIN "villages" v1 ON v1.id = tt.origin_village_id
    JOIN "villages" v2 ON v2.id = tt.destination_village_id
    ORDER BY v1.name ASC, v2.name ASC
  `;
  return { items };
}

export async function upsertTravelTime({ data }) {
  const id = crypto.randomUUID();
  await prisma.$executeRaw`
    INSERT INTO "village_travel_times" (
      id, origin_village_id, destination_village_id, duration_minutes, distance_km, is_confirmed, notes, created_at, updated_at
    ) VALUES (
      ${id}::uuid, ${data.originVillageId}::uuid, ${data.destinationVillageId}::uuid,
      ${data.durationMinutes}::int, ${data.distanceKm ?? null}::numeric, ${data.isConfirmed}, ${data.notes || null}, NOW(), NOW()
    )
    ON CONFLICT (origin_village_id, destination_village_id)
    DO UPDATE SET duration_minutes = EXCLUDED.duration_minutes,
                  distance_km = EXCLUDED.distance_km,
                  is_confirmed = EXCLUDED.is_confirmed,
                  notes = EXCLUDED.notes,
                  updated_at = NOW()
  `;
  if (data.bidirectional && data.originVillageId !== data.destinationVillageId) {
    await prisma.$executeRaw`
      INSERT INTO "village_travel_times" (
        id, origin_village_id, destination_village_id, duration_minutes, distance_km, is_confirmed, notes, created_at, updated_at
      ) VALUES (
        ${crypto.randomUUID()}::uuid, ${data.destinationVillageId}::uuid, ${data.originVillageId}::uuid,
        ${data.durationMinutes}::int, ${data.distanceKm ?? null}::numeric, ${data.isConfirmed}, ${data.notes || null}, NOW(), NOW()
      )
      ON CONFLICT (origin_village_id, destination_village_id)
      DO UPDATE SET duration_minutes = EXCLUDED.duration_minutes,
                    distance_km = EXCLUDED.distance_km,
                    is_confirmed = EXCLUDED.is_confirmed,
                    notes = EXCLUDED.notes,
                    updated_at = NOW()
    `;
  }
  return { saved: true };
}

export async function getFleetWeatherRecords() {
  const items = await prisma.$queryRaw`
    SELECT w.id, w.code, w.village_id AS "villageId", w.recorded_date AS "recordedDate",
           w.rainfall_mm::float AS "rainfallMm", w.threshold_mm::float AS "thresholdMm",
           w.crop_type AS "cropType", w.condition, w.impact_level::text AS "impactLevel",
           w.affected_from AS "affectedFrom", w.affected_to AS "affectedTo", w.notes,
           v.name AS "villageName"
    FROM "weather_records" w
    JOIN "villages" v ON v.id = w.village_id
    ORDER BY w.recorded_date DESC
    LIMIT 50
  `;
  return { items };
}

export async function listFleetBookings() {
  const items = await prisma.$queryRaw`
    SELECT b.id, b.code, b.booking_type::text AS "bookingType", b.status::text AS status,
           b.requested_start AS "requestedStart", b.requested_end AS "requestedEnd",
           b.estimated_quantity::float AS "estimatedQuantity",
           b.estimated_duration_mins AS "estimatedDurationMins",
           b.travel_before_minutes AS "travelBeforeMinutes",
           b.allocation_summary AS "allocationSummary",
           f.full_name AS "farmerName", f.phone AS "farmerPhone",
           fl.name AS "fieldName", v.name AS "villageName",
           rs.name AS "serviceName", rs.code AS "serviceCode",
           bq.queue_position AS "queuePosition", bq.priority_score AS "priorityScore",
           brs.applied_rate::float AS "appliedRate"
    FROM "bookings" b
    JOIN "farmers" f ON f.id = b.farmer_id
    JOIN "fields" fl ON fl.id = b.field_id
    JOIN "villages" v ON v.id = fl.village_id
    JOIN "rental_services" rs ON rs.id = b.service_id
    LEFT JOIN "booking_queue" bq ON bq.booking_id = b.id
    LEFT JOIN "booking_rate_snapshots" brs ON brs.booking_id = b.id
    ORDER BY b.original_request_at ASC
    LIMIT 100
  `;
  return { items };
}

export async function listFleetStrawReaperFollowUps() {
  const items = await prisma.$queryRaw`
    SELECT lb.id, lb.code, lb.source_booking_id AS "sourceBookingId",
           lb.child_booking_id AS "childBookingId", lb.actual_harvested_acres::float AS "actualHarvestedAcres",
           lb.status::text AS status, lb.reason, lb.created_at AS "createdAt",
           sb.code AS "sourceBookingCode", cb.code AS "childBookingCode", cb.status::text AS "childBookingStatus",
           f.full_name AS "farmerName", fl.name AS "fieldName", v.name AS "villageName"
    FROM "linked_bookings" lb
    JOIN "bookings" sb ON sb.id = lb.source_booking_id
    JOIN "farmers" f ON f.id = sb.farmer_id
    JOIN "fields" fl ON fl.id = sb.field_id
    JOIN "villages" v ON v.id = fl.village_id
    LEFT JOIN "bookings" cb ON cb.id = lb.child_booking_id
    ORDER BY lb.created_at DESC
  `;
  return { items };
}

export async function getFleetAnalytics() {
  const [machineAlloc, opWorkload, villageDemand, decisionStats, waitStats, downtimeStats, jobHistory] = await Promise.all([
    prisma.$queryRaw`
      SELECT e."equipmentCode", e.name, e."currentEngineHours"::float AS "engineHours",
             COALESCE(SUM(CASE WHEN ra.allocation_type::text = 'BOOKING' THEN EXTRACT(EPOCH FROM (ra.end_time - ra.start_time))/3600 ELSE 0 END), 0)::float AS "bookedHours",
             COALESCE(SUM(CASE WHEN ra.allocation_type::text IN ('BREAKDOWN','MAINTENANCE') THEN EXTRACT(EPOCH FROM (ra.end_time - ra.start_time))/3600 ELSE 0 END), 0)::float AS "downtimeHours"
      FROM "equipment" e
      LEFT JOIN "resource_allocations" ra ON ra.resource_type::text = 'EQUIPMENT' AND ra.resource_id = e.id
      WHERE e."isActive" = true AND e.category::text IN ('HEAVY_MACHINE', 'ATTACHMENT')
      GROUP BY e.id, e."equipmentCode", e.name, e."currentEngineHours"
      ORDER BY e."equipmentCode" ASC
    `,
    prisma.$queryRaw`
      SELECT o.code, o.full_name AS name,
             COUNT(ra.id)::int AS "assignmentCount",
             COALESCE(SUM(EXTRACT(EPOCH FROM (ra.end_time - ra.start_time))/3600), 0)::float AS "scheduledHours"
      FROM "operators" o
      LEFT JOIN "resource_allocations" ra ON ra.resource_type::text = 'OPERATOR' AND ra.resource_id = o.id AND ra.allocation_type::text = 'BOOKING'
      GROUP BY o.id, o.code, o.full_name
      ORDER BY "scheduledHours" DESC
    `,
    prisma.$queryRaw`
      SELECT v.name AS village, COUNT(*)::int AS bookings
      FROM "bookings" b
      JOIN "fields" fl ON fl.id = b.field_id
      JOIN "villages" v ON v.id = fl.village_id
      WHERE b.status::text <> 'CANCELLED'
      GROUP BY v.name
      ORDER BY bookings DESC
      LIMIT 10
    `,
    prisma.$queryRaw`
      SELECT decision_type AS type, COUNT(*)::int AS cnt FROM "scheduling_decisions" GROUP BY decision_type
    `,
    prisma.$queryRaw`
      SELECT COALESCE(AVG(EXTRACT(EPOCH FROM (ra.created_at - b.original_request_at))/3600), 0)::float AS "avgWaitHours"
      FROM "bookings" b
      JOIN "resource_allocations" ra ON ra.booking_id = b.id AND ra.allocation_type::text = 'BOOKING'
    `,
    prisma.$queryRaw`
      SELECT e."equipmentCode", COUNT(br.id)::int AS breakdowns
      FROM "breakdown_reports" br
      JOIN "equipment" e ON e.id = br."equipmentId"
      GROUP BY e."equipmentCode"
      ORDER BY breakdowns DESC
    `,
    prisma.job.findMany({
      orderBy: { scheduledStartAt: 'desc' },
      take: 25,
      include: { resources: { select: { equipmentCodeSnapshot: true, resourceRole: true } } },
    }),
  ]);

  const dMap = Object.fromEntries(decisionStats.map((r) => [r.type, r.cnt]));
  const totalDec = (dMap.ALLOCATED || 0) + (dMap.WAITLISTED || 0);
  const allocationEfficiencyPct = totalDec > 0 ? Number((((dMap.ALLOCATED || 0) / totalDec) * 100).toFixed(1)) : 0;

  return {
    machineUtilization: machineAlloc.map((m) => {
      const availWindowHrs = 160; // 20 active days × 8 hrs/day baseline
      const utilPct = Math.min(100, Number(((m.bookedHours / availWindowHrs) * 100).toFixed(1)));
      const idleHours = Math.max(0, Number((availWindowHrs - m.bookedHours - m.downtimeHours).toFixed(1)));
      return { ...m, bookedHours: Number(m.bookedHours.toFixed(1)), downtimeHours: Number(m.downtimeHours.toFixed(1)), idleHours, utilizationPct: utilPct };
    }),
    operatorWorkload: opWorkload.map((o) => ({ ...o, scheduledHours: Number(o.scheduledHours.toFixed(1)) })),
    villageDemand,
    downtimeByMachine: downtimeStats,
    avgWaitingHours: Number((waitStats[0]?.avgWaitHours || 0).toFixed(1)),
    allocationEfficiencyPct,
    decisionCounts: dMap,
    jobHistory: jobHistory.map((j) => ({
      id: j.id,
      jobNumber: j.jobNumber,
      serviceName: j.rentalServiceName,
      operatorName: j.operatorNameSnapshot,
      villageName: j.villageNameSnapshot,
      status: j.status,
      machines: j.resources.filter((r) => r.equipmentCodeSnapshot).map((r) => r.equipmentCodeSnapshot),
      scheduledStartAt: j.scheduledStartAt,
    })),
  };
}
