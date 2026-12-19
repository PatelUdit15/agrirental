import crypto from 'node:crypto';
import { prisma } from '../../config/db.js';
import { Errors } from '../../shared/AppError.js';
import { toDecimal, roundQty } from '../../shared/decimal.js';
import { recordAuditLog } from '../../middleware/audit.js';

// ============================================================
// CURATED STATES & DISTRICTS (Madhya Pradesh & Gujarat only)
// ============================================================

export const STATE_DISTRICTS = {
  'Madhya Pradesh': [
    'Agar Malwa', 'Alirajpur', 'Anuppur', 'Ashoknagar', 'Balaghat', 'Barwani',
    'Betul', 'Bhind', 'Bhopal', 'Burhanpur', 'Chhatarpur', 'Chhindwara',
    'Damoh', 'Datia', 'Dewas', 'Dhar', 'Dindori', 'Guna', 'Gwalior', 'Harda',
    'Indore', 'Jabalpur', 'Jhabua', 'Katni', 'Khandwa', 'Khargone', 'Mandla',
    'Mandsaur', 'Morena', 'Narmadapuram', 'Narsinghpur', 'Neemuch', 'Niwari',
    'Panna', 'Raisen', 'Rajgarh', 'Ratlam', 'Rewa', 'Sagar', 'Satna', 'Sehore',
    'Seoni', 'Shahdol', 'Shajapur', 'Sheopur', 'Shivpuri', 'Sidhi', 'Singrauli',
    'Tikamgarh', 'Ujjain', 'Umaria', 'Vidisha',
  ],
  Gujarat: [
    'Ahmedabad', 'Amreli', 'Anand', 'Aravalli', 'Banaskantha', 'Bharuch',
    'Bhavnagar', 'Botad', 'Chhota Udaipur', 'Dahod', 'Dang', 'Devbhumi Dwarka',
    'Gandhinagar', 'Gir Somnath', 'Jamnagar', 'Junagadh', 'Kheda', 'Kutch',
    'Mahisagar', 'Mehsana', 'Morbi', 'Narmada', 'Navsari', 'Panchmahal',
    'Patan', 'Porbandar', 'Rajkot', 'Sabarkantha', 'Surat', 'Surendranagar',
    'Tapi', 'Vadodara', 'Valsad',
  ],
};

export function getLocationsCatalog() {
  return {
    states: Object.keys(STATE_DISTRICTS),
    districtsByState: STATE_DISTRICTS,
  };
}

function threeLetters(str) {
  const letters = String(str || '').replace(/[^A-Za-z]/g, '').toUpperCase();
  return letters.slice(0, 3).padEnd(3, 'X');
}

function slugifyCode(prefix, name) {
  const base = String(name || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'ITEM';
  return prefix ? `${prefix}_${base}` : base;
}

async function generateVillageCode(tx, villageName, districtName) {
  const prefix = `${threeLetters(villageName)}_${threeLetters(districtName)}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'VLG_CODE:' + prefix}))`;
  const rows = await tx.$queryRaw`
    SELECT code FROM "villages" WHERE code LIKE ${prefix + '_%'}
  `;
  let maxSerial = 0;
  const re = new RegExp(`^${prefix}_(\\d+)$`);
  for (const r of rows) {
    const m = String(r.code || '').match(re);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (n > maxSerial) maxSerial = n;
    }
  }
  const nextSerial = String(maxSerial + 1).padStart(3, '0');
  return `${prefix}_${nextSerial}`;
}

async function generateUniqueModelCode(delegate, prefix, name) {
  const base = slugifyCode(prefix, name);
  const existing = await delegate.findMany({
    where: { code: { startsWith: base } },
    select: { code: true },
  });
  const used = new Set(existing.map((e) => e.code.toUpperCase()));
  if (!used.has(base)) return base;
  let i = 2;
  while (used.has(`${base}_${i}`)) i += 1;
  return `${base}_${i}`;
}

// ============================================================
// VILLAGES (reuses existing live `villages` + `village_travel_times`)
// ============================================================

export async function listVillages(query = {}) {
  const search = typeof query.search === 'string' ? query.search.trim() : '';
  const district = typeof query.district === 'string' ? query.district.trim() : '';
  const activeFilter = query.isActive === 'true' ? true : query.isActive === 'false' ? false : null;

  const conditions = [];
  const params = [];
  if (search) {
    params.push(`%${search}%`);
    const i = params.length;
    conditions.push(`(v.name ILIKE $${i} OR v.code ILIKE $${i} OR v.district ILIKE $${i} OR COALESCE(v.tehsil,'') ILIKE $${i})`);
  }
  if (district) {
    params.push(district);
    conditions.push(`LOWER(v.district) = LOWER($${params.length})`);
  }
  if (activeFilter !== null) {
    params.push(activeFilter);
    conditions.push(`v.is_active = $${params.length}`);
  }
  const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = await prisma.$queryRawUnsafe(
    `
      SELECT
        v.id, v.code, v.name, v.district, v.tehsil, v.state, v.pincode,
        v.is_active AS "isActive",
        v.created_at AS "createdAt",
        v.updated_at AS "updatedAt",
        (SELECT COUNT(*)::int FROM "farmers" f WHERE f.village_id = v.id) AS "farmerCount",
        (SELECT t.distance_km::text FROM "village_travel_times" t WHERE t.destination_village_id = v.id ORDER BY t.is_confirmed DESC, t.distance_km ASC NULLS LAST LIMIT 1) AS "distanceKm",
        (SELECT t.duration_minutes FROM "village_travel_times" t WHERE t.destination_village_id = v.id ORDER BY t.is_confirmed DESC, t.duration_minutes ASC LIMIT 1) AS "travelMinutes"
      FROM "villages" v
      ${whereSql}
      ORDER BY v.district ASC, v.name ASC
    `,
    ...params
  );

  return rows.map((r) => ({
    ...r,
    distanceKm: r.distanceKm !== null && r.distanceKm !== undefined ? Number(r.distanceKm) : null,
  }));
}

async function upsertBaseTravelTime(tx, villageId, distanceKm, travelMinutes) {
  if (distanceKm === null && travelMinutes === null) return;
  // Find primary/first base village different from this village
  const baseRows = await tx.$queryRaw`
    SELECT id FROM "villages" WHERE id <> ${villageId}::uuid ORDER BY created_at ASC LIMIT 1
  `;
  if (!baseRows.length) return;
  const originId = baseRows[0].id;
  const duration = travelMinutes !== null && travelMinutes !== undefined ? Number(travelMinutes) : Math.max(5, Math.round(Number(distanceKm || 0) * 2));
  await tx.$executeRaw`
    INSERT INTO "village_travel_times" (id, origin_village_id, destination_village_id, duration_minutes, distance_km, is_confirmed, created_at, updated_at)
    VALUES (${crypto.randomUUID()}::uuid, ${originId}::uuid, ${villageId}::uuid, ${duration}::int, ${distanceKm !== null && distanceKm !== undefined ? Number(distanceKm) : null}::numeric, true, NOW(), NOW())
    ON CONFLICT (origin_village_id, destination_village_id)
    DO UPDATE SET duration_minutes = EXCLUDED.duration_minutes, distance_km = EXCLUDED.distance_km, updated_at = NOW()
  `;
}

export async function createVillage({ data, req }) {
  const validDistricts = STATE_DISTRICTS[data.state];
  if (!validDistricts) {
    throw Errors.badRequest('State must be Madhya Pradesh or Gujarat', 'INVALID_STATE');
  }
  const matchedDistrict = validDistricts.find((d) => d.toLowerCase() === data.district.toLowerCase()) || data.district;
  const id = crypto.randomUUID();
  const created = await prisma.$transaction(async (tx) => {
    const code = data.code ? data.code.toUpperCase() : await generateVillageCode(tx, data.name, matchedDistrict);
    const dup = await tx.$queryRaw`
      SELECT id FROM "villages" WHERE UPPER(code) = ${code} OR (LOWER(name) = LOWER(${data.name}) AND LOWER(district) = LOWER(${matchedDistrict})) LIMIT 1
    `;
    if (dup.length > 0) {
      throw Errors.conflict('A village with the same code or name/district already exists.', 'DUPLICATE_VILLAGE');
    }
    const rows = await tx.$queryRaw`
      INSERT INTO "villages" (id, code, name, district, tehsil, state, pincode, is_active, created_at, updated_at)
      VALUES (${id}::uuid, ${code}, ${data.name}, ${matchedDistrict}, ${data.tehsil || null}, ${data.state}, ${data.pincode || null}, ${Boolean(data.isActive)}, NOW(), NOW())
      RETURNING id, code, name, district, tehsil, state, pincode, is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"
    `;
    if ((data.distanceKm !== null && data.distanceKm !== undefined) || (data.travelMinutes !== null && data.travelMinutes !== undefined)) {
      await upsertBaseTravelTime(tx, id, data.distanceKm, data.travelMinutes);
    }
    await recordAuditLog({
      req,
      module: 'master-data',
      action: 'VILLAGE_CREATED',
      entityType: 'Village',
      entityId: id,
      afterData: { code, name: data.name, district: matchedDistrict, state: data.state, distanceKm: data.distanceKm ?? null },
      tx,
    });
    return { ...rows[0], distanceKm: data.distanceKm ?? null, travelMinutes: data.travelMinutes ?? null, farmerCount: 0 };
  });
  return created;
}

export async function updateVillage({ id, data, req }) {
  return prisma.$transaction(async (tx) => {
    const existingRows = await tx.$queryRaw`
      SELECT id, code, name, district, tehsil, state, pincode, is_active AS "isActive" FROM "villages" WHERE id = ${id}::uuid
    `;
    if (!existingRows.length) throw Errors.notFound('Village not found');
    const existing = existingRows[0];

    const nextCode = data.code ? data.code.toUpperCase() : existing.code;
    const nextName = data.name ?? existing.name;
    const nextDistrict = data.district ?? existing.district;
    const nextTehsil = data.tehsil !== undefined ? data.tehsil : existing.tehsil;
    const nextState = data.state ?? existing.state;
    const nextPincode = data.pincode !== undefined ? data.pincode : existing.pincode;
    const nextActive = data.isActive !== undefined ? Boolean(data.isActive) : existing.isActive;

    const rows = await tx.$queryRaw`
      UPDATE "villages"
      SET code = ${nextCode}, name = ${nextName}, district = ${nextDistrict}, tehsil = ${nextTehsil},
          state = ${nextState}, pincode = ${nextPincode}, is_active = ${nextActive}, updated_at = NOW()
      WHERE id = ${id}::uuid
      RETURNING id, code, name, district, tehsil, state, pincode, is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"
    `;
    if (data.distanceKm !== undefined || data.travelMinutes !== undefined) {
      await upsertBaseTravelTime(tx, id, data.distanceKm ?? null, data.travelMinutes ?? null);
    }
    await recordAuditLog({
      req,
      module: 'master-data',
      action: 'VILLAGE_UPDATED',
      entityType: 'Village',
      entityId: id,
      beforeData: existing,
      afterData: { ...rows[0], distanceKm: data.distanceKm ?? null },
      tx,
    });
    return rows[0];
  });
}

// ============================================================
// AREA CONVERSION RULES (reuses existing live `unit_conversions`)
// ============================================================

export async function listConversions(query = {}) {
  const district = typeof query.district === 'string' ? query.district.trim() : '';
  const unit = typeof query.unit === 'string' ? query.unit.trim().toUpperCase() : '';
  const conditions = [];
  const params = [];
  if (district) {
    params.push(district);
    conditions.push(`LOWER(district) = LOWER($${params.length})`);
  }
  if (unit) {
    params.push(unit);
    conditions.push(`unit::text = $${params.length}`);
  }
  const whereSql = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await prisma.$queryRawUnsafe(
    `
      SELECT id, district, unit::text AS unit, to_acre_factor::text AS "toAcreFactor",
             label, notes, effective_from AS "effectiveFrom", effective_to AS "effectiveTo",
             is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"
      FROM "unit_conversions"
      ${whereSql}
      ORDER BY district ASC, unit ASC, effective_from DESC
    `,
    ...params
  );
  return rows.map((r) => ({ ...r, toAcreFactor: Number(r.toAcreFactor) }));
}

export async function createConversion({ data, req }) {
  const id = crypto.randomUUID();
  const effFrom = data.effectiveFrom ? new Date(data.effectiveFrom) : null;
  const effTo = data.effectiveTo ? new Date(data.effectiveTo) : null;
  if (effFrom && effTo && effTo < effFrom) {
    throw Errors.unprocessable('effectiveTo must be on or after effectiveFrom', 'INVALID_DATE_RANGE');
  }
  const factorStr = toDecimal(data.toAcreFactor).toDecimalPlaces(6).toString();
  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw`
      INSERT INTO "unit_conversions" (id, district, unit, to_acre_factor, label, notes, effective_from, effective_to, is_active, created_at, updated_at)
      VALUES (${id}::uuid, ${data.district}, ${data.unit}::"LandUnit", ${factorStr}::numeric, ${data.label || null}, ${data.notes || null}, COALESCE(${effFrom}::timestamptz, NOW()), ${effTo}, ${Boolean(data.isActive)}, NOW(), NOW())
      RETURNING id, district, unit::text AS unit, to_acre_factor::text AS "toAcreFactor", label, notes, effective_from AS "effectiveFrom", effective_to AS "effectiveTo", is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"
    `;
    await recordAuditLog({
      req,
      module: 'master-data',
      action: 'AREA_CONVERSION_CREATED',
      entityType: 'UnitConversion',
      entityId: id,
      afterData: { district: data.district, unit: data.unit, toAcreFactor: factorStr },
      tx,
    });
    return { ...rows[0], toAcreFactor: Number(rows[0].toAcreFactor) };
  });
}

export async function updateConversion({ id, data, req }) {
  return prisma.$transaction(async (tx) => {
    const existingRows = await tx.$queryRaw`
      SELECT id, district, unit::text AS unit, to_acre_factor::text AS "toAcreFactor", label, notes, effective_from AS "effectiveFrom", effective_to AS "effectiveTo", is_active AS "isActive"
      FROM "unit_conversions" WHERE id = ${id}::uuid
    `;
    if (!existingRows.length) throw Errors.notFound('Conversion rule not found');
    const existing = existingRows[0];

    const nextFactor = data.toAcreFactor !== undefined ? toDecimal(data.toAcreFactor).toDecimalPlaces(6).toString() : existing.toAcreFactor;
    const nextLabel = data.label !== undefined ? data.label : existing.label;
    const nextNotes = data.notes !== undefined ? data.notes : existing.notes;
    const nextEffTo = data.effectiveTo !== undefined ? (data.effectiveTo ? new Date(data.effectiveTo) : null) : existing.effectiveTo;
    const nextActive = data.isActive !== undefined ? Boolean(data.isActive) : existing.isActive;

    const rows = await tx.$queryRaw`
      UPDATE "unit_conversions"
      SET to_acre_factor = ${nextFactor}::numeric, label = ${nextLabel}, notes = ${nextNotes},
          effective_to = ${nextEffTo}, is_active = ${nextActive}, updated_at = NOW()
      WHERE id = ${id}::uuid
      RETURNING id, district, unit::text AS unit, to_acre_factor::text AS "toAcreFactor", label, notes, effective_from AS "effectiveFrom", effective_to AS "effectiveTo", is_active AS "isActive", created_at AS "createdAt", updated_at AS "updatedAt"
    `;
    await recordAuditLog({
      req,
      module: 'master-data',
      action: 'AREA_CONVERSION_UPDATED',
      entityType: 'UnitConversion',
      entityId: id,
      beforeData: existing,
      afterData: rows[0],
      tx,
    });
    return { ...rows[0], toAcreFactor: Number(rows[0].toAcreFactor) };
  });
}

export async function convertAreaValue({ district, unit, value }) {
  const rows = await prisma.$queryRaw`
    SELECT id, district, unit::text AS unit, to_acre_factor::text AS "toAcreFactor", label, effective_from AS "effectiveFrom"
    FROM "unit_conversions"
    WHERE LOWER(district) = LOWER(${district}) AND unit::text = ${unit} AND is_active = true
      AND effective_from <= NOW() AND (effective_to IS NULL OR effective_to >= NOW())
    ORDER BY effective_from DESC
    LIMIT 1
  `;
  if (!rows.length) {
    throw Errors.notFound(`No active conversion rule found for ${unit} in district "${district}".`, 'CONVERSION_RULE_NOT_FOUND');
  }
  const factor = toDecimal(rows[0].toAcreFactor);
  const entered = roundQty(value);
  const acres = entered.mul(factor).toDecimalPlaces(4);
  return {
    originalValue: Number(entered.toString()),
    originalUnit: unit,
    district: rows[0].district,
    conversionFactor: Number(factor.toString()),
    canonicalAcres: Number(acres.toString()),
    ruleLabel: rows[0].label,
    ruleId: rows[0].id,
  };
}

// ============================================================
// FARMING SEASONS & CROPS (new additive `seasons` & `crops` tables)
// ============================================================

export async function listSeasons() {
  return prisma.season.findMany({
    include: { crops: { orderBy: { name: 'asc' } }, _count: { select: { crops: true } } },
    orderBy: { code: 'asc' },
  });
}

export async function createSeason({ data, req }) {
  return prisma.$transaction(async (tx) => {
    const code = data.code ? data.code.toUpperCase() : await generateUniqueModelCode(tx.season, '', data.name);
    const existing = await tx.season.findUnique({ where: { code } });
    if (existing) throw Errors.conflict(`Season code "${code}" already exists`, 'DUPLICATE_SEASON');
    const created = await tx.season.create({
      data: {
        code,
        name: data.name,
        startMonthDay: data.startMonthDay,
        endMonthDay: data.endMonthDay,
        startDate: data.startDate ? new Date(data.startDate) : null,
        endDate: data.endDate ? new Date(data.endDate) : null,
        description: data.description || null,
        isActive: data.isActive ?? true,
      },
      include: { crops: true },
    });
    await recordAuditLog({
      req,
      module: 'master-data',
      action: 'SEASON_CREATED',
      entityType: 'Season',
      entityId: created.id,
      afterData: created,
      tx,
    });
    return created;
  });
}

export async function updateSeason({ id, data, req }) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.season.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound('Season not found');
    const updated = await tx.season.update({
      where: { id },
      data: {
        ...(data.code !== undefined ? { code: data.code.toUpperCase() } : {}),
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.startMonthDay !== undefined ? { startMonthDay: data.startMonthDay } : {}),
        ...(data.endMonthDay !== undefined ? { endMonthDay: data.endMonthDay } : {}),
        ...(data.startDate !== undefined ? { startDate: data.startDate ? new Date(data.startDate) : null } : {}),
        ...(data.endDate !== undefined ? { endDate: data.endDate ? new Date(data.endDate) : null } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
      include: { crops: true },
    });
    await recordAuditLog({
      req,
      module: 'master-data',
      action: 'SEASON_UPDATED',
      entityType: 'Season',
      entityId: id,
      beforeData: existing,
      afterData: updated,
      tx,
    });
    return updated;
  });
}

export async function listCrops(query = {}) {
  const where = {};
  if (query.seasonId) where.seasonId = query.seasonId;
  if (query.isActive === 'true') where.isActive = true;
  if (query.isActive === 'false') where.isActive = false;
  return prisma.crop.findMany({
    where,
    include: { season: { select: { id: true, code: true, name: true, startMonthDay: true, endMonthDay: true } } },
    orderBy: [{ name: 'asc' }],
  });
}

export async function createCrop({ data, req }) {
  const season = await prisma.season.findUnique({ where: { id: data.seasonId } });
  if (!season) throw Errors.notFound('Selected farming season not found');

  return prisma.$transaction(async (tx) => {
    const code = data.code ? data.code.toUpperCase() : await generateUniqueModelCode(tx.crop, '', data.name);
    const dup = await tx.crop.findUnique({ where: { code } });
    if (dup) throw Errors.conflict(`Crop code "${code}" already exists`, 'DUPLICATE_CROP');
    const created = await tx.crop.create({
      data: { code, name: data.name, seasonId: data.seasonId, notes: data.notes || null, isActive: data.isActive ?? true },
      include: { season: { select: { id: true, code: true, name: true } } },
    });
    await recordAuditLog({
      req,
      module: 'master-data',
      action: 'CROP_CREATED',
      entityType: 'Crop',
      entityId: created.id,
      afterData: created,
      tx,
    });
    return created;
  });
}

export async function updateCrop({ id, data, req }) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.crop.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound('Crop not found');
    if (data.seasonId) {
      const season = await tx.season.findUnique({ where: { id: data.seasonId } });
      if (!season) throw Errors.notFound('Selected farming season not found');
    }
    const updated = await tx.crop.update({
      where: { id },
      data: {
        ...(data.code !== undefined ? { code: data.code.toUpperCase() } : {}),
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.seasonId !== undefined ? { seasonId: data.seasonId } : {}),
        ...(data.notes !== undefined ? { notes: data.notes } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
      include: { season: { select: { id: true, code: true, name: true } } },
    });
    await recordAuditLog({
      req,
      module: 'master-data',
      action: 'CROP_UPDATED',
      entityType: 'Crop',
      entityId: id,
      beforeData: existing,
      afterData: updated,
      tx,
    });
    return updated;
  });
}

// ============================================================
// EQUIPMENT CATEGORIES (reuses existing live `equipment_types`, NOT physical `equipment`)
// ============================================================

export async function listEquipmentCategories() {
  return prisma.equipmentType.findMany({
    include: { _count: { select: { equipment: true } } },
    orderBy: [{ category: 'asc' }, { name: 'asc' }],
  });
}

export async function createEquipmentCategory({ data, req }) {
  return prisma.$transaction(async (tx) => {
    const code = data.code ? data.code.toUpperCase() : await generateUniqueModelCode(tx.equipmentType, 'ET', data.name);
    const dup = await tx.equipmentType.findUnique({ where: { code } });
    if (dup) throw Errors.conflict(`Equipment category code "${code}" already exists`, 'DUPLICATE_EQUIPMENT_CATEGORY');
    const created = await tx.equipmentType.create({
      data: {
        code,
        name: data.name,
        category: data.category,
        defaultIntervalHrs: data.defaultIntervalHrs ?? null,
        requiresOperator: Boolean(data.requiresOperator),
        defaultDailyRate: data.defaultDailyRate ?? null,
        defaultDeposit: data.defaultDeposit ?? null,
        description: data.description || null,
        isActive: data.isActive ?? true,
      },
      include: { _count: { select: { equipment: true } } },
    });
    await recordAuditLog({
      req,
      module: 'master-data',
      action: 'EQUIPMENT_CATEGORY_CREATED',
      entityType: 'EquipmentType',
      entityId: created.id,
      afterData: created,
      tx,
    });
    return created;
  });
}

export async function updateEquipmentCategory({ id, data, req }) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.equipmentType.findUnique({ where: { id } });
    if (!existing) throw Errors.notFound('Equipment category not found');
    const updated = await tx.equipmentType.update({
      where: { id },
      data: {
        ...(data.code !== undefined ? { code: data.code.toUpperCase() } : {}),
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.category !== undefined ? { category: data.category } : {}),
        ...(data.defaultIntervalHrs !== undefined ? { defaultIntervalHrs: data.defaultIntervalHrs } : {}),
        ...(data.requiresOperator !== undefined ? { requiresOperator: data.requiresOperator } : {}),
        ...(data.defaultDailyRate !== undefined ? { defaultDailyRate: data.defaultDailyRate } : {}),
        ...(data.defaultDeposit !== undefined ? { defaultDeposit: data.defaultDeposit } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
      include: { _count: { select: { equipment: true } } },
    });
    await recordAuditLog({
      req,
      module: 'master-data',
      action: 'EQUIPMENT_CATEGORY_UPDATED',
      entityType: 'EquipmentType',
      entityId: id,
      beforeData: existing,
      afterData: updated,
      tx,
    });
    return updated;
  });
}
