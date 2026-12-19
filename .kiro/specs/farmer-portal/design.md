# Design — Farmer Portal (Dharti ERP)

## Overview

This design adds the missing **FARMER-facing role** to the existing Dharti ERP modular monolith
(Express + Prisma/PostgreSQL + Zod + JWT; React + Vite + Tailwind frontend). It is an
**audit-first, additive-reuse** design: every farmer-visible charge, acreage, queue position,
ledger balance, settlement figure and notification is produced by the module that already owns
that data (Udit's booking-fleet, Ritesh's operator, Rohit's inventory-maintenance, Daksh's
finance/master-data/notifications). The farmer module never becomes a second source of truth.

The design covers:

- a documented audit of existing modules and their exported integration contracts (Requirement 1),
- FARMER role + mobile-number credential login issuing JWTs that carry `role=FARMER` and the
  authenticated `farmerId` (Requirement 2),
- farmer dashboard aggregation with per-section resilience (Requirement 3),
- farmer profile and field registration reusing district-specific Bigha→Acre conversion (Requirement 4),
- equipment catalogue, estimated charges and booking **requests** with the distinct
  `pending-rate-configuration` vs `pending-allocation` statuses (Requirements 5, 11),
- booking tracking, fair-queue reads, cancel/reschedule **requests** and group bookings (Requirement 6),
- work verification, disputes and the verification-gated billing flow (Requirement 7),
- small tool rental requests and deposit-settlement display (Requirement 8),
- invoices, farmer-submitted payments (pending verification), dues and digital khata (Requirement 9),
- idempotent Straw Reaper follow-up presentation and confirmation (Requirement 10),
- Hindi-default farmer notifications through shared infrastructure (Requirement 12),
- deterministic validation, error-envelope and idempotency behavior (Requirement 13).

Correctness properties CP-1..CP-13 from `requirements.md` are restated with traceability and
mapped to property-based tests under the existing `node --test --test-concurrency=1` harness.

## Context

Grounding facts established by reading the current codebase (paths are workspace-relative):

- **App wiring** (`backend/src/app.js`): modules mounted under `/api/v1` — `auth`, `admin`,
  `admin/master-data`, `admin/pricing`, `notifications`, `dashboard`, `reports`,
  `finance/{invoices,payments,khata,expenses,payroll,loans,subsidies,deposits,reconciliation}`,
  `integrations`, `operator`, and inventory-maintenance routes mounted at `/api/v1`.
  Shared middleware: `authenticate`, `rbac` (`requireRoles`/`requirePermissions`), `validate`
  (Zod body/query/params), `audit`, `upload`, `errorHandler` (+ JSON-parse and Prisma error mapping).
- **Shared helpers** (`backend/src/shared/`): `apiResponse.js` (success envelope
  `{success,message,data}`; error envelope `{success:false,code,message[,details]}`), `AppError.js`
  (`Errors.badRequest/unauthorized/forbidden/notFound/conflict/unprocessable…`), `decimal.js`
  (`roundMoney`, `roundQty`, `moneyStr`, `sumDecimals`, Decimal clone with 40-digit precision),
  `audit.js`, `pagination.js`, `refCode.js`, `codeGen.js`, `validators.js`, `dates.js`.
- **Config**: `permissions.js` (permission registry + `DEFAULT_ROLE_PERMISSIONS`),
  `constants.js` (`ROLES`, `ROLE_DESCRIPTIONS`, `STANDARD_SERVICE_RATES`, khata
  `followUpIntervalDays` inside `payment_reminder_policy` defaults), `env.js` (JWT secrets,
  access 15m / refresh 7d lifecycle).
- **Prisma clients**: two singletons exist — `src/config/db.js` (used by auth/middleware/finance/
  operator/inventory) and `src/config/prisma.js` (used by booking-fleet services and the
  `daksh.*`/`rohit.*` adapters). Both instantiate the same generated client.
- **Auth today** (`modules/auth/`): email+password login, refresh-token family rotation with reuse
  detection, logout, change-password; access-token claims are `{sub, email, role}`; audit actions
  `AUTH_LOGIN_SUCCESS/FAILED`, `AUTH_LOGOUT`, `AUTH_PASSWORD_CHANGED`.
- **Finance (Daksh)**: `invoices.service.js` (`createInvoice/listInvoices/getInvoiceById/
  createInvoiceAdjustment/cancelInvoice`, idempotency-key aware), `payments.service.js`
  (`recordPayment/confirmPayment/allocateExistingPayment/reversePayment/listPayments/
  getPaymentById`; `Payment.status ∈ {PENDING,CONFIRMED,REVERSED,FAILED}`,
  `isManualVerification`, unique `upiTransactionRef`, idempotency key), `khata.service.js`
  (`listFarmerKhata/getFarmerLedger/getReceivablesByVillage/sendPaymentReminder/
  runScheduledPaymentReminders`; farmer ledger with signed debit/credit entries and running
  balance), `deposits.service.js` (`collectDeposit/settleDeposit/confirmDepositRefund/listDeposits`
  over `deposit_ledger_entries`).
- **Notifications (Daksh)**: `notifications.service.js` — template registry with Hindi/English
  rows, `renderTemplate` + `findUnresolvedPlaceholders`, `sendNotification({data,...})` honoring
  `templateCode`/`eventType`+`language` (default `hi`), channel selection, `dedupeKey` uniqueness,
  `IN_APP` channel delivered internally, `markNotificationRead`, `listNotifications` with
  staff-visibility filtering.
- **Booking & fleet (Udit)**: services `booking.service.js` (`createBooking` with idempotency key,
  `confirmBooking` with deterministic advisory locks + `booking_rate_snapshots`,
  `waitlistBooking`, `cancelBooking`, `rescheduleBooking` preserving queue priority and rate
  snapshot, `handleJobCompletedEvent` idempotent consumer), `queue.service.js` (list with 1-based
  `effectiveRank`, `QUEUED/WAITLISTED/PROMOTED`, staff-only `overridePriority`/`promoteQueueEntry`),
  `pricing.service.js` (`resolveRate` returning group-rate → standard-rate → `isConfigured:false`,
  `calculateEstimatedAmount`, `estimateDurationMinutes`), `followup.service.js`
  (`createStrawReaperFollowUp` with `linked_bookings` unique `(sourceBookingId, linkType)` and
  `PENDING_RATE` linked status), `scheduling/travel/weather/breakdown` services; route modules
  `routes.js` (staff RBAC via role lists) and `master.routes.js` (villages, unit conversions,
  farmers CRUD, fields with district conversion, farmer groups, group rates, rental services,
  rate updates, inquiries + follow-ups + idempotent convert); Zod schemas in `validators.js`
  (`farmerSchema`, `fieldSchema`, `createBookingSchema`, `rescheduleSchema`, `inquirySchema`, …).
- **Operator (Ritesh)**: `operator.service.js` (job state machine incl. `PENDING_VERIFICATION`,
  meter readings, area measurements, downtime, `submitVerification` supporting farmer
  `VERIFIED`/`DISPUTED` outcomes with method `ONSCREEN_CONFIRMATION`/`ONSCREEN_SIGNATURE`/
  `FARMER_OTP_SIMULATED`/`MANAGER_OVERRIDE`, dispute reason requirement, manager review paths),
  `operator.publicService.js` (`createJobFromAssignment`, `getJobsByBooking`,
  `getJobCompletionContract`), `operator.integrations.js` + `adapters/ritesh.jobs.adapter.js`
  (job handoff consumed by booking confirmation).
- **Inventory & maintenance (Rohit)**: `tools.service.js` exports `listTools, listToolRentals,
  getToolRentalById, checkoutTool, returnTool, listOverdueRentals, sendOverdueReminder,
  updateFollowUp, listDeposits, settleDeposit, calculateSettlementAmounts,
  getChecklistTemplateForType` (settlement arithmetic already implements deposit-liability rules);
  module `index.js` publishes the cross-team integration contract; adapters `farmerAdapter`,
  `financeAdapter`, `notificationAdapter`, `operatorAdapter`, `schedulingAdapter`,
  `integrationPool`.
- **Integrations**: `modules/integrations/upstreamAdapter.js` (live-table readers incl.
  `getUpstreamFarmerDirectory`, `getJobVerificationState`, `listUpstreamToolRentals`),
  `events.service.js` + `processed_events` durable inbox, `adapters/daksh.notification.adapter.js`
  (raw-SQL notification insert used by booking flows; note: it hardcodes `language='en'`),
  `daksh.finance.adapter.js` (live invoice outstanding reads), `ritesh.jobs.adapter.js`,
  `rohit.fleet.adapter.js` (`extEquipmentRef` reads).
- **Frontend**: `frontend/src` with `App.jsx`, `routes/AppRoutes.jsx` (`ProtectedShell`
  permission/role gating + role-based home redirect), `context/AuthContext.jsx` +
  `ToastContext.jsx`, `config/navigation.js` (permission-driven `NAV_GROUPS`,
  `getDefaultHomeForUser`), `services/api.js` (axios with single-flight refresh) and `lib/api.js`
  (dev client + INR/IST formatters), `components/shared` + `adapters/shared-ui`, page folders
  `admin, auth, finance, inventory, mechanic, notifications, operator, reports, shared`, and
  `modules/booking-fleet`, `modules/operator`.
- **Tests**: `backend/tests/*.test.js` executed by
  `node --test --test-concurrency=1 tests/*.test.js`; `acceptance.test.js` shows the reusable
  harness pattern (in-process `createApp()` HTTP server on an ephemeral port, `api()` fetch helper,
  RUN_TAG cleanup), and `booking-fleet.test.js` exercises services directly against live
  PostgreSQL.
## Goals

- Ship an additive `backend/src/modules/farmer` module plus `/farmer/*` frontend pages that expose
  farmer-owned views and actions over existing authoritative services.
- Let a farmer sign in with a registered mobile number and credentials; tokens carry
  `role=FARMER` plus the farmer's `farmerId`; every farmer endpoint enforces role-level RBAC and
  record-level `farmerId` scoping resolved from the token, never from request input.
- Reuse registered farmer/field master data and district-specific Bigha→Acre conversion for
  repeat bookings, with no duplicate field registration per `(farmer, village, plot)`.
- Present catalogue rates/deposits and estimated charges strictly from `pricingService.resolveRate`
  and rental-service master data; preserve confirmed-booking rate snapshots; never display an
  invented rate (Straw Reaper stays unpriced until configured → `pending-rate-configuration`).
- Present bookings/queue/waitlist states exactly as returned by booking/queue services; farmer
  cancel/reschedule are **requests** through those services; no farmer-reachable queue order,
  priority, promotion or allocation controls.
- Present verification payloads (actual acres, meter readings, billable hours, photos, expected
  charge) and record farmer confirm/dispute additively on Ritesh's verification contract, with
  finance billing gated on `VERIFIED`/dispute-resolved.
- Present tool rentals and deposit-settlement fields exactly as returned by Rohit's tools/deposit
  services and Daksh's deposit ledger; farmer tool requests capture deposit acknowledgement and
  snapshots.
- Present invoices/payments/khata from Daksh's services; farmer-submitted UPI/credit payments are
  recorded `PENDING` with manual verification and contribute zero until verified, then exactly once.
- Present Straw Reaper follow-ups and confirm them through the existing booking service; follow-up
  generation stays idempotent.
- Deliver farmer notifications through the shared notification infrastructure with Hindi default
  and recorded language, including exactly-one dedupe per trigger occurrence and reminder cadence
  bounds.
- Reuse the API envelopes, Zod validation pipeline, audit logging, shared UI kit and design tokens.

## Non-Goals

- No changes to staff-role behavior: booking allocation/confirmation, queue overrides and
  promotions, payroll, expenses, inventory maintenance, master-data/pricing administration,
  notification administration remain staff-only, with existing request/response contracts preserved.
- No duplicate authoritative entities, rate configuration, conversion configuration or ledger
  storage; farmer module code never writes other domains' tables outside their exported service
  interfaces (it may write its own `farmer_portal_accounts` / `farmer_job_disputes` tables and
  additive columns it owns).
- No live SMS/WhatsApp/UPI/payment-gateway/weather integrations; simulated adapters keep their
  honest `SIMULATED` statuses. No OTP delivery infra (existing `FARMER_OTP_SIMULATED` method stays
  labeled as simulated).
- No new styling system, framework, state-management library, or external services; frontend reuses
  Tailwind tokens, shared components and existing contexts.
- No offline/PWA, no multilingual content beyond Hindi/English label+template rendering, no
  farmer-facing analytics/reports.

## Assumptions

1. A farmer identity is the existing `farmers` row (`id` UUID, `code` `FRM-xxxx`, `full_name`,
   `phone`, `village_id`) owned by Udit's master-data domain; `farmerId` columns across
   invoices/payments/financial_transactions/deposit_ledger_entries/notifications/jobs/tool_rentals
   already reference it by string.
2. Credential bootstrap for farmers happens staff-side initially: the Booking Manager (or Super
   Admin) provisions a farmer portal account (mobile number + initial password / simulated OTP
   reset), exactly like staff user administration today. Self-registration is out of scope.
3. Farmer mobile numbers are exactly 10 digits (R4.7); the farmer's master-data `phone` is the
   login identifier and stays authoritative — account rows store a normalized 10-digit `login_mobile`
   with a uniqueness check against other farmers' registered phones.
4. Money is `Decimal(14,2)` with `roundMoney` (ROUND_HALF_UP to 2dp); acreage uses
   `Decimal(12,3)`/`Decimal(10,4)` columns; the portal only formats, never recomputes differently.
5. The booking-fleet SQL tables created by migration `20261219130000_booking_fleet` (villages,
   unit_conversions, farmers, fields, farmer_groups(+members), rental_services(+resources),
   group_rates, inquiries(+follow_ups), group_bookings, bookings, booking_rate_snapshots,
   operators(+skills/shifts/leaves), resource_allocations, booking_queue, village_travel_times,
   weather_records, reschedule_history, linked_bookings, ext_equipment_refs, ext_breakdown_events,
   ext_job_handoffs) exist in the database and are owned by Udit; farmer flows treat them as
   read/extend-only through services.
6. Node runtime can be restarted to register new mounted routes and the dev seed flag
   `ENABLE_DEV_SEED_SAMPLES` gates sample farmer data, matching current conventions.

## Out of Scope (explicit)

- Real carrier delivery, payment gateway verification callbacks, weather API ingestion.
- Staff UI for farmer account provisioning beyond a minimal additive section on the existing
  admin Users/Roles screens (only what is needed to create/reset a farmer portal account).
- Queue fairness algorithm changes; farmer-visible transitions must preserve other farmers' queue
  ordering (CP-5) without touching queue internals.
- Invoice PDF generation pipeline changes: "downloadable documents" reuse the existing finance
  service document payloads (printable bill + receipt DTOs).

---

## Codebase Audit (Requirement 1)

### Module audit matrix

Owning role, exported contracts relevant to farmer features, and reuse classification
(**R** = reusable without change, **R+** = reusable with additive change, **GAP** = gap requiring
additive extension by the owning module):

| Module (owner) | Exported contract(s) | Farmer use | Class |
|---|---|---|---|
| auth (Daksh) | `login/refreshSession/logout/changePassword`, JWT sign/verify, refresh families | staff login unchanged; farmer needs mobile-number credential login + `farmerId` claim | **R+** (new farmer login path + claim; existing flows untouched) |
| admin/master-data (Daksh) | villages, unit conversions (district→acre), seasons/crops, equipment categories; `masterData.service` CRUD + `convertAreaValue` | catalogue crop/village/district validation; conversion source of truth | **R** (read via service), **R+** for farmer-facing field writes (see booking-fleet row) |
| pricing (Daksh admin) + pricing.service (Udit) | `pricing.routes` rate config; `pricingService.resolveRate`, `calculateEstimatedAmount`, `estimateDurationMinutes`; `RentalRateHistory` | every displayed rate/estimate; unconfigured-rate branch (`isConfigured:false`) | **R** |
| booking-fleet booking (Udit) | `bookingService.createBooking/confirmBooking/waitlistBooking/cancelBooking/rescheduleBooking/handleJobCompletedEvent` | booking request creation, cancel/reschedule requests, completion-driven follow-up | **R** for creation/cancel/reschedule/completion; **R+** farmer-scoped read models (list/detail by `farmerId`) exposed additively |
| booking-fleet queue (Udit) | `queueService.listQueue` (1-based `effectiveRank`, waitlist reason) | queue position/waitlist display | **R** (filter staff list by farmer's booking) — farmer module computes nothing |
| booking-fleet master (Udit) | farmer CRUD, field registration with district conversion, groups/rates, rental services, inquiries (`validators.js` schemas) | profile update, field registration/update, catalogue service list, inquiry capture for portal channel | **R+** (extract route bodies into exported service functions; add `ONLINE_PORTAL` inquiry source and inquiry→booking link) |
| booking-fleet followup (Udit) | `followupService.createStrawReaperFollowUp` (`PENDING_RATE`, idempotent link) | Straw Reaper follow-up presentation/confirmation | **R** (+ farmer-scoped list read model) |
| scheduling/travel/weather/breakdown (Udit) | feasibility checks, delays, waitlist reasons | surfaced delay/waitlist states (read-only through booking read models) | **R** |
| operator (Ritesh) | `operator.service.submitVerification` (farmer VERIFIED/DISPUTED), job read models, meter/area/downtime records; `operator.publicService.getJobCompletionContract/getJobsByBooking` | verification payload display, farmer confirm, dispute raise | **R** for reads; **R+** (additive `PORTAL_CONFIRMATION` method value, farmer-scoped job reads, dispute status/resolution fields, farmer dispute table hooks) |
| inventory tools (Rohit) | `tools.service` exports incl. `checkoutTool/returnTool/settleDeposit/calculateSettlementAmounts/listTools/listToolRentals`; `farmerAdapter`, `financeAdapter`, `notificationAdapter` | tool catalogue, rental request, settlement display, deposit snapshot | **R** for catalogue/reads/settlement math; **R+** (farmer-scoped rental list/detail, request wrapper enforcing acknowledgement + concurrency idempotency key) |
| finance (Daksh) | invoices/payments/khata/deposits services listed in Context | invoice/payment/khata/dues display; farmer payment submission | **R** for reads; **R+** (farmer-submitted payment creation pinned to `PENDING` + manual verification; farmer dues aggregation incl. unsettled tool payables) |
| notifications (Daksh) | `notifications.service.sendNotification/markNotificationRead/listTemplates/listNotifications` (template language default `hi`, `dedupeKey`) | all farmer notification creation/read marking | **R** (+ seed of farmer event templates) |
| integrations (shared) | `processed_events` durable inbox, `upstreamAdapter` farmer directory/tool rentals/job verification state | idempotency for farmer submissions; enrichment for farmer-facing read models | **R** |
| frontend shared | `AppLayout/EmptyState/LoadingSkeleton`, ToastContext, `ProtectedShell`, navigation config | farmer pages chrome and states | **R** (+ additive farmer nav group, language context) |

### Audit findings and gaps (mapped to features)

1. **GAP (auth/Daksh)** — No FARMER role, no mobile-number login, tokens lack `farmerId`.
   → Requirement 2 feature: `RoleCode.FARMER`, `farmer_portal_accounts`, farmer login endpoint,
   claim extension. Additive; staff flows untouched.
2. **GAP (master-data/booking-fleet boundary)** — Farmer/field writes live inline in
   `booking-fleet/master.routes.js` route handlers, so no exported service exists for the farmer
   module to call. → Requirement 4 feature: extract the existing handler bodies verbatim into an
   exported Udit-owned service (`farmerPortal.service.js` in booking-fleet) preserving current
   staff routes as thin wrappers; add district-conversion rejection and duplicate-plot reuse rules
   (already present for staff fields) for farmer submissions.
3. **GAP (booking-fleet)** — No farmer-scoped booking list/detail read model exposing status,
   queue position, waitlist reason, allocations (machine/operator) and follow-up links per farmer.
   → Requirements 5–6, 10: additive read-model functions filtered by `farmerId` (no new writes).
4. **GAP (operator/Ritesh)** — Verification supports farmer confirm/dispute statuses but has no
   portal confirmation method value, no structured dispute reason set (`INCORRECT_AREA`,
   `INCORRECT_HOURS`, `INCORRECT_CHARGES`), no dispute status/resolution columns, no farmer-scoped
   job reads, and dispute routing to the responsible manager is implicit. → Requirement 7:
   additive enum value + columns + `farmer_job_disputes` table + farmer-scoped reads/confirm/dispute
   service functions.
5. **GAP (finance/Daksh)** — Payment creation is staff-oriented (`farmerId` supplied in payload,
   status defaults `CONFIRMED`); farmer submissions must be `PENDING` with manual verification and
   amount bounded by the farmer's own outstanding dues; dues aggregation must add unsettled
   tool-rental payables to invoice outstanding. → Requirements 9, 3: additive
   `submitFarmerPayment` + `getFarmerOutstandingDues` service functions (staff routes untouched).
6. **GAP (inventory/Rohit)** — Tool checkout is staff-invoked without farmer acknowledgement flag
   or farmer-scoped reads; `ToolRental` has no `idempotencyKey` column. → Requirement 8: additive
   column + farmer request wrapper around `checkoutTool` and farmer-scoped list/detail reads that
   merge `deposit_ledger_entries` figures for settlement display; 24–48h return reminder uses the
   existing reminder flow plus a `dedupeKey` guard.
7. **GAP (booking-fleet)** — Inquiry capture enum has no portal channel and inquiries are not
   linked to the booking they convert into. → Requirement 5.6: additive `ONLINE_PORTAL`
   `InquirySource` value and nullable `inquiries.converted_booking_id` for traceability.
8. **GAP (notifications/Daksh)** — Farmer portal event types lack template rows (verification
   confirmed/dispute raised/dispute resolved/follow-up presented/service-in-24h/dues-positive);
   `daksh.notification.adapter.send` hardcodes `language='en'`. → Requirement 12: seed Hindi (and
   English where present) template rows; farmer module sends via `notifications.service.sendNotification`
   (language-aware) instead of the raw adapter; booking flows may switch to the same service call
   additively so farmer confirmations render Hindi by default.
9. **Finding (schema representation, blocks farmer consumption)** — Booking-fleet services and
   `tests/booking-fleet.test.js` reference Prisma delegates (`prisma.farmer`, `prisma.field`,
   `prisma.village`, `prisma.rentalService`, `prisma.booking`, `prisma.bookingQueue`,
   `prisma.groupBooking`, `prisma.farmerGroup`, `prisma.farmerGroupMember`, `prisma.groupRate`,
   `prisma.inquiry`, `prisma.linkedBooking`, `prisma.bookingRateSnapshot`,
   `prisma.resourceAllocation`, `prisma.rescheduleHistory`, `prisma.operator`,
   `prisma.operatorLeave`, `prisma.weatherRecord`, `prisma.unitConversion`,
   `prisma.extEquipmentRef`, `prisma.extJobHandoff`, `prisma.extBreakdownEvent`) whose tables
   exist in SQL migrations but which are **not declared as models in
   `backend/prisma/schema.prisma`** (the generated client snapshot under
   `node_modules/.prisma/client/schema.prisma` confirms their absence). Until these models are
   declared, any farmer (or staff) call path touching those delegates cannot execute.
   Remediation is **additive and schema-representation-only**: declare Prisma models mirroring the
   existing tables (`@@map` snake_case names, enum values matched to the already-created PG types)
   in the same additive migration series as the farmer tables, run `prisma generate`, and record the
   representation step with an empty/no-op SQL migration folder so `migrate deploy` stays
   non-destructive. No column, type or constraint owned by Udit is altered by this step.
10. **Finding (clients/helpers)** — Two Prisma singletons and two audit helpers exist
    (`config/db.js` vs `config/prisma.js`; `middleware/audit.js` vs `shared/audit.js`). The farmer
    module standardizes on: finance/notification/operator/inventory-owned data via `config/db.js`
    through owning services; booking-domain reads/writes via owning booking-fleet services (which
    already use `config/prisma.js`); audit via the same helper the owning service uses, so audit
    rows keep their current shape. No consolidation refactor is in scope.
11. **Finding (queue integrity)** — Queue write operations (`overridePriority`, `promoteQueueEntry`)
    are exposed only behind staff role lists in `booking-fleet/routes.js`. The farmer module mounts
    no route that can set priority, promotion, allocation or equipment/operator preference beyond
    the booking request fields already validated by `createBookingSchema`; payload whitelisting is
    Zod `strict()`-style object shape (no `.passthrough()`), so unknown fields such as
    `priorityScore` fail validation with 400 before any service call (audited).
---

## Architecture

```mermaid
flowchart LR
  subgraph FE[Frontend React/Vite/Tailwind]
    FP["/farmer/* pages<br/>pages/farmer/*"]
    LC["LanguageContext (hi default)"]
    AC["AuthContext + farmer login"]
  end
  subgraph API["Express /api/v1"]
    FR["farmer.routes.js<br/>authenticate + farmerScope + validate"]
    FC["farmer.controller.js"]
    FS["farmer.service.js (+ scoped sub-services)"]
  end
  subgraph OWNERS[Owning staff modules — additive extensions only]
    AUTH["auth (Daksh)<br/>farmer mobile login, farmerId claim"]
    BF["booking-fleet (Udit)<br/>booking/queue/pricing/followup/master + farmerPortal.service"]
    OP["operator (Ritesh)<br/>verification + farmerPortal.service"]
    INV["inventory-maintenance (Rohit)<br/>tools + farmerPortal.service"]
    FIN["finance (Daksh)<br/>invoices/payments/khata/deposits + farmerPortal.service"]
    NOT["notifications (Daksh)<br/>sendNotification + farmer templates"]
    INT["integrations<br/>processed_events inbox"]
  end
  subgraph DB[(PostgreSQL — additive only)]
    T1["farmer_portal_accounts"]
    T2["farmer_job_disputes"]
    T3["+ additive columns/enums"]
    T4["existing authoritative tables"]
  end
  FE -->|axios /api/v1/farmer| FR --> FC --> FS
  FS --> AUTH & BF & OP & INV & FIN & NOT & INT
  AUTH & BF & OP & INV & FIN & NOT --> DB
```

Key decisions:

- **Module placement**: new `backend/src/modules/farmer/` with the standard four-file layout plus
  scoped sub-services; mounted in `app.js` at `/api/v1/farmer` after the finance routes and before
  the operator routes (order irrelevant; additive mount only).
- **Orchestration-only farmer service**: `farmer.service.js` composes owning modules' exported
  functions and formats DTOs; it performs no cross-domain arithmetic other than Decimal
  multiplication already provided by `pricingService.calculateEstimatedAmount` and rounding helpers,
  and no direct writes to other domains' tables.
- **Additive extension pattern per owner**: each owning module gains at most one new exported
  service file (`farmerPortal.service.js` inside that module) whose functions accept an explicit
  actor `{farmerId, userId}` and enforce farmer ownership internally; existing staff routes keep
  their current request/response contracts and permission checks (existing handler bodies may be
  refactored verbatim into shared service functions where the audit identified GAP #2 — staff
  behavior preserved).
- **Idempotency**: farmer mutation submissions require an `Idempotency-Key` header (UUID). The
  farmer module claims a `processed_events` row (`sourceModule='FARMER_PORTAL'`,
  `eventType='FARMER_REQUEST'`, `eventId = key`, payload hash + farmerId stored in `payload`)
  before invoking the owning service, and returns the stored `resultRef` on replay. Conflicts
  (same key, different payload hash or different farmer) map to 409 `IDEMPOTENCY_KEY_CONFLICT`.
  Owning services' own idempotency columns (`bookings.idempotencyKey`, `payments.idempotencyKey`,
  additive `tool_rentals.idempotency_key`, notification `dedupeKey`) remain authoritative for
  exactly-once record creation under concurrency.
- **Background jobs**: one farmer-module scheduler service (interval-driven, mirroring
  `khata.runScheduledPaymentReminders`) drives: 24–48h tool return reminders, dues-positive
  reminder cadence (bounded by the shared `payment_reminder_policy` interval ≥ 7 days and ≤ 1 per
  24h), service-in-24h reminders for confirmed bookings, and trigger notifications listed under
  Requirement 12.2 — all through `notifications.service.sendNotification` with `dedupeKey`s, never
  rolling back the triggering business record on notification failure.

## Components and Interfaces

The farmer feature consists of one new orchestration module plus small additive extension files in
the owning modules (see the Architecture diagram above and the consumed-contracts table below).

### Backend module layout

```
backend/src/modules/farmer/
  farmer.routes.js          # /api/v1/farmer router; authenticate + farmerScope + validate + rate limit on login
  farmer.controller.js       # asyncHandler controllers → sendSuccess/sendError envelopes
  farmer.service.js          # aggregation/orchestration + DTO formatting only
  farmer.auth.service.js     # mobile-number login, account resolution, farmerId claim help, logout passthrough
  farmer.dashboard.service.js# per-section aggregation with isolated failure capture
  farmer.profile.service.js # farmer profile read/update via booking-fleet farmerPortal.service
  farmer.fields.service.js  # field list/register/update via booking-fleet farmerPortal.service
  farmer.catalogue.service.js # services catalogue + estimate via pricingService.resolveRate
  farmer.bookings.service.js# booking request creation, list/detail, cancel/reschedule requests, follow-up confirm
  farmer.jobs.service.js    # pending-verification reads, verify, dispute via operator farmerPortal.service
  farmer.tools.service.js   # portable tool catalogue, rental request, rentals/settlement reads via Rohit service
  farmer.finance.service.js # invoices/payments/khata/dues reads + payment submission via finance farmerPortal.service
  farmer.notifications.service.js # farmer-scoped list, mark-read, unread count
  farmer.scheduler.service.js# reminder/trigger jobs (notifications only)
  farmer.validation.js      # Zod schemas for every body/param/query incl. Idempotency-Key header schema
  farmer.scope.js           # requireFarmerPermission(...) + resolveFarmerContext middleware (farmerId from token)
  farmer.adapters.js        # typed re-exports of owning modules' exported contracts (single import surface)
```

Additive extension files inside owning modules (owned and reviewed by the respective owner):

```
backend/src/modules/booking-fleet/services/farmerPortal.service.js   # Udit: farmer/field writes, farmer booking reads, inquiry capture + convert link, follow-up reads/confirm
backend/src/modules/operator/farmerPortal.service.js                  # Ritesh: farmer job reads, confirm, dispute, dispute resolution views
backend/src/modules/inventory-maintenance/farmerPortal.service.js     # Rohit: farmer tool catalogue/rental request/rental reads/merged settlement view
backend/src/modules/finance/farmerPortal.service.js                  # Daksh: farmer invoices/payments/khata reads, payment submission, dues aggregation
backend/src/modules/auth/farmerLogin.service.js                       # Daksh: farmer mobile login (reuses token/refresh/audit helpers)
```

## User-flow / UX contract

All routes live under `/farmer/*`; mobile-first layout verified at 360px with shared design
tokens; every screen renders loading / error / empty / success states from
`components/shared` (`LoadingSkeleton`, `EmptyState`, `ToastContext`).

1. **Login** (`/farmer/login`): mobile number + password fields (Hindi-labeled). Submit →
   `POST /api/v1/farmer/auth/login`. Wrong/unregistered credentials show one identical Hindi
   message; account-deactivated shows the standard forbidden message. On success the frontend stores
   tokens via the existing `services/api.js` single-flight refresh flow and redirects to
   `/farmer/dashboard` (`getDefaultHomeForUser` gains `FARMER → /farmer/dashboard`).
2. **Dashboard** (`/farmer/dashboard`): sections — upcoming bookings (5 soonest, service date ≥
   today), active jobs (5 most recent in-progress states), completed services (5 most recently
   verified), pending requests (5 most recent awaiting allocation, split-labeled
   `pending-allocation` vs `pending-rate-configuration`), outstanding dues (money, 2dp), recent
   payments (5), active tool rentals (5 earliest expected return), unread notification count. Each
   section fetches independently and renders its own error/empty state; a failing section never
   blanks the page. Labels render in the farmer's language (Hindi default); label-render failure
   falls back to Hindi while notification content still renders in the selected language.
3. **Profile** (`/farmer/profile`): name, mobile, village (read-only village), update via
   `PUT /farmer/profile`; mobile must be exactly 10 digits and unique across farmers; language
   preference selector (Hindi default) persisted to the farmer portal account; password change
   reuses the existing auth change-password screen pattern.
4. **Fields** (`/farmer/fields`): list of own fields with original Bigha measurement, applied
   conversion factor, standardized acres (3dp) and crop/village/district; register/update form
   validates Bigha > 0 with ≤ 2 decimals and existing village/crop/district; missing district
   conversion shows a validation error naming the district; re-submitting an existing
   `(village, plot)` updates that field record instead of creating a second one.
5. **Catalogue & booking request** (`/farmer/catalogue`, `/farmer/bookings/new`): service cards
   (Tractor+Rotavator ₹1,000/hr, Seed Drill ₹900/acre, Combine Harvester ₹2,000/acre, Small Tools
   ₹300/day + ₹1,000 deposit, Straw Reaper shown **without price** until configured) sourced from
   pricing/master-data; request form selects field, crop, requested start/end, service, estimated
   quantity; live estimate panel shows rate × quantity (2dp) with the rate/unit/quantity/deposit
   used, or the explicit `pending-rate-configuration` notice; submission records the
   `ONLINE_PORTAL` inquiry channel and returns a confirmation card with request identifier,
   captured details, estimate (when configured) and pending status.
6. **Booking tracking** (`/farmer/bookings`, `/farmer/bookings/:id`): per booking — status badge
   (pending / waitlisted / reschedule-required / confirmed / in-progress / completed / cancelled),
   queue position (1-based) or waitlist state + recorded waitlist reason, estimated service date
   or an explicit *not yet scheduled* marker, assigned machine + operator or an explicit
   *not yet assigned* marker; group bookings are labeled as group bookings with the group rate
   applied per line and no other participant's name/phone/village shown; cancel and reschedule
   request dialogs capture optional reason ≤ 500 chars and (reschedule) new requested start;
   confirmed Straw Reaper follow-ups appear in the same list; the follow-ups screen
   (`/farmer/follow-ups`) lists generated requests with reference code, linked harvesting
   booking, field, verified acreage and current status (incl. pending-rate-configuration) and a
   confirm action recording a timestamp.
7. **Work verification & disputes** (`/farmer/jobs`, `/farmer/jobs/:id/verify`): pending-verification
   jobs show actual acres (3dp), start/end meter readings, billable hours after idle deductions,
   completion photographs and expected charge from pricing resolution; confirm records
   `PORTAL_CONFIRMATION` with timestamp and sends the work-confirmed notification; dispute dialog
   requires exactly one reason (incorrect area / hours / charges) plus description ≤ 1,000 chars;
   disputed jobs show dispute status (open → resolved) with resolution outcome and a
   resolution notification.
8. **Tool rentals** (`/farmer/tools`, `/farmer/tool-rentals`): portable tool cards with daily
   charge, security deposit and availability; request flow requires checkout date, expected return
   date (strictly after checkout) and explicit ₹1,000 deposit acknowledgement checkbox before
   submission; rental cards show checkout/expected return/elapsed days, overdue marking with late
   charge at the configured late daily rate, checkout/return condition records (photos where
   recorded) or explicit *not yet returned*, and the full settlement figures (normal charge, late
   charges, approved damage deductions, deposit collected/deducted, refund due, excess damage
   payable, remaining rental payable) plus refund status (`refund due` until finance confirms,
   then `refunded` with the refunded amount).
9. **Invoices / payments / khata** (`/farmer/invoices`, `/farmer/invoices/:id`,
   `/farmer/payments`, `/farmer/khata`): invoice cards with issue/due dates, status
   (issued/partially paid/paid), total/paid/outstanding, GST exemption flag and line items
   (job/tool source, quantity, applied rate, group-rate flag, line total); invoice and receipt
   documents download only for own records; payment submission form (cash / UPI /
   post-harvest credit declaration) with amount, UPI reference when UPI, expected mandi date when
   credit, accepting partial amounts ≤ outstanding dues; submitted payments display `pending`
   until a finance user verifies, then show `verified` with exactly-once effects on invoice paid
   amounts, dues reduction and khata credits; khata screen shows dues (= invoice outstanding +
   unsettled tool payables) and the full debit/credit ledger with running balances.
10. **Notifications** (`/farmer/notifications`): own IN_APP notification list in the farmer's
    language (Hindi default), open action marks exactly that notification read and refreshes the
    dashboard unread count badge.
11. **Language preference**: selector on profile persists `preferredLanguage ∈ {hi,en}`;
    absence resolves to `hi`. Label dictionaries and notification template selection treat label
    rendering and notification rendering as independent operations (label failure → Hindi labels;
    notification English-render failure → Hindi template fallback).

## API endpoint table

All endpoints under `/api/v1/farmer`. Auth column: `F` = authenticated FARMER role + farmer scope
(`farmer:*` permission listed); mutation rows additionally require the `Idempotency-Key` header.

| Method & path | Purpose | Permission | Validates requirements |
|---|---|---|---|
| POST `/farmer/auth/login` | mobile + password login, tokens with farmerId | public (rate-limited) | R2.2, R2.5, R2.6 |
| GET `/farmer/profile` | own profile (name, mobile, village) | `farmer:profile:read` | R4.1 |
| PUT `/farmer/profile` | update own profile (+ language preference) | `farmer:profile:update` | R4.1, R4.7, R3.5 |
| GET `/farmer/fields` | list own fields | `farmer:fields:read` | R4.2 |
| POST `/farmer/fields` | register/update-by-plot field | `farmer:fields:create` | R4.2–4.6, R4.8 |
| PUT `/farmer/fields/:id` | update own field details | `farmer:fields:update` | R4.2, R4.8 |
| GET `/farmer/catalogue/services` | rentable services + rates/deposits | `farmer:catalogue:read` | R5.1, R5.2, R11.1 |
| POST `/farmer/catalogue/estimate` | rate × quantity estimate (or unconfigured notice) | `farmer:catalogue:read` | R5.4, R5.5, R11.1, R11.6, R11.7 |
| POST `/farmer/bookings/requests` | submit booking request (ONLINE_PORTAL inquiry + booking) | `farmer:bookings:request` + key | R5.3, R5.5–5.10, R4.5 |
| GET `/farmer/bookings` | own bookings incl. follow-ups + queue/waitlist view | `farmer:bookings:read` | R6.1–6.2, R6.8–6.9, R6.12, R10.3 |
| GET `/farmer/bookings/:id` | own booking detail | `farmer:bookings:read` | R6.1–6.2 |
| POST `/farmer/bookings/:id/cancel-request` | request cancellation via booking service | `farmer:bookings:cancel` + key | R6.3–6.5, R6.10 |
| POST `/farmer/bookings/:id/reschedule-request` | request reschedule via booking service | `farmer:bookings:reschedule` + key | R6.3–6.5, R6.10 |
| GET `/farmer/follow-ups` | own Straw Reaper follow-up requests | `farmer:bookings:read` | R10.2, R10.5, R10.8 |
| POST `/farmer/follow-ups/:id/confirm` | confirm own follow-up request | `farmer:bookings:reschedule` + key | R10.6, R10.7 |
| GET `/farmer/jobs` | own jobs (pending-verification + history) | `farmer:jobs:read` | R7.1 |
| GET `/farmer/jobs/:id` | own job verification payload | `farmer:jobs:read` | R7.1 |
| POST `/farmer/jobs/:id/verify` | farmer confirm → VERIFIED (PORTAL_CONFIRMATION) | `farmer:jobs:verify` + key | R7.2, R7.6 |
| POST `/farmer/jobs/:id/dispute` | raise dispute (one reason + description) | `farmer:jobs:dispute` + key | R7.3, R7.4, R7.6, R7.7 |
| GET `/farmer/tools` | portable tool catalogue | `farmer:tool-rentals:read` | R8.1 |
| POST `/farmer/tool-rentals/requests` | tool rental request (ack + dates) | `farmer:tool-rentals:request` + key | R8.1–8.4 |
| GET `/farmer/tool-rentals` | own rentals incl. settlement view | `farmer:tool-rentals:read` | R8.5–8.11 |
| GET `/farmer/tool-rentals/:id` | own rental detail + settlement | `farmer:tool-rentals:read` | R8.6–8.11 |
| GET `/farmer/invoices` | own invoices (+ line items) | `farmer:finance:read` | R9.1, R9.2 |
| GET `/farmer/invoices/:id` | own invoice detail | `farmer:finance:read` | R9.1, R9.3 |
| GET `/farmer/invoices/:id/document` | own printable bill document | `farmer:finance:read` | R9.3 |
| GET `/farmer/payments` | own payments + statuses | `farmer:finance:read` | R9.4, R9.10, R9.11 |
| GET `/farmer/payments/:id/receipt` | own payment receipt document | `farmer:finance:read` | R9.3 |
| POST `/farmer/payments/submissions` | submit cash/UPI/credit payment (PENDING verification) | `farmer:finance:pay` + key | R9.4–9.5, R9.10–9.11 |
| GET `/farmer/khata` | own dues + ledger history | `farmer:finance:read` | R9.7, R9.8 |
| GET `/farmer/dashboard` | sectioned aggregation | `farmer:dashboard:read` | R3.1–3.3, R3.7 |
| GET `/farmer/notifications` | own notifications | `farmer:notifications:read` | R12.1, R12.3, R12.4 |
| POST `/farmer/notifications/:id/read` | mark exactly one read | `farmer:notifications:mark-read` | R12.6, R12.7 |

Staff-side additive admin endpoints (outside the farmer router, existing admin RBAC):
`POST/PATCH /api/v1/admin/farmer-accounts` and `POST /api/v1/admin/farmer-accounts/:id/reset-credential`
under `admin:users:write` for account provisioning/reset (GAP #1 closure; nothing else is added to
admin surfaces).
## Internal & outbound contracts consumed

The farmer module imports only the following existing/additive exported contracts (via
`farmer.adapters.js`):

| Farmer capability | Consumed contract (module → function) | Notes |
|---|---|---|
| Farmer login | `auth/farmerLogin.service.js` → wraps shared JWT/refresh/audit helpers from `auth.service.js` (`parseDurationToMs`, refresh family helpers reused, not duplicated) | issues `{sub,email,role:'FARMER',farmerId}` access token; refresh/logout reuse existing endpoints |
| Profile read/update | `booking-fleet/services/farmerPortal.service.js` → `getFarmerProfile(actor)`, `updateFarmerProfile(actor, data)` (extracted from `master.routes.js` farmer handlers; same Prisma writes + audit action `FARMER_UPDATED`) | enforces `actor.farmerId === farmer.id`; phone uniqueness vs other farmers |
| Field list/register/update | same service → `listFarmerFields(actor)`, `registerFarmerField(actor, data)`, `updateFarmerField(actor, id, data)` (extracted field handler incl. district `unitConversion` lookup, `UNIT_CONVERSION_NOT_CONFIGURED` 422, Decimal `originalArea × toAcreFactor` stored with factor) | duplicate-plot rule: lookup by `(farmerId, villageId, plotIdentifier)` → update instead of create (adds the missing plot identifier semantics using existing `fields.code`/name uniqueness per farmer+plot) |
| Catalogue | `booking-fleet/services/farmerPortal.service.js` → `listRentalServicesForFarmer()` (reads `rentalService` master rows) + `pricing.service.pricingService.resolveRate({serviceId, farmerId})` | returns service fields + `isConfigured`, `appliedRate`, `billingUnit`, `defaultDepositAmount` |
| Estimate | `pricing.service.pricingService.calculateEstimatedAmount(appliedRate, quantity)` | `null` estimate when `!isConfigured` |
| Booking request | `booking-fleet/services/farmerPortal.service.js` → `captureFarmerBookingRequest(actor, payload)` composing: `prisma.inquiry.create({source:'ONLINE_PORTAL', ...})`, `bookingService.createBooking({...payload, farmerId: actor.farmerId, bookingType:'DIRECT', autoConfirm:false, idempotencyKey})`, then `inquiries.convertedBookingId = booking.id` update; returns `{request, booking, resolvedRate}` | reuses `createBookingSchema` semantics; `resolvedRate.isConfigured=false` drives the pending-rate-configuration label |
| Booking list/detail | same service → `listFarmerBookings(actor, query)`, `getFarmerBookingDetail(actor, id)` reading authoritative `booking` includes (`farmer`, `field`, `service`, `rateSnapshot`, `allocations` ACTIVE, `queueEntry`, `jobHandoff`, `groupBooking`, `linkedBooking`) filtered by `farmerId` | queue position sourced from `queueService.listQueue()` entries for that booking (1-based `effectiveRank` or waitlist state/reason); scheduling/date fields read from booking; machine/operator names from ACTIVE allocations |
| Cancel / reschedule request | `booking.service.bookingService.cancelBooking(id, reason, actorUser)` / `rescheduleBooking(id, {newStart, trigger:'MANUAL', reason}, actorUser)` invoked only after ownership + state pre-checks (`COMPLETED/CANCELLED` → 422 invalid state) | rejection propagates service error envelope; on success the response echoes service-returned booking + queue state untouched |
| Follow-up reads/confirm | `booking-fleet/services/farmerPortal.service.js` → `listFarmerFollowUps(actor)`, `confirmFarmerFollowUp(actor, linkedBookingId)`; generation remains `followupService.createStrawReaperFollowUp` triggered by `bookingService.handleJobCompletedEvent` | confirm writes confirmation timestamp additively on the linked booking (`farmer_confirmed_at` column) via booking domain service |
| Job reads / verify / dispute | `operator/farmerPortal.service.js` → `listFarmerJobs(actor, {statusFilter})`, `getFarmerJobVerification(actor, jobId)` (reads `job` + `jobVerification` + `jobAreaMeasurement` latest + `jobMeterReadings` + `approvedWorkHours` + completion photos + `getJobCompletionContract` payload + expected charge via `pricingService.resolveRate`×verified quantity), `confirmFarmerVerification(actor, jobId)` mapping to `operator.service.submitVerification({status:'VERIFIED', verificationMethod:'PORTAL_CONFIRMATION', ...})`, `raiseFarmerDispute(actor, jobId, {reason, description})` mapping to `submitVerification({status:'DISPUTED', disputeReason})` plus `farmer_job_disputes` insert (same transaction) | ownership check `job.farmerId === actor.farmerId`; dispute resolution views read `farmer_job_disputes` + additive verification columns |
| Billing gate (CP-9) | finance `invoices.service.createInvoice` line-item assembly path gains an explicit guarded precondition: for `sourceType='JOB'` items, include the line only when `jobVerification.status==='VERIFIED'` or (`status==='DISPUTED'` and dispute status resolved); verification state read via `integrations.getJobVerificationState(jobId)` or the operator service export | additive check inside the existing finance service function; staff callers see identical behavior for already-verified jobs |
| Tool catalogue / rental request | `inventory-maintenance/farmerPortal.service.js` → `listPortableToolsForFarmer()` wrapping `toolsService.listTools`; `requestFarmerToolRental(actor, payload)` wrapping `toolsService.checkoutTool` with `farmerAcknowledged=true` required, snapshots, and additive `tool_rentals.idempotency_key`; concurrency failures surface the owning service's conflict envelope | ownership enforced before wrapper call |
| Rental reads / settlement view | same service → `listFarmerToolRentals(actor)`, `getFarmerToolRentalDetail(actor, id)` merging `toolsService.getToolRentalById` + inspections (`CHECKOUT`/`RETURN` stage rows, photos) + Daksh `deposits.service.listDeposits`/deposit-ledger entry fields (`normalRentalCharge`, `lateRentalCharge`, `approvedDamageCharge`, `totalCharges`, `depositCollected`, `depositDeduction`, `depositRefundDue`, `depositRefundConfirmed`, `excessDamagePayable`, `priorRentalPaid`, `remainingRentalPayable`, `status`) | farmer-facing fields equal the ledger record verbatim; refund status derives from `status` (`SETTLED_PENDING_REFUND` → `refund due`, `REFUNDED` → `refunded` with amount = `depositRefundDue`) |
| Return reminders (24–48h) | farmer scheduler wraps `toolsService.sendOverdueReminder`-style flow with a notification `dedupeKey` `tool-return-reminder:{toolRentalId}` | exactly one reminder per rental window |
| Invoices / documents | `finance/farmerPortal.service.js` → `listFarmerInvoices(actor, query)`, `getFarmerInvoice(actor, id)` (reuse `invoices.service.listInvoices/getInvoiceById` internals with `farmerId` filter), document DTO reuse of the existing printable bill payload | GST fields (`taxAmount`, `isTaxExemptApplied`) read from the invoice record |
| Payments | same service → `listFarmerPayments(actor)`, `submitFarmerPayment(actor, payload)` building the `payments.service.recordPayment` payload with `status='PENDING'`, `isManualVerification=true`, `collectedByName='Farmer Portal'`, `verifiedBy*` null, method `UPI` requiring `upiTransactionRef`, method `CREDIT_HARVEST` requiring `expectedMandiDate`, amount bounded by `getFarmerOutstandingDues(actor)` | verification remains `payments.service.confirmPayment` staff-only; effects (allocations, khata credits) flow through the existing finance transaction path |
| Dues / khata | same service → `getFarmerOutstandingDues(actor)` = Σ non-cancelled invoice `outstandingAmount` + unsettled tool-rental payables (Σ over farmer rentals of `totalRentalAndLate + approvedDamage − previouslyPaid − linkedInvoiceAmount` where unsettled, computed from authoritative tool rental + deposit-ledger records), and `getFarmerKhata(actor)` wrapping `khata.service.getFarmerLedger(farmerId)` | khata running balance/entries returned verbatim |
| Notifications | `notifications.service.sendNotification({data})` for all farmer triggers with `recipientType:'FARMER'`, `recipientId: farmerId`, `language: account.preferredLanguage || 'hi'`, `channel:'IN_APP'`, `dedupeKey` per trigger occurrence; `markNotificationRead(id)` for exactly-one read; farmer list reads `notifications` filtered by `recipientType/recipientId` + `isRead` count | template rows seeded per event type (Hindi default, English where provided); English-render failure falls back to the Hindi template row |
| Idempotency inbox | `integrations` `processed_events` claim/replay helpers (`events.service.js`) | payload hash + farmerId stored; replay returns stored `resultRef` |

## Data Models

All changes are additive only. Single additive migration series `20261219180000_farmer_portal_*` (naming follows the existing
`<timestamp>_<snake_case_topic>` folder pattern) plus a schema-representation migration for the
audit finding #9. Prisma schema updates mirror the SQL exactly; every change is append-only.

### Enums (append values; `ALTER TYPE ... ADD VALUE`)

- `RoleCode` += `FARMER`
- `InquirySource` += `ONLINE_PORTAL`
- `VerificationMethod` += `PORTAL_CONFIRMATION`
- `DisputeReason` (new enum) `INCORRECT_AREA | INCORRECT_HOURS | INCORRECT_CHARGES`
- `FarmerDisputeStatus` (new enum) `OPEN | RESOLVED`

`config/constants.js` gains `ROLES.FARMER` and a `ROLE_DESCRIPTIONS.FARMER` entry;
`config/permissions.js` gains the farmer permission block (module `farmer`) and
`DEFAULT_ROLE_PERMISSIONS[ROLES.FARMER]` containing **only** farmer-scoped codes:

```
farmer:dashboard:read
farmer:profile:read | farmer:profile:update
farmer:fields:read | farmer:fields:create | farmer:fields:update
farmer:catalogue:read
farmer:bookings:read | farmer:bookings:request | farmer:bookings:cancel | farmer:bookings:reschedule
farmer:jobs:read | farmer:jobs:verify | farmer:jobs:dispute
farmer:tool-rentals:read | farmer:tool-rentals:request
farmer:finance:read | farmer:finance:pay
farmer:notifications:read | farmer:notifications:mark-read
```

No staff permission code is added to the FARMER role, and no farmer code is added to any staff
role's default set (structural invariant asserted in tests).

### New tables

`farmer_portal_accounts` (owned by the farmer module; links auth users to farmers without
altering `users` or `farmers`):

| column | type / constraint |
|---|---|
| `id` | UUID PK |
| `user_id` | UUID NOT NULL UNIQUE → `users(id)` |
| `farmer_id` | VARCHAR(64) NOT NULL UNIQUE (logical reference to `farmers.id`; no FK — farmers are string-ID referenced across domains) |
| `login_mobile` | VARCHAR(10) NOT NULL UNIQUE (normalized 10-digit) |
| `preferred_language` | VARCHAR(8) NOT NULL DEFAULT 'hi' |
| `is_active` | BOOLEAN NOT NULL DEFAULT true |
| `credential_reset_required` | BOOLEAN NOT NULL DEFAULT false |
| `linked_at`, `created_at`, `updated_at` | TIMESTAMPTZ |

`farmer_job_disputes` (owned by the farmer module jointly with Ritesh's verification contract):

| column | type / constraint |
|---|---|
| `id` | UUID PK |
| `dispute_number` | VARCHAR unique (`DSP-` ref code) |
| `job_id` | UUID NOT NULL UNIQUE → `jobs(id)` (one dispute record per job; re-raise updates in place) |
| `farmer_id` | VARCHAR(64) NOT NULL |
| `reason` | `DisputeReason` NOT NULL |
| `description` | VARCHAR(1000) NOT NULL |
| `status` | `FarmerDisputeStatus` NOT NULL DEFAULT 'OPEN' |
| `routed_to_role_id` | UUID (roles.id of responsible manager — Fleet Manager for the disputed job's booking) |
| `resolution_outcome` | TEXT NULL |
| `resolved_at`, `resolved_by_user_id` | NULLable |
| `created_at`, `updated_at` | TIMESTAMPTZ |

Indexes: `(farmer_id)`, `(status)`.

### Additive columns on existing tables

| table | new columns |
|---|---|
| `tool_rentals` | `idempotency_key VARCHAR(120) NULL UNIQUE` |
| `inquiries` | `converted_booking_id UUID NULL` (logical ref to `bookings.id`) |
| `bookings` | `farmer_confirmed_at TIMESTAMPTZ NULL` (Straw Reaper follow-up confirmation timestamp) |
| `job_verifications` | `farmer_confirmed_at TIMESTAMPTZ NULL`, `dispute_status FarmerDisputeStatus NULL`, `dispute_resolution_outcome TEXT NULL`, `dispute_resolved_at TIMESTAMPTZ NULL`, `dispute_resolved_by_user_id UUID NULL` |
| `processed_events` | none (reuse) |

No other table, column, type, constraint or index is modified. No rate/deposit/conversion/ledger
duplicates are introduced.

### Status modeling — pending-rate-configuration vs pending-allocation

The portal derives a **farmer-facing request status** read-model field (no new authoritative state)
from existing authoritative fields:

```
ratePending   := resolvedRate.isConfigured === false            (pricingService.resolveRate,
                 or booking_rate_snapshot absent + service.isRateConfigured false, or
                 linked_bookings.status = 'PENDING_RATE')
pendingRateConfigured  := ratePending && booking.status ∈ {PENDING, WAITLISTED}
pendingAllocation      := !ratePending && booking.status ∈ {PENDING, WAITLISTED}
   && no ACTIVE resource_allocations rows for the booking
confirmedStatus        := booking.status (CONFIRMED / IN_PROGRESS / RESCHEDULE_REQUIRED /
                           COMPLETED / CANCELLED) rendered verbatim
```

The UI labels `pending-rate-configuration` and `pending-allocation` separately; once a rate is
configured, unconfirmed requests recompute the estimate from the live rate on each display, while
confirmed bookings continue to display from the preserved `booking_rate_snapshots` row.

### Idempotency-key reuse on farmer submissions

Every farmer mutation endpoint (booking request, cancel/reschedule request, follow-up confirm,
job verify/dispute, tool rental request, payment submission) accepts `Idempotency-Key` (UUID).
Flow: claim `processed_events` (`eventId = key`) with payload hash + `farmerId` → on success store
`resultRef` (serialized envelope data) → replay returns the stored result verbatim (no duplicate
records); same key with different payload hash or different farmer → 409
`IDEMPOTENCY_KEY_CONFLICT`; concurrent identical claims resolve to exactly one record because the
owning services' unique idempotency columns (`bookings.idempotencyKey`, `payments.idempotencyKey`,
`tool_rentals.idempotency_key`, linked-booking unique link) arbitrate the winner.

### Farmer user linking — chosen minimal additive design

- A farmer portal account creates a `users` row for the farmer using the existing required unique
  fields: `employeeCode = farmers.code` (e.g. `FRM-0001`), `email =
  <farmer.code>@farmer.dhartierp.local` (synthetic, never surfaced), `phone = normalized mobile`,
  `roleId = FARMER role`, `passwordHash` from the staff-issued credential. This avoids altering
  the `users` table and keeps refresh-token/audit joins working unchanged.
- `farmer_portal_accounts` carries the authoritative `user_id ↔ farmer_id` link and the language
  preference. JWT access tokens for FARMER users include `farmerId` (resolved from the account at
  sign time and re-verified against the DB on each request by `farmer.scope.resolveFarmerContext`,
  so tokens cannot be forged by editing claims — the middleware ignores request-supplied farmer
  identifiers entirely).

### Schema-representation migration (audit finding #9)

`20261219175000_booking_fleet_schema_representation/` declares Prisma models for the pre-existing
booking-fleet tables (Village, UnitConversion, Farmer, Field, FarmerGroup(+Member), RentalService
(+ServiceResource), GroupRate, Inquiry(+FollowUp), GroupBooking, Booking(+BookingRateSnapshot),
Operator(+Skill/Shift/Leave), ResourceAllocation, BookingQueue, VillageTravelTime, WeatherRecord,
RescheduleHistory, LinkedBooking, ExtEquipmentRef, ExtBreakdownEvent, ExtJobHandoff) with
`@@map` snake_case names and enum declarations matching the already-created PG enum types. Its SQL
is a guarded no-op (`SELECT 1;` plus a comment) — the tables already exist — and `prisma generate`
afterwards restores the delegates the booking-fleet services/tests reference. No data is copied or
moved; owning domains keep their SQL definitions.
## Security design

- **RBAC**: every farmer route runs `authenticate` → `requirePermissions('farmer:…')` →
  `resolveFarmerContext` (loads the `farmer_portal_accounts` row for `req.user.id`; inactive
  account → 403 `FARMER_ACCOUNT_INACTIVE`; missing link → 403 `FARMER_SCOPE_MISSING`) → `validate`
  (Zod) → controller. Unauthenticated requests yield the standard 401 envelope; authenticated
  non-FARMER roles yield 403 `ROLE_FORBIDDEN` (existing rbac behavior). FARMER never receives staff
  permission codes, and `hasPermission` on the frontend hides staff navigation groups by
  permission, so staff surfaces are not leaked into farmer navigation.
- **Record-level isolation**: owning-module farmer-portal services re-check
  `record.farmerId === actor.farmerId` (or the notification recipient equality) inside the same
  transaction used for any mutation. Cross-farmer identifiers return 403
  `FARMER_RECORD_FORBIDDEN` (or 404 `*_NOT_FOUND` when the record does not exist) with payloads
  containing no other farmer's name, phone, village, dues, balances or booking details; list
  endpoints always filter by the token-resolved farmerId, so pagination cannot widen scope.
- **Deterministic status mapping**: 400 schema/malformed-JSON (`VALIDATION_ERROR` /
  `INVALID_JSON`), 401 auth (`TOKEN_MISSING/TOKEN_EXPIRED/INVALID_CREDENTIALS`), 403 role/scope/
  cross-farmer (`ROLE_FORBIDDEN`/`PERMISSION_DENIED`/`FARMER_RECORD_FORBIDDEN`), 404 unknown ids
  (`*_NOT_FOUND`), 409 concurrency/idempotency conflicts (`RESOURCE_CONFLICT` /
  `IDEMPOTENCY_KEY_CONFLICT` / `DUPLICATE_NOTIFICATION`), 422 semantic invalidity
  (`INVALID_QUANTITY`, `INVALID_TIME_WINDOW`, `UNIT_CONVERSION_NOT_CONFIGURED`,
  `RATE_NOT_CONFIGURED`, `INVALID_VERIFICATION_STAGE`, `DISPUTE_REASON_REQUIRED`,
  `PAYMENT_EXCEEDS_OUTSTANDING`, …), reusing `Errors.*` helpers and the central error handler so
  responses never bypass the envelope.
- **Login hardening**: `/farmer/auth/login` is rate-limited (same limiter policy as staff login);
  unknown mobile and wrong-password paths return an identical 401 `INVALID_CREDENTIALS` envelope
  and message (timing equalized with a dummy bcrypt compare when the account is absent); both
  outcomes plus successes write audit rows (`FARMER_LOGIN_FAILED` reason `MOBILE_NOT_FOUND` /
  `WRONG_PASSWORD`, `FARMER_LOGIN_SUCCESS`). Password change reuses the staff flow with its own
  limiter; refresh-token reuse detection and family revocation apply unchanged.
- **Audit events** (existing `audit_logs` shape, module `farmer`): `FARMER_LOGIN_SUCCESS`,
  `FARMER_LOGIN_FAILED`, `FARMER_AUTHZ_REJECTED`, `FARMER_BOOKING_REQUESTED`,
  `FARMER_BOOKING_CANCEL_REQUESTED`, `FARMER_BOOKING_RESCHEDULE_REQUESTED`,
  `FARMER_FOLLOWUP_CONFIRMED`, `FARMER_JOB_VERIFIED`, `FARMER_JOB_DISPUTED`,
  `FARMER_TOOL_RENTAL_REQUESTED`, `FARMER_PAYMENT_SUBMITTED`, `FARMER_PROFILE_UPDATED`,
  `FARMER_FIELD_SAVED`, `FARMER_NOTIFICATION_READ`, `FARMER_QUEUE_MUTATION_REJECTED`
  (raised when a farmer payload carries queue-order/priority/allocation fields).
- **Queue integrity**: farmer validation schemas use strict object shapes; payloads containing
  `priorityScore`, `queuePosition`, `promotion`, `preferredEquipmentIds`,
  `preferredOperatorId`, `autoConfirm` or similar staff-only knobs are rejected with 400 before any
  service call and audited as `FARMER_QUEUE_MUTATION_REJECTED`; the farmer router exposes no queue
  write route at all.
- **Document access**: invoice/receipt documents are served only through farmer-scoped endpoints
  after ownership checks; the generic `/uploads/:filename` route remains staff-role/permission
  guarded and is not mounted for farmer access.

## Error handling

- Response envelopes are produced exclusively by `shared/apiResponse.js`
  (`sendSuccess(res, data, message, status)` / `sendError(res, status, code, message, details)`);
  controllers never construct ad-hoc JSON.
- Validation runs before any service call for body, params and query (`middleware/validate.js`),
  including the `Idempotency-Key` header schema; malformed JSON is converted by the existing
  error handler (`entity.parse.failed` → 400 `INVALID_JSON`).
- Owning-service failures propagate their `AppError` codes untouched; the farmer dashboard wraps
  each section independently with `Promise.allSettled`-style isolation so one section's error
  payload (`{section, code, message}` inside `data.sectionErrors`) does not fail the aggregation.
- Notification failures are caught, logged and recorded as skipped/failed notification outcomes —
  never rethrown into the business operation that triggered them (R12.8).
- No stack traces or internal identifiers beyond the acting farmer's own record ids appear in
  farmer-facing payloads; production message masking follows the existing error handler.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a
system — essentially, a formal statement about what the system should do. Properties serve as the
bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT is applicable: the farmer portal centers on pure/derived computations (conversion, estimates,
settlement display, dues conservation), state-transition guards (verification, follow-up
idempotence), isolation and rejection atomicity over generated identifiers/payloads, and read-model
fidelity against authoritative records. The properties below restate CP-1..CP-13 from
`requirements.md` (kept verbatim in intent) with requirement traceability; the prework reflection
confirmed they are mutually non-redundant once estimate arithmetic (CP-8) and rejection
atomicity/idempotency (CP-12) are treated as consolidated properties whose test drivers enumerate
the branch clauses, while conservation (CP-2), verification gating (CP-3) and GST computation
(CP-11) remain separate because they validate different requirements' arithmetic.

### Property 1: Farmer-level data isolation
*For any* two distinct authenticated farmers A and B and any generated record identifier owned by B
(booking, job, field, tool rental, invoice, payment, khata entry, notification), every
farmer-scoped read, update, confirm, dispute or cancel request issued by A against that
identifier returns a 403/404 error envelope, and no farmer-scoped response payload addressed to A
contains B's name, phone, village, dues, balances or booking details.
**Validates: Requirements 2.3, 2.4, 2.7, 6.9, 6.10, 7.6, 9.3, 10.7, 12.1**

### Property 2: Outstanding balance conservation
*For any* generated sequence of invoice issuances and payments for one farmer: each invoice's
`outstandingAmount` equals `totalAmount` minus active payment allocations; each payment's
`allocatedAmount + unallocatedAmount` equals its `amount`; and the farmer's khata balance equals
the sum of signed farmer-ledger entries. A partial payment updates the invoice outstanding by
exactly its allocated amount.
**Validates: Requirements 9.6, 9.7**

### Property 3: Unverified payment exclusion
*For any* generated farmer-submitted UPI payment, while its verification status is unverified, the
payment contributes zero to invoice `paidAmount`, outstanding reduction and khata credits; after
verification it contributes exactly its amount once.
**Validates: Requirements 9.10, 9.11**

### Property 4: Deposit settlement arithmetic
*For any* generated tool rental settlement:
`totalCharges = normalRentalCharge + lateRentalCharge + approvedDamageCharge`;
`depositDeduction = min(depositCollected, approvedDamageCharge)`;
`depositRefundDue = depositCollected − depositDeduction`;
`excessDamagePayable = max(approvedDamageCharge − depositCollected, 0)`; and every displayed
farmer-facing field equals the authoritative settlement record's corresponding field.
**Validates: Requirements 8.6, 8.8, 8.9, 8.10, 8.11**

### Property 5: Queue priority preservation
*For any* generated sequence of farmer-visible booking state transitions (creation, cancellation
request, reschedule request, weather delay, waitlist promotion), the relative order of the other
farmers' queued bookings returned by the queue service is preserved — a permutation that is the
identity on all positions not belonging to the acting farmer.
**Validates: Requirements 6.4, 6.5, 6.7, 6.10, 6.11**

### Property 6: District conversion determinism and equivalence
*For any* generated district and Bigha measurement: the standardized acres equal the original
measurement multiplied by that district's configured conversion factor, rounded to 3 decimals;
converting the same input twice yields identical output; fields registered with the same district
and original measurement produce identical stored standardized acres; districts without a
configured factor are rejected with no fallback and no partial record; and later factor changes
never rewrite previously stored standardized acres or applied factor.
**Validates: Requirements 4.3, 4.4, 4.6, 4.9**

### Property 7: Field reuse (no duplicate registration)
*For any* generated returning farmer and existing registered field, every new booking request
references the existing field identifier and the count of field records for that farmer and plot
remains unchanged.
**Validates: Requirements 4.5, 5.3**

### Property 8: Estimate equals pricing resolution
*For any* generated service and requested quantity with a configured rate: the portal's estimated
charge equals the pricing service's resolved rate multiplied by the quantity using Decimal
arithmetic rounded to 2 decimals; for a service without a configured rate the estimate is absent
and the request is marked pending rate configuration; for group bookings the group rate replaces
the standard rate in the same computation; unconfirmed requests recompute from live rates while
confirmed bookings display from the preserved rate snapshot even after configuration changes.
**Validates: Requirements 5.1, 5.4, 5.5, 5.10, 10.5, 10.8, 11.1, 11.2, 11.3, 11.4, 11.6**

### Property 9: Billing gate on verification
*For any* generated job, invoice line items referencing that job exist only when the job's
verification status is verified or its dispute is resolved; disputed and pending-verification jobs
produce zero billable line items.
**Validates: Requirements 7.5, 7.7**

### Property 10: Follow-up idempotence
*For any* generated verified harvesting booking, repeated follow-up generation calls produce
exactly one linked Straw Reaper booking whose estimated quantity equals the job's actual harvested
acreage clamped to the range 0.00–99,999.99 at 2 decimals.
**Validates: Requirements 10.1, 10.4**

### Property 11: GST exemption consistency
*For any* generated invoice: when the exemption setting is enabled, `taxAmount` is zero and
`isTaxExemptApplied` is true; when disabled, `taxAmount` equals `taxableAmount × taxRate` rounded
to 2 decimals.
**Validates: Requirements 9.9**

### Property 12: Rejection atomicity and idempotent submission
*For any* generated invalid farmer payload (schema violation, malformed JSON, unknown identifier,
cross-farmer reference, duplicate idempotency-key violation, semantic invalidity such as
non-positive quantity or end-before-start dates), the response uses the standard error envelope
with the mapped 400/403/404/409/422 status and the database state relevant to the request is
identical before and after the call; and for any repeated identical submission with the same
idempotency key and identical payload, the stored original result is returned without creating a
duplicate record, while concurrent identical submissions create exactly one record.
**Validates: Requirements 5.8, 5.9, 6.7, 6.10, 7.7, 8.3, 8.4, 9.5, 13.1–13.9**

### Property 13: Dashboard aggregation fidelity
*For any* generated farmer state, each dashboard section's counts and amounts equal a reference
computation performed directly over that farmer's database records, and an empty farmer state
yields explicit empty sections (including the unread count recomputation) rather than zero-filled
placeholders.
**Validates: Requirements 3.1, 3.2, 3.3, 12.7**

**Additional invariants asserted as property tests alongside CP-1..CP-13:**

- **Role disjointness**: *For any* permission registry state, the FARMER role's permission set has
  an empty intersection with every staff permission code, and every staff role's default set
  contains no `farmer:*` code. **Validates: Requirement 2.1**
- **Token farmer scope**: *For any* farmer account login, the issued access token payload carries
  `role='FARMER'` and `farmerId` equal to the linked farmer record, while staff logins carry no
  farmerId claim. **Validates: Requirement 2.2**
- **Login enumeration indistinguishability**: *For any* mobile number and password pair, the 401
  envelope (status, code, message) for an unregistered mobile equals that for a wrong password on
  a registered mobile, and no token is issued. **Validates: Requirement 2.6**
- **Submission-channel uniqueness**: *For any* recorded request, exactly one submission channel is
  stored, and farmer-submitted requests record the online-portal channel while staff-captured
  requests preserve their existing channel value. **Validates: Requirement 5.6**
- **Language resolution and fallback**: *For any* farmer language preference and template
  availability outcome, notification rendering selects the preferred language, defaults to Hindi,
  and falls back to the Hindi template when English rendering fails, with the rendered language
  recorded on the notification; label rendering failure leaves notification rendering unaffected.
  **Validates: Requirements 3.5, 3.6, 12.3, 12.4**
- **Notification trigger dedupe and cadence**: *For any* generated trigger occurrence (allocation
  confirmation, queue/waitlist/schedule change, delay, verification recorded, service within 24h,
  tool return within 24–48h, dues becoming positive, follow-up created), exactly one farmer
  notification record exists per occurrence per farmer; dues reminders occur at ≥ 7-day intervals
  and at most once per 24 hours, and cease when dues are zero. **Validates: Requirements 6.6,
  8.12, 12.2, 12.5, 9.12**
- **Notification read exactly-once**: *For any* farmer notification set and any single open
  action, exactly the targeted notification's read state changes and all sibling read states are
  unchanged. **Validates: Requirement 12.6**
- **Notification independence**: *For any* business operation whose farmer notification creation
  fails or is skipped, the operation's recorded outcome is unchanged. **Validates: Requirement 12.8**
## Testing strategy

Dual approach: property-based tests verify the universal properties (CP-1..CP-13 plus the
supplementary invariants) over generated inputs; example/edge tests pin concrete scenarios,
integration seams and side effects. Manual verification walks the farmer acceptance scenarios
end-to-end.

### Property-based testing setup

- **Framework**: the existing runner (`backend/package.json` →
  `node --test --test-concurrency=1 tests/*.test.js`) plus the property-based testing library
  **`fast-check`** added as a backend devDependency (no runtime dependency change; no bespoke
  generator framework). Each property executes **≥ 100 generated iterations** (`fc.assert(prop,
  {numRuns: 100})`, deterministic seed recorded via `fc.configureGlobal({seed})` in the test file
  so counterexamples replay).
- **Harness**: reuse the `tests/acceptance.test.js` pattern — in-process `createApp()` HTTP server
  on an ephemeral port with the `api(path,{method,token,body})` helper for envelope-level
  assertions, direct service imports for computation-level properties (mirroring
  `tests/booking-fleet.test.js`), RUN_TAG-prefixed records, and surgical `after()` cleanup that
  never resets shared tables.
- **Generators**: farmer/mobile/10-digit phone codes; village/district/unit-conversion fixtures
  (including a district with no conversion row); Bigha measurements (`originalArea` with ≤ 2 and
  > 2 decimals, zero/negative); configured/unconfigured rental services (Straw Reaper unpriced)
  with quantities; group vs non-group farmer membership; booking status/queue states incl. waitlist
  and promotion; job verification states (pending/verified/disputed/resolved) with actual acres,
  meter readings, billable hours; tool rental windows (expected return before/equal/after
  checkout, overdue windows crossing the 24–48h reminder band) with damage/late/paid amounts;
  invoice/payment sequences with allocations and exemption on/off; arbitrary foreign-owned record
  identifiers; idempotency keys with same/different payload hashes and same/different farmers;
  language preferences with present/absent English templates.
- **Tagging**: every property test carries a header comment in the form
  `Feature: farmer-portal, Property {n}: {property text}` (e.g. `Feature: farmer-portal,
  Property 4: Deposit settlement arithmetic`) referencing this document's property number; each
  supplementary invariant references the invariant name.

### CP → test file mapping

| Property | Test file (backend/tests) | Driver & assertions |
|---|---|---|
| CP-1 isolation | `farmer-portal.isolation.property.test.js` | Generate farmer A/B accounts + records of each type owned by B; call every farmer-scoped read/mutation route as A; assert 403/404 envelope and that no response payload stringifies B's name/phone/village/dues/booking codes; list routes scoped to A return only A's rows. |
| CP-2 conservation | `farmer-portal.finance-conservation.property.test.js` | Generate invoice/payment/allocation sequences via finance services; assert invoice outstanding identity, payment allocation identity, khata balance = signed ledger sum, partial-payment effect. |
| CP-3 unverified payment exclusion | `farmer-portal.payment-gating.property.test.js` | Submit generated UPI payments through the farmer endpoint; before staff `confirmPayment` assert zero paid/outstanding/khata deltas; after verification assert exactly-once deltas. |
| CP-4 settlement arithmetic | `farmer-portal.tool-settlement.property.test.js` | Generate settlement inputs; assert each formula against Decimal results and equality between farmer-facing `GET /farmer/tool-rentals/:id` fields and the authoritative `deposit_ledger_entries`/`tools.service.calculateSettlementAmounts` outputs incl. refund status transitions (`SETTLED_PENDING_REFUND` → refund due; `REFUNDED` → refunded with amount). |
| CP-5 queue preservation | `farmer-portal.queue-preservation.property.test.js` | Seed a multi-farmer queue; for each generated farmer-visible transition call farmer endpoints; snapshot `queueService.listQueue()` before/after; assert identity permutation on non-acting farmers' entries; also submit payloads smuggling queue fields and assert 400 + audit row + unchanged queue. |
| CP-6 conversion determinism | `farmer-portal.conversion.property.test.js` | Generate district/measurement pairs; assert acre = area × factor (3dp, ROUND_HALF_UP), repeat-call equality, same-input equal stored acres, no-factor district → 422 `UNIT_CONVERSION_NOT_CONFIGURED` with unchanged field set, and post-registration factor change leaves stored values immutable. |
| CP-7 field reuse | `farmer-portal.field-reuse.property.test.js` | Generate returning farmers with existing fields; submit booking requests referencing the plot; assert referenced field id equals existing id and field count per `(farmer, plot)` unchanged. |
| CP-8 estimate resolution | `farmer-portal.pricing.property.test.js` | Generate (service, quantity, group?) tuples; assert farmer estimate equals `pricingService.calculateEstimatedAmount(resolveRate(...).appliedRate, qty)` (Decimal 2dp), unconfigured branch yields absent estimate + pending-rate-configuration status, group rate replaces standard rate with group label, live-rates-before-confirmation vs snapshot-after-confirmation, later config change leaves confirmed booking charges unchanged, and pricing failure yields no numeric value. |
| CP-9 billing gate | `farmer-portal.billing-gate.property.test.js` | Generate jobs across verification states; run invoice line assembly; assert job-sourced items exist only for verified/resolved disputes and zero items otherwise. |
| CP-10 follow-up idempotence | `farmer-portal.followup.property.test.js` | Generate verified harvesting completions with acre values incl. 0.00 and upper bound; call generation repeatedly; assert exactly one linked booking, quantity equals clamped/rounded acres, unconfigured-rate branch creates pending-rate request, and confirmed follow-ups appear in `GET /farmer/bookings` with service-returned statuses/waitlist reason. |
| CP-11 GST consistency | `farmer-portal.gst.property.test.js` | Generate invoices under exemption on/off settings; assert `taxAmount`/`isTaxExemptApplied` per the property and farmer invoice display equality. |
| CP-12 rejection atomicity & idempotency | `farmer-portal.atomicity.property.test.js` | Table-driven invalidity classes × farmer mutation endpoints (schema, malformed JSON, unknown ids, cross-farmer refs, semantic invalidity, key conflicts); assert mapped envelope statuses and byte-identical relevant DB state before/after; replay identical submissions for stored-result equality; duplicate concurrent submissions (booking request, tool rental request, payment submission) create exactly one record. |
| CP-13 dashboard fidelity | `farmer-portal.dashboard.property.test.js` | Generate farmer record sets (incl. empty state and ≤ 200-per-type volume); assert each section's counts/amounts against direct DB reference computations, explicit empty sections for empty state, unread count equality after read-state changes; separate example test asserts per-section failure isolation by faulting one backing service. |

Supplementary invariant tests live beside the mapped files:
role disjointness and token scope + login indistinguishability
(`farmer-portal.auth.property.test.js`), submission-channel uniqueness
(`farmer-portal.pricing.property.test.js`), language resolution/fallback and notification
dedupe/cadence/read-exactly-once/independence (`farmer-portal.notifications.property.test.js`),
plus tool return-reminder dedupe inside the settlement file.

### Example / edge-case tests

- Concrete happy paths per endpoint (login → dashboard → catalogue → booking request → tracking →
  verify → invoice → payment submission → khata) asserting envelope shapes and captured details.
- Edge cases: zero/oversized quantities; >2-decimal areas; return date equal to checkout;
  missing deposit acknowledgement; dispute description exactly 1,000 chars and 1,001 chars;
  payment equal to and one paisa above outstanding dues; partial payment below dues; Straw Reaper
  with rate unconfigured then configured; empty list endpoints; follow-up acreage 0.00.
- Integration seams: booking confirmation → job handoff → verified completion event → follow-up
  generation; finance verification → allocation → khata credit; notification dedupe key collisions.
- Audit spot checks assert the farmer audit actions listed under Security for success/rejection paths.

### Manual verification steps

1. Apply migrations and seeds (`prisma migrate deploy`, `npm run prisma:seed`), then run the
   dev server (`npm run dev` in `backend/`) and frontend (`npm run dev` in `frontend/`).
2. Seed/provision a farmer portal account for seeded farmer `FRM-0001` via the admin endpoint
   (mobile = farmer's registered phone; initial password from seed) — sample rows are gated by
   `ENABLE_DEV_SEED_SAMPLES=true`.
3. Open `/farmer/login`, sign in with the mobile number and password; confirm the Hindi-default
   dashboard renders all sections (or explicit empty states) without horizontal scroll at 360px.
4. Register a field in a configured district (e.g., Indore Bigha factor), re-submit the same plot
   and confirm reuse; attempt a district without a conversion row and confirm the validation error.
5. Browse the catalogue, request a Combine Harvester booking for the field (estimate visible) and
   a Straw Reaper request (no estimate, pending-rate-configuration label); confirm both appear
   under pending requests; as Fleet Manager, confirm the harvester booking and verify the farmer
   view flips to confirmed with machine/operator assigned and queue position shown.
6. Request a reschedule and a cancellation; observe the echoed service-returned state; attempt the
   same on a completed booking and observe the unchanged prior state plus rejection envelope.
7. As Operator, move the job to pending verification; as farmer, review actual acres/meter
  readings/photos/expected charge, confirm completion (verification status verified, Hindi
  notification), then on another job raise a dispute (open status routed to Fleet Manager) and
   resolve it as manager (dispute-resolved status + resolution notification + farmer-visible
   outcome). Complete a Combine Harvester job and confirm exactly one Straw Reaper follow-up
   request appears with the verified acreage and confirmation action.
8. Request a battery sprayer tool (acknowledge the ₹1,000 deposit), check active rental display;
   return it as Inventory Manager with late days/damage approval and settle the deposit, then
   confirm the farmer settlement figures and `refund due` → `refunded` transition after finance
   refund confirmation.
9. Generate an invoice for the verified job (GST exemption on → zero tax with flag), open it in
   the farmer portal, download the bill, submit a partial UPI payment (pending, dues unchanged),
   verify it as Accountant (paid/outstanding/khata update exactly once), and review khata history
   and the payment reminder behavior while dues are positive and after they reach zero.
10. Mark notifications read one-by-one and watch the unread badge; switch language preference to
    English and back to confirm Hindi default and template fallback.

## Migration & seed plan

Migration folders (additive SQL, guarded `IF NOT EXISTS` where applicable; naming matches the
existing pattern):

- `20261219175000_booking_fleet_schema_representation/` — no-op SQL + Prisma model declarations for
  pre-existing booking-fleet tables (restores delegates referenced by services/tests).
- `20261219180000_farmer_portal_accounts/` — enum value appends (`RoleCode`, `InquirySource`,
  `VerificationMethod`), new enums (`DisputeReason`, `FarmerDisputeStatus`), new tables
  `farmer_portal_accounts` and `farmer_job_disputes`, additive columns on `tool_rentals`
  (`idempotency_key` unique), `inquiries` (`converted_booking_id`), `bookings`
  (`farmer_confirmed_at`), `job_verifications` (farmer confirm + dispute status/resolution
  columns), plus the listed indexes. Prisma schema gains the same models/columns with `@@map`
  snake_case names.

Seed updates (`prisma/seed.js`, gated as today):

- FARMER role row + farmer permission rows + role-permission links flow automatically from the
  updated `constants.js`/`permissions.js` (the existing seed already derives roles/permissions
  from these registries), including `DEFAULT_ROLE_PERMISSIONS[ROLES.FARMER]` with farmer-only codes.
- Notification template rows for farmer event types (Hindi default; English where provided):
  `FARMER_BOOKING_REQUEST_ACK`, `FARMER_BOOKING_CONFIRMED` (IN_APP twin of existing staff-facing
  code), `FARMER_QUEUE_POSITION_CHANGED`, `FARMER_WAITLISTED`, `FARMER_BOOKING_RESCHEDULED`,
  `FARMER_BOOKING_DELAY`, `FARMER_SERVICE_UPCOMING_24H`, `FARMER_WORK_VERIFIED`,
  `FARMER_DISPUTE_RAISED`, `FARMER_DISPUTE_RESOLVED`, `FARMER_FOLLOWUP_CREATED`,
  `FARMER_TOOL_RETURN_REMINDER`, `FARMER_TOOL_OVERDUE`, `FARMER_DUES_POSITIVE`,
  `FARMER_PAYMENT_REMINDER` (IN_APP twin), `FARMER_PAYMENT_RECEIPT`.
- `ENABLE_DEV_SEED_SAMPLES=true` adds: a farmer portal account sample linking seeded farmer
  `FRM-0001` (mobile from the farmer row, seeded password), one open dispute sample on a seeded
  completed job, and one pending-rate Straw Reaper follow-up sample for presentation checks.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Cross-module change coordination (five owning modules gain additive service files/extracted handlers) | Each extension lives in the owning module's directory behind exported functions only; staff routes keep contracts and are covered by the existing acceptance/phase test suites; farmer feature tasks sequence schema-representation first, owning-module extensions second, farmer module last. |
| Booking-fleet Prisma delegate absence (audit finding #9) blocks farmer consumption and existing tests | Schema-representation migration ships first and is verified by running the existing `booking-fleet.test.js` suite before any farmer code lands. |
| Duplicate authoritative data creeping in (rates, conversions, ledgers) | Design forbids farmer-owned rate/deposit/conversion/ledger storage; property tests CP-6/CP-8/CP-13 assert equality against owning-service values; code review checklist rejects new farmer tables beyond `farmer_portal_accounts`/`farmer_job_disputes`. |
| Farmer flows perturbing queue fairness or allocations | Farmer router exposes no queue/allocation writes; strict payload schemas reject smuggled staff knobs (audited); CP-5 asserts permutation identity for non-acting farmers. |
| Unverified payments inflating paid amounts/dues/khata | Farmer submissions pinned to `PENDING` + manual verification through the existing payments service; CP-3 asserts zero-before/exactly-once-after effects. |
| Farmer account enumeration or token scope forgery | Uniform 401 envelope with timing equalization and rate limiting; farmerId resolved server-side from the portal account on every request, request-supplied farmer identifiers ignored; audit rows for all auth outcomes. |
| Notification language regressions (raw adapter writes `language='en'`) | Farmer triggers use `notifications.service.sendNotification` with language preference and Hindi fallback; adapter call sites in booking flows migrate additively to the same service call; language recorded on every notification record and asserted in tests. |
| Dashboard latency under large farmer histories | Sectioned queries use the owning services' indexed filters (`farmerId`, status, date) with the specified take-limits (5 per section); 5-second bound verified manually at ≤ 200 records per type; per-section failure isolation prevents whole-page failure. |
| Billing gate regressions skipping verification | The gate is an explicit precondition in the finance line-assembly path with CP-9 property coverage across all verification states, so disputed/pending jobs can never bill. |

## Rollout

1. **Schema representation** — merge the no-op migration + Prisma models; regenerate the client;
   re-run existing suites (`booking-fleet`, `phase2`, `phase3`, operator/inventory/acceptance).
2. **Owning-module additive extensions** — land the four `farmerPortal.service.js` files, the auth
   farmer-login service, operator verification additions, finance payment-submission/dues functions
   and the billing-gate precondition; staff suites must remain green (no staff-visible change).
3. **Farmer module & migration** — ship `20261219180000_farmer_portal_accounts`, the farmer module
   router/services/validation/scope, scheduler, seeds (role/permissions/templates/sample account).
4. **Property & example tests** — add the farmer portal test files listed in the CP mapping;
   ensure `npm test` runs everything under `--test-concurrency=1` green with ≥ 100 runs per property.
5. **Frontend** — add `/farmer/*` routes/pages, farmer navigation group, `LanguageContext`, farmer
   login in `AuthContext`, and `FARMER` home redirect; verify 360px layout and shared-state usage.
6. **Manual acceptance walkthrough** — execute the manual verification steps above and record
   results against Requirements 2–13 before enabling farmer accounts beyond the seeded sample.
7. **Operate** — monitor audit actions (`FARMER_*`), notification dedupe keys, pending-verification
   payment queue and dispute routing queues; no feature-flag infra is introduced (role activation
   gates access).
