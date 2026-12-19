# Tasks — Rohit: Inventory Manager & Mechanic

- [x] Inspect shared DB (`10.117.13.124/agrirental`) and align with Daksh's schema conventions
- [x] Author role-specific `requirements.md`, `design.md`, and `tasks.md`
- [x] Scaffold `backend/` with Express, Prisma, Zod, JWT, bcrypt, CORS, `.env`, `.env.example`, `.gitignore`
- [x] Write Prisma schema for Rohit's 19 owned models and additive SQL migration
- [x] Apply additive migration safely to PostgreSQL (preserving teammates' tables) and seed baseline fleet + realistic data
- [x] Build backend adapters (farmer, scheduling, operator, notification, audit) and auth/RBAC middleware
- [x] Implement REST APIs for equipment, compatibility, meter history, portable tools, checkout/return/deposits/overdue, fuel logs, preventive maintenance, breakdowns, repair lifecycle, spare parts, stock movements, suppliers, purchase orders, dashboards & reports
- [x] Write & run automated backend acceptance tests (11/11 passing against live PostgreSQL)
- [x] Scaffold `frontend/` with exact Dharti ERP Tailwind tokens, Inter font, and all 24 shared UI components
- [x] Implement all 22 required frontend routes connected to live backend APIs
- [x] Build frontend (`vite build`) cleanly with zero errors
