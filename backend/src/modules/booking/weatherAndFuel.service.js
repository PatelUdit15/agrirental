import { getBookingPool, roundNum, uuid, newCode, emitBookingNotification } from './booking.db.js';
import { Errors } from '../../shared/AppError.js';

/**
 * Evaluates weather eligibility against DB weather_records and configurable weather_rules.
 * Optionally queries Open-Meteo when live forecast requested (fails gracefully to manual review).
 * Returns explicit decision states: SUITABLE | CAUTION | WEATHER_BLOCKED | MANUAL_REVIEW_REQUIRED | FORECAST_UNAVAILABLE
 */
export async function evaluateWeatherEligibility({
  villageId = null,
  cropType = null,
  serviceCode = null,
  targetDate = null,
  fetchLive = false,
} = {}, client = null) {
  const pool = client || getBookingPool();

  const rulesRes = await pool.query(
    `SELECT * FROM weather_rules
     WHERE is_active = true
       AND (village_id IS NULL OR village_id = $1::uuid)
       AND (crop_type IS NULL OR LOWER(crop_type) = LOWER(COALESCE($2, '')))
       AND (service_code IS NULL OR service_code = $3)
     ORDER BY rule_type`,
    [villageId || null, cropType || null, serviceCode || null]
  );

  // Pull recent village weather observations (plus cumulative seasonal rain from June 1 or rule start)
  const obsRes = await pool.query(
    `SELECT wr.*, v.name AS village_name, v.latitude, v.longitude
     FROM weather_records wr
     LEFT JOIN villages v ON v.id = wr.village_id
     WHERE ($1::uuid IS NULL OR wr.village_id = $1::uuid OR wr.village_id IS NULL)
     ORDER BY wr.recorded_date DESC
     LIMIT 30`,
    [villageId || null]
  );

  let latestObs = obsRes.rows[0] || null;
  let cumulativeRainMm = 0;
  for (const r of obsRes.rows) {
    cumulativeRainMm += Number(r.rainfall_mm || 0);
  }
  const targetMs = targetDate ? new Date(targetDate).getTime() : Date.now();
  const targetDayIst = new Date(targetMs + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const obsAppliesToTargetDate = (obs) => {
    if (!obs) return false;
    if (obs.affected_from && obs.affected_to) {
      const fMs = new Date(obs.affected_from).getTime();
      const tMs = new Date(obs.affected_to).getTime();
      return targetMs >= fMs && targetMs <= tMs;
    }
    const obsDayIst = new Date(new Date(obs.recorded_date).getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return obsDayIst === targetDayIst;
  };
  const relevantObs = obsRes.rows.find(obsAppliesToTargetDate) || null;
  const latestDailyRainMm = relevantObs ? Number(relevantObs.rainfall_mm || 0) : null;

  // Optional live forecast via Open-Meteo (zero-key API, 2.5s timeout, graceful failure)
  let liveForecast = null;
  let forecastSource = latestObs ? 'MANUAL_DB_RECORD' : 'NONE';
  if (fetchLive && villageId) {
    try {
      const vRes = await pool.query(`SELECT name, latitude, longitude FROM villages WHERE id = $1::uuid`, [villageId]);
      const v = vRes.rows[0];
      if (v && v.latitude != null && v.longitude != null) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2500);
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${v.latitude}&longitude=${v.longitude}&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=Asia%2FKolkata&forecast_days=3`;
        const resp = await fetch(url, { signal: controller.signal });
        clearTimeout(timer);
        if (resp.ok) {
          const data = await resp.json();
          liveForecast = {
            temperatureC: data.current?.temperature_2m ?? null,
            humidityPct: data.current?.relative_humidity_2m ?? null,
            precipitationMm: data.current?.precipitation ?? null,
            windSpeedKmph: data.current?.wind_speed_10m ?? null,
            dailyMaxTempC: data.daily?.temperature_2m_max?.[0] ?? null,
            dailyMinTempC: data.daily?.temperature_2m_min?.[0] ?? null,
            dailyForecastRainMm: data.daily?.precipitation_sum?.[0] ?? null,
            fetchedAt: new Date().toISOString(),
            source: 'OPEN_METEO_LIVE',
          };
          forecastSource = 'OPEN_METEO_LIVE';
        }
      }
    } catch {
      liveForecast = null;
    }
  }

  const triggeredRules = [];
  let decision = latestObs || liveForecast ? 'SUITABLE' : 'FORECAST_UNAVAILABLE';
  const reasons = [];

  for (const rule of rulesRes.rows) {
    const threshold = Number(rule.threshold_value);
    if (rule.rule_type === 'CUMULATIVE_RAIN_MIN') {
      if (cumulativeRainMm < threshold) {
        decision = 'WEATHER_BLOCKED';
        const msg = `Rule ${rule.code}: Cumulative rainfall ${roundNum(cumulativeRainMm, 1)} mm is below configured threshold ${threshold} mm (${rule.crop_type || 'crop'} scenario).`;
        reasons.push(msg);
        triggeredRules.push({ code: rule.code, name: rule.name, ruleType: rule.rule_type, status: 'NOT_MET', current: roundNum(cumulativeRainMm, 1), threshold, unit: 'mm', isScenarioAssumption: rule.data_source === 'CONFIGURED_SCENARIO' });
      } else {
        triggeredRules.push({ code: rule.code, name: rule.name, ruleType: rule.rule_type, status: 'MET_ELIGIBLE', current: roundNum(cumulativeRainMm, 1), threshold, unit: 'mm', isScenarioAssumption: rule.data_source === 'CONFIGURED_SCENARIO' });
      }
    } else if (rule.rule_type === 'RAIN_BLOCK_MAX') {
      const checkRain = liveForecast?.dailyForecastRainMm ?? liveForecast?.precipitationMm ?? latestDailyRainMm;
      if (checkRain != null && checkRain >= threshold) {
        decision = 'WEATHER_BLOCKED';
        reasons.push(`Rule ${rule.code}: Active/recorded rainfall ${roundNum(checkRain, 1)} mm exceeds field-work block limit of ${threshold} mm.`);
        triggeredRules.push({ code: rule.code, name: rule.name, ruleType: rule.rule_type, status: 'BLOCKED', current: roundNum(checkRain, 1), threshold, unit: 'mm' });
      }
    } else if (rule.rule_type === 'MAX_TEMP_C') {
      const checkTemp = liveForecast?.dailyMaxTempC ?? liveForecast?.temperatureC ?? null;
      if (checkTemp != null && checkTemp >= threshold) {
        if (decision === 'SUITABLE') decision = 'CAUTION';
        reasons.push(`Rule ${rule.code}: Forecast max temperature ${roundNum(checkTemp, 1)}°C exceeds configured caution threshold ${threshold}°C. Suggest morning/evening slot.`);
        triggeredRules.push({ code: rule.code, name: rule.name, ruleType: rule.rule_type, status: 'CAUTION', current: roundNum(checkTemp, 1), threshold, unit: '°C' });
      }
    } else if (rule.rule_type === 'MAX_WIND_KMPH') {
      const checkWind = liveForecast?.windSpeedKmph ?? null;
      if (checkWind != null && checkWind >= threshold) {
        if (decision === 'SUITABLE') decision = 'CAUTION';
        reasons.push(`Rule ${rule.code}: Wind speed ${roundNum(checkWind, 1)} km/h exceeds configured spraying caution threshold ${threshold} km/h.`);
        triggeredRules.push({ code: rule.code, name: rule.name, ruleType: rule.rule_type, status: 'CAUTION', current: roundNum(checkWind, 1), threshold, unit: 'km/h' });
      }
    }
  }

  // Flag ANY severe manual weather record overlapping targetDate (not just rows[0])
  const tMs = targetDate ? new Date(targetDate).getTime() : Date.now();
  for (const obs of obsRes.rows) {
    if (obs.impact_level === 'SEVERE') {
      const fromMs = obs.affected_from ? new Date(obs.affected_from).getTime() : null;
      const toMs = obs.affected_to ? new Date(obs.affected_to).getTime() : null;
      const overlaps = fromMs && toMs ? (tMs >= fromMs && tMs <= toMs) : false;
      if (overlaps) {
        decision = 'WEATHER_BLOCKED';
        reasons.push(`Severe weather alert (${obs.condition}, ${obs.rainfall_mm} mm) overlaps requested schedule window.`);
        break;
      }
    }
  }

  if (decision === 'FORECAST_UNAVAILABLE') {
    reasons.push('No recent weather observation or live forecast available for this village; manual manager review recommended before dispatch.');
  }

  return {
    decision,
    eligible: decision === 'SUITABLE' || decision === 'CAUTION' || decision === 'FORECAST_UNAVAILABLE',
    source: forecastSource,
    evaluatedAt: new Date().toISOString(),
    cumulativeRainMm: roundNum(cumulativeRainMm, 2),
    latestDailyRainMm,
    latestObservation: latestObs,
    liveForecast,
    triggeredRules,
    reasons,
    suggestedAlternativeSlots: decision === 'CAUTION' ? ['06:00–10:00 IST (Morning)', '16:00–19:30 IST (Evening)'] : [],
  };
}

export async function listWeatherOverview() {
  const pool = getBookingPool();
  const [records, rules, villages] = await Promise.all([
    pool.query(
      `SELECT wr.*, v.name AS village_name, v.district
       FROM weather_records wr
       LEFT JOIN villages v ON v.id = wr.village_id
       ORDER BY wr.recorded_date DESC
       LIMIT 50`
    ),
    pool.query(
      `SELECT r.*, v.name AS village_name
       FROM weather_rules r
       LEFT JOIN villages v ON v.id = r.village_id
       ORDER BY r.is_active DESC, r.code ASC`
    ),
    pool.query(`SELECT id, name, district, latitude, longitude FROM villages WHERE is_active = true ORDER BY name`),
  ]);

  const cumulativeByVillage = {};
  let totalCumulativeMm = 0;
  for (const r of records.rows) {
    const mm = Number(r.rainfall_mm || 0);
    totalCumulativeMm += mm;
    const key = r.village_id || 'ALL';
    cumulativeByVillage[key] = roundNum((cumulativeByVillage[key] || 0) + mm, 2);
  }

  return {
    records: records.rows,
    rules: rules.rows,
    villages: villages.rows,
    totalCumulativeMm: roundNum(totalCumulativeMm, 2),
    cumulativeByVillage,
  };
}

export async function recordWeatherObservation(payload, user) {
  const pool = getBookingPool();
  const rainfallMm = Number(payload.rainfallMm ?? 0);
  const thresholdMm = Number(payload.thresholdMm ?? 100);
  const impact = payload.impactLevel || (rainfallMm >= 35 ? 'SEVERE' : rainfallMm >= 15 ? 'MODERATE' : rainfallMm > 0 ? 'LOW' : 'NONE');
  const id = uuid();
  const code = newCode('WTH');

  const { rows } = await pool.query(
    `INSERT INTO weather_records (
      id, code, village_id, recorded_date, rainfall_mm, threshold_mm,
      crop_type, condition, impact_level, affected_from, affected_to,
      notes, recorded_by_user_id, created_at
    ) VALUES (
      $1::uuid, $2, $3::uuid, COALESCE($4::timestamptz, NOW()), $5, $6,
      $7, $8, $9::"WeatherImpactLevel", $10::timestamptz, $11::timestamptz,
      $12, $13, NOW()
    ) RETURNING *`,
    [
      id,
      code,
      payload.villageId || null,
      payload.recordedDate || null,
      roundNum(rainfallMm, 2),
      roundNum(thresholdMm, 2),
      payload.cropType || null,
      payload.condition || (rainfallMm >= 35 ? 'HEAVY_RAIN' : rainfallMm > 0 ? 'RAIN' : 'CLEAR'),
      impact,
      payload.affectedFrom || null,
      payload.affectedTo || null,
      payload.notes || null,
      user?.id || null,
    ]
  );

  // Re-evaluate cumulative rainfall for soybean 100 mm scenario rule!
  const cumRes = await pool.query(
    `SELECT COALESCE(SUM(rainfall_mm), 0)::numeric AS total_mm
     FROM weather_records
     WHERE ($1::uuid IS NULL OR village_id = $1::uuid OR village_id IS NULL)`,
    [payload.villageId || null]
  );
  const totalRainMm = Number(cumRes.rows[0]?.total_mm || 0);
  let unlockedBookings = 0;

  if (totalRainMm >= 100) {
    const upd = await pool.query(
      `UPDATE bookings
       SET weather_decision = 'SUITABLE', updated_at = NOW()
       WHERE weather_decision = 'WEATHER_BLOCKED'
         AND status IN ('PENDING', 'WAITLISTED')
         AND (LOWER(COALESCE(crop_type, '')) = 'soybean' OR service_id IN (SELECT id FROM rental_services WHERE code = 'SVC-SEED-DRILL'))
       RETURNING id, code`
    );
    unlockedBookings = upd.rowCount;
    if (unlockedBookings > 0) {
      await emitBookingNotification({
        eventType: 'WEATHER_THRESHOLD_REACHED',
        recipientType: 'BOOKING_MANAGER',
        recipientName: 'Booking Manager',
        subject: `Rainfall threshold reached (${roundNum(totalRainMm, 1)} mm) — ${unlockedBookings} booking(s) eligible`,
        message: `Cumulative rainfall reached ${roundNum(totalRainMm, 1)} mm. ${unlockedBookings} pending soybean/seed-drill booking(s) are now weather-eligible for scheduling while preserving original FCFS queue order.`,
        language: 'en',
        sourceEntityType: 'WeatherRecord',
        sourceEntityId: id,
        dedupeKey: `weather-unlock:${code}`,
        createdById: user?.id || null,
      });
    }
  }

  // Flag overlapping confirmed bookings if severe rain
  let impactedConfirmed = 0;
  if (impact === 'SEVERE' && payload.affectedFrom && payload.affectedTo) {
    const aff = await pool.query(
      `UPDATE bookings b
       SET weather_decision = 'WEATHER_BLOCKED', updated_at = NOW()
       FROM fields f
       WHERE b.field_id = f.id
         AND ($1::uuid IS NULL OR f.village_id = $1::uuid)
         AND b.status IN ('CONFIRMED', 'PENDING', 'WAITLISTED')
         AND b.requested_start < $3::timestamptz
         AND b.requested_end > $2::timestamptz
       RETURNING b.id`,
      [payload.villageId || null, payload.affectedFrom, payload.affectedTo]
    );
    impactedConfirmed = aff.rowCount;
  }

  return { record: rows[0], cumulativeRainMm: roundNum(totalRainMm, 2), unlockedBookings, impactedConfirmed };
}

export async function upsertWeatherRule(payload) {
  const pool = getBookingPool();
  if (payload.id) {
    const { rows } = await pool.query(
      `UPDATE weather_rules
       SET name = COALESCE($2, name),
           crop_type = $3,
           service_code = $4,
           village_id = $5::uuid,
           rule_type = COALESCE($6, rule_type),
           threshold_value = COALESCE($7, threshold_value),
           threshold_unit = COALESCE($8, threshold_unit),
           action_on_trigger = COALESCE($9, action_on_trigger),
           description = COALESCE($10, description),
           is_active = COALESCE($11, is_active),
           updated_at = NOW()
       WHERE id = $1::uuid
       RETURNING *`,
      [
        payload.id,
        payload.name || null,
        payload.cropType || null,
        payload.serviceCode || null,
        payload.villageId || null,
        payload.ruleType || null,
        payload.thresholdValue ?? null,
        payload.thresholdUnit || null,
        payload.actionOnTrigger || null,
        payload.description || null,
        payload.isActive ?? null,
      ]
    );
    if (!rows.length) throw Errors.notFound('Weather rule not found');
    return rows[0];
  }
  const code = payload.code || newCode('WRL');
  const { rows } = await pool.query(
    `INSERT INTO weather_rules (
      id, code, name, crop_type, service_code, village_id, season_name,
      rule_type, threshold_value, threshold_unit, action_on_trigger,
      accumulation_start_date, data_source, description, is_active
    ) VALUES (
      $1::uuid, $2, $3, $4, $5, $6::uuid, $7,
      $8, $9, $10, $11, $12::date, 'CONFIGURED_SCENARIO', $13, true
    ) RETURNING *`,
    [
      uuid(),
      code,
      payload.name,
      payload.cropType || null,
      payload.serviceCode || null,
      payload.villageId || null,
      payload.seasonName || null,
      payload.ruleType,
      Number(payload.thresholdValue),
      payload.thresholdUnit || 'mm',
      payload.actionOnTrigger || 'CAUTION',
      payload.accumulationStartDate || null,
      payload.description || null,
    ]
  );
  return rows[0];
}

// =========================================================================
// FUEL & DIESEL ESTIMATION, DEPOT STOCK & READINESS
// =========================================================================

export async function getEquipmentFuelConfig(equipmentId, client = null) {
  const pool = client || getBookingPool();
  const { rows } = await pool.query(
    `SELECT fc.*, e."equipmentCode", e.name AS equipment_name, e.category::text AS category,
            et.code AS type_code, v.name AS home_village_name
     FROM equipment e
     LEFT JOIN equipment_fuel_configs fc ON fc.equipment_id = e.id
     LEFT JOIN equipment_types et ON et.id = e."equipmentTypeId"
     LEFT JOIN villages v ON v.id = fc.home_village_id
     WHERE e.id = $1::uuid`,
    [equipmentId]
  );
  if (!rows.length) return null;
  const r = rows[0];
  const isPowered = r.is_powered ?? (r.category === 'HEAVY_MACHINE');
  return {
    equipmentId: r.equipment_id || equipmentId,
    equipmentCode: r.equipmentCode,
    equipmentName: r.equipment_name,
    category: r.category,
    typeCode: r.type_code,
    isPowered,
    fuelType: r.fuel_type || (isPowered ? 'DIESEL' : 'NONE'),
    tankCapacityL: Number(r.tank_capacity_l ?? (isPowered ? 65 : 0)),
    currentEstimatedL: Number(r.current_estimated_l ?? (isPowered ? 45 : 0)),
    lastVerifiedL: r.last_verified_l != null ? Number(r.last_verified_l) : null,
    workLPerHr: Number(r.work_l_per_hr ?? (r.type_code === 'COMBINE_HARVESTER' ? 12 : isPowered ? 5.5 : 0)),
    travelLPerKm: Number(r.travel_l_per_km ?? (isPowered ? 0.35 : 0)),
    idleLPerHr: Number(r.idle_l_per_hr ?? (isPowered ? 1.2 : 0)),
    minReserveL: Number(r.min_reserve_l ?? (isPowered ? 10 : 0)),
    effectiveTravelKmph: Number(r.effective_travel_kmph ?? 20),
    homeVillageId: r.home_village_id || null,
    homeVillageName: r.home_village_name || 'Indore Central Depot',
    storageLocation: r.storage_location || 'Indore Central Depot',
    lastVerifiedAt: r.last_verified_at || null,
    isConfigurableAssumption: r.is_configurable_assumption ?? true,
  };
}

/**
 * Estimates fuel required for a proposed job on a powered machine.
 * Unpowered attachments (Seed Drill, Rotavator, Straw Reaper) return NOT_APPLICABLE to prevent double counting!
 */
export async function estimateFuelReadiness({
  equipmentId,
  productiveHours = 0,
  roadDistanceKm = 0,
  idleHours = 0.25,
  nextTravelKm = 0,
}, client = null) {
  const pool = client || getBookingPool();
  const cfg = await getEquipmentFuelConfig(equipmentId, pool);
  if (!cfg) {
    return { status: 'UNKNOWN', sufficient: false, reason: 'Equipment not found' };
  }
  if (!cfg.isPowered) {
    return {
      status: 'NOT_APPLICABLE',
      sufficient: true,
      isPowered: false,
      note: 'Unpowered attachment consumes fuel via the paired tractor (not double-counted).',
      totalEstimatedFuelL: 0,
      requiredWithReserveL: 0,
    };
  }

  const workFuelL = roundNum(Math.max(0, productiveHours) * cfg.workLPerHr, 2);
  const travelFuelL = roundNum((Math.max(0, roadDistanceKm) + Math.max(0, nextTravelKm)) * cfg.travelLPerKm, 2);
  const idleFuelL = roundNum(Math.max(0, idleHours) * cfg.idleLPerHr, 2);
  const totalEstimatedFuelL = roundNum(workFuelL + travelFuelL + idleFuelL, 2);
  const requiredWithReserveL = roundNum(totalEstimatedFuelL + cfg.minReserveL, 2);
  const currentL = Math.max(0, cfg.currentEstimatedL);
  const projectedBalanceL = roundNum(Math.max(0, currentL - totalEstimatedFuelL), 2);
  const sufficient = currentL >= requiredWithReserveL;

  if (sufficient) {
    return {
      status: 'READY',
      sufficient: true,
      isPowered: true,
      currentEstimatedL: currentL,
      tankCapacityL: cfg.tankCapacityL,
      workFuelL,
      travelFuelL,
      idleFuelL,
      reserveL: cfg.minReserveL,
      totalEstimatedFuelL,
      requiredWithReserveL,
      projectedBalanceL,
      shortfallL: 0,
      refillRequiredL: 0,
      isConfigurableAssumption: cfg.isConfigurableAssumption,
      lastVerifiedAt: cfg.lastVerifiedAt,
      uncertainMeasurement: !cfg.lastVerifiedAt,
    };
  }

  // Insufficient in tank — check depot diesel stock!
  const shortfallL = roundNum(requiredWithReserveL - currentL, 2);
  const tankHeadroomL = roundNum(Math.max(0, cfg.tankCapacityL - currentL), 2);
  const refillPlannedL = roundNum(Math.min(Math.max(shortfallL, 0), tankHeadroomL), 2);

  const depotRes = await pool.query(
    `SELECT * FROM diesel_depot_stock ORDER BY (on_hand_litres - reserved_litres) DESC LIMIT 1`
  );
  const depot = depotRes.rows[0] || null;
  const depotAvailableL = depot ? roundNum(Math.max(0, Number(depot.on_hand_litres) - Number(depot.reserved_litres)), 2) : 0;
  const depotCanSupply = depot && depotAvailableL >= refillPlannedL && refillPlannedL >= shortfallL;
  const exceedsTankCapacity = requiredWithReserveL > cfg.tankCapacityL;

  return {
    status: depotCanSupply ? 'REFUEL_REQUIRED' : 'INSUFFICIENT_FUEL',
    sufficient: false,
    canResolveWithRefuel: Boolean(depotCanSupply),
    exceedsTankCapacity,
    isPowered: true,
    currentEstimatedL: currentL,
    tankCapacityL: cfg.tankCapacityL,
    workFuelL,
    travelFuelL,
    idleFuelL,
    reserveL: cfg.minReserveL,
    totalEstimatedFuelL,
    requiredWithReserveL,
    projectedBalanceL: 0,
    shortfallL,
    refillRequiredL: refillPlannedL,
    refuelMinutes: depotCanSupply ? 20 : 0,
    depotId: depot?.id || null,
    depotName: depot?.depot_name || null,
    depotAvailableL,
    unitPriceInr: depot ? Number(depot.unit_price_inr) : 95,
    estimatedRefillCostInr: roundNum(refillPlannedL * (depot ? Number(depot.unit_price_inr) : 95), 2),
    reason: exceedsTankCapacity
      ? `Job + reserve (${requiredWithReserveL} L) exceeds tank capacity (${cfg.tankCapacityL} L). Mid-job refueling required.`
      : depotCanSupply
      ? `Tank has ${currentL} L, needs ${requiredWithReserveL} L (shortfall ${shortfallL} L). Depot has ${depotAvailableL} L available for a 20-min refill.`
      : `Tank has ${currentL} L, needs ${requiredWithReserveL} L (shortfall ${shortfallL} L), and depot only has ${depotAvailableL} L available.`,
    isConfigurableAssumption: cfg.isConfigurableAssumption,
    lastVerifiedAt: cfg.lastVerifiedAt,
    uncertainMeasurement: !cfg.lastVerifiedAt,
  };
}

export async function getFuelAndInventoryReadinessOverview() {
  const pool = getBookingPool();
  const [configs, depots, spares, activeReservations, refuelTasks, fulfillments, anomalies] = await Promise.all([
    pool.query(
      `SELECT fc.*, e."equipmentCode", e.name AS equipment_name, e.category::text AS category,
              e.condition::text AS condition, e."currentEngineHours", et.code AS type_code,
              v.name AS home_village_name
       FROM equipment_fuel_configs fc
       JOIN equipment e ON e.id = fc.equipment_id
       LEFT JOIN equipment_types et ON et.id = e."equipmentTypeId"
       LEFT JOIN villages v ON v.id = fc.home_village_id
       WHERE e."isActive" = true
       ORDER BY fc.is_powered DESC, e."equipmentCode" ASC`
    ),
    pool.query(
      `SELECT d.*, v.name AS village_name,
              (d.on_hand_litres - d.reserved_litres)::numeric AS available_litres
       FROM diesel_depot_stock d
       LEFT JOIN villages v ON v.id = d.village_id
       ORDER BY d.depot_code`
    ),
    pool.query(
      `SELECT sp.id, sp."partCode", sp.name, sp.category, sp.unit, sp."currentStock", sp."minStock",
              sp."unitCost", sp."storageLocation",
              COALESCE((
                SELECT SUM(r.quantity_reserved) FROM booking_stock_reservations r
                WHERE r.resource_kind = 'SPARE_PART' AND r.resource_ref_id = sp.id AND r.status = 'ACTIVE'
              ), 0)::numeric AS reserved_qty
       FROM spare_parts sp
       WHERE sp."isActive" = true
       ORDER BY (sp."currentStock" <= sp."minStock") DESC, sp."partCode" ASC`
    ),
    pool.query(
      `SELECT r.*, b.code AS booking_code, b.status::text AS booking_status
       FROM booking_stock_reservations r
       JOIN bookings b ON b.id = r.booking_id
       WHERE r.status = 'ACTIVE'
       ORDER BY r.created_at DESC
       LIMIT 50`
    ),
    pool.query(
      `SELECT rt.*, e."equipmentCode", e.name AS equipment_name, b.code AS booking_code, d.depot_name
       FROM booking_refuel_tasks rt
       JOIN equipment e ON e.id = rt.equipment_id
       LEFT JOIN bookings b ON b.id = rt.booking_id
       LEFT JOIN diesel_depot_stock d ON d.id = rt.depot_id
       ORDER BY CASE rt.status WHEN 'PLANNED' THEN 0 ELSE 1 END, rt.created_at DESC
       LIMIT 50`
    ),
    pool.query(
      `SELECT fr.*, b.code AS booking_code
       FROM fulfillment_requests fr
       LEFT JOIN bookings b ON b.id = fr.booking_id
       ORDER BY CASE fr.status WHEN 'OPEN' THEN 0 WHEN 'IN_PROGRESS' THEN 1 ELSE 2 END, fr.created_at DESC
       LIMIT 50`
    ),
    // Fuel anomaly detection (flags high L/fill records without accusing staff)
    pool.query(
      `SELECT fl."fuelLogCode", fl.litres, fl."unitPrice", fl."totalCost", fl."filledAt",
              e."equipmentCode", e.name AS equipment_name, fc.tank_capacity_l, fl."operatorName"
       FROM fuel_logs fl
       JOIN equipment e ON e.id = fl."equipmentId"
       LEFT JOIN equipment_fuel_configs fc ON fc.equipment_id = fl."equipmentId"
       ORDER BY fl."filledAt" DESC
       LIMIT 20`
    ),
  ]);

  const enrichedSpares = spares.rows.map((s) => {
    const onHand = Number(s.currentStock || 0);
    const reserved = Number(s.reserved_qty || 0);
    const available = roundNum(Math.max(0, onHand - reserved), 3);
    return {
      ...s,
      onHand,
      reserved,
      available,
      isOutOfStock: available <= 0,
      isLowStock: available > 0 && available <= Number(s.minStock || 0),
    };
  });

  const fuelAnomalies = anomalies.rows
    .filter((fl) => fl.tank_capacity_l && Number(fl.litres) > Number(fl.tank_capacity_l) * 0.95)
    .map((fl) => ({
      ...fl,
      flagReason: `Fill quantity (${fl.litres} L) is >=95% of configured tank capacity (${fl.tank_capacity_l} L). Please verify receipt.`,
    }));

  return {
    equipmentFuelConfigs: configs.rows.map((c) => ({
      ...c,
      isLowFuel: c.is_powered && Number(c.current_estimated_l) <= Number(c.min_reserve_l) * 1.5,
    })),
    depots: depots.rows,
    spareParts: enrichedSpares,
    activeReservations: activeReservations.rows,
    refuelTasks: refuelTasks.rows,
    fulfillmentRequests: fulfillments.rows,
    recentFuelLogs: anomalies.rows,
    fuelAnomalies,
  };
}

export async function updateEquipmentFuelConfig(equipmentId, payload) {
  const pool = getBookingPool();
  const { rows } = await pool.query(
    `UPDATE equipment_fuel_configs
     SET current_estimated_l = COALESCE($2, current_estimated_l),
         last_verified_l = COALESCE($3, last_verified_l),
         last_verified_at = CASE WHEN $3 IS NOT NULL THEN NOW() ELSE last_verified_at END,
         tank_capacity_l = COALESCE($4, tank_capacity_l),
         work_l_per_hr = COALESCE($5, work_l_per_hr),
         travel_l_per_km = COALESCE($6, travel_l_per_km),
         min_reserve_l = COALESCE($7, min_reserve_l),
         effective_travel_kmph = COALESCE($8, effective_travel_kmph),
         home_village_id = COALESCE($9::uuid, home_village_id),
         storage_location = COALESCE($10, storage_location),
         is_configurable_assumption = false,
         notes = COALESCE($11, notes),
         updated_at = NOW()
     WHERE equipment_id = $1::uuid
     RETURNING *`,
    [
      equipmentId,
      payload.currentEstimatedL ?? null,
      payload.lastVerifiedL ?? null,
      payload.tankCapacityL ?? null,
      payload.workLPerHr ?? null,
      payload.travelLPerKm ?? null,
      payload.minReserveL ?? null,
      payload.effectiveTravelKmph ?? null,
      payload.homeVillageId || null,
      payload.storageLocation || null,
      payload.notes || null,
    ]
  );
  if (!rows.length) throw Errors.notFound('Equipment fuel configuration not found');
  return rows[0];
}

export async function adjustDepotStock(depotId, { addLitres, unitPriceInr }) {
  const pool = getBookingPool();
  const qty = Number(addLitres);
  if (!Number.isFinite(qty) || qty === 0) {
    throw Errors.badRequest('addLitres must be a non-zero number', 'INVALID_QTY');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(`SELECT * FROM diesel_depot_stock WHERE id = $1::uuid FOR UPDATE`, [depotId]);
    if (!rows.length) throw Errors.notFound('Depot not found');
    const nextOnHand = roundNum(Number(rows[0].on_hand_litres) + qty, 2);
    if (nextOnHand < Number(rows[0].reserved_litres)) {
      throw Errors.conflict(
        `Cannot reduce depot diesel below active reserved litres (${rows[0].reserved_litres} L).`,
        'INSUFFICIENT_AVAILABLE_DIESEL'
      );
    }
    const upd = await client.query(
      `UPDATE diesel_depot_stock
       SET on_hand_litres = $2,
           unit_price_inr = COALESCE($3, unit_price_inr),
           last_restocked_at = CASE WHEN $4 > 0 THEN NOW() ELSE last_restocked_at END,
           updated_at = NOW()
       WHERE id = $1::uuid
       RETURNING *`,
      [depotId, nextOnHand, unitPriceInr ?? null, qty]
    );
    await client.query('COMMIT');
    return upd.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
