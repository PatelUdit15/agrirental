/**
 * Live Open-Meteo Hourly Weather Forecast & Booking-Window Evaluator (Phase C2).
 *
 * - Zero API key required (https://open-meteo.com/en/docs)
 * - In-memory TTL cache + in-flight request deduplication
 * - Explicit modeled-weather disclaimer (never claims on-field sensor readings)
 * - Never fabricates suitable weather on timeout/outage/horizon overflow
 */

const CACHE_TTL_MS = 15 * 60 * 1000; // 15 min freshness
const STALE_MAX_MS = 60 * 60 * 1000; // 1 hr stale limit
const FETCH_TIMEOUT_MS = 3500;
const MAX_FORECAST_DAYS = 7;

const forecastCache = new Map();
const inFlight = new Map();

export const DEFAULT_SERVICE_WEATHER_RULES = Object.freeze({
  'SVC-SEED-DRILL': { rainBlockMm: 5, rainProbCautionPct: 60, maxWindKmph: 35, maxTempC: 42 },
  'SVC-ROTAVATOR': { rainBlockMm: 8, rainProbCautionPct: 60, maxWindKmph: 40, maxTempC: 43 },
  'SVC-HARVESTER': { rainBlockMm: 2, rainProbCautionPct: 45, maxWindKmph: 35, maxTempC: 42 },
  'SVC-STRAW-REAPER': { rainBlockMm: 2, rainProbCautionPct: 45, maxWindKmph: 35, maxTempC: 42 },
  'SVC-SMALL-TOOL': { rainBlockMm: 10, rainProbCautionPct: 70, maxWindKmph: 45, maxTempC: 44 },
  DEFAULT: { rainBlockMm: 5, rainProbCautionPct: 60, maxWindKmph: 35, maxTempC: 42 },
});

function coordKey(lat, lng, days) {
  return `${Number(lat).toFixed(3)},${Number(lng).toFixed(3)}:${days}`;
}

export function clearWeatherCache() {
  forecastCache.clear();
  inFlight.clear();
}

export async function fetchHourlyOpenMeteoForecast({
  latitude,
  longitude,
  forecastDays = MAX_FORECAST_DAYS,
  fetchImpl = globalThis.fetch,
}) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return {
      ok: false,
      source: 'NONE',
      freshness: 'UNAVAILABLE',
      reason: 'Invalid or missing field coordinates.',
    };
  }

  const days = Math.min(Math.max(parseInt(String(forecastDays), 10) || 7, 1), 16);
  const key = coordKey(lat, lng, days);
  const now = Date.now();
  const cached = forecastCache.get(key);

  if (cached && now - cached.fetchedAtMs < CACHE_TTL_MS) {
    return { ...cached.payload, source: 'OPEN_METEO_CACHED', freshness: 'FRESH' };
  }

  if (inFlight.has(key)) {
    return inFlight.get(key);
  }

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,wind_speed_10m,wind_gusts_10m,weather_code` +
    `&hourly=temperature_2m,precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,weather_code,soil_moisture_0_to_1cm` +
    `&timezone=Asia%2FKolkata&forecast_days=${days}`;

  const promise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const resp = await fetchImpl(url, { signal: controller.signal });
      if (!resp.ok) throw new Error(`HTTP_${resp.status}`);
      const data = await resp.json();
      if (!data?.hourly?.time || !Array.isArray(data.hourly.time)) {
        throw new Error('INVALID_OPEN_METEO_PAYLOAD');
      }

      const hourly = data.hourly.time.map((t, i) => ({
        time: t, // Asia/Kolkata local ISO string e.g. "2026-12-20T09:00"
        temperatureC: data.hourly.temperature_2m?.[i] ?? null,
        precipitationProbPct: data.hourly.precipitation_probability?.[i] ?? null,
        precipitationMm: data.hourly.precipitation?.[i] ?? null,
        windSpeedKmph: data.hourly.wind_speed_10m?.[i] ?? null,
        windGustsKmph: data.hourly.wind_gusts_10m?.[i] ?? null,
        weatherCode: data.hourly.weather_code?.[i] ?? null,
        soilMoisture: data.hourly.soil_moisture_0_to_1cm?.[i] ?? null,
      }));

      const payload = {
        ok: true,
        provider: 'OPEN_METEO',
        source: 'OPEN_METEO_LIVE',
        freshness: 'FRESH',
        timezone: data.timezone || 'Asia/Kolkata',
        location: { latitude: data.latitude ?? lat, longitude: data.longitude ?? lng },
        fetchedAt: new Date(now).toISOString(),
        dataNote: 'Modeled weather forecast (Open-Meteo), NOT an on-field sensor measurement.',
        current: data.current
          ? {
              time: data.current.time,
              temperatureC: data.current.temperature_2m ?? null,
              apparentTemperatureC: data.current.apparent_temperature ?? null,
              relativeHumidityPct: data.current.relative_humidity_2m ?? null,
              precipitationMm: data.current.precipitation ?? null,
              windSpeedKmph: data.current.wind_speed_10m ?? null,
              windGustsKmph: data.current.wind_gusts_10m ?? null,
              weatherCode: data.current.weather_code ?? null,
            }
          : null,
        hourly,
      };

      forecastCache.set(key, { fetchedAtMs: now, payload });
      return payload;
    } catch (err) {
      if (cached && now - cached.fetchedAtMs < STALE_MAX_MS) {
        return {
          ...cached.payload,
          source: 'OPEN_METEO_CACHED',
          freshness: 'STALE',
          warning: `Live weather refresh failed (${err.message}); using stale cached forecast.`,
        };
      }
      return {
        ok: false,
        provider: 'OPEN_METEO',
        source: 'NONE',
        freshness: 'UNAVAILABLE',
        fetchedAt: new Date(now).toISOString(),
        reason: `Open-Meteo forecast unavailable (${err.message}). Verify conditions manually.`,
      };
    } finally {
      clearTimeout(timer);
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, promise);
  return promise;
}

/** Converts UTC timestamp into Open-Meteo Asia/Kolkata local hour prefix "YYYY-MM-DDTHH:00". */
export function toIstHourKey(dateInput) {
  const ms = new Date(dateInput).getTime();
  const ist = new Date(ms + 5.5 * 3600 * 1000);
  return `${ist.toISOString().slice(0, 13)}:00`;
}

/**
 * Evaluates EVERY hourly forecast interval overlapping [start, end) against service rules.
 * Preserves exact enums: SUITABLE | CAUTION | WEATHER_BLOCKED | FORECAST_UNAVAILABLE.
 */
export function evaluateHourlyBookingWindow({
  forecast,
  start,
  end,
  serviceCode = null,
  customRules = null,
}) {
  if (!forecast || !forecast.ok || !Array.isArray(forecast.hourly) || forecast.hourly.length === 0) {
    return {
      decision: 'FORECAST_UNAVAILABLE',
      horizonExceeded: false,
      source: forecast?.source || 'NONE',
      freshness: forecast?.freshness || 'UNAVAILABLE',
      dataNote: forecast?.dataNote || 'No modeled weather data available.',
      reasons: [forecast?.reason || 'Weather forecast unavailable; manual verification required.'],
      hourlyBreakdown: [],
    };
  }

  const rules = customRules || DEFAULT_SERVICE_WEATHER_RULES[serviceCode] || DEFAULT_SERVICE_WEATHER_RULES.DEFAULT;
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  const hourKeys = new Set();
  for (let t = startMs; t < Math.max(endMs, startMs + 3600 * 1000); t += 3600 * 1000) {
    hourKeys.add(toIstHourKey(t));
  }

  const overlapping = forecast.hourly.filter((h) => hourKeys.has(h.time));
  if (overlapping.length === 0) {
    return {
      decision: 'FORECAST_UNAVAILABLE',
      horizonExceeded: true,
      source: forecast.source,
      freshness: forecast.freshness,
      dataNote: forecast.dataNote,
      reasons: ['Requested booking window falls outside the provider forecast horizon.'],
      hourlyBreakdown: [],
    };
  }

  let worst = 'SUITABLE';
  const reasons = [];
  const breakdown = [];

  for (const h of overlapping) {
    let status = 'SUITABLE';
    const hourReasons = [];

    if (h.precipitationMm != null && h.precipitationMm >= rules.rainBlockMm) {
      status = 'WEATHER_BLOCKED';
      hourReasons.push(`${h.time}: rain ${h.precipitationMm} mm >= ${rules.rainBlockMm} mm limit`);
    }
    if (h.windSpeedKmph != null && h.windSpeedKmph >= rules.maxWindKmph) {
      if (status !== 'WEATHER_BLOCKED') status = 'CAUTION';
      hourReasons.push(`${h.time}: wind ${h.windSpeedKmph} km/h >= ${rules.maxWindKmph} km/h caution`);
    }
    if (h.temperatureC != null && h.temperatureC >= rules.maxTempC) {
      if (status !== 'WEATHER_BLOCKED') status = 'CAUTION';
      hourReasons.push(`${h.time}: temp ${h.temperatureC}°C >= ${rules.maxTempC}°C caution`);
    }
    if (h.precipitationProbPct != null && h.precipitationProbPct >= rules.rainProbCautionPct) {
      if (status !== 'WEATHER_BLOCKED') status = 'CAUTION';
      hourReasons.push(`${h.time}: rain prob ${h.precipitationProbPct}% >= ${rules.rainProbCautionPct}%`);
    }

    if (status === 'WEATHER_BLOCKED') worst = 'WEATHER_BLOCKED';
    else if (status === 'CAUTION' && worst === 'SUITABLE') worst = 'CAUTION';

    reasons.push(...hourReasons);
    breakdown.push({ ...h, status, reasons: hourReasons });
  }

  return {
    decision: worst,
    horizonExceeded: false,
    source: forecast.source,
    freshness: forecast.freshness,
    fetchedAt: forecast.fetchedAt,
    location: forecast.location,
    dataNote: forecast.dataNote,
    rulesApplied: rules,
    reasons,
    hourlyBreakdown: breakdown,
  };
}
