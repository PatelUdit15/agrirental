import pg from 'pg';
import { env } from '../../config/env.js';

const { Pool } = pg;

let inspectionPool;
function getPool() {
  if (!inspectionPool) {
    inspectionPool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 5,
      idleTimeoutMillis: 15000,
    });
  }
  return inspectionPool;
}

const UPSTREAM_TABLE_GROUPS = {
  udit_booking_fleet: ['farmers', 'villages', 'equipment', 'bookings', 'inquiries', 'resource_allocations'],
  ritesh_operator: ['operators', 'jobs', 'job_verifications', 'approved_work_hours'],
  rohit_assets_maintenance: ['tool_rentals', 'deposits', 'fuel_logs', 'maintenance_records', 'breakdown_reports', 'spare_parts'],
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

async function safeQuery(sql, params = []) {
  try {
    const res = await getPool().query(sql, params);
    return res.rows;
  } catch (err) {
    console.warn('Upstream read query skipped:', err.message);
    return null;
  }
}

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
 * Queries real live columns from Udit, Ritesh, and Rohit tables in the shared PostgreSQL DB.
 */
export async function getUpstreamDashboardMetrics({ startUtc, endUtc }) {
  const existing = await getExistingTables();

  const snapshot = {
    totalFarmers: null,
    activeBookings: null,
    completedBookings: null,
    waitlistedBookings: null,
    totalEquipment: null,
    availableEquipment: null,
    equipmentInUse: null,
    idleEquipment: null,
    equipmentUnderMaintenance: null,
    brokenEquipment: null,
    overdueToolRentals: null,
    availableOperators: null,
    totalOperators: null,
    activeFieldJobs: null,
    completedJobsInPeriod: null,
    criticalSparePartsAlerts: null,
  };

  // Udit: farmers
  if (existing.has('farmers')) {
    const r = await safeQuery(`SELECT COUNT(*)::int AS cnt FROM "farmers" WHERE is_active = true`);
    if (r) snapshot.totalFarmers = r[0].cnt;
  }

  // Udit: bookings
  if (existing.has('bookings')) {
    const r = await safeQuery(`SELECT status::text AS s, COUNT(*)::int AS cnt FROM "bookings" GROUP BY status::text`);
    if (r) {
      let active = 0;
      let completed = 0;
      let waitlisted = 0;
      for (const row of r) {
        const s = String(row.s).toUpperCase();
        if (['CONFIRMED', 'ALLOCATED', 'IN_PROGRESS', 'ACTIVE', 'ASSIGNED'].includes(s)) active += row.cnt;
        else if (s === 'COMPLETED') completed += row.cnt;
        else if (s.includes('WAIT')) waitlisted += row.cnt;
      }
      snapshot.activeBookings = active;
      snapshot.completedBookings = completed;
      snapshot.waitlistedBookings = waitlisted;
    }
  }

  // Rohit/Udit: equipment (uses `condition` enum: ACTIVE, BREAKDOWN, UNDER_MAINTENANCE, etc.)
  if (existing.has('equipment')) {
    const eqRows = await safeQuery(`
      SELECT e.id, e."condition"::text AS condition, e."isActive",
             EXISTS (
               SELECT 1 FROM "breakdown_reports" b
               WHERE b."equipmentId" = e.id AND b."resolvedAt" IS NULL
             ) AS has_open_breakdown,
             EXISTS (
               SELECT 1 FROM "maintenance_records" m
               WHERE m."equipmentId" = e.id AND m.status::text IN ('IN_PROGRESS', 'SCHEDULED')
             ) AS in_maintenance,
             EXISTS (
               SELECT 1 FROM "tool_rentals" t
               WHERE t."equipmentId" = e.id AND t.status::text IN ('CHECKED_OUT', 'RENTED', 'OVERDUE')
             ) AS is_rented_out
      FROM "equipment" e
      WHERE e."isActive" = true
    `);
    if (eqRows) {
      let broken = 0;
      let maint = 0;
      let inUse = 0;
      let available = 0;
      for (const eq of eqRows) {
        const cond = String(eq.condition || '').toUpperCase();
        if (cond === 'BREAKDOWN' || eq.has_open_breakdown) broken += 1;
        else if (cond.includes('MAINTENANCE') || cond.includes('REPAIR') || eq.in_maintenance) maint += 1;
        else if (eq.is_rented_out) inUse += 1;
        else available += 1;
      }
      snapshot.totalEquipment = eqRows.length;
      snapshot.brokenEquipment = broken;
      snapshot.equipmentUnderMaintenance = maint;
      snapshot.equipmentInUse = inUse;
      snapshot.availableEquipment = available;
      snapshot.idleEquipment = available; // Idle = available and not actively allocated/rented
    }
  }

  // Ritesh: operators
  if (existing.has('operators')) {
    const opRows = await safeQuery(`
      SELECT o.id, o.is_active,
             EXISTS (
               SELECT 1 FROM "operator_leaves" l
               WHERE l.operator_id = o.id AND l.status::text = 'APPROVED'
                 AND l.start_time <= NOW() AND l.end_time >= NOW()
             ) AS on_leave
      FROM "operators" o
      WHERE o.is_active = true
    `);
    if (opRows) {
      snapshot.totalOperators = opRows.length;
      snapshot.availableOperators = opRows.filter((o) => !o.on_leave).length;
    } else {
      const r = await safeQuery(`SELECT COUNT(*)::int AS cnt FROM "operators" WHERE is_active = true`);
      if (r) {
        snapshot.totalOperators = r[0].cnt;
        snapshot.availableOperators = r[0].cnt;
      }
    }
  }

  // Ritesh: jobs
  if (existing.has('jobs')) {
    const activeR = await safeQuery(
      `SELECT COUNT(*)::int AS cnt FROM "jobs" WHERE status::text IN ('ASSIGNED','DISPATCHED','ARRIVED','IN_PROGRESS','PAUSED')`
    );
    if (activeR) snapshot.activeFieldJobs = activeR[0].cnt;

    const compR = await safeQuery(
      `SELECT COUNT(*)::int AS cnt FROM "jobs" WHERE status::text IN ('COMPLETED','VERIFIED') AND COALESCE("completedAt", "updatedAt") >= $1 AND COALESCE("completedAt", "updatedAt") < $2`,
      [startUtc, endUtc]
    );
    if (compR) snapshot.completedJobsInPeriod = compR[0].cnt;
  }

  // Rohit: overdue tool rentals
  if (existing.has('tool_rentals')) {
    const r = await safeQuery(
      `SELECT COUNT(*)::int AS cnt FROM "tool_rentals" WHERE status::text = 'OVERDUE' OR (status::text IN ('CHECKED_OUT','RENTED') AND "expectedReturnAt" < NOW())`
    );
    if (r) snapshot.overdueToolRentals = r[0].cnt;
  }

  // Rohit: critical spare parts alerts (currentStock <= minStock)
  if (existing.has('spare_parts')) {
    const r = await safeQuery(
      `SELECT COUNT(*)::int AS cnt FROM "spare_parts" WHERE "isActive" = true AND "currentStock" <= "minStock"`
    );
    if (r) snapshot.criticalSparePartsAlerts = r[0].cnt;
  }

  return {
    integrationStatus: await getUpstreamIntegrationStatus(),
    metrics: snapshot,
  };
}

/**
 * Fetches verified completed jobs from Ritesh's `jobs` + `job_verifications` + `approved_work_hours`.
 */
export async function listUpstreamBillableJobs() {
  const rows = await safeQuery(`
    SELECT
      j.id AS "jobId",
      j."jobNumber",
      j."bookingId",
      j."bookingRef",
      j."farmerId",
      j."farmerNameSnapshot",
      j."farmerPhoneSnapshot",
      j."villageId",
      j."villageNameSnapshot",
      j."rentalServiceCode",
      j."rentalServiceName",
      j."billingUnit"::text AS "billingUnit",
      j."appliedRateSnapshot"::text AS "appliedRateSnapshot",
      j."operatorId",
      j."operatorNameSnapshot",
      j."completedAt",
      j.status::text AS "jobStatus",
      v.status::text AS "verificationStatus",
      v."actualAreaAcres"::text AS "actualAreaAcres",
      v."approvedBillableHours"::text AS "verifiedBillableHours",
      v."expectedChargeAmount"::text AS "expectedChargeAmount",
      v."verifiedAt",
      v."verificationCode",
      awh."approvedPayableHours"::text AS "approvedPayableHours",
      awh."engineHours"::text AS "engineHours",
      awh."approvedBillableHours"::text AS "awhBillableHours"
    FROM "jobs" j
    LEFT JOIN "job_verifications" v ON v."jobId" = j.id
    LEFT JOIN "approved_work_hours" awh ON awh."jobId" = j.id
    ORDER BY j."updatedAt" DESC
    LIMIT 100
  `);
  return rows || [];
}

/**
 * Fetches Ritesh's approved payable hours (never returns raw engine hours as payable!).
 */
export async function listUpstreamApprovedHours() {
  const rows = await safeQuery(`
    SELECT
      awh.id,
      awh."jobId",
      j."jobNumber",
      awh."operatorId",
      awh."operatorNameSnapshot",
      awh."engineHours"::text AS "engineHours",
      awh."approvedBillableHours"::text AS "approvedBillableHours",
      awh."approvedPayableHours"::text AS "approvedPayableHours",
      awh."approvalStatus"::text AS "approvalStatus",
      awh."approvedAt"
    FROM "approved_work_hours" awh
    LEFT JOIN "jobs" j ON j.id = awh."jobId"
    WHERE awh."approvalStatus"::text = 'APPROVED'
    ORDER BY awh."approvedAt" DESC NULLS LAST
    LIMIT 200
  `);
  return rows || [];
}

/**
 * Fetches Rohit's fuel logs for idempotent ingestion into Expenses.
 */
export async function listUpstreamFuelLogs() {
  const rows = await safeQuery(`
    SELECT
      f.id,
      f."fuelLogCode",
      f."equipmentId",
      e."equipmentCode",
      e.name AS "equipmentName",
      f."jobId",
      f."operatorId",
      f."operatorName",
      f.litres::text AS litres,
      f."unitPrice"::text AS "unitPrice",
      f."totalCost"::text AS "totalCost",
      f."filledAt",
      f."receiptReference",
      f.status::text AS status,
      f.notes
    FROM "fuel_logs" f
    LEFT JOIN "equipment" e ON e.id = f."equipmentId"
    ORDER BY f."filledAt" DESC
    LIMIT 100
  `);
  return rows || [];
}

/**
 * Fetches Rohit's maintenance records for idempotent ingestion into Expenses.
 */
export async function listUpstreamMaintenanceRecords() {
  const rows = await safeQuery(`
    SELECT
      m.id,
      m."maintenanceCode",
      m."equipmentId",
      e."equipmentCode",
      e.name AS "equipmentName",
      m."maintenanceType"::text AS "maintenanceType",
      m.status::text AS status,
      m."labourCost"::text AS "labourCost",
      m."partsCost"::text AS "partsCost",
      m."totalCost"::text AS "totalCost",
      m."workPerformed",
      m."completedAt",
      m."scheduledStart"
    FROM "maintenance_records" m
    LEFT JOIN "equipment" e ON e.id = m."equipmentId"
    ORDER BY COALESCE(m."completedAt", m."scheduledStart") DESC NULLS LAST
    LIMIT 100
  `);
  return rows || [];
}

/**
 * Fetches Rohit's tool rentals + deposits.
 */
export async function listUpstreamToolRentals() {
  const rows = await safeQuery(`
    SELECT
      t.id,
      t."rentalCode",
      t."equipmentId",
      e."equipmentCode",
      e.name AS "equipmentName",
      t."farmerId",
      t."farmerNameSnapshot",
      t."farmerPhoneSnapshot",
      t."farmerVillageSnapshot",
      t."checkedOutAt",
      t."expectedReturnAt",
      t."actualReturnAt",
      t."plannedDays",
      t."lateDays",
      t."dailyRateSnapshot"::text AS "dailyRateSnapshot",
      t."lateDailyRateSnapshot"::text AS "lateDailyRateSnapshot",
      t."securityDepositAmount"::text AS "securityDepositAmount",
      t."plannedRentalCharge"::text AS "plannedRentalCharge",
      t."lateRentalCharge"::text AS "lateRentalCharge",
      t."approvedDamageCharge"::text AS "approvedDamageCharge",
      t."totalPayableCharge"::text AS "totalPayableCharge",
      t."depositDeduction"::text AS "depositDeduction",
      t."depositRefund"::text AS "depositRefund",
      t."remainingDamageDue"::text AS "remainingDamageDue",
      t.status::text AS status,
      d.id AS "depositId",
      d."depositCode",
      d."amountCollected"::text AS "depositAmountCollected",
      d."balanceHeld"::text AS "depositBalanceHeld",
      d.status::text AS "depositStatus"
    FROM "tool_rentals" t
    LEFT JOIN "equipment" e ON e.id = t."equipmentId"
    LEFT JOIN "deposits" d ON d."toolRentalId" = t.id
    ORDER BY t."checkedOutAt" DESC
    LIMIT 100
  `);
  return rows || [];
}

/**
 * Fetches real equipment catalog from Rohit/Udit's `equipment` table for profitability/utilization reports.
 */
export async function listUpstreamEquipmentCatalog() {
  const rows = await safeQuery(`
    SELECT
      e.id,
      e."equipmentCode",
      e.name,
      e.category::text AS category,
      e.condition::text AS condition,
      e."currentEngineHours"::text AS "currentEngineHours",
      e."lastServiceEngineHours"::text AS "lastServiceEngineHours",
      e."maintenanceIntervalHours"::text AS "maintenanceIntervalHours",
      e."isActive"
    FROM "equipment" e
    ORDER BY e."equipmentCode" ASC
  `);
  return rows || [];
}

/**
 * Enriches farmer contacts from Udit's `farmers` + `villages` tables (by UUID or code).
 */
export async function getUpstreamFarmerDirectory() {
  const rows = await safeQuery(`
    SELECT f.id, f.code, f.full_name AS "fullName", f.phone, v.name AS "villageName"
    FROM "farmers" f
    LEFT JOIN "villages" v ON v.id = f.village_id
  `);
  const byKey = new Map();
  for (const r of rows || []) {
    byKey.set(r.id, r);
    if (r.code) byKey.set(r.code, r);
  }
  return byKey;
}

/**
 * Fetches job-level engine hours & billable hours from Ritesh's `approved_work_hours` grouped by equipment if available.
 */
export async function getUpstreamEquipmentHoursSummary({ startUtc, endUtc }) {
  const rows = await safeQuery(
    `
    SELECT
      e."equipmentCode",
      COALESCE(SUM(awh."engineHours"), 0)::text AS "engineHours",
      COALESCE(SUM(awh."approvedBillableHours"), 0)::text AS "billableHours"
    FROM "approved_work_hours" awh
    LEFT JOIN "job_resources" jr ON jr."jobId" = awh."jobId"
    LEFT JOIN "equipment" e ON e.id::text = jr."equipmentId"
    WHERE COALESCE(awh."approvedAt", awh."createdAt") >= $1
      AND COALESCE(awh."approvedAt", awh."createdAt") < $2
      AND e."equipmentCode" IS NOT NULL
    GROUP BY e."equipmentCode"
    `,
    [startUtc, endUtc]
  );
  return rows || [];
}

export async function closeInspectionPool() {
  if (inspectionPool) {
    await inspectionPool.end().catch(() => {});
    inspectionPool = undefined;
  }
}
