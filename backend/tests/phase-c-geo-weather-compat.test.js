import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEquipmentCompatibility } from '../src/modules/booking/compatibility.service.js';
import {
  clearWeatherCache,
  fetchHourlyOpenMeteoForecast,
  evaluateHourlyBookingWindow,
  toIstHourKey,
} from '../src/modules/booking/weatherForecast.service.js';
import {
  clearRouteCache,
  calculateRoadRoute,
  haversineKm,
} from '../src/modules/booking/routing.service.js';
import { computeGeoJsonPolygonArea } from '../src/modules/booking/geoAndUnits.service.js';

test('1. Equipment compatibility engine handles HP, PTO, hitch, hydraulic & missing specs', () => {
  const compatRule = { id: 'r1', min_horsepower: 40, required_pto_rpm: 540, required_hitch_type: 'CAT-2' };

  // Unapproved type pair
  const noRule = evaluateEquipmentCompatibility({
    primary: { equipmentCode: 'TR-1', type_code: 'TRACTOR' },
    attachment: { equipmentCode: 'CH-1', type_code: 'COMBINE_HARVESTER' },
    compatRule: null,
  });
  assert.equal(noRule.status, 'INCOMPATIBLE');
  assert.equal(noRule.compatible, false);

  // Horsepower too low
  const lowHp = evaluateEquipmentCompatibility({
    primary: { equipmentCode: 'TR-35', rated_hp: 35, pto_rpm: 540, hitch_type: 'CAT-2', hydraulic_flow_lpm: 30 },
    attachment: { equipmentCode: 'SD-1', min_required_hp: 45, required_pto_rpm: 540, required_hitch_type: 'CAT-2', required_hydraulic_flow_lpm: 25 },
    compatRule,
  });
  assert.equal(lowHp.status, 'INCOMPATIBLE');
  assert.ok(lowHp.reasons.some((r) => r.includes('35 HP') && r.includes('45 HP')));

  // PTO mismatch
  const badPto = evaluateEquipmentCompatibility({
    primary: { equipmentCode: 'TR-50', rated_hp: 50, pto_rpm: 1000, hitch_type: 'CAT-2' },
    attachment: { equipmentCode: 'RT-1', min_required_hp: 40, required_pto_rpm: 540, required_hitch_type: 'CAT-2' },
    compatRule,
  });
  assert.equal(badPto.status, 'INCOMPATIBLE');
  assert.equal(badPto.checks.pto, 'FAIL');

  // Hitch mismatch
  const badHitch = evaluateEquipmentCompatibility({
    primary: { equipmentCode: 'TR-50', rated_hp: 50, pto_rpm: 540, hitch_type: 'CAT-1' },
    attachment: { equipmentCode: 'RT-1', min_required_hp: 40, required_pto_rpm: 540, required_hitch_type: 'CAT-2' },
    compatRule,
  });
  assert.equal(badHitch.status, 'INCOMPATIBLE');
  assert.equal(badHitch.checks.hitch, 'FAIL');

  // Hydraulic insufficient
  const badHydro = evaluateEquipmentCompatibility({
    primary: { equipmentCode: 'TR-50', rated_hp: 50, pto_rpm: 540, hitch_type: 'CAT-2', hydraulic_flow_lpm: 18 },
    attachment: { equipmentCode: 'SD-2', min_required_hp: 40, required_hydraulic_flow_lpm: 30 },
    compatRule,
  });
  assert.equal(badHydro.status, 'INCOMPATIBLE');
  assert.equal(badHydro.checks.hydraulic, 'FAIL');

  // Missing spec must NEVER be assumed compatible
  const missing = evaluateEquipmentCompatibility({
    primary: { equipmentCode: 'TR-OLD', rated_hp: null, pto_rpm: null, hitch_type: null },
    attachment: { equipmentCode: 'RT-1', min_required_hp: 40, required_pto_rpm: 540, required_hitch_type: 'CAT-2' },
    compatRule,
  });
  assert.equal(missing.status, 'SPECIFICATION_VERIFICATION_REQUIRED');
  assert.equal(missing.compatible, false);
  assert.equal(missing.needsVerification, true);

  // Full compatible match
  const ok = evaluateEquipmentCompatibility({
    primary: { equipmentCode: 'TR-55', rated_hp: 55, pto_rpm: 540, hitch_type: 'CAT-2', hydraulic_flow_lpm: 38 },
    attachment: { equipmentCode: 'RT-1', min_required_hp: 45, max_permitted_hp: 70, required_pto_rpm: 540, required_hitch_type: 'CAT-2', required_hydraulic_flow_lpm: 25 },
    compatRule,
  });
  assert.equal(ok.status, 'COMPATIBLE');
  assert.equal(ok.compatible, true);
});

test('2. Weather forecast caching, hourly window evaluation, outage & horizon handling (mocked)', async () => {
  clearWeatherCache();
  let calls = 0;
  const mockFetch = async () => {
    calls += 1;
    return {
      ok: true,
      json: async () => ({
        timezone: 'Asia/Kolkata',
        latitude: 22.72,
        longitude: 75.86,
        current: { time: '2026-12-20T09:00', temperature_2m: 26, relative_humidity_2m: 55, precipitation: 0, wind_speed_10m: 8, wind_gusts_10m: 14, weather_code: 1 },
        hourly: {
          time: ['2026-12-20T09:00', '2026-12-20T10:00', '2026-12-20T11:00'],
          temperature_2m: [26, 28, 30],
          precipitation_probability: [10, 75, 20],
          precipitation: [0, 7.2, 0],
          wind_speed_10m: [8, 12, 10],
          wind_gusts_10m: [14, 22, 18],
          weather_code: [1, 63, 2],
          soil_moisture_0_to_1cm: [0.15, 0.25, 0.24],
        },
      }),
    };
  };

  const f1 = await fetchHourlyOpenMeteoForecast({ latitude: 22.72, longitude: 75.86, fetchImpl: mockFetch });
  const f2 = await fetchHourlyOpenMeteoForecast({ latitude: 22.72, longitude: 75.86, fetchImpl: mockFetch });
  assert.equal(calls, 1, 'Expected cache hit on second identical coordinate request');
  assert.equal(f1.source, 'OPEN_METEO_LIVE');
  assert.equal(f2.source, 'OPEN_METEO_CACHED');

  // Window overlaps 10:00 IST rain=7.2mm -> WEATHER_BLOCKED for Seed Drill (limit 5mm)
  const blocked = evaluateHourlyBookingWindow({
    forecast: f1,
    start: '2026-12-20T03:30:00.000Z', // 09:00 IST
    end: '2026-12-20T05:30:00.000Z', // 11:00 IST
    serviceCode: 'SVC-SEED-DRILL',
  });
  assert.equal(blocked.decision, 'WEATHER_BLOCKED');
  assert.ok(blocked.hourlyBreakdown.some((h) => h.time === '2026-12-20T10:00' && h.status === 'WEATHER_BLOCKED'));

  // Horizon exceeded (far future date)
  const horizon = evaluateHourlyBookingWindow({
    forecast: f1,
    start: '2027-06-01T04:00:00.000Z',
    end: '2027-06-01T06:00:00.000Z',
    serviceCode: 'SVC-SEED-DRILL',
  });
  assert.equal(horizon.decision, 'FORECAST_UNAVAILABLE');
  assert.equal(horizon.horizonExceeded, true);

  // Outage must NEVER fabricate suitable weather
  clearWeatherCache();
  const outage = await fetchHourlyOpenMeteoForecast({
    latitude: 22.72,
    longitude: 75.86,
    fetchImpl: async () => { throw new Error('NETWORK_DOWN'); },
  });
  assert.equal(outage.ok, false);
  assert.equal(outage.freshness, 'UNAVAILABLE');
  const outageEval = evaluateHourlyBookingWindow({ forecast: outage, start: '2026-12-20T03:30:00.000Z', end: '2026-12-20T05:30:00.000Z' });
  assert.equal(outageEval.decision, 'FORECAST_UNAVAILABLE');
  assert.equal(toIstHourKey('2026-12-20T03:30:00.000Z'), '2026-12-20T09:00');
});

test('3. Routing provider abstraction: ORS mock, cache, outage fallback & straight-line honesty', async () => {
  clearRouteCache();
  const prevKey = process.env.OPENROUTESERVICE_API_KEY;
  delete process.env.OPENROUTESERVICE_API_KEY;

  try {
    const o = { latitude: 22.7196, longitude: 75.8577 };
    const d = { latitude: 22.8010, longitude: 75.9100 };
    const fb = await calculateRoadRoute({ origin: o, destination: d, effectiveTravelKmph: 20 });
    assert.equal(fb.provider, 'HAVERSINE_FALLBACK');
    assert.equal(fb.isRoadVerified, false);
    assert.ok(fb.distanceKm > haversineKm(o.latitude, o.longitude, d.latitude, d.longitude));

    clearRouteCache();
    process.env.OPENROUTESERVICE_API_KEY = 'mock-key';
    let orsCalls = 0;
    const mockOrs = async () => {
      orsCalls += 1;
      return {
        ok: true,
        json: async () => ({
          features: [
            {
              properties: { summary: { distance: 12450, duration: 1500 } },
              geometry: { coordinates: [[75.8577, 22.7196], [75.88, 22.76], [75.91, 22.801]] },
            },
          ],
        }),
      };
    };

    const r1 = await calculateRoadRoute({ origin: o, destination: d, fetchImpl: mockOrs });
    const r2 = await calculateRoadRoute({ origin: o, destination: d, fetchImpl: mockOrs });
    assert.equal(orsCalls, 1, 'Expected route cache hit');
    assert.equal(r1.provider, 'OPENROUTESERVICE');
    assert.equal(r1.isRoadVerified, true);
    assert.equal(r1.distanceKm, 12.45);
    assert.deepEqual(r1.geometry[0], [22.7196, 75.8577]); // Leaflet [lat, lng] order
    assert.equal(r2.cached, true);
  } finally {
    if (prevKey === undefined) delete process.env.OPENROUTESERVICE_API_KEY;
    else process.env.OPENROUTESERVICE_API_KEY = prevKey;
  }
});

test('4. Spherical GeoJSON polygon area rejects self-intersection & preserves 4046.8564224 m²/acre', () => {
  // Valid ~1 hectare square near Indore
  const valid = {
    type: 'Polygon',
    coordinates: [[
      [75.8500, 22.7200],
      [75.8510, 22.7200],
      [75.8510, 22.7209],
      [75.8500, 22.7209],
      [75.8500, 22.7200],
    ]],
  };
  const res = computeGeoJsonPolygonArea(valid);
  assert.ok(res.acres > 2.2 && res.acres < 2.8, `Expected ~2.5 acres, got ${res.acres}`);

  // Self-intersecting bowtie polygon MUST throw
  const bowtie = {
    type: 'Polygon',
    coordinates: [[
      [75.8500, 22.7200],
      [75.8510, 22.7209],
      [75.8510, 22.7200],
      [75.8500, 22.7209],
      [75.8500, 22.7200],
    ]],
  };
  assert.throws(() => computeGeoJsonPolygonArea(bowtie));
});

test('5. Controlled LIVE Open-Meteo smoke test (Indore 22.7196, 75.8577)', async () => {
  clearWeatherCache();
  const live = await fetchHourlyOpenMeteoForecast({ latitude: 22.7196, longitude: 75.8577, forecastDays: 2 });
  assert.equal(live.ok, true, `Expected live Open-Meteo success, got: ${live.reason}`);
  assert.equal(live.source, 'OPEN_METEO_LIVE');
  assert.equal(live.timezone, 'Asia/Kolkata');
  assert.ok(live.hourly.length >= 24);
});
