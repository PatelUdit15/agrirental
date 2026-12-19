# KrishiSetu — Booking Manager Architecture

## Overview
The **Booking Manager & Agricultural Operations Command Center** lives cleanly as a modular backend package (`backend/src/modules/booking/`) and role-guarded frontend workspace (`frontend/src/pages/booking/`), reusing all existing PostgreSQL tables across Udit, Rohit, Daksh, and Ritesh with **zero duplicate core entities**.

## Backend Modules (`backend/src/modules/booking/`)
- `booking.db.js` — Shared `pg.Pool`, Indian phone normalizer, IST formatting, audit logging (`audit_logs`), non-blocking notifications (`notifications`), Hindi confirmation generator.
- `geoAndUnits.service.js` — District-specific area conversion (`unit_conversions`), spherical excess polygon area estimator (`1 acre = 4,046.8564224 m²`) with self-intersection validation, and travel estimation (`village_travel_times` matrix + Haversine fallback).
- `weatherAndFuel.service.js` — Configurable weather rules (`weather_rules`), observations (`weather_records`), optional Open-Meteo live fetch with graceful fallback, machine fuel configs (`equipment_fuel_configs`), depot diesel stock (`diesel_depot_stock`), refueling plan creation, and fuel anomaly review flags.
- `bookingCore.service.js` — Command center live analytics, unified inquiry lifecycle, farmer profiles with Khata dues integration (`invoices`), fields & GIS polygons, farmer groups & Sarpanch parent+child bulk bookings, Hindi message generator.
- `scheduling.service.js` — Deterministic constraint-based multi-resource recommender, maintenance/breakdown eligibility, bidirectional travel gap validation, transactional confirmation with PostgreSQL advisory locks + GiST exclusion constraint (`no_overlapping_active_allocations`), fair FCFS queue, audited overrides, rescheduling, atomic cancellation release, Harvest→Straw Reaper linked follow-ups, fulfillment requests, operational reports.
- `booking.routes.js` — Express router mounted at `/api/v1/booking` with Zod validation, JWT `authenticate`, and `requireRoles`.

## Preserved Existing Integrations
- **Exotel Telephony** (`/api/webhooks/exotel/*`, `/api/v1/telephony/*`, `/booking/communications`)
- **Twilio WhatsApp Phase 0** (`/api/webhooks/twilio/whatsapp`)
- **Rohit Equipment, Maintenance, Breakdowns, Fuel Logs, Spare Parts & Tool Rentals**
- **Daksh Finance (`invoices`, `payments`, `notifications`, `audit_logs`)**
- **Ritesh Machine Operator Portal (`/api/v1/operator/*`)**

## Additive Migration
- `backend/prisma/migrations/20261219193000_booking_command_center_additive/migration.sql`
- Purely additive (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, idempotent seed inserts). Zero `DROP`, `TRUNCATE`, or destructive alterations.
