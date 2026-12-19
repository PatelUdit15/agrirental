# Developer: Udit — Booking Manager and Fleet Manager

Act as a Senior Full-Stack Developer, PostgreSQL Architect and Resource Scheduling Engineer.

Read README.md, the original problem statement, common-rules.md and all four developer specifications.

Implement only the Booking Manager and Fleet Manager responsibilities.

Git branch: feature/booking-fleet.

Reuse Daksh's authentication, shared UI components and application layout.

## 1. Booking Manager Dashboard

Display:

- New inquiries.
- Missed calls.
- Pending follow-ups.
- Today's bookings.
- Confirmed bookings.
- Waitlisted bookings.
- Active jobs.
- Delayed jobs.
- Upcoming bookings.
- Village-wise demand.
- Pending rescheduling.
- Pending straw reaper requests.

## 2. Farmer Management

Implement farmer registration, editing, search, filtering and farmer profiles.

Store:

- Farmer reference code.
- Full name.
- Phone number.
- Village.
- Address.
- Farmer group.
- Registered fields.
- Crop information.
- Communication preference.
- Booking history.

Display financial outstanding balances using Daksh's finance service.

Do not create an independent farmer ledger.

## 3. Village and Field Management

Manage village, district and field records.

A farmer may own or manage multiple fields.

Store:

- Field name.
- Farmer identifier.
- Village.
- Original area.
- Original measurement unit.
- Applicable conversion factor.
- Standardized acres.
- Crop type.
- Optional coordinates.
- Field access instructions.

Bigha conversion must be district-specific and configurable.

Do not assume a universal bigha-to-acre conversion.

Returning farmers must reuse their registered fields.

## 4. Farmer Groups

Support:

- Village representatives and sarpanch contacts.
- Farmer group registration.
- Group membership.
- Negotiated service-specific rental rates.
- Effective dates for group agreements.
- Group booking requests.
- Individual farmer tracking.

A representative requesting machinery for 20 families must be able to create one parent group request with individual farmer bookings.

Group membership must not automatically permit queue jumping.

## 5. Inquiry Management

Capture inquiries from:

- Phone calls.
- Missed calls.
- WhatsApp text.
- WhatsApp voice notes.
- Walk-in customers.
- Village representatives.

A missed call may initially contain only a phone number and timestamp.

Support follow-ups, notes, farmer lookup, field selection, crop selection, requested service and preferred service dates.

Allow inquiry conversion into individual or group bookings.

Prevent duplicate inquiry conversion.

External telephony and WhatsApp adapters are optional. Manual capture must work independently.

## 6. Rental Service and Pricing Management

Configure:

- Tractor + Rotavator: INR 1,000/hour.
- Seed Drill: INR 900/acre.
- Combine Harvester: INR 2,000/acre.
- Small Tools: INR 300/day.
- Straw Reaper: Configurable rate.

Maintain required resource types, billing units, productivity estimates, standard rates and negotiated group rates.

Expose the pricing service to Rohit and Daksh.

Preserve rate snapshots at booking confirmation.

Rohit owns physical equipment master records. Do not duplicate equipment registration.

## 7. Booking Management

Support:

- Direct booking.
- Inquiry-based booking.
- Group booking.
- Farmer and field selection.
- Service selection.
- Estimated quantity.
- Estimated duration.
- Applicable rate.
- Requested time window.
- Resource allocation.
- Confirmation.
- Cancellation.
- Rescheduling.
- Waitlisting.

Booking statuses:

PENDING, WAITLISTED, CONFIRMED, IN_PROGRESS, RESCHEDULE_REQUIRED, COMPLETED, CANCELLED.

Do not create a financial invoice at booking confirmation.

## 8. Operator Management

Manage operational profiles linked to Daksh's staff accounts.

Support:

- Operator skills.
- Qualified equipment types.
- Working shifts.
- Working days.
- Approved leave.
- Operator availability.
- Assigned jobs.
- Workload history.

Approved leave must prevent new overlapping assignments.

If leave affects confirmed bookings, initiate reassignment or rescheduling.

Do not calculate operator payroll.

## 9. Smart Multi-Resource Scheduling

Required resource combinations:

Tractor + Rotavator:
- Compatible tractor.
- Rotavator.
- Qualified operator.

Seed Drill:
- Compatible tractor.
- Seed drill.
- Qualified operator.

Combine Harvester:
- Harvester.
- Qualified operator.

Straw Reaper:
- Configured compatible equipment.
- Qualified operator where applicable.

Check all resources simultaneously.

Consider:

- Equipment compatibility.
- Existing reservations.
- Active jobs.
- Operator skills.
- Operator shifts.
- Approved leave.
- Maintenance.
- Breakdowns.
- Travel time.
- Setup time.
- Queue priority.

Return feasible alternative time slots when requested resources are unavailable.

## 10. Double Booking Prevention

Use PostgreSQL as the authoritative concurrency control layer.

Use half-open time intervals.

Overlap condition:

existingStart < requestedEnd AND existingEnd > requestedStart.

Implement atomic resource allocation using PostgreSQL transactions, deterministic resource locking and reviewed database exclusion constraints where appropriate.

Lock and validate all mandatory resources before confirmation.

If any resource fails, roll back the entire booking confirmation.

Return HTTP 409 for conflicting allocations.

Availability previews must not guarantee reservations.

Coordinate maintenance and breakdown blocking with Rohit through the same authoritative resource allocation model.

Run simultaneous booking tests against actual PostgreSQL.

## 11. Fair Booking Queue

Implement a transparent first-come-first-served queue as the proposed default policy.

Support:

- Original request timestamp.
- Queue position.
- Requested service window.
- Waitlist reason.
- Alternative slots.
- Queue promotion.
- Authorized priority overrides.
- Override reasons.
- Audit history.

An influential farmer or village representative must not bypass the queue without an authorized and recorded exception.

Preserve original priority during weather-related rescheduling.

## 12. Travel-Time Management

Maintain configurable village-to-village travel durations.

Consider travel before and after a proposed booking.

Example:

Previous booking ends at 11:00 AM.
Travel duration is 45 minutes.
The next booking cannot begin at 11:15 AM in the destination village.

Unknown travel times must use an approved conservative fallback or require staff confirmation.

## 13. Scheduling Calendar

Create:

- Daily calendar.
- Weekly calendar.
- Equipment timeline.
- Operator timeline.
- Booking status filters.
- Village filters.
- Maintenance blocks.
- Breakdown blocks.
- Operator leave blocks.
- Travel buffers.
- Waitlist panel.

Every rescheduling or reassignment action must be validated by the backend.

## 14. Weather Rescheduling

Support manual rainfall and weather records.

Allow village-specific weather impact and configurable crop-related thresholds.

The 100 mm rainfall condition in the problem statement is a scenario-specific rule.

Identify affected bookings, preserve queue priority, retain agreed pricing and suggest alternative slots.

Release and replace obsolete resource allocations transactionally.

Notify affected farmers through Daksh's notification service.

## 15. Field Job Assignment

Create an assigned job when a booking is confirmed.

Provide Ritesh with:

- Booking identifier.
- Farmer identifier.
- Field identifier.
- Assigned operator.
- Assigned equipment.
- Scheduled time.
- Rental service.
- Estimated work.
- Field access instructions.
- Pricing snapshot.

Ritesh owns actual job execution and verification.

Do not duplicate operator job execution APIs.

Consume verified job completion to update booking status and release resources when appropriate.

Do not release equipment that is still physically occupied.

## 16. Breakdown Coordination

Consume Rohit's breakdown and repair information.

When equipment breaks down:

- Prevent new allocations.
- Identify affected bookings.
- Coordinate interruption of active jobs with Ritesh.
- Preserve queue priority.
- Suggest alternative compatible machines.
- Reschedule affected bookings.
- Notify farmers.

Do not delete historical reservations or completed work.

## 17. Linked Straw Reaper Booking

After verified harvesting completion:

- Create a linked straw reaper booking request.
- Reuse farmer and field details.
- Use actual harvested acreage.
- Resolve configured pricing.
- Check equipment and operator availability.
- Confirm or waitlist the request.
- Notify the farmer.

Prevent duplicate follow-up bookings.

Do not invent an unconfigured straw reaper price.

## 18. Required Frontend Pages

- /booking-manager/dashboard
- /farmers
- /farmers/:id
- /villages
- /fields
- /farmer-groups
- /inquiries
- /inquiries/:id
- /bookings
- /bookings/create
- /bookings/:id
- /group-bookings
- /rental-services
- /fleet-manager/dashboard
- /schedule
- /waitlist
- /operators
- /operator-leaves
- /travel-times
- /rescheduling
- /follow-up-bookings

## 19. Database Ownership

Own approved models related to:

Farmer, Village, Field, UnitConversion, FarmerGroup, FarmerGroupMember, GroupRate, RentalService, ServiceResource, Inquiry, InquiryFollowUp, Booking, GroupBooking, BookingRateSnapshot, ResourceAllocation, BookingQueue, Operator, OperatorSkill, OperatorShift, OperatorLeave, VillageTravelTime, WeatherRecord, RescheduleHistory and LinkedBooking.

Coordinate the Job model contract with Ritesh, who owns actual job records.

## 20. Acceptance Tests

Verify farmer registration, reusable fields, district-specific conversion, missed call capture, inquiry conversion, group pricing, booking confirmation, concurrent resource conflicts, travel time, operator leave, fair queue ordering, weather rescheduling, breakdown coordination and linked straw reaper bookings.

Create requirements.md, design.md and tasks.md.

Implement farmer and booking foundations first, then concurrency-safe scheduling and job assignment.

Use shared contracts and seed records while other developers implement their roles.