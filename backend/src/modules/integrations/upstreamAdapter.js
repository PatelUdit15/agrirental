import pg from 'pg';
import { env } from '../../config/env.js';
import { AppError } from '../../shared/AppError.js';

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

function clampLimit(limit, fallback = 500, max = 2000) {
  const n = Number.parseInt(limit, 10);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, n);
}

function buildIntegrationStatusFromSet(existing) {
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

export async function getUpstreamIntegrationStatus() {
  const existing = await getExistingTables();
  return buildIntegrationStatusFromSet(existing);
}

/**
 * Queries real live columns from Udit, Ritesh, and Rohit tables in the shared PostgreSQL DB.
 */
export async function getUpstreamDashboardMetrics({ startUtc, endUtc }) {
  const existing = await getExistingTables();

  const snapshot = {
    totalFarmers: null,
    totalVillages: null,
    totalFarmerGroups: null,
    totalInquiries: null,
    pendingInquiries: null,
    activeBookings: null,
    confirmedBookings: null,
    completedBookings: null,
    cancelledBookings: null,
    waitlistedBookings: null,
    totalEquipment: null,
    availableEquipment: null,
    reservedEquipment: null,
    equipmentInUse: null,
    idleEquipment: null,
    equipmentUnderMaintenance: null,
    brokenEquipment: null,
    overdueMaintenance: null,
    activeToolRentals: null,
    overdueToolRentals: null,
    availableOperators: null,
    unavailableOperators: null,
    totalOperators: null,
    activeFieldJobs: null,
    interruptedJobs: null,
    completedJobsInPeriod: null,
    criticalSparePartsAlerts: null,
  };

  // Udit: farmers, villages, farmer_groups, inquiries
  if (existing.has('farmers')) {
    const r = await safeQuery(`SELECT COUNT(*)::int AS cnt FROM "farmers" WHERE is_active = true`);
    if (r) snapshot.totalFarmers = r[0].cnt;
  }
  if (existing.has('villages')) {
    const r = await safeQuery(`SELECT COUNT(*)::int AS cnt FROM "villages" WHERE is_active = true`);
    if (r) snapshot.totalVillages = r[0].cnt;
  }
  if (existing.has('farmer_groups')) {
    const r = await safeQuery(`SELECT COUNT(*)::int AS cnt FROM "farmer_groups" WHERE is_active = true`);
    if (r) snapshot.totalFarmerGroups = r[0].cnt;
  }
  if (existing.has('inquiries')) {
    const r = await safeQuery(`SELECT status::text AS s, COUNT(*)::int AS cnt FROM "inquiries" GROUP BY status::text`);
    if (r) {
      let total = 0;
      let pending = 0;
      for (const row of r) {
        total += row.cnt;
        const s = String(row.s).toUpperCase();
        if (['NEW', 'OPEN', 'PENDING', 'FOLLOW_UP', 'PENDING_VERIFICATION'].includes(s)) pending += row.cnt;
      }
      snapshot.totalInquiries = total;
      snapshot.pendingInquiries = pending;
    }
  }

  // Udit: bookings
  if (existing.has('bookings')) {
    const r = await safeQuery(`SELECT status::text AS s, COUNT(*)::int AS cnt FROM "bookings" GROUP BY status::text`);
    if (r) {
      let active = 0;
      let confirmed = 0;
      let completed = 0;
      let cancelled = 0;
      let waitlisted = 0;
      for (const row of r) {
        const s = String(row.s).toUpperCase();
        if (s === 'CONFIRMED') { confirmed += row.cnt; active += row.cnt; }
        else if (['ALLOCATED', 'IN_PROGRESS', 'ACTIVE', 'ASSIGNED'].includes(s)) active += row.cnt;
        else if (s === 'COMPLETED') completed += row.cnt;
        else if (s === 'CANCELLED') cancelled += row.cnt;
        else if (s.includes('WAIT')) waitlisted += row.cnt;
      }
      snapshot.activeBookings = active;
      snapshot.confirmedBookings = confirmed;
      snapshot.completedBookings = completed;
      snapshot.cancelledBookings = cancelled;
      snapshot.waitlistedBookings = waitlisted;
    }
  }

  // Rohit: overdue maintenance schedules (check status AND live engine-hour threshold)
  if (existing.has('maintenance_schedules')) {
    const r = existing.has('equipment')
      ? await safeQuery(
          `SELECT COUNT(*)::int AS cnt
           FROM "maintenance_schedules" ms
           JOIN "equipment" e ON e.id = ms."equipmentId"
           WHERE ms."isActive" = true
             AND (ms.status::text = 'OVERDUE' OR ms."nextDueHours" <= e."currentEngineHours")`
        )
      : await safeQuery(
          `SELECT COUNT(*)::int AS cnt FROM "maintenance_schedules" WHERE "isActive" = true AND status::text = 'OVERDUE'`
        );
    if (r) snapshot.overdueMaintenance = r[0].cnt;
  }

  // Rohit/Udit: equipment (uses `condition` enum: ACTIVE, BREAKDOWN, UNDER_MAINTENANCE, RETIRED)
  if (existing.has('equipment')) {
    const activeJobClause =
      existing.has('jobs') && existing.has('job_resources')
        ? `EXISTS (
             SELECT 1 FROM "job_resources" jr
             JOIN "jobs" j ON j.id = jr."jobId"
             WHERE j.status::text IN ('IN_PROGRESS', 'DISPATCHED', 'ARRIVED', 'PAUSED')
               AND (jr."equipmentId" = e.id::text OR jr."equipmentId" = e."equipmentCode" OR jr."equipmentCodeSnapshot" = e."equipmentCode")
           )`
        : 'false';
    const eqRows = await safeQuery(`
      SELECT e.id, e."condition"::text AS condition, e."isActive",
             EXISTS (
               SELECT 1 FROM "breakdown_reports" b
               WHERE b."equipmentId" = e.id AND b."resolvedAt" IS NULL
             ) AS has_open_breakdown,
             EXISTS (
               SELECT 1 FROM "maintenance_records" m
               WHERE m."equipmentId" = e.id
                 AND (
                   m.status::text = 'IN_PROGRESS'
                   OR (
                     m.status::text = 'SCHEDULED'
                     AND m."scheduledStart" IS NOT NULL
                     AND m."scheduledStart" <= NOW()
                     AND (m."scheduledEnd" IS NULL OR m."scheduledEnd" >= NOW())
                   )
                 )
             ) AS in_maintenance,
             EXISTS (
               SELECT 1 FROM "tool_rentals" t
               WHERE t."equipmentId" = e.id AND t.status::text IN ('CHECKED_OUT', 'RENTED', 'OVERDUE')
             ) AS is_rented_out,
             ${activeJobClause} AS on_active_job
      FROM "equipment" e
      WHERE e."isActive" = true AND e."condition"::text != 'RETIRED'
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
        else if (eq.is_rented_out || eq.on_active_job) inUse += 1;
        else available += 1;
      }
      snapshot.totalEquipment = eqRows.length;
      snapshot.brokenEquipment = broken;
      snapshot.equipmentUnderMaintenance = maint;
      snapshot.equipmentInUse = inUse;
      snapshot.availableEquipment = available;
      snapshot.idleEquipment = available; // Idle = available and not actively allocated/rented/on job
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
      snapshot.unavailableOperators = opRows.filter((o) => o.on_leave).length;
    } else {
      const r = await safeQuery(`SELECT COUNT(*)::int AS cnt FROM "operators" WHERE is_active = true`);
      if (r) {
        snapshot.totalOperators = r[0].cnt;
        snapshot.availableOperators = r[0].cnt;
        snapshot.unavailableOperators = 0;
      }
    }
  }

  // Ritesh: jobs
  if (existing.has('jobs')) {
    const activeR = await safeQuery(
      `SELECT COUNT(*)::int AS cnt FROM "jobs" WHERE status::text IN ('ASSIGNED','DISPATCHED','ARRIVED','IN_PROGRESS','PAUSED')`
    );
    if (activeR) snapshot.activeFieldJobs = activeR[0].cnt;

    const intR = await safeQuery(`SELECT COUNT(*)::int AS cnt FROM "jobs" WHERE status::text = 'INTERRUPTED'`);
    if (intR) snapshot.interruptedJobs = intR[0].cnt;

    const compR = await safeQuery(
      `SELECT COUNT(*)::int AS cnt FROM "jobs" WHERE status::text IN ('COMPLETED','VERIFIED') AND COALESCE("completedAt", "updatedAt") >= $1 AND COALESCE("completedAt", "updatedAt") < $2`,
      [startUtc, endUtc]
    );
    if (compR) snapshot.completedJobsInPeriod = compR[0].cnt;
  }

  // Rohit: active & overdue tool rentals
  if (existing.has('tool_rentals')) {
    const ar = await safeQuery(
      `SELECT COUNT(*)::int AS cnt FROM "tool_rentals" WHERE status::text IN ('CHECKED_OUT','RENTED','OVERDUE')`
    );
    if (ar) snapshot.activeToolRentals = ar[0].cnt;
    const r = await safeQuery(
      `SELECT COUNT(*)::int AS cnt FROM "tool_rentals" WHERE status::text = 'OVERDUE' OR (status::text IN ('CHECKED_OUT','RENTED') AND "expectedReturnAt" < NOW())`
    );
    if (r) snapshot.overdueToolRentals = r[0].cnt;
  }

  // Udit: reserved equipment count from resource_allocations (keep null on query failure)
  if (existing.has('resource_allocations')) {
    const r = await safeQuery(
      `SELECT COUNT(DISTINCT resource_id)::int AS cnt FROM "resource_allocations" WHERE status::text IN ('RESERVED','CONFIRMED') AND resource_type::text != 'OPERATOR'`
    );
    if (r) snapshot.reservedEquipment = r[0].cnt;
  }

  // Rohit: critical spare parts alerts (currentStock <= minStock)
  if (existing.has('spare_parts')) {
    const r = await safeQuery(
      `SELECT COUNT(*)::int AS cnt FROM "spare_parts" WHERE "isActive" = true AND "currentStock" <= "minStock"`
    );
    if (r) snapshot.criticalSparePartsAlerts = r[0].cnt;
  }

  return {
    integrationStatus: buildIntegrationStatusFromSet(existing),
    metrics: snapshot,
  };
}

/**
 * Fetches verified completed jobs from Ritesh's `jobs` + `job_verifications` + aggregated `approved_work_hours` (1 row per job).
 */
export async function listUpstreamBillableJobs(limit = 500) {
  const safeLimit = clampLimit(limit, 500);
  const rows = await safeQuery(
    `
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
    LEFT JOIN (
      SELECT
        "jobId",
        SUM("approvedPayableHours") AS "approvedPayableHours",
        SUM("engineHours") AS "engineHours",
        SUM("approvedBillableHours") AS "approvedBillableHours"
      FROM "approved_work_hours"
      WHERE "approvalStatus"::text = 'APPROVED'
      GROUP BY "jobId"
    ) awh ON awh."jobId" = j.id
    ORDER BY j."updatedAt" DESC
    LIMIT $1
    `,
    [safeLimit]
  );
  return rows || [];
}

/**
 * Fetches Ritesh's approved payable hours (never returns raw engine hours as payable!).
 */
export async function listUpstreamApprovedHours(limit = 500) {
  const safeLimit = clampLimit(limit, 500);
  const rows = await safeQuery(
    `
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
    LIMIT $1
    `,
    [safeLimit]
  );
  return rows || [];
}

/**
 * Fetches Rohit's active (RECORDED) fuel logs for idempotent ingestion into Expenses.
 * Excludes VOIDED and CORRECTED logs and includes approvalStatus for downstream filtering.
 */
export async function listUpstreamFuelLogs(limit = 500) {
  const safeLimit = clampLimit(limit, 500);
  const rows = await safeQuery(
    `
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
      f."approvalStatus",
      f.status::text AS status,
      f.notes
    FROM "fuel_logs" f
    LEFT JOIN "equipment" e ON e.id = f."equipmentId"
    WHERE f.status::text = 'RECORDED'
    ORDER BY f."filledAt" DESC
    LIMIT $1
    `,
    [safeLimit]
  );
  return rows || [];
}

/**
 * Fetches Rohit's maintenance records for idempotent ingestion into Expenses.
 * Excludes CANCELLED and future/unstarted SCHEDULED records.
 */
export async function listUpstreamMaintenanceRecords(limit = 500) {
  const safeLimit = clampLimit(limit, 500);
  const rows = await safeQuery(
    `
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
    WHERE m.status::text NOT IN ('CANCELLED', 'SCHEDULED')
    ORDER BY COALESCE(m."completedAt", m."scheduledStart") DESC NULLS LAST
    LIMIT $1
    `,
    [safeLimit]
  );
  return rows || [];
}

/**
 * Fetches Rohit's tool rentals + deposits.
 */
export async function listUpstreamToolRentals(limit = 500) {
  const safeLimit = clampLimit(limit, 500);
  const rows = await safeQuery(
    `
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
    LIMIT $1
    `,
    [safeLimit]
  );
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
 * Fetches job-level engine hours & billable hours from Ritesh's APPROVED `approved_work_hours`,
 * deduplicated per (awh.id, equipmentCode) so multiple job_resources never double-count.
 */
export async function getUpstreamEquipmentHoursSummary({ startUtc, endUtc }) {
  const rows = await safeQuery(
    `
    SELECT
      dedup."equipmentCode",
      COALESCE(SUM(dedup."engineHours"), 0)::text AS "engineHours",
      COALESCE(SUM(dedup."approvedBillableHours"), 0)::text AS "billableHours"
    FROM (
      SELECT DISTINCT
        awh.id,
        e."equipmentCode",
        awh."engineHours",
        awh."approvedBillableHours"
      FROM "approved_work_hours" awh
      JOIN "job_resources" jr ON jr."jobId" = awh."jobId"
      JOIN "equipment" e
        ON e.id::text = jr."equipmentId"
        OR e."equipmentCode" = jr."equipmentId"
        OR e."equipmentCode" = jr."equipmentCodeSnapshot"
      WHERE awh."approvalStatus"::text = 'APPROVED'
        AND COALESCE(awh."approvedAt", awh."createdAt") >= $1
        AND COALESCE(awh."approvedAt", awh."createdAt") < $2
        AND e."equipmentCode" IS NOT NULL
    ) dedup
    GROUP BY dedup."equipmentCode"
    `,
    [startUtc, endUtc]
  );
  return rows || [];
}

/**
 * Checks whether a job is DISPUTED/UNVERIFIED in Ritesh's `job_verifications` table (§12).
 * Fails closed: throws 503 UPSTREAM_UNAVAILABLE on database errors, returns null ONLY when 0 rows match.
 */
export async function getJobVerificationState(jobIdOrNumber) {
  let res;
  try {
    res = await getPool().query(
      `
      SELECT j.id AS "jobId", j."jobNumber", v.status::text AS "verificationStatus", v."disputeReason"
      FROM "jobs" j
      LEFT JOIN "job_verifications" v ON v."jobId" = j.id
      WHERE j.id::text = $1 OR j."jobNumber" = $1
      LIMIT 1
      `,
      [String(jobIdOrNumber)]
    );
  } catch (err) {
    console.error('Upstream job verification check failed:', err.message);
    throw new AppError(
      503,
      'UPSTREAM_UNAVAILABLE',
      'Unable to verify job status against upstream operations database'
    );
  }
  return res.rows[0] || null;
}

/**
 * Returns breakdown downtime hours per equipment code, optionally bounded by reportedAt.
 */
export async function getUpstreamDowntimeByEquipment({ startUtc = null, endUtc = null } = {}) {
  const conditions = [`e."equipmentCode" IS NOT NULL`];
  const params = [];
  if (startUtc) {
    params.push(startUtc);
    conditions.push(`b."reportedAt" >= $${params.length}`);
  }
  if (endUtc) {
    params.push(endUtc);
    conditions.push(`b."reportedAt" < $${params.length}`);
  }
  const rows = await safeQuery(
    `
    SELECT
      e."equipmentCode",
      COALESCE(SUM(b."estimatedRepairHours"), 0)::text AS "breakdownHours",
      COUNT(b.id)::int AS "breakdownCount"
    FROM "breakdown_reports" b
    LEFT JOIN "equipment" e ON e.id = b."equipmentId"
    WHERE ${conditions.join(' AND ')}
    GROUP BY e."equipmentCode"
    `,
    params
  );
  return rows || [];
}

export async function closeInspectionPool() {
  if (inspectionPool) {
    await inspectionPool.end().catch(() => {});
    inspectionPool = undefined;
  }
}
