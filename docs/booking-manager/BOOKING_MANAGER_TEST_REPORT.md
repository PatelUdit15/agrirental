# Booking Manager & Operations Command Center — Test Report

## Date
2026-12-19 (IST)

## Frontend Production Build
Command: `cd frontend && npm run build`
- Result: **PASS** (`vite build` succeeded in `2.50s`, 2158 modules transformed, 0 errors).

## Booking Manager Backend Automated Suite
File: `backend/tests/booking-command-center.test.js`
1. District-specific bigha conversion (`Indore = 0.625`, `Dewas = 0.5625`, missing district returns `verified: false`, `MISSING_RULE`) — **PASS**
2. Geodesic polygon area calculation (`1 acre = 4,046.8564224 m²`) & self-intersection rejection — **PASS**
3. Travel estimation (`village_travel_times` matrix + Haversine fallback + mandatory buffers) — **PASS**
4. Auth & RBAC enforcement (`401` unauthenticated, `403` operator mutation, `403` booking manager priority override) — **PASS**
5. Live Command Center Dashboard, Reference, Weather, Readiness, Timeline & Reports return `200` — **PASS**
6. Manual inquiry lifecycle, farmer phone auto-match, duplicate farmer rejection (`409`), unpowered attachment fuel check (`NOT_APPLICABLE`) — **PASS**
7. Smart scheduler + concurrent double-booking race prevention (`[201, 409]`) + travel buffer conflict (`409 SCHEDULING_TRAVEL_CONFLICT`) + atomic cancellation release — **PASS**
8. Bulk Sarpanch booking (1 parent + 2 child bookings, group rate override, duplicate rejection `400`) — **PASS**
9. Completing Combine Harvester booking creates linked Straw Reaper follow-up (`PENDING_RATE`) — **PASS**

*Summary:* **9 / 9 assertions passed.** (Fixed 2 real schema bugs caught by tests during verification: `service_billing_unit` enum casts on `booking_rate_snapshots`/`group_rates`, and explicit `updated_at` timestamps on Straw Reaper follow-up insert.)

## Regression Suites (Zero Regressions)
Command: `node --test --test-concurrency=1 tests/inventory-maintenance.test.js tests/phase2-inventory.test.js tests/exotel-telephony.test.js tests/twilio-whatsapp-phase0.test.js`
- `exotel-telephony.test.js`: **3 / 3 PASS**
- `twilio-whatsapp-phase0.test.js`: **1 / 1 PASS**
- `inventory-maintenance.test.js`: **9 / 9 PASS**
- `phase2-inventory.test.js`: **6 / 6 PASS**
- Total: **19 / 19 PASS**, `exit 0` (`31.18s`).

## Bugs Caught & Fixed During Testing
1. `column "billing_unit" is of type service_billing_unit but expression is of type "BillingUnit"` — updated `toSnapshotBillingUnit()` and SQL casts in `bookingCore.service.js` and `scheduling.service.js`.
2. `null value in column "updated_at" of relation "bookings"` — added `created_at, updated_at` to `completeBooking()` Straw Reaper follow-up insert.
3. Sequential `await` calls on single transaction `pg.Client` inside `evaluateMaintenanceEligibility()` and `createOrConfirmBooking()` to eliminate `pg@9.0` deprecation warning.

## Known Limitations / Not Verified Here
- Browser click-through verification via Chrome DevTools was **not** run in this session (API + Vite production build verified).
- Leaflet/external satellite tiles are intentionally optional; the interactive field polygon mapper and village dispatch map use an offline-safe SVG projection canvas so they work reliably without internet or API keys.
- Live Open-Meteo weather fetching has a 2.5s timeout fallback to database `weather_records` and was not tested against live network downtime.
- Twilio WhatsApp free trial remains blocked for dynamic TwiML/free-form outbound replies (unchanged from prior session).
- Exotel webhook requires live credentials + ngrok URL for real carrier call verification.
