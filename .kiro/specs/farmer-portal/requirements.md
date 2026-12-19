# Requirements Document

## Introduction

Dharti Agri Rentals (near Indore, Madhya Pradesh) operates an Agri Equipment Rental Management System (Dharti ERP) serving approximately 1,200 farmers across 40 villages. Staff-facing roles are already implemented: Daksh (Super Admin/Owner/Accountant), Udit (Booking Manager & Fleet Manager), Ritesh (Machine Operator) and Rohit (Inventory Manager & Mechanic).

This feature adds the missing FARMER-facing role to the same modular monolith (Express + Prisma + PostgreSQL + Zod + JWT). The Farmer Portal exposes farmer-owned views and actions over existing authoritative services (authentication, farmer/field master data, pricing, booking and queue, job verification, tool rentals and deposits, invoices, payments and digital khata, notifications) without duplicating any other role's functionality.

The portal must be implemented as a new additive module (`backend/src/modules/farmer` plus farmer routes/pages in the frontend) that consumes the existing public services and shared UI design system. Before implementation, the existing functionality must be audited so that only missing farmer-facing features are built.

All farmer-facing money, acreage and queue computations are served by existing services; the Farmer Portal never becomes a second source of truth for rates, allocations, ledger balances or queue positions.

### Goals

- Let farmers self-serve: view bookings and queue position, request equipment, verify completed work, rent small tools, see invoices/dues/khata and receive Hindi notifications.
- Reuse registered farmer profiles and fields (with district-specific Bigha-to-Acre conversion) for repeat bookings.
- Enforce strict farmer-level record authorization with a new FARMER role.
- Preserve existing system behavior, API envelope, audit logging and design tokens.

### Non-Goals

- Re-implementing or altering staff-role functionality (booking allocation, queue overrides, payroll, expenses, inventory maintenance, master data or pricing administration).
- Duplicating authoritative entities, rate configuration or notification infrastructure owned by Daksh, Udit, Ritesh or Rohit.
- Live SMS/WhatsApp/UPI/payment-gateway or weather integrations; simulated adapters remain clearly labeled.
- New styling systems, frameworks or external services.

## Glossary

- **Farmer Portal**: The new farmer-facing backend module and frontend pages described by this specification.
- **FARMER Role**: A new RoleCode value in the shared roles model, used for JWT authentication and RBAC authorization of farmer users.
- **Farmer**: A registered customer record owned by the core/master-data domain, identified by `farmerId`, with name, mobile number and village.
- **Field**: A registered plot owned by the farmer record, with area in original Bigha measurement, standardized acres, crop and location (village/district).
- **Unit Conversion**: The district-specific Bigha-to-Acre conversion configuration owned by the master-data domain.
- **Rental Service**: A configurable service bundle (Tractor+Rotavator, Seed Drill, Combine Harvester, Straw Reaper, Small Tools) with configured rate, billing unit and deposit.
- **Pricing Service**: The existing Udit-owned rate resolution service producing rate snapshots, group rates and duration estimates.
- **Inquiry**: A recorded service request captured from any channel (phone call, missed call, WhatsApp, online portal).
- **Booking**: An authoritative rental booking owned by Udit's booking service; farmer portal submits requests that become bookings confirmed only after Fleet Manager allocation.
- **Queue**: The fair first-come-first-served booking queue owned by Udit's queue service, with queue positions and waitlists.
- **Group Booking**: A Sarpanch-led booking covering multiple farmers with negotiated group rates.
- **Job**: A field-operation record owned by Ritesh's operator module, carrying meter readings, actual acreage, downtime and verification.
- **Work Verification**: The farmer or manager confirmation of a completed job's actual area, billable hours and expected charge.
- **Dispute**: A farmer-raised objection to a job's area, hours or charges.
- **Tool Rental**: A small-tool checkout/return record owned by Rohit's inventory module, with daily rate, late charges, deposit, damage deductions and refund balance.
- **Deposit Ledger Entry**: The Daksh-owned finance settlement record reconciling a tool rental's charges against its security deposit.
- **Invoice**: A finance-domain billing record (individual or consolidated) with line items, tax fields, paid and outstanding amounts.
- **Payment**: A recorded cash, UPI, bank-transfer or post-harvest credit payment with allocations to invoices.
- **Digital Khata**: The farmer's running financial ledger of debits and credits maintained by the finance domain.
- **Outstanding Dues**: The sum of unpaid invoice amounts plus unsettled tool-rental payables for a farmer.
- **Follow-Up Booking**: A linked Straw Reaper booking generated after a verified harvesting completion.
- **Notification**: A message record dispatched through the shared notification infrastructure with Hindi/English templates.
- **GST Exemption Flag**: A configurable system setting controlling agricultural machine-hire tax exemption on invoices.
- **API Envelope**: The standard response shapes `{ success, message, data }` and `{ success: false, code, message }` used by the backend.

## Requirements

### Requirement 1: Existing Functionality Audit

**User Story:** As the Farmer Portal developer, I want a documented audit of existing modules and shared contracts, so that I implement only missing farmer-facing features without duplicating other roles' functionality.

#### Acceptance Criteria

1. WHEN Farmer Portal implementation work begins, THE Farmer Portal implementation SHALL produce a written audit covering the auth, master-data, pricing, booking-fleet, operator, inventory-maintenance, finance and notification modules before any farmer module code is written, and the audit SHALL state, for each module: its owning staff role, every exported public service and adapter relevant to farmer-facing features, a classification of each as reusable without change, reusable with additive change, or not reusable, and each identified gap mapped to the farmer-facing feature that requires it.
2. THE Farmer Portal SHALL consume the existing public services and adapters for pricing, booking, khata, notifications and tool rentals, and every farmer-facing charge, queue position, ledger balance, outstanding dues amount and settlement figure displayed by the Farmer Portal SHALL equal the corresponding value returned by those existing services.
3. THE Farmer Portal SHALL NOT create any new authoritative module, database table, rate configuration or conversion configuration duplicating capabilities owned by the auth, master-data, pricing, booking-fleet, operator, inventory-maintenance, finance or notification modules, and farmer module code SHALL NOT write directly to those domains' tables outside their exported service interfaces.
4. WHEN an existing service cannot satisfy a farmer-facing acceptance criterion, THEN THE Farmer Portal SHALL extend that domain additively through its exported service interface, and the extension SHALL preserve the existing request and response contracts, permission checks and staff-role behavior of that domain without removing or altering any capability available to staff roles.
5. IF the audit finds that no exported public service or adapter of an audited module supports a farmer-facing acceptance criterion, THEN THE audit SHALL record that capability as a gap naming the module's owning staff role, and the corresponding farmer-facing feature SHALL NOT be considered complete until that gap is resolved through an additive extension of the owning module.

### Requirement 2: FARMER Role and Authentication

**User Story:** As a farmer, I want to sign in to the portal with my registered mobile number and credentials, so that I can access my own records securely.

#### Acceptance Criteria

1. THE shared roles model SHALL include a FARMER role whose permission set contains only farmer-scoped permissions covering the authenticated farmer's own profile and fields, booking requests and bookings, jobs and work verification or disputes, tool rentals, invoices, payments and khata, and notifications, and SHALL NOT grant the FARMER role any staff-facing permission for master data, pricing, booking allocation, queue management, payroll, expenses, inventory maintenance, reports or notification administration.
2. WHEN a farmer user authenticates with a registered mobile number and matching credentials, THE authentication module SHALL issue JWT access and refresh tokens that carry the FARMER role and the authenticated farmer's `farmerId`, using the existing token lifecycle, without altering staff-role authentication flows.
3. THE Farmer Portal SHALL enforce role-based authorization on every farmer endpoint and record-level authorization on every farmer-scoped read and action, resolving the owning `farmerId` from the authenticated token rather than from request-supplied identifiers, and SHALL scope every farmer-facing list result to the authenticated farmer's own records only.
4. IF an authenticated farmer requests a booking, field, job, tool rental, invoice, payment, khata or notification record belonging to another farmer, THEN THE Farmer Portal SHALL return the standard error envelope with HTTP status 403 and SHALL NOT include the other farmer's personal or financial data in the response payload.
5. THE Farmer Portal SHALL log to the existing audit log every farmer authentication attempt (both successful and failed), every farmer authorization rejection, and every farmer-submitted payment, work verification, dispute, cancellation or rescheduling request, each entry recording the acting farmer's identifier and a timestamp.
6. IF authentication is attempted with an unregistered mobile number or with non-matching credentials, THEN THE authentication module SHALL return the standard error envelope with HTTP status 401, SHALL NOT issue any access or refresh token, and SHALL NOT reveal in the response whether the mobile number itself is registered.
7. IF a request to a farmer endpoint references an identifier for a booking, field, job, tool rental, invoice, payment, khata or notification record that does not exist, THEN THE Farmer Portal SHALL return the standard error envelope with HTTP status 404 and SHALL NOT disclose any other farmer's record data.
8. IF a request to a farmer endpoint is unauthenticated or is authenticated without the FARMER role, THEN THE Farmer Portal SHALL return the standard error envelope with HTTP status 401 for unauthenticated requests and HTTP status 403 for authenticated requests lacking the FARMER role, and SHALL NOT include any farmer record data in the response payload.

### Requirement 3: Farmer Dashboard

**User Story:** As a farmer, I want a single mobile-friendly dashboard of my bookings, jobs, dues and notifications, so that I can see my current status without visiting the office.

#### Acceptance Criteria

1. THE Farmer Portal SHALL provide a dashboard endpoint and page aggregating, for the authenticated farmer's `farmerId`: upcoming bookings (bookings whose scheduled service date is the current date or later, limited to the 5 soonest), active jobs (jobs whose status indicates work in progress, limited to the 5 most recent), completed services (the 5 most recently verified jobs), pending requests (booking requests awaiting Fleet Manager allocation, limited to the 5 most recent), outstanding dues equal to the glossary-defined Outstanding Dues amount computed by the finance services, recent payment history (the 5 most recent recorded payments), active tool rentals (tool rentals not yet returned, limited to the 5 with the earliest expected return dates), and an unread notification count equal to the count maintained by the shared notification service for that farmer.
2. THE Farmer Portal SHALL source every dashboard value from current database records via the existing authoritative services (booking and queue, operator jobs, finance and khata, tool rentals, notifications), recompute every value on each dashboard request, display money amounts rounded to 2 decimals, and SHALL NOT return hardcoded or sample data.
3. WHEN the authenticated farmer has no records for a dashboard section, THEN THE Farmer Portal SHALL return that section as an empty collection with an explicit empty-state indication and SHALL NOT display zero-valued dues or placeholder records in its place.
4. THE Farmer Portal SHALL present the dashboard in a layout that renders without horizontal scrolling at a viewport width of 360 px using the shared Dharti ERP design tokens, with loading, error, empty and success states on every section.
5. WHERE the farmer selects a language preference (Hindi or English), THE Farmer Portal SHALL render dashboard labels and notification content in the selected language using existing localization-ready templates, and WHERE no language preference is selected, THE Farmer Portal SHALL render dashboard labels and notification content in Hindi by default.
6. IF dashboard label rendering in the farmer's selected language fails, THEN THE Farmer Portal SHALL render dashboard labels in the default Hindi while still rendering notification content in the selected language, treating label rendering and notification rendering as independent operations with no blocking dependency between them.
7. IF the authoritative service backing one dashboard section fails or returns an error, THEN THE Farmer Portal SHALL render that section's error state while still rendering every other section's current data, and the dashboard page SHALL NOT fail as a whole because of a single section's failure.
8. WHEN the authenticated farmer requests the dashboard, THE Farmer Portal SHALL return the complete aggregation within 5 seconds for a farmer holding at most 200 records of each aggregated record type.

### Requirement 4: Farmer Profile and Field Management

**User Story:** As a returning farmer, I want my profile and registered fields stored once, so that I never re-enter the same details for future bookings.

#### Acceptance Criteria

1. THE Farmer Portal SHALL let the authenticated farmer view the profile details name, mobile number and village, and update them through the existing farmer master-data service, and every completed update SHALL be returned unchanged on a subsequent profile read, with no update path that modifies the authenticated farmer's identity record or any other farmer's profile.
2. THE Farmer Portal SHALL let the authenticated farmer register fields, each identified by the farmer, village and plot identifier, with a crop, a village and a district that exist in the existing master-data records, and an original area in Bigha greater than 0 entered with up to 2 decimal places, and SHALL let the authenticated farmer view and update these details for the farmer's own fields only.
3. WHEN a field area is recorded with a district that has a configured Bigha-to-Acre conversion factor, THE Farmer Portal SHALL compute the standardized acres as the original Bigha measurement multiplied by that district's configured conversion factor using Decimal arithmetic rounded to 3 decimal places, and SHALL store the standardized acres, the original measurement and the conversion factor applied alongside each other on the field record.
4. WHEN the same original measurement and district are converted again, THE Farmer Portal SHALL produce the same standardized acre value including the 3-decimal rounding.
5. WHEN the authenticated farmer submits a booking request or a field registration for a plot already registered under that farmer, identified by the same village and plot identifier, THEN THE Farmer Portal SHALL reference the existing field record for that farmer and plot, SHALL NOT create a second field record, and the count of field records for that farmer and plot SHALL remain unchanged.
6. IF a district has no configured conversion factor, THEN THE Farmer Portal SHALL reject the field registration with a validation error indicating the missing district conversion, SHALL NOT apply any default or fallback conversion factor, and SHALL leave the farmer's stored fields unchanged with no partially saved field record.
7. IF a profile update payload contains a mobile number that is not exactly 10 digits or a mobile number already registered to another farmer, THEN THE Farmer Portal SHALL reject the update with a validation error identifying the invalid field and SHALL keep the farmer's previously stored profile details unchanged.
8. IF a field registration payload contains an area of zero or less, an area with more than 2 decimal places, or a crop, village or district that does not exist in the existing master-data records, THEN THE Farmer Portal SHALL reject the registration with a validation error identifying the invalid input and SHALL NOT persist any field record for that submission.
9. WHEN a district's configured Bigha-to-Acre conversion factor is changed after fields in that district have been registered, THEN THE Farmer Portal SHALL keep each previously registered field's stored standardized acres and applied conversion factor unchanged and SHALL apply the new factor only to fields registered after the change.

### Requirement 5: Equipment Catalogue and Booking Requests

**User Story:** As a farmer, I want to browse available equipment with rates and request a booking for my field and crop, so that I can plan my farm operations in advance.

#### Acceptance Criteria

1. WHEN the authenticated farmer opens the equipment catalogue, THE Farmer Portal SHALL display each rentable equipment item and Rental Service with the service name, configured rate, billing unit, deposit amount and configured service details sourced from the existing pricing and master-data services, with every monetary amount displayed in Indian Rupees rounded to 2 decimals, and SHALL NOT display any rate or deposit value that was not returned by those services.
2. THE Farmer Portal SHALL support booking requests for Tractor+Rotavator, Seed Drill, Combine Harvester, Straw Reaper and Small Tools services, presenting each of these Rental Services in the catalogue as a selectable booking-request option.
3. WHEN a farmer submits a booking request containing the selected field, crop, requested dates, service and estimated quantity, THE Farmer Portal SHALL capture all of those details through the existing booking service, linked to the authenticated farmer's record.
4. THE Farmer Portal SHALL present an estimated rental charge computed from the existing pricing service as the applicable configured rate multiplied by the requested quantity using Decimal arithmetic rounded to 2 decimals, displayed together with the rate, billing unit, requested quantity and deposit amount used in the computation, and SHALL NOT invent rates for unconfigured services.
5. WHEN a service rate is not configured, THEN THE Farmer Portal SHALL show the service without a price, SHALL accept the booking request without displaying an estimated charge, and SHALL mark the booking request with a distinct, separately labeled pending-rate-configuration status that is displayed separately from the general pending-allocation status.
6. THE Farmer Portal SHALL record exactly one submission channel for each request, selected from phone call, missed call, WhatsApp or online portal, recording farmer-submitted requests with the online portal channel and preserving the existing inquiry capture rule for every recorded request.
7. THE Farmer Portal SHALL treat a farmer-submitted booking request as unconfirmed until the Fleet Manager allocation succeeds, SHALL display the request's pending-allocation status or its pending-rate-configuration status while allocation has not succeeded, and SHALL display the confirmed booking status only after the Fleet Manager allocation succeeds.
8. IF a booking request omits any required detail (field, crop, requested dates, service or estimated quantity) or supplies an invalid value (an estimated quantity less than or equal to zero, an unregistered field, or a service outside the supported Rental Services), THEN THE Farmer Portal SHALL reject the submission with the standard error envelope indicating the validation failure and SHALL NOT create any booking request record.
9. IF the pricing or master-data service fails or is unavailable when the catalogue or an estimated charge is requested, THEN THE Farmer Portal SHALL display an error state without any rate, deposit or estimated charge value and SHALL NOT create a booking request record.
10. WHEN a booking request is accepted, THE Farmer Portal SHALL display a confirmation to the farmer containing the request's identifier, the captured field, crop, requested dates, service, estimated quantity and estimated charge when a configured rate exists, together with the request's current pending status.

### Requirement 6: Booking Tracking and Fair Queue

**User Story:** As a farmer, I want to track my booking status, queue position and assigned machine and operator, so that I know when my work will happen.

#### Acceptance Criteria

1. WHEN the authenticated farmer views the farmer's booking list or a booking detail view, THEN THE Farmer Portal SHALL display, for each of the farmer's own bookings: the current booking status as one of pending, waitlisted, reschedule-required, confirmed, in-progress, completed or cancelled; the queue position as a 1-based position, or the waitlist state together with its recorded waitlist reason when the booking is waitlisted; the estimated service date, or an explicit date-not-yet-scheduled indication when the booking service has not scheduled the booking; and the assigned machine and operator details.
2. WHERE a displayed booking has not yet been allocated machine and operator resources, THE Farmer Portal SHALL display an explicit not-yet-assigned indication in place of machine and operator details, and SHALL NOT display placeholder or sample machine or operator data.
3. THE Farmer Portal SHALL let the authenticated farmer request cancellation or rescheduling of only the farmer's own booking through the existing booking service, where a rescheduling request carries a new requested start date/time and an optional reason of at most 500 characters, and a cancellation request carries an optional reason of at most 500 characters.
4. WHEN a cancellation or rescheduling request completes successfully, THE Farmer Portal SHALL display, within 5 seconds of the booking service response being received, the booking state, updated requested dates and queue position exactly as returned by the booking and queue service, without recomputing any of them portal-side.
5. WHEN the farmer's cancellation or rescheduling request is rejected or not accepted by the booking or queue service, THEN THE Farmer Portal SHALL display the unchanged prior booking state and queue position together with the rejection reason returned by the service, in the standard error envelope, and SHALL leave the booking and its queue entry unchanged.
6. WHEN a rainfall delay, operator unavailability or breakdown causes the booking or queue service to reschedule, waitlist or re-queue the farmer's booking, THEN THE Farmer Portal SHALL surface the corresponding delay notification and the updated estimated service date or waitlist state returned by the booking service within 60 seconds of that change being recorded.
7. THE Farmer Portal SHALL NOT expose any farmer-facing action, field or parameter that sets queue order, queue position, priority score, promotion or resource allocation, and IF a farmer-submitted request attempts any such change, THEN THE Farmer Portal SHALL reject the request with an authorization error, leave all queue entries unchanged, and record the attempt in the existing audit log.
8. WHEN a Sarpanch-led group booking includes the authenticated farmer, THEN THE Farmer Portal SHALL display that booking identified as a group booking, with the agreed group rate returned by the pricing service applied to each of its line items in place of the standard rate.
9. THE Farmer Portal SHALL display group booking participant details only as aggregated by the booking service, limited to the authenticated farmer's authorized view, and SHALL NOT display any other participant's name, mobile number or village.
10. IF the authenticated farmer submits a cancellation or rescheduling request for a booking whose status is completed or already cancelled, or for a booking belonging to another farmer, THEN THE Farmer Portal SHALL reject the request with the standard error envelope carrying an invalid-state or authorization indication respectively, and SHALL leave the booking, its allocations and its queue entry unchanged.
11. WHEN a farmer's waitlisted queue entry is promoted back into the active queue, THEN THE Farmer Portal SHALL display the booking's updated status and new queue position in place of the prior waitlist state, sourced from the queue service.
12. WHEN the authenticated farmer has no bookings, THEN THE Farmer Portal SHALL display an explicit empty state for the booking tracking view instead of an error or sample bookings.

### Requirement 7: Work Verification and Disputes

**User Story:** As a farmer, I want to confirm completed work based on actual area, hours and photos, so that I am billed only for work actually done.

#### Acceptance Criteria

1. WHEN one of the authenticated farmer's jobs reaches the pending-verification state, THE Farmer Portal SHALL present the job's recorded actual area covered in standardized acres, the start and end engine meter readings, the billable hours after idle-time deductions, the completion photographs, and the expected charge for the job computed by the existing pricing service from the recorded actual area and billable hours.
2. WHEN the authenticated farmer confirms completion of the farmer's own pending-verification job, THE Farmer Portal SHALL record the confirmation through the existing verification flow with the confirmation method recorded as portal confirmation and a confirmation timestamp, SHALL set the job's verification status to verified, and SHALL send the farmer a work confirmation notification in the farmer's selected language.
3. THE Farmer Portal SHALL let the authenticated farmer raise a dispute against the farmer's own completed job by selecting exactly one dispute reason of incorrect area, incorrect hours or incorrect charges and entering a dispute description of at most 1,000 characters.
4. WHEN a dispute is raised, THEN THE Farmer Portal SHALL mark the job's verification status as disputed with the dispute status set to open, SHALL route the dispute to the manager responsible for the disputed job, and SHALL display the dispute status to the farmer alongside the disputed job.
5. THE finance billing flow SHALL explicitly check the job's verification status as a guarded precondition and SHALL generate final billing line items for a job only when its verification status is verified or its dispute status is resolved, producing zero billing line items for any job whose verification is pending, disputed or otherwise unresolved.
6. IF a farmer attempts to verify or dispute a job belonging to another farmer, THEN THE Farmer Portal SHALL reject the request with the standard error envelope using HTTP status 403 or 404, SHALL NOT disclose the other farmer's personal or financial data, and SHALL leave persisted data unchanged.
7. IF a dispute submission omits the dispute reason or the dispute description, exceeds the 1,000-character description limit, or references a job that is not in a completed state, THEN THE Farmer Portal SHALL reject the submission with a validation error indicating the invalid dispute input and SHALL leave persisted data unchanged.
8. WHEN a dispute raised by the authenticated farmer is resolved, THE Farmer Portal SHALL display the job's verification status as dispute-resolved together with the resolution outcome recorded for that dispute, and SHALL notify the farmer of the resolution in the farmer's selected language.

### Requirement 8: Small Tool Rentals

**User Story:** As a farmer, I want to request battery sprayers and water pumps with clear charges and deposit terms, so that I can use small tools and get my deposit back on time.

#### Acceptance Criteria

1. THE Farmer Portal SHALL let the authenticated farmer request available portable tools, showing for the selected tool the configured daily rental charge (₹300/day), the security deposit amount (₹1,000), the checkout date and the expected return date, and SHALL require the farmer to acknowledge the security deposit terms before the request is submitted.
2. WHEN a tool rental request is created, THE Farmer Portal SHALL record it through the existing tool rental service against the authenticated farmer, capturing snapshots of the daily rate, security deposit, checkout date, expected return date and the recorded checkout condition checklist.
3. IF the requested tool is unavailable or already checked out, or two requests for the same tool are submitted concurrently, THEN THE Farmer Portal SHALL return the standard error envelope for every request except at most one, and no rejected request SHALL create a tool rental record.
4. IF the farmer submits a tool rental request whose expected return date is on or before the checkout date, or without confirming the ₹1,000 security deposit obligation, THEN THE Farmer Portal SHALL return the standard validation error envelope and SHALL create no tool rental record.
5. THE Farmer Portal SHALL display the authenticated farmer's active tool rentals with each rental's checkout date, expected return date and elapsed rental days.
6. WHEN the expected return date of one of the farmer's tool rentals passes without a recorded return, THE Farmer Portal SHALL display that rental marked as overdue and SHALL display the late charge for that rental as computed by the existing settlement service at the configured late daily rate (₹300 per late day).
7. THE Farmer Portal SHALL display the checkout condition and return condition records for each of the farmer's tool rentals, including inspection findings and photographs where recorded, and SHALL display an explicit not-yet-returned state while no return condition is recorded.
8. THE Farmer Portal SHALL display, per tool rental, each amount exactly as returned by the existing deposit and settlement services: normal rental charge, late charges, approved damage deductions, deposit collected, deposit deducted, deposit refund due, excess damage payable, and remaining rental payable after prior rental payments.
9. WHEN a tool rental is returned, THEN THE Farmer Portal SHALL reflect the settlement returned by the deposit settlement service, where the refundable balance equals the collected deposit minus the lesser of the approved damage deductions and the collected deposit, and the excess damage payable equals the portion of approved damage deductions exceeding the collected deposit.
10. WHILE a settled tool rental's refund confirmation from the finance service is pending, THE Farmer Portal SHALL display that rental's refund status as refund due and SHALL NOT display it as refunded.
11. WHEN the finance service confirms a tool rental settlement's refund, THE Farmer Portal SHALL display that rental's refund status as refunded with the refunded amount equal to the settlement's deposit refund due.
12. WHEN a tool rental's expected return date is between 24 and 48 hours away and no return is recorded for that rental, THE Farmer Portal SHALL send the farmer exactly one return reminder notification for that rental.

### Requirement 9: Invoices, Payments and Digital Khata

**User Story:** As a farmer, I want my consolidated invoices, payment options and full khata history in the portal, so that I can settle my dues transparently.

#### Acceptance Criteria

1. THE Farmer Portal SHALL list the authenticated farmer's invoices, each showing its issue date, due date, invoice status (issued, partially paid or paid), total amount, paid amount, outstanding amount and GST exemption flag, with line items for individual jobs and tool rentals showing actual hours, acres or rental days, applied rates, group-rate flags and totals, where every displayed value equals the corresponding field of the authoritative invoice record returned by the existing finance service.
2. WHEN the authenticated farmer has no invoices, THEN THE Farmer Portal SHALL present an explicit empty state for the invoice list rather than an error or zero-filled placeholder.
3. THE Farmer Portal SHALL provide downloadable invoice documents and payment receipts for the authenticated farmer's own records only, sourced from the existing finance service, and IF a requested document or its parent record does not exist or belongs to another farmer, THEN THE Farmer Portal SHALL return the standard error envelope with HTTP status 403 or 404 and SHALL NOT serve any other farmer's document.
4. THE Farmer Portal SHALL let the farmer record payment submissions by cash, UPI or post-harvest credit declaration through the existing payments service, capturing the payment method, the payment amount, the farmer-supplied UPI payment reference when the method is UPI, and the expected payment date after crop sale when the method is post-harvest credit declaration, including partial payment amounts smaller than the farmer's total outstanding dues.
5. IF a farmer-submitted payment has an amount less than or equal to zero, or an amount greater than the farmer's total outstanding dues, or a missing UPI payment reference when the method is UPI, or a missing expected payment date when the method is post-harvest credit declaration, THEN THE Farmer Portal SHALL reject the submission with the standard error envelope and SHALL create no payment record, leaving the farmer's outstanding dues, invoice amounts and khata ledger unchanged.
6. WHEN a payment allocation for the authenticated farmer is confirmed by the payments service, THE Farmer Portal SHALL reflect the farmer's outstanding dues reduced by exactly the allocated amount returned by the payments service, together with the updated invoice paid amounts, outstanding amounts and statuses.
7. THE Farmer Portal SHALL display the farmer's outstanding dues and full Digital Khata ledger history of debits and credits, where the displayed outstanding dues equal the sum of the farmer's invoice outstanding amounts plus the farmer's unsettled tool-rental payables, and each ledger entry shows its entry date, debit or credit type, amount and resulting running balance, with every displayed value equal to the authoritative finance ledger record.
8. WHEN the authenticated farmer has no khata ledger entries, THEN THE Farmer Portal SHALL present an explicit empty state for the khata history rather than an error or zero-filled placeholder.
9. WHEN an agricultural machine-hire GST exemption setting is enabled, THE Farmer Portal SHALL display invoice tax amounts as zero with the exemption flag applied, and WHERE the exemption is disabled, THE invoice tax amount SHALL be computed as the taxable amount multiplied by the configured tax rate, rounded to two decimals.
10. IF a farmer-submitted payment has not been verified by an authorized finance user, including a farmer-submitted UPI payment and a recorded post-harvest credit declaration, THEN THE Farmer Portal SHALL keep that payment's status displayed as pending and SHALL NOT count the payment amount toward paid amounts, outstanding dues reduction or khata credits, and the affected invoice statuses SHALL remain unchanged.
11. WHEN an authorized finance user verifies a farmer-submitted payment, THEN THE Farmer Portal SHALL display that payment's status as verified and SHALL count its allocated amount exactly once toward the invoice paid amounts, the outstanding dues reduction and the khata credits.
12. WHILE the farmer's outstanding dues are greater than zero, THE Farmer Portal SHALL issue payment reminder notifications through the existing notification infrastructure no more than once per 24-hour period, rendered according to the farmer's notification language preference, and WHEN the farmer's outstanding dues become zero, THE Farmer Portal SHALL stop issuing payment reminder notifications.

### Requirement 10: Harvest Follow-Up (Straw Reaper)

**User Story:** As a farmer whose harvesting is complete, I want an automatic Straw Reaper request generated for my field, so that straw management happens without another round of calls.

#### Acceptance Criteria

1. WHEN a harvesting job of the authenticated farmer reaches a verified completed state, THE existing follow-up service SHALL generate exactly one linked Follow-Up Booking for the Straw Reaper rental service for the same field and farmer record as that verified harvesting booking, with the follow-up booking's estimated quantity set equal to the job's verified actual harvested acreage expressed in acres to two decimal places within the range 0.00 to 99,999.99, including generation with an estimated quantity of 0.00 when the verified actual harvested acreage is zero.
2. THE Farmer Portal SHALL present each generated Straw Reaper follow-up request belonging to the authenticated farmer, showing the request's reference code, the linked harvesting booking, the harvested field, the verified actual harvested acreage and the request's current status.
3. THE Farmer Portal SHALL display confirmed Straw Reaper follow-up bookings in the same bookings list as the farmer's other bookings, showing the scheduling and completion statuses returned by the existing booking and queue services, including the waitlist reason recorded for a waitlisted follow-up booking.
4. WHEN follow-up generation is triggered again for the same verified harvesting booking, THE follow-up service SHALL return the already existing linked Follow-Up Booking without creating a second linked booking or a second follow-up request, so that exactly one linked Straw Reaper booking exists for that verified harvesting booking.
5. IF the Straw Reaper rate is not configured when the follow-up request is generated, THEN THE follow-up service SHALL create the request with a pending rate configuration status without attaching any estimated charge, and the Farmer Portal SHALL display that pending rate configuration status instead of an estimated charge.
6. WHEN the authenticated farmer confirms the farmer's own generated Straw Reaper follow-up request, THE Farmer Portal SHALL record the confirmation against that request through the existing booking service with the confirmation timestamp.
7. IF the authenticated farmer attempts to view or confirm a Straw Reaper follow-up request belonging to another farmer, THEN THE Farmer Portal SHALL reject the attempt with an authorization error and SHALL NOT change the status of that follow-up request.
8. WHEN a Straw Reaper rate becomes configured while one of the farmer's follow-up requests is pending rate configuration, THE Farmer Portal SHALL display an estimated charge computed from the newly configured rate in place of the pending rate configuration status.

### Requirement 11: Pricing Reuse

**User Story:** As the system owner, I want all farmer-visible charges to come from the existing pricing configuration, so that the portal never shows a price the business did not configure.

#### Acceptance Criteria

1. THE Farmer Portal SHALL resolve every displayed and estimated charge from the existing pricing service using configured rates: Tractor+Rotavator at ₹1,000/hour including operator and diesel, Seed Drill at ₹900/acre, Combine Harvester at ₹2,000/acre, Small Tools at ₹300/day with a ₹1,000 deposit, and Straw Reaper at the rate configured for its Rental Service, and SHALL compute each displayed estimate as the resolved applicable rate multiplied by the requested quantity using Decimal arithmetic with the monetary result rounded to exactly 2 decimals.
2. THE Farmer Portal SHALL preserve the rate snapshot returned by the pricing and booking services for each confirmed booking, and while a booking request remains unconfirmed THE Farmer Portal SHALL recompute every displayed estimate from the live configured rates returned by the pricing service on each display.
3. WHEN a booking is confirmed, THE Farmer Portal SHALL display all subsequent charges for that booking from the preserved rate snapshot and SHALL keep them unchanged even if the underlying pricing configuration is later modified.
4. WHEN an active negotiated group rate applies to the authenticated farmer's group booking, THE Farmer Portal SHALL display the group rate in place of the standard rate and SHALL indicate that the applied rate comes from the group agreement, and WHEN no active group rate applies, THE Farmer Portal SHALL display the standard configured rate.
5. THE Farmer Portal SHALL NOT store a second copy of any rate, deposit or conversion configuration, and every rate, deposit and conversion value shown to the farmer SHALL equal the corresponding value returned by the pricing and master-data services at resolution time.
6. IF the resolved rate for a requested Rental Service is not configured, including the Straw Reaper rate, THEN THE Farmer Portal SHALL display the service without any numeric charge and SHALL mark the associated booking request with the pending-rate-configuration status instead of showing an estimated amount.
7. IF the pricing service cannot resolve a rate because the service is unavailable or the Rental Service record is inactive, THEN THE Farmer Portal SHALL display no numeric charge together with an error indication stating that pricing is currently unavailable and SHALL NOT fall back to any locally stored or default rate.

### Requirement 12: Notifications

**User Story:** As a farmer, I want simple Hindi notifications for every important event, so that I stay informed without reading complex screens.

#### Acceptance Criteria

1. THE Farmer Portal SHALL deliver every farmer notification as a notification record created through the existing shared notification infrastructure using its templates, addressed to the triggering farmer's farmerId, and SHALL expose in the farmer's notification list only notification records addressed to the authenticated farmer's own farmerId.
2. WHEN any of the following trigger conditions occurs for the authenticated farmer — the Fleet Manager allocation confirming the farmer's booking request, a change to the farmer's queue position, waitlist state or scheduled service date, a rainfall delay or breakdown recorded against the farmer's booking, the recording of the farmer's work verification as confirmed, the scheduled service date of the farmer's confirmed booking falling within the next 24 hours, the expected return date of the farmer's active tool rental falling within the next 24 hours, the farmer's outstanding dues becoming greater than zero, or the creation of a Straw Reaper follow-up booking for the farmer's verified harvesting job — THE Farmer Portal SHALL ensure that a corresponding farmer notification record addressed to that farmer exists within 60 seconds of the trigger, with exactly one such notification per trigger occurrence for that farmer.
3. THE Farmer Portal SHALL render every farmer notification in Hindi using the existing shared Hindi notification templates where no farmer language preference selects English, and SHALL record the rendered language on the notification record.
4. WHERE the farmer's language preference selects English, IF rendering a farmer notification in English fails, THEN THE Farmer Portal SHALL render and record that notification in Hindi using the existing shared Hindi templates.
5. WHILE the authenticated farmer has outstanding dues greater than zero, THE Farmer Portal SHALL deliver outstanding payment reminder notifications for that farmer at intervals of at least 7 days and SHALL stop delivering payment reminder notifications once the farmer's outstanding dues equal zero.
6. WHEN the authenticated farmer opens one of the farmer's own notifications in the Farmer Portal, THE Farmer Portal SHALL mark exactly that notification as read within 5 seconds of the open action and SHALL leave the read state of every other notification of that farmer unchanged.
7. WHEN the read state of any notification belonging to the authenticated farmer changes, THE Farmer Portal SHALL recompute the dashboard unread notification count to equal the exact number of that farmer's notification records not marked as read.
8. IF creation of a farmer notification through the shared notification infrastructure fails or is skipped, THEN THE Farmer Portal SHALL leave the recorded outcome of the business operation that triggered the notification unchanged and SHALL NOT roll back or block that operation.

### Requirement 13: Input Validation and Error Handling

**User Story:** As a developer, I want strict validation and consistent error responses on farmer endpoints, so that bad input cannot corrupt bookings or financial data.

#### Acceptance Criteria

1. THE Farmer Portal SHALL validate every farmer request's body, route parameters, and query parameters against Zod schemas before any service call.
2. IF a farmer request body contains malformed JSON, THEN THE Farmer Portal SHALL return the standard error envelope with HTTP status 400 before any service call and SHALL leave persisted data unchanged.
3. IF a farmer request body, route parameter, or query parameter violates its Zod schema, THEN THE Farmer Portal SHALL return the standard error envelope with HTTP status 400 and SHALL leave persisted data unchanged.
4. IF a farmer request references a record owned by a different farmer, THEN THE Farmer Portal SHALL return the standard error envelope with HTTP status 403 and SHALL leave persisted data unchanged.
5. IF a farmer request references a nonexistent identifier, THEN THE Farmer Portal SHALL return the standard error envelope with HTTP status 404 and SHALL leave persisted data unchanged.
6. IF a farmer request is well-formed but semantically invalid, including a quantity that is zero or negative or a date range whose end date precedes its start date, THEN THE Farmer Portal SHALL return the standard error envelope with HTTP status 422 and SHALL leave persisted data unchanged.
7. WHEN a farmer repeats a submission that already succeeded using the same idempotency key with an identical payload, THEN THE Farmer Portal SHALL return the stored original result without creating a duplicate record.
8. WHEN two farmer submissions carrying the same idempotency key and identical payload are received concurrently, THEN THE Farmer Portal SHALL create exactly one record.
9. IF an idempotency key is reused with a different payload or by a different farmer, THEN THE Farmer Portal SHALL return the standard error envelope with HTTP status 409 and SHALL create no new record.
10. WHILE a farmer-facing request is in flight, THE Farmer Portal SHALL show a loading state using the shared components.
11. WHEN a farmer-facing request succeeds and returns zero records, THEN THE Farmer Portal SHALL show an empty state using the shared components.
12. WHEN a farmer-facing request fails and the backend returns the standard error envelope, THEN THE Farmer Portal SHALL show an error state using the shared components and display the error message from that envelope.
13. WHEN a farmer-facing request succeeds and returns one or more records, THEN THE Farmer Portal SHALL show a success state using the shared components.

## Correctness Properties (Property-Based Testing)

The following properties define verifiable correctness for the Farmer Portal. All money and acreage arithmetic uses Decimal values with 2-decimal money rounding.

### CP-1 Farmer-Level Data Isolation
For any two distinct authenticated farmers A and B and any generated record identifier owned by B (booking, job, field, tool rental, invoice, payment, khata entry, notification), every farmer-scoped read, update, confirm, dispute or cancel request issued by A against that identifier returns a 403/404 error envelope, and no farmer-scoped response payload addressed to A contains B's name, phone, village, dues, balances or booking details.

### CP-2 Outstanding Balance Conservation
For any generated sequence of invoice issuances and payments for one farmer: each invoice's `outstandingAmount` equals `totalAmount` minus active payment allocations; each payment's `allocatedAmount` plus `unallocatedAmount` equals its `amount`; and the farmer's khata balance equals the sum of signed farmer-ledger entries. A partial payment updates the invoice outstanding by exactly its allocated amount.

### CP-3 Unverified Payment Exclusion
For any generated farmer-submitted UPI payment, while its verification status is unverified, the payment contributes zero to invoice `paidAmount`, outstanding reduction and khata credits; after verification it contributes exactly its amount once.

### CP-4 Deposit Settlement Arithmetic
For any generated tool rental settlement: `totalCharges = normalRentalCharge + lateRentalCharge + approvedDamageCharge`; `depositDeduction = min(depositCollected, approvedDamageCharge)`; `depositRefundDue = depositCollected - depositDeduction`; `excessDamagePayable = max(approvedDamageCharge - depositCollected, 0)`; and every displayed farmer-facing field equals the authoritative settlement record's corresponding field.

### CP-5 Queue Priority Preservation
For any generated sequence of farmer-visible booking state transitions (creation, cancellation request, reschedule request, weather delay, waitlist promotion), the relative order of the other farmers' queued bookings returned by the queue service is preserved (a permutation that is the identity on all positions not belonging to the acting farmer).

### CP-6 District Conversion Determinism and Equivalence
For any generated district and Bigha measurement: the standardized acres equal the original measurement multiplied by that district's configured conversion factor, rounded to 3 decimals; converting the same input twice yields identical output; and fields registered with the same district and original measurement produce identical stored standardized acres.

### CP-7 Field Reuse (No Duplicate Registration)
For any generated returning farmer and existing registered field, every new booking request references the existing field identifier and the count of field records for that farmer and plot remains unchanged.

### CP-8 Estimate Equals Pricing Resolution
For any generated service and requested quantity with a configured rate: the portal's estimated charge equals the pricing service's resolved rate multiplied by the quantity using Decimal arithmetic; for a service without a configured rate the estimate is absent and the request is marked pending rate configuration; for group bookings the group rate replaces the standard rate in the same computation.

### CP-9 Billing Gate on Verification
For any generated job, invoice line items referencing that job exist only when the job's verification status is verified or its dispute is resolved; disputed and pending-verification jobs produce zero billable line items.

### CP-10 Follow-Up Idempotence
For any generated verified harvesting booking, repeated follow-up generation calls produce exactly one linked Straw Reaper booking whose estimated quantity equals the job's actual harvested acreage.

### CP-11 GST Exemption Consistency
For any generated invoice: when the exemption setting is enabled, `taxAmount` is zero and `isTaxExemptApplied` is true; when disabled, `taxAmount` equals `taxableAmount` multiplied by `taxRate` rounded to 2 decimals.

### CP-12 Rejection Atomicity
For any generated invalid farmer payload (schema violation, unknown identifier, cross-farmer reference, duplicate idempotency violation), the response uses the standard error envelope and the database state relevant to the request is identical before and after the call.

### CP-13 Dashboard Aggregation Fidelity
For any generated farmer state, each dashboard section's counts and amounts equal a reference computation performed directly over that farmer's database records, and an empty farmer state yields explicit empty sections rather than zero-filled placeholders.
