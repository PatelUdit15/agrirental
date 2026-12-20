/**
 * Road Routing Provider Abstraction (Phase C3).
 *
 * Priority:
 *  1) OpenRouteService free-tier API (when OPENROUTESERVICE_API_KEY is configured on backend)
 *  2) Conservative Haversine × configurable rural road multiplier (1.28×)
 *
 * Never presents straight-line distance as verified road distance.
 * Includes coordinate-pair + profile caching, in-flight dedup, and strict timeouts.
 */

const ROUTE_CACHE_TTL_MS = 30 * 60 * 1000;
const ROUTE_TIMEOUT_MS = 3500;
const DEFAULT_ROAD_FACTOR = 1.28;

const routeCache = new Map();
const inFlightRoutes = new Map();

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function makeKey(oLat, oLng, dLat, dLng, profile) {
  return `${profile}:${oLat.toFixed(4)},${oLng.toFixed(4)}->${dLat.toFixed(4)},${dLng.toFixed(4)}`;
}

export function clearRouteCache() {
  routeCache.clear();
  inFlightRoutes.clear();
}

export async function calculateRoadRoute({
  origin,
  destination,
  profile = 'driving-hgv',
  effectiveTravelKmph = 20,
  roadFactor = DEFAULT_ROAD_FACTOR,
  fetchImpl = globalThis.fetch,
}) {
  const oLat = Number(origin?.latitude);
  const oLng = Number(origin?.longitude);
  const dLat = Number(destination?.latitude);
  const dLng = Number(destination?.longitude);

  if (![oLat, oLng, dLat, dLng].every(Number.isFinite)) {
    return {
      ok: false,
      provider: 'NONE',
      source: 'COORDINATES_MISSING',
      distanceKm: 15,
      straightLineKm: null,
      travelMinutes: Math.ceil((15 / Math.max(5, Number(effectiveTravelKmph) || 20)) * 60),
      geometry: null,
      isRoadVerified: false,
      note: 'Missing coordinates; conservative 15 km fallback applied.',
      computedAt: new Date().toISOString(),
    };
  }

  const key = makeKey(oLat, oLng, dLat, dLng, profile);
  const now = Date.now();
  const cached = routeCache.get(key);
  if (cached && now - cached.ts < ROUTE_CACHE_TTL_MS) {
    return { ...cached.data, cached: true };
  }

  if (inFlightRoutes.has(key)) {
    return inFlightRoutes.get(key);
  }

  const apiKey = (process.env.OPENROUTESERVICE_API_KEY || '').trim();
  const speed = Math.max(5, Number(effectiveTravelKmph) || 20);

  const computeFallback = (reason) => {
    const straight = haversineKm(oLat, oLng, dLat, dLng);
    const estRoadKm = Number((straight * roadFactor).toFixed(2));
    return {
      ok: true,
      provider: 'HAVERSINE_FALLBACK',
      source: 'HAVERSINE_ESTIMATE',
      profile,
      distanceKm: estRoadKm,
      straightLineKm: Number(straight.toFixed(2)),
      roadFactorUsed: roadFactor,
      travelMinutes: Math.max(5, Math.ceil((estRoadKm / speed) * 60)),
      geometry: [
        [oLat, oLng],
        [dLat, dLng],
      ],
      isRoadVerified: false,
      note: `${reason} Using conservative ${roadFactor}× rural road multiplier at ${speed} km/h (NOT verified road distance).`,
      computedAt: new Date(now).toISOString(),
    };
  };

  const promise = (async () => {
    if (!apiKey) {
      const fb = computeFallback('OPENROUTESERVICE_API_KEY not configured.');
      routeCache.set(key, { ts: now, data: fb });
      return fb;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ROUTE_TIMEOUT_MS);
    try {
      const url = `https://api.openrouteservice.org/v2/directions/${encodeURIComponent(profile)}?api_key=${encodeURIComponent(apiKey)}&start=${oLng},${oLat}&end=${dLng},${dLat}`;
      const resp = await fetchImpl(url, { signal: controller.signal });
      if (!resp.ok) throw new Error(`ORS_HTTP_${resp.status}`);
      const json = await resp.json();
      const feat = json?.features?.[0];
      const summary = feat?.properties?.summary;
      if (!summary || typeof summary.distance !== 'number') throw new Error('ORS_INVALID_RESPONSE');

      const distKm = Number((summary.distance / 1000).toFixed(2));
      const orsMinutes = Math.ceil(summary.duration / 60);
      // Adjust conservatively for tractor/agricultural machinery speed
      const machineMinutes = Math.ceil((distKm / speed) * 60);
      const result = {
        ok: true,
        provider: 'OPENROUTESERVICE',
        source: 'ROAD_NETWORK_ROUTING',
        profile,
        distanceKm: distKm,
        straightLineKm: Number(haversineKm(oLat, oLng, dLat, dLng).toFixed(2)),
        travelMinutes: Math.max(orsMinutes, machineMinutes),
        geometry: Array.isArray(feat?.geometry?.coordinates)
          ? feat.geometry.coordinates.map(([lng, lat]) => [lat, lng]) // Convert [lng,lat] -> Leaflet [lat,lng]
          : null,
        isRoadVerified: true,
        note: `Road-network route via OpenRouteService (${profile}), adjusted for ${speed} km/h machinery speed.`,
        computedAt: new Date(now).toISOString(),
      };
      routeCache.set(key, { ts: now, data: result });
      return result;
    } catch (err) {
      return computeFallback(`OpenRouteService unavailable (${err.message}).`);
    } finally {
      clearTimeout(timer);
      inFlightRoutes.delete(key);
    }
  })();

  inFlightRoutes.set(key, promise);
  return promise;
}
