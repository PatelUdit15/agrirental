# Kiro Spec — Design: Agri Equipment Rental System

Reference docs:
- [docs/architecture.md](../../../docs/architecture.md)
- [docs/database-design.md](../../../docs/database-design.md)
- [docs/api-contracts.md](../../../docs/api-contracts.md)
- [docs/integration-contracts.md](../../../docs/integration-contracts.md)

## Technical Design Summary

1. **Architecture:** Modular monolith (React + Vite frontend, Node.js + Express backend, PostgreSQL + Prisma multi-file schema).
2. **Request Pipeline:** `Routes → Middleware (Auth/RBAC/Zod) → Controllers → Services → Repositories → Prisma → PostgreSQL`.
3. **Concurrency Strategy:**
   - Enable `btree_gist` extension in PostgreSQL.
   - Add `EXCLUDE USING gist` constraints on `resource_allocations` for both `equipment_id` and `operator_id` where `status = 'ACTIVE'`.
   - Wrap booking confirmation + resource allocation in `prisma.$transaction`.
   - Map PostgreSQL `23P01` (`exclusion_violation`) to HTTP `409 Conflict`.
4. **Financial Accuracy:**
   - Use `DECIMAL(12,2)` for money, `DECIMAL(10,2)`/`(10,3)` for hours/acres/fuel.
   - Keep `deposits` as refundable liabilities separate from `invoices` revenue.
   - Store `expenses` with unique `(sourceType, sourceId)` for idempotent auto-sync from fuel, maintenance, payroll, and loan interest.
5. **Cross-Module Boundaries:**
   - Synchronous calls pass optional Prisma transaction client `tx` via exported module service interfaces (`coreService`, `operationsService`, `assetsService`, `financeService`).
   - Asynchronous side effects (Hindi notifications, alerts, expense sync) use domain events emitted after commit.
6. **External Adapters:**
   - SMS/WhatsApp, Weather, Maps, and AI voice parsing live behind adapter interfaces and explicitly tag dev/mock results with `isSimulated: true`.
