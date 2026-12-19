/**
 * Smart Multi-Resource Scheduling Engine — Owner: Udit
 *
 * Enforces:
 * - Simultaneous validation of all required machines, attachments & qualified operators
 * - Half-open intervals [start, end): existingStart < requestedEnd AND existingEnd > requestedStart
 * - Travel buffers (before & after) + setup time
 * - Operator skills, shifts (Asia/Kolkata), working days, and approved leave
 * - Equipment status, maintenance and breakdown blocks
 * - Deterministic lock ordering + PostgreSQL pg_advisory_xact_lock + btree_gist EXCLUDE constraint
 */
import crypto from 'node:crypto';
import { prisma } from '../../../config/prisma.js';
import { env } from '../../../config/env.js';
import { travelService } from './travel.service.js';

function toIstComponents(date) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: env.timezone || 'Asia/Kolkata',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(date).map((p) => [p.type, p.value]));
  const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    dayOfWeek: dayMap[parts.weekday] ?? 1,
    hhmm: `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}`,
    minutes: (parts.hour === '24' ? 0 : Number(parts.hour)) * 60 + Number(parts.minute),
  };
}

function parseHhmm(hhmm) {
  const [h, m] = String(hhmm).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function isOperatorWithinShift(operator, start, end) {
  const istStart = toIstComponents(start);
  const istEnd = toIstComponents(end);

  if (!operator.workingDays.includes(istStart.dayOfWeek)) {
    return { ok: false, reason: 'Outside operator working days' };
  }

  const activeShifts = (operator.shifts || []).filter(
    (s) => s.isActive && (s.dayOfWeek === null || s.dayOfWeek === istStart.dayOfWeek)
  );
  if (activeShifts.length === 0) return { ok: true }; // No shift restriction configured

  const startMins = istStart.minutes;
  const endMins = istEnd.dayOfWeek === istStart.dayOfWeek ? istEnd.minutes : 24 * 60;

  const fitsShift = activeShifts.some((s) => {
    const sStart = parseHhmm(s.startTime);
    const sEnd = parseHhmm(s.endTime);
    return startMins >= sStart && endMins <= sEnd;
  });

  if (!fitsShift) {
    return { ok: false, reason: 'Requested time falls outside operator shift hours' };
  }
  return { ok: true };
}

function hasEquipmentConflictInList(allocations, equipmentId, winStart, winEnd) {
  return allocations.some(
    (a) =>
      a.resourceType === 'EQUIPMENT' &&
      a.resourceId === equipmentId &&
      a.status === 'ACTIVE' &&
      a.startTime < winEnd &&
      a.endTime > winStart
  );
}

function hasOperatorConflictInList(allocations, operatorId, winStart, winEnd) {
  return allocations.some(
    (a) =>
      a.resourceType === 'OPERATOR' &&
      a.resourceId === operatorId &&
      a.status === 'ACTIVE' &&
      a.startTime < winEnd &&
      a.endTime > winStart
  );
}

export function deterministicLockHash(resourceType, resourceId) {
  const key = `${resourceType}:${resourceId}`;
  const hex = crypto.createHash('sha256').update(key).digest('hex').slice(0, 15);
  return BigInt(`0x${hex}`);
}

export const schedulingService = {
  /**
   * Checks resource availability WITHOUT reserving. Returns chosen resources
   * OR conflict reasons + travel breakdown.
   */
  async findFeasibleResources(
    {
      service,
      field,
      requestedStart,
      requestedEnd,
      preferredEquipmentIds = null,
      preferredOperatorId = null,
      excludeBookingId = null,
      setupMinutes = null,
    },
    client = prisma
  ) {
    const start = new Date(requestedStart);
    const end = new Date(requestedEnd);
    const setupMins = setupMinutes ?? service.defaultSetupMinutes ?? env.defaultSetupMinutes;

    // Fetch existing active allocations overlapping a wider cushion (±3 hours for travel checks)
    const cushionMs = 3 * 60 * 60 * 1000;
    const rawAllocations = await client.resourceAllocation.findMany({
      where: {
        status: 'ACTIVE',
        startTime: { lt: new Date(end.getTime() + cushionMs) },
        endTime: { gt: new Date(start.getTime() - cushionMs) },
        ...(excludeBookingId ? { OR: [{ bookingId: null }, { bookingId: { not: excludeBookingId } }] } : {}),
      },
      include: {
        booking: { include: { field: { select: { villageId: true } } } },
      },
    });

    const required = service.requiredResources || [];
    const equipmentNeeds = required.filter((r) => r.resourceKind !== 'OPERATOR');
    const operatorNeed = required.find((r) => r.resourceKind === 'OPERATOR');

    // Load all active equipment + active breakdowns
    const allEquipment = await client.extEquipmentRef.findMany({
      where: { isActive: true },
      include: {
        breakdownEvents: {
          where: { isResolved: false },
        },
      },
      orderBy: [{ code: 'asc' }],
    });

    // Determine conservative village travel buffer based on home village or prior booking village
    const computeTravelForResource = async (homeVillageId, resourceType, resourceId) => {
      // Find closest previous active booking ending before start
      const prevAlloc = rawAllocations
        .filter(
          (a) =>
            a.resourceType === resourceType &&
            a.resourceId === resourceId &&
            a.allocationType === 'BOOKING' &&
            a.endTime <= start
        )
        .sort((a, b) => b.endTime - a.endTime)[0];

      const originVillageId = prevAlloc?.booking?.field?.villageId || homeVillageId || field.villageId;
      const beforeTravel = await travelService.getTravelDuration(originVillageId, field.villageId, client);

      // Find closest next active booking starting after end
      const nextAlloc = rawAllocations
        .filter(
          (a) =>
            a.resourceType === resourceType &&
            a.resourceId === resourceId &&
            a.allocationType === 'BOOKING' &&
            a.startTime >= end
        )
        .sort((a, b) => a.startTime - b.startTime)[0];

      const afterTravel = nextAlloc?.booking?.field?.villageId
        ? await travelService.getTravelDuration(field.villageId, nextAlloc.booking.field.villageId, client)
        : { durationMinutes: 0, isFallback: false, requiresConfirmation: false };

      return {
        beforeMinutes: beforeTravel.durationMinutes,
        afterMinutes: afterTravel.durationMinutes,
        isFallback: beforeTravel.isFallback || afterTravel.isFallback,
        requiresConfirmation: beforeTravel.requiresConfirmation || afterTravel.requiresConfirmation,
      };
    };

    const chosenEquipment = [];
    const conflicts = [];
    let maxTravelBefore = 0;
    let maxTravelAfter = 0;
    let travelUsedFallback = false;

    for (const need of equipmentNeeds) {
      let candidates = allEquipment.filter((eq) => eq.resourceKind === need.resourceKind);
      if (need.compatibilityTag) {
        candidates = candidates.filter((eq) => !eq.compatibilityTag || eq.compatibilityTag === need.compatibilityTag);
      }
      if (preferredEquipmentIds && preferredEquipmentIds.length > 0) {
        const preferred = candidates.filter((c) => preferredEquipmentIds.includes(c.id));
        if (preferred.length > 0) candidates = preferred;
      }

      let foundForKind = 0;
      for (const eq of candidates) {
        if (foundForKind >= need.quantity) break;

        if (eq.status === 'BREAKDOWN' || eq.status === 'RETIRED' || eq.status === 'MAINTENANCE') {
          continue;
        }
        const activeBlock = eq.breakdownEvents.some(
          (b) => b.reportedAt < end && b.blockedUntil > start
        );
        if (activeBlock) continue;

        const travel = await computeTravelForResource(eq.homeVillageId, 'EQUIPMENT', eq.id);
        const effStart = new Date(start.getTime() - (travel.beforeMinutes + setupMins) * 60000);
        const effEnd = new Date(end.getTime() + travel.afterMinutes * 60000);

        if (hasEquipmentConflictInList(rawAllocations, eq.id, effStart, effEnd)) {
          continue;
        }

        chosenEquipment.push({
          equipment: eq,
          travelBeforeMinutes: travel.beforeMinutes,
          travelAfterMinutes: travel.afterMinutes,
          effectiveStart: effStart,
          effectiveEnd: effEnd,
        });
        maxTravelBefore = Math.max(maxTravelBefore, travel.beforeMinutes);
        maxTravelAfter = Math.max(maxTravelAfter, travel.afterMinutes);
        if (travel.isFallback) travelUsedFallback = true;
        foundForKind += 1;
      }

      if (foundForKind < need.quantity) {
        conflicts.push(`No available compatible ${need.resourceKind} (${need.compatibilityTag || 'ANY'}) for this window (including travel & setup buffer).`);
      }
    }

    let chosenOperator = null;
    if (operatorNeed) {
      const requiredSkills = equipmentNeeds.map((n) => n.resourceKind);
      let operators = await client.operator.findMany({
        where: { isActive: true },
        include: {
          skills: true,
          shifts: true,
          leaves: {
            where: {
              status: 'APPROVED',
              startTime: { lt: end },
              endTime: { gt: start },
            },
          },
        },
        orderBy: [{ code: 'asc' }],
      });

      if (preferredOperatorId) {
        const pref = operators.filter((o) => o.id === preferredOperatorId);
        if (pref.length > 0) operators = pref;
      }

      for (const op of operators) {
        const skillSet = new Set(op.skills.map((s) => s.resourceKind));
        const hasAllSkills = requiredSkills.every((kind) => skillSet.has(kind));
        if (!hasAllSkills) continue;

        if (op.leaves && op.leaves.length > 0) continue;

        const shiftCheck = isOperatorWithinShift(op, start, end);
        if (!shiftCheck.ok) continue;

        const travel = await computeTravelForResource(op.homeVillageId, 'OPERATOR', op.id);
        const effStart = new Date(start.getTime() - travel.beforeMinutes * 60000);
        const effEnd = new Date(end.getTime() + travel.afterMinutes * 60000);

        if (hasOperatorConflictInList(rawAllocations, op.id, effStart, effEnd)) continue;

        chosenOperator = {
          operator: op,
          travelBeforeMinutes: travel.beforeMinutes,
          travelAfterMinutes: travel.afterMinutes,
          effectiveStart: effStart,
          effectiveEnd: effEnd,
        };
        maxTravelBefore = Math.max(maxTravelBefore, travel.beforeMinutes);
        maxTravelAfter = Math.max(maxTravelAfter, travel.afterMinutes);
        if (travel.isFallback) travelUsedFallback = true;
        break;
      }

      if (!chosenOperator) {
        conflicts.push('No qualified operator available within shift hours and free of approved leave/conflicting jobs.');
      }
    }

    return {
      available: conflicts.length === 0,
      conflicts,
      chosenEquipment,
      chosenOperator,
      setupMinutes: setupMins,
      travelBeforeMinutes: maxTravelBefore,
      travelAfterMinutes: maxTravelAfter,
      travelUsedFallback,
      requestedStart: start,
      requestedEnd: end,
    };
  },

  /**
   * Suggest up to `maxSlots` feasible alternative windows stepping forward from `requestedStart`.
   */
  async suggestAlternativeSlots(
    { service, field, requestedStart, durationMinutes, maxSlots = 4, excludeBookingId = null },
    client = prisma
  ) {
    const slots = [];
    const baseStart = new Date(requestedStart);
    const stepMs = 60 * 60 * 1000; // Check every 1 hour for the next 72 hours
    const durationMs = Math.max(30, durationMinutes) * 60000;

    for (let i = 1; i <= 72 && slots.length < maxSlots; i++) {
      const candStart = new Date(baseStart.getTime() + i * stepMs);
      const candEnd = new Date(candStart.getTime() + durationMs);
      const ist = toIstComponents(candStart);
      if (ist.minutes < 6 * 60 || ist.minutes > 19 * 60) continue; // Keep daytime IST suggestions

      const check = await this.findFeasibleResources(
        { service, field, requestedStart: candStart, requestedEnd: candEnd, excludeBookingId },
        client
      );
      if (check.available) {
        slots.push({
          start: candStart.toISOString(),
          end: candEnd.toISOString(),
          equipmentCodes: check.chosenEquipment.map((e) => e.equipment.code),
          operatorCode: check.chosenOperator?.operator.code || null,
          travelBeforeMinutes: check.travelBeforeMinutes,
        });
      }
    }
    return slots;
  },

  /**
   * Acquire deterministic PostgreSQL transaction-scoped advisory locks
   * in sorted (resourceType, resourceId) order to eliminate deadlocks.
   */
  async lockResourcesDeterministically(tx, resourceList) {
    const sorted = [...resourceList].sort((a, b) => {
      const ka = `${a.resourceType}:${a.resourceId}`;
      const kb = `${b.resourceType}:${b.resourceId}`;
      return ka.localeCompare(kb);
    });

    for (const r of sorted) {
      const hash = deterministicLockHash(r.resourceType, r.resourceId);
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock($1::bigint)`, hash.toString());
    }
  },
};

