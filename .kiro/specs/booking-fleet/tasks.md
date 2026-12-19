# Implementation Tasks — Booking Manager & Fleet Manager (Udit)

## Phase 1: Foundation & Database
- [x] Inspect workspace and git status (`udit` branch)
- [ ] Verify PostgreSQL connectivity at `10.117.13.124:5432/agrirental` (non-destructive inspection)
- [ ] Create role-specific `requirements.md`, `design.md`, and `tasks.md`
- [ ] Author Prisma schema with all 24 Udit-owned models + minimal `ext_` contract tables
- [ ] Add migration with PostgreSQL `btree_gist` exclusion constraint on `resource_allocations`
- [ ] Seed realistic Indore / Dharti Agri Rentals data (idempotent)

## Phase 2: Backend API & Core Services
- [ ] Configure Express app, security headers, CORS, Zod validation, JWT/RBAC middleware, standard API envelope, error handler
- [ ] Implement clearly labeled dev adapters (Daksh auth/finance/notification, Rohit fleet/breakdowns, Ritesh jobs)
- [ ] Villages, District Unit Conversions, Farmers, Fields
- [ ] Farmer Groups, Members, Negotiated Group Rates
- [ ] Rental Services & Pricing Engine (with snapshot preservation; Straw Reaper configurable)
- [ ] Inquiries, Follow-Ups, Idempotent Conversion (Individual & Group)
- [ ] Operators, Skills, Shifts, Approved Leaves (conflict detection)
- [ ] Village-to-Village Travel Times (fallback handling)
- [ ] Smart Multi-Resource Scheduling Engine & Alternative Slot Finder
- [ ] Concurrency-safe Booking Confirmation, Cancellation, Rescheduling, Waitlist & Fair Queue
- [ ] Weather Records & Weather Rescheduling (preserving queue priority & pricing)
- [ ] Breakdown Coordination (blocking equipment, affected booking identification, alternative suggestions)
- [ ] Job Assignment Handoff, Verified Completion Event Consumer & Linked Straw Reaper Booking
- [ ] Booking Manager & Fleet Manager Dashboard Analytics APIs

## Phase 3: Frontend (Dharti ERP Theme & 21 Pages)
- [ ] Vite + React + Tailwind v4/v3 + Inter font + exact Dharti ERP tokens
- [ ] Contract-compatible dev UI shell (`AppLayout`, `Sidebar`, `Header`, `PageHeader`, `Button`, `Input`, `Select`, `Textarea`, `Modal`, `Drawer`, `DataTable`, `Pagination`, `SearchInput`, `FilterBar`, `StatCard`, `StatusBadge`, `DateRangePicker`, `ConfirmDialog`, `LoadingSkeleton`, `EmptyState`, `ErrorState`, `Toast`, `FileUpload`, `ChartCard`)
- [ ] `/booking-manager/dashboard`
- [ ] `/farmers`, `/farmers/:id`
- [ ] `/villages`, `/fields`, `/farmer-groups`
- [ ] `/inquiries`, `/inquiries/:id`
- [ ] `/bookings`, `/bookings/create`, `/bookings/:id`, `/group-bookings`
- [ ] `/rental-services`
- [ ] `/fleet-manager/dashboard`
- [ ] `/schedule`, `/waitlist`
- [ ] `/operators`, `/operator-leaves`
- [ ] `/travel-times`, `/rescheduling`, `/follow-up-bookings`

## Phase 4: Verification & Acceptance Tests
- [ ] Live PostgreSQL concurrent booking test (simultaneous conflicting requests -> exactly 1 succeeds, others 409)
- [ ] Unit/integration tests for bigha conversion, missed call capture, idempotent inquiry conversion, group pricing, travel time buffer, operator leave conflict, fair queue priority, weather reschedule, breakdown coordination, linked straw reaper booking
- [ ] Frontend production build (`npm run build`)
- [ ] API smoke tests against running backend & PostgreSQL

