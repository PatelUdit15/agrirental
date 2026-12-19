# Agri Equipment Rental Management System

A modular agricultural equipment rental ERP designed for **Dharti Agri Rentals**, serving approximately 1,200 farmers across 40 villages near Indore, Madhya Pradesh, India.

> From the first farmer inquiry to the final payment after harvest.

**Project status:** Planning and shared foundation phase. Features described below are planned, not verified implementations.

## Overview

The platform aims to replace phone-call records, WhatsApp voice notes, paper schedules and traditional khata books with a centralized system for farmer management, equipment rentals, resource scheduling, field operations, maintenance, inventory, billing and financial reporting.

## Objectives

- Capture inquiries and maintain reusable farmer and field records.
- Prevent double booking of machines, attachments and operators.
- Maintain fair booking queues and support weather-related rescheduling.
- Generate accurate bills from verified field measurements.
- Track equipment condition, fuel, maintenance and spare parts.
- Manage refundable deposits, partial payments and farmer credit.
- Provide machine-wise financial and operational insights.

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React.js, Vite |
| Backend | Node.js, Express.js |
| Database | PostgreSQL |
| ORM | Prisma ORM |
| API | REST API |
| Styling (proposed) | Tailwind CSS |
| Authentication (proposed) | JWT, bcrypt |
| Validation (proposed) | Zod |
| Server state (proposed) | TanStack Query, Axios |
| Charts (proposed) | Recharts |
| Version control | Git, GitHub |
| AI-assisted development | Kiro AI |

## Rental Services

| Service | Standard rate | Required resources |
|---|---:|---|
| Tractor + Rotavator | ₹1,000/hour | Tractor, rotavator, operator; diesel included |
| Seed Drill | ₹900/acre | Tractor, seed drill, operator |
| Combine Harvester | ₹2,000/acre | Harvester, operator |
| Straw Reaper | Configurable | Compatible machinery and operator as applicable |
| Small Tools | ₹300/day | Individual portable tool |

Small tools require a refundable ₹1,000 security deposit. Rates must be configurable, with confirmed booking rates preserved as historical snapshots.

The business scenario includes 8 tractors, 5 seed drills, 2 combine harvesters, 2 straw reapers and 10 operators. Rotavator and small-tool quantities are configurable.

## Team Responsibilities

Each developer owns the frontend, backend, database models and tests for their feature group.

| Developer | Module | Git branch |
|---|---|---|
| Developer 1 | Core Management | `feature/core-management` |
| Developer 2 | Rental Operations | `feature/rental-operations` |
| Developer 3 | Asset Management | `feature/asset-management` |
| Developer 4 | Finance & Analytics | `feature/finance-analytics` |

### Developer 1 — Core Management

- Authentication, authorization and staff accounts
- Farmer, village and field management
- District-specific bigha-to-acre conversion
- Farmer groups and negotiated rates
- Equipment master, compatibility and rental service configuration
- Shared notification infrastructure

### Developer 2 — Rental Operations

- Inquiry, individual and group booking management
- Multi-resource scheduling, fair queues and waitlists
- Operator skills, shifts and leaves
- Travel buffers, conflict prevention and weather rescheduling
- Field jobs, meter readings, actual acreage, downtime and farmer verification
- Linked straw reaper booking after harvesting

### Developer 3 — Asset Management

- Small-tool checkout, return, inspection and overdue tracking
- Security deposits, damage deductions and settlement
- Diesel and fuel records
- Engine-hour preventive maintenance and breakdown management
- Mechanics, spare parts, suppliers and stock movements

### Developer 4 — Finance & Analytics

- Dynamic billing and consolidated invoices
- Cash, UPI, partial payments and digital khata
- Expenses, operator payroll, loans and EMI tracking
- Subsidy claim tracking
- Owner dashboard, machine utilization and village-wise receivables
- Financial and operational reports

## System Architecture

The proposed architecture is a modular monolith with a shared PostgreSQL database and explicit cross-module contracts.

```mermaid
flowchart TD
    UI[React Frontend] --> API[Express REST API]
    API --> CORE[Core Management]
    API --> OPS[Rental Operations]
    API --> ASSET[Asset Management]
    API --> FIN[Finance and Analytics]
    CORE --> ORM[Prisma ORM]
    OPS --> ORM
    ASSET --> ORM
    FIN --> ORM
    ORM --> DB[(PostgreSQL)]
```

Backend request flow: Routes → Middleware → Controllers → Services → Repositories → Prisma → PostgreSQL.

## Proposed Repository Structure

```text
agri-equipment-rental/
├── frontend/
│   └── src/
│       ├── modules/
│       │   ├── core/
│       │   ├── operations/
│       │   ├── assets/
│       │   └── finance/
│       ├── components/
│       ├── layouts/
│       ├── routes/
│       ├── hooks/
│       └── services/
├── backend/
│   ├── src/
│   │   ├── modules/
│   │   │   ├── core/
│   │   │   ├── operations/
│   │   │   ├── assets/
│   │   │   └── finance/
│   │   ├── config/
│   │   ├── middleware/
│   │   ├── shared/
│   │   ├── events/
│   │   ├── app.js
│   │   └── server.js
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
│   ├── specs/
│   └── steering/
├── .gitignore
└── README.md
```

## Getting Started

These are intended setup instructions for the approved foundation. Package scripts, Prisma configuration and environment variable names must be verified against the generated repository before use.

### Prerequisites

- Node.js LTS and npm
- PostgreSQL
- Git
- Kiro AI or another code editor

### Installation

Clone the team repository using its actual GitHub URL:

```bash
git clone <repository-url>
cd agri-equipment-rental
git switch develop
```

Install dependencies after the foundation has been committed:

```bash
cd backend
npm install
cd ../frontend
npm install
```

### Environment Configuration

Create local `.env` files from the committed `.env.example` files. Proposed backend variables:

```dotenv
PORT=5000
NODE_ENV=development
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/agri_rental
JWT_ACCESS_SECRET=REPLACE_WITH_RANDOM_SECRET
JWT_REFRESH_SECRET=REPLACE_WITH_DIFFERENT_RANDOM_SECRET
CORS_ORIGIN=http://localhost:5173
```

Proposed frontend variables:

```dotenv
VITE_API_BASE_URL=http://localhost:5000/api/v1
```

Never commit real credentials or `.env` files. Each developer should use a separate local database.

### Database Setup

Create an empty local PostgreSQL database named `agri_rental`. After the Prisma schema, configuration, migrations and seed command are committed, run from `backend/`:

```bash
npx prisma generate
npx prisma migrate dev
npx prisma db seed
```

Do not run development migrations against production or a shared integration database. Prisma schema paths and seed configuration depend on the selected Prisma version.

### Run Locally

Backend terminal:

```bash
cd backend
npm run dev
```

Frontend terminal:

```bash
cd frontend
npm run dev
```

Expected local URLs (proposed defaults):

- Frontend: http://localhost:5173
- Backend: http://localhost:5000
- Health check: http://localhost:5000/api/v1/health

## API Overview

Planned base path: `/api/v1`.

| Domain | Planned endpoints |
|---|---|
| Core | `/auth`, `/users`, `/farmers`, `/villages`, `/fields`, `/farmer-groups`, `/equipment`, `/rental-services` |
| Operations | `/inquiries`, `/bookings`, `/scheduling`, `/operators`, `/jobs` |
| Assets | `/tool-rentals`, `/fuel-logs`, `/maintenance`, `/breakdowns`, `/spare-parts` |
| Finance | `/invoices`, `/payments`, `/expenses`, `/payroll`, `/loans`, `/subsidies`, `/dashboard`, `/reports` |

API contracts, validation, pagination and error codes must be agreed before parallel implementation.

## Critical Business Rules

- Store standardized field area in acres and retain original measurements and conversion factors.
- Allocate all required resources atomically using PostgreSQL transactions and concurrency-safe constraints.
- Consider operator leave, travel buffers, maintenance and breakdowns during scheduling.
- Generate bills from verified work and approved billable quantities.
- Track engine hours separately from billable hours.
- Treat refundable deposits as liabilities, not rental revenue.
- Prevent duplicate invoices, payments and expense entries.
- Use Prisma Decimal for monetary values.
- Separate EMI principal repayment from interest expense.
- Apply consistent reporting periods and avoid double-counting machine revenue.
- Keep agricultural hire tax treatment configurable and verify applicable rules before production.

## Development Workflow

1. Review the original problem statement and approve Kiro requirements, design and tasks.
2. Commit the shared foundation, Prisma schema, API contracts and seed data to `develop`.
3. Create the four feature branches from `develop`.
4. Develop independently using agreed contracts and seeded records.
5. Submit small pull requests regularly and resolve cross-module changes with the relevant owner.
6. Run integration tests before merging stable code into `main`.

```bash
git switch develop
git pull origin develop
git switch -c feature/core-management
# Replace the branch name with your assigned module.
```

Commit convention examples:

```text
feat(operations): add booking validation
fix(finance): prevent duplicate invoice generation
test(assets): cover deposit settlement
docs(core): document farmer API contracts
```

### Integration Rules

- One owner per authoritative business entity.
- Use public service interfaces for synchronous cross-module operations.
- Use durable events or transactional coordination for critical side effects.
- Use mocks and seed data to avoid waiting for other modules.
- Coordinate shared Prisma relationships and migrations through a designated migration owner.
- Never modify another developer's business logic without coordination.

## Testing Checklist

- [ ] Authentication and backend role authorization
- [ ] Farmer registration and land unit conversion
- [ ] Concurrent machine and operator booking conflict prevention
- [ ] Fair queue and weather rescheduling
- [ ] Verified job completion and accurate billing
- [ ] Tool checkout, late return, damage and deposit settlement
- [ ] Maintenance alerts and breakdown scheduling conflicts
- [ ] Spare parts stock validation
- [ ] Partial payments and outstanding balance calculation
- [ ] Duplicate invoice and payment prevention
- [ ] Payroll, EMI and subsidy calculations
- [ ] Dashboard filter consistency
- [ ] End-to-end integration across all four modules

## Development Roadmap

- [ ] Master requirements and architecture approval
- [ ] Shared frontend and backend foundation
- [ ] PostgreSQL schema, migrations and seed data
- [ ] Core Management implementation
- [ ] Rental Operations implementation
- [ ] Asset Management implementation
- [ ] Finance & Analytics implementation
- [ ] Cross-module integration and testing
- [ ] UI refinement and deployment

Future enhancements may include WhatsApp and telephony integration, voice-to-booking, weather APIs, predictive maintenance, demand forecasting and multi-tenant SaaS support. External integrations must clearly distinguish simulated operations from actual deliveries or transactions.

## Documentation

Planned project documentation:

- `docs/requirements.md`
- `docs/architecture.md`
- `docs/database-design.md`
- `docs/api-contracts.md`
- `docs/business-rules.md`
- `docs/module-ownership.md`
- `docs/integration-contracts.md`
- `docs/development-guide.md`
- `.kiro/specs/agri-equipment-rental-system/`

## Contributors

Four full-stack developers, with ownership defined in the team responsibilities section. Add contributor names and GitHub profiles once confirmed.

## License

License not yet selected by the project team.
