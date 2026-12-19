import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';
import { ROLES } from '../../config/constants.js';
import { Errors } from '../../shared/AppError.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { ZERO, toDecimal, roundMoney, roundQty, moneyNum } from '../../shared/decimal.js';
import { getIstDateParts, istMidnightToUtc } from '../../shared/dates.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { sendNotification } from '../notifications/notifications.service.js';
import { getFarmerLedger } from '../finance/khata/khata.service.js';
import { recalculateJobWorkHours } from '../operator/operator.service.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function normalizePhone(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

function startOfIstDayMs(date = new Date()) {
  const parts = getIstDateParts(new Date(date));
  return istMidnightToUtc(parts.year, parts.month, parts.day).getTime();
}

async function getExistingTables() {
  try {
    const rows = await prisma.$queryRaw`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'
    `;
    return new Set(rows.map((r) => r.table_name));
  } catch {
    return new Set();
  }
}

function localizedMessage(lang, templates, vars = {}) {
  const tpl = templates[lang] || templates.hi || templates.en || '';
  return tpl.replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ''));
}

// ============================================================
// STRICT FARMER IDENTITY & OWNERSHIP RESOLUTION
// ============================================================

export async function resolveFarmerContext(user, requestedFarmerId = null) {
  if (!user) throw Errors.unauthorized('Authentication required', 'TOKEN_MISSING');

  const tables = await getExistingTables();
  if (!tables.has('farmers')) {
    throw Errors.serviceUnavailable('Farmer directory table is not initialized in the database.', 'FARMERS_TABLE_MISSING');
  }

  let targetFarmerId = null;

  if (user.role === ROLES.SUPER_ADMIN && requestedFarmerId) {
    if (!UUID_RE.test(String(requestedFarmerId))) {
      throw Errors.badRequest('Invalid farmerId parameter', 'INVALID_UUID');
    }
    targetFarmerId = String(requestedFarmerId);
  } else if (user.farmerId) {
    targetFarmerId = user.farmerId;
  } else if (user.phone) {
    const norm = normalizePhone(user.phone);
    if (norm.length === 10) {
      const matches = await prisma.$queryRaw`
        SELECT id FROM "farmers"
        WHERE is_active = true
          AND RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g'), 10) = ${norm}
        LIMIT 2
      `;
      if (matches.length === 1) {
        targetFarmerId = matches[0].id;
      } else if (matches.length > 1) {
        throw Errors.forbidden(
          'Multiple farmer profiles share this mobile number. Please ask the administrator to link your account explicitly.',
          'AMBIGUOUS_FARMER_PHONE'
        );
      }
    }
  } else if (user.role === ROLES.SUPER_ADMIN) {
    const first = await prisma.$queryRaw`
      SELECT id FROM "farmers" WHERE is_active = true ORDER BY created_at ASC LIMIT 1
    `;
    if (first.length) targetFarmerId = first[0].id;
  }

  if (!targetFarmerId) {
    throw Errors.forbidden(
      'Your account is not linked to a registered farmer profile yet. Please contact Dharti Agri Rentals.',
      'FARMER_PROFILE_NOT_LINKED'
    );
  }

  const rows = await prisma.$queryRaw`
    SELECT f.id, f.code, f.full_name AS "fullName", f.phone, f.alternate_phone AS "alternatePhone",
           f.village_id AS "villageId", f.address, f.primary_crop AS "primaryCrop",
           f.communication_preference::text AS "communicationPreference",
           f.is_active AS "isActive",
           v.name AS "villageName", v.district, v.tehsil, v.state, v.pincode
    FROM "farmers" f
    LEFT JOIN "villages" v ON v.id = f.village_id
    WHERE f.id = ${targetFarmerId}::uuid
    LIMIT 1
  `;

  if (!rows.length) {
    throw Errors.notFound('Linked farmer profile not found', 'FARMER_NOT_FOUND');
  }

  return {
    farmer: rows[0],
    tables,
    lang: ['hi', 'gu', 'en'].includes(user.preferredLanguage) ? user.preferredLanguage : 'hi',
  };
}

// ============================================================
// USER LANGUAGE PREFERENCES
// ============================================================

export async function getPreferences(user) {
  const row = await prisma.user.findUnique({
    where: { id: user.id },
    select: { id: true, preferredLanguage: true, farmerId: true },
  });
  return {
    preferredLanguage: row?.preferredLanguage || 'hi',
    farmerId: row?.farmerId || null,
  };
}

export async function updatePreferences({ user, preferredLanguage }) {
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: { preferredLanguage },
    select: { id: true, preferredLanguage: true, farmerId: true },
  });
  return updated;
}

// ============================================================
// LIFECYCLE STATUS MAPPING (Zero conflicting DB enums)
// ============================================================

export function mapFarmerLifecycleStatus({ bookingStatus, hasActiveAllocation, jobStatus, verificationStatus }) {
  const bs = String(bookingStatus || '').toUpperCase();
  const js = String(jobStatus || '').toUpperCase();
  const vs = String(verificationStatus || '').toUpperCase();

  if (bs === 'CANCELLED' || js === 'CANCELLED') return 'CANCELLED';
  if (bs === 'COMPLETED' || (js === 'COMPLETED' && (vs === 'VERIFIED' || !vs))) return 'COMPLETED';
  if (js === 'PENDING_VERIFICATION' || (vs === 'PENDING' && ['IN_PROGRESS', 'COMPLETED'].includes(js))) {
    return 'AWAITING_CONFIRMATION';
  }
  if (bs === 'IN_PROGRESS' || ['DISPATCHED', 'ARRIVED', 'IN_PROGRESS', 'PAUSED', 'INTERRUPTED'].includes(js)) {
    return 'IN_PROGRESS';
  }
  if (bs === 'WAITLISTED') return 'WAITLISTED';
  if (bs === 'RESCHEDULE_REQUIRED') return 'RESCHEDULE_REQUIRED';
  if (bs === 'CONFIRMED') {
    if (js === 'ASSIGNED') return 'ALLOCATED';
    return hasActiveAllocation ? 'CONFIRMED' : 'ALLOCATED';
  }
  if (hasActiveAllocation) return 'ALLOCATED';
  return 'REQUESTED';
}

// ============================================================
// SHARED RATE RESOLUTION (Reuses live rental_services + group_rates)
// ============================================================

async function resolveServiceRateForFarmer({ serviceId, groupId = null, farmerId, effectiveDate = new Date() }) {
  const svcRows = await prisma.$queryRaw`
    SELECT id, code, name, description, billing_unit::text AS "billingUnit",
           standard_rate AS "standardRate", includes_operator AS "includesOperator",
           includes_fuel AS "includesFuel", default_deposit_amount AS "defaultDepositAmount",
           productivity_per_hour AS "productivityPerHour", default_setup_minutes AS "defaultSetupMinutes",
           is_rate_configured AS "isRateConfigured", is_active AS "isActive"
    FROM "rental_services"
    WHERE id = ${serviceId}::uuid AND is_active = true
    LIMIT 1
  `;
  if (!svcRows.length) throw Errors.notFound('Rental service not found or inactive', 'SERVICE_NOT_FOUND');
  const service = svcRows[0];

  let resolvedGroupId = groupId;
  if (!resolvedGroupId && farmerId) {
    const memberRows = await prisma.$queryRaw`
      SELECT gm.group_id AS "groupId"
      FROM "farmer_group_members" gm
      JOIN "farmer_groups" g ON g.id = gm.group_id
      WHERE gm.farmer_id = ${farmerId}::uuid AND gm.is_active = true AND g.is_active = true
      ORDER BY gm.joined_at ASC
      LIMIT 1
    `;
    if (memberRows.length) resolvedGroupId = memberRows[0].groupId;
  }

  if (resolvedGroupId) {
    const grRows = await prisma.$queryRaw`
      SELECT gr.id, gr.agreed_rate AS "agreedRate", gr.billing_unit::text AS "billingUnit",
             g.id AS "groupId", g.code AS "groupCode", g.name AS "groupName"
      FROM "group_rates" gr
      JOIN "farmer_groups" g ON g.id = gr.group_id
      WHERE gr.group_id = ${resolvedGroupId}::uuid
        AND gr.service_id = ${serviceId}::uuid
        AND gr.is_active = true
        AND gr.effective_from <= ${effectiveDate}
        AND (gr.effective_to IS NULL OR gr.effective_to >= ${effectiveDate})
      ORDER BY gr.effective_from DESC
      LIMIT 1
    `;
    if (grRows.length) {
      const gr = grRows[0];
      return {
        serviceId: service.id,
        serviceCode: service.code,
        serviceName: service.name,
        billingUnit: gr.billingUnit,
        appliedRate: roundMoney(gr.agreedRate).toFixed(2),
        rateSource: 'GROUP_AGREEMENT',
        groupRateId: gr.id,
        group: { id: gr.groupId, code: gr.groupCode, name: gr.groupName },
        includesOperator: Boolean(service.includesOperator),
        includesFuel: Boolean(service.includesFuel),
        defaultDepositAmount: service.defaultDepositAmount != null ? roundMoney(service.defaultDepositAmount).toFixed(2) : null,
        productivityPerHour: service.productivityPerHour != null ? Number(service.productivityPerHour) : null,
        defaultSetupMinutes: Number(service.defaultSetupMinutes || 15),
        isConfigured: true,
      };
    }
  }

  if (!service.isRateConfigured || service.standardRate === null) {
    return {
      serviceId: service.id,
      serviceCode: service.code,
      serviceName: service.name,
      billingUnit: service.billingUnit,
      appliedRate: null,
      rateSource: 'UNCONFIGURED',
      groupRateId: null,
      group: null,
      includesOperator: Boolean(service.includesOperator),
      includesFuel: Boolean(service.includesFuel),
      defaultDepositAmount: service.defaultDepositAmount != null ? roundMoney(service.defaultDepositAmount).toFixed(2) : null,
      productivityPerHour: service.productivityPerHour != null ? Number(service.productivityPerHour) : null,
      defaultSetupMinutes: Number(service.defaultSetupMinutes || 15),
      isConfigured: false,
    };
  }

  return {
    serviceId: service.id,
    serviceCode: service.code,
    serviceName: service.name,
    billingUnit: service.billingUnit,
    appliedRate: roundMoney(service.standardRate).toFixed(2),
    rateSource: 'STANDARD',
    groupRateId: null,
    group: null,
    includesOperator: Boolean(service.includesOperator),
    includesFuel: Boolean(service.includesFuel),
    defaultDepositAmount: service.defaultDepositAmount != null ? roundMoney(service.defaultDepositAmount).toFixed(2) : null,
    productivityPerHour: service.productivityPerHour != null ? Number(service.productivityPerHour) : null,
    defaultSetupMinutes: Number(service.defaultSetupMinutes || 15),
    isConfigured: true,
  };
}

function estimateDurationMinutes(service, qty) {
  if (service.billingUnit === 'PER_HOUR') return Math.max(30, Math.ceil(Number(qty) * 60));
  if (service.billingUnit === 'PER_DAY') return Math.max(60, Math.ceil(Number(qty) * 8 * 60));
  const prod = service.productivityPerHour ? Number(service.productivityPerHour) : 1.0;
  return Math.max(30, Math.ceil((Number(qty) / Math.max(0.1, prod)) * 60));
}

// ============================================================
// 1. FARMER DASHBOARD SUMMARY
// ============================================================

export async function getFarmerDashboard({ user, requestedFarmerId = null }) {
  const { farmer, tables } = await resolveFarmerContext(user, requestedFarmerId);

  const [bookings, fieldsCountRows, workPendingCount, toolRentalsData, financeData, followUps, notifData] =
    await Promise.all([
      listFarmerBookings({ user, requestedFarmerId }),
      tables.has('fields')
        ? prisma.$queryRaw`SELECT COUNT(*)::int AS cnt FROM "fields" WHERE farmer_id = ${farmer.id}::uuid AND is_active = true`
        : Promise.resolve([{ cnt: 0 }]),
      tables.has('jobs')
        ? prisma.job.count({
            where: {
              farmerId: farmer.id,
              OR: [
                { status: 'PENDING_VERIFICATION' },
                { verification: { is: { status: { in: ['PENDING', 'MANAGER_REVIEW_REQUIRED'] } } } },
              ],
            },
          })
        : Promise.resolve(0),
      getFarmerToolRentals({ user, requestedFarmerId }),
      getFarmerFinanceSummary({ user, requestedFarmerId }),
      tables.has('linked_bookings')
        ? getFarmerStrawReaperFollowUps({ user, requestedFarmerId })
        : Promise.resolve({ items: [] }),
      listFarmerNotifications({ user, requestedFarmerId, limit: 6 }),
    ]);

  const allBookings = bookings.items || [];
  const upcomingAndActive = allBookings.filter((b) =>
    ['REQUESTED', 'WAITLISTED', 'ALLOCATED', 'CONFIRMED', 'IN_PROGRESS', 'AWAITING_CONFIRMATION', 'RESCHEDULE_REQUIRED'].includes(
      b.lifecycleStatus
    )
  );
  const pendingRequests = allBookings.filter((b) => ['REQUESTED', 'WAITLISTED'].includes(b.lifecycleStatus));
  const completedJobs = allBookings.filter((b) => b.lifecycleStatus === 'COMPLETED');

  const activeToolRentals = (toolRentalsData.rentals || []).filter((r) =>
    ['CHECKED_OUT', 'OVERDUE'].includes(r.status)
  );
  const overdueTools = activeToolRentals.filter((r) => r.isOverdue);

  return {
    farmer,
    kpis: {
      totalFields: fieldsCountRows[0]?.cnt ?? 0,
      upcomingActiveBookings: upcomingAndActive.length,
      pendingRequests: pendingRequests.length,
      completedJobs: completedJobs.length,
      awaitingVerification: workPendingCount,
      outstandingBalance: financeData.outstandingBalance,
      overdueAmount: financeData.overdueAmount,
      totalPaid: financeData.totalPaid,
      totalInvoiced: financeData.totalInvoiced,
      activeToolRentals: activeToolRentals.length,
      overdueToolRentals: overdueTools.length,
      depositHeld: toolRentalsData.summary?.totalDepositHeld ?? 0,
      pendingStrawReaper: (followUps.items || []).filter((f) =>
        ['PENDING', 'PENDING_RATE', 'WAITLISTED'].includes(f.status)
      ).length,
      unreadNotifications: notifData.unreadCount ?? 0,
    },
    upcomingBookings: upcomingAndActive.slice(0, 5),
    activeToolRentals: activeToolRentals.slice(0, 4),
    recentNotifications: notifData.items || [],
    strawReaperFollowUps: (followUps.items || []).slice(0, 3),
    financeSnapshot: financeData,
  };
}

// ============================================================
// 2. MY FIELDS (District-specific Bigha -> Acre Conversion)
// ============================================================

export async function listReferenceVillages() {
  const tables = await getExistingTables();
  if (!tables.has('villages')) return { items: [] };
  const items = await prisma.$queryRaw`
    SELECT id, code, name, district, tehsil, state, pincode
    FROM "villages"
    WHERE is_active = true
    ORDER BY state ASC, district ASC, name ASC
  `;
  return { items };
}

export async function listReferenceConversions() {
  const tables = await getExistingTables();
  if (!tables.has('unit_conversions')) return { items: [] };
  const items = await prisma.$queryRaw`
    SELECT id, district, unit::text AS unit, to_acre_factor AS "toAcreFactor", label, notes
    FROM "unit_conversions"
    WHERE is_active = true
    ORDER BY district ASC, unit ASC
  `;
  return {
    items: items.map((r) => ({ ...r, toAcreFactor: Number(r.toAcreFactor) })),
  };
}

export async function listReferenceCrops() {
  const tables = await getExistingTables();
  if (!tables.has('crops')) return { items: [] };
  const items = await prisma.crop.findMany({
    where: { isActive: true },
    include: { season: { select: { id: true, name: true, startMonthDay: true, endMonthDay: true } } },
    orderBy: { name: 'asc' },
  });
  return { items };
}

async function resolveDistrictConversion(villageId, originalUnit, originalArea) {
  const vRows = await prisma.$queryRaw`
    SELECT id, name, district, state FROM "villages" WHERE id = ${villageId}::uuid LIMIT 1
  `;
  if (!vRows.length) throw Errors.notFound('Village not found', 'VILLAGE_NOT_FOUND');
  const village = vRows[0];

  if (originalUnit === 'ACRE') {
    const area = roundQty(originalArea);
    return {
      village,
      originalArea: area.toFixed(4),
      originalUnit: 'ACRE',
      conversionFactor: '1.000000',
      standardizedAcres: area.toFixed(4),
      ruleLabel: 'Canonical Acre (1:1)',
    };
  }

  const cRows = await prisma.$queryRaw`
    SELECT id, district, unit::text AS unit, to_acre_factor AS "toAcreFactor", label
    FROM "unit_conversions"
    WHERE LOWER(district) = LOWER(${village.district})
      AND unit = ${originalUnit}::"LandUnit"
      AND is_active = true
    ORDER BY effective_from DESC
    LIMIT 1
  `;

  if (!cRows.length) {
    throw Errors.unprocessable(
      `No active ${originalUnit} to Acre conversion factor is configured for district "${village.district}". Please contact Dharti Agri Rentals to configure it before saving.`,
      'UNIT_CONVERSION_NOT_CONFIGURED'
    );
  }

  const factor = toDecimal(cRows[0].toAcreFactor);
  const origDec = toDecimal(originalArea);
  const acres = origDec.mul(factor).toDecimalPlaces(4);

  return {
    village,
    originalArea: origDec.toDecimalPlaces(4).toFixed(4),
    originalUnit,
    conversionFactor: factor.toDecimalPlaces(6).toFixed(6),
    standardizedAcres: acres.toFixed(4),
    ruleLabel: cRows[0].label || `${village.district} ${originalUnit} rule`,
  };
}

export async function previewAreaConversion({ data }) {
  return resolveDistrictConversion(data.villageId, data.originalUnit, data.originalArea);
}

export async function listFarmerFields({ user, requestedFarmerId = null }) {
  const { farmer, tables } = await resolveFarmerContext(user, requestedFarmerId);
  if (!tables.has('fields')) return { items: [] };

  const rows = await prisma.$queryRaw`
    SELECT fl.id, fl.code, fl.name, fl.farmer_id AS "farmerId", fl.village_id AS "villageId",
           fl.original_area AS "originalArea", fl.original_unit::text AS "originalUnit",
           fl.conversion_factor AS "conversionFactor", fl.standardized_acres AS "standardizedAcres",
           fl.crop_type AS "cropType", fl.latitude, fl.longitude,
           fl.access_instructions AS "accessInstructions",
           fl.is_active AS "isActive", fl.created_at AS "createdAt", fl.updated_at AS "updatedAt",
           v.name AS "villageName", v.district, v.state, v.tehsil
    FROM "fields" fl
    LEFT JOIN "villages" v ON v.id = fl.village_id
    WHERE fl.farmer_id = ${farmer.id}::uuid AND fl.is_active = true
    ORDER BY fl.created_at DESC
  `;

  return {
    farmer: { id: farmer.id, code: farmer.code, fullName: farmer.fullName, villageId: farmer.villageId, district: farmer.district },
    items: rows.map((r) => ({
      ...r,
      originalArea: Number(r.originalArea),
      conversionFactor: Number(r.conversionFactor),
      standardizedAcres: Number(r.standardizedAcres),
      latitude: r.latitude != null ? Number(r.latitude) : null,
      longitude: r.longitude != null ? Number(r.longitude) : null,
    })),
  };
}

export async function createFarmerField({ user, requestedFarmerId = null, data, req }) {
  const { farmer } = await resolveFarmerContext(user, requestedFarmerId);

  // Prevent duplicate field names under the same farmer + village
  const dup = await prisma.$queryRaw`
    SELECT id, code, name FROM "fields"
    WHERE farmer_id = ${farmer.id}::uuid
      AND village_id = ${data.villageId}::uuid
      AND LOWER(TRIM(name)) = LOWER(TRIM(${data.name}))
      AND is_active = true
    LIMIT 1
  `;
  if (dup.length) {
    throw Errors.conflict(
      `Field "${dup[0].name}" (${dup[0].code}) is already registered in this village. Please select and update it instead of creating a duplicate.`,
      'DUPLICATE_FIELD_NAME',
      { existingFieldId: dup[0].id }
    );
  }

  const conv = await resolveDistrictConversion(data.villageId, data.originalUnit, data.originalArea);
  const id = crypto.randomUUID();
  const code = generateBusinessCode('FLD');

  await prisma.$executeRaw`
    INSERT INTO "fields" (
      id, code, name, farmer_id, village_id,
      original_area, original_unit, conversion_factor, standardized_acres,
      crop_type, latitude, longitude, access_instructions,
      is_active, created_at, updated_at
    )
    VALUES (
      ${id}::uuid, ${code}, ${data.name}, ${farmer.id}::uuid, ${data.villageId}::uuid,
      ${conv.originalArea}::numeric, ${conv.originalUnit}::"LandUnit",
      ${conv.conversionFactor}::numeric, ${conv.standardizedAcres}::numeric,
      ${data.cropType || null},
      ${data.latitude != null ? Number(data.latitude) : null}::numeric,
      ${data.longitude != null ? Number(data.longitude) : null}::numeric,
      ${data.accessInstructions || null},
      true, NOW(), NOW()
    )
  `;

  await recordAuditLog({
    req,
    action: 'FARMER_FIELD_CREATED',
    entityType: 'Field',
    entityId: id,
    afterData: { code, name: data.name, farmerId: farmer.id, district: conv.village.district, ...conv },
  });

  const rows = await listFarmerFields({ user, requestedFarmerId });
  return rows.items.find((f) => f.id === id) || { id, code, ...conv };
}

export async function updateFarmerField({ user, requestedFarmerId = null, fieldId, data, req }) {
  const { farmer } = await resolveFarmerContext(user, requestedFarmerId);

  const existingRows = await prisma.$queryRaw`
    SELECT id, code, name, farmer_id AS "farmerId", village_id AS "villageId",
           original_area AS "originalArea", original_unit::text AS "originalUnit",
           crop_type AS "cropType", latitude, longitude, access_instructions AS "accessInstructions"
    FROM "fields"
    WHERE id = ${fieldId}::uuid AND is_active = true
    LIMIT 1
  `;
  if (!existingRows.length) throw Errors.notFound('Field not found', 'FIELD_NOT_FOUND');
  const existing = existingRows[0];
  if (existing.farmerId !== farmer.id) {
    throw Errors.forbidden('You can only update your own registered fields.', 'FIELD_ACCESS_DENIED');
  }

  const villageId = data.villageId || existing.villageId;
  const originalUnit = data.originalUnit || existing.originalUnit;
  const originalArea = data.originalArea ?? Number(existing.originalArea);
  const name = data.name || existing.name;

  // Duplicate check when renaming/moving village
  const dup = await prisma.$queryRaw`
    SELECT id, code FROM "fields"
    WHERE farmer_id = ${farmer.id}::uuid
      AND village_id = ${villageId}::uuid
      AND LOWER(TRIM(name)) = LOWER(TRIM(${name}))
      AND id <> ${fieldId}::uuid
      AND is_active = true
    LIMIT 1
  `;
  if (dup.length) {
    throw Errors.conflict(`Another field named "${name}" (${dup[0].code}) already exists in this village.`, 'DUPLICATE_FIELD_NAME');
  }

  const conv = await resolveDistrictConversion(villageId, originalUnit, originalArea);

  await prisma.$executeRaw`
    UPDATE "fields"
    SET name = ${name},
        village_id = ${villageId}::uuid,
        original_area = ${conv.originalArea}::numeric,
        original_unit = ${conv.originalUnit}::"LandUnit",
        conversion_factor = ${conv.conversionFactor}::numeric,
        standardized_acres = ${conv.standardizedAcres}::numeric,
        crop_type = ${data.cropType !== undefined ? data.cropType : existing.cropType},
        latitude = ${data.latitude !== undefined ? (data.latitude != null ? Number(data.latitude) : null) : existing.latitude}::numeric,
        longitude = ${data.longitude !== undefined ? (data.longitude != null ? Number(data.longitude) : null) : existing.longitude}::numeric,
        access_instructions = ${data.accessInstructions !== undefined ? data.accessInstructions : existing.accessInstructions},
        updated_at = NOW()
    WHERE id = ${fieldId}::uuid AND farmer_id = ${farmer.id}::uuid
  `;

  await recordAuditLog({
    req,
    action: 'FARMER_FIELD_UPDATED',
    entityType: 'Field',
    entityId: fieldId,
    beforeData: existing,
    afterData: { name, villageId, ...conv },
  });

  const rows = await listFarmerFields({ user, requestedFarmerId });
  return rows.items.find((f) => f.id === fieldId);
}

// ============================================================
// 3. BOOK EQUIPMENT (Catalog, Estimate, Individual & Group)
// ============================================================

export async function listFarmerServices({ user, requestedFarmerId = null }) {
  const { farmer, tables } = await resolveFarmerContext(user, requestedFarmerId);
  if (!tables.has('rental_services')) return { items: [] };

  const services = await prisma.$queryRaw`
    SELECT id, code, name, description, billing_unit::text AS "billingUnit",
           standard_rate AS "standardRate", includes_operator AS "includesOperator",
           includes_fuel AS "includesFuel", default_deposit_amount AS "defaultDepositAmount",
           productivity_per_hour AS "productivityPerHour", default_setup_minutes AS "defaultSetupMinutes",
           is_rate_configured AS "isRateConfigured"
    FROM "rental_services"
    WHERE is_active = true
    ORDER BY code ASC
  `;

  // Enrich with farmer's active negotiated group rate if applicable
  const items = [];
  for (const s of services) {
    const resolved = await resolveServiceRateForFarmer({
      serviceId: s.id,
      farmerId: farmer.id,
      effectiveDate: new Date(),
    });
    items.push({
      ...s,
      standardRate: s.standardRate != null ? Number(s.standardRate) : null,
      defaultDepositAmount: s.defaultDepositAmount != null ? Number(s.defaultDepositAmount) : null,
      productivityPerHour: s.productivityPerHour != null ? Number(s.productivityPerHour) : null,
      resolvedRate: resolved,
    });
  }

  return { items };
}

export async function listFarmerGroups({ user, requestedFarmerId = null }) {
  const { farmer, tables } = await resolveFarmerContext(user, requestedFarmerId);
  if (!tables.has('farmer_groups')) return { items: [] };

  const groups = await prisma.$queryRaw`
    SELECT g.id, g.code, g.name, g.village_id AS "villageId",
           g.representative_name AS "representativeName",
           g.representative_phone AS "representativePhone",
           v.name AS "villageName", v.district
    FROM "farmer_groups" g
    JOIN "farmer_group_members" gm ON gm.group_id = g.id
    LEFT JOIN "villages" v ON v.id = g.village_id
    WHERE gm.farmer_id = ${farmer.id}::uuid AND gm.is_active = true AND g.is_active = true
    ORDER BY g.name ASC
  `;

  const enriched = [];
  for (const g of groups) {
    const [members, rates] = await Promise.all([
      prisma.$queryRaw`
        SELECT f.id, f.code, f.full_name AS "fullName", f.phone
        FROM "farmer_group_members" gm
        JOIN "farmers" f ON f.id = gm.farmer_id
        WHERE gm.group_id = ${g.id}::uuid AND gm.is_active = true
        ORDER BY f.full_name ASC
      `,
      prisma.$queryRaw`
        SELECT gr.id, gr.service_id AS "serviceId", gr.agreed_rate AS "agreedRate",
               gr.billing_unit::text AS "billingUnit", rs.name AS "serviceName", rs.code AS "serviceCode"
        FROM "group_rates" gr
        JOIN "rental_services" rs ON rs.id = gr.service_id
        WHERE gr.group_id = ${g.id}::uuid AND gr.is_active = true
          AND (gr.effective_to IS NULL OR gr.effective_to >= NOW())
      `,
    ]);

    const memberIds = members.map((m) => m.id);
    const fields = memberIds.length
      ? await prisma.$queryRaw`
          SELECT id, code, name, farmer_id AS "farmerId", standardized_acres AS "standardizedAcres", crop_type AS "cropType"
          FROM "fields"
          WHERE farmer_id = ANY(${memberIds}::uuid[]) AND is_active = true
        `
      : [];

    enriched.push({
      ...g,
      isRepresentative: normalizePhone(g.representativePhone) === normalizePhone(farmer.phone),
      members: members.map((m) => ({
        ...m,
        fields: fields
          .filter((fl) => fl.farmerId === m.id)
          .map((fl) => ({ ...fl, standardizedAcres: Number(fl.standardizedAcres) })),
      })),
      rates: rates.map((r) => ({ ...r, agreedRate: Number(r.agreedRate) })),
    });
  }

  return { items: enriched };
}

export async function estimateFarmerBooking({ user, requestedFarmerId = null, data }) {
  const { farmer } = await resolveFarmerContext(user, requestedFarmerId);
  const effDate = data.requestedStart ? new Date(data.requestedStart) : new Date();
  const rate = await resolveServiceRateForFarmer({
    serviceId: data.serviceId,
    groupId: data.groupId || null,
    farmerId: farmer.id,
    effectiveDate: Number.isNaN(effDate.getTime()) ? new Date() : effDate,
  });

  let qty = data.estimatedQuantity ? toDecimal(data.estimatedQuantity) : null;
  if (!qty && data.fieldId) {
    const fRows = await prisma.$queryRaw`
      SELECT standardized_acres AS "standardizedAcres", farmer_id AS "farmerId"
      FROM "fields" WHERE id = ${data.fieldId}::uuid LIMIT 1
    `;
    if (fRows.length && fRows[0].farmerId !== farmer.id) {
      throw Errors.forbidden('Selected field does not belong to you.', 'FIELD_ACCESS_DENIED');
    }
    if (fRows.length) {
      const acres = toDecimal(fRows[0].standardizedAcres);
      qty = rate.billingUnit === 'PER_HOUR' && rate.productivityPerHour
        ? acres.div(rate.productivityPerHour).toDecimalPlaces(2)
        : acres;
    }
  }
  const finalQty = qty && qty.gt(ZERO) ? qty : toDecimal(1);
  const estAmount = rate.isConfigured && rate.appliedRate !== null
    ? roundMoney(toDecimal(rate.appliedRate).mul(finalQty)).toFixed(2)
    : null;

  return {
    rate,
    estimatedQuantity: Number(finalQty.toFixed(3)),
    estimatedDurationMins: estimateDurationMinutes(rate, finalQty),
    estimatedAmount: estAmount !== null ? Number(estAmount) : null,
    securityDeposit: rate.defaultDepositAmount !== null ? Number(rate.defaultDepositAmount) : null,
    note: rate.isConfigured
      ? 'Estimate only. Final invoice is generated strictly from verified actual work after job completion.'
      : 'Rate is configurable and must be approved by Dharti Agri Rentals before confirmation.',
  };
}

export async function createFarmerBookingRequest({ user, requestedFarmerId = null, data, req }) {
  const { farmer, lang } = await resolveFarmerContext(user, requestedFarmerId);

  if (data.idempotencyKey) {
    const existing = await prisma.$queryRaw`
      SELECT id, code, status::text AS status FROM "bookings"
      WHERE idempotency_key = ${data.idempotencyKey} LIMIT 1
    `;
    if (existing.length) {
      return { deduplicated: true, booking: existing[0] };
    }
  }

  const fieldRows = await prisma.$queryRaw`
    SELECT id, name, farmer_id AS "farmerId", village_id AS "villageId",
           standardized_acres AS "standardizedAcres", crop_type AS "cropType"
    FROM "fields" WHERE id = ${data.fieldId}::uuid AND is_active = true LIMIT 1
  `;
  if (!fieldRows.length) throw Errors.notFound('Field not found', 'FIELD_NOT_FOUND');
  if (fieldRows[0].farmerId !== farmer.id) {
    throw Errors.forbidden('Selected field does not belong to you.', 'FIELD_ACCESS_DENIED');
  }

  const start = new Date(data.requestedStart);
  if (Number.isNaN(start.getTime())) {
    throw Errors.badRequest('Invalid preferred date/time', 'INVALID_DATE');
  }

  // Duplicate booking prevention for same farmer + field + service + same calendar day
  const startParts = getIstDateParts(start);
  const dayStart = istMidnightToUtc(startParts.year, startParts.month, startParts.day);
  const dayEnd = new Date(dayStart.getTime() + MS_PER_DAY);

  const dupRows = await prisma.$queryRaw`
    SELECT id, code, status::text AS status FROM "bookings"
    WHERE farmer_id = ${farmer.id}::uuid
      AND field_id = ${data.fieldId}::uuid
      AND service_id = ${data.serviceId}::uuid
      AND status::text NOT IN ('CANCELLED', 'COMPLETED')
      AND requested_start >= ${dayStart}
      AND requested_start < ${dayEnd}
    LIMIT 1
  `;
  if (dupRows.length) {
    throw Errors.conflict(
      `A booking (${dupRows[0].code}) for this field and service on the selected date already exists.`,
      'DUPLICATE_BOOKING_SUBMISSION',
      { existingBookingId: dupRows[0].id, code: dupRows[0].code }
    );
  }

  const resolvedRate = await resolveServiceRateForFarmer({
    serviceId: data.serviceId,
    farmerId: farmer.id,
    effectiveDate: start,
  });

  const estQty = toDecimal(data.estimatedQuantity);
  const durationMins = estimateDurationMinutes(resolvedRate, estQty);
  const end = new Date(start.getTime() + durationMins * 60000);
  const bookingId = crypto.randomUUID();
  const bookingCode = generateBusinessCode('BKG');

  await prisma.$transaction(async (tx) => {
    const qMaxRows = await tx.$queryRaw`
      SELECT COALESCE(MAX(queue_position), 0)::int AS "maxPos" FROM "booking_queue"
    `;
    const nextQueuePos = Number(qMaxRows[0]?.maxPos || 0) + 1;

    await tx.$executeRaw`
      INSERT INTO "bookings" (
        id, code, booking_type, status, farmer_id, field_id, service_id,
        estimated_quantity, estimated_duration_mins, setup_minutes,
        requested_start, requested_end, original_request_at,
        notes, idempotency_key, created_by_user_id, created_at, updated_at
      )
      VALUES (
        ${bookingId}::uuid, ${bookingCode}, 'DIRECT'::"BookingType", 'PENDING'::"BookingStatus",
        ${farmer.id}::uuid, ${data.fieldId}::uuid, ${data.serviceId}::uuid,
        ${estQty.toFixed(4)}::numeric, ${durationMins}::int, ${resolvedRate.defaultSetupMinutes}::int,
        ${start}, ${end}, NOW(),
        ${[data.cropType ? `Crop: ${data.cropType}` : null, data.notes || null].filter(Boolean).join(' · ') || null},
        ${data.idempotencyKey || null}, ${user.id}, NOW(), NOW()
      )
    `;

    await tx.$executeRaw`
      INSERT INTO "booking_queue" (
        id, booking_id, original_request_at, queue_position, priority_score, status, created_at, updated_at
      )
      VALUES (
        ${crypto.randomUUID()}::uuid, ${bookingId}::uuid, NOW(), ${nextQueuePos}::int, 0,
        'QUEUED'::"QueueStatus", NOW(), NOW()
      )
    `;

    if (resolvedRate.isConfigured && resolvedRate.appliedRate !== null) {
      const estAmt = roundMoney(toDecimal(resolvedRate.appliedRate).mul(estQty));
      await tx.$executeRaw`
        INSERT INTO "booking_rate_snapshots" (
          id, booking_id, service_id, billing_unit, applied_rate, rate_source,
          group_rate_id, includes_operator, includes_fuel, estimated_amount, captured_at
        )
        VALUES (
          ${crypto.randomUUID()}::uuid, ${bookingId}::uuid, ${data.serviceId}::uuid,
          ${resolvedRate.billingUnit}::"service_billing_unit", ${resolvedRate.appliedRate}::numeric,
          ${resolvedRate.rateSource}, ${resolvedRate.groupRateId || null}::uuid,
          ${resolvedRate.includesOperator}, ${resolvedRate.includesFuel}, ${estAmt.toFixed(2)}::numeric, NOW()
        )
      `;
    }

    const msg = localizedMessage(
      lang,
      {
        hi: 'नमस्ते {{name}} जी, आपकी {{service}} की बुकिंग ({{code}}) प्राप्त हो गई है। कतार संख्या: #{{pos}}। पुष्टि होने पर आपको सूचित किया जाएगा।',
        gu: 'નમસ્તે {{name}}, તમારી {{service}} ની બુકિંગ ({{code}}) મળી ગઈ છે. કતાર ક્રમ: #{{pos}}. પુષ્ટિ થતાં તમને જાણ કરવામાં આવશે.',
        en: 'Hello {{name}}, your booking request {{code}} for {{service}} has been received. Fair queue position: #{{pos}}.',
      },
      { name: farmer.fullName, service: resolvedRate.serviceName, code: bookingCode, pos: nextQueuePos }
    );

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'BOOKING_REQUESTED',
        channel: 'IN_APP',
        language: lang,
        recipientType: 'FARMER',
        recipientId: farmer.id,
        recipientName: farmer.fullName,
        recipientAddress: farmer.phone,
        subject: `Booking Request ${bookingCode}`,
        message: msg,
        triggerModule: 'FARMER_PORTAL',
        sourceEntityType: 'Booking',
        sourceEntityId: bookingId,
        dedupeKey: `farmer-booking-ack:${bookingId}`,
      },
    });

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'BOOKING_REQUESTED',
        channel: 'IN_APP',
        language: 'en',
        recipientType: 'BOOKING_MANAGER',
        recipientName: 'Booking Manager',
        subject: `New Farmer Booking Request: ${bookingCode}`,
        message: `${farmer.fullName} requested ${resolvedRate.serviceName} for field "${fieldRows[0].name}" (Queue #${nextQueuePos}).`,
        triggerModule: 'FARMER_PORTAL',
        sourceEntityType: 'Booking',
        sourceEntityId: bookingId,
      },
    });

    await recordAuditLog({
      req,
      tx,
      action: 'FARMER_BOOKING_REQUESTED',
      entityType: 'Booking',
      entityId: bookingId,
      afterData: { bookingCode, farmerId: farmer.id, fieldId: data.fieldId, serviceId: data.serviceId, queuePosition: nextQueuePos },
    });
  });

  const detail = await getFarmerBookingDetail({ user, requestedFarmerId, bookingId });
  return { deduplicated: false, booking: detail };
}

export async function createFarmerGroupBookingRequest({ user, requestedFarmerId = null, data, req }) {
  const { farmer, lang } = await resolveFarmerContext(user, requestedFarmerId);

  // Confirm caller belongs to this group
  const membership = await prisma.$queryRaw`
    SELECT gm.id, g.name AS "groupName"
    FROM "farmer_group_members" gm
    JOIN "farmer_groups" g ON g.id = gm.group_id
    WHERE gm.group_id = ${data.farmerGroupId}::uuid AND gm.farmer_id = ${farmer.id}::uuid AND gm.is_active = true
    LIMIT 1
  `;
  if (!membership.length) {
    throw Errors.forbidden('You can only submit group bookings for a farmer group you belong to.', 'GROUP_ACCESS_DENIED');
  }

  const winStart = new Date(data.requestedWindowStart);
  const winEnd = new Date(data.requestedWindowEnd);
  if (Number.isNaN(winStart.getTime()) || Number.isNaN(winEnd.getTime()) || winEnd < winStart) {
    throw Errors.unprocessable('Invalid requested window dates.', 'INVALID_TIME_WINDOW');
  }

  const groupBookingId = crypto.randomUUID();
  const groupCode = generateBusinessCode('GBK');
  const totalAcres = data.members.reduce((sum, m) => sum.plus(toDecimal(m.estimatedQuantity)), ZERO);

  const createdChildren = [];

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO "group_bookings" (
        id, code, farmer_group_id, service_id, status,
        requested_window_start, requested_window_end, total_estimated_acres,
        original_request_at, notes, created_by_user_id, created_at, updated_at
      )
      VALUES (
        ${groupBookingId}::uuid, ${groupCode}, ${data.farmerGroupId}::uuid, ${data.serviceId}::uuid,
        'PENDING'::"GroupBookingStatus", ${winStart}, ${winEnd}, ${totalAcres.toFixed(4)}::numeric,
        NOW(), ${data.notes || null}, ${user.id}, NOW(), NOW()
      )
    `;

    const qMaxRows = await tx.$queryRaw`
      SELECT COALESCE(MAX(queue_position), 0)::int AS "maxPos" FROM "booking_queue"
    `;
    let nextQueuePos = Number(qMaxRows[0]?.maxPos || 0) + 1;

    for (const m of data.members) {
      // Ensure member belongs to this farmer group
      const validMember = await tx.$queryRaw`
        SELECT id FROM "farmer_group_members"
        WHERE group_id = ${data.farmerGroupId}::uuid AND farmer_id = ${m.farmerId}::uuid AND is_active = true
        LIMIT 1
      `;
      if (!validMember.length) {
        throw Errors.forbidden('All members in a group booking must belong to the selected farmer group.', 'INVALID_GROUP_MEMBER');
      }

      const validField = await tx.$queryRaw`
        SELECT id FROM "fields" WHERE id = ${m.fieldId}::uuid AND farmer_id = ${m.farmerId}::uuid AND is_active = true LIMIT 1
      `;
      if (!validField.length) {
        throw Errors.badRequest('Each member booking must reference a valid field owned by that farmer.', 'INVALID_FIELD');
      }

      const childStart = m.requestedStart ? new Date(m.requestedStart) : winStart;
      const rate = await resolveServiceRateForFarmer({
        serviceId: data.serviceId,
        groupId: data.farmerGroupId,
        farmerId: m.farmerId,
        effectiveDate: childStart,
      });
      const estQty = toDecimal(m.estimatedQuantity);
      const durMins = estimateDurationMinutes(rate, estQty);
      const childEnd = new Date(childStart.getTime() + durMins * 60000);
      const childId = crypto.randomUUID();
      const childCode = generateBusinessCode('BKG');

      await tx.$executeRaw`
        INSERT INTO "bookings" (
          id, code, booking_type, status, farmer_id, field_id, service_id, group_booking_id,
          estimated_quantity, estimated_duration_mins, setup_minutes,
          requested_start, requested_end, original_request_at,
          notes, created_by_user_id, created_at, updated_at
        )
        VALUES (
          ${childId}::uuid, ${childCode}, 'GROUP_CHILD'::"BookingType", 'PENDING'::"BookingStatus",
          ${m.farmerId}::uuid, ${m.fieldId}::uuid, ${data.serviceId}::uuid, ${groupBookingId}::uuid,
          ${estQty.toFixed(4)}::numeric, ${durMins}::int, ${rate.defaultSetupMinutes}::int,
          ${childStart}, ${childEnd}, NOW(),
          ${`Group request ${groupCode}`}, ${user.id}, NOW(), NOW()
        )
      `;

      await tx.$executeRaw`
        INSERT INTO "booking_queue" (
          id, booking_id, original_request_at, queue_position, priority_score, status, created_at, updated_at
        )
        VALUES (
          ${crypto.randomUUID()}::uuid, ${childId}::uuid, NOW(), ${nextQueuePos}::int, 0,
          'QUEUED'::"QueueStatus", NOW(), NOW()
        )
      `;

      if (rate.isConfigured && rate.appliedRate !== null) {
        await tx.$executeRaw`
          INSERT INTO "booking_rate_snapshots" (
            id, booking_id, service_id, billing_unit, applied_rate, rate_source,
            group_rate_id, includes_operator, includes_fuel, estimated_amount, captured_at
          )
          VALUES (
            ${crypto.randomUUID()}::uuid, ${childId}::uuid, ${data.serviceId}::uuid,
            ${rate.billingUnit}::"service_billing_unit", ${rate.appliedRate}::numeric,
            ${rate.rateSource}, ${rate.groupRateId || null}::uuid,
            ${rate.includesOperator}, ${rate.includesFuel},
            ${roundMoney(toDecimal(rate.appliedRate).mul(estQty)).toFixed(2)}::numeric, NOW()
          )
        `;
      }

      createdChildren.push({ id: childId, code: childCode, farmerId: m.farmerId, queuePosition: nextQueuePos });
      nextQueuePos += 1;
    }

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'GROUP_BOOKING_REQUESTED',
        channel: 'IN_APP',
        language: lang,
        recipientType: 'BOOKING_MANAGER',
        recipientName: 'Booking Manager',
        subject: `Group Booking ${groupCode}`,
        message: `${membership[0].groupName}: ${createdChildren.length} member booking requests submitted by ${farmer.fullName}.`,
        triggerModule: 'FARMER_PORTAL',
        sourceEntityType: 'GroupBooking',
        sourceEntityId: groupBookingId,
      },
    });

    await recordAuditLog({
      req,
      tx,
      action: 'FARMER_GROUP_BOOKING_REQUESTED',
      entityType: 'GroupBooking',
      entityId: groupBookingId,
      afterData: { groupCode, memberCount: createdChildren.length, totalAcres: totalAcres.toFixed(2) },
    });
  });

  return {
    groupBooking: { id: groupBookingId, code: groupCode, memberCount: createdChildren.length, totalAcres: Number(totalAcres.toFixed(2)) },
    childBookings: createdChildren,
  };
}

// ============================================================
// 4. MY BOOKINGS & LIVE TRACKING
// ============================================================

export async function listFarmerBookings({ user, requestedFarmerId = null, status = null }) {
  const { farmer, tables } = await resolveFarmerContext(user, requestedFarmerId);
  if (!tables.has('bookings')) return { items: [] };

  const bookings = await prisma.$queryRaw`
    SELECT b.id, b.code, b.booking_type::text AS "bookingType", b.status::text AS status,
           b.farmer_id AS "farmerId", b.field_id AS "fieldId", b.service_id AS "serviceId",
           b.group_booking_id AS "groupBookingId", b.estimated_quantity AS "estimatedQuantity",
           b.estimated_duration_mins AS "estimatedDurationMins",
           b.requested_start AS "requestedStart", b.requested_end AS "requestedEnd",
           b.original_request_at AS "originalRequestAt",
           b.actual_completed_at AS "actualCompletedAt",
           b.cancellation_reason AS "cancellationReason",
           b.notes, b.created_at AS "createdAt",
           fl.name AS "fieldName", fl.code AS "fieldCode", fl.standardized_acres AS "standardizedAcres",
           v.name AS "villageName", v.district,
           rs.code AS "serviceCode", rs.name AS "serviceName", rs.billing_unit::text AS "billingUnit",
           brs.applied_rate AS "appliedRate", brs.rate_source AS "rateSource", brs.estimated_amount AS "estimatedAmount",
           bq.queue_position AS "queuePosition", bq.status::text AS "queueStatus", bq.waitlist_reason AS "waitlistReason",
           gb.code AS "groupBookingCode"
    FROM "bookings" b
    LEFT JOIN "fields" fl ON fl.id = b.field_id
    LEFT JOIN "villages" v ON v.id = fl.village_id
    LEFT JOIN "rental_services" rs ON rs.id = b.service_id
    LEFT JOIN "booking_rate_snapshots" brs ON brs.booking_id = b.id
    LEFT JOIN "booking_queue" bq ON bq.booking_id = b.id
    LEFT JOIN "group_bookings" gb ON gb.id = b.group_booking_id
    WHERE b.farmer_id = ${farmer.id}::uuid
    ORDER BY b.created_at DESC
  `;

  if (!bookings.length) return { items: [] };

  const bookingIds = bookings.map((b) => b.id);

  const [allocations, reschedules, jobs, pendingReschedReqs] = await Promise.all([
    tables.has('resource_allocations')
      ? prisma.$queryRaw`
          SELECT booking_id AS "bookingId", resource_type::text AS "resourceType",
                 resource_label AS "resourceLabel", resource_kind::text AS "resourceKind",
                 start_time AS "startTime", end_time AS "endTime", status::text AS status
          FROM "resource_allocations"
          WHERE booking_id = ANY(${bookingIds}::uuid[]) AND status::text = 'ACTIVE'
          ORDER BY start_time ASC
        `
      : Promise.resolve([]),
    tables.has('reschedule_history')
      ? prisma.$queryRaw`
          SELECT booking_id AS "bookingId", trigger::text AS trigger,
                 previous_start AS "previousStart", new_start AS "newStart",
                 reason, preserved_priority AS "preservedPriority", preserved_rate AS "preservedRate",
                 created_at AS "createdAt"
          FROM "reschedule_history"
          WHERE booking_id = ANY(${bookingIds}::uuid[])
          ORDER BY created_at DESC
        `
      : Promise.resolve([]),
    tables.has('jobs')
      ? prisma.job.findMany({
          where: { bookingId: { in: bookingIds } },
          include: { verification: { select: { status: true, verifiedAt: true, disputeReason: true } } },
        })
      : Promise.resolve([]),
    tables.has('farmer_reschedule_requests')
      ? prisma.$queryRaw`
          SELECT booking_id AS "bookingId", request_code AS "requestCode",
                 requested_start AS "requestedStart", reason, status, created_at AS "createdAt"
          FROM "farmer_reschedule_requests"
          WHERE booking_id = ANY(${bookingIds}::uuid[]) AND status = 'PENDING'
          ORDER BY created_at DESC
        `
      : Promise.resolve([]),
  ]);

  const items = bookings.map((b) => {
    const bAllocs = allocations.filter((a) => a.bookingId === b.id);
    const bRescheds = reschedules.filter((r) => r.bookingId === b.id);
    const bJob = jobs.find((j) => j.bookingId === b.id) || null;
    const bReq = pendingReschedReqs.find((r) => r.bookingId === b.id) || null;

    const assignedEquipment = bAllocs
      .filter((a) => a.resourceType === 'EQUIPMENT')
      .map((a) => ({ label: a.resourceLabel, kind: a.resourceKind }));
    const assignedOperator =
      bAllocs.find((a) => a.resourceType === 'OPERATOR')?.resourceLabel ||
      bJob?.operatorNameSnapshot ||
      null;

    const weatherDelay = bRescheds.find((r) => r.trigger === 'WEATHER') || null;
    const breakdownUpdate = bRescheds.find((r) => r.trigger === 'BREAKDOWN') || null;

    const lifecycleStatus = mapFarmerLifecycleStatus({
      bookingStatus: b.status,
      hasActiveAllocation: bAllocs.length > 0,
      jobStatus: bJob?.status,
      verificationStatus: bJob?.verification?.status,
    });

    return {
      ...b,
      estimatedQuantity: Number(b.estimatedQuantity),
      standardizedAcres: b.standardizedAcres != null ? Number(b.standardizedAcres) : null,
      appliedRate: b.appliedRate != null ? Number(b.appliedRate) : null,
      estimatedAmount: b.estimatedAmount != null ? Number(b.estimatedAmount) : null,
      lifecycleStatus,
      assignedEquipment,
      assignedOperator,
      job: bJob
        ? {
            id: bJob.id,
            jobNumber: bJob.jobNumber,
            status: bJob.status,
            operatorName: bJob.operatorNameSnapshot,
            verificationStatus: bJob.verification?.status || null,
          }
        : null,
      weatherDelay,
      breakdownUpdate,
      rescheduleHistory: bRescheds,
      pendingRescheduleRequest: bReq,
    };
  });

  return {
    items: status ? items.filter((i) => i.lifecycleStatus === String(status).toUpperCase()) : items,
  };
}

export async function getFarmerBookingDetail({ user, requestedFarmerId = null, bookingId }) {
  const { items } = await listFarmerBookings({ user, requestedFarmerId });
  const match = items.find((b) => b.id === bookingId);
  if (!match) throw Errors.notFound('Booking not found for this farmer account.', 'BOOKING_NOT_FOUND');
  return match;
}

export async function cancelFarmerBooking({ user, requestedFarmerId = null, bookingId, reason, req }) {
  const { farmer, lang } = await resolveFarmerContext(user, requestedFarmerId);

  const bRows = await prisma.$queryRaw`
    SELECT id, code, farmer_id AS "farmerId", status::text AS status
    FROM "bookings" WHERE id = ${bookingId}::uuid LIMIT 1
  `;
  if (!bRows.length) throw Errors.notFound('Booking not found', 'BOOKING_NOT_FOUND');
  const booking = bRows[0];
  if (booking.farmerId !== farmer.id) {
    throw Errors.forbidden('You can only cancel your own bookings.', 'BOOKING_ACCESS_DENIED');
  }
  if (['IN_PROGRESS', 'COMPLETED', 'CANCELLED'].includes(booking.status)) {
    throw Errors.unprocessable(
      `Bookings in ${booking.status} status cannot be cancelled directly. Please contact support.`,
      'INVALID_BOOKING_CANCELLATION'
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      UPDATE "bookings"
      SET status = 'CANCELLED'::"BookingStatus",
          cancellation_reason = ${reason},
          updated_at = NOW()
      WHERE id = ${bookingId}::uuid
    `;
    await tx.$executeRaw`
      UPDATE "booking_queue"
      SET status = 'CANCELLED'::"QueueStatus", updated_at = NOW()
      WHERE booking_id = ${bookingId}::uuid
    `;
    await tx.$executeRaw`
      UPDATE "resource_allocations"
      SET status = 'CANCELLED'::"resource_allocation_status", updated_at = NOW()
      WHERE booking_id = ${bookingId}::uuid AND status::text = 'ACTIVE'
    `;
    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'BOOKING_CANCELLED',
        channel: 'IN_APP',
        language: lang,
        recipientType: 'FARMER',
        recipientId: farmer.id,
        recipientName: farmer.fullName,
        subject: `Booking Cancelled: ${booking.code}`,
        message: localizedMessage(
          lang,
          {
            hi: 'आपकी बुकिंग {{code}} रद्द कर दी गई है। कारण: {{reason}}।',
            gu: 'તમારી બુકિંગ {{code}} રદ કરવામાં આવી છે. કારણ: {{reason}}.',
            en: 'Your booking {{code}} has been cancelled. Reason: {{reason}}.',
          },
          { code: booking.code, reason }
        ),
        triggerModule: 'FARMER_PORTAL',
        sourceEntityType: 'Booking',
        sourceEntityId: bookingId,
      },
    });
    await recordAuditLog({
      req,
      tx,
      action: 'FARMER_BOOKING_CANCELLED',
      entityType: 'Booking',
      entityId: bookingId,
      afterData: { code: booking.code, reason },
    });
  });

  return getFarmerBookingDetail({ user, requestedFarmerId, bookingId });
}

export async function requestFarmerBookingReschedule({ user, requestedFarmerId = null, bookingId, data, req }) {
  const { farmer, lang } = await resolveFarmerContext(user, requestedFarmerId);

  const bRows = await prisma.$queryRaw`
    SELECT id, code, farmer_id AS "farmerId", status::text AS status, requested_start AS "requestedStart"
    FROM "bookings" WHERE id = ${bookingId}::uuid LIMIT 1
  `;
  if (!bRows.length) throw Errors.notFound('Booking not found', 'BOOKING_NOT_FOUND');
  const booking = bRows[0];
  if (booking.farmerId !== farmer.id) {
    throw Errors.forbidden('You can only request rescheduling for your own bookings.', 'BOOKING_ACCESS_DENIED');
  }
  if (['COMPLETED', 'CANCELLED', 'IN_PROGRESS'].includes(booking.status)) {
    throw Errors.unprocessable(`Cannot reschedule a booking in ${booking.status} status.`, 'INVALID_RESCHEDULE_STAGE');
  }

  const requestedStart = new Date(data.requestedStart);
  if (Number.isNaN(requestedStart.getTime())) {
    throw Errors.badRequest('Invalid requestedStart date', 'INVALID_DATE');
  }

  const reqId = crypto.randomUUID();
  const reqCode = generateBusinessCode('RSC');

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO "farmer_reschedule_requests" (
        id, request_code, booking_id, farmer_id, current_start, requested_start, reason, status, created_at, updated_at
      )
      VALUES (
        ${reqId}::uuid, ${reqCode}, ${bookingId}::uuid, ${farmer.id}::uuid,
        ${booking.requestedStart}, ${requestedStart}, ${data.reason}, 'PENDING', NOW(), NOW()
      )
    `;

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'RESCHEDULE_REQUESTED',
        channel: 'IN_APP',
        language: 'en',
        recipientType: 'FLEET_MANAGER',
        recipientName: 'Fleet Manager',
        subject: `Reschedule Request ${reqCode} (${booking.code})`,
        message: `${farmer.fullName} requested rescheduling booking ${booking.code} to ${requestedStart.toISOString()}. Reason: ${data.reason}`,
        triggerModule: 'FARMER_PORTAL',
        sourceEntityType: 'Booking',
        sourceEntityId: bookingId,
      },
    });

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'RESCHEDULE_REQUESTED',
        channel: 'IN_APP',
        language: lang,
        recipientType: 'FARMER',
        recipientId: farmer.id,
        recipientName: farmer.fullName,
        subject: `Reschedule Request ${reqCode}`,
        message: localizedMessage(
          lang,
          {
            hi: 'आपकी बुकिंग {{code}} के समय परिवर्तन का अनुरोध ({{reqCode}}) भेज दिया गया है। पुष्टि होने पर आपको सूचित किया जाएगा।',
            gu: 'તમારી બુકિંગ {{code}} માટે સમય બદલવાની વિનંતી ({{reqCode}}) મોકલાઈ ગઈ છે. પુષ્ટિ થતાં જાણ કરવામાં આવશે.',
            en: 'Reschedule request {{reqCode}} for booking {{code}} has been submitted. Our fleet manager will confirm availability.',
          },
          { code: booking.code, reqCode }
        ),
        triggerModule: 'FARMER_PORTAL',
        sourceEntityType: 'Booking',
        sourceEntityId: bookingId,
      },
    });
  });

  return { id: reqId, requestCode: reqCode, status: 'PENDING', bookingCode: booking.code, requestedStart };
}

// ============================================================
// 5. WORK VERIFICATION (Reuses Ritesh's Operator Module Tables)
// ============================================================

export async function listFarmerWorkVerifications({ user, requestedFarmerId = null }) {
  const { farmer, tables } = await resolveFarmerContext(user, requestedFarmerId);
  if (!tables.has('jobs')) return { items: [] };

  const jobs = await prisma.job.findMany({
    where: { farmerId: farmer.id },
    include: {
      resources: true,
      meterReadings: { orderBy: { createdAt: 'asc' } },
      areaMeasurements: { orderBy: { recordedAt: 'desc' }, take: 1 },
      downtimes: { orderBy: { startTime: 'asc' } },
      photos: { orderBy: { uploadedAt: 'desc' } },
      verification: true,
      approvedWorkHours: { orderBy: { createdAt: 'desc' }, take: 1 },
      disputes: { orderBy: { createdAt: 'desc' } },
    },
    orderBy: { createdAt: 'desc' },
  });

  return {
    items: jobs.map((j) => {
      const work = j.approvedWorkHours[0] || null;
      const area = j.areaMeasurements[0] || null;
      const mr = j.meterReadings[0] || null;
      const lastMr = j.meterReadings[j.meterReadings.length - 1] || mr;

      const engineHours = work ? Number(work.engineHours) : 0;
      const nonBillableDowntime = work ? Number(work.approvedNonBillableDowntimeHrs) : 0;
      const billableHours = work ? Number(work.approvedBillableHours) : 0;
      const actualAreaAcres = area
        ? Number(area.actualAreaAcres)
        : j.verification
        ? Number(j.verification.actualAreaAcres)
        : Number(j.estimatedAcres);

      const rate = Number(j.appliedRateSnapshot);
      const calculatedCharge = work
        ? Number(work.expectedChargeAmount)
        : j.billingUnit === 'HOUR'
        ? moneyNum(roundMoney(toDecimal(billableHours).mul(toDecimal(rate))))
        : j.billingUnit === 'ACRE'
        ? moneyNum(roundMoney(toDecimal(actualAreaAcres).mul(toDecimal(rate))))
        : rate;

      return {
        id: j.id,
        jobNumber: j.jobNumber,
        bookingId: j.bookingId,
        bookingRef: j.bookingRef,
        fieldName: j.fieldNameSnapshot,
        villageName: j.villageNameSnapshot,
        cropType: j.cropType,
        rentalServiceName: j.rentalServiceName,
        rentalServiceCode: j.rentalServiceCode,
        billingUnit: j.billingUnit,
        operatorName: j.operatorNameSnapshot,
        status: j.status,
        completedAt: j.completedAt,
        appliedRate: rate,
        startMeterReading: mr?.startReading != null ? Number(mr.startReading) : null,
        endMeterReading: lastMr?.endReading != null ? Number(lastMr.endReading) : null,
        engineHours,
        totalDowntimeHours: work ? Number(work.totalDowntimeHours) : 0,
        approvedNonBillableHours: nonBillableDowntime,
        approvedBillableHours: billableHours,
        estimatedAcres: Number(j.estimatedAcres),
        actualAreaAcres,
        calculatedCharge,
        downtimes: j.downtimes.map((d) => ({
          id: d.id,
          reason: d.reason,
          durationHours: Number(d.durationHours),
          approvalStatus: d.approvalStatus,
          treatment: d.approvedTreatment || d.proposedTreatment,
          notes: d.notes,
        })),
        photos: j.photos.map((p) => ({
          id: p.id,
          category: p.category,
          fileUrl: p.fileUrl,
          caption: p.caption,
          uploadedAt: p.uploadedAt,
          isLocked: p.isLockedAfterVerification,
        })),
        verification: j.verification
          ? {
              id: j.verification.id,
              verificationCode: j.verification.verificationCode,
              status: j.verification.status,
              farmerAcknowledged: j.verification.farmerAcknowledged,
              verifiedAt: j.verification.verifiedAt,
              disputeCategory: j.verification.disputeCategory,
              disputeReason: j.verification.disputeReason,
              expectedChargeAmount: Number(j.verification.expectedChargeAmount),
            }
          : null,
        disputes: j.disputes,
        canVerify:
          ['IN_PROGRESS', 'PENDING_VERIFICATION', 'PAUSED', 'COMPLETED'].includes(j.status) &&
          j.verification?.status !== 'VERIFIED' &&
          j.verification?.status !== 'DISPUTED',
        resources: j.resources.map((r) => ({
          label: r.equipmentNameSnapshot || r.equipmentCodeSnapshot || r.resourceRole,
          role: r.resourceRole,
        })),
      };
    }),
  };
}

export async function confirmFarmerWork({ user, requestedFarmerId = null, jobId, data, req }) {
  const { farmer, lang } = await resolveFarmerContext(user, requestedFarmerId);

  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: { verification: true, photos: true },
  });
  if (!job) throw Errors.notFound('Field job not found', 'JOB_NOT_FOUND');
  if (job.farmerId !== farmer.id) {
    throw Errors.forbidden('You can only confirm work done on your own fields.', 'JOB_ACCESS_DENIED');
  }
  if (job.verification?.status === 'VERIFIED') {
    return { alreadyVerified: true, verification: job.verification };
  }
  if (job.verification?.status === 'DISPUTED') {
    throw Errors.unprocessable(
      'This job currently has an open dispute awaiting manager review.',
      'DISPUTE_PENDING_REVIEW'
    );
  }
  if (!['PENDING_VERIFICATION', 'IN_PROGRESS', 'PAUSED', 'COMPLETED'].includes(job.status)) {
    throw Errors.unprocessable(`Job is not ready for farmer verification (status: ${job.status}).`, 'INVALID_VERIFICATION_STAGE');
  }

  const verification = await prisma.$transaction(async (tx) => {
    const summary = await recalculateJobWorkHours(job.id, tx);
    const latestArea = await tx.jobAreaMeasurement.findFirst({
      where: { jobId: job.id },
      orderBy: { recordedAt: 'desc' },
    });
    const now = new Date();
    const history = Array.isArray(job.verification?.approvalHistory) ? [...job.verification.approvalHistory] : [];
    history.push({
      action: 'VERIFIED',
      actorId: user.id,
      actorName: farmer.fullName,
      actorRole: ROLES.FARMER,
      method: 'FARMER_PORTAL_CONFIRMATION',
      reason: data.notes || 'Confirmed by farmer via portal',
      timestamp: now.toISOString(),
    });

    const verCode = job.verification?.verificationCode || generateBusinessCode('VER');
    const saved = await tx.jobVerification.upsert({
      where: { jobId: job.id },
      update: {
        status: 'VERIFIED',
        verificationMethod: 'FARMER_PORTAL',
        farmerAcknowledged: true,
        farmerSignatureData: data.signatureData || null,
        verificationNotes: data.notes || null,
        verifiedAt: now,
        approvalHistory: history,
        actualAreaAcres: latestArea?.actualAreaAcres ?? job.estimatedAcres,
        approvedBillableHours: summary?.approvedBillableHours ?? ZERO,
        approvedDowntimeHours: summary?.approvedNonBillableDowntimeHrs ?? ZERO,
        expectedChargeAmount: summary?.expectedChargeAmount ?? ZERO,
      },
      create: {
        jobId: job.id,
        verificationCode: verCode,
        status: 'VERIFIED',
        verificationMethod: 'FARMER_PORTAL',
        farmerAcknowledged: true,
        farmerNameSnapshot: job.farmerNameSnapshot,
        actualAreaAcres: latestArea?.actualAreaAcres ?? job.estimatedAcres,
        approvedBillableHours: summary?.approvedBillableHours ?? ZERO,
        approvedDowntimeHours: summary?.approvedNonBillableDowntimeHrs ?? ZERO,
        appliedRateSnapshot: job.appliedRateSnapshot,
        expectedChargeAmount: summary?.expectedChargeAmount ?? ZERO,
        farmerSignatureData: data.signatureData || null,
        verificationNotes: data.notes || null,
        verifiedAt: now,
        approvalHistory: history,
      },
    });

    await tx.jobPhoto.updateMany({
      where: { jobId: job.id },
      data: { isLockedAfterVerification: true },
    });

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'JOB_VERIFIED_BY_FARMER',
        channel: 'IN_APP',
        language: 'en',
        recipientType: 'ACCOUNTANT',
        recipientName: 'Accountant',
        subject: `Work Verified for Billing: ${job.jobNumber}`,
        message: `${farmer.fullName} confirmed work on job ${job.jobNumber} (${job.rentalServiceName}). Verified amount: ₹${saved.expectedChargeAmount}. Ready for invoicing.`,
        triggerModule: 'FARMER_PORTAL',
        sourceEntityType: 'JobVerification',
        sourceEntityId: saved.id,
      },
    });

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'JOB_VERIFIED_BY_FARMER',
        channel: 'IN_APP',
        language: lang,
        recipientType: 'FARMER',
        recipientId: farmer.id,
        recipientName: farmer.fullName,
        subject: `Work Confirmed: ${job.jobNumber}`,
        message: localizedMessage(
          lang,
          {
            hi: 'कार्य {{job}} की पुष्टि करने के लिए धन्यवाद। अंतिम बिल शीघ्र ही आपके डिजिटल खाता में जोड़ दिया जाएगा।',
            gu: 'કામ {{job}} ની પુષ્ટિ કરવા બદલ આભાર. અંતિમ બિલ ટૂંક સમયમાં તમારા ડિજિટલ ખાતામાં ઉમેરાશે.',
            en: 'Thank you for confirming job {{job}}. Your final invoice will be generated from the verified measurements.',
          },
          { job: job.jobNumber }
        ),
        triggerModule: 'FARMER_PORTAL',
        sourceEntityType: 'JobVerification',
        sourceEntityId: saved.id,
      },
    });

    await recordAuditLog({
      req,
      tx,
      action: 'FARMER_JOB_VERIFIED',
      entityType: 'JobVerification',
      entityId: saved.id,
      afterData: { jobId: job.id, jobNumber: job.jobNumber, expectedChargeAmount: String(saved.expectedChargeAmount) },
    });

    return saved;
  });

  return { alreadyVerified: false, verification };
}

export async function disputeFarmerWork({ user, requestedFarmerId = null, jobId, data, req }) {
  const { farmer, lang } = await resolveFarmerContext(user, requestedFarmerId);

  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: { verification: true, photos: true, areaMeasurements: { orderBy: { recordedAt: 'desc' }, take: 1 } },
  });
  if (!job) throw Errors.notFound('Field job not found', 'JOB_NOT_FOUND');
  if (job.farmerId !== farmer.id) {
    throw Errors.forbidden('You can only raise disputes for your own fields.', 'JOB_ACCESS_DENIED');
  }
  if (job.verification?.status === 'VERIFIED') {
    throw Errors.unprocessable('Already verified work cannot be disputed from the portal.', 'ALREADY_VERIFIED');
  }

  const result = await prisma.$transaction(async (tx) => {
    const summary = await recalculateJobWorkHours(job.id, tx);
    const now = new Date();
    const history = Array.isArray(job.verification?.approvalHistory) ? [...job.verification.approvalHistory] : [];
    history.push({
      action: 'DISPUTED',
      actorId: user.id,
      actorName: farmer.fullName,
      actorRole: ROLES.FARMER,
      reason: data.disputeReason,
      timestamp: now.toISOString(),
    });

    const verCode = job.verification?.verificationCode || generateBusinessCode('VER');
    const verification = await tx.jobVerification.upsert({
      where: { jobId: job.id },
      update: {
        status: 'DISPUTED',
        farmerAcknowledged: false,
        disputeCategory: data.disputeCategory,
        disputeReason: data.disputeReason,
        disputedAt: now,
        approvalHistory: history,
      },
      create: {
        jobId: job.id,
        verificationCode: verCode,
        status: 'DISPUTED',
        farmerAcknowledged: false,
        farmerNameSnapshot: job.farmerNameSnapshot,
        actualAreaAcres: job.areaMeasurements[0]?.actualAreaAcres ?? job.estimatedAcres,
        approvedBillableHours: summary?.approvedBillableHours ?? ZERO,
        approvedDowntimeHours: summary?.approvedNonBillableDowntimeHrs ?? ZERO,
        appliedRateSnapshot: job.appliedRateSnapshot,
        expectedChargeAmount: summary?.expectedChargeAmount ?? ZERO,
        disputeCategory: data.disputeCategory,
        disputeReason: data.disputeReason,
        disputedAt: now,
        approvalHistory: history,
      },
    });

    const dispute = await tx.jobDispute.create({
      data: {
        disputeCode: generateBusinessCode('DSP'),
        jobId: job.id,
        reasonCategory: data.disputeCategory,
        description: data.disputeReason,
        originalSnapshot: {
          actualAreaAcres: String(job.areaMeasurements[0]?.actualAreaAcres ?? job.estimatedAcres),
          approvedBillableHours: String(summary?.approvedBillableHours ?? 0),
          engineHours: String(summary?.engineHours ?? 0),
          expectedChargeAmount: String(summary?.expectedChargeAmount ?? 0),
        },
        originalPhotoRefs: job.photos.map((p) => ({ id: p.id, fileUrl: p.fileUrl, category: p.category })),
        status: 'OPEN',
        raisedByOperatorId: user.id,
      },
    });

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'JOB_DISPUTED',
        channel: 'IN_APP',
        language: 'hi',
        recipientType: 'FLEET_MANAGER',
        recipientName: 'Fleet Manager',
        subject: `Farmer Dispute: ${job.jobNumber}`,
        message: localizedMessage(
          lang,
          {
            hi: 'किसान {{farmer}} ने कार्य {{job}} पर आपत्ति दर्ज की ({{cat}}): {{reason}}',
            gu: 'ખેડૂત {{farmer}} એ કામ {{job}} પર વાંધો નોંધાવ્યો ({{cat}}): {{reason}}',
            en: 'Farmer {{farmer}} disputed job {{job}} ({{cat}}): {{reason}}',
          },
          { farmer: farmer.fullName, job: job.jobNumber, cat: data.disputeCategory, reason: data.disputeReason }
        ),
        triggerModule: 'FARMER_PORTAL',
        sourceEntityType: 'JobDispute',
        sourceEntityId: dispute.id,
      },
    });

    await recordAuditLog({
      req,
      tx,
      action: 'FARMER_JOB_DISPUTED',
      entityType: 'JobDispute',
      entityId: dispute.id,
      afterData: { jobId: job.id, category: data.disputeCategory, reason: data.disputeReason },
    });

    return { verification, dispute };
  });

  return result;
}

// ============================================================
// 6. MY TOOL RENTALS (Reuses Rohit's ToolRental & Deposit Tables)
// ============================================================

export async function listAvailableTools({ user, requestedFarmerId = null }) {
  const { tables } = await resolveFarmerContext(user, requestedFarmerId);
  if (!tables.has('equipment')) return { items: [] };

  const tools = await prisma.equipment.findMany({
    where: { category: 'PORTABLE_TOOL', isActive: true },
    include: { equipmentType: { select: { name: true, code: true } } },
    orderBy: { name: 'asc' },
  });

  const activeRentalEqIds = tables.has('tool_rentals')
    ? new Set(
        (
          await prisma.toolRental.findMany({
            where: { status: { in: ['CHECKED_OUT', 'OVERDUE'] } },
            select: { equipmentId: true },
          })
        ).map((r) => r.equipmentId)
      )
    : new Set();

  return {
    items: tools.map((t) => ({
      id: t.id,
      equipmentCode: t.equipmentCode,
      name: t.name,
      typeName: t.equipmentType?.name || 'Portable Tool',
      condition: t.condition,
      dailyRate: t.dailyRate != null ? Number(t.dailyRate) : 300,
      securityDeposit: t.securityDeposit != null ? Number(t.securityDeposit) : 1000,
      isAvailable: t.condition === 'AVAILABLE' && !activeRentalEqIds.has(t.id),
    })),
  };
}

export async function getFarmerToolRentals({ user, requestedFarmerId = null }) {
  const { farmer, tables } = await resolveFarmerContext(user, requestedFarmerId);

  const rentals = tables.has('tool_rentals')
    ? await prisma.toolRental.findMany({
        where: { farmerId: farmer.id },
        include: {
          equipment: { select: { id: true, equipmentCode: true, name: true, condition: true } },
          inspections: { orderBy: { inspectedAt: 'asc' } },
          deposit: { include: { settlements: { orderBy: { settledAt: 'desc' } } } },
        },
        orderBy: { checkedOutAt: 'desc' },
      })
    : [];

  const requests = tables.has('farmer_tool_requests')
    ? await prisma.$queryRaw`
        SELECT r.id, r.request_code AS "requestCode", r.equipment_id AS "equipmentId",
               r.requested_start_date AS "requestedStartDate", r.requested_days AS "requestedDays",
               r.estimated_rental_amount AS "estimatedRentalAmount",
               r.estimated_deposit_amount AS "estimatedDepositAmount",
               r.notes, r.status, r.rejection_reason AS "rejectionReason",
               r.created_at AS "createdAt",
               e."equipmentCode", e.name AS "equipmentName"
        FROM "farmer_tool_requests" r
        LEFT JOIN "equipment" e ON e.id = r.equipment_id
        WHERE r.farmer_id = ${farmer.id}::uuid
        ORDER BY r.created_at DESC
      `
    : [];

  const todayIst = startOfIstDayMs();
  let totalDepositHeld = ZERO;
  let totalDepositRefunded = ZERO;

  const formattedRentals = rentals.map((tr) => {
    const expDay = startOfIstDayMs(tr.expectedReturnAt);
    const refDay = tr.actualReturnAt ? startOfIstDayMs(tr.actualReturnAt) : todayIst;
    const isActive = ['CHECKED_OUT', 'OVERDUE'].includes(tr.status);
    const overdueDays = Math.max(0, Math.round((refDay - expDay) / MS_PER_DAY));
    const isOverdue = isActive && overdueDays > 0;

    if (tr.deposit) {
      totalDepositHeld = totalDepositHeld.plus(toDecimal(tr.deposit.balanceHeld || 0));
      totalDepositRefunded = totalDepositRefunded.plus(toDecimal(tr.deposit.amountRefunded || 0));
    }

    const checkoutInspection = tr.inspections.find((i) => i.stage === 'CHECKOUT') || null;
    const returnInspection = tr.inspections.find((i) => i.stage === 'RETURN') || null;

    return {
      id: tr.id,
      rentalCode: tr.rentalCode,
      equipmentCode: tr.equipment?.equipmentCode,
      equipmentName: tr.equipment?.name,
      status: isOverdue ? 'OVERDUE' : tr.status,
      checkedOutAt: tr.checkedOutAt,
      expectedReturnAt: tr.expectedReturnAt,
      actualReturnAt: tr.actualReturnAt,
      plannedDays: tr.plannedDays,
      overdueDays,
      isOverdue,
      dailyRate: Number(tr.dailyRateSnapshot),
      lateDailyRate: Number(tr.lateDailyRateSnapshot),
      plannedRentalCharge: Number(tr.plannedRentalCharge),
      lateRentalCharge: Number(tr.lateRentalCharge),
      approvedDamageCharge: Number(tr.approvedDamageCharge),
      totalPayableCharge: Number(tr.totalPayableCharge),
      checkoutCondition: checkoutInspection?.conditionGrade || 'GOOD',
      checkoutNotes: checkoutInspection?.conditionNotes || null,
      returnCondition: returnInspection?.conditionGrade || null,
      returnNotes: returnInspection?.conditionNotes || null,
      deposit: tr.deposit
        ? {
            depositCode: tr.deposit.depositCode,
            amountCollected: Number(tr.deposit.amountCollected),
            amountDeducted: Number(tr.deposit.amountDeducted),
            amountRefunded: Number(tr.deposit.amountRefunded),
            balanceHeld: Number(tr.deposit.balanceHeld),
            status: tr.deposit.status,
          }
        : null,
    };
  });

  return {
    rentals: formattedRentals,
    requests: requests.map((r) => ({
      ...r,
      estimatedRentalAmount: Number(r.estimatedRentalAmount),
      estimatedDepositAmount: Number(r.estimatedDepositAmount),
    })),
    summary: {
      activeCount: formattedRentals.filter((r) => ['CHECKED_OUT', 'OVERDUE'].includes(r.status)).length,
      overdueCount: formattedRentals.filter((r) => r.isOverdue).length,
      totalDepositHeld: moneyNum(totalDepositHeld),
      totalDepositRefunded: moneyNum(totalDepositRefunded),
    },
  };
}

export async function createFarmerToolRequest({ user, requestedFarmerId = null, data, req }) {
  const { farmer, tables, lang } = await resolveFarmerContext(user, requestedFarmerId);
  if (!tables.has('farmer_tool_requests')) {
    throw Errors.serviceUnavailable('Tool requests table is not yet migrated.', 'TABLE_MISSING');
  }

  if (data.idempotencyKey) {
    const dup = await prisma.$queryRaw`
      SELECT id, request_code AS "requestCode", status FROM "farmer_tool_requests"
      WHERE idempotency_key = ${data.idempotencyKey} LIMIT 1
    `;
    if (dup.length) return { deduplicated: true, request: dup[0] };
  }

  const eq = await prisma.equipment.findUnique({ where: { id: data.equipmentId } });
  if (!eq || eq.category !== 'PORTABLE_TOOL' || !eq.isActive) {
    throw Errors.notFound('Portable tool not found', 'TOOL_NOT_FOUND');
  }
  if (eq.condition !== 'AVAILABLE') {
    throw Errors.conflict(`Tool ${eq.equipmentCode} is currently ${eq.condition} and cannot be requested.`, 'TOOL_UNAVAILABLE');
  }

  const existingReq = await prisma.$queryRaw`
    SELECT id, request_code AS "requestCode" FROM "farmer_tool_requests"
    WHERE farmer_id = ${farmer.id}::uuid AND equipment_id = ${eq.id}::uuid AND status = 'REQUESTED'
    LIMIT 1
  `;
  if (existingReq.length) {
    throw Errors.conflict(
      `You already have a pending request (${existingReq[0].requestCode}) for ${eq.name}.`,
      'DUPLICATE_TOOL_REQUEST'
    );
  }

  const dailyRate = eq.dailyRate != null ? toDecimal(eq.dailyRate) : toDecimal(300);
  const deposit = eq.securityDeposit != null ? toDecimal(eq.securityDeposit) : toDecimal(1000);
  const estRental = roundMoney(dailyRate.mul(data.requestedDays));
  const id = crypto.randomUUID();
  const requestCode = generateBusinessCode('TRQ');

  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO "farmer_tool_requests" (
        id, request_code, farmer_id, equipment_id, requested_start_date, requested_days,
        estimated_rental_amount, estimated_deposit_amount, notes, status,
        idempotency_key, created_by_user_id, created_at, updated_at
      )
      VALUES (
        ${id}::uuid, ${requestCode}, ${farmer.id}::uuid, ${eq.id}::uuid,
        ${new Date(data.requestedStartDate)}, ${data.requestedDays}::int,
        ${estRental.toFixed(2)}::numeric, ${deposit.toFixed(2)}::numeric,
        ${data.notes || null}, 'REQUESTED', ${data.idempotencyKey || null}, ${user.id}::uuid, NOW(), NOW()
      )
    `;

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'TOOL_REQUESTED',
        channel: 'IN_APP',
        language: 'en',
        recipientType: 'FLEET_MANAGER',
        recipientName: 'Fleet Manager',
        subject: `New Tool Request: ${requestCode}`,
        message: `${farmer.fullName} requested ${eq.name} (${eq.equipmentCode}) for ${data.requestedDays} day(s).`,
        triggerModule: 'FARMER_PORTAL',
        sourceEntityType: 'ToolRequest',
        sourceEntityId: id,
      },
    });

    await sendNotification({
      tx,
      req,
      data: {
        eventType: 'TOOL_REQUESTED',
        channel: 'IN_APP',
        language: lang,
        recipientType: 'FARMER',
        recipientId: farmer.id,
        recipientName: farmer.fullName,
        subject: `Tool Request ${requestCode}`,
        message: localizedMessage(
          lang,
          {
            hi: 'उपकरण {{tool}} के लिए आपका अनुरोध ({{code}}) प्राप्त हो गया है। अनुमानित किराया: ₹{{rent}}, सुरक्षा जमा: ₹{{dep}}।',
            gu: 'સાધન {{tool}} માટે તમારી વિનંતી ({{code}}) મળી ગઈ છે. અંદાજિત ભાડું: ₹{{rent}}, સિક્યોરિટી ડિપોઝિટ: ₹{{dep}}.',
            en: 'Your tool request {{code}} for {{tool}} has been submitted. Est. rent: ₹{{rent}}, refundable deposit: ₹{{dep}}.',
          },
          { tool: eq.name, code: requestCode, rent: estRental.toFixed(0), dep: deposit.toFixed(0) }
        ),
        triggerModule: 'FARMER_PORTAL',
        sourceEntityType: 'ToolRequest',
        sourceEntityId: id,
      },
    });
  });

  return {
    deduplicated: false,
    request: {
      id,
      requestCode,
      equipmentCode: eq.equipmentCode,
      equipmentName: eq.name,
      requestedDays: data.requestedDays,
      estimatedRentalAmount: moneyNum(estRental),
      estimatedDepositAmount: moneyNum(deposit),
      status: 'REQUESTED',
    },
  };
}

// ============================================================
// 7. INVOICES, PAYMENTS & DIGITAL KHATA (Reuses Daksh's Finance!)
// ============================================================

export async function getFarmerFinanceSummary({ user, requestedFarmerId = null }) {
  const { farmer } = await resolveFarmerContext(user, requestedFarmerId);

  const ledger = await getFarmerLedger(farmer.id);
  const invoices = await prisma.invoice.findMany({
    where: { farmerId: farmer.id, status: { not: 'CANCELLED' } },
    select: {
      id: true,
      totalAmount: true,
      paidAmount: true,
      outstandingAmount: true,
      dueDate: true,
      expectedMandiDate: true,
      status: true,
    },
  });

  const todayStart = istMidnightToUtc(getIstDateParts().year, getIstDateParts().month, getIstDateParts().day);
  let overdueAmount = ZERO;
  let nextDueDate = null;
  let expectedMandiDate = null;

  for (const inv of invoices) {
    const out = roundMoney(inv.outstandingAmount);
    if (out.gt(ZERO)) {
      if (inv.dueDate && inv.dueDate < todayStart) overdueAmount = overdueAmount.plus(out);
      if (inv.dueDate && (!nextDueDate || inv.dueDate < nextDueDate)) nextDueDate = inv.dueDate;
      if (inv.expectedMandiDate && (!expectedMandiDate || inv.expectedMandiDate < expectedMandiDate)) {
        expectedMandiDate = inv.expectedMandiDate;
      }
    }
  }

  return {
    farmerId: farmer.id,
    farmerName: farmer.fullName,
    villageName: farmer.villageName,
    totalInvoiced: ledger.summary?.totalInvoiced ?? 0,
    totalPaid: ledger.summary?.totalPaid ?? 0,
    outstandingBalance: ledger.summary?.outstandingBalance ?? 0,
    overdueAmount: moneyNum(overdueAmount),
    invoiceCount: invoices.length,
    nextDueDate,
    expectedMandiDate,
  };
}

export async function listFarmerInvoices({ user, requestedFarmerId = null }) {
  const { farmer } = await resolveFarmerContext(user, requestedFarmerId);
  const todayStart = istMidnightToUtc(getIstDateParts().year, getIstDateParts().month, getIstDateParts().day);

  const invoices = await prisma.invoice.findMany({
    where: { farmerId: farmer.id },
    include: {
      items: { orderBy: { createdAt: 'asc' } },
      allocations: {
        where: { status: 'ACTIVE' },
        include: {
          payment: {
            select: { id: true, paymentNumber: true, method: true, amount: true, collectedAt: true, referenceNumber: true },
          },
        },
      },
    },
    orderBy: { issuedAt: 'desc' },
  });

  return {
    items: invoices.map((inv) => {
      const out = roundMoney(inv.outstandingAmount);
      const isOverdue = inv.status !== 'CANCELLED' && out.gt(ZERO) && inv.dueDate && inv.dueDate < todayStart;
      return {
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        billingType: inv.billingType,
        status: inv.status,
        isOverdue: Boolean(isOverdue),
        issuedAt: inv.issuedAt,
        dueDate: inv.dueDate,
        expectedMandiDate: inv.expectedMandiDate,
        subtotal: moneyNum(inv.subtotal),
        discountAmount: moneyNum(inv.discountAmount),
        taxAmount: moneyNum(inv.taxAmount),
        totalAmount: moneyNum(inv.totalAmount),
        paidAmount: moneyNum(inv.paidAmount),
        outstandingAmount: moneyNum(inv.outstandingAmount),
        notes: inv.notes,
        items: inv.items.map((it) => ({
          id: it.id,
          serviceName: it.serviceName,
          sourceType: it.sourceType,
          sourceCode: it.sourceCode,
          billingUnit: it.billingUnit,
          quantity: Number(it.quantity),
          unitRate: moneyNum(it.unitRate),
          lineSubtotal: moneyNum(it.lineSubtotal),
          taxAmount: moneyNum(it.taxAmount),
          lineTotal: moneyNum(it.lineTotal),
        })),
        payments: inv.allocations.map((a) => ({
          paymentNumber: a.payment.paymentNumber,
          method: a.payment.method,
          allocatedAmount: moneyNum(a.allocatedAmount),
          referenceNumber: a.payment.referenceNumber,
          collectedAt: a.payment.collectedAt,
        })),
      };
    }),
  };
}

export async function getFarmerInvoiceDetail({ user, requestedFarmerId = null, invoiceId }) {
  const { farmer } = await resolveFarmerContext(user, requestedFarmerId);
  const inv = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: {
      items: { orderBy: { createdAt: 'asc' } },
      allocations: {
        where: { status: 'ACTIVE' },
        include: { payment: true },
      },
    },
  });
  if (!inv) throw Errors.notFound('Invoice not found', 'INVOICE_NOT_FOUND');
  if (inv.farmerId !== farmer.id) {
    throw Errors.forbidden('You can only view your own invoices.', 'INVOICE_ACCESS_DENIED');
  }
  return {
    ...inv,
    subtotal: moneyNum(inv.subtotal),
    discountAmount: moneyNum(inv.discountAmount),
    taxAmount: moneyNum(inv.taxAmount),
    totalAmount: moneyNum(inv.totalAmount),
    paidAmount: moneyNum(inv.paidAmount),
    outstandingAmount: moneyNum(inv.outstandingAmount),
    items: inv.items.map((it) => ({
      ...it,
      quantity: Number(it.quantity),
      unitRate: moneyNum(it.unitRate),
      lineSubtotal: moneyNum(it.lineSubtotal),
      taxAmount: moneyNum(it.taxAmount),
      lineTotal: moneyNum(it.lineTotal),
    })),
  };
}

export async function listFarmerPayments({ user, requestedFarmerId = null }) {
  const { farmer } = await resolveFarmerContext(user, requestedFarmerId);
  const payments = await prisma.payment.findMany({
    where: { farmerId: farmer.id },
    include: {
      allocations: {
        where: { status: 'ACTIVE' },
        include: { invoice: { select: { id: true, invoiceNumber: true, totalAmount: true } } },
      },
    },
    orderBy: { collectedAt: 'desc' },
  });

  return {
    items: payments.map((p) => ({
      id: p.id,
      paymentNumber: p.paymentNumber,
      method: p.method,
      status: p.status,
      amount: moneyNum(p.amount),
      allocatedAmount: moneyNum(p.allocatedAmount),
      referenceNumber: p.referenceNumber,
      collectedAt: p.collectedAt,
      notes: p.notes,
      allocations: p.allocations.map((a) => ({
        invoiceId: a.invoice.id,
        invoiceNumber: a.invoice.invoiceNumber,
        allocatedAmount: moneyNum(a.allocatedAmount),
      })),
    })),
  };
}

export async function getFarmerKhataLedger({ user, requestedFarmerId = null }) {
  const { farmer } = await resolveFarmerContext(user, requestedFarmerId);
  const ledger = await getFarmerLedger(farmer.id);
  return {
    ...ledger,
    farmer: {
      id: farmer.id,
      code: farmer.code,
      fullName: farmer.fullName,
      phone: farmer.phone,
      villageName: farmer.villageName,
      district: farmer.district,
    },
  };
}

// ============================================================
// 8. AUTOMATIC STRAW REAPER FOLLOW-UP
// ============================================================

export async function getFarmerStrawReaperFollowUps({ user, requestedFarmerId = null }) {
  const { farmer, tables } = await resolveFarmerContext(user, requestedFarmerId);
  if (!tables.has('linked_bookings')) return { items: [], harvestBookings: [] };

  const items = await prisma.$queryRaw`
    SELECT lb.id, lb.code, lb.source_booking_id AS "sourceBookingId",
           lb.child_booking_id AS "childBookingId",
           lb.link_type::text AS "linkType",
           lb.actual_harvested_acres AS "actualHarvestedAcres",
           lb.status::text AS status, lb.reason, lb.created_at AS "createdAt",
           sb.code AS "sourceBookingCode", sb.actual_completed_at AS "harvestCompletedAt",
           cb.code AS "childBookingCode", cb.status::text AS "childBookingStatus",
           cb.requested_start AS "childRequestedStart",
           fl.name AS "fieldName", v.name AS "villageName"
    FROM "linked_bookings" lb
    JOIN "bookings" sb ON sb.id = lb.source_booking_id
    LEFT JOIN "bookings" cb ON cb.id = lb.child_booking_id
    LEFT JOIN "fields" fl ON fl.id = sb.field_id
    LEFT JOIN "villages" v ON v.id = fl.village_id
    WHERE sb.farmer_id = ${farmer.id}::uuid
    ORDER BY lb.created_at DESC
  `;

  const harvestBookings = await prisma.$queryRaw`
    SELECT b.id, b.code, b.status::text AS status, b.actual_completed_at AS "completedAt",
           fl.name AS "fieldName", b.estimated_quantity AS "estimatedAcres",
           rs.name AS "serviceName", rs.code AS "serviceCode"
    FROM "bookings" b
    JOIN "rental_services" rs ON rs.id = b.service_id
    LEFT JOIN "fields" fl ON fl.id = b.field_id
    WHERE b.farmer_id = ${farmer.id}::uuid
      AND (rs.code ILIKE '%HARVEST%' OR rs.name ILIKE '%Combine%')
    ORDER BY b.created_at DESC
  `;

  return {
    items: items.map((i) => ({
      ...i,
      actualHarvestedAcres: Number(i.actualHarvestedAcres),
    })),
    harvestBookings: harvestBookings.map((h) => ({
      ...h,
      estimatedAcres: Number(h.estimatedAcres),
    })),
  };
}

// ============================================================
// 9. FARMER NOTIFICATIONS (Strictly Scoped)
// ============================================================

export async function listFarmerNotifications({ user, requestedFarmerId = null, limit = 50 }) {
  const { farmer } = await resolveFarmerContext(user, requestedFarmerId);
  const recipientIds = [...new Set([farmer.id, user.id, user.employeeCode].filter(Boolean))];

  const where = {
    recipientId: { in: recipientIds },
  };

  const [items, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: Math.min(100, Math.max(1, Number(limit) || 50)),
    }),
    prisma.notification.count({
      where: { ...where, isRead: false },
    }),
  ]);

  return { items, unreadCount };
}

export async function markFarmerNotificationRead({ user, requestedFarmerId = null, notificationId }) {
  const { farmer } = await resolveFarmerContext(user, requestedFarmerId);
  const recipientIds = new Set([farmer.id, user.id, user.employeeCode].filter(Boolean));

  const ntf = await prisma.notification.findUnique({ where: { id: notificationId } });
  if (!ntf) throw Errors.notFound('Notification not found', 'NOTIFICATION_NOT_FOUND');
  if (!ntf.recipientId || !recipientIds.has(ntf.recipientId)) {
    throw Errors.forbidden('You can only mark your own notifications as read.', 'NOTIFICATION_ACCESS_DENIED');
  }

  return prisma.notification.update({
    where: { id: notificationId },
    data: { isRead: true, readAt: new Date() },
  });
}

export async function markAllFarmerNotificationsRead({ user, requestedFarmerId = null }) {
  const { farmer } = await resolveFarmerContext(user, requestedFarmerId);
  const recipientIds = [...new Set([farmer.id, user.id, user.employeeCode].filter(Boolean))];
  const result = await prisma.notification.updateMany({
    where: { recipientId: { in: recipientIds }, isRead: false },
    data: { isRead: true, readAt: new Date() },
  });
  return { updatedCount: result.count };
}
