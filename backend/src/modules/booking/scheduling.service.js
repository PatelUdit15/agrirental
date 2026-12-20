import {
  getBookingPool,
  roundNum,
  uuid,
  newCode,
  writeBookingAudit,
  emitBookingNotification,
  recordStatusHistory,
  buildHindiBookingMessage,
  formatIstDateTime,
} from './booking.db.js';
import { estimateTravel } from './geoAndUnits.service.js';
import { evaluateWeatherEligibility, estimateFuelReadiness, getEquipmentFuelConfig } from './weatherAndFuel.service.js';
import { resolveApplicableRate } from './bookingCore.service.js';
import { evaluateEquipmentCompatibility } from './compatibility.service.js';
import { fetchHourlyOpenMeteoForecast, evaluateHourlyBookingWindow } from './weatherForecast.service.js';
import { calculateRoadRoute } from './routing.service.js';
import { sendFarmerBookingConfirmedAlert } from '../whatsapp-bot/whatsapp.notify.js';
import { Errors } from '../../shared/AppError.js';

const TYPE_MAP_BY_KIND = {
  TRACTOR: 'TRACTOR',
  ROTAVATOR: 'ROTAVATOR',
  SEED_DRILL: 'SEED_DRILL',
  COMBINE_HARVESTER: 'COMBINE_HARVESTER',
  STRAW_REAPER: 'STRAW_REAPER',
  SMALL_TOOL: null,
};

// Default configurable scoring weights (soft constraints never override hard constraints)
export const SCORING_WEIGHTS = Object.freeze({
  travelPenaltyPerKm: 2.0,
  fuelPenaltyPerL: 0.4,
  workloadPenaltyPerJob: 8.0,
  maintenanceSoonPenalty: 12.0,
  refuelRequiredPenalty: 25.0,
  insufficientFuelPenalty: 60.0,
  sameVillageBonus: 15.0,
});
const DEFAULT_WEIGHTS = SCORING_WEIGHTS;

/**
 * Checks whether a half-open [startA, endA) overlaps [startB, endB).
 */
function humanizeFuelBadge(status) {
  if (status === 'READY') return 'Fuel Ready';
  if (status === 'REFUEL_REQUIRED') return 'Refill Required';
  if (status === 'INSUFFICIENT_FUEL') return 'Fuel Shortage';
  return 'Available';
}

function intervalsOverlap(startA, endA, startB, endB) {
  return startA < endB && endA > startB;
}

/**
 * Evaluates a single equipment unit's maintenance & breakdown eligibility for a proposed duration.
 */
async function evaluateMaintenanceEligibility(client, equipmentId, proposedHours = 0) {
  const eqRes = await client.query(
    `SELECT id, "equipmentCode", name, condition::text AS condition, "currentEngineHours", "lastServiceEngineHours", "maintenanceIntervalHours"
     FROM equipment WHERE id = $1::uuid`,
    [equipmentId]
  );
  const schedRes = await client.query(
    `SELECT id, title, "nextDueHours", status::text AS status, "upcomingThreshold"
     FROM maintenance_schedules WHERE "equipmentId" = $1::uuid AND "isActive" = true`,
    [equipmentId]
  );
  const brkRes = await client.query(
    `SELECT id, "breakdownCode", severity::text AS severity, description
     FROM breakdown_reports WHERE "equipmentId" = $1::uuid AND "resolvedAt" IS NULL LIMIT 1`,
    [equipmentId]
  );
  const eq = eqRes.rows[0];
  if (!eq) return { eligible: false, status: 'NOT_FOUND', reason: 'Equipment not found' };
  if (eq.condition === 'RETIRED') return { eligible: false, status: 'RETIRED', reason: `${eq.equipmentCode} is retired.` };
  if (eq.condition === 'BREAKDOWN' || brkRes.rows.length > 0) {
    return { eligible: false, status: 'BREAKDOWN', reason: `${eq.equipmentCode} has an active breakdown (${brkRes.rows[0]?.breakdownCode || eq.condition}).` };
  }
  if (eq.condition === 'UNDER_MAINTENANCE') {
    return { eligible: false, status: 'UNDER_MAINTENANCE', reason: `${eq.equipmentCode} is currently under maintenance.` };
  }

  const currentHrs = Number(eq.currentEngineHours || 0);
  const projectedHrs = currentHrs + Number(proposedHours || 0);
  for (const s of schedRes.rows) {
    const nextDue = Number(s.nextDueHours || 0);
    if (nextDue > 0 && currentHrs >= nextDue) {
      return {
        eligible: false,
        status: 'MAINTENANCE_OVERDUE',
        reason: `${eq.equipmentCode} maintenance overdue by ${roundNum(currentHrs - nextDue, 1)} engine hrs (${s.title}).`,
      };
    }
    if (nextDue > 0 && projectedHrs > nextDue) {
      return {
        eligible: true,
        warning: true,
        status: 'MAINTENANCE_DUE_SOON',
        reason: `${eq.equipmentCode} will cross next service threshold (${nextDue} hrs) during this job.`,
      };
    }
  }
  return { eligible: true, warning: false, status: 'OK', currentEngineHours: currentHrs };
}

/**
 * Finds the previous and next ACTIVE resource_allocations around [reqStart, reqEnd) and validates
 * BOTH directions (prev → proposed AND proposed → next) including travel & mandatory buffers.
 */
async function evaluateResourceTimeAndTravel(client, {
  resourceType,
  resourceId,
  reqStart,
  reqEnd,
  destVillageId,
  destCoords,
  homeVillageId,
  effectiveTravelKmph = 20,
  prepMinutes = 10,
  safetyBufferMinutes = 15,
  refuelMinutes = 0,
}) {
  const { rows: allocs } = await client.query(
    `SELECT ra.id, ra.booking_id, ra.allocation_type::text AS allocation_type, ra.start_time, ra.end_time, ra.reference_id,
            fld.village_id AS field_village_id, fld.latitude AS field_lat, fld.longitude AS field_lng, v.name AS village_name
     FROM resource_allocations ra
     LEFT JOIN bookings b ON b.id = ra.booking_id
     LEFT JOIN fields fld ON fld.id = b.field_id
     LEFT JOIN villages v ON v.id = fld.village_id
     WHERE ra.resource_type = $1::"AllocationResourceType"
       AND ra.resource_id = $2::uuid
       AND ra.status = 'ACTIVE'
       AND ra.end_time > $3::timestamptz - INTERVAL '24 hours'
       AND ra.start_time < $4::timestamptz + INTERVAL '24 hours'
     ORDER BY ra.start_time ASC`,
    [resourceType, resourceId, reqStart.toISOString(), reqEnd.toISOString()]
  );

  // 1. Direct overlap check (hard constraint)
  for (const a of allocs) {
    const aStart = new Date(a.start_time);
    const aEnd = new Date(a.end_time);
    if (intervalsOverlap(aStart, aEnd, reqStart, reqEnd)) {
      return {
        feasible: false,
        reason: `Direct time overlap with ${a.allocation_type} (${a.reference_id || 'active allocation'}) from ${formatIstDateTime(aStart)} to ${formatIstDateTime(aEnd)}.`,
        conflict: a,
      };
    }
  }

  // 2. Previous allocation check (prev → proposed)
  const prev = [...allocs].reverse().find((a) => new Date(a.end_time) <= reqStart);
  const prevOriginVillageId = prev?.field_village_id || homeVillageId || null;
  const prevOriginCoords = prev?.field_lat != null ? { latitude: prev.field_lat, longitude: prev.field_lng } : null;

  const travelBefore = await estimateTravel({
    originVillageId: prevOriginVillageId,
    destinationVillageId: destVillageId,
    originCoords: prevOriginCoords,
    destinationCoords: destCoords,
    effectiveTravelKmph,
    prepMinutes,
    safetyBufferMinutes,
    refuelMinutes,
  }, client);

  if (prev) {
    const prevEnd = new Date(prev.end_time);
    const earliestValidStart = new Date(prevEnd.getTime() + travelBefore.requiredGapMinutes * 60 * 1000);
    if (reqStart < earliestValidStart) {
      return {
        feasible: false,
        reason: `Insufficient travel/buffer gap from previous job in ${prev.village_name || 'previous site'} (ends ${formatIstDateTime(prevEnd)}). Needs ${travelBefore.requiredGapMinutes} min (${travelBefore.travelMinutes}m travel + ${travelBefore.prepMinutes}m prep + ${travelBefore.safetyBufferMinutes}m buffer${refuelMinutes ? ` + ${refuelMinutes}m refuel` : ''}). Earliest valid start: ${formatIstDateTime(earliestValidStart)}.`,
        earliestValidStart: earliestValidStart.toISOString(),
        travelBefore,
        previousJob: prev,
      };
    }
  }

  // 3. Next allocation check (proposed → next)
  const next = allocs.find((a) => new Date(a.start_time) >= reqEnd);
  let travelAfter = null;
  if (next) {
    const nextStart = new Date(next.start_time);
    travelAfter = await estimateTravel({
      originVillageId: destVillageId,
      destinationVillageId: next.field_village_id || homeVillageId || null,
      originCoords: destCoords,
      destinationCoords: next.field_lat != null ? { latitude: next.field_lat, longitude: next.field_lng } : null,
      effectiveTravelKmph,
      prepMinutes,
      safetyBufferMinutes,
    }, client);
    const latestValidEnd = new Date(nextStart.getTime() - travelAfter.requiredGapMinutes * 60 * 1000);
    if (reqEnd > latestValidEnd) {
      return {
        feasible: false,
        reason: `Insufficient travel/buffer gap before next job in ${next.village_name || 'next site'} (starts ${formatIstDateTime(nextStart)}). Needs ${travelAfter.requiredGapMinutes} min gap; proposed end must be on or before ${formatIstDateTime(latestValidEnd)}.`,
        latestValidEnd: latestValidEnd.toISOString(),
        travelBefore,
        travelAfter,
        nextJob: next,
      };
    }
  }

  return {
    feasible: true,
    travelBefore,
    travelAfter,
    previousJob: prev || null,
    nextJob: next || null,
  };
}

/**
 * Deterministic, explainable multi-resource scheduling recommender.
 * Returns ranked feasible combinations + clear blocking reasons if none exist!
 */
export async function recommendAllocations({
  serviceId,
  fieldId = null,
  villageId = null,
  cropType = null,
  estimatedQuantity = 1,
  requestedStart,
  requestedEnd = null,
  includeLiveWeather = false,
  weights = DEFAULT_WEIGHTS,
  _skipAlternatives = false,
}) {
  const pool = getBookingPool();
  const client = await pool.connect();

  try {
    const svcRes = await client.query(`SELECT * FROM rental_services WHERE id = $1::uuid`, [serviceId]);
    if (!svcRes.rows.length) throw Errors.notFound('Rental service not found');
    const svc = svcRes.rows[0];
    const standardRate = svc.standard_rate != null ? Number(svc.standard_rate) : null;

    const reqRes = await client.query(
      `SELECT resource_kind::text AS resource_kind, quantity, is_mandatory, compatibility_tag
       FROM service_resources WHERE service_id = $1::uuid`,
      [serviceId]
    );
    const requiredKinds = reqRes.rows.filter((r) => r.is_mandatory).map((r) => r.resource_kind);

    let field = null;
    if (fieldId) {
      const fRes = await client.query(
        `SELECT fld.*, v.name AS village_name, v.latitude AS village_lat, v.longitude AS village_lng
         FROM fields fld LEFT JOIN villages v ON v.id = fld.village_id WHERE fld.id = $1::uuid`,
        [fieldId]
      );
      field = fRes.rows[0] || null;
    }
    const destVillageId = field?.village_id || villageId || null;
    const destCoords = field?.entrance_lat != null && field?.entrance_lng != null
      ? { latitude: Number(field.entrance_lat), longitude: Number(field.entrance_lng), source: 'FIELD_ENTRANCE' }
      : field?.latitude != null
      ? { latitude: Number(field.latitude), longitude: Number(field.longitude), source: 'FIELD_COORDS' }
      : field?.village_lat != null
      ? { latitude: Number(field.village_lat), longitude: Number(field.village_lng), source: 'VILLAGE_CENTER' }
      : null;

    // Duration estimation (separate productive duration from travel/prep)
    const qty = Number(estimatedQuantity || field?.standardized_acres || 1);
    let productiveHours;
    if (svc.billing_unit === 'PER_HOUR') {
      productiveHours = Math.max(0.5, qty);
    } else if (svc.billing_unit === 'PER_DAY') {
      productiveHours = Math.max(1, qty) * 24;
    } else {
      const prodRate = Math.max(0.25, Number(svc.productivity_per_hour || 1.25));
      productiveHours = roundNum(qty / prodRate, 2);
    }
    const durationMins = svc.billing_unit === 'PER_DAY'
      ? Math.max(1, qty) * 24 * 60
      : Math.max(30, Math.ceil(productiveHours * 60));
    const prepMinutes = Number(svc.default_setup_minutes || 15);
    const reqStart = new Date(requestedStart);
    const reqEnd = requestedEnd ? new Date(requestedEnd) : new Date(reqStart.getTime() + durationMins * 60 * 1000);

    // 1. Weather eligibility check (DB rules + optional cached Open-Meteo hourly window)
    const weather = await evaluateWeatherEligibility({
      villageId: destVillageId,
      cropType: cropType || field?.crop_type,
      serviceCode: svc.code,
      targetDate: reqStart.toISOString(),
      fetchLive: includeLiveWeather,
    }, client);

    let hourlyWeather = null;
    if (includeLiveWeather && destCoords) {
      const forecast = await fetchHourlyOpenMeteoForecast({
        latitude: destCoords.latitude,
        longitude: destCoords.longitude,
        forecastDays: 7,
      });
      hourlyWeather = evaluateHourlyBookingWindow({
        forecast,
        start: reqStart.toISOString(),
        end: reqEnd.toISOString(),
        serviceCode: svc.code,
      });
      if (hourlyWeather.decision === 'WEATHER_BLOCKED' && weather.decision !== 'WEATHER_BLOCKED') {
        weather.decision = 'WEATHER_BLOCKED';
        weather.eligible = false;
        weather.reasons.push(...hourlyWeather.reasons.slice(0, 3));
      } else if (hourlyWeather.decision === 'CAUTION' && weather.decision === 'SUITABLE') {
        weather.decision = 'CAUTION';
        weather.reasons.push(...hourlyWeather.reasons.slice(0, 2));
      }
    }

    const blockingReasons = [];
    if (weather.decision === 'WEATHER_BLOCKED') {
      blockingReasons.push(...weather.reasons);
    }

    // Check which resource kinds are needed (with fallback for custom services without service_resources rows)
    const hasConfiguredResources = requiredKinds.length > 0;
    const needsOperator = hasConfiguredResources
      ? (requiredKinds.includes('OPERATOR') && svc.includes_operator)
      : Boolean(svc.includes_operator);
    const isSmallTool = svc.code === 'SVC-SMALL-TOOL' || requiredKinds.includes('SMALL_TOOL');

    // Separate primary machine kind vs attachment kind
    let primaryKind = null;
    let attachmentKind = null;
    if (isSmallTool) {
      primaryKind = 'SMALL_TOOL';
    } else if (requiredKinds.includes('COMBINE_HARVESTER')) {
      primaryKind = 'COMBINE_HARVESTER';
    } else if (requiredKinds.includes('TRACTOR')) {
      primaryKind = 'TRACTOR';
      attachmentKind = requiredKinds.find((k) => ['ROTAVATOR', 'SEED_DRILL', 'STRAW_REAPER'].includes(k)) || null;
    }

    // 2. Load candidate primary machines
    let primaryCandidates = [];
    if (isSmallTool) {
      const tRes = await client.query(
        `SELECT e.id, e."equipmentCode", e.name, e.condition::text AS condition, e."equipmentTypeId",
                et.code AS type_code, fc.home_village_id,
                EXISTS (
                  SELECT 1 FROM tool_rentals tr
                  WHERE tr."equipmentId" = e.id AND tr.status IN ('CHECKED_OUT', 'OVERDUE')
                ) AS currently_checked_out,
                EXISTS (
                  SELECT 1 FROM tool_rentals tr
                  WHERE tr."equipmentId" = e.id AND (tr.status = 'OVERDUE' OR (tr.status = 'CHECKED_OUT' AND tr."expectedReturnAt" < $1::timestamptz))
                ) AS overdue_conflict
         FROM equipment e
         LEFT JOIN equipment_types et ON et.id = e."equipmentTypeId"
         LEFT JOIN equipment_fuel_configs fc ON fc.equipment_id = e.id
         WHERE e."isActive" = true AND e.category = 'PORTABLE_TOOL'
         ORDER BY (CASE WHEN e."equipmentCode" ~ '^(EQ|TL)-' THEN 0 ELSE 1 END), e."equipmentCode" ASC`,
        [reqStart.toISOString()]
      );
      primaryCandidates = tRes.rows;
    } else if (primaryKind) {
      const typeCode = TYPE_MAP_BY_KIND[primaryKind];
      const mRes = await client.query(
        `SELECT e.id, e."equipmentCode", e.name, e.condition::text AS condition, e."equipmentTypeId",
                e.rated_hp, e.pto_rpm, e.hitch_type, e.hydraulic_flow_lpm,
                et.code AS type_code, fc.home_village_id, fc.effective_travel_kmph
         FROM equipment e
         JOIN equipment_types et ON et.id = e."equipmentTypeId"
         LEFT JOIN equipment_fuel_configs fc ON fc.equipment_id = e.id
         WHERE e."isActive" = true AND et.code = $1
         ORDER BY (CASE WHEN e."equipmentCode" ~ '^(EQ|TL)-' THEN 0 ELSE 1 END), e."equipmentCode" ASC`,
        [typeCode]
      );
      primaryCandidates = mRes.rows;
    } else {
      // Custom service (e.g. SVC-THRESHER) without explicit service_resources: fallback to active HEAVY_MACHINEs
      const mRes = await client.query(
        `SELECT e.id, e."equipmentCode", e.name, e.condition::text AS condition, e."equipmentTypeId",
                e.rated_hp, e.pto_rpm, e.hitch_type, e.hydraulic_flow_lpm,
                et.code AS type_code, fc.home_village_id, fc.effective_travel_kmph
         FROM equipment e
         LEFT JOIN equipment_types et ON et.id = e."equipmentTypeId"
         LEFT JOIN equipment_fuel_configs fc ON fc.equipment_id = e.id
         WHERE e."isActive" = true AND e.category = 'HEAVY_MACHINE'
         ORDER BY (CASE WHEN e."equipmentCode" ~ '^(EQ|TL)-' THEN 0 ELSE 1 END), e."equipmentCode" ASC`
      );
      primaryCandidates = mRes.rows;
    }

    // 3. Load compatible attachment candidates (if required)
    let attachmentCandidates = [];
    if (attachmentKind) {
      const attTypeCode = TYPE_MAP_BY_KIND[attachmentKind];
      const aRes = await client.query(
        `SELECT e.id, e."equipmentCode", e.name, e.condition::text AS condition, e."equipmentTypeId",
                e.min_required_hp, e.max_permitted_hp, e.required_pto_rpm, e.required_hitch_type, e.required_hydraulic_flow_lpm,
                et.code AS type_code, fc.home_village_id
         FROM equipment e
         JOIN equipment_types et ON et.id = e."equipmentTypeId"
         LEFT JOIN equipment_fuel_configs fc ON fc.equipment_id = e.id
         WHERE e."isActive" = true AND et.code = $1
         ORDER BY (CASE WHEN e."equipmentCode" ~ '^(EQ|TL)-' THEN 0 ELSE 1 END), e."equipmentCode" ASC`,
        [attTypeCode]
      );
      attachmentCandidates = aRes.rows;
    }

    // Load authoritative equipment compatibility table (including Phase C spec thresholds)
    const compatRes = await client.query(
      `SELECT "primaryTypeId", "attachmentTypeId", min_horsepower, required_pto_rpm, required_hitch_type
       FROM equipment_compatibility WHERE "isActive" = true`
    );
    const compatMap = new Map(compatRes.rows.map((r) => [`${r.primaryTypeId}:${r.attachmentTypeId}`, r]));

    // 4. Filter primary machines through hard constraints & capture visibility for UI
    const eligiblePrimaries = [];
    const allPrimaries = [];
    const primaryRejections = [];
    for (const pm of primaryCandidates) {
      if (isSmallTool && pm.currently_checked_out) {
        const reason = `Currently checked out${pm.overdue_conflict ? ' (OVERDUE!)' : ''}`;
        primaryRejections.push(`${pm.equipmentCode}: ${reason}`);
        allPrimaries.push({ id: pm.id, code: pm.equipmentCode, name: pm.name, typeCode: pm.type_code, condition: pm.condition, eligible: false, reason });
        continue;
      }
      const maint = await evaluateMaintenanceEligibility(client, pm.id, isSmallTool ? 0 : productiveHours);
      if (!maint.eligible) {
        primaryRejections.push(`${pm.equipmentCode}: ${maint.reason}`);
        allPrimaries.push({ id: pm.id, code: pm.equipmentCode, name: pm.name, typeCode: pm.type_code, condition: pm.condition, eligible: false, reason: maint.reason });
        continue;
      }
      const tt = await evaluateResourceTimeAndTravel(client, {
        resourceType: 'EQUIPMENT',
        resourceId: pm.id,
        reqStart,
        reqEnd,
        destVillageId,
        destCoords,
        homeVillageId: pm.home_village_id,
        effectiveTravelKmph: Number(pm.effective_travel_kmph || 20),
        prepMinutes,
      });
      if (!tt.feasible) {
        primaryRejections.push(`${pm.equipmentCode}: ${tt.reason}`);
        allPrimaries.push({ id: pm.id, code: pm.equipmentCode, name: pm.name, typeCode: pm.type_code, condition: pm.condition, eligible: false, reason: tt.reason });
        continue;
      }
      const fuel = isSmallTool
        ? { status: 'NOT_APPLICABLE', sufficient: true, totalEstimatedFuelL: 0 }
        : await estimateFuelReadiness({
            equipmentId: pm.id,
            productiveHours,
            roadDistanceKm: tt.travelBefore.distanceKm,
            nextTravelKm: tt.travelAfter?.distanceKm || 0,
          }, client);
      eligiblePrimaries.push({ ...pm, maint, tt, fuel });
      allPrimaries.push({
        id: pm.id,
        code: pm.equipmentCode,
        name: pm.name,
        typeCode: pm.type_code,
        condition: pm.condition,
        eligible: true,
        reason: fuel.status === 'READY' ? `Ready (${fuel.currentEstimatedL} L)` : humanizeFuelBadge(fuel.status),
      });
    }

    if (eligiblePrimaries.length === 0) {
      blockingReasons.push(`No eligible ${primaryKind || 'equipment'} available. ${primaryRejections.slice(0, 3).join(' | ')}`);
    }

    // 5. Filter attachments
    const eligibleAttachments = [];
    const allAttachments = [];
    const attRejections = [];
    if (attachmentKind) {
      for (const att of attachmentCandidates) {
        const maint = await evaluateMaintenanceEligibility(client, att.id, 0);
        if (!maint.eligible) {
          attRejections.push(`${att.equipmentCode}: ${maint.reason}`);
          allAttachments.push({ id: att.id, code: att.equipmentCode, name: att.name, typeCode: att.type_code, condition: att.condition, eligible: false, reason: maint.reason });
          continue;
        }
        const tt = await evaluateResourceTimeAndTravel(client, {
          resourceType: 'EQUIPMENT',
          resourceId: att.id,
          reqStart,
          reqEnd,
          destVillageId,
          destCoords,
          homeVillageId: att.home_village_id,
          prepMinutes: 10,
        });
        if (!tt.feasible) {
          attRejections.push(`${att.equipmentCode}: ${tt.reason}`);
          allAttachments.push({ id: att.id, code: att.equipmentCode, name: att.name, typeCode: att.type_code, condition: att.condition, eligible: false, reason: tt.reason });
          continue;
        }
        eligibleAttachments.push({ ...att, maint, tt });
        allAttachments.push({ id: att.id, code: att.equipmentCode, name: att.name, typeCode: att.type_code, condition: att.condition, eligible: true, reason: 'Available' });
      }
      if (eligibleAttachments.length === 0) {
        blockingReasons.push(`No available ${attachmentKind} attachment. ${attRejections.slice(0, 2).join(' | ')}`);
      }
    }

    // 6. Filter qualified, non-leave, non-overlapping operators
    const eligibleOperators = [];
    const allOperators = [];
    const opRejections = [];
    if (needsOperator) {
      const skillKind = attachmentKind || primaryKind || 'TRACTOR';
      const dayOfWeek = new Date(reqStart.getTime() + 5.5 * 60 * 60 * 1000).getUTCDay(); // IST day
      const opsRes = await client.query(
        `SELECT o.id, o.code, o.full_name, o.home_village_id, o.working_days,
                EXISTS (
                  SELECT 1 FROM operator_skills os WHERE os.operator_id = o.id AND os.resource_kind::text = $1
                ) AS has_skill,
                EXISTS (
                  SELECT 1 FROM operator_leaves ol WHERE ol.operator_id = o.id AND ol.status = 'APPROVED'
                    AND ol.start_time < $3::timestamptz AND ol.end_time > $2::timestamptz
                ) AS on_leave,
                (SELECT COUNT(*)::int FROM resource_allocations ra
                 WHERE ra.resource_type = 'OPERATOR' AND ra.resource_id = o.id AND ra.status = 'ACTIVE'
                   AND (ra.start_time AT TIME ZONE 'Asia/Kolkata')::date = ($2::timestamptz AT TIME ZONE 'Asia/Kolkata')::date
                ) AS jobs_today
         FROM operators o
         WHERE o.is_active = true
         ORDER BY jobs_today ASC, o.code ASC`,
        [skillKind, reqStart.toISOString(), reqEnd.toISOString()]
      );

      for (const op of opsRes.rows) {
        if (hasConfiguredResources && !op.has_skill) {
          const reason = `Lacks ${skillKind} qualification`;
          opRejections.push(`${op.code}: ${reason}`);
          allOperators.push({ id: op.id, code: op.code, name: op.full_name, jobsToday: op.jobs_today, eligible: false, reason });
          continue;
        }
        if (op.on_leave) {
          const reason = 'On approved leave';
          opRejections.push(`${op.code}: ${reason}`);
          allOperators.push({ id: op.id, code: op.code, name: op.full_name, jobsToday: op.jobs_today, eligible: false, reason });
          continue;
        }
        if (Array.isArray(op.working_days) && !op.working_days.includes(dayOfWeek)) {
          const reason = 'Off shift on requested day';
          opRejections.push(`${op.code}: ${reason}`);
          allOperators.push({ id: op.id, code: op.code, name: op.full_name, jobsToday: op.jobs_today, eligible: false, reason });
          continue;
        }
        const tt = await evaluateResourceTimeAndTravel(client, {
          resourceType: 'OPERATOR',
          resourceId: op.id,
          reqStart,
          reqEnd,
          destVillageId,
          destCoords,
          homeVillageId: op.home_village_id,
          prepMinutes: 10,
        });
        if (!tt.feasible) {
          opRejections.push(`${op.code}: ${tt.reason}`);
          allOperators.push({ id: op.id, code: op.code, name: op.full_name, jobsToday: op.jobs_today, eligible: false, reason: tt.reason });
          continue;
        }
        eligibleOperators.push({ ...op, tt });
        allOperators.push({ id: op.id, code: op.code, name: op.full_name, jobsToday: op.jobs_today, eligible: true, reason: `Available (${op.jobs_today || 0} jobs today)` });
      }
      if (eligibleOperators.length === 0) {
        blockingReasons.push(`No qualified operator available. ${opRejections.slice(0, 3).join(' | ')}`);
      }
    }

    // 7. Build & score ranked combinations (soft constraints), keeping top diverse combos first
    const recommendations = [];
    const compatibilityRejections = [];
    const maxCombos = 8;
    const estChargeBase = standardRate != null ? roundNum(standardRate * qty, 2) : null;

    // Collect explicit missing-data advisories for manager verification
    const missingData = [];
    if (!field) missingData.push('No registered field linked — verify field before confirmation.');
    else {
      if (field.latitude == null || field.longitude == null) missingData.push('Field GPS coordinates missing — using village/depot estimate.');
      if (field.area_verified === false) missingData.push('Field area not yet verified.');
    }
    if (weather.decision === 'FORECAST_UNAVAILABLE' || weather.decision === 'UNKNOWN' || weather.source === 'NONE') {
      missingData.push('Weather data unavailable — verify field conditions manually before confirmation.');
    }
    if (standardRate == null) missingData.push('Rental rate not configured for this service (Rate TBD).');

    const attList = attachmentKind ? eligibleAttachments : [null];
    const opList = needsOperator ? eligibleOperators : [null];

    for (const pm of eligiblePrimaries) {
      for (const att of attList) {
        let compatResult = null;
        if (att) {
          const compatRule = compatMap.get(`${pm.equipmentTypeId}:${att.equipmentTypeId}`) || null;
          compatResult = evaluateEquipmentCompatibility({ primary: pm, attachment: att, compatRule });
          if (compatResult.status === 'INCOMPATIBLE') {
            compatibilityRejections.push(`${pm.equipmentCode} + ${att.equipmentCode}: ${compatResult.reasons.join('; ')}`);
            continue; // Hard rejection via Phase C specification compatibility engine
          }
          if (compatResult.status === 'SPECIFICATION_VERIFICATION_REQUIRED') {
            compatibilityRejections.push(`${pm.equipmentCode} + ${att.equipmentCode} [VERIFY]: ${compatResult.reasons.join('; ')}`);
          }
        }
        for (const op of opList) {
          // Deterministic explainable score breakdown (higher is better)
          const distKm = pm.tt.travelBefore.distanceKm;
          const base = 100;
          const travelPenalty = roundNum(-(distKm * weights.travelPenaltyPerKm), 2);
          const fuelPenalty = pm.fuel.totalEstimatedFuelL ? roundNum(-(pm.fuel.totalEstimatedFuelL * weights.fuelPenaltyPerL), 2) : 0;
          const workloadPenalty = op ? roundNum(-((op.jobs_today || 0) * weights.workloadPenaltyPerJob), 2) : 0;
          const maintenancePenalty = pm.maint.warning ? -weights.maintenanceSoonPenalty : 0;
          const refuelPenalty = pm.fuel.status === 'REFUEL_REQUIRED' ? -weights.refuelRequiredPenalty : 0;
          const insufficientFuelPenalty = pm.fuel.status === 'INSUFFICIENT_FUEL' ? -(weights.insufficientFuelPenalty || 60) : 0;
          const sameVillageBonus = distKm <= 2.5 ? weights.sameVillageBonus : 0;
          const score = roundNum(
            base + travelPenalty + fuelPenalty + workloadPenalty + maintenancePenalty + refuelPenalty + insufficientFuelPenalty + sameVillageBonus,
            2
          );
          const scoreBreakdown = {
            base,
            travelPenalty,
            fuelPenalty,
            workloadPenalty,
            maintenancePenalty,
            refuelPenalty,
            insufficientFuelPenalty,
            sameVillageBonus,
            total: score,
          };
          const hardConstraints = {
            compatibility: att ? (compatResult?.status === 'SPECIFICATION_VERIFICATION_REQUIRED' ? 'WARN' : 'PASS') : 'NOT_REQUIRED',
            maintenance: pm.maint.eligible ? (pm.maint.warning ? 'WARN' : 'PASS') : 'FAIL',
            scheduleAndTravel: pm.tt.feasible ? 'PASS' : 'FAIL',
            fuel: pm.fuel.status === 'INSUFFICIENT_FUEL' ? 'FAIL' : pm.fuel.status === 'REFUEL_REQUIRED' ? 'WARN' : 'PASS',
            weather:
              weather.decision === 'WEATHER_BLOCKED'
                ? 'FAIL'
                : weather.decision === 'CAUTION' || weather.decision === 'FORECAST_UNAVAILABLE' || weather.decision === 'WEATHER_WARNING' || weather.decision === 'UNKNOWN'
                ? 'WARN'
                : 'PASS',
            operatorQualification: op ? 'PASS' : needsOperator ? 'FAIL' : 'NOT_REQUIRED',
          };

          const explanationParts = [
            `All hard constraints satisfied (${pm.equipmentCode}${att ? ` + ${att.equipmentCode}` : ''}${op ? ` + ${op.code}` : ''}).`,
            `Travel from ${pm.tt.previousJob?.village_name || 'depot'}: ${distKm} km (~${pm.tt.travelBefore.travelMinutes} min, ${pm.tt.travelBefore.source}).`,
            `Prep + safety buffer: ${pm.tt.travelBefore.prepMinutes + pm.tt.travelBefore.safetyBufferMinutes} min.`,
            pm.fuel.status === 'READY'
              ? `Fuel ready (${pm.fuel.currentEstimatedL} L in tank, est. ${pm.fuel.totalEstimatedFuelL} L needed).`
              : pm.fuel.status === 'REFUEL_REQUIRED'
              ? `Refill plan: ${pm.fuel.refillRequiredL} L from ${pm.fuel.depotName} (+20 min).`
              : pm.fuel.status === 'INSUFFICIENT_FUEL'
              ? `WARNING: ${pm.fuel.reason}`
              : 'Fuel handled externally / not applicable.',
            `Weather: ${weather.decision}.`,
          ];

          recommendations.push({
            score,
            scoreBreakdown,
            hardConstraints,
            missingData,
            primaryEquipment: { id: pm.id, code: pm.equipmentCode, name: pm.name, typeCode: pm.type_code, maintenance: pm.maint },
            attachmentEquipment: att ? { id: att.id, code: att.equipmentCode, name: att.name, typeCode: att.type_code } : null,
            operator: op ? { id: op.id, code: op.code, name: op.full_name, jobsToday: op.jobs_today } : null,
            rateSummary: {
              standardRate,
              billingUnit: svc.billing_unit,
              quantity: qty,
              estimatedCharge: estChargeBase,
              includesOperator: Boolean(svc.includes_operator),
              includesFuel: Boolean(svc.includes_fuel),
            },
            travelBefore: pm.tt.travelBefore,
            travelAfter: pm.tt.travelAfter,
            previousJob: pm.tt.previousJob,
            nextJob: pm.tt.nextJob,
            fuel: pm.fuel,
            weatherDecision: weather.decision,
            requestedStart: reqStart.toISOString(),
            requestedEnd: reqEnd.toISOString(),
            productiveHours,
            explanation: explanationParts.join(' '),
            readyToConfirm: weather.decision !== 'WEATHER_BLOCKED' && pm.fuel.status !== 'INSUFFICIENT_FUEL',
          });
        }
      }
    }

    if (compatibilityRejections.length > 0 && recommendations.length === 0) {
      blockingReasons.push(`Incompatible tractor/attachment pairs rejected: ${compatibilityRejections.slice(0, 3).join(' | ')}`);
    }

    recommendations.sort((a, b) => b.score - a.score);

    // Diversify top picks across different tractors/attachments so manager sees varied machines+operators
    const diverseTop = [];
    const seenPrimary = new Set();
    for (const rec of recommendations) {
      if (!seenPrimary.has(rec.primaryEquipment.id)) {
        seenPrimary.add(rec.primaryEquipment.id);
        diverseTop.push(rec);
      }
      if (diverseTop.length >= maxCombos) break;
    }
    for (const rec of recommendations) {
      if (diverseTop.length >= maxCombos) break;
      if (!diverseTop.includes(rec)) diverseTop.push(rec);
    }

    // Collect earliest valid alternative suggestion if conflicts exist
    const alternativeSuggestions = [];
    for (const r of primaryRejections) {
      if (r.includes('Earliest valid start:')) alternativeSuggestions.push(r);
    }

    // Proactively probe real feasible alternative time slots when blocked or empty
    const alternativeSlots = [];
    if (!_skipAlternatives && (diverseTop.length === 0 || weather.decision === 'WEATHER_BLOCKED')) {
      const candidateOffsets = [
        { label: '+3 hours', start: new Date(reqStart.getTime() + 3 * 3600 * 1000) },
        { label: 'Next day 08:00 IST', start: new Date(reqStart.getTime() + 24 * 3600 * 1000) },
        { label: '+2 days 08:00 IST', start: new Date(reqStart.getTime() + 48 * 3600 * 1000) },
      ];
      for (const cand of candidateOffsets) {
        if (cand.label.includes('IST')) {
          const istMs = cand.start.getTime() + 5.5 * 3600 * 1000;
          const d = new Date(istMs);
          d.setUTCHours(8, 0, 0, 0);
          cand.start = new Date(d.getTime() - 5.5 * 3600 * 1000);
        }
        const candEnd = new Date(cand.start.getTime() + durationMins * 60 * 1000);
        const alt = await recommendAllocations({
          serviceId,
          fieldId,
          villageId,
          cropType,
          estimatedQuantity,
          requestedStart: cand.start.toISOString(),
          requestedEnd: candEnd.toISOString(),
          includeLiveWeather: false,
          weights,
          _skipAlternatives: true,
        });
        if (alt.feasible && alt.recommendations.length > 0) {
          const best = alt.recommendations[0];
          alternativeSlots.push({
            label: cand.label,
            requestedStart: cand.start.toISOString(),
            requestedEnd: candEnd.toISOString(),
            topScore: best.score,
            primaryCode: best.primaryEquipment.code,
            attachmentCode: best.attachmentEquipment?.code || null,
            operatorName: best.operator?.name || null,
            weatherDecision: alt.weather.decision,
          });
        }
        if (alternativeSlots.length >= 3) break;
      }
    }

    // Compute cached route preview for the top recommended origin -> field destination
    let routePreview = null;
    if (destCoords && diverseTop[0]) {
      const originVillageId = diverseTop[0].previousJob?.field_village_id || diverseTop[0].primaryEquipment?.home_village_id || null;
      let originCoords = diverseTop[0].previousJob?.field_lat != null
        ? { latitude: Number(diverseTop[0].previousJob.field_lat), longitude: Number(diverseTop[0].previousJob.field_lng) }
        : null;
      if (!originCoords && originVillageId) {
        const vRes = await client.query(`SELECT latitude, longitude FROM villages WHERE id = $1::uuid`, [originVillageId]);
        if (vRes.rows[0]?.latitude != null) {
          originCoords = { latitude: Number(vRes.rows[0].latitude), longitude: Number(vRes.rows[0].longitude) };
        }
      }
      if (originCoords) {
        routePreview = await calculateRoadRoute({
          origin: originCoords,
          destination: destCoords,
          effectiveTravelKmph: Number(diverseTop[0].travelBefore?.effectiveTravelKmph || 20),
        });
      }
    }

    return {
      service: { id: svc.id, code: svc.code, name: svc.name, billingUnit: svc.billing_unit, standardRate: svc.standard_rate, includesOperator: svc.includes_operator, includesFuel: svc.includes_fuel, defaultDeposit: svc.default_deposit_amount },
      rateSummary: { standardRate, billingUnit: svc.billing_unit, quantity: qty, estimatedCharge: estChargeBase, includesOperator: Boolean(svc.includes_operator), includesFuel: Boolean(svc.includes_fuel) },
      estimatedDuration: { productiveHours, durationMins, prepMinutes, isConfigurableAssumption: true },
      requestedWindow: { start: reqStart.toISOString(), end: reqEnd.toISOString() },
      destinationCoords: destCoords,
      routePreview,
      scoringWeights: weights,
      missingData,
      weather,
      hourlyWeather,
      feasible: diverseTop.length > 0 && weather.decision !== 'WEATHER_BLOCKED',
      recommendations: diverseTop,
      availablePrimaries: eligiblePrimaries.map((p) => ({ id: p.id, code: p.equipmentCode, name: p.name, typeCode: p.type_code, fuelStatus: p.fuel?.status, currentEstimatedL: p.fuel?.currentEstimatedL })),
      availableAttachments: eligibleAttachments.map((a) => ({ id: a.id, code: a.equipmentCode, name: a.name, typeCode: a.type_code })),
      availableOperators: eligibleOperators.map((o) => ({ id: o.id, code: o.code, name: o.full_name, jobsToday: o.jobs_today })),
      allPrimaries,
      allAttachments,
      allOperators,
      blockingReasons,
      alternativeSuggestions: alternativeSuggestions.slice(0, 4),
      alternativeSlots,
      rejectionsSummary: {
        primary: primaryRejections.slice(0, 5),
        attachment: attRejections.slice(0, 5),
        compatibility: compatibilityRejections.slice(0, 5),
        operator: opRejections.slice(0, 5),
      },
    };
  } finally {
    client.release();
  }
}

/**
 * Estimates booking farmer charge, internal operating cost, and contribution margin.
 * NEVER adds fuel/travel separately when rental rate already includes diesel (e.g., Tractor + Rotavator)!
 */
function computeFinancialEstimate({ service, appliedRate, quantity, productiveHours, fuelL = 0, dieselPrice = 95, discountAmount = 0 }) {
  const rate = Number(appliedRate || 0);
  const qty = Number(quantity || 1);
  const grossCharge = roundNum(rate * qty, 2);
  const disc = Math.min(grossCharge, Math.max(0, Number(discountAmount || 0)));
  const farmerCharge = roundNum(grossCharge - disc, 2);

  // Internal cost estimate (configurable assumption)
  const internalFuelCost = roundNum(Number(fuelL || 0) * dieselPrice, 2);
  const internalOperatorCost = service.includes_operator ? roundNum(productiveHours * 120, 2) : 0;
  const internalMaintAlloc = roundNum(productiveHours * 80, 2);
  const internalCostEstimate = roundNum(internalFuelCost + internalOperatorCost + internalMaintAlloc, 2);
  const estimatedMargin = roundNum(farmerCharge - internalCostEstimate, 2);

  return {
    farmerCharge,
    grossCharge,
    discountAmount: disc,
    internalCostEstimate,
    breakdown: { internalFuelCost, internalOperatorCost, internalMaintAlloc },
    estimatedMargin,
    depositRequired: service.default_deposit_amount ? Number(service.default_deposit_amount) : 0,
    rateIncludesDiesel: Boolean(service.includes_fuel),
    rateIncludesOperator: Boolean(service.includes_operator),
    note: service.includes_fuel
      ? 'Diesel & operator are included in the agreed rental rate (not billed separately to farmer).'
      : 'Internal cost estimates are configurable planning assumptions.',
  };
}

/**
 * Creates a booking (DRAFT, WAITLISTED, or atomically CONFIRMED with full PostgreSQL transaction + GiST exclusion lock!).
 */
export async function createOrConfirmBooking(payload, user, req) {
  const pool = getBookingPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Idempotency guard
    if (payload.idempotencyKey) {
      const dup = await client.query(`SELECT id, code, status::text AS status FROM bookings WHERE idempotency_key = $1 LIMIT 1`, [payload.idempotencyKey]);
      if (dup.rows.length > 0) {
        await client.query('COMMIT');
        return { deduplicated: true, booking: dup.rows[0] };
      }
    }

    // Load farmer, field, service, and applicable rate snapshot (sequential on single tx client)
    const farmerRes = await client.query(`SELECT id, code, full_name, phone, village_id FROM farmers WHERE id = $1::uuid`, [payload.farmerId]);
    const fieldRes = await client.query(`SELECT fld.*, v.name AS village_name, v.latitude AS village_lat, v.longitude AS village_lng FROM fields fld LEFT JOIN villages v ON v.id = fld.village_id WHERE fld.id = $1::uuid`, [payload.fieldId]);
    if (!farmerRes.rows.length) throw Errors.notFound('Farmer not found');
    if (!fieldRes.rows.length) throw Errors.notFound('Field not found');
    const farmer = farmerRes.rows[0];
    const field = fieldRes.rows[0];

    const rateInfo = await resolveApplicableRate(client, {
      serviceId: payload.serviceId,
      groupId: payload.groupId || null,
    });
    const svc = rateInfo.service;

    // Require verified area for per-acre billing confirmation
    const action = payload.action || 'CONFIRM'; // DRAFT | WAITLIST | CONFIRM
    if (action === 'CONFIRM' && rateInfo.billingUnit === 'PER_ACRE' && field.area_verified === false) {
      throw Errors.conflict(
        'Field area is unverified because a district-specific bigha conversion factor is missing. Verify conversion before confirming per-acre booking.',
        'AREA_UNVERIFIED'
      );
    }

    const appliedRate = payload.agreedRateOverride != null ? Number(payload.agreedRateOverride) : rateInfo.appliedRate;
    if (action === 'CONFIRM' && (appliedRate == null || appliedRate <= 0)) {
      throw Errors.conflict(
        `Rental rate for ${svc.name} is not configured. Set an agreed rate before confirming.`,
        'RATE_NOT_CONFIGURED'
      );
    }

    const qty = Number(payload.estimatedQuantity ?? field.standardized_acres ?? 1);
    const productiveHours = svc.billing_unit === 'PER_HOUR'
      ? Math.max(0.5, qty)
      : svc.billing_unit === 'PER_DAY'
      ? Math.max(1, qty) * 24
      : roundNum(qty / Math.max(0.25, Number(svc.productivity_per_hour || 1.25)), 2);
    const durationMins = svc.billing_unit === 'PER_DAY'
      ? Math.max(1, qty) * 24 * 60
      : Math.max(30, Math.ceil(productiveHours * 60));

    const reqStart = new Date(payload.requestedStart);
    const reqEnd = payload.requestedEnd ? new Date(payload.requestedEnd) : new Date(reqStart.getTime() + durationMins * 60 * 1000);
    if (reqEnd <= reqStart) throw Errors.badRequest('Booking end time must be after start time', 'INVALID_TIME_RANGE');

    const weather = await evaluateWeatherEligibility({
      villageId: field.village_id,
      cropType: payload.cropType || field.crop_type,
      serviceCode: svc.code,
      targetDate: reqStart.toISOString(),
    }, client);

    let bookingStatus = action === 'WAITLIST' ? 'WAITLISTED' : action === 'DRAFT' ? 'PENDING' : 'CONFIRMED';
    let bookingStage = action === 'WAITLIST' ? 'WAITLISTED' : action === 'DRAFT' ? 'DRAFT' : 'CONFIRMED';
    let isDraft = action === 'DRAFT';

    let travelBeforeMins = 0;
    let travelAfterMins = 0;
    let fuelCheck = { status: 'NOT_APPLICABLE', totalEstimatedFuelL: 0 };
    let stockReadiness = 'READY';
    let refuelTaskCreated = null;
    const allocatedItems = [];

    if (action === 'CONFIRM') {
      // Block hard weather block unless explicitly saved as WAITLIST/DRAFT
      if (weather.decision === 'WEATHER_BLOCKED' && !payload.acknowledgeWeatherReview) {
        throw Errors.conflict(`Booking blocked by weather rules: ${weather.reasons.join(' ')}`, 'WEATHER_BLOCKED', { weather });
      }
      if (!payload.primaryEquipmentId) {
        throw Errors.badRequest('Select a primary machine / tool before confirming.', 'EQUIPMENT_REQUIRED');
      }

      // Deterministic lock ordering across resource IDs to avoid deadlocks!
      const lockTargets = [payload.primaryEquipmentId, payload.attachmentEquipmentId, payload.operatorId].filter(Boolean).sort();
      for (const lid of lockTargets) {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [lid]);
      }

      // Re-validate primary machine maintenance + travel + time inside TX
      const pmMaint = await evaluateMaintenanceEligibility(client, payload.primaryEquipmentId, svc.billing_unit === 'PER_DAY' ? 0 : productiveHours);
      if (!pmMaint.eligible) {
        throw Errors.conflict(pmMaint.reason, 'EQUIPMENT_UNAVAILABLE');
      }
      const pmCfg = await getEquipmentFuelConfig(payload.primaryEquipmentId, client);
      const destCoords = field.latitude != null
        ? { latitude: Number(field.latitude), longitude: Number(field.longitude) }
        : field.village_lat != null
        ? { latitude: Number(field.village_lat), longitude: Number(field.village_lng) }
        : null;

      const pmTT = await evaluateResourceTimeAndTravel(client, {
        resourceType: 'EQUIPMENT',
        resourceId: payload.primaryEquipmentId,
        reqStart,
        reqEnd,
        destVillageId: field.village_id,
        destCoords,
        homeVillageId: pmCfg?.homeVillageId || null,
        effectiveTravelKmph: pmCfg?.effectiveTravelKmph || 20,
        prepMinutes: Number(svc.default_setup_minutes || 15),
      });
      if (!pmTT.feasible) {
        throw Errors.conflict(pmTT.reason, 'SCHEDULING_TRAVEL_CONFLICT', { earliestValidStart: pmTT.earliestValidStart });
      }
      travelBeforeMins = pmTT.travelBefore.travelMinutes;
      travelAfterMins = pmTT.travelAfter?.travelMinutes || 0;

      // Validate compatibility (type pair + HP/PTO/hitch/hydraulic specs) if attachment supplied
      if (payload.attachmentEquipmentId) {
        const pmEq = await client.query(
          `SELECT e."equipmentTypeId", e."equipmentCode", e.name, e.rated_hp, e.pto_rpm, e.hitch_type, e.hydraulic_flow_lpm, et.code AS type_code
           FROM equipment e JOIN equipment_types et ON et.id = e."equipmentTypeId" WHERE e.id = $1::uuid`,
          [payload.primaryEquipmentId]
        );
        const attEq = await client.query(
          `SELECT e."equipmentTypeId", e."equipmentCode", e.name, e.min_required_hp, e.max_permitted_hp, e.required_pto_rpm, e.required_hitch_type, e.required_hydraulic_flow_lpm, et.code AS type_code
           FROM equipment e JOIN equipment_types et ON et.id = e."equipmentTypeId" WHERE e.id = $1::uuid`,
          [payload.attachmentEquipmentId]
        );
        if (!attEq.rows.length) throw Errors.notFound('Attachment equipment not found');
        const compat = await client.query(
          `SELECT "primaryTypeId", "attachmentTypeId", min_horsepower, required_pto_rpm, required_hitch_type
           FROM equipment_compatibility WHERE "primaryTypeId" = $1::uuid AND "attachmentTypeId" = $2::uuid AND "isActive" = true LIMIT 1`,
          [pmEq.rows[0].equipmentTypeId, attEq.rows[0].equipmentTypeId]
        );
        const specCheck = evaluateEquipmentCompatibility({
          primary: pmEq.rows[0],
          attachment: attEq.rows[0],
          compatRule: compat.rows[0] || null,
        });
        if (specCheck.status === 'INCOMPATIBLE') {
          throw Errors.conflict(
            `Incompatible equipment pairing: ${specCheck.reasons.join(' ')}`,
            'INCOMPATIBLE_EQUIPMENT',
            { compatibility: specCheck }
          );
        }
        const attMaint = await evaluateMaintenanceEligibility(client, payload.attachmentEquipmentId, 0);
        if (!attMaint.eligible) throw Errors.conflict(attMaint.reason, 'ATTACHMENT_UNAVAILABLE');
        const attTT = await evaluateResourceTimeAndTravel(client, {
          resourceType: 'EQUIPMENT',
          resourceId: payload.attachmentEquipmentId,
          reqStart,
          reqEnd,
          destVillageId: field.village_id,
          destCoords,
          homeVillageId: null,
          prepMinutes: 10,
        });
        if (!attTT.feasible) throw Errors.conflict(attTT.reason, 'ATTACHMENT_CONFLICT');
        allocatedItems.push({ resourceType: 'EQUIPMENT', resourceId: payload.attachmentEquipmentId, label: `${attEq.rows[0].equipmentCode} - ${attEq.rows[0].name}` });
      }

      // Validate operator if provided / required
      if (payload.operatorId) {
        const opRes = await client.query(`SELECT id, code, full_name, home_village_id FROM operators WHERE id = $1::uuid AND is_active = true`, [payload.operatorId]);
        if (!opRes.rows.length) throw Errors.notFound('Operator not found');
        const leave = await client.query(
          `SELECT 1 FROM operator_leaves WHERE operator_id = $1::uuid AND status = 'APPROVED' AND start_time < $3::timestamptz AND end_time > $2::timestamptz LIMIT 1`,
          [payload.operatorId, reqStart.toISOString(), reqEnd.toISOString()]
        );
        if (leave.rows.length) throw Errors.conflict(`Operator ${opRes.rows[0].code} is on approved leave during this window.`, 'OPERATOR_ON_LEAVE');
        const opTT = await evaluateResourceTimeAndTravel(client, {
          resourceType: 'OPERATOR',
          resourceId: payload.operatorId,
          reqStart,
          reqEnd,
          destVillageId: field.village_id,
          destCoords,
          homeVillageId: opRes.rows[0].home_village_id,
          prepMinutes: 10,
        });
        if (!opTT.feasible) throw Errors.conflict(opTT.reason, 'OPERATOR_CONFLICT');
        allocatedItems.push({ resourceType: 'OPERATOR', resourceId: payload.operatorId, label: `${opRes.rows[0].code} - ${opRes.rows[0].full_name}` });
      } else if (svc.includes_operator) {
        throw Errors.badRequest('An operator is required for this service.', 'OPERATOR_REQUIRED');
      }

      // Primary machine fuel check
      if (svc.billing_unit !== 'PER_DAY') {
        fuelCheck = await estimateFuelReadiness({
          equipmentId: payload.primaryEquipmentId,
          productiveHours,
          roadDistanceKm: pmTT.travelBefore.distanceKm,
          nextTravelKm: pmTT.travelAfter?.distanceKm || 0,
        }, client);
        if (fuelCheck.status === 'INSUFFICIENT_FUEL') {
          throw Errors.conflict(fuelCheck.reason, 'FUEL_SHORTAGE', { fuel: fuelCheck });
        }
      }

      const pmInfo = await client.query(`SELECT "equipmentCode", name FROM equipment WHERE id = $1::uuid`, [payload.primaryEquipmentId]);
      allocatedItems.unshift({ resourceType: 'EQUIPMENT', resourceId: payload.primaryEquipmentId, label: `${pmInfo.rows[0].equipmentCode} - ${pmInfo.rows[0].name}` });
    }

    const fin = computeFinancialEstimate({
      service: svc,
      appliedRate,
      quantity: qty,
      productiveHours,
      fuelL: fuelCheck.totalEstimatedFuelL || 0,
      discountAmount: payload.discountAmount || 0,
    });

    const bookingId = uuid();
    const bookingCode = newCode('BKG');
    const originalRequestAt = payload.originalRequestAt ? new Date(payload.originalRequestAt) : new Date();

    await client.query(
      `INSERT INTO bookings (
        id, code, booking_type, status, booking_stage, is_draft,
        farmer_id, field_id, service_id, group_booking_id,
        estimated_quantity, estimated_duration_mins, setup_minutes,
        travel_before_minutes, travel_after_minutes,
        requested_start, requested_end, original_request_at,
        crop_type, urgency, deadline_at,
        primary_equipment_id, attachment_equipment_id, operator_id,
        weather_decision, fuel_readiness, stock_readiness,
        internal_cost_estimate, estimated_margin, discount_amount, payment_agreement,
        readiness_snapshot, notes, idempotency_key, created_by_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, $2, $3::"BookingType", $4::"BookingStatus", $5, $6,
        $7::uuid, $8::uuid, $9::uuid, $10::uuid,
        $11, $12, $13,
        $14, $15,
        $16::timestamptz, $17::timestamptz, $18::timestamptz,
        $19, $20, $21::timestamptz,
        $22::uuid, $23::uuid, $24::uuid,
        $25, $26, $27,
        $28, $29, $30, $31,
        $32::jsonb, $33, $34, $35, NOW(), NOW()
      )`,
      [
        bookingId,
        bookingCode,
        payload.inquiryId ? 'INQUIRY' : 'DIRECT',
        bookingStatus,
        bookingStage,
        isDraft,
        payload.farmerId,
        payload.fieldId,
        payload.serviceId,
        payload.groupBookingId || null,
        roundNum(qty, 3),
        durationMins,
        Number(svc.default_setup_minutes || 15),
        travelBeforeMins,
        travelAfterMins,
        reqStart.toISOString(),
        reqEnd.toISOString(),
        originalRequestAt.toISOString(),
        payload.cropType || field.crop_type || null,
        payload.urgency || 'NORMAL',
        payload.deadlineAt || null,
        action === 'CONFIRM' ? payload.primaryEquipmentId : null,
        action === 'CONFIRM' ? payload.attachmentEquipmentId || null : null,
        action === 'CONFIRM' ? payload.operatorId || null : null,
        weather.decision,
        fuelCheck.status || 'PENDING_CHECK',
        stockReadiness,
        fin.internalCostEstimate,
        fin.estimatedMargin,
        fin.discountAmount,
        payload.paymentAgreement || 'STANDARD',
        JSON.stringify({ weather, fuel: fuelCheck, financial: fin }),
        payload.notes || null,
        payload.idempotencyKey || null,
        user?.id || null,
      ]
    );

    // Snapshot agreed rate permanently
    await client.query(
      `INSERT INTO booking_rate_snapshots (
        id, booking_id, service_id, billing_unit, applied_rate, rate_source,
        group_rate_id, includes_operator, includes_fuel, estimated_amount, captured_at
      ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::service_billing_unit, $5, $6, $7::uuid, $8, $9, $10, NOW())`,
      [
        uuid(),
        bookingId,
        payload.serviceId,
        rateInfo.billingUnit,
        appliedRate ?? 0,
        payload.agreedRateOverride != null ? 'MANUAL_OVERRIDE' : rateInfo.rateSource,
        rateInfo.groupRateId,
        Boolean(svc.includes_operator),
        Boolean(svc.includes_fuel),
        fin.farmerCharge,
      ]
    );

    // Insert resource allocations (PostgreSQL GiST exclusion constraint guarantees zero race overlaps!)
    if (action === 'CONFIRM') {
      for (const item of allocatedItems) {
        try {
          await client.query(
            `INSERT INTO resource_allocations (
              id, resource_type, resource_id, resource_label, allocation_type,
              booking_id, reference_id, start_time, end_time, status, notes, created_at, updated_at
            ) VALUES (
              $1::uuid, $2::"AllocationResourceType", $3::uuid, $4, 'BOOKING'::"AllocationType",
              $5::uuid, $6, $7::timestamptz, $8::timestamptz, 'ACTIVE'::resource_allocation_status, $9, NOW(), NOW()
            )`,
            [
              uuid(),
              item.resourceType,
              item.resourceId,
              item.label,
              bookingId,
              bookingCode,
              reqStart.toISOString(),
              reqEnd.toISOString(),
              `Confirmed booking for ${farmer.full_name}`,
            ]
          );
        } catch (pgErr) {
          if (pgErr.code === '23P01') {
            throw Errors.conflict(
              `Concurrent booking conflict detected on ${item.label}. Another manager reserved an overlapping slot. Please re-run scheduling suggestions.`,
              'CONCURRENT_DOUBLE_BOOKING'
            );
          }
          throw pgErr;
        }
      }

      // Auto-reserve depot diesel & create refueling plan if REFUEL_REQUIRED
      if (fuelCheck.status === 'REFUEL_REQUIRED' && fuelCheck.depotId && fuelCheck.refillRequiredL > 0) {
        const dep = await client.query(`SELECT on_hand_litres, reserved_litres FROM diesel_depot_stock WHERE id = $1::uuid FOR UPDATE`, [fuelCheck.depotId]);
        const avail = dep.rows.length ? Number(dep.rows[0].on_hand_litres) - Number(dep.rows[0].reserved_litres) : 0;
        if (avail < fuelCheck.refillRequiredL) {
          throw Errors.conflict('Insufficient depot diesel stock to reserve refueling quantity.', 'INSUFFICIENT_DEPOT_DIESEL');
        }
        await client.query(
          `UPDATE diesel_depot_stock SET reserved_litres = reserved_litres + $2, updated_at = NOW() WHERE id = $1::uuid`,
          [fuelCheck.depotId, fuelCheck.refillRequiredL]
        );
        await client.query(
          `INSERT INTO booking_stock_reservations (id, booking_id, resource_kind, resource_ref_id, resource_label, quantity_reserved, unit, status, created_by_id)
           VALUES ($1::uuid, $2::uuid, 'DIESEL_DEPOT', $3::uuid, $4, $5, 'L', 'ACTIVE', $6)`,
          [uuid(), bookingId, fuelCheck.depotId, fuelCheck.depotName, fuelCheck.refillRequiredL, user?.id || null]
        );
        const rCode = newCode('RFL');
        const rRes = await client.query(
          `INSERT INTO booking_refuel_tasks (id, task_code, booking_id, equipment_id, depot_id, required_litres, estimated_cost_inr, estimated_minutes, scheduled_at, status, created_by_id)
           VALUES ($1::uuid, $2, $3::uuid, $4::uuid, $5::uuid, $6, $7, 20, $8::timestamptz, 'PLANNED', $9)
           RETURNING *`,
          [uuid(), rCode, bookingId, payload.primaryEquipmentId, fuelCheck.depotId, fuelCheck.refillRequiredL, fuelCheck.estimatedRefillCostInr, new Date(reqStart.getTime() - 30 * 60 * 1000).toISOString(), user?.id || null]
        );
        refuelTaskCreated = rRes.rows[0];
      }

      // Optional consumable spare-part stock reservation (atomic, non-negative)
      if (Array.isArray(payload.reserveParts) && payload.reserveParts.length > 0) {
        for (const pr of payload.reserveParts) {
          const spRes = await client.query(`SELECT id, "partCode", name, "currentStock", unit FROM spare_parts WHERE id = $1::uuid FOR UPDATE`, [pr.sparePartId]);
          if (!spRes.rows.length) throw Errors.notFound(`Spare part ${pr.sparePartId} not found`);
          const resSum = await client.query(
            `SELECT COALESCE(SUM(quantity_reserved), 0)::numeric AS total_res FROM booking_stock_reservations
             WHERE resource_kind = 'SPARE_PART' AND resource_ref_id = $1::uuid AND status = 'ACTIVE'`,
            [pr.sparePartId]
          );
          const avail = Number(spRes.rows[0].currentStock) - Number(resSum.rows[0].total_res);
          const reqQty = Number(pr.quantity);
          if (avail < reqQty) {
            throw Errors.conflict(`Insufficient available stock for ${spRes.rows[0].partCode} (available: ${avail}, requested: ${reqQty}).`, 'INSUFFICIENT_STOCK');
          }
          await client.query(
            `INSERT INTO booking_stock_reservations (id, booking_id, resource_kind, resource_ref_id, resource_label, quantity_reserved, unit, status, created_by_id)
             VALUES ($1::uuid, $2::uuid, 'SPARE_PART', $3::uuid, $4, $5, $6, 'ACTIVE', $7)`,
            [uuid(), bookingId, pr.sparePartId, `${spRes.rows[0].partCode} - ${spRes.rows[0].name}`, reqQty, spRes.rows[0].unit || 'PCS', user?.id || null]
          );
        }
      }

      await client.query(
        `INSERT INTO scheduling_decisions (id, booking_id, decision_type, selected_payload, explanation, hard_constraints_passed, decided_by_id)
         VALUES ($1::uuid, $2::uuid, 'CONFIRMATION', $3::jsonb, $4, true, $5)`,
        [uuid(), bookingId, JSON.stringify({ allocatedItems, fuel: fuelCheck }), `Confirmed atomically with GiST overlap lock.`, user?.id || null]
      );
    }

    // Queue entry for fair FCFS tracking
    const qMax = await client.query(`SELECT COALESCE(MAX(queue_position), 0)::int AS m FROM booking_queue`);
    const qPos = qMax.rows[0].m + 1;
    await client.query(
      `INSERT INTO booking_queue (id, booking_id, original_request_at, queue_position, priority_score, status, waitlist_reason, created_at, updated_at)
       VALUES ($1::uuid, $2::uuid, $3::timestamptz, $4, 100, $5::"QueueStatus", $6, NOW(), NOW())`,
      [
        uuid(),
        bookingId,
        originalRequestAt.toISOString(),
        qPos,
        action === 'CONFIRM' ? 'CONFIRMED' : action === 'WAITLIST' ? 'WAITLISTED' : 'QUEUED',
        payload.waitlistReason || null,
      ]
    );

    await recordStatusHistory(client, {
      bookingId,
      fromStatus: null,
      toStatus: bookingStatus,
      toStage: bookingStage,
      user,
      reason: action === 'CONFIRM' ? 'Atomic multi-resource allocation confirmed' : action === 'WAITLIST' ? (payload.waitlistReason || 'Added to fair waitlist') : 'Saved as draft',
      metadata: { allocatedItems, weatherDecision: weather.decision, fuelStatus: fuelCheck.status },
    });

    if (payload.inquiryId) {
      await client.query(
        `UPDATE inquiries SET status = 'CONVERTED'::"InquiryStatus", lifecycle_stage = 'CONVERTED', converted_booking_id = $2::uuid, updated_at = NOW()
         WHERE id = $1::uuid AND converted_booking_id IS NULL`,
        [payload.inquiryId, bookingId]
      );
    }

    await client.query('COMMIT');

    const hindiMessage = buildHindiBookingMessage(bookingStatus, {
      farmerName: farmer.full_name,
      serviceName: svc.name,
      bookingCode,
      dateLabel: formatIstDateTime(reqStart),
      queuePosition: qPos,
    });

    await emitBookingNotification({
      eventType: `BOOKING_${bookingStatus}`,
      recipientType: 'BOOKING_MANAGER',
      recipientName: farmer.full_name,
      recipientAddress: farmer.phone,
      subject: `Booking ${bookingCode} — ${bookingStatus}`,
      message: hindiMessage,
      language: 'hi',
      sourceEntityType: 'Booking',
      sourceEntityId: bookingId,
      dedupeKey: `bkg-${bookingStatus.toLowerCase()}:${bookingCode}`,
      createdById: user?.id || null,
    });

    // When confirmed by Booking Manager, send full booking details alert to the farmer (WhatsApp + Farmer Portal IN_APP)
    let farmerAlert = null;
    if (bookingStatus === 'CONFIRMED') {
      farmerAlert = await sendFarmerBookingConfirmedAlert(
        {
          bookingId,
          bookingCode,
          farmerId: farmer.id,
          farmerName: farmer.full_name,
          phone: farmer.phone,
          villageName: field.village_name || null,
          fieldName: field.name || null,
          originalArea: field.original_area ?? null,
          originalUnit: field.original_unit || null,
          cropType: payload.cropType || field.crop_type || null,
          serviceName: svc.name,
          billingUnit: rateInfo.billingUnit || svc.billing_unit,
          includesOperator: Boolean(svc.includes_operator),
          includesFuel: Boolean(svc.includes_fuel),
          quantity: qty,
          appliedRate,
          estimatedAmount: fin?.farmerCharge ?? null,
          scheduledStart: reqStart,
          scheduledEnd: reqEnd,
          confirmedBy: user?.name || user?.email || 'Booking Manager',
          equipmentList: allocatedItems.filter((a) => a.resourceType === 'EQUIPMENT').map((a) => a.label),
          operatorList: allocatedItems.filter((a) => a.resourceType === 'OPERATOR').map((a) => a.label),
          notes: payload.notes || null,
        },
        { req, createdById: user?.id || null }
      ).catch((err) => {
        console.warn('[scheduling] Farmer confirmation alert error:', err.message);
        return null;
      });
    }

    await writeBookingAudit({
      actor: user,
      action: `BOOKING_${bookingStatus}`,
      entityType: 'Booking',
      entityId: bookingId,
      afterData: { bookingCode, status: bookingStatus, allocatedItems, estimatedCharge: fin.farmerCharge },
      req,
    });

    return {
      deduplicated: false,
      bookingId,
      code: bookingCode,
      status: bookingStatus,
      allocatedItems,
      refuelTask: refuelTaskCreated,
      financial: fin,
      weather,
      fuel: fuelCheck,
      hindiMessage,
      farmerAlert: farmerAlert
        ? {
            whatsappNotified: farmerAlert.whatsappNotified,
            farmerInAppNotified: farmerAlert.farmerInAppNotified,
          }
        : null,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Lists bookings with full joined metadata for Active, History, Calendar & Waitlist views.
 */
export async function listBookings(filters = {}) {
  const pool = getBookingPool();
  const params = [];
  const clauses = [];
  if (filters.status) {
    params.push(filters.status);
    clauses.push(`b.status::text = $${params.length}`);
  }
  if (filters.villageId) {
    params.push(filters.villageId);
    clauses.push(`fld.village_id = $${params.length}::uuid`);
  }
  if (filters.serviceId) {
    params.push(filters.serviceId);
    clauses.push(`b.service_id = $${params.length}::uuid`);
  }
  if (filters.groupBookingId) {
    params.push(filters.groupBookingId);
    clauses.push(`b.group_booking_id = $${params.length}::uuid`);
  }
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    clauses.push(`(b.code ILIKE $${params.length} OR f.full_name ILIKE $${params.length} OR fld.name ILIKE $${params.length} OR COALESCE(v.name, '') ILIKE $${params.length})`);
  }
  if (filters.dateFrom) {
    params.push(filters.dateFrom);
    clauses.push(`b.requested_start >= $${params.length}::timestamptz`);
  }
  if (filters.dateTo) {
    params.push(filters.dateTo);
    clauses.push(`b.requested_start <= $${params.length}::timestamptz`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await pool.query(
    `SELECT b.*, b.status::text AS status, b.booking_type::text AS booking_type,
            f.code AS farmer_code, f.full_name AS farmer_name, f.phone AS farmer_phone,
            fld.code AS field_code, fld.name AS field_name, fld.standardized_acres, fld.original_area, fld.original_unit::text AS original_unit,
            v.name AS village_name, v.district,
            rs.code AS service_code, rs.name AS service_name,
            pe."equipmentCode" AS primary_equipment_code, pe.name AS primary_equipment_name,
            ae."equipmentCode" AS attachment_equipment_code, ae.name AS attachment_equipment_name,
            op.code AS operator_code, op.full_name AS operator_name,
            brs.applied_rate, brs.billing_unit::text AS billing_unit, brs.estimated_amount, brs.rate_source,
            bq.queue_position, bq.status::text AS queue_status,
            gb.code AS group_booking_code
     FROM bookings b
     JOIN farmers f ON f.id = b.farmer_id
     JOIN fields fld ON fld.id = b.field_id
     LEFT JOIN villages v ON v.id = fld.village_id
     JOIN rental_services rs ON rs.id = b.service_id
     LEFT JOIN equipment pe ON pe.id = b.primary_equipment_id
     LEFT JOIN equipment ae ON ae.id = b.attachment_equipment_id
     LEFT JOIN operators op ON op.id = b.operator_id
     LEFT JOIN booking_rate_snapshots brs ON brs.booking_id = b.id
     LEFT JOIN booking_queue bq ON bq.booking_id = b.id
     LEFT JOIN group_bookings gb ON gb.id = b.group_booking_id
     ${where}
     ORDER BY b.requested_start ASC NULLS LAST, b.created_at DESC
     LIMIT 200`,
    params
  );
  return rows;
}

export async function getBookingDetail(bookingId) {
  const pool = getBookingPool();
  const [bkg, allocs, hist, resvs, refuels, decisions] = await Promise.all([
    pool.query(
      `SELECT b.*, b.status::text AS status, b.booking_type::text AS booking_type,
              f.code AS farmer_code, f.full_name AS farmer_name, f.phone AS farmer_phone,
              fld.name AS field_name, fld.standardized_acres, fld.original_area, fld.original_unit::text AS original_unit,
              fld.latitude, fld.longitude, fld.geojson_polygon, fld.map_estimated_acres, fld.area_verified,
              v.name AS village_name, v.district,
              rs.code AS service_code, rs.name AS service_name, rs.includes_operator, rs.includes_fuel,
              pe."equipmentCode" AS primary_equipment_code, pe.name AS primary_equipment_name,
              ae."equipmentCode" AS attachment_equipment_code, ae.name AS attachment_equipment_name,
              op.code AS operator_code, op.full_name AS operator_name,
              brs.applied_rate, brs.billing_unit::text AS billing_unit, brs.estimated_amount, brs.rate_source,
              bq.queue_position, bq.priority_score, bq.status::text AS queue_status
       FROM bookings b
       JOIN farmers f ON f.id = b.farmer_id
       JOIN fields fld ON fld.id = b.field_id
       LEFT JOIN villages v ON v.id = fld.village_id
       JOIN rental_services rs ON rs.id = b.service_id
       LEFT JOIN equipment pe ON pe.id = b.primary_equipment_id
       LEFT JOIN equipment ae ON ae.id = b.attachment_equipment_id
       LEFT JOIN operators op ON op.id = b.operator_id
       LEFT JOIN booking_rate_snapshots brs ON brs.booking_id = b.id
       LEFT JOIN booking_queue bq ON bq.booking_id = b.id
       WHERE b.id = $1::uuid`,
      [bookingId]
    ),
    pool.query(`SELECT * FROM resource_allocations WHERE booking_id = $1::uuid ORDER BY start_time ASC`, [bookingId]),
    pool.query(`SELECT * FROM booking_status_history WHERE booking_id = $1::uuid ORDER BY created_at DESC`, [bookingId]),
    pool.query(`SELECT * FROM booking_stock_reservations WHERE booking_id = $1::uuid ORDER BY created_at DESC`, [bookingId]),
    pool.query(`SELECT * FROM booking_refuel_tasks WHERE booking_id = $1::uuid ORDER BY created_at DESC`, [bookingId]),
    pool.query(`SELECT * FROM scheduling_decisions WHERE booking_id = $1::uuid ORDER BY created_at DESC`, [bookingId]),
  ]);
  if (!bkg.rows.length) throw Errors.notFound('Booking not found');
  return {
    ...bkg.rows[0],
    allocations: allocs.rows,
    statusHistory: hist.rows,
    stockReservations: resvs.rows,
    refuelTasks: refuels.rows,
    schedulingDecisions: decisions.rows,
  };
}

/**
 * Cancels a booking and atomically releases ALL resource allocations + stock/diesel reservations!
 */
export async function cancelBooking(bookingId, { reason }, user, req) {
  const pool = getBookingPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const bRes = await client.query(`SELECT * FROM bookings WHERE id = $1::uuid FOR UPDATE`, [bookingId]);
    if (!bRes.rows.length) throw Errors.notFound('Booking not found');
    const b = bRes.rows[0];
    if (b.status === 'CANCELLED') throw Errors.conflict('Booking is already cancelled.', 'ALREADY_CANCELLED');
    if (b.status === 'COMPLETED') throw Errors.conflict('Completed bookings cannot be cancelled.', 'CANNOT_CANCEL_COMPLETED');

    await client.query(
      `UPDATE bookings SET status = 'CANCELLED'::"BookingStatus", booking_stage = 'CANCELLED', cancellation_reason = $2, updated_at = NOW() WHERE id = $1::uuid`,
      [bookingId, reason || 'Cancelled by manager']
    );
    await client.query(
      `UPDATE resource_allocations SET status = 'RELEASED'::resource_allocation_status, notes = COALESCE(notes, '') || $2, updated_at = NOW()
       WHERE booking_id = $1::uuid AND status = 'ACTIVE'`,
      [bookingId, ` | Released due to cancellation: ${reason || 'Manager action'}`]
    );

    // Release active diesel & spare-part reservations safely
    const resvs = await client.query(
      `SELECT * FROM booking_stock_reservations WHERE booking_id = $1::uuid AND status = 'ACTIVE' FOR UPDATE`,
      [bookingId]
    );
    for (const r of resvs.rows) {
      if (r.resource_kind === 'DIESEL_DEPOT') {
        await client.query(
          `UPDATE diesel_depot_stock SET reserved_litres = GREATEST(0, reserved_litres - $2), updated_at = NOW() WHERE id = $1::uuid`,
          [r.resource_ref_id, r.quantity_reserved]
        );
      }
      await client.query(`UPDATE booking_stock_reservations SET status = 'RELEASED', updated_at = NOW() WHERE id = $1::uuid`, [r.id]);
    }

    await client.query(`UPDATE booking_refuel_tasks SET status = 'CANCELLED', updated_at = NOW() WHERE booking_id = $1::uuid AND status = 'PLANNED'`, [bookingId]);
    await client.query(`UPDATE booking_queue SET status = 'CANCELLED'::"QueueStatus", updated_at = NOW() WHERE booking_id = $1::uuid`, [bookingId]);

    await recordStatusHistory(client, {
      bookingId,
      fromStatus: b.status,
      toStatus: 'CANCELLED',
      toStage: 'CANCELLED',
      user,
      reason: reason || 'Cancelled by manager',
      metadata: { releasedReservations: resvs.rowCount },
    });

    await client.query('COMMIT');
    await writeBookingAudit({ actor: user, action: 'BOOKING_CANCELLED', entityType: 'Booking', entityId: bookingId, reason, req });
    return { cancelled: true, bookingCode: b.code, releasedReservations: resvs.rowCount };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Completes a booking and automatically creates a linked Straw Reaper follow-up request
 * when a Combine Harvester job completes (idempotent, never auto-confirms!).
 */
export async function completeBooking(bookingId, { actualQuantity = null, createStrawReaperFollowUp = true }, user) {
  const pool = getBookingPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const bRes = await client.query(
      `SELECT b.*, rs.code AS service_code, f.full_name AS farmer_name, fld.standardized_acres
       FROM bookings b
       JOIN rental_services rs ON rs.id = b.service_id
       JOIN farmers f ON f.id = b.farmer_id
       JOIN fields fld ON fld.id = b.field_id
       WHERE b.id = $1::uuid FOR UPDATE OF b`,
      [bookingId]
    );
    if (!bRes.rows.length) throw Errors.notFound('Booking not found');
    const b = bRes.rows[0];
    if (b.status === 'COMPLETED') throw Errors.conflict('Booking already completed', 'ALREADY_COMPLETED');

    await client.query(
      `UPDATE bookings SET status = 'COMPLETED'::"BookingStatus", booking_stage = 'COMPLETED', actual_completed_at = NOW(), updated_at = NOW() WHERE id = $1::uuid`,
      [bookingId]
    );
    await client.query(`UPDATE booking_queue SET status = 'COMPLETED'::"QueueStatus", updated_at = NOW() WHERE booking_id = $1::uuid`, [bookingId]);
    await recordStatusHistory(client, { bookingId, fromStatus: b.status, toStatus: 'COMPLETED', toStage: 'COMPLETED', user, reason: 'Job completed' });

    let linkedFollowUp = null;
    if (b.service_code === 'SVC-HARVESTER' && createStrawReaperFollowUp) {
      const existingLink = await client.query(`SELECT id, code FROM linked_bookings WHERE source_booking_id = $1::uuid LIMIT 1`, [bookingId]);
      if (!existingLink.rows.length) {
        const srSvc = await client.query(`SELECT * FROM rental_services WHERE code = 'SVC-STRAW-REAPER' LIMIT 1`);
        if (srSvc.rows.length) {
          const childId = uuid();
          const childCode = newCode('BKG');
          const acres = Number(actualQuantity || b.estimated_quantity || b.standardized_acres || 1);
          const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
          const durMins = Math.max(60, Math.ceil((acres / Number(srSvc.rows[0].productivity_per_hour || 1.5)) * 60));
          const end = new Date(start.getTime() + durMins * 60 * 1000);

          await client.query(
            `INSERT INTO bookings (
              id, code, booking_type, status, booking_stage, farmer_id, field_id, service_id,
              estimated_quantity, estimated_duration_mins, requested_start, requested_end,
              original_request_at, crop_type, urgency, notes, created_by_user_id, created_at, updated_at
            ) VALUES (
              $1::uuid, $2, 'FOLLOW_UP'::"BookingType", 'PENDING'::"BookingStatus", 'PENDING_ALLOCATION',
              $3::uuid, $4::uuid, $5::uuid, $6, $7, $8::timestamptz, $9::timestamptz,
              NOW(), $10, 'NORMAL', $11, $12, NOW(), NOW()
            )`,
            [
              childId,
              childCode,
              b.farmer_id,
              b.field_id,
              srSvc.rows[0].id,
              acres,
              durMins,
              start.toISOString(),
              end.toISOString(),
              b.crop_type,
              `Auto-linked Straw Reaper follow-up after harvester booking ${b.code}. Configure rate before confirming.`,
              user?.id || null,
            ]
          );
          const lCode = newCode('LNK');
          await client.query(
            `INSERT INTO linked_bookings (id, code, source_booking_id, child_booking_id, link_type, actual_harvested_acres, status, reason, created_at, updated_at)
             VALUES ($1::uuid, $2, $3::uuid, $4::uuid, 'STRAW_REAPER_AFTER_HARVEST'::"LinkedBookingType", $5, 'PENDING_RATE'::"LinkedBookingStatus", 'Harvest completed — Straw Reaper follow-up requested', NOW(), NOW())`,
            [uuid(), lCode, bookingId, childId, acres]
          );
          linkedFollowUp = { linkCode: lCode, childBookingId: childId, childBookingCode: childCode, acres };
        }
      }
    }

    await client.query('COMMIT');
    return { completed: true, bookingCode: b.code, linkedFollowUp };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// =========================================================================
// FAIR QUEUE & WAITLIST + CALENDAR TIMELINE + RESCHEDULING
// =========================================================================

export async function getFairQueue() {
  const pool = getBookingPool();
  const { rows } = await pool.query(
    `SELECT bq.*, bq.status::text AS queue_status,
            b.code AS booking_code, b.status::text AS booking_status, b.urgency, b.weather_decision,
            b.requested_start, b.estimated_quantity, b.crop_type,
            f.full_name AS farmer_name, f.phone AS farmer_phone,
            fld.name AS field_name, v.name AS village_name,
            rs.name AS service_name,
            gb.code AS group_booking_code
     FROM booking_queue bq
     JOIN bookings b ON b.id = bq.booking_id
     JOIN farmers f ON f.id = b.farmer_id
     JOIN fields fld ON fld.id = b.field_id
     LEFT JOIN villages v ON v.id = fld.village_id
     JOIN rental_services rs ON rs.id = b.service_id
     LEFT JOIN group_bookings gb ON gb.id = b.group_booking_id
     WHERE bq.status IN ('QUEUED', 'WAITLISTED', 'PROMOTED')
     ORDER BY bq.priority_score DESC, bq.original_request_at ASC`
  );
  return rows;
}

export async function overrideQueuePriority(queueId, { priorityScore, reason }, user, req) {
  if (!['SUPER_ADMIN', 'FLEET_MANAGER'].includes(user?.role)) {
    throw Errors.forbidden('Only Super Admin or Fleet Manager can override fair queue priority.', 'PRIORITY_OVERRIDE_FORBIDDEN');
  }
  if (!reason || reason.trim().length < 5) {
    throw Errors.badRequest('A documented audit reason (min 5 chars) is required for queue priority overrides.', 'REASON_REQUIRED');
  }
  const pool = getBookingPool();
  const { rows } = await pool.query(
    `UPDATE booking_queue
     SET priority_score = $2, override_reason = $3, priority_override_by = $4, priority_override_at = NOW(), updated_at = NOW()
     WHERE id = $1::uuid
     RETURNING *`,
    [queueId, Number(priorityScore), reason.trim(), user?.email || user?.id]
  );
  if (!rows.length) throw Errors.notFound('Queue entry not found');
  await writeBookingAudit({ actor: user, action: 'QUEUE_PRIORITY_OVERRIDDEN', entityType: 'BookingQueue', entityId: queueId, reason, afterData: rows[0], req });
  return rows[0];
}

export async function getSchedulingTimeline({ dateFrom, dateTo } = {}) {
  const pool = getBookingPool();
  const startIso = dateFrom || new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const endIso = dateTo || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const [allocsRes, equipmentRes, operatorsRes, leavesRes, villagesRes, breaksRes] = await Promise.all([
    pool.query(
      `SELECT ra.*, ra.resource_type::text AS resource_type, ra.allocation_type::text AS allocation_type, ra.status::text AS status,
              b.code AS booking_code, f.full_name AS farmer_name, fld.name AS field_name, v.name AS village_name,
              rs.name AS service_name, b.weather_decision
       FROM resource_allocations ra
       LEFT JOIN bookings b ON b.id = ra.booking_id
       LEFT JOIN farmers f ON f.id = b.farmer_id
       LEFT JOIN fields fld ON fld.id = b.field_id
       LEFT JOIN villages v ON v.id = fld.village_id
       LEFT JOIN rental_services rs ON rs.id = b.service_id
       WHERE ra.status = 'ACTIVE'
         AND ra.end_time >= $1::timestamptz
         AND ra.start_time <= $2::timestamptz
       ORDER BY ra.start_time ASC`,
      [startIso, endIso]
    ),
    pool.query(
      `SELECT e.id, e."equipmentCode", e.name, e.category::text AS category, e.condition::text AS condition,
              et.code AS type_code, fc.current_estimated_l, fc.min_reserve_l, fc.home_village_id,
              v.name AS home_village_name, v.latitude, v.longitude
       FROM equipment e
       LEFT JOIN equipment_types et ON et.id = e."equipmentTypeId"
       LEFT JOIN equipment_fuel_configs fc ON fc.equipment_id = e.id
       LEFT JOIN villages v ON v.id = fc.home_village_id
       WHERE e."isActive" = true
       ORDER BY e.category, e."equipmentCode"`
    ),
    pool.query(`SELECT id, code, full_name, phone, home_village_id FROM operators WHERE is_active = true ORDER BY code`),
    pool.query(
      `SELECT ol.*, o.code AS operator_code, o.full_name AS operator_name
       FROM operator_leaves ol JOIN operators o ON o.id = ol.operator_id
       WHERE ol.status = 'APPROVED' AND ol.end_time >= $1::timestamptz AND ol.start_time <= $2::timestamptz`,
      [startIso, endIso]
    ),
    pool.query(`SELECT id, code, name, district, latitude, longitude FROM villages WHERE is_active = true ORDER BY name`),
    pool.query(
      `SELECT br.*, e."equipmentCode", e.name AS equipment_name
       FROM breakdown_reports br JOIN equipment e ON e.id = br."equipmentId"
       WHERE br."resolvedAt" IS NULL ORDER BY br."reportedAt" DESC`
    ),
  ]);

  return {
    window: { start: startIso, end: endIso },
    allocations: allocsRes.rows,
    equipment: equipmentRes.rows,
    operators: operatorsRes.rows,
    operatorLeaves: leavesRes.rows,
    villages: villagesRes.rows,
    activeBreakdowns: breaksRes.rows,
  };
}

export async function rescheduleBooking(bookingId, { newStart, newEnd, trigger = 'MANUAL', reason }, user, req) {
  const pool = getBookingPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const bRes = await client.query(`SELECT * FROM bookings WHERE id = $1::uuid FOR UPDATE`, [bookingId]);
    if (!bRes.rows.length) throw Errors.notFound('Booking not found');
    const b = bRes.rows[0];
    const startDate = new Date(newStart);
    const endDate = newEnd ? new Date(newEnd) : new Date(startDate.getTime() + Number(b.estimated_duration_mins || 120) * 60 * 1000);
    if (endDate <= startDate) throw Errors.badRequest('Invalid reschedule window');

    // Re-validate all active allocations on this booking before persisting!
    const existingAllocs = await client.query(`SELECT * FROM resource_allocations WHERE booking_id = $1::uuid AND status = 'ACTIVE'`, [bookingId]);
    for (const a of existingAllocs.rows) {
      const clash = await client.query(
        `SELECT reference_id, start_time, end_time FROM resource_allocations
         WHERE resource_type = $1::"AllocationResourceType" AND resource_id = $2::uuid
           AND status = 'ACTIVE' AND booking_id IS DISTINCT FROM $3::uuid
           AND start_time < $5::timestamptz AND end_time > $4::timestamptz LIMIT 1`,
        [a.resource_type, a.resource_id, bookingId, startDate.toISOString(), endDate.toISOString()]
      );
      if (clash.rows.length) {
        throw Errors.conflict(`Cannot reschedule: ${a.resource_label || a.resource_type} conflicts with ${clash.rows[0].reference_id || 'another active booking'}.`, 'RESCHEDULE_CONFLICT');
      }
    }

    await client.query(
      `INSERT INTO reschedule_history (id, booking_id, trigger, previous_start, previous_end, new_start, new_end, preserved_priority, preserved_rate, reason, performed_by_user_id)
       VALUES ($1::uuid, $2::uuid, $3::"RescheduleTrigger", $4::timestamptz, $5::timestamptz, $6::timestamptz, $7::timestamptz, true, true, $8, $9)`,
      [uuid(), bookingId, trigger, b.requested_start, b.requested_end, startDate.toISOString(), endDate.toISOString(), reason || 'Manager reschedule', user?.id || null]
    );

    await client.query(`UPDATE resource_allocations SET start_time = $2::timestamptz, end_time = $3::timestamptz, updated_at = NOW() WHERE booking_id = $1::uuid AND status = 'ACTIVE'`, [bookingId, startDate.toISOString(), endDate.toISOString()]);
    await client.query(`UPDATE bookings SET requested_start = $2::timestamptz, requested_end = $3::timestamptz, status = CASE WHEN status = 'RESCHEDULE_REQUIRED' THEN 'CONFIRMED'::"BookingStatus" ELSE status END, updated_at = NOW() WHERE id = $1::uuid`, [bookingId, startDate.toISOString(), endDate.toISOString()]);

    await recordStatusHistory(client, {
      bookingId,
      fromStatus: b.status,
      toStatus: b.status,
      user,
      reason: `Rescheduled (${trigger}): ${reason || 'Moved slot'}`,
      metadata: { previousStart: b.requested_start, newStart: startDate.toISOString() },
    });

    await client.query('COMMIT');
    await writeBookingAudit({ actor: user, action: 'BOOKING_RESCHEDULED', entityType: 'Booking', entityId: bookingId, reason, req });
    return { rescheduled: true, newStart: startDate.toISOString(), newEnd: endDate.toISOString() };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function createFulfillmentRequest(payload, user) {
  const pool = getBookingPool();
  const id = uuid();
  const code = newCode('FLF');
  const { rows } = await pool.query(
    `INSERT INTO fulfillment_requests (
      id, request_code, booking_id, resource_type, resource_ref_id, resource_label,
      missing_quantity, unit, priority, status, suggested_action, notes, created_by_id
    ) VALUES (
      $1::uuid, $2, $3::uuid, $4, $5::uuid, $6, $7, $8, $9, 'OPEN', $10, $11, $12
    ) RETURNING *`,
    [
      id,
      code,
      payload.bookingId || null,
      payload.resourceType,
      payload.resourceRefId || null,
      payload.resourceLabel,
      payload.missingQuantity ?? null,
      payload.unit || null,
      payload.priority || 'HIGH',
      payload.suggestedAction || null,
      payload.notes || null,
      user?.id || null,
    ]
  );
  await emitBookingNotification({
    eventType: 'FULFILLMENT_REQUIRED',
    recipientType: 'INVENTORY_MANAGER',
    recipientName: 'Inventory Manager',
    subject: `Fulfillment ${code}: ${payload.resourceLabel}`,
    message: `Booking module flagged shortage of ${payload.resourceLabel}${payload.missingQuantity ? ` (${payload.missingQuantity} ${payload.unit || ''})` : ''}.`,
    language: 'en',
    sourceEntityType: 'FulfillmentRequest',
    sourceEntityId: id,
    createdById: user?.id || null,
  });
  return rows[0];
}

export async function getOperationalReports() {
  const pool = getBookingPool();
  const [byService, byVillage, byStatus, groupProgress, travelStats, rescheduleCount, linkedRes] = await Promise.all([
    pool.query(
      `SELECT rs.name AS service, rs.code, COUNT(b.id)::int AS bookings,
              COALESCE(SUM(b.estimated_quantity), 0)::numeric AS total_qty,
              COALESCE(SUM(brs.estimated_amount), 0)::numeric AS estimated_revenue,
              COALESCE(SUM(b.internal_cost_estimate), 0)::numeric AS internal_cost
       FROM rental_services rs
       LEFT JOIN bookings b ON b.service_id = rs.id
       LEFT JOIN booking_rate_snapshots brs ON brs.booking_id = b.id
       GROUP BY rs.id, rs.name, rs.code ORDER BY bookings DESC`
    ),
    pool.query(
      `SELECT COALESCE(v.name, 'Unassigned') AS village, COALESCE(v.district, '') AS district,
              COUNT(b.id)::int AS bookings,
              COALESCE(SUM(fld.standardized_acres), 0)::numeric AS total_acres,
              COALESCE(SUM(brs.estimated_amount), 0)::numeric AS estimated_revenue
       FROM bookings b
       JOIN fields fld ON fld.id = b.field_id
       LEFT JOIN villages v ON v.id = fld.village_id
       LEFT JOIN booking_rate_snapshots brs ON brs.booking_id = b.id
       GROUP BY v.name, v.district ORDER BY bookings DESC`
    ),
    pool.query(`SELECT status::text AS status, COUNT(*)::int AS count FROM bookings GROUP BY status ORDER BY count DESC`),
    pool.query(
      `SELECT gb.code, fg.name AS group_name, rs.name AS service_name,
              gb.total_estimated_acres, gb.total_estimated_amount,
              COUNT(b.id)::int AS child_count,
              COUNT(*) FILTER (WHERE b.status = 'CONFIRMED')::int AS confirmed,
              COUNT(*) FILTER (WHERE b.status = 'WAITLISTED')::int AS waitlisted,
              COUNT(*) FILTER (WHERE b.status = 'COMPLETED')::int AS completed
       FROM group_bookings gb
       JOIN farmer_groups fg ON fg.id = gb.farmer_group_id
       JOIN rental_services rs ON rs.id = gb.service_id
       LEFT JOIN bookings b ON b.group_booking_id = gb.id
       GROUP BY gb.id, fg.name, rs.name ORDER BY gb.created_at DESC`
    ),
    pool.query(
      `SELECT COUNT(*)::int AS total_with_travel,
              COALESCE(AVG(travel_before_minutes), 0)::numeric AS avg_travel_before_mins
       FROM bookings WHERE status IN ('CONFIRMED', 'IN_PROGRESS', 'COMPLETED')`
    ),
    pool.query(`SELECT COUNT(*)::int AS total_reschedules FROM reschedule_history`),
    pool.query(
      `SELECT lb.*, sb.code AS source_booking_code, cb.code AS child_booking_code, cb.status::text AS child_status
       FROM linked_bookings lb
       JOIN bookings sb ON sb.id = lb.source_booking_id
       JOIN bookings cb ON cb.id = lb.child_booking_id
       ORDER BY lb.created_at DESC`
    ),
  ]);

  return {
    byService: byService.rows,
    byVillage: byVillage.rows,
    byStatus: byStatus.rows,
    groupProgress: groupProgress.rows,
    travelStats: travelStats.rows[0],
    totalReschedules: rescheduleCount.rows[0].total_reschedules,
    linkedBookings: linkedRes.rows,
  };
}
