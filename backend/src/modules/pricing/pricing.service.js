import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';
import { Errors } from '../../shared/AppError.js';
import { roundMoney } from '../../shared/decimal.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { getSettingValue } from '../admin/admin.service.js';

// ============================================================
// RENTAL SERVICES & RATE HISTORY (reuses live `rental_services` + `rental_rate_history`)
// Never mutates `booking_rate_snapshots` so confirmed bookings preserve their historical rate!
// ============================================================

export async function listRentalServices() {
  const [services, history, taxConfig, payrollConfig, seasonConfig] = await Promise.all([
    prisma.$queryRaw`
      SELECT
        rs.id, rs.code, rs.name, rs.description,
        rs.billing_unit::text AS "billingUnit",
        rs.standard_rate::text AS "standardRate",
        rs.includes_operator AS "includesOperator",
        rs.includes_fuel AS "includesFuel",
        rs.default_deposit_amount::text AS "defaultDepositAmount",
        rs.productivity_per_hour::text AS "productivityPerHour",
        rs.default_setup_minutes AS "defaultSetupMinutes",
        rs.is_rate_configured AS "isRateConfigured",
        rs.is_active AS "isActive",
        rs.created_at AS "createdAt",
        rs.updated_at AS "updatedAt"
      FROM "rental_services" rs
      ORDER BY rs.code ASC
    `,
    prisma.rentalRateHistory.findMany({ orderBy: { effectiveFrom: 'desc' }, take: 100 }),
    getSettingValue('tax_config', {}),
    getSettingValue('payroll_config', {}),
    getSettingValue('season_config', {}),
  ]);

  return {
    items: services.map((s) => ({
      ...s,
      standardRate: s.standardRate !== null ? Number(s.standardRate) : null,
      defaultDepositAmount: s.defaultDepositAmount !== null ? Number(s.defaultDepositAmount) : null,
      productivityPerHour: s.productivityPerHour !== null ? Number(s.productivityPerHour) : null,
    })),
    history,
    policies: {
      taxConfig,
      payrollConfig,
      seasonConfig,
    },
  };
}

export async function createRentalService({ data, req }) {
  const rate = roundMoney(data.standardRate);
  const depositStr =
    data.defaultDepositAmount !== null && data.defaultDepositAmount !== undefined
      ? roundMoney(data.defaultDepositAmount).toFixed(2)
      : null;
  const prodStr =
    data.productivityPerHour !== null && data.productivityPerHour !== undefined
      ? Number(data.productivityPerHour).toFixed(2)
      : null;
  const effectiveFrom = data.effectiveFrom ? new Date(data.effectiveFrom) : null;
  const id = crypto.randomUUID();

  return prisma.$transaction(async (tx) => {
    const slug = data.name
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'SERVICE';
    const baseCode = data.code ? data.code.toUpperCase() : `SVC-${slug}`;
    const existingCodes = await tx.$queryRaw`
      SELECT code FROM "rental_services" WHERE UPPER(code) LIKE ${baseCode + '%'}
    `;
    const used = new Set(existingCodes.map((r) => String(r.code).toUpperCase()));
    let code = baseCode;
    let seq = 2;
    while (used.has(code)) {
      if (data.code) {
        throw Errors.conflict(`Rental service code "${baseCode}" already exists.`, 'DUPLICATE_RENTAL_SERVICE');
      }
      code = `${baseCode}-${seq}`;
      seq += 1;
    }

    const inserted = await tx.$queryRaw`
      INSERT INTO "rental_services" (
        id, code, name, description, billing_unit, standard_rate,
        includes_operator, includes_fuel, default_deposit_amount,
        productivity_per_hour, default_setup_minutes, is_rate_configured,
        is_active, created_at, updated_at
      )
      VALUES (
        ${id}::uuid, ${code}, ${data.name}, ${data.description || null},
        ${data.billingUnit}::service_billing_unit, ${rate.toFixed(2)}::numeric,
        ${Boolean(data.includesOperator)}, ${Boolean(data.includesFuel)},
        ${depositStr}::numeric, ${prodStr}::numeric,
        ${Number(data.defaultSetupMinutes ?? 15)}::int, true,
        ${Boolean(data.isActive ?? true)}, NOW(), NOW()
      )
      RETURNING id, code, name, description, billing_unit::text AS "billingUnit",
                standard_rate::text AS "standardRate",
                includes_operator AS "includesOperator",
                includes_fuel AS "includesFuel",
                default_deposit_amount::text AS "defaultDepositAmount",
                productivity_per_hour::text AS "productivityPerHour",
                default_setup_minutes AS "defaultSetupMinutes",
                is_rate_configured AS "isRateConfigured",
                is_active AS "isActive",
                created_at AS "createdAt", updated_at AS "updatedAt"
    `;

    const historyRow = await tx.rentalRateHistory.create({
      data: {
        serviceId: id,
        serviceCode: code,
        serviceName: data.name,
        previousRate: null,
        newRate: rate,
        billingUnit: data.billingUnit,
        previousDeposit: null,
        newDeposit: depositStr !== null ? roundMoney(depositStr) : null,
        effectiveFrom: effectiveFrom || new Date(),
        changeReason: data.changeReason || 'Initial rental service rate added',
        changedById: req.user.id,
        changedByEmail: req.user.email,
      },
    });

    await recordAuditLog({
      req,
      module: 'pricing',
      action: 'RENTAL_SERVICE_CREATED',
      entityType: 'RentalService',
      entityId: id,
      afterData: {
        code,
        name: data.name,
        billingUnit: data.billingUnit,
        standardRate: rate.toFixed(2),
        defaultDepositAmount: depositStr,
      },
      tx,
    });

    return {
      service: {
        ...inserted[0],
        standardRate: Number(inserted[0].standardRate),
        defaultDepositAmount: inserted[0].defaultDepositAmount !== null ? Number(inserted[0].defaultDepositAmount) : null,
        productivityPerHour: inserted[0].productivityPerHour !== null ? Number(inserted[0].productivityPerHour) : null,
      },
      historyEntry: historyRow,
    };
  });
}

export async function updateRentalServiceRate({ id, data, req }) {
  const newRate = roundMoney(data.standardRate);
  const effectiveFrom = data.effectiveFrom ? new Date(data.effectiveFrom) : new Date();
  const effectiveTo = data.effectiveTo ? new Date(data.effectiveTo) : null;
  if (effectiveTo && effectiveTo < effectiveFrom) {
    throw Errors.unprocessable('effectiveTo must be on or after effectiveFrom', 'INVALID_DATE_RANGE');
  }

  return prisma.$transaction(async (tx) => {
    const existingRows = await tx.$queryRaw`
      SELECT id, code, name, billing_unit::text AS "billingUnit",
             standard_rate::text AS "standardRate",
             includes_operator AS "includesOperator",
             includes_fuel AS "includesFuel",
             default_deposit_amount::text AS "defaultDepositAmount",
             default_setup_minutes AS "defaultSetupMinutes",
             is_active AS "isActive"
      FROM "rental_services"
      WHERE id = ${id}::uuid
      FOR UPDATE
    `;
    if (!existingRows.length) throw Errors.notFound('Rental service not found');
    const existing = existingRows[0];

    const nextDeposit =
      data.defaultDepositAmount !== undefined
        ? data.defaultDepositAmount !== null
          ? roundMoney(data.defaultDepositAmount).toFixed(2)
          : null
        : existing.defaultDepositAmount;
    const nextIncludesOp = data.includesOperator !== undefined ? Boolean(data.includesOperator) : existing.includesOperator;
    const nextIncludesFuel = data.includesFuel !== undefined ? Boolean(data.includesFuel) : existing.includesFuel;
    const nextSetupMins = data.defaultSetupMinutes !== undefined ? data.defaultSetupMinutes : existing.defaultSetupMinutes;
    const nextActive = data.isActive !== undefined ? Boolean(data.isActive) : existing.isActive;

    const updatedRows = await tx.$queryRaw`
      UPDATE "rental_services"
      SET standard_rate = ${newRate.toFixed(2)}::numeric,
          default_deposit_amount = ${nextDeposit !== null ? nextDeposit : null}::numeric,
          includes_operator = ${nextIncludesOp},
          includes_fuel = ${nextIncludesFuel},
          default_setup_minutes = ${nextSetupMins}::int,
          is_rate_configured = true,
          is_active = ${nextActive},
          updated_at = NOW()
      WHERE id = ${id}::uuid
      RETURNING id, code, name, billing_unit::text AS "billingUnit",
                standard_rate::text AS "standardRate",
                includes_operator AS "includesOperator",
                includes_fuel AS "includesFuel",
                default_deposit_amount::text AS "defaultDepositAmount",
                default_setup_minutes AS "defaultSetupMinutes",
                is_rate_configured AS "isRateConfigured",
                is_active AS "isActive",
                updated_at AS "updatedAt"
    `;

    // Close previous open history record for this service (if any)
    await tx.rentalRateHistory.updateMany({
      where: { serviceId: id, effectiveTo: null },
      data: { effectiveTo: effectiveFrom },
    });

    const historyRow = await tx.rentalRateHistory.create({
      data: {
        serviceId: id,
        serviceCode: existing.code,
        serviceName: existing.name,
        previousRate: existing.standardRate !== null ? roundMoney(existing.standardRate) : null,
        newRate,
        billingUnit: existing.billingUnit,
        previousDeposit: existing.defaultDepositAmount !== null ? roundMoney(existing.defaultDepositAmount) : null,
        newDeposit: nextDeposit !== null ? roundMoney(nextDeposit) : null,
        effectiveFrom,
        effectiveTo,
        changeReason: data.changeReason,
        changedById: req.user.id,
        changedByEmail: req.user.email,
      },
    });

    await recordAuditLog({
      req,
      module: 'pricing',
      action: 'RENTAL_RATE_UPDATED',
      entityType: 'RentalService',
      entityId: id,
      reason: data.changeReason,
      beforeData: {
        code: existing.code,
        standardRate: existing.standardRate,
        defaultDepositAmount: existing.defaultDepositAmount,
      },
      afterData: {
        code: existing.code,
        standardRate: newRate.toFixed(2),
        defaultDepositAmount: nextDeposit,
        effectiveFrom: effectiveFrom.toISOString(),
        historyId: historyRow.id,
      },
      tx,
    });

    return {
      service: {
        ...updatedRows[0],
        standardRate: Number(updatedRows[0].standardRate),
        defaultDepositAmount: updatedRows[0].defaultDepositAmount !== null ? Number(updatedRows[0].defaultDepositAmount) : null,
      },
      historyEntry: historyRow,
    };
  });
}

// ============================================================
// FARMER GROUP PRICING (reuses live `group_rates` + `farmer_groups`)
// ============================================================

export async function listGroupPricing() {
  const [rates, groups, services] = await Promise.all([
    prisma.$queryRaw`
      SELECT
        gr.id, gr.group_id AS "groupId", gr.service_id AS "serviceId",
        gr.agreed_rate::text AS "agreedRate",
        gr.billing_unit::text AS "billingUnit",
        gr.effective_from AS "effectiveFrom",
        gr.effective_to AS "effectiveTo",
        gr.notes, gr.is_active AS "isActive",
        gr.created_at AS "createdAt", gr.updated_at AS "updatedAt",
        fg.code AS "groupCode", fg.name AS "groupName",
        v.name AS "villageName",
        rs.code AS "serviceCode", rs.name AS "serviceName",
        rs.standard_rate::text AS "standardRate"
      FROM "group_rates" gr
      JOIN "farmer_groups" fg ON fg.id = gr.group_id
      LEFT JOIN "villages" v ON v.id = fg.village_id
      JOIN "rental_services" rs ON rs.id = gr.service_id
      ORDER BY gr.effective_from DESC, fg.name ASC
    `,
    prisma.$queryRaw`
      SELECT fg.id, fg.code, fg.name, v.name AS "villageName", fg.representative_name AS "representativeName", fg.is_active AS "isActive"
      FROM "farmer_groups" fg
      LEFT JOIN "villages" v ON v.id = fg.village_id
      ORDER BY fg.name ASC
    `,
    prisma.$queryRaw`
      SELECT id, code, name, billing_unit::text AS "billingUnit", standard_rate::text AS "standardRate", is_active AS "isActive"
      FROM "rental_services"
      ORDER BY code ASC
    `,
  ]);

  return {
    items: rates.map((r) => ({
      ...r,
      agreedRate: Number(r.agreedRate),
      standardRate: r.standardRate !== null ? Number(r.standardRate) : null,
    })),
    groups,
    services: services.map((s) => ({ ...s, standardRate: s.standardRate !== null ? Number(s.standardRate) : null })),
  };
}

export async function createGroupRate({ data, req }) {
  const id = crypto.randomUUID();
  const rate = roundMoney(data.agreedRate);
  const effFrom = data.effectiveFrom ? new Date(data.effectiveFrom) : new Date();
  const effTo = data.effectiveTo ? new Date(data.effectiveTo) : null;
  if (effTo && effTo < effFrom) {
    throw Errors.unprocessable('effectiveTo must be on or after effectiveFrom', 'INVALID_DATE_RANGE');
  }

  return prisma.$transaction(async (tx) => {
    const [groupRows, svcRows] = await Promise.all([
      tx.$queryRaw`SELECT id, name FROM "farmer_groups" WHERE id = ${data.groupId}::uuid`,
      tx.$queryRaw`SELECT id, name FROM "rental_services" WHERE id = ${data.serviceId}::uuid`,
    ]);
    if (!groupRows.length) throw Errors.notFound('Farmer group not found');
    if (!svcRows.length) throw Errors.notFound('Rental service not found');

    const rows = await tx.$queryRaw`
      INSERT INTO "group_rates" (id, group_id, service_id, agreed_rate, billing_unit, effective_from, effective_to, notes, is_active, created_at, updated_at)
      VALUES (${id}::uuid, ${data.groupId}::uuid, ${data.serviceId}::uuid, ${rate.toFixed(2)}::numeric, ${data.billingUnit}::service_billing_unit, ${effFrom}, ${effTo}, ${data.notes || null}, ${Boolean(data.isActive)}, NOW(), NOW())
      RETURNING id, group_id AS "groupId", service_id AS "serviceId", agreed_rate::text AS "agreedRate",
                billing_unit::text AS "billingUnit", effective_from AS "effectiveFrom", effective_to AS "effectiveTo",
                notes, is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"
    `;
    await recordAuditLog({
      req,
      module: 'pricing',
      action: 'GROUP_RATE_CREATED',
      entityType: 'GroupRate',
      entityId: id,
      afterData: { groupName: groupRows[0].name, serviceName: svcRows[0].name, agreedRate: rate.toFixed(2), billingUnit: data.billingUnit },
      tx,
    });
    return { ...rows[0], agreedRate: Number(rows[0].agreedRate) };
  });
}

export async function updateGroupRate({ id, data, req }) {
  return prisma.$transaction(async (tx) => {
    const existingRows = await tx.$queryRaw`
      SELECT id, agreed_rate::text AS "agreedRate", billing_unit::text AS "billingUnit",
             effective_from AS "effectiveFrom", effective_to AS "effectiveTo", notes, is_active AS "isActive"
      FROM "group_rates" WHERE id = ${id}::uuid
    `;
    if (!existingRows.length) throw Errors.notFound('Group rate not found');
    const existing = existingRows[0];

    const nextRate = data.agreedRate !== undefined ? roundMoney(data.agreedRate).toFixed(2) : existing.agreedRate;
    const nextUnit = data.billingUnit ?? existing.billingUnit;
    const nextFrom = data.effectiveFrom ? new Date(data.effectiveFrom) : existing.effectiveFrom;
    const nextTo = data.effectiveTo !== undefined ? (data.effectiveTo ? new Date(data.effectiveTo) : null) : existing.effectiveTo;
    const nextNotes = data.notes !== undefined ? data.notes : existing.notes;
    const nextActive = data.isActive !== undefined ? Boolean(data.isActive) : existing.isActive;

    if (nextTo && nextTo < nextFrom) {
      throw Errors.unprocessable('effectiveTo must be on or after effectiveFrom', 'INVALID_DATE_RANGE');
    }

    const rows = await tx.$queryRaw`
      UPDATE "group_rates"
      SET agreed_rate = ${nextRate}::numeric, billing_unit = ${nextUnit}::service_billing_unit,
          effective_from = ${nextFrom}, effective_to = ${nextTo}, notes = ${nextNotes},
          is_active = ${nextActive}, updated_at = NOW()
      WHERE id = ${id}::uuid
      RETURNING id, group_id AS "groupId", service_id AS "serviceId", agreed_rate::text AS "agreedRate",
                billing_unit::text AS "billingUnit", effective_from AS "effectiveFrom", effective_to AS "effectiveTo",
                notes, is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"
    `;
    await recordAuditLog({
      req,
      module: 'pricing',
      action: 'GROUP_RATE_UPDATED',
      entityType: 'GroupRate',
      entityId: id,
      beforeData: existing,
      afterData: rows[0],
      tx,
    });
    return { ...rows[0], agreedRate: Number(rows[0].agreedRate) };
  });
}

// ============================================================
// READ-ONLY INTEGRATION CONTRACTS SUMMARY (for teammates)
// ============================================================

export function getIntegrationContractsSummary() {
  return {
    roles: [
      'SUPER_ADMIN',
      'ACCOUNTANT',
      'BOOKING_MANAGER',
      'FLEET_MANAGER',
      'OPERATOR',
      'INVENTORY_MANAGER',
      'MECHANIC',
    ],
    note: 'FARMER login role is deferred per team decision; all 7 staff roles remain active.',
    contracts: [
      {
        consumer: 'BOOKING_MANAGER',
        endpoints: ['/api/v1/admin/master-data/villages', '/api/v1/admin/master-data/area-conversions/convert', '/api/v1/admin/pricing/services', '/api/v1/admin/pricing/groups'],
        owns: 'Farmer registration, inquiries, group bookings, booking_rate_snapshots',
      },
      {
        consumer: 'FLEET_MANAGER',
        endpoints: ['/api/v1/admin/master-data/equipment-categories', '/api/v1/dashboard/equipment-performance', '/api/v1/integrations/equipment'],
        owns: 'Resource scheduling, travel buffers, weather rescheduling',
      },
      {
        consumer: 'OPERATOR',
        endpoints: ['/api/v1/operator/jobs', '/api/v1/integrations/events (JOB_COMPLETED, WORK_HOURS_APPROVED, FUEL_LOG_APPROVED)'],
        owns: 'Field execution, meter readings, downtime, verification, breakdowns',
      },
      {
        consumer: 'INVENTORY_MANAGER / MECHANIC',
        endpoints: ['/api/v1/integrations/events (FUEL_LOG_APPROVED, MAINTENANCE_COMPLETED, TOOL_SETTLEMENT_APPROVED)', '/api/v1/finance/deposits'],
        owns: 'Physical equipment, portable tools, fuel logs, maintenance, repairs, spare parts',
      },
      {
        consumer: 'FARMER (Future Portal Read Contract)',
        endpoints: ['/api/v1/finance/invoices', '/api/v1/finance/payments', '/api/v1/finance/khata/:farmerId'],
        owns: 'Read-only invoices, payment receipts, and Digital Khata statement (auth role deferred)',
      },
    ],
  };
}
