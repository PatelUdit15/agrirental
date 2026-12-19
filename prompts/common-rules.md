# Dharti Agri Rentals — Mandatory Shared Development Rules

## Project Objective

Build a unified Agri Equipment Rental Management System for Dharti Agri Rentals, serving approximately 1,200 farmers across 40 villages near Indore.

Read the original problem statement, README.md, common development rules, and all four developer specifications before implementation.

## Technology Stack

- Frontend: React.js, Vite, JavaScript
- Styling: Tailwind CSS
- Routing: React Router DOM
- API communication: Axios and TanStack Query
- Backend: Node.js and Express.js
- Database: PostgreSQL
- ORM: Prisma ORM
- Authentication: JWT access and refresh tokens
- Password hashing: bcrypt
- Validation: Zod
- Icons: Lucide React
- Charts: Recharts

Use a modular monolith architecture with REST APIs.

## Team Ownership

- Daksh: Super Admin, Owner and Accountant.
- Udit: Booking Manager and Fleet Manager.
- Ritesh: Machine Operator.
- Rohit: Inventory Manager and Mechanic.

Each developer owns the frontend, backend, business logic, database models, APIs and tests associated with their assigned roles.

Do not implement or duplicate another developer's functionality.

## Mandatory UI Design System

Application name: Dharti ERP.

Use the following exact design tokens:

- Sidebar: #173F35
- Primary: #287A50
- Secondary: #DCE8D8
- Background: #F6F8F4
- Card background: #FFFFFF
- Primary text: #172B22
- Muted text: #64748B
- Border: #E2E8E0
- Success: #16A34A
- Warning: #D97706
- Danger: #DC2626
- Information: #2563EB

Typography: Inter.

Desktop sidebar: 256px.
Header: 64px.
Page padding: 24px desktop and 16px mobile.
Card border radius: 12px.
Button border radius: 8px.
Input height: 42px.
Card padding: 20px.
Body text: 14px.
Page heading: 24px, semibold.

Use a professional, clean agricultural enterprise dashboard design.

Avoid excessive gradients, animations, glassmorphism, inconsistent colors and oversized decorative elements.

## Shared UI Components

Daksh must establish the shared components:

- AppLayout
- Sidebar
- Header
- PageHeader
- Button
- Input
- Select
- Textarea
- Modal
- Drawer
- DataTable
- Pagination
- SearchInput
- FilterBar
- StatCard
- StatusBadge
- DateRangePicker
- ConfirmDialog
- LoadingSkeleton
- EmptyState
- ErrorState
- Toast
- FileUpload
- ChartCard

All developers must reuse these components.

Do not create independent global layouts, sidebars, authentication pages or theme systems.

Navigation must be generated from the authenticated user's permitted roles.

Frontend navigation restrictions are for usability. Backend authorization remains mandatory.

## Standard Rental Services

- Tractor + Rotavator: INR 1,000 per hour, including operator and diesel.
- Seed Drill: INR 900 per acre, including tractor and operator.
- Combine Harvester: INR 2,000 per acre, including operator.
- Small Tools: INR 300 per day.
- Small Tool Security Deposit: INR 1,000.
- Straw Reaper: Configurable rate.

Rates must be configurable.

Preserve confirmed booking rate snapshots.

Do not invent unspecified rental prices or equipment quantities.

## Mandatory Business Rules

1. Every inquiry must be recorded, including missed calls.
2. Returning farmers must reuse registered field information.
3. Bigha-to-acre conversion must be district-specific and configurable.
4. Store standardized acreage alongside original measurements.
5. A booking must reserve every required compatible machine, attachment and qualified operator.
6. Prevent overlapping resource allocations using PostgreSQL transactions and database-level concurrency controls.
7. Consider travel time, maintenance, breakdowns, operator shifts and approved leave.
8. Maintain a transparent and fair booking queue.
9. Preserve queue priority during weather-related rescheduling.
10. Apply negotiated farmer group rates.
11. Generate final rental bills from verified actual work, not booking estimates.
12. Keep engine hours, billable hours and operator payable hours separate.
13. Record actual acreage, downtime, completion photographs and farmer confirmation.
14. Record every diesel filling against the relevant machine and job.
15. Track individual portable tools, checkout condition, return condition and custody.
16. Calculate late rental charges separately.
17. Treat refundable security deposits as liabilities, not rental revenue.
18. Deduct approved damage charges from deposits and refund the remaining balance.
19. Schedule preventive maintenance using engine-hour readings.
20. Block broken or unavailable equipment from new bookings.
21. Notify mechanics and affected farmers about breakdowns.
22. Initiate a linked straw reaper booking after harvesting.
23. Support cash, UPI, partial payments and credit after crop sale.
24. Maintain accurate farmer outstanding balances.
25. Calculate operator payroll from approved payable hours.
26. Track tractor loans, EMI payments and harvester subsidy claims.
27. Support Today, This Week, This Season and custom reporting periods.
28. Apply identical reporting filters across related dashboard metrics.
29. Prevent duplicate invoices, payments, fuel expenses and completion events.
30. Maintain audit history for important financial and operational changes.

## Database Rules

- Use one shared PostgreSQL database design.
- Use Prisma ORM.
- Use UUID identifiers and human-readable business reference codes.
- Use Decimal for money, acreage and precise hour measurements.
- Use UTC timestamps and display dates in Asia/Kolkata.
- Define foreign keys, indexes, unique constraints and valid state transitions.
- Preserve financial and operational history.
- Do not duplicate authoritative entities.
- Coordinate shared schema changes and migrations.
- Never reset the shared integration database.
- Each developer must use a separate local development database.

## API Standards

Base path: /api/v1

Use consistent JSON responses.

Successful response:

```json
{
  "success": true,
  "message": "Operation completed successfully",
  "data": {}
}
```

Error response:

```json
{
  "success": false,
  "code": "ERROR_CODE",
  "message": "Readable error message"
}
```

Use appropriate HTTP status codes, including 400, 401, 403, 404, 409, 422 and 500.

Use pagination, filtering, search and sorting for management tables.

## Security

- Validate all inputs on the backend.
- Enforce role-based authorization on protected endpoints.
- Enforce record-level authorization for operator jobs.
- Never trust frontend-generated financial calculations.
- Never expose passwords, tokens or secrets.
- Validate file uploads.
- Prevent duplicate submissions.
- Maintain audit logs.
- Do not commit environment secrets.

## Integration Rules

Use approved service interfaces between role modules.

Use transactional coordination or durable events for critical cross-module updates.

All critical event consumers must be idempotent.

If another developer's functionality is unavailable, use documented contracts, shared seed records and clearly labeled development adapters.

Never create duplicate production modules to bypass missing dependencies.

## Development Instructions

Analyze existing code before implementation.

Create role-specific requirements.md, design.md and tasks.md files.

Implement incrementally and test each workflow.

Do not reinitialize the existing project.

Do not modify another developer's files without coordination.

Do not introduce additional frameworks or external services without approval.

Do not claim external messages, payments or weather integrations are live when using simulated adapters.

Treat agricultural tax exemptions, subsidy eligibility and government policies as configurable business rules requiring verification before production.

Every implemented page must use actual backend APIs and provide loading, error, empty and success states.

Follow the shared design system without exceptions.2