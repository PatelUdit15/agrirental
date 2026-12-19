# Kiro Spec — Implementation Tasks: Agri Equipment Rental System

## Phase 0 — Shared Foundation (Before Parallel Branching)
- [ ] Create `develop` branch from `main`
- [ ] Scaffold `backend/` (Express, Prisma, Zod, JWT, bcrypt, error handler, `.env.example`)
- [ ] Scaffold `frontend/` (React, Vite, Tailwind CSS, TanStack Query, Axios, Recharts, `.env.example`)
- [ ] Author Prisma multi-file schema (`base.prisma`, `core.prisma`, `operations.prisma`, `assets.prisma`, `finance.prisma`)
- [ ] Add custom SQL migration enabling `btree_gist` and `resource_allocations` exclusion constraints
- [ ] Write `backend/prisma/seed.js` with Indore baseline data (villages, district conversion, 8 tractors, 5 seed drills, 2 harvesters, 2 straw reapers, 10 operators, sample farmers/groups/tools/spares)

## Phase 1 — Core Management (`feature/core-management`)
- [ ] Auth endpoints (login, refresh, logout, me) & RBAC middleware
- [ ] Users & roles management
- [ ] Villages, village distance matrix & district `bigha → acre` conversions
- [ ] Farmers (with phone lookup & history) and Fields (auto-converted acres + snapshot)
- [ ] Farmer groups, members & negotiated group rates
- [ ] Equipment types, assets, compatibility & rental service resource bundles
- [ ] Shared notification log/adapter (`isSimulated` flag) & `audit_logs` helper
- [ ] Frontend screens for Core Management

## Phase 2 — Rental Operations (`feature/rental-operations`)
- [ ] Inquiry intake (Phone, Missed Call, WhatsApp Voice/Text, Walk-in, Group) & conversion
- [ ] Individual & group bulk booking creation (with rate snapshot)
- [ ] Multi-resource availability engine (equipment + attachment + operator + leave + travel buffer + maintenance)
- [ ] Atomic booking confirmation with PostgreSQL exclusion constraint → HTTP `409`
- [ ] FCFS fair queue, waitlist & audited priority override
- [ ] Weather events & priority-preserving rescheduling
- [ ] Operator profiles, skills, leaves & mobile-friendly job dashboard
- [ ] Job lifecycle (dispatch → arrive → start meter → end meter/downtime/area/photo → downtime approval → farmer verify)
- [ ] Linked Straw Reaper booking after Combine Harvester job completion
- [ ] Frontend scheduling board, booking flows & operator mobile view

## Phase 3 — Asset Management (`feature/asset-management`)
- [ ] Small-tool checkout, return inspection, photos & overdue tracking dashboard
- [ ] Refundable deposit liability ledger & late/damage settlement calculator
- [ ] Fuel logs linked to machine, operator & optional job
- [ ] Engine-hour preventive maintenance scheduling, due/overdue alerts & booking block
- [ ] Breakdown report flow (auto-block machine, mechanic assignment, flag affected bookings)
- [ ] Suppliers, spare parts, compatibility & transactional stock movements (no negative stock)
- [ ] Frontend screens for Assets, Maintenance & Spares

## Phase 4 — Finance & Analytics (`feature/finance-analytics`)
- [ ] Dynamic & consolidated invoice generation from verified jobs/tool rentals (duplicate prevention)
- [ ] Payments (Cash, UPI, Bank, Credit) & `payment_allocations`
- [ ] Farmer Digital Khata (running debit/credit ledger + balance)
- [ ] Idempotent expense tracking synced from fuel, maintenance & loan interest
- [ ] Operator payroll generation from approved job hours
- [ ] Equipment loans & EMI tracking (principal vs. interest split)
- [ ] Government subsidy claim lifecycle tracker
- [ ] Owner dashboard (`Today / Week / Season` + separate snapshots), machine profitability, utilization % & village receivables
- [ ] Frontend Finance & Owner Dashboard screens

## Phase 5 — Integration, Verification & Demo Prep
- [ ] Run full testing checklist from [docs/development-guide.md](../../../docs/development-guide.md)
- [ ] Verify concurrent booking race condition test (`200/201` vs. `409`)
- [ ] Walk through end-to-end hackathon demo script
- [ ] Polish UI & merge stable `develop` into `main`
