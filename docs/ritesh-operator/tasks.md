# Tasks — Ritesh (Machine Operator & Field Operations)

- [x] **Task 1: Documentation & Planning**
  - Created `docs/ritesh-operator/requirements.md`, `design.md`, and `tasks.md`.
- [x] **Task 2: Database Schema, Permissions & Seed**
  - Added owned Prisma models (`Job`, `JobResource`, `JobExecutionSegment`, `JobLog`, `JobMeterReading`, `JobAreaMeasurement`, `JobDowntime`, `JobPhoto`, `JobVerification`, `ApprovedWorkHours`, `JobCompletionEvent`) to `backend/prisma/schema.prisma`.
  - Added `operator:jobs:read`, `operator:jobs:execute`, `operator:jobs:review` permissions in `backend/src/config/permissions.js`.
  - Seeded operator users (`EMP-OP-001`, `EMP-OP-002`), fleet manager (`EMP-FLT-001`), and seeded job assignments in `backend/prisma/seed.js`.
  - Verified `npx prisma generate` and `npx prisma validate`. *(Run `npx prisma migrate dev` and `npm run prisma:seed` after setting `backend/.env` `DATABASE_URL`.)*
- [x] **Task 3: Backend Operator Module & Public Contracts**
  - Implemented `operator.validation.js`, `operator.integrations.js`, `operator.publicService.js`, `operator.service.js`, `operator.controller.js`, `operator.routes.js`.
  - Mounted `/api/v1/operator` in `backend/src/app.js`.
  - Implemented photo upload endpoint using Daksh's `uploadSingleDocument` and authenticated file fetch route.
- [x] **Task 4: Mobile-First Operator Frontend (11 Pages)**
  - Added operator nav items & `OPERATOR` home redirect in `frontend/src/config/navigation.js`.
  - Registered all 11 `/operator/*` routes in `frontend/src/routes/AppRoutes.jsx`.
  - Implemented `operatorApi.js` and all 11 pages under `frontend/src/pages/operator/` reusing Daksh's shared components.
  - Verified `npm run build` in `frontend/`.
- [ ] **Task 5: Live DB Migration & Acceptance Test Execution**
  - Created `backend/tests/operator.acceptance.test.js`. *(Requires local PostgreSQL credentials in `backend/.env` to run `npx prisma migrate dev`, `npm run prisma:seed`, and `npm test`.)*
