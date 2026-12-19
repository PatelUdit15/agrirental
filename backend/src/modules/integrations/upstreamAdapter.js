import pg from 'pg';
import { env } from '../../config/env.js';

const { Pool } = pg;

// Separate lightweight read-only inspection pool for cross-module upstream checks.
let inspectionPool;
function getPool() {
  if (!inspectionPool) {
    inspectionPool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 3,
      idleTimeoutMillis: 15000,
    });
  }
  return inspectionPool;
}

const UPSTREAM_TABLE_GROUPS = {
  udit_booking_fleet: ['farmers', 'villages', 'equipment', 'bookings', 'inquiries', 'resource_allocations'],
  ritesh_operator: ['operators', 'jobs', 'job_logs'],
  rohit_assets_maintenance: ['tool_rentals', 'fuel_logs', 'maintenance_records', 'breakdown_reports', 'spare_parts'],
};

async function getExistingTables() {
  try {
    const res = await getPool().query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`
    );
    return new Set(res.rows.map((r) => r.table_name));
  } catch {
    return new Set();
  }
}

async function safeCount(pool, tableName, whereClause = '', params = []) {
  try {
    const sql = whereClause
      ? `SELECT COUNT(*)::int AS cnt FROM "${tableName}" WHERE ${whereClause}`
      : `SELECT COUNT(*)::int AS cnt FROM "${tableName}"`;
    const res = await pool.query(sql, params);
    return res.rows[0]?.cnt ?? 0;
  } catch {
    return null;
  }
}

async function safeSum(pool, tableName, columnName, whereClause = '', params = []) {
  try {
    const sql = whereClause
      ? `SELECT COALESCE(SUM("${columnName}"), 0)::text AS total FROM "${tableName}" WHERE ${whereClause}`
      : `SELECT COALESCE(SUM("${columnName}"), 0)::text AS total FROM "${tableName}"`;
    const res = await pool.query(sql, params);
    return res.rows[0]?.total ?? '0';
  } catch {
    return null;
  }
}

/**
 * Inspects which teammate tables exist in the shared PostgreSQL database.
 * Never fabricates hardcoded operational metrics when an upstream module is absent.
 */
export async function getUpstreamIntegrationStatus() {
  const existing = await getExistingTables();
  const status = {};

  for (const [group, tables] of Object.entries(UPSTREAM_TABLE_GROUPS)) {
    const presentTables = tables.filter((t) => existing.has(t));
    const missingTables = tables.filter((t) => !existing.has(t));
    status[group] = {
      connected: presentTables.length === tables.length,
      partial: presentTables.length > 0 && missingTables.length > 0,
      presentTables,
      missingTables,
    };
  }

  return status;
}

/**
 * Returns live operational snapshot & period metrics from Udit/Ritesh/Rohit tables when present.
 * Missing upstream tables yield `null` with an explicit reason so the UI renders honestly.
 */
export async function getUpstreamDashboardMetrics({ startUtc, endUtc }) {
  const existing = await getExistingTables();
  const pool = getPool();

  const snapshot = {
    availableEquipment: null,
    equipmentUnderMaintenance: null,
    totalEquipment: null,
    overdueToolRentals: null,
    activeBookings: null,
    waitlistedBookings: null,
    completedJobsInPeriod: null,
    totalFuelExpenseUpstream: null,
  };

  if (existing.has('equipment')) {
    // Support standard status naming variants safely via ILIKE
    try {
      const res = await pool.query(
        `SELECT status::text AS status, COUNT(*)::int AS cnt FROM "equipment" GROUP BY status::text`
      );
      let total = 0;
      let available = 0;
      let maintenance = 0;
      for (const row of res.rows) {
        total += row.cnt;
        const s = String(row.status || '').toUpperCase();
        if (s === 'AVAILABLE') available += row.cnt;
        if (s.includes('MAINTENANCE') || s.includes('BREAKDOWN') || s.includes('REPAIR')) maintenance += row.cnt;
      }
      snapshot.totalEquipment = total;
      snapshot.availableEquipment = available;
      snapshot.equipmentUnderMaintenance = maintenance;
    } catch {
      // Schema shape mismatch — leave null honestly
    }
  }

  if (existing.has('bookings')) {
    snapshot.activeBookings = await safeCount(
      pool,
      'bookings',
      `status::text IN ('CONFIRMED', 'ALLOCATED', 'IN_PROGRESS', 'ACTIVE')`
    );
    snapshot.waitlistedBookings = await safeCount(
      pool,
      'bookings',
      `status::text IN ('WAITLISTED', 'WAITING', 'WAITLIST')`
    );
  }

  if (existing.has('jobs')) {
    const countWithDate = await safeCount(
      pool,
      'jobs',
      `status::text IN ('COMPLETED', 'VERIFIED') AND "updatedAt" >= $1 AND "updatedAt" < $2`,
      [startUtc, endUtc]
    );
    snapshot.completedJobsInPeriod =
      countWithDate !== null
        ? countWithDate
        : await safeCount(
            pool,
            'jobs',
            `status::text IN ('COMPLETED', 'VERIFIED') AND "updated_at" >= $1 AND "updated_at" < $2`,
            [startUtc, endUtc]
          );
  }

  if (existing.has('tool_rentals')) {
    const overdue = await safeCount(
      pool,
      'tool_rentals',
      `status::text IN ('OVERDUE') OR (status::text IN ('RENTED', 'CHECKED_OUT') AND "expectedReturnDate" < NOW())`
    );
    snapshot.overdueToolRentals =
      overdue !== null
        ? overdue
        : await safeCount(
            pool,
            'tool_rentals',
            `status::text IN ('OVERDUE') OR (status::text IN ('RENTED', 'CHECKED_OUT') AND "expected_return_date" < NOW())`
          );
  }

  if (existing.has('fuel_logs')) {
    snapshot.totalFuelExpenseUpstream = await safeSum(
      pool,
      'fuel_logs',
      'total_cost',
      `"created_at" >= $1 AND "created_at" < $2`,
      [startUtc, endUtc]
    );
  }

  return {
    integrationStatus: await getUpstreamIntegrationStatus(),
    metrics: snapshot,
  };
}

export async function closeInspectionPool() {
  if (inspectionPool) {
    await inspectionPool.end().catch(() => {});
    inspectionPool = undefined;
  }
}
