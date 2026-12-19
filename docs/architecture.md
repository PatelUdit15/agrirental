# System Architecture — Agri Equipment Rental Management System

**Pattern:** Modular Monolith with Shared PostgreSQL Database  
**Status:** Proposed Foundation Architecture

---

## 1. High-Level Architecture

The platform is built as a **modular monolith** so four developers can work in parallel on distinct business domains while keeping transactional integrity across bookings, resource scheduling, jobs, assets, and finance.

```mermaid
flowchart TD
    subgraph Clients["Client Layer"]
        ADMIN["Staff & Owner Web Portal\n(React + Vite)"]
        OP["Operator Mobile Web / PWA\n(React + Vite)"]
        CH["Farmer Channels\n(Phone / WhatsApp / Hindi SMS)"]
    end

    subgraph API["Backend API (Node.js + Express)"]
        MW["Middleware\n(Auth · RBAC · Zod Validation · Error Handler · Rate Limit)"]
        CORE["Core Management\n(Users, Farmers, Fields, Fleet Master, Services, Notifications)"]
        OPS["Rental Operations\n(Inquiries, Bookings, Scheduling, Queue, Operators, Jobs)"]
        ASSET["Asset Management\n(Small Tools, Deposits, Fuel, Maintenance, Breakdowns, Spares)"]
        FIN["Finance & Analytics\n(Invoices, Payments, Khata, Payroll, Loans, Subsidies, Dashboard)"]
        EVT["Internal Events / Outbox\n(Durable side-effect coordination)"]
    end

    subgraph Data["Data & Storage"]
        PRISMA["Prisma ORM"]
        PG[("PostgreSQL\n(Source of Truth + Exclusion Constraints)")]
        FS["File Storage\n(Photos & Receipts — local/object storage)"]
    end

    subgraph Ext["Optional / Future Integrations"]
        WX["Weather API"]
        MAP["Maps / Distance API"]
        WA["WhatsApp Business / SMS"]
        AI["Speech-to-Text / AI Parser"]
    end

    ADMIN --> MW
    OP --> MW
    CH -. "Manual entry / Webhook" .-> MW
    MW --> CORE
    MW --> OPS
    MW --> ASSET
    MW --> FIN
    CORE --> EVT
    OPS --> EVT
    ASSET --> EVT
    FIN --> EVT
    CORE --> PRISMA
    OPS --> PRISMA
    ASSET --> PRISMA
    FIN --> PRISMA
    PRISMA --> PG
    OPS -.-> FS
    ASSET -.-> FS
    OPS -.-> WX
    OPS -.-> MAP
    CORE -.-> WA
    OPS -.-> AI
```

---

## 2. Backend Layering Convention

Every module follows a consistent unidirectional request flow:

```text
Routes → Middleware → Controllers → Services → Repositories → Prisma → PostgreSQL
```

| Layer | Responsibility | Must NOT Do |
|---|---|---|
| **Routes** | Declare HTTP paths, attach auth/RBAC/validation middleware | Contain business logic or DB queries |
| **Middleware** | Verify JWT, check permissions, validate Zod schemas, normalize errors | Mutate domain records |
| **Controllers** | Parse request params/body, call service, format HTTP response | Call Prisma directly or manage transactions |
| **Services** | Enforce business rules, orchestrate transactions, emit events, call other modules' public service interfaces | Depend on Express `req`/`res` objects |
| **Repositories** | Execute Prisma queries/raw SQL (e.g., locks/exclusion handling) | Contain HTTP logic or cross-module policy |

---

## 3. Repository Structure

```text
agri-equipment-rental/
├── frontend/
│   └── src/
│       ├── modules/
│       │   ├── core/          # Auth, farmers, villages, fields, groups, fleet master
│       │   ├── operations/    # Inquiries, bookings, scheduling board, operators, jobs
│       │   ├── assets/        # Small tools, deposits, fuel, maintenance, breakdowns, spares
│       │   └── finance/       # Invoices, khata, payments, payroll, loans, subsidies, dashboard
│       ├── components/        # Shared UI components
│       ├── layouts/           # Admin shell, operator mobile layout
│       ├── routes/            # Route definitions & role guards
│       ├── hooks/             # Shared React hooks
│       └── services/          # Axios client, API helpers, auth interceptors
├── backend/
│   ├── src/
│   │   ├── modules/
│   │   │   ├── core/
│   │   │   ├── operations/
│   │   │   ├── assets/
│   │   │   └── finance/
│   │   ├── config/            # Env loading, Prisma client, logger
│   │   ├── middleware/        # Auth, RBAC, validate, errorHandler, rateLimiter
│   │   ├── shared/            # ApiError, pagination, Decimal helpers, date helpers
│   │   ├── events/            # Internal event bus / outbox dispatcher
│   │   ├── app.js             # Express app wiring
│   │   └── server.js          # HTTP server entry point
│   ├── prisma/
│   │   ├── schema/
│   │   │   ├── base.prisma
│   │   │   ├── core.prisma
│   │   │   ├── operations.prisma
│   │   │   ├── assets.prisma
│   │   │   └── finance.prisma
│   │   ├── migrations/
│   │   └── seed.js
│   └── tests/
├── docs/
├── .kiro/
│   ├── specs/agri-equipment-rental-system/
│   └── steering/
├── .gitignore
└── README.md
```

Each backend module (`core`, `operations`, `assets`, `finance`) follows:

```text
<module>/
├── <module>.routes.js
├── <module>.controller.js
├── <module>.service.js
├── <module>.repository.js
├── <module>.validation.js
└── index.js                   # Public interface exported to other modules
```

---

## 4. Technology Stack

| Layer | Base Stack (MVP) | Optional / Future Enhancements |
|---|---|---|
| Frontend | React.js, Vite, Tailwind CSS, TanStack Query, Axios, Recharts | TypeScript adoption, PWA offline sync |
| Backend | Node.js LTS, Express.js, Zod, JWT, bcrypt | Socket.IO (live schedule updates) |
| Database | PostgreSQL, Prisma ORM (multi-file schema) | Redis (caching / rate limits — never sole lock source) |
| Async / Jobs | In-process events / cron reminders | BullMQ (queued reminders & webhooks) |
| Media | Local dev storage abstraction | Cloudinary / S3-compatible object storage |
| External APIs | Adapter interfaces with simulated mode | Weather API, Maps API, WhatsApp Business API, STT/AI |

> **Rule:** Even if Redis is added later for availability caching, **PostgreSQL transactions and constraints remain the sole source of truth** for booking confirmation and financial ledger entries.

---

## 5. Key Architectural Decisions

1. **Modular Monolith over Microservices:** Keeps deployment simple and enables single-database ACID transactions across `bookings`, `resource_allocations`, `jobs`, and `invoices`.
2. **Database-Enforced Scheduling Consistency:** Uses PostgreSQL `btree_gist` exclusion constraints on `resource_allocations` (preventing overlapping active time ranges for the same equipment or operator) combined with transactional locking.
3. **Immutable Snapshots for Historical Accuracy:** Rates, tax flags, and district `bigha → acre` conversion factors are copied onto bookings/fields/invoices at transaction time so future config edits never corrupt past billing.
4. **Liability vs. Revenue Separation:** Refundable small-tool deposits are modeled as liabilities (`deposits`) settled separately from rental invoices/revenue.
5. **Simulated vs. Live External Adapters:** Notification, weather, maps, and AI voice-to-booking integrations sit behind adapter interfaces that clearly tag records as `simulated: true` until real credentials/approvals are configured.
6. **Multi-Tenancy Deferred (P2):** The problem statement targets a single business (Dharti Agri Rentals). `tenant_id` is omitted from MVP to reduce complexity, while keeping module boundaries clean if SaaS expansion is needed later.

---

## 6. Security & Reliability

- **Authentication:** Short-lived JWT access token + refresh token flow; passwords hashed with `bcrypt`.
- **Authorization:** Role/permission checks enforced in backend middleware on every protected endpoint (never trust client-side hiding).
- **Validation:** Strict Zod schemas validate bodies, query params, and path IDs; reject unknown fields on mutation endpoints.
- **Rate Limiting:** Protect auth endpoints and public inquiry/webhook routes.
- **Error Handling:** Centralized Express error handler returning structured JSON without leaking stack traces in production.
- **Logging & Audit:** Request correlation IDs + immutable `audit_logs` table for sensitive operations (queue overrides, billing adjustments, deposit deductions, role changes).
