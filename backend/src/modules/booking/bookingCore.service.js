import {
  getBookingPool,
  roundNum,
  normalizeIndianPhone,
  uuid,
  newCode,
  writeBookingAudit,
  emitBookingNotification,
  recordStatusHistory,
  buildHindiBookingMessage,
  formatIstDateTime,
} from './booking.db.js';
import {
  convertAreaToAcres,
  computeGeoJsonPolygonArea,
} from './geoAndUnits.service.js';
import { evaluateWeatherEligibility } from './weatherAndFuel.service.js';
import { Errors } from '../../shared/AppError.js';

// Map rental_services.billing_unit -> service_billing_unit enum ('PER_HOUR' | 'PER_ACRE' | 'PER_DAY')
export function toSnapshotBillingUnit(serviceBillingUnit) {
  const u = String(serviceBillingUnit || '').toUpperCase();
  if (u === 'PER_HOUR' || u === 'HOUR') return 'PER_HOUR';
  if (u === 'PER_ACRE' || u === 'ACRE') return 'PER_ACRE';
  if (u === 'PER_DAY' || u === 'DAY') return 'PER_DAY';
  return 'PER_ACRE';
}

// =========================================================================
// MASTER REFERENCE DATA
// =========================================================================

export async function getReferenceData() {
  const pool = getBookingPool();
  const [villages, seasons, crops, services, serviceResources, unitConversions, operators, depots] = await Promise.all([
    pool.query(`SELECT id, code, name, district, tehsil, state, pincode, latitude, longitude FROM villages WHERE is_active = true ORDER BY name ASC`),
    pool.query(`SELECT id, code, name, start_month_day, end_month_day, is_active FROM seasons WHERE is_active = true ORDER BY code ASC`),
    pool.query(`SELECT id, code, name, season_id FROM crops WHERE is_active = true ORDER BY name ASC`),
    pool.query(`SELECT id, code, name, description, billing_unit::text AS billing_unit, standard_rate, includes_operator, includes_fuel, default_deposit_amount, productivity_per_hour, default_setup_minutes, is_rate_configured FROM rental_services WHERE is_active = true ORDER BY code ASC`),
    pool.query(`SELECT service_id, resource_kind::text AS resource_kind, quantity, is_mandatory, compatibility_tag, notes FROM service_resources ORDER BY resource_kind ASC`),
    pool.query(`SELECT id, district, unit::text AS unit, to_acre_factor, label, is_active FROM unit_conversions WHERE is_active = true ORDER BY district ASC, unit ASC`),
    pool.query(
      `SELECT o.id, o.code, o.full_name, o.phone, o.home_village_id, v.name AS home_village_name, o.working_days, o.is_active,
              COALESCE((SELECT ARRAY_AGG(os.resource_kind::text) FROM operator_skills os WHERE os.operator_id = o.id), ARRAY[]::text[]) AS skills
       FROM operators o
       LEFT JOIN villages v ON v.id = o.home_village_id
       WHERE o.is_active = true
       ORDER BY o.code ASC`
    ),
    pool.query(`SELECT id, depot_code, depot_name, on_hand_litres, reserved_litres, (on_hand_litres - reserved_litres)::numeric AS available_litres, unit_price_inr, min_threshold_litres FROM diesel_depot_stock ORDER BY depot_code ASC`),
  ]);

  const resourcesByService = {};
  for (const sr of serviceResources.rows) {
    if (!resourcesByService[sr.service_id]) resourcesByService[sr.service_id] = [];
    resourcesByService[sr.service_id].push(sr);
  }

  return {
    villages: villages.rows,
    seasons: seasons.rows,
    crops: crops.rows,
    services: services.rows.map((s) => ({
      ...s,
      requiredResources: resourcesByService[s.id] || [],
    })),
    unitConversions: unitConversions.rows,
    operators: operators.rows,
    depots: depots.rows,
  };
}

// =========================================================================
// COMMAND CENTER DASHBOARD ANALYTICS (100% LIVE POSTGRESQL)
// =========================================================================

export async function getCommandCenterDashboard(filters = {}) {
  const pool = getBookingPool();
  const params = [];
  const clauses = [];

  if (filters.villageId) {
    params.push(filters.villageId);
    clauses.push(`f.village_id = $${params.length}::uuid`);
  }
  if (filters.cropType) {
    params.push(filters.cropType);
    clauses.push(`LOWER(COALESCE(b.crop_type, f.crop_type, '')) = LOWER($${params.length})`);
  }
  if (filters.serviceId) {
    params.push(filters.serviceId);
    clauses.push(`b.service_id = $${params.length}::uuid`);
  }
  if (filters.status) {
    params.push(filters.status);
    clauses.push(`b.status::text = $${params.length}`);
  }
  if (filters.dateFrom) {
    params.push(filters.dateFrom);
    clauses.push(`b.requested_start >= $${params.length}::timestamptz`);
  }
  if (filters.dateTo) {
    params.push(filters.dateTo);
    clauses.push(`b.requested_start <= $${params.length}::timestamptz`);
  }
  const whereBookings = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const [
    bookingStatsRes,
    inquiryStatsRes,
    fleetStatsRes,
    opStatsRes,
    toolStatsRes,
    stockStatsRes,
    fuelStatsRes,
    callbackStatsRes,
    recentInquiriesRes,
    upcomingBookingsRes,
    villageDemandRes,
    sourceBreakdownRes,
    statusBreakdownRes,
    equipmentDemandRes,
    weatherRes,
  ] = await Promise.all([
    pool.query(
      `SELECT
         COUNT(*)::int AS total_bookings,
         COUNT(*) FILTER (WHERE b.booking_type IN ('DIRECT', 'INQUIRY'))::int AS individual_requests,
         COUNT(*) FILTER (WHERE b.booking_type = 'GROUP_CHILD')::int AS bulk_requests,
         COUNT(*) FILTER (WHERE b.status = 'CONFIRMED' AND (b.requested_start AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date)::int AS confirmed_today,
         COUNT(*) FILTER (WHERE b.status = 'CONFIRMED' AND b.requested_start >= NOW())::int AS upcoming_bookings,
         COUNT(*) FILTER (WHERE b.status = 'IN_PROGRESS')::int AS active_jobs,
         COUNT(*) FILTER (WHERE b.status = 'PENDING' AND b.primary_equipment_id IS NULL AND b.is_draft = false)::int AS unassigned_requests,
         COUNT(*) FILTER (WHERE b.status = 'WAITLISTED')::int AS waitlist_count,
         COUNT(*) FILTER (WHERE b.weather_decision = 'WEATHER_BLOCKED' AND b.status NOT IN ('CANCELLED', 'COMPLETED'))::int AS weather_blocked,
         COUNT(*) FILTER (WHERE b.urgency IN ('HIGH', 'URGENT') AND b.status NOT IN ('CANCELLED', 'COMPLETED'))::int AS urgent_requests,
         COUNT(*) FILTER (WHERE b.status = 'RESCHEDULE_REQUIRED')::int AS reschedule_required,
         COALESCE(SUM(rs.estimated_amount) FILTER (WHERE b.status IN ('CONFIRMED', 'IN_PROGRESS', 'COMPLETED')), 0)::numeric AS expected_revenue
       FROM bookings b
       LEFT JOIN fields f ON f.id = b.field_id
       LEFT JOIN booking_rate_snapshots rs ON rs.booking_id = b.id
       ${whereBookings}`,
      params
    ),
    pool.query(
      `SELECT
         COUNT(*)::int AS total_inquiries,
         COUNT(*) FILTER (WHERE (received_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date)::int AS new_inquiries_today,
         COUNT(*) FILTER (WHERE status IN ('NEW', 'CONTACTED', 'FOLLOW_UP') AND lifecycle_stage NOT IN ('CONVERTED', 'REJECTED', 'ARCHIVED'))::int AS pending_verification,
         COUNT(*) FILTER (WHERE source = 'MISSED_CALL' AND status = 'NEW')::int AS missed_calls_open
       FROM inquiries`
    ),
    pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE et.code = 'TRACTOR' AND e.condition = 'ACTIVE' AND e."isActive" = true)::int AS available_tractors,
         COUNT(*) FILTER (WHERE e.category = 'ATTACHMENT' AND e.condition = 'ACTIVE' AND e."isActive" = true)::int AS available_attachments,
         COUNT(*) FILTER (WHERE e.category = 'HEAVY_MACHINE' AND e.condition = 'ACTIVE' AND e."isActive" = true)::int AS active_heavy_machines,
         COUNT(*) FILTER (WHERE e.condition = 'UNDER_MAINTENANCE' AND e."isActive" = true)::int AS under_maintenance,
         COUNT(*) FILTER (WHERE e.condition = 'BREAKDOWN' AND e."isActive" = true)::int AS broken_machines,
         COUNT(*) FILTER (WHERE e."isActive" = true AND e.category <> 'PORTABLE_TOOL')::int AS total_machines
       FROM equipment e
       LEFT JOIN equipment_types et ON et.id = e."equipmentTypeId"`
    ),
    pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE o.is_active = true)::int AS total_operators,
         COUNT(*) FILTER (
           WHERE o.is_active = true
             AND NOT EXISTS (
               SELECT 1 FROM operator_leaves ol
               WHERE ol.operator_id = o.id AND ol.status = 'APPROVED'
                 AND ol.start_time <= NOW() AND ol.end_time >= NOW()
             )
             AND NOT EXISTS (
               SELECT 1 FROM resource_allocations ra
               WHERE ra.resource_type = 'OPERATOR' AND ra.resource_id = o.id AND ra.status = 'ACTIVE'
                 AND ra.start_time <= NOW() AND ra.end_time >= NOW()
             )
         )::int AS available_operators
       FROM operators o`
    ),
    pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'OVERDUE' OR (status = 'CHECKED_OUT' AND "expectedReturnAt" < NOW()))::int AS overdue_tools,
         COUNT(*) FILTER (WHERE status IN ('CHECKED_OUT', 'OVERDUE'))::int AS checked_out_tools
       FROM tool_rentals`
    ),
    pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE "currentStock" <= "minStock")::int AS low_or_out_spares,
         COUNT(*) FILTER (WHERE "currentStock" <= 0)::int AS out_of_stock_spares,
         (SELECT COUNT(*)::int FROM fulfillment_requests WHERE status IN ('OPEN', 'IN_PROGRESS')) AS open_fulfillment_requests
       FROM spare_parts WHERE "isActive" = true`
    ),
    pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE is_powered = true AND current_estimated_l <= min_reserve_l * 1.5)::int AS low_fuel_machines,
         COALESCE((SELECT SUM(on_hand_litres - reserved_litres) FROM diesel_depot_stock), 0)::numeric AS depot_diesel_available_l
       FROM equipment_fuel_configs`
    ),
    pool.query(
      `SELECT COUNT(*)::int AS pending_callbacks FROM callback_tasks WHERE status IN ('PENDING', 'IN_PROGRESS', 'RESCHEDULED')`
    ),
    pool.query(
      `SELECT i.id, i.code, i.source::text AS source, i.status::text AS status, i.lifecycle_stage, i.caller_name, i.phone,
              i.urgency, i.is_simulated, i.received_at, f.full_name AS farmer_name, v.name AS village_name, rs.name AS service_name
       FROM inquiries i
       LEFT JOIN farmers f ON f.id = i.farmer_id
       LEFT JOIN villages v ON v.id = i.village_id
       LEFT JOIN rental_services rs ON rs.id = i.requested_service_id
       ORDER BY i.received_at DESC
       LIMIT 6`
    ),
    pool.query(
      `SELECT b.id, b.code, b.status::text AS status, b.booking_stage, b.urgency, b.requested_start, b.requested_end,
              b.weather_decision, b.fuel_readiness, b.stock_readiness,
              f.full_name AS farmer_name, fld.name AS field_name, v.name AS village_name,
              rs.name AS service_name, brs.estimated_amount
       FROM bookings b
       LEFT JOIN farmers f ON f.id = b.farmer_id
       LEFT JOIN fields fld ON fld.id = b.field_id
       LEFT JOIN villages v ON v.id = fld.village_id
       LEFT JOIN rental_services rs ON rs.id = b.service_id
       LEFT JOIN booking_rate_snapshots brs ON brs.booking_id = b.id
       WHERE b.status NOT IN ('CANCELLED', 'COMPLETED')
       ORDER BY b.requested_start ASC NULLS LAST
       LIMIT 8`
    ),
    pool.query(
      `SELECT COALESCE(v.name, 'Unassigned') AS village, COUNT(*)::int AS bookings,
              COALESCE(SUM(fld.standardized_acres), 0)::numeric AS acres
       FROM bookings b
       LEFT JOIN fields fld ON fld.id = b.field_id
       LEFT JOIN villages v ON v.id = fld.village_id
       GROUP BY v.name
       ORDER BY bookings DESC
       LIMIT 8`
    ),
    pool.query(
      `SELECT source::text AS source, COUNT(*)::int AS count FROM inquiries GROUP BY source ORDER BY count DESC`
    ),
    pool.query(
      `SELECT status::text AS status, COUNT(*)::int AS count FROM bookings GROUP BY status ORDER BY count DESC`
    ),
    pool.query(
      `SELECT rs.name AS service, COUNT(b.id)::int AS count
       FROM rental_services rs
       LEFT JOIN bookings b ON b.service_id = rs.id
       GROUP BY rs.name
       ORDER BY count DESC`
    ),
    pool.query(
      `SELECT COALESCE(SUM(rainfall_mm), 0)::numeric AS total_rain_mm,
              MAX(recorded_date) AS latest_date
       FROM weather_records`
    ),
  ]);

  const bs = bookingStatsRes.rows[0];
  const is = inquiryStatsRes.rows[0];
  const fs = fleetStatsRes.rows[0];
  const os = opStatsRes.rows[0];
  const ts = toolStatsRes.rows[0];
  const ss = stockStatsRes.rows[0];
  const fls = fuelStatsRes.rows[0];
  const cs = callbackStatsRes.rows[0];

  return {
    kpis: {
      newInquiriesToday: is.new_inquiries_today,
      pendingVerification: is.pending_verification,
      totalInquiries: is.total_inquiries,
      individualRequests: bs.individual_requests,
      bulkRequests: bs.bulk_requests,
      confirmedToday: bs.confirmed_today,
      upcomingBookings: bs.upcoming_bookings,
      activeJobs: bs.active_jobs,
      unassignedRequests: bs.unassigned_requests,
      waitlistCount: bs.waitlist_count,
      weatherBlocked: bs.weather_blocked,
      urgentRequests: bs.urgent_requests,
      rescheduleRequired: bs.reschedule_required,
      expectedRevenue: roundNum(bs.expected_revenue, 2),
      availableTractors: fs.available_tractors,
      availableAttachments: fs.available_attachments,
      activeHeavyMachines: fs.active_heavy_machines,
      machinesUnderMaintenance: fs.under_maintenance,
      brokenMachines: fs.broken_machines,
      totalMachines: fs.total_machines,
      totalOperators: os.total_operators,
      availableOperators: os.available_operators,
      overdueTools: ts.overdue_tools,
      checkedOutTools: ts.checked_out_tools,
      lowOrOutSpares: ss.low_or_out_spares,
      outOfStockSpares: ss.out_of_stock_spares,
      openFulfillmentRequests: ss.open_fulfillment_requests,
      lowFuelMachines: fls.low_fuel_machines,
      depotDieselAvailableL: roundNum(fls.depot_diesel_available_l, 2),
      pendingCallbacks: cs.pending_callbacks,
      cumulativeRainfallMm: roundNum(weatherRes.rows[0]?.total_rain_mm || 0, 2),
    },
    charts: {
      enquiriesBySource: sourceBreakdownRes.rows,
      bookingsByStatus: statusBreakdownRes.rows,
      equipmentDemand: equipmentDemandRes.rows,
      villageDemand: villageDemandRes.rows,
    },
    recentInquiries: recentInquiriesRes.rows,
    upcomingBookings: upcomingBookingsRes.rows,
  };
}

// =========================================================================
// UNIFIED INQUIRY MANAGEMENT
// =========================================================================

export async function listInquiries(filters = {}) {
  const pool = getBookingPool();
  const params = [];
  const clauses = [];
  if (filters.source) {
    params.push(filters.source);
    clauses.push(`i.source::text = $${params.length}`);
  }
  if (filters.status) {
    params.push(filters.status);
    clauses.push(`(i.status::text = $${params.length} OR i.lifecycle_stage = $${params.length})`);
  }
  if (filters.urgency) {
    params.push(filters.urgency);
    clauses.push(`i.urgency = $${params.length}`);
  }
  if (filters.villageId) {
    params.push(filters.villageId);
    clauses.push(`i.village_id = $${params.length}::uuid`);
  }
  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    clauses.push(`(i.code ILIKE $${params.length} OR COALESCE(i.caller_name, '') ILIKE $${params.length} OR COALESCE(i.phone, '') ILIKE $${params.length} OR COALESCE(i.notes, '') ILIKE $${params.length})`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await pool.query(
    `SELECT i.*, i.source::text AS source, i.status::text AS status,
            f.code AS farmer_code, f.full_name AS farmer_name,
            v.name AS village_name, v.district AS village_district,
            fld.code AS field_code, fld.name AS field_name, fld.standardized_acres,
            rs.code AS service_code, rs.name AS service_name,
            fg.name AS group_name,
            cb.code AS converted_booking_code,
            (SELECT COUNT(*)::int FROM inquiry_follow_ups fu WHERE fu.inquiry_id = i.id) AS follow_up_count
     FROM inquiries i
     LEFT JOIN farmers f ON f.id = i.farmer_id
     LEFT JOIN villages v ON v.id = i.village_id
     LEFT JOIN fields fld ON fld.id = i.field_id
     LEFT JOIN rental_services rs ON rs.id = i.requested_service_id
     LEFT JOIN farmer_groups fg ON fg.id = i.farmer_group_id
     LEFT JOIN bookings cb ON cb.id = i.converted_booking_id
     ${where}
     ORDER BY i.received_at DESC
     LIMIT 150`,
    params
  );
  return rows;
}

export async function createManualInquiry(payload, user, req) {
  const pool = getBookingPool();
  const phoneNorm = normalizeIndianPhone(payload.phone);
  const id = uuid();
  const code = newCode('INQ');

  // Auto-match existing farmer by normalized phone if not explicitly supplied
  let farmerId = payload.farmerId || null;
  let villageId = payload.villageId || null;
  let callerName = payload.callerName || null;
  if (!farmerId && phoneNorm.normalized10.length === 10) {
    const match = await pool.query(
      `SELECT id, full_name, village_id FROM farmers
       WHERE RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $1 LIMIT 1`,
      [phoneNorm.normalized10]
    );
    if (match.rows.length > 0) {
      farmerId = match.rows[0].id;
      villageId = villageId || match.rows[0].village_id;
      callerName = callerName || match.rows[0].full_name;
    }
  }

  const allowedSources = ['PHONE_CALL', 'MISSED_CALL', 'WHATSAPP_TEXT', 'WHATSAPP_VOICE', 'WALK_IN', 'VILLAGE_REP'];
  const mappedSource = allowedSources.includes(payload.source) ? payload.source : 'WALK_IN';

  const { rows } = await pool.query(
    `INSERT INTO inquiries (
      id, code, source, status, lifecycle_stage, phone, caller_name, received_at,
      farmer_id, village_id, district, field_id, farmer_group_id, requested_service_id,
      crop_type, preferred_date_start, preferred_date_end, preferred_time,
      estimated_quantity, measurement_unit, booking_type, urgency, notes,
      next_follow_up_at, assigned_to_user_id, provider, is_simulated, created_at, updated_at
    ) VALUES (
      $1::uuid, $2, $3::"InquirySource", 'NEW'::"InquiryStatus", 'NEW', $4, $5, NOW(),
      $6::uuid, $7::uuid, $8, $9::uuid, $10::uuid, $11::uuid,
      $12, $13::timestamptz, $14::timestamptz, $15,
      $16, $17, $18, $19, $20,
      $21::timestamptz, $22, 'MANUAL', false, NOW(), NOW()
    ) RETURNING *`,
    [
      id,
      code,
      mappedSource,
      phoneNorm.e164 || payload.phone || 'UNKNOWN',
      callerName,
      farmerId,
      villageId,
      payload.district || null,
      payload.fieldId || null,
      payload.farmerGroupId || null,
      payload.requestedServiceId || null,
      payload.cropType || null,
      payload.preferredDateStart || null,
      payload.preferredDateEnd || null,
      payload.preferredTime || null,
      payload.estimatedQuantity ?? null,
      payload.measurementUnit || null,
      payload.bookingType || 'INDIVIDUAL',
      payload.urgency || 'NORMAL',
      payload.notes || null,
      payload.nextFollowUpAt || null,
      user?.id || null,
    ]
  );

  await emitBookingNotification({
    eventType: 'NEW_INQUIRY_RECEIVED',
    recipientType: 'BOOKING_MANAGER',
    recipientName: 'Booking Manager',
    subject: `New Inquiry ${code}: ${callerName || phoneNorm.e164}`,
    message: `Manual ${mappedSource} inquiry recorded for ${callerName || phoneNorm.e164}.`,
    language: 'en',
    sourceEntityType: 'Inquiry',
    sourceEntityId: id,
    dedupeKey: `inq-created:${code}`,
    createdById: user?.id || null,
  });

  await writeBookingAudit({
    actor: user,
    action: 'INQUIRY_CREATED',
    entityType: 'Inquiry',
    entityId: id,
    afterData: rows[0],
    req,
  });

  return rows[0];
}

export async function updateInquiry(id, payload, user) {
  const pool = getBookingPool();
  const stageMap = {
    NEW: 'NEW',
    UNDER_REVIEW: 'CONTACTED',
    INFORMATION_REQUIRED: 'FOLLOW_UP',
    READY_FOR_BOOKING: 'FOLLOW_UP',
    CONVERTED: 'CONVERTED',
    REJECTED: 'LOST',
    CANCELLED: 'CLOSED',
    ARCHIVED: 'CLOSED',
  };
  const nextStage = payload.lifecycleStage || null;
  const nextStatus = payload.status || (nextStage ? stageMap[nextStage] : null) || null;

  const { rows } = await pool.query(
    `UPDATE inquiries
     SET is_read = COALESCE($2, is_read),
         lifecycle_stage = COALESCE($3, lifecycle_stage),
         status = COALESCE($4::"InquiryStatus", status),
         farmer_id = COALESCE($5::uuid, farmer_id),
         field_id = COALESCE($6::uuid, field_id),
         village_id = COALESCE($7::uuid, village_id),
         requested_service_id = COALESCE($8::uuid, requested_service_id),
         farmer_group_id = COALESCE($9::uuid, farmer_group_id),
         urgency = COALESCE($10, urgency),
         notes = COALESCE($11, notes),
         rejection_reason = COALESCE($12, rejection_reason),
         reviewed_at = CASE WHEN $3 IN ('UNDER_REVIEW','READY_FOR_BOOKING','REJECTED') THEN NOW() ELSE reviewed_at END,
         reviewed_by_user_id = CASE WHEN $3 IN ('UNDER_REVIEW','READY_FOR_BOOKING','REJECTED') THEN $13 ELSE reviewed_by_user_id END,
         archived_at = CASE WHEN $3 = 'ARCHIVED' THEN NOW() ELSE archived_at END,
         updated_at = NOW()
     WHERE id = $1::uuid
     RETURNING *`,
    [
      id,
      payload.isRead ?? null,
      nextStage,
      nextStatus,
      payload.farmerId || null,
      payload.fieldId || null,
      payload.villageId || null,
      payload.requestedServiceId || null,
      payload.farmerGroupId || null,
      payload.urgency || null,
      payload.notes ?? null,
      payload.rejectionReason ?? null,
      user?.id || null,
    ]
  );
  if (!rows.length) throw Errors.notFound('Inquiry not found');
  return rows[0];
}

export async function addInquiryFollowUp(inquiryId, payload, user) {
  const pool = getBookingPool();
  const id = uuid();
  const { rows } = await pool.query(
    `INSERT INTO inquiry_follow_ups (
      id, inquiry_id, note, outcome, contacted_at, next_follow_up_at, created_by_user_id, created_at
    ) VALUES ($1::uuid, $2::uuid, $3, $4, NOW(), $5::timestamptz, $6, NOW())
    RETURNING *`,
    [id, inquiryId, payload.note, payload.outcome || 'NOTE', payload.nextFollowUpAt || null, user?.id || null]
  );
  await pool.query(
    `UPDATE inquiries SET next_follow_up_at = COALESCE($2::timestamptz, next_follow_up_at), status = CASE WHEN status = 'NEW' THEN 'FOLLOW_UP'::"InquiryStatus" ELSE status END, updated_at = NOW() WHERE id = $1::uuid`,
    [inquiryId, payload.nextFollowUpAt || null]
  );
  return rows[0];
}

export async function getInquiryDetail(inquiryId) {
  const pool = getBookingPool();
  const [inq, followUps] = await Promise.all([
    pool.query(
      `SELECT i.*, f.full_name AS farmer_name, f.code AS farmer_code, v.name AS village_name,
              fld.name AS field_name, fld.standardized_acres, rs.name AS service_name
       FROM inquiries i
       LEFT JOIN farmers f ON f.id = i.farmer_id
       LEFT JOIN villages v ON v.id = i.village_id
       LEFT JOIN fields fld ON fld.id = i.field_id
       LEFT JOIN rental_services rs ON rs.id = i.requested_service_id
       WHERE i.id = $1::uuid`,
      [inquiryId]
    ),
    pool.query(`SELECT * FROM inquiry_follow_ups WHERE inquiry_id = $1::uuid ORDER BY created_at DESC`, [inquiryId]),
  ]);
  if (!inq.rows.length) throw Errors.notFound('Inquiry not found');
  return { ...inq.rows[0], followUps: followUps.rows };
}

// =========================================================================
// FARMER MANAGEMENT
// =========================================================================

export async function listFarmers({ search, villageId, groupId } = {}) {
  const pool = getBookingPool();
  const params = [];
  const clauses = ['f.is_active = true'];
  if (villageId) {
    params.push(villageId);
    clauses.push(`f.village_id = $${params.length}::uuid`);
  }
  if (groupId) {
    params.push(groupId);
    clauses.push(`EXISTS (SELECT 1 FROM farmer_group_members gm WHERE gm.farmer_id = f.id AND gm.group_id = $${params.length}::uuid AND gm.is_active = true)`);
  }
  if (search) {
    params.push(`%${search.trim()}%`);
    clauses.push(`(f.full_name ILIKE $${params.length} OR f.phone ILIKE $${params.length} OR f.code ILIKE $${params.length} OR COALESCE(v.name, '') ILIKE $${params.length})`);
  }
  const { rows } = await pool.query(
    `SELECT f.*, f.communication_preference::text AS communication_preference,
            v.name AS village_name, v.district,
            (SELECT COUNT(*)::int FROM fields fld WHERE fld.farmer_id = f.id AND fld.is_active = true) AS field_count,
            (SELECT COUNT(*)::int FROM bookings b WHERE b.farmer_id = f.id) AS booking_count,
            COALESCE((
              SELECT SUM(inv."outstandingAmount") FROM invoices inv
              WHERE inv."farmerId" = f.id::text AND inv.status IN ('ISSUED', 'PARTIALLY_PAID')
            ), 0)::numeric AS outstanding_dues,
            (SELECT fg.name FROM farmer_group_members gm JOIN farmer_groups fg ON fg.id = gm.group_id
             WHERE gm.farmer_id = f.id AND gm.is_active = true LIMIT 1) AS group_name
     FROM farmers f
     LEFT JOIN villages v ON v.id = f.village_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY f.full_name ASC
     LIMIT 200`,
    params
  );
  return rows;
}

export async function getFarmerDetail(id) {
  const pool = getBookingPool();
  const [farmerRes, fieldsRes, bookingsRes, invoicesRes, groupsRes] = await Promise.all([
    pool.query(
      `SELECT f.*, v.name AS village_name, v.district
       FROM farmers f
       LEFT JOIN villages v ON v.id = f.village_id
       WHERE f.id = $1::uuid`,
      [id]
    ),
    pool.query(
      `SELECT fld.*, fld.original_unit::text AS original_unit, v.name AS village_name, v.district
       FROM fields fld
       LEFT JOIN villages v ON v.id = fld.village_id
       WHERE fld.farmer_id = $1::uuid AND fld.is_active = true
       ORDER BY fld.created_at DESC`,
      [id]
    ),
    pool.query(
      `SELECT b.id, b.code, b.status::text AS status, b.booking_type::text AS booking_type,
              b.requested_start, b.requested_end, b.crop_type, b.urgency,
              rs.name AS service_name, fld.name AS field_name, brs.estimated_amount
       FROM bookings b
       LEFT JOIN rental_services rs ON rs.id = b.service_id
       LEFT JOIN fields fld ON fld.id = b.field_id
       LEFT JOIN booking_rate_snapshots brs ON brs.booking_id = b.id
       WHERE b.farmer_id = $1::uuid
       ORDER BY b.created_at DESC
       LIMIT 30`,
      [id]
    ),
    pool.query(
      `SELECT id, "invoiceNumber", status::text AS status, "totalAmount", "paidAmount", "outstandingAmount", "issuedAt"
       FROM invoices WHERE "farmerId" = $1 ORDER BY "issuedAt" DESC LIMIT 20`,
      [id]
    ),
    pool.query(
      `SELECT fg.id, fg.code, fg.name, fg.representative_name
       FROM farmer_group_members gm
       JOIN farmer_groups fg ON fg.id = gm.group_id
       WHERE gm.farmer_id = $1::uuid AND gm.is_active = true`,
      [id]
    ),
  ]);
  if (!farmerRes.rows.length) throw Errors.notFound('Farmer not found');
  const outstandingDues = invoicesRes.rows
    .filter((i) => ['ISSUED', 'PARTIALLY_PAID'].includes(i.status))
    .reduce((sum, i) => sum + Number(i.outstandingAmount || 0), 0);
  return {
    ...farmerRes.rows[0],
    fields: fieldsRes.rows,
    bookings: bookingsRes.rows,
    invoices: invoicesRes.rows,
    groups: groupsRes.rows,
    outstandingDues: roundNum(outstandingDues, 2),
  };
}

export async function createFarmer(payload, user, req) {
  const pool = getBookingPool();
  const norm = normalizeIndianPhone(payload.phone);
  if (!norm.normalized10 || norm.normalized10.length !== 10) {
    throw Errors.badRequest('Please enter a valid 10-digit Indian mobile number', 'INVALID_PHONE');
  }
  const dup = await pool.query(
    `SELECT id, code, full_name FROM farmers
     WHERE RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '\\D', '', 'g'), 10) = $1 LIMIT 1`,
    [norm.normalized10]
  );
  if (dup.rows.length > 0) {
    throw Errors.conflict(
      `Farmer already registered with this mobile number (${dup.rows[0].code} — ${dup.rows[0].full_name}).`,
      'DUPLICATE_FARMER_PHONE',
      { existingFarmer: dup.rows[0] }
    );
  }
  const id = uuid();
  const code = newCode('FRM');
  const { rows } = await pool.query(
    `INSERT INTO farmers (
      id, code, full_name, phone, alternate_phone, village_id, address,
      primary_crop, communication_preference, notes, is_active, created_at, updated_at
    ) VALUES (
      $1::uuid, $2, $3, $4, $5, $6::uuid, $7, $8, $9::"CommunicationPreference", $10, true, NOW(), NOW()
    ) RETURNING *`,
    [
      id,
      code,
      payload.fullName.trim(),
      norm.normalized10,
      payload.alternatePhone ? normalizeIndianPhone(payload.alternatePhone).normalized10 : null,
      payload.villageId,
      payload.address || null,
      payload.primaryCrop || null,
      payload.communicationPreference || 'PHONE',
      payload.notes || null,
    ]
  );
  await writeBookingAudit({ actor: user, action: 'FARMER_CREATED', entityType: 'Farmer', entityId: id, afterData: rows[0], req });
  return rows[0];
}

export async function updateFarmer(id, payload) {
  const pool = getBookingPool();
  const { rows } = await pool.query(
    `UPDATE farmers
     SET full_name = COALESCE($2, full_name),
         alternate_phone = COALESCE($3, alternate_phone),
         village_id = COALESCE($4::uuid, village_id),
         address = COALESCE($5, address),
         primary_crop = COALESCE($6, primary_crop),
         communication_preference = COALESCE($7::"CommunicationPreference", communication_preference),
         notes = COALESCE($8, notes),
         updated_at = NOW()
     WHERE id = $1::uuid
     RETURNING *`,
    [
      id,
      payload.fullName || null,
      payload.alternatePhone || null,
      payload.villageId || null,
      payload.address ?? null,
      payload.primaryCrop ?? null,
      payload.communicationPreference || null,
      payload.notes ?? null,
    ]
  );
  if (!rows.length) throw Errors.notFound('Farmer not found');
  return rows[0];
}

// =========================================================================
// FIELD & LAND MANAGEMENT (WITH CONVERSION & GEOSPATIAL POLYGON)
// =========================================================================

export async function listFields({ farmerId, villageId, search } = {}) {
  const pool = getBookingPool();
  const params = [];
  const clauses = ['fld.is_active = true'];
  if (farmerId) {
    params.push(farmerId);
    clauses.push(`fld.farmer_id = $${params.length}::uuid`);
  }
  if (villageId) {
    params.push(villageId);
    clauses.push(`fld.village_id = $${params.length}::uuid`);
  }
  if (search) {
    params.push(`%${search.trim()}%`);
    clauses.push(`(fld.name ILIKE $${params.length} OR fld.code ILIKE $${params.length} OR f.full_name ILIKE $${params.length} OR COALESCE(v.name, '') ILIKE $${params.length})`);
  }
  const { rows } = await pool.query(
    `SELECT fld.*, fld.original_unit::text AS original_unit,
            f.code AS farmer_code, f.full_name AS farmer_name, f.phone AS farmer_phone,
            v.name AS village_name, v.district, v.latitude AS village_lat, v.longitude AS village_lng
     FROM fields fld
     JOIN farmers f ON f.id = fld.farmer_id
     LEFT JOIN villages v ON v.id = fld.village_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY fld.created_at DESC
     LIMIT 200`,
    params
  );
  return rows;
}

export async function createField(payload, user, req) {
  const pool = getBookingPool();
  const vRes = await pool.query(`SELECT id, district FROM villages WHERE id = $1::uuid`, [payload.villageId]);
  if (!vRes.rows.length) throw Errors.notFound('Village not found');
  const district = vRes.rows[0].district;

  const conv = await convertAreaToAcres({
    originalArea: payload.originalArea,
    unit: payload.originalUnit || 'ACRE',
    district,
  });

  // Optional GeoJSON polygon validation & area calculation
  let normalizedPolygon = null;
  let mapEstimatedAcres = null;
  let centroidLat = null;
  let centroidLng = null;
  let measuredAreaSqm = null;
  let discrepancyPct = null;
  let lat = payload.latitude ?? null;
  let lon = payload.longitude ?? null;
  const entranceLat = payload.entranceLat ?? null;
  const entranceLng = payload.entranceLng ?? null;
  if (payload.geojsonPolygon) {
    const poly = computeGeoJsonPolygonArea(payload.geojsonPolygon);
    normalizedPolygon = poly.normalizedGeoJson;
    mapEstimatedAcres = poly.acres;
    centroidLat = poly.centroid?.latitude ?? null;
    centroidLng = poly.centroid?.longitude ?? null;
    measuredAreaSqm = poly.sqMetres ?? null;
    if (conv.standardizedAcres && conv.standardizedAcres > 0 && mapEstimatedAcres != null) {
      const rawPct = ((mapEstimatedAcres - conv.standardizedAcres) / conv.standardizedAcres) * 100;
      discrepancyPct = Math.max(-9999.99, Math.min(9999.99, roundNum(rawPct, 2)));
    }
    if (lat == null) lat = centroidLat;
    if (lon == null) lon = centroidLng;
  }

  const id = uuid();
  const code = newCode('FLD');
  const { rows } = await pool.query(
    `INSERT INTO fields (
      id, code, name, farmer_id, village_id, original_area, original_unit,
      conversion_factor, standardized_acres, crop_type, latitude, longitude,
      entrance_lat, entrance_lng, centroid_lat, centroid_lng,
      measured_area_sqm, measured_at, measurement_source, discrepancy_pct,
      access_instructions, soil_type, irrigation_status, terrain_type,
      road_accessibility, geojson_polygon, map_estimated_acres,
      area_verified, area_verification_notes, last_verified_at,
      is_active, created_at, updated_at
    ) VALUES (
      $1::uuid, $2, $3, $4::uuid, $5::uuid, $6, $7::"LandUnit",
      $8, $9, $10, $11, $12,
      $13, $14, $15, $16,
      $17, $18, $19, $20,
      $21, $22, $23, $24,
      $25, $26::jsonb, $27,
      $28, $29, $30,
      true, NOW(), NOW()
    ) RETURNING *`,
    [
      id,
      code,
      payload.name.trim(),
      payload.farmerId,
      payload.villageId,
      conv.originalArea,
      conv.originalUnit,
      conv.conversionFactor ?? 0,
      conv.standardizedAcres ?? 0,
      payload.cropType || null,
      lat,
      lon,
      entranceLat,
      entranceLng,
      centroidLat,
      centroidLng,
      measuredAreaSqm,
      normalizedPolygon ? new Date() : null,
      normalizedPolygon ? 'MAP_POLYGON_ESTIMATE' : null,
      discrepancyPct,
      payload.accessInstructions || null,
      payload.soilType || null,
      payload.irrigationStatus || null,
      payload.terrainType || null,
      payload.roadAccessibility || null,
      normalizedPolygon ? JSON.stringify(normalizedPolygon) : null,
      mapEstimatedAcres,
      conv.verified,
      conv.warning || null,
      conv.verified ? new Date() : null,
    ]
  );

  await writeBookingAudit({ actor: user, action: 'FIELD_CREATED', entityType: 'Field', entityId: id, afterData: rows[0], req });
  return { field: rows[0], conversion: conv };
}

export async function updateFieldPolygon(fieldId, { geojsonPolygon, latitude, longitude, entranceLat, entranceLng }) {
  const pool = getBookingPool();
  const poly = geojsonPolygon ? computeGeoJsonPolygonArea(geojsonPolygon) : null;
  const { rows } = await pool.query(
    `UPDATE fields
     SET geojson_polygon = COALESCE($2::jsonb, geojson_polygon),
         map_estimated_acres = COALESCE($3, map_estimated_acres),
         latitude = COALESCE($4, latitude),
         longitude = COALESCE($5, longitude),
         entrance_lat = COALESCE($6, entrance_lat),
         entrance_lng = COALESCE($7, entrance_lng),
         centroid_lat = COALESCE($8, centroid_lat),
         centroid_lng = COALESCE($9, centroid_lng),
         measured_area_sqm = COALESCE($10, measured_area_sqm),
         measured_at = CASE WHEN $2::jsonb IS NOT NULL THEN NOW() ELSE measured_at END,
         measurement_source = CASE WHEN $2::jsonb IS NOT NULL THEN 'MAP_POLYGON_ESTIMATE' ELSE measurement_source END,
         updated_at = NOW()
     WHERE id = $1::uuid
     RETURNING *`,
    [
      fieldId,
      poly ? JSON.stringify(poly.normalizedGeoJson) : null,
      poly ? poly.acres : null,
      latitude ?? poly?.centroid?.latitude ?? null,
      longitude ?? poly?.centroid?.longitude ?? null,
      entranceLat ?? null,
      entranceLng ?? null,
      poly?.centroid?.latitude ?? null,
      poly?.centroid?.longitude ?? null,
      poly?.sqMetres ?? null,
    ]
  );
  if (!rows.length) throw Errors.notFound('Field not found');
  return { field: rows[0], polygonStats: poly };
}

// =========================================================================
// FARMER GROUPS & SARPANCH BULK BOOKINGS
// =========================================================================

export async function listFarmerGroups() {
  const pool = getBookingPool();
  const { rows } = await pool.query(
    `SELECT fg.*, v.name AS village_name, v.district,
            (SELECT COUNT(*)::int FROM farmer_group_members gm WHERE gm.group_id = fg.id AND gm.is_active = true) AS member_count,
            COALESCE((
              SELECT json_agg(json_build_object(
                'id', gr.id, 'service_id', gr.service_id, 'service_name', rs.name,
                'agreed_rate', gr.agreed_rate, 'standard_rate', rs.standard_rate, 'billing_unit', gr.billing_unit::text
              ))
              FROM group_rates gr JOIN rental_services rs ON rs.id = gr.service_id
              WHERE gr.group_id = fg.id AND gr.is_active = true
            ), '[]'::json) AS group_rates,
            (SELECT COUNT(*)::int FROM group_bookings gb WHERE gb.farmer_group_id = fg.id) AS bulk_booking_count
     FROM farmer_groups fg
     LEFT JOIN villages v ON v.id = fg.village_id
     WHERE fg.is_active = true
     ORDER BY fg.created_at DESC`
  );
  return rows;
}

export async function getFarmerGroupDetail(id) {
  const pool = getBookingPool();
  const [groupRes, membersRes, ratesRes, bulksRes] = await Promise.all([
    pool.query(
      `SELECT fg.*, v.name AS village_name, v.district FROM farmer_groups fg LEFT JOIN villages v ON v.id = fg.village_id WHERE fg.id = $1::uuid`,
      [id]
    ),
    pool.query(
      `SELECT gm.id AS membership_id, f.id, f.code, f.full_name, f.phone, v.name AS village_name,
              (SELECT json_agg(json_build_object('id', fld.id, 'name', fld.name, 'standardized_acres', fld.standardized_acres, 'crop_type', fld.crop_type))
               FROM fields fld WHERE fld.farmer_id = f.id AND fld.is_active = true) AS fields
       FROM farmer_group_members gm
       JOIN farmers f ON f.id = gm.farmer_id
       LEFT JOIN villages v ON v.id = f.village_id
       WHERE gm.group_id = $1::uuid AND gm.is_active = true
       ORDER BY f.full_name`,
      [id]
    ),
    pool.query(
      `SELECT gr.*, gr.billing_unit::text AS billing_unit, rs.name AS service_name, rs.code AS service_code, rs.standard_rate
       FROM group_rates gr JOIN rental_services rs ON rs.id = gr.service_id
       WHERE gr.group_id = $1::uuid AND gr.is_active = true`,
      [id]
    ),
    pool.query(
      `SELECT gb.*, gb.status::text AS status, rs.name AS service_name,
              (SELECT COUNT(*)::int FROM bookings b WHERE b.group_booking_id = gb.id) AS child_count,
              (SELECT COUNT(*)::int FROM bookings b WHERE b.group_booking_id = gb.id AND b.status = 'CONFIRMED') AS confirmed_count,
              (SELECT COUNT(*)::int FROM bookings b WHERE b.group_booking_id = gb.id AND b.status = 'WAITLISTED') AS waitlisted_count
       FROM group_bookings gb
       LEFT JOIN rental_services rs ON rs.id = gb.service_id
       WHERE gb.farmer_group_id = $1::uuid
       ORDER BY gb.created_at DESC`,
      [id]
    ),
  ]);
  if (!groupRes.rows.length) throw Errors.notFound('Farmer group not found');
  return { ...groupRes.rows[0], members: membersRes.rows, rates: ratesRes.rows, bulkBookings: bulksRes.rows };
}

export async function createFarmerGroup(payload, user) {
  const pool = getBookingPool();
  const id = uuid();
  const code = newCode('GRP');
  const { rows } = await pool.query(
    `INSERT INTO farmer_groups (
      id, code, name, village_id, representative_id, representative_name,
      representative_phone, sarpanch_contact, notes, is_active, created_at, updated_at
    ) VALUES ($1::uuid, $2, $3, $4::uuid, $5::uuid, $6, $7, $8, $9, true, NOW(), NOW())
    RETURNING *`,
    [
      id,
      code,
      payload.name.trim(),
      payload.villageId,
      payload.representativeId || null,
      payload.representativeName || null,
      payload.representativePhone ? normalizeIndianPhone(payload.representativePhone).normalized10 : null,
      payload.sarpanchContact || null,
      payload.notes || null,
    ]
  );
  if (payload.serviceId && payload.agreedRate != null) {
    const svc = await pool.query(`SELECT billing_unit::text AS billing_unit FROM rental_services WHERE id = $1::uuid`, [payload.serviceId]);
    if (svc.rows.length) {
      await pool.query(
        `INSERT INTO group_rates (id, group_id, service_id, agreed_rate, billing_unit, effective_from, notes, is_active)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::service_billing_unit, NOW(), $6, true)`,
        [uuid(), id, payload.serviceId, roundNum(payload.agreedRate, 2), toSnapshotBillingUnit(svc.rows[0].billing_unit), `Initial negotiated rate`]
      );
    }
  }
  await emitBookingNotification({
    eventType: 'GROUP_CREATED',
    recipientType: 'BOOKING_MANAGER',
    recipientName: 'Booking Manager',
    subject: `Farmer group registered: ${payload.name}`,
    message: `Group ${code} created for Sarpanch / leader ${payload.representativeName || 'N/A'}.`,
    language: 'en',
    sourceEntityType: 'FarmerGroup',
    sourceEntityId: id,
    createdById: user?.id || null,
  });
  return rows[0];
}

export async function addGroupMember(groupId, farmerId) {
  const pool = getBookingPool();
  const exists = await pool.query(
    `SELECT id, is_active FROM farmer_group_members WHERE group_id = $1::uuid AND farmer_id = $2::uuid LIMIT 1`,
    [groupId, farmerId]
  );
  if (exists.rows.length > 0) {
    if (!exists.rows[0].is_active) {
      await pool.query(`UPDATE farmer_group_members SET is_active = true WHERE id = $1::uuid`, [exists.rows[0].id]);
    }
    return { added: true, alreadyMember: true };
  }
  await pool.query(
    `INSERT INTO farmer_group_members (id, group_id, farmer_id, joined_at, is_active) VALUES ($1::uuid, $2::uuid, $3::uuid, NOW(), true)`,
    [uuid(), groupId, farmerId]
  );
  return { added: true, alreadyMember: false };
}

export async function upsertGroupRate(groupId, { serviceId, agreedRate, notes }) {
  const pool = getBookingPool();
  const svc = await pool.query(`SELECT id, billing_unit::text AS billing_unit FROM rental_services WHERE id = $1::uuid`, [serviceId]);
  if (!svc.rows.length) throw Errors.notFound('Rental service not found');
  const existing = await pool.query(
    `SELECT id FROM group_rates WHERE group_id = $1::uuid AND service_id = $2::uuid AND is_active = true LIMIT 1`,
    [groupId, serviceId]
  );
  if (existing.rows.length) {
    const { rows } = await pool.query(
      `UPDATE group_rates SET agreed_rate = $2, notes = COALESCE($3, notes), updated_at = NOW() WHERE id = $1::uuid RETURNING *`,
      [existing.rows[0].id, roundNum(agreedRate, 2), notes || null]
    );
    return rows[0];
  }
  const { rows } = await pool.query(
    `INSERT INTO group_rates (id, group_id, service_id, agreed_rate, billing_unit, effective_from, notes, is_active)
     VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::service_billing_unit, NOW(), $6, true) RETURNING *`,
    [uuid(), groupId, serviceId, roundNum(agreedRate, 2), toSnapshotBillingUnit(svc.rows[0].billing_unit), notes || null]
  );
  return rows[0];
}

/**
 * Helper to resolve active booking rate (negotiated group rate if applicable, else standard service rate).
 */
export async function resolveApplicableRate(client, { serviceId, groupId = null }) {
  const svcRes = await client.query(`SELECT * FROM rental_services WHERE id = $1::uuid`, [serviceId]);
  if (!svcRes.rows.length) throw Errors.notFound('Rental service not found');
  const svc = svcRes.rows[0];
  let appliedRate = svc.standard_rate != null ? Number(svc.standard_rate) : null;
  let rateSource = 'STANDARD';
  let groupRateId = null;

  if (groupId) {
    const grRes = await client.query(
      `SELECT * FROM group_rates
       WHERE group_id = $1::uuid AND service_id = $2::uuid AND is_active = true
         AND (effective_to IS NULL OR effective_to >= NOW())
       ORDER BY effective_from DESC LIMIT 1`,
      [groupId, serviceId]
    );
    if (grRes.rows.length > 0) {
      appliedRate = Number(grRes.rows[0].agreed_rate);
      rateSource = 'GROUP_AGREED';
      groupRateId = grRes.rows[0].id;
    }
  }
  return { service: svc, appliedRate, rateSource, groupRateId, billingUnit: toSnapshotBillingUnit(svc.billing_unit) };
}

/**
 * Creates a parent bulk Sarpanch booking and N separate child bookings (one per farmer/field).
 * Preserves individual farmer accountability, field area, queue timestamp, and group pricing snapshot!
 */
export async function createBulkGroupBooking(payload, user, req) {
  const pool = getBookingPool();
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) {
    throw Errors.badRequest('Bulk booking requires at least one farmer/field item', 'EMPTY_BULK_ITEMS');
  }

  // Detect duplicate farmer+field combinations inside payload
  const seenKeys = new Set();
  for (const it of items) {
    const k = `${it.farmerId}:${it.fieldId}`;
    if (seenKeys.has(k)) {
      throw Errors.badRequest('Duplicate farmer + field combination detected in bulk booking request.', 'DUPLICATE_BULK_ITEM');
    }
    seenKeys.add(k);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const groupRes = await client.query(`SELECT * FROM farmer_groups WHERE id = $1::uuid`, [payload.farmerGroupId]);
    if (!groupRes.rows.length) throw Errors.notFound('Farmer group not found');
    const group = groupRes.rows[0];

    const rateInfo = await resolveApplicableRate(client, {
      serviceId: payload.serviceId,
      groupId: payload.farmerGroupId,
    });
    const effectiveRate = payload.agreedRateOverride != null ? Number(payload.agreedRateOverride) : rateInfo.appliedRate;
    const svc = rateInfo.service;
    const productivity = Number(svc.productivity_per_hour || 1.25);

    const groupBookingId = uuid();
    const groupBookingCode = newCode('GBK');
    const originalRequestAt = payload.originalRequestAt ? new Date(payload.originalRequestAt) : new Date();
    const windowStart = new Date(payload.requestedWindowStart || Date.now() + 24 * 60 * 60 * 1000);
    const windowEnd = new Date(payload.requestedWindowEnd || windowStart.getTime() + 72 * 60 * 60 * 1000);

    // Pre-fetch field info for all child bookings
    const fieldIds = items.map((i) => i.fieldId);
    const fieldsRes = await client.query(
      `SELECT fld.*, f.full_name AS farmer_name, v.name AS village_name
       FROM fields fld
       JOIN farmers f ON f.id = fld.farmer_id
       LEFT JOIN villages v ON v.id = fld.village_id
       WHERE fld.id = ANY($1::uuid[])`,
      [fieldIds]
    );
    const fieldMap = new Map(fieldsRes.rows.map((r) => [r.id, r]));

    let totalAcres = 0;
    let totalHours = 0;
    let totalAmount = 0;

    // Insert parent group booking first
    await client.query(
      `INSERT INTO group_bookings (
        id, code, farmer_group_id, service_id, status, requested_window_start, requested_window_end,
        total_estimated_acres, original_request_at, notes, created_by_user_id,
        agreed_rate, group_leader_name, confirmation_policy, total_estimated_hours, total_estimated_amount,
        created_at, updated_at
      ) VALUES (
        $1::uuid, $2, $3::uuid, $4::uuid, 'PENDING'::"GroupBookingStatus", $5::timestamptz, $6::timestamptz,
        0, $7::timestamptz, $8, $9,
        $10, $11, $12, 0, 0,
        NOW(), NOW()
      )`,
      [
        groupBookingId,
        groupBookingCode,
        payload.farmerGroupId,
        payload.serviceId,
        windowStart.toISOString(),
        windowEnd.toISOString(),
        originalRequestAt.toISOString(),
        payload.notes || null,
        user?.id || null,
        effectiveRate,
        group.representative_name || null,
        payload.confirmationPolicy || 'PARTIAL',
      ]
    );

    const children = [];
    // Sequential fair spacing cursor across the requested window (doesn't auto-confirm)
    let cursorMs = windowStart.getTime();
    let maxQueuePosRes = await client.query(`SELECT COALESCE(MAX(queue_position), 0)::int AS m FROM booking_queue`);
    let nextQueuePos = maxQueuePosRes.rows[0].m + 1;

    for (const item of items) {
      const fld = fieldMap.get(item.fieldId);
      if (!fld) throw Errors.notFound(`Field ${item.fieldId} not found`);
      const acres = Number(item.estimatedQuantity ?? fld.standardized_acres ?? 1);
      const durationHours = rateInfo.billingUnit === 'PER_HOUR' ? acres : roundNum(acres / productivity, 2);
      const durationMins = Math.max(30, Math.ceil(durationHours * 60));
      const childStart = item.requestedStart ? new Date(item.requestedStart) : new Date(cursorMs);
      const childEnd = new Date(childStart.getTime() + durationMins * 60 * 1000);
      cursorMs = childEnd.getTime() + 30 * 60 * 1000;

      const estAmt = effectiveRate != null ? roundNum(acres * effectiveRate, 2) : 0;
      totalAcres += acres;
      totalHours += durationHours;
      totalAmount += estAmt;

      const weatherEval = await evaluateWeatherEligibility({
        villageId: fld.village_id,
        cropType: item.cropType || fld.crop_type,
        serviceCode: svc.code,
        targetDate: childStart.toISOString(),
      }, client);

      const childId = uuid();
      const childCode = newCode('BKG');
      await client.query(
        `INSERT INTO bookings (
          id, code, booking_type, status, booking_stage, farmer_id, field_id, service_id,
          group_booking_id, estimated_quantity, estimated_duration_mins, setup_minutes,
          requested_start, requested_end, original_request_at, crop_type, urgency,
          weather_decision, fuel_readiness, stock_readiness, notes, created_by_user_id,
          created_at, updated_at
        ) VALUES (
          $1::uuid, $2, 'GROUP_CHILD'::"BookingType", 'PENDING'::"BookingStatus", $3, $4::uuid, $5::uuid, $6::uuid,
          $7::uuid, $8, $9, $10,
          $11::timestamptz, $12::timestamptz, $13::timestamptz, $14, $15,
          $16, 'PENDING_CHECK', 'PENDING_CHECK', $17, $18,
          NOW(), NOW()
        )`,
        [
          childId,
          childCode,
          weatherEval.decision === 'WEATHER_BLOCKED' ? 'WEATHER_BLOCKED' : 'PENDING_ALLOCATION',
          item.farmerId,
          item.fieldId,
          payload.serviceId,
          groupBookingId,
          roundNum(acres, 3),
          durationMins,
          svc.default_setup_minutes || 15,
          childStart.toISOString(),
          childEnd.toISOString(),
          originalRequestAt.toISOString(),
          item.cropType || fld.crop_type || null,
          payload.urgency || 'NORMAL',
          weatherEval.decision,
          item.notes || `Bulk group booking ${groupBookingCode}`,
          user?.id || null,
        ]
      );

      await client.query(
        `INSERT INTO booking_rate_snapshots (
          id, booking_id, service_id, billing_unit, applied_rate, rate_source,
          group_rate_id, includes_operator, includes_fuel, estimated_amount, captured_at
        ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::service_billing_unit, $5, $6, $7::uuid, $8, $9, $10, NOW())`,
        [
          uuid(),
          childId,
          payload.serviceId,
          rateInfo.billingUnit,
          effectiveRate ?? 0,
          payload.agreedRateOverride != null ? 'MANUAL_GROUP_AGREED' : rateInfo.rateSource,
          rateInfo.groupRateId,
          Boolean(svc.includes_operator),
          Boolean(svc.includes_fuel),
          estAmt,
        ]
      );

      await client.query(
        `INSERT INTO booking_queue (id, booking_id, original_request_at, queue_position, priority_score, status, created_at, updated_at)
         VALUES ($1::uuid, $2::uuid, $3::timestamptz, $4, 100, 'QUEUED'::"QueueStatus", NOW(), NOW())`,
        [uuid(), childId, originalRequestAt.toISOString(), nextQueuePos++]
      );

      await recordStatusHistory(client, {
        bookingId: childId,
        fromStatus: null,
        toStatus: 'PENDING',
        toStage: weatherEval.decision === 'WEATHER_BLOCKED' ? 'WEATHER_BLOCKED' : 'PENDING_ALLOCATION',
        user,
        reason: `Created as child of bulk booking ${groupBookingCode} (${group.name})`,
      });

      children.push({
        id: childId,
        code: childCode,
        farmerName: fld.farmer_name,
        fieldName: fld.name,
        villageName: fld.village_name,
        acres: roundNum(acres, 3),
        estimatedHours: durationHours,
        estimatedAmount: estAmt,
        weatherDecision: weatherEval.decision,
      });
    }

    await client.query(
      `UPDATE group_bookings
       SET total_estimated_acres = $2, total_estimated_hours = $3, total_estimated_amount = $4, updated_at = NOW()
       WHERE id = $1::uuid`,
      [groupBookingId, roundNum(totalAcres, 3), roundNum(totalHours, 2), roundNum(totalAmount, 2)]
    );

    if (payload.inquiryId) {
      await client.query(
        `UPDATE inquiries SET status = 'CONVERTED'::"InquiryStatus", lifecycle_stage = 'CONVERTED', converted_group_booking_id = $2::uuid, updated_at = NOW()
         WHERE id = $1::uuid`,
        [payload.inquiryId, groupBookingId]
      );
    }

    await client.query('COMMIT');

    await emitBookingNotification({
      eventType: 'GROUP_BOOKING_CREATED',
      recipientType: 'BOOKING_MANAGER',
      recipientName: 'Booking Manager',
      subject: `Bulk Booking ${groupBookingCode}: ${children.length} farmers (${roundNum(totalAcres, 2)} acres)`,
      message: `${group.name} submitted ${children.length} individual service requests for ${svc.name}. Fair queue preserved.`,
      language: 'en',
      sourceEntityType: 'GroupBooking',
      sourceEntityId: groupBookingId,
      dedupeKey: `gbk-created:${groupBookingCode}`,
      createdById: user?.id || null,
    });

    await writeBookingAudit({
      actor: user,
      action: 'GROUP_BOOKING_CREATED',
      entityType: 'GroupBooking',
      entityId: groupBookingId,
      afterData: { groupBookingCode, childCount: children.length, totalAcres: roundNum(totalAcres, 3), totalAmount: roundNum(totalAmount, 2) },
      req,
    });

    return {
      groupBookingId,
      code: groupBookingCode,
      groupName: group.name,
      serviceName: svc.name,
      standardRate: svc.standard_rate != null ? Number(svc.standard_rate) : null,
      appliedRate: effectiveRate,
      rateSource: rateInfo.rateSource,
      summary: {
        totalFarmers: children.length,
        totalFields: children.length,
        totalAcres: roundNum(totalAcres, 3),
        totalEstimatedHours: roundNum(totalHours, 2),
        totalEstimatedAmount: roundNum(totalAmount, 2),
        weatherBlocked: children.filter((c) => c.weatherDecision === 'WEATHER_BLOCKED').length,
        confirmedCount: 0,
        unassignedCount: children.length,
      },
      children,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function listBulkBookings() {
  const pool = getBookingPool();
  const { rows } = await pool.query(
    `SELECT gb.*, gb.status::text AS status, fg.name AS group_name, fg.representative_name,
            rs.name AS service_name, rs.standard_rate,
            (SELECT COUNT(*)::int FROM bookings b WHERE b.group_booking_id = gb.id) AS total_children,
            (SELECT COUNT(*)::int FROM bookings b WHERE b.group_booking_id = gb.id AND b.status = 'CONFIRMED') AS confirmed_count,
            (SELECT COUNT(*)::int FROM bookings b WHERE b.group_booking_id = gb.id AND b.status = 'WAITLISTED') AS waitlisted_count,
            (SELECT COUNT(*)::int FROM bookings b WHERE b.group_booking_id = gb.id AND b.status = 'PENDING') AS pending_count,
            (SELECT COUNT(*)::int FROM bookings b WHERE b.group_booking_id = gb.id AND b.status = 'COMPLETED') AS completed_count,
            (SELECT COUNT(*)::int FROM bookings b WHERE b.group_booking_id = gb.id AND b.weather_decision = 'WEATHER_BLOCKED') AS weather_blocked_count
     FROM group_bookings gb
     JOIN farmer_groups fg ON fg.id = gb.farmer_group_id
     JOIN rental_services rs ON rs.id = gb.service_id
     ORDER BY gb.created_at DESC`
  );
  return rows;
}

export async function getBulkBookingDetail(id) {
  const pool = getBookingPool();
  const [parentRes, childrenRes] = await Promise.all([
    pool.query(
      `SELECT gb.*, gb.status::text AS status, fg.name AS group_name, fg.representative_name, fg.representative_phone,
              rs.name AS service_name, rs.code AS service_code, rs.standard_rate
       FROM group_bookings gb
       JOIN farmer_groups fg ON fg.id = gb.farmer_group_id
       JOIN rental_services rs ON rs.id = gb.service_id
       WHERE gb.id = $1::uuid`,
      [id]
    ),
    pool.query(
      `SELECT b.*, b.status::text AS status, b.booking_type::text AS booking_type,
              f.code AS farmer_code, f.full_name AS farmer_name, f.phone AS farmer_phone,
              fld.name AS field_name, fld.standardized_acres, v.name AS village_name,
              brs.applied_rate, brs.estimated_amount, brs.rate_source,
              bq.queue_position, bq.status::text AS queue_status
       FROM bookings b
       JOIN farmers f ON f.id = b.farmer_id
       JOIN fields fld ON fld.id = b.field_id
       LEFT JOIN villages v ON v.id = fld.village_id
       LEFT JOIN booking_rate_snapshots brs ON brs.booking_id = b.id
       LEFT JOIN booking_queue bq ON bq.booking_id = b.id
       WHERE b.group_booking_id = $1::uuid
       ORDER BY bq.queue_position ASC NULLS LAST, b.created_at ASC`,
      [id]
    ),
  ]);
  if (!parentRes.rows.length) throw Errors.notFound('Bulk booking not found');
  return { ...parentRes.rows[0], children: childrenRes.rows };
}

/**
 * Generates a manually copyable Hindi message for any booking ID.
 */
export async function getBookingHindiMessage(bookingId) {
  const pool = getBookingPool();
  const { rows } = await pool.query(
    `SELECT b.code, b.status::text AS status, b.requested_start, b.cancellation_reason,
            f.full_name AS farmer_name, rs.name AS service_name, bq.queue_position
     FROM bookings b
     JOIN farmers f ON f.id = b.farmer_id
     JOIN rental_services rs ON rs.id = b.service_id
     LEFT JOIN booking_queue bq ON bq.booking_id = b.id
     WHERE b.id = $1::uuid`,
    [bookingId]
  );
  if (!rows.length) throw Errors.notFound('Booking not found');
  const r = rows[0];
  return {
    message: buildHindiBookingMessage(r.status, {
      farmerName: r.farmer_name,
      serviceName: r.service_name,
      bookingCode: r.code,
      dateLabel: formatIstDateTime(r.requested_start),
      queuePosition: r.queue_position,
      reason: r.cancellation_reason,
    }),
  };
}
