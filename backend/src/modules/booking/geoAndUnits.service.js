import { getBookingPool, roundNum, uuid } from './booking.db.js';
import { Errors } from '../../shared/AppError.js';

export const SQ_METRES_PER_ACRE = 4046.8564224;
export const EARTH_RADIUS_M = 6371008.8;
export const DEFAULT_ROAD_DISTANCE_FACTOR = 1.28; // Configurable fallback multiplier over Haversine

/**
 * District-specific area conversion backed by public.unit_conversions.
 * NEVER guesses a missing bigha factor — returns verified=false so staff must configure or verify.
 */
export async function convertAreaToAcres({ originalArea, unit, district }, client = null) {
  const pool = client || getBookingPool();
  const area = Number(originalArea);
  if (!Number.isFinite(area) || area <= 0) {
    throw Errors.badRequest('Area must be a positive number', 'INVALID_AREA');
  }
  const normalizedUnit = String(unit || 'ACRE').toUpperCase();
  const normalizedDistrict = String(district || '').trim();

  // Exact universal units
  if (normalizedUnit === 'ACRE') {
    return {
      originalArea: roundNum(area, 4),
      originalUnit: 'ACRE',
      conversionFactor: 1,
      standardizedAcres: roundNum(area, 4),
      verified: true,
      label: 'Standard Acre',
      source: 'EXACT_STANDARD',
    };
  }
  if (normalizedUnit === 'HECTARE') {
    const factor = 2.4710538147;
    return {
      originalArea: roundNum(area, 4),
      originalUnit: 'HECTARE',
      conversionFactor: roundNum(factor, 6),
      standardizedAcres: roundNum(area * factor, 4),
      verified: true,
      label: 'Standard Hectare',
      source: 'EXACT_STANDARD',
    };
  }
  if (normalizedUnit === 'SQUARE_METER' || normalizedUnit === 'SQ_METER' || normalizedUnit === 'SQM') {
    const factor = 1 / SQ_METRES_PER_ACRE;
    return {
      originalArea: roundNum(area, 4),
      originalUnit: 'SQUARE_METER',
      conversionFactor: roundNum(factor, 6),
      standardizedAcres: roundNum(area * factor, 4),
      verified: true,
      label: 'Square Metre (1 acre = 4,046.8564224 m²)',
      source: 'EXACT_STANDARD',
    };
  }

  // Regional unit (e.g., BIGHA) — MUST match district rule in DB
  if (normalizedDistrict) {
    const { rows } = await pool.query(
      `SELECT district, unit::text AS unit, to_acre_factor, label, notes
       FROM unit_conversions
       WHERE LOWER(district) = LOWER($1)
         AND unit::text = $2
         AND is_active = true
         AND (effective_to IS NULL OR effective_to >= NOW())
       ORDER BY effective_from DESC
       LIMIT 1`,
      [normalizedDistrict, normalizedUnit]
    );
    if (rows.length > 0) {
      const factor = Number(rows[0].to_acre_factor);
      return {
        originalArea: roundNum(area, 4),
        originalUnit: normalizedUnit,
        conversionFactor: roundNum(factor, 6),
        standardizedAcres: roundNum(area * factor, 4),
        verified: true,
        district: rows[0].district,
        label: rows[0].label || `${rows[0].district} ${normalizedUnit}`,
        source: 'DISTRICT_RULE',
      };
    }
  }

  // Missing rule — do NOT guess!
  return {
    originalArea: roundNum(area, 4),
    originalUnit: normalizedUnit,
    conversionFactor: null,
    standardizedAcres: null,
    verified: false,
    district: normalizedDistrict || null,
    label: `Missing conversion rule for ${normalizedUnit} in ${normalizedDistrict || 'unknown district'}`,
    source: 'MISSING_RULE',
    warning: `Regional conversion factor for ${normalizedUnit} in district "${normalizedDistrict || 'unspecified'}" is not configured. Area marked unverified; final per-acre billing blocked until verified.`,
  };
}

export async function listUnitConversions() {
  const pool = getBookingPool();
  const { rows } = await pool.query(
    `SELECT id, district, unit::text AS unit, to_acre_factor, label, notes, effective_from, effective_to, is_active, updated_at
     FROM unit_conversions
     ORDER BY district ASC, unit ASC`
  );
  return rows;
}

export async function upsertUnitConversion({ district, unit, toAcreFactor, label, notes }) {
  const pool = getBookingPool();
  const factor = Number(toAcreFactor);
  if (!Number.isFinite(factor) || factor <= 0 || factor > 100) {
    throw Errors.badRequest('Conversion factor must be a positive number', 'INVALID_FACTOR');
  }
  const existing = await pool.query(
    `SELECT id FROM unit_conversions WHERE LOWER(district) = LOWER($1) AND unit::text = $2 LIMIT 1`,
    [district.trim(), unit]
  );
  if (existing.rows.length > 0) {
    const { rows } = await pool.query(
      `UPDATE unit_conversions
       SET to_acre_factor = $2, label = COALESCE($3, label), notes = COALESCE($4, notes),
           is_active = true, updated_at = NOW()
       WHERE id = $1::uuid
       RETURNING *`,
      [existing.rows[0].id, roundNum(factor, 6), label || null, notes || null]
    );
    return rows[0];
  }
  const { rows } = await pool.query(
    `INSERT INTO unit_conversions (id, district, unit, to_acre_factor, label, notes, is_active, effective_from, created_at, updated_at)
     VALUES ($1::uuid, $2, $3::"LandUnit", $4, $5, $6, true, NOW(), NOW(), NOW())
     RETURNING *`,
    [uuid(), district.trim(), unit, roundNum(factor, 6), label || `${district.trim()} ${unit}`, notes || null]
  );
  return rows[0];
}

// =========================================================================
// GEOSPATIAL POLYGON VALIDATION & EXACT AREA CALCULATION
// =========================================================================

function segmentsProperlyIntersect(a, b, c, d) {
  const orient = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
}

function hasSelfIntersection(ring) {
  // ring is closed: ring[0] === ring[ring.length - 1]
  const n = ring.length - 1;
  if (n < 3) return true;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      // Skip adjacent closing edge
      if (i === 0 && j === n - 1) continue;
      if (segmentsProperlyIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Spherical polygon area (m²) using the standard excess formula (matches Turf.js @turf/area accuracy).
 * Expects GeoJSON Polygon coordinates: [[[lon, lat], ...]].
 */
export function computeGeoJsonPolygonArea(geojson) {
  if (!geojson || geojson.type !== 'Polygon' || !Array.isArray(geojson.coordinates) || !geojson.coordinates[0]) {
    throw Errors.badRequest('Expected a valid GeoJSON Polygon', 'INVALID_POLYGON');
  }
  const rawRing = geojson.coordinates[0];
  if (!Array.isArray(rawRing) || rawRing.length < 3) {
    throw Errors.badRequest('Polygon must contain at least 3 distinct vertices', 'INVALID_POLYGON');
  }

  for (const pt of rawRing) {
    if (!Array.isArray(pt) || pt.length < 2) {
      throw Errors.badRequest('Invalid coordinate pair in polygon', 'INVALID_POLYGON');
    }
    const [lon, lat] = pt;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw Errors.badRequest('Polygon coordinates out of valid WGS84 range', 'INVALID_POLYGON');
    }
  }

  const ring = rawRing.map((p) => [Number(p[0]), Number(p[1])]);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([first[0], first[1]]);
  }
  if (ring.length < 4) {
    throw Errors.badRequest('Closed polygon must contain at least 4 coordinate entries (3 vertices + closing point)', 'INVALID_POLYGON');
  }

  if (hasSelfIntersection(ring)) {
    throw Errors.badRequest('Field polygon is self-intersecting. Please redraw boundaries without crossing lines.', 'SELF_INTERSECTING_POLYGON');
  }

  const toRad = (deg) => (deg * Math.PI) / 180;
  let total = 0;
  const n = ring.length - 1;
  for (let i = 0; i < n; i++) {
    const p1 = ring[i];
    const p2 = ring[(i + 1) % n];
    const p3 = ring[(i + 2) % n];
    total += (toRad(p3[0]) - toRad(p1[0])) * Math.sin(toRad(p2[1]));
  }
  const sqMetres = Math.abs((total * EARTH_RADIUS_M * EARTH_RADIUS_M) / 2);
  const acres = sqMetres / SQ_METRES_PER_ACRE;
  const hectares = sqMetres / 10000;

  // Centroid (simple average of non-closing points)
  let sumLon = 0;
  let sumLat = 0;
  for (let i = 0; i < n; i++) {
    sumLon += ring[i][0];
    sumLat += ring[i][1];
  }

  return {
    normalizedGeoJson: { type: 'Polygon', coordinates: [ring] },
    sqMetres: roundNum(sqMetres, 2),
    acres: roundNum(acres, 4),
    hectares: roundNum(hectares, 4),
    centroid: { longitude: roundNum(sumLon / n, 6), latitude: roundNum(sumLat / n, 6) },
    isEstimated: true,
    note: 'Map-calculated polygon area is an estimate (1 acre = 4,046.8564224 m²), not an official legal land survey.',
  };
}

// =========================================================================
// TRAVEL DISTANCE & MANDATORY BOOKING GAP ESTIMATION
// =========================================================================

export function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 6371.0088;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Estimates travel distance (km) and duration (minutes) between two villages or coordinates.
 * Priority:
 *  1) Same village → local hop (2 km / 10 min)
 *  2) Confirmed village_travel_times matrix (forward or reverse)
 *  3) Haversine straight-line distance × roadFactor (1.28) ÷ effectiveTravelKmph
 *  4) Conservative unconfigured fallback (15 km / 45 min labeled ESTIMATE)
 */
export async function estimateTravel({
  originVillageId = null,
  destinationVillageId = null,
  originCoords = null,
  destinationCoords = null,
  effectiveTravelKmph = 20,
  roadFactor = DEFAULT_ROAD_DISTANCE_FACTOR,
  prepMinutes = 10,
  safetyBufferMinutes = 15,
  refuelMinutes = 0,
  attachmentChangeMinutes = 0,
}, client = null) {
  const pool = client || getBookingPool();
  const speed = Math.max(5, Number(effectiveTravelKmph) || 20);

  let distanceKm = null;
  let travelMinutes = null;
  let source = 'UNCONFIGURED_FALLBACK';
  let isConfirmed = false;

  if (originVillageId && destinationVillageId && originVillageId === destinationVillageId) {
    // Check if exact coordinates exist for intra-village hop
    if (originCoords?.latitude && destinationCoords?.latitude) {
      const straight = haversineKm(
        Number(originCoords.latitude),
        Number(originCoords.longitude),
        Number(destinationCoords.latitude),
        Number(destinationCoords.longitude)
      );
      distanceKm = Math.max(1.5, straight * roadFactor);
      travelMinutes = Math.max(8, Math.ceil((distanceKm / speed) * 60));
      source = 'HAVERSINE_ESTIMATE';
    } else {
      distanceKm = 2.0;
      travelMinutes = 10;
      source = 'SAME_VILLAGE_ESTIMATE';
    }
  } else if (originVillageId && destinationVillageId) {
    // Check confirmed village matrix in either direction
    const { rows } = await pool.query(
      `SELECT distance_km, duration_minutes, is_confirmed
       FROM village_travel_times
       WHERE (origin_village_id = $1::uuid AND destination_village_id = $2::uuid)
          OR (origin_village_id = $2::uuid AND destination_village_id = $1::uuid)
       ORDER BY is_confirmed DESC
       LIMIT 1`,
      [originVillageId, destinationVillageId]
    );
    if (rows.length > 0) {
      distanceKm = Number(rows[0].distance_km);
      // Adjust duration if machine speed differs significantly from standard 20 km/h
      const baseMins = Number(rows[0].duration_minutes);
      travelMinutes = speed < 18 ? Math.ceil((distanceKm / speed) * 60) : baseMins;
      isConfirmed = Boolean(rows[0].is_confirmed);
      source = isConfirmed ? 'CONFIRMED_MATRIX' : 'MATRIX_ESTIMATE';
    }
  }

  // Fallback to Haversine coordinates (either supplied or looked up on villages)
  if (travelMinutes === null) {
    let oCoord = originCoords;
    let dCoord = destinationCoords;
    if ((!oCoord?.latitude && originVillageId) || (!dCoord?.latitude && destinationVillageId)) {
      const ids = [originVillageId, destinationVillageId].filter(Boolean);
      const { rows } = await pool.query(
        `SELECT id, latitude, longitude FROM villages WHERE id = ANY($1::uuid[])`,
        [ids]
      );
      const byId = new Map(rows.map((r) => [r.id, r]));
      if (!oCoord?.latitude && originVillageId && byId.get(originVillageId)?.latitude != null) {
        oCoord = byId.get(originVillageId);
      }
      if (!dCoord?.latitude && destinationVillageId && byId.get(destinationVillageId)?.latitude != null) {
        dCoord = byId.get(destinationVillageId);
      }
    }
    if (oCoord?.latitude != null && dCoord?.latitude != null) {
      const straight = haversineKm(
        Number(oCoord.latitude),
        Number(oCoord.longitude),
        Number(dCoord.latitude),
        Number(dCoord.longitude)
      );
      distanceKm = straight * roadFactor;
      travelMinutes = Math.max(5, Math.ceil((distanceKm / speed) * 60));
      source = 'HAVERSINE_ESTIMATE';
    }
  }

  if (travelMinutes === null) {
    distanceKm = 15.0;
    travelMinutes = Math.ceil((distanceKm / speed) * 60);
    source = 'CONSERVATIVE_DEFAULT_ESTIMATE';
  }

  const requiredGapMinutes =
    Math.ceil(travelMinutes) +
    Math.ceil(prepMinutes) +
    Math.ceil(safetyBufferMinutes) +
    Math.ceil(refuelMinutes) +
    Math.ceil(attachmentChangeMinutes);

  return {
    distanceKm: roundNum(distanceKm, 2),
    travelMinutes: Math.ceil(travelMinutes),
    prepMinutes: Math.ceil(prepMinutes),
    safetyBufferMinutes: Math.ceil(safetyBufferMinutes),
    refuelMinutes: Math.ceil(refuelMinutes),
    attachmentChangeMinutes: Math.ceil(attachmentChangeMinutes),
    requiredGapMinutes,
    effectiveTravelKmph: speed,
    roadFactorUsed: source === 'HAVERSINE_ESTIMATE' ? roadFactor : null,
    isConfirmed,
    source,
  };
}
