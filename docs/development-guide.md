# Development Guide — Agri Equipment Rental Management System

Practical setup, Git workflow, coding standards, and testing checklist for the four-developer team.

---

## 1. Prerequisites

- **Node.js LTS** (v20+ recommended) and `npm`
- **PostgreSQL** (v15+ recommended, with `btree_gist` extension support)
- **Git**
- Editor of choice (Kiro AI / VS Code)

---

## 2. Branching & Git Workflow

```text
main        ← stable demo/release branch (PR only, integration tests passing)
 └── develop ← shared integration branch (foundation + merged features)
      ├── feature/core-management
      ├── feature/rental-operations
      ├── feature/asset-management
      └── feature/finance-analytics
```

### Daily Workflow
```bash
# Start from latest develop
git switch develop
git pull origin develop

# Create/update your module branch
git switch -c feature/<your-module>

# Rebase or merge develop regularly to stay current
git fetch origin
git merge origin/develop
```

### Commit Message Convention
Use Conventional Commits scoped to your module:

```text
feat(core): add district bigha-to-acre conversion API
feat(operations): enforce atomic multi-resource allocation
fix(finance): prevent duplicate invoice generation
test(assets): cover late return and deposit settlement
docs(core): update farmer API contract
```

---

## 3. Local Environment Setup (After Foundation Is Committed)

### 3.1 Backend
```bash
cd backend
npm install
cp .env.example .env
```

Expected `backend/.env` variables:
```dotenv
PORT=5000
NODE_ENV=development
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/agri_rental
JWT_ACCESS_SECRET=REPLACE_WITH_RANDOM_SECRET
JWT_REFRESH_SECRET=REPLACE_WITH_DIFFERENT_RANDOM_SECRET
CORS_ORIGIN=http://localhost:5173
```

Create a local PostgreSQL database named `agri_rental`, then run:
```bash
npx prisma generate
npx prisma migrate dev
npx prisma db seed
npm run dev
```

### 3.2 Frontend
```bash
cd frontend
npm install
cp .env.example .env
```

Expected `frontend/.env` variables:
```dotenv
VITE_API_BASE_URL=http://localhost:5000/api/v1
```

Start the dev server:
```bash
npm run dev
```

### Local URLs
- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:5000/api/v1`
- Health check: `http://localhost:5000/api/v1/health`

> **Security:** Never commit `.env` files, API keys, or real passwords. Use a separate local database per developer.

---

## 4. Coding Standards

- **Validation:** Validate every request body/query/params using Zod before reaching the controller.
- **Money & Quantities:** Always use `Prisma.Decimal` on the backend; serialize Decimal values consistently as numbers or formatted strings per contract.
- **Transactions:** Wrap multi-step writes (booking + allocations, tool check-in + deposit settlement, payment + allocations, stock-out movement) inside `prisma.$transaction`.
- **RBAC:** Apply auth and role middleware explicitly on routes; never rely on hiding UI buttons.
- **Simulated Mode:** Any mock SMS/WhatsApp/Weather/AI response must carry `isSimulated: true`.

---

## 5. Testing Checklist (Before Merging to `main`)

- [ ] Auth login/refresh/logout & backend RBAC enforcement
- [ ] Farmer registration, phone lookup & district `bigha → acre` conversion
- [ ] Concurrent booking conflict prevention (two parallel requests → one `200/201`, one `409`)
- [ ] Multi-resource bundle check (tractor free, operator on leave → rejected)
- [ ] Fair FCFS queue & audited priority override
- [ ] Weather rescheduling preserving original queue timestamp
- [ ] Job execution: start/end meter, downtime reason/approval, actual area, farmer verification
- [ ] Linked Straw Reaper booking after Combine Harvester job
- [ ] Small-tool checkout, overdue tracking, damage charge & deposit liability settlement
- [ ] Engine-hour preventive maintenance alert & breakdown auto-block
- [ ] Spare parts stock-out rejects negative inventory
- [ ] Dynamic/consolidated invoice generation & duplicate prevention
- [ ] Partial payments, `payment_allocations` & Digital Khata balance accuracy
- [ ] Payroll hours, EMI principal/interest split & subsidy claim status flow
- [ ] Owner dashboard `Today / Week / Season` filter consistency vs. snapshot metrics
- [ ] End-to-end demo flow from Hindi inquiry to post-harvest payment

---

## 6. Recommended Hackathon Demo Walkthrough

1. Receive Hindi booking request (voice/text/call inquiry) and match returning farmer's field.
2. Create Seed Drill booking → atomically allocate Tractor + Seed Drill + Operator.
3. Attempt overlapping booking for the same tractor/time → show `409 Conflict` rejection.
4. Show Hindi booking confirmation message in notification log.
5. Execute job as operator: record engine meters, downtime reason, area, completion photo, and verify.
6. Generate invoice → take partial UPI/cash payment → show remaining balance in Digital Khata.
7. Trigger overdue Battery Sprayer return with tank damage → show deposit liability settlement.
8. Simulate Harvester breakdown → show auto-block, mechanic assignment, low spare part alert & affected booking reschedule prompt.
9. Open Owner Dashboard → show updated revenue, costs, utilization, and village receivables across `Today / Week / Season`.
