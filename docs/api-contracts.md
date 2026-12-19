# API Contracts — Agri Equipment Rental Management System

**Base URL:** `/api/v1`  
**Format:** JSON (`application/json`)  
**Auth:** Bearer JWT (`Authorization: Bearer <accessToken>`) on all endpoints except `/health` and `/auth/*` login/refresh.

---

## 1. Standard Conventions

### Success Response
```json
{
  "success": true,
  "data": {},
  "meta": {
    "page": 1,
    "limit": 20,
    "total": 120
  }
}
```
(`meta` is included on paginated list endpoints.)

### Error Response
```json
{
  "success": false,
  "error": {
    "code": "RESOURCE_CONFLICT",
    "message": "Tractor TR-001 is already allocated from 08:00 to 11:00.",
    "details": []
  }
}
```

### Standard Status & Error Codes
| HTTP | Code | Usage |
|---:|---|---|
| `200` | — | Successful read / update / action |
| `201` | — | Resource created |
| `400` | `VALIDATION_ERROR` | Zod schema validation failed |
| `401` | `UNAUTHORIZED` | Missing, expired, or invalid JWT |
| `403` | `FORBIDDEN` | Valid user lacks required role/permission |
| `404` | `NOT_FOUND` | Entity not found |
| `409` | `RESOURCE_CONFLICT` | Overlapping allocation, duplicate invoice/payment, insufficient stock |
| `422` | `BUSINESS_RULE_VIOLATION` | Invalid state transition (e.g., completing unstarted job, negative meter delta) |
| `429` | `RATE_LIMITED` | Too many requests |

### Pagination & Period Filters
- List queries accept `?page=1&limit=20&search=&sortBy=&sortOrder=desc`.
- Dashboard/report queries accept `?period=today|week|season` or explicit `?from=YYYY-MM-DD&to=YYYY-MM-DD`.

---

## 2. Health Check
- `GET /health` — Public health check (`{ status: "ok", db: "connected" }`).

---

## 3. Core Management Endpoints (Dev 1)

| Group | Endpoints |
|---|---|
| **Auth** | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me` |
| **Users** | `GET /users`, `POST /users`, `GET /users/:id`, `PATCH /users/:id`, `PATCH /users/:id/status` |
| **Villages** | `GET /villages`, `POST /villages`, `PATCH /villages/:id`, `GET /villages/distances`, `PUT /villages/distances` |
| **Unit Conversions** | `GET /unit-conversions`, `POST /unit-conversions`, `PATCH /unit-conversions/:id` |
| **Farmers** | `GET /farmers`, `POST /farmers`, `GET /farmers/:id`, `PATCH /farmers/:id`, `GET /farmers/by-phone/:phone`, `GET /farmers/:id/history` |
| **Fields** | `GET /fields`, `POST /fields`, `GET /fields/:id`, `PATCH /fields/:id` (auto-computes `areaInAcres` from active district factor) |
| **Farmer Groups** | `GET /farmer-groups`, `POST /farmer-groups`, `GET /farmer-groups/:id`, `POST /farmer-groups/:id/members`, `DELETE /farmer-groups/:id/members/:farmerId`, `GET /farmer-groups/:id/rates`, `POST /farmer-groups/:id/rates` |
| **Equipment** | `GET /equipment-types`, `POST /equipment-types`, `GET /equipment`, `POST /equipment`, `GET /equipment/:id`, `PATCH /equipment/:id`, `PATCH /equipment/:id/status` |
| **Rental Services** | `GET /rental-services`, `POST /rental-services`, `GET /rental-services/:id`, `PATCH /rental-services/:id` |
| **Notifications** | `GET /notifications`, `POST /notifications/send` (internal/admin; tags `isSimulated`) |
| **Audit Logs** | `GET /audit-logs` (Owner/Admin only) |

---

## 4. Rental Operations Endpoints (Dev 2)

| Group | Endpoints |
|---|---|
| **Inquiries** | `GET /inquiries`, `POST /inquiries`, `GET /inquiries/:id`, `PATCH /inquiries/:id`, `POST /inquiries/:id/convert` |
| **Bookings** | `GET /bookings`, `POST /bookings`, `POST /bookings/group` (bulk request generating per-farmer bookings), `GET /bookings/:id`, `PATCH /bookings/:id`, `POST /bookings/:id/confirm`, `POST /bookings/:id/cancel` |
| **Scheduling & Queue** | `GET /scheduling/availability` (`?serviceId=&start=&end=&villageId=`), `GET /scheduling/calendar` (`?date=&range=day|week`), `GET /scheduling/queue`, `POST /scheduling/queue/:bookingId/override-priority` (requires `reason`), `POST /scheduling/weather-events`, `POST /scheduling/weather-events/:id/reschedule` |
| **Operators** | `GET /operators`, `POST /operators`, `GET /operators/:id`, `PATCH /operators/:id`, `GET /operators/:id/schedule`, `GET /operators/leaves`, `POST /operators/:id/leaves`, `PATCH /operators/leaves/:leaveId` (approve/reject) |
| **Jobs** | `GET /jobs`, `GET /jobs/:id`, `POST /jobs/:id/dispatch`, `POST /jobs/:id/arrive`, `POST /jobs/:id/start` (`startEngineMeter`), `POST /jobs/:id/complete` (`endEngineMeter`, `actualAreaAcres`, `nonBillableDowntimeHours`, `downtimeReason`, `completionPhotoUrl`), `POST /jobs/:id/approve-downtime`, `POST /jobs/:id/verify` (farmer verification), `POST /jobs/:id/link-straw-reaper` |

### Key Example: Atomic Booking Confirmation (`POST /bookings/:id/confirm`)
Request:
```json
{
  "equipmentIds": ["eq-tr-001", "eq-sd-001"],
  "operatorId": "op-001",
  "startTime": "2026-06-15T02:30:00.000Z",
  "endTime": "2026-06-15T05:30:00.000Z",
  "travelBufferMinutes": 45
}
```
Response `409 Conflict` if any resource overlaps or is unavailable:
```json
{
  "success": false,
  "error": {
    "code": "RESOURCE_CONFLICT",
    "message": "Operator OP-001 is on approved leave during the requested window."
  }
}
```

---

## 5. Asset Management Endpoints (Dev 3)

| Group | Endpoints |
|---|---|
| **Small Tool Rentals** | `GET /tool-rentals`, `GET /tool-rentals/overdue`, `POST /tool-rentals/checkout`, `GET /tool-rentals/:id`, `POST /tool-rentals/:id/checkin` (computes late days, damage, deposit settlement) |
| **Deposits** | `GET /deposits`, `GET /deposits/:id`, `POST /deposits/:id/settle` |
| **Fuel Logs** | `GET /fuel-logs`, `POST /fuel-logs`, `GET /fuel-logs/:id`, `GET /fuel-logs/summary` (`?equipmentId=&from=&to=`) |
| **Maintenance** | `GET /maintenance`, `GET /maintenance/due`, `POST /maintenance`, `PATCH /maintenance/:id`, `POST /maintenance/:id/complete` |
| **Breakdowns** | `GET /breakdowns`, `POST /breakdowns` (auto-marks machine `BREAKDOWN` & flags affected bookings), `GET /breakdowns/:id`, `PATCH /breakdowns/:id`, `POST /breakdowns/:id/resolve` |
| **Spare Parts & Suppliers** | `GET /suppliers`, `POST /suppliers`, `PATCH /suppliers/:id`, `GET /spare-parts`, `GET /spare-parts/alerts`, `POST /spare-parts`, `PATCH /spare-parts/:id`, `GET /stock-movements`, `POST /stock-movements` (`IN` / `OUT` / `ADJUSTMENT`) |

---

## 6. Finance & Analytics Endpoints (Dev 4)

| Group | Endpoints |
|---|---|
| **Invoices** | `GET /invoices`, `POST /invoices/generate-from-jobs` (single or consolidated), `GET /invoices/:id`, `PATCH /invoices/:id/void` |
| **Payments & Khata** | `GET /payments`, `POST /payments` (with optional `allocations[]`), `GET /payments/:id`, `GET /farmers/:farmerId/khata` (running debit/credit ledger + balance) |
| **Expenses** | `GET /expenses`, `POST /expenses`, `GET /expenses/:id` |
| **Payroll** | `GET /payroll`, `POST /payroll/generate`, `PATCH /payroll/:id/approve`, `POST /payroll/:id/pay` |
| **Loans & EMI** | `GET /loans`, `POST /loans`, `GET /loans/:id`, `POST /loans/:id/emi-payments` (`principalAmount` + `interestAmount`) |
| **Subsidies** | `GET /subsidies`, `POST /subsidies`, `GET /subsidies/:id`, `PATCH /subsidies/:id/status` |
| **Dashboard & Reports** | `GET /dashboard/summary` (`?period=today|week|season`), `GET /dashboard/fleet-snapshot`, `GET /dashboard/alerts`, `GET /reports/machine-profitability`, `GET /reports/machine-utilization`, `GET /reports/village-receivables` |

---

## 7. Security & Access Matrix (Summary)

| Domain | Owner | Booking Mgr | Fleet Mgr | Operator | Mechanic | Store Mgr | Finance |
|---|---|---|---|---|---|---|---|
| Core Masters / Users | Full | Read + Farmers/Groups | Read | Read assigned | Read | Read | Read |
| Inquiries / Bookings | Full | Full | Full | Read assigned | — | — | Read |
| Scheduling / Queue | Full | Read + Request | Full | Read own | Read | — | Read |
| Field Jobs | Full | Read | Full | Execute assigned | — | — | Read |
| Small Tools & Deposits | Full | Read | — | — | — | Full | Read / Audit |
| Fuel Logs | Full | — | Read | Create own | Read | Read | Read |
| Maintenance & Breakdowns | Full | Read | Read / Flag | Report breakdown | Full | Read | Read |
| Spare Parts | Full | — | — | — | Request/Consume | Full | Read |
| Billing / Khata / Loans / Payroll | Full | Read dues | — | Read own payroll | — | — | Full |
| Owner Dashboard / Audit | Full | Limited | Fleet view | Own jobs | Maintenance view | Tool alerts | Finance view |
