import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../middleware/auth.js';
import { requireRoles } from '../../middleware/rbac.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { Errors } from '../../shared/AppError.js';
import { ROLES } from '../../config/constants.js';
import {
  buildBookingConfirmationSmsMessages,
  sendBookingConfirmationSms,
} from '../telephony/twilioSms.service.js';
import {
  fetchHourlyOpenMeteoForecast,
  evaluateHourlyBookingWindow,
} from './weatherForecast.service.js';
import { calculateRoadRoute } from './routing.service.js';
import { evaluateEquipmentCompatibility } from './compatibility.service.js';
import {
  transitionBookingStage,
  completeBookingWithInstantInvoice,
  getBookingInvoiceWithContext,
  generateBookingInvoicePdfBuffer,
} from './bookingLifecycleInvoice.service.js';
import {
  convertAreaToAcres,
  listUnitConversions,
  upsertUnitConversion,
  computeGeoJsonPolygonArea,
  estimateTravel,
} from './geoAndUnits.service.js';
import {
  evaluateWeatherEligibility,
  listWeatherOverview,
  recordWeatherObservation,
  upsertWeatherRule,
  getFuelAndInventoryReadinessOverview,
  updateEquipmentFuelConfig,
  adjustDepotStock,
  estimateFuelReadiness,
} from './weatherAndFuel.service.js';
import {
  getReferenceData,
  getCommandCenterDashboard,
  listInquiries,
  getInquiryDetail,
  createManualInquiry,
  updateInquiry,
  addInquiryFollowUp,
  listFarmers,
  getFarmerDetail,
  createFarmer,
  updateFarmer,
  listFields,
  createField,
  updateFieldPolygon,
  listFarmerGroups,
  getFarmerGroupDetail,
  createFarmerGroup,
  addGroupMember,
  upsertGroupRate,
  createBulkGroupBooking,
  listBulkBookings,
  getBulkBookingDetail,
  getBookingHindiMessage,
} from './bookingCore.service.js';
import {
  SCORING_WEIGHTS,
  recommendAllocations,
  createOrConfirmBooking,
  listBookings,
  getBookingDetail,
  cancelBooking,
  completeBooking,
  getFairQueue,
  overrideQueuePriority,
  getSchedulingTimeline,
  rescheduleBooking,
  createFulfillmentRequest,
  getOperationalReports,
} from './scheduling.service.js';
import { getBookingPool } from './booking.db.js';

const router = Router();
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const BOOKING_READ_ROLES = [
  ROLES.SUPER_ADMIN,
  ROLES.BOOKING_MANAGER,
  ROLES.FLEET_MANAGER,
  ROLES.INVENTORY_MANAGER,
  ROLES.ACCOUNTANT,
];
const BOOKING_WRITE_ROLES = [
  ROLES.SUPER_ADMIN,
  ROLES.BOOKING_MANAGER,
  ROLES.FLEET_MANAGER,
];
const ADMIN_OR_FLEET = [ROLES.SUPER_ADMIN, ROLES.FLEET_MANAGER];

router.use(authenticate);

// ─── Reference Data & Dashboard ──────────────────────────────────────────
router.get('/reference', requireRoles(...BOOKING_READ_ROLES), ah(async (_req, res) => {
  return sendSuccess(res, await getReferenceData(), 'Reference data loaded');
}));

router.get('/dashboard', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await getCommandCenterDashboard(req.query), 'Command center dashboard loaded');
}));

router.get('/reports', requireRoles(...BOOKING_READ_ROLES), ah(async (_req, res) => {
  return sendSuccess(res, await getOperationalReports(), 'Operational reports loaded');
}));

// ─── Inquiries ───────────────────────────────────────────────────────────
router.get('/inquiries', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await listInquiries(req.query), 'Inquiries loaded');
}));

router.get('/inquiries/:id', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await getInquiryDetail(req.params.id), 'Inquiry detail loaded');
}));

const createInquirySchema = z.object({
  source: z.string().optional(),
  phone: z.string().min(6),
  callerName: z.string().optional().nullable(),
  farmerId: z.string().uuid().optional().nullable(),
  villageId: z.string().uuid().optional().nullable(),
  district: z.string().optional().nullable(),
  fieldId: z.string().uuid().optional().nullable(),
  farmerGroupId: z.string().uuid().optional().nullable(),
  requestedServiceId: z.string().uuid().optional().nullable(),
  cropType: z.string().optional().nullable(),
  preferredDateStart: z.string().optional().nullable(),
  preferredDateEnd: z.string().optional().nullable(),
  preferredTime: z.string().optional().nullable(),
  estimatedQuantity: z.coerce.number().positive().optional().nullable(),
  measurementUnit: z.string().optional().nullable(),
  bookingType: z.string().optional(),
  urgency: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
  notes: z.string().optional().nullable(),
  nextFollowUpAt: z.string().optional().nullable(),
});

router.post('/inquiries', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const parsed = createInquirySchema.safeParse(req.body);
  if (!parsed.success) throw Errors.badRequest('Invalid inquiry payload', 'VALIDATION_ERROR', parsed.error.flatten());
  const data = await createManualInquiry(parsed.data, req.user, req);
  return sendSuccess(res, data, 'Inquiry recorded', 201);
}));

router.patch('/inquiries/:id', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const data = await updateInquiry(req.params.id, req.body, req.user);
  return sendSuccess(res, data, 'Inquiry updated');
}));

router.post('/inquiries/:id/follow-ups', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const schema = z.object({
    note: z.string().min(2),
    outcome: z.string().optional(),
    nextFollowUpAt: z.string().optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) throw Errors.badRequest('Invalid follow-up note', 'VALIDATION_ERROR', parsed.error.flatten());
  return sendSuccess(res, await addInquiryFollowUp(req.params.id, parsed.data, req.user), 'Follow-up saved', 201);
}));

// ─── Farmers ─────────────────────────────────────────────────────────────
router.get('/farmers', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await listFarmers(req.query), 'Farmers loaded');
}));

router.get('/farmers/:id', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await getFarmerDetail(req.params.id), 'Farmer profile loaded');
}));

const farmerSchema = z.object({
  fullName: z.string().min(2),
  phone: z.string().min(10),
  alternatePhone: z.string().optional().nullable(),
  villageId: z.string().uuid(),
  address: z.string().optional().nullable(),
  primaryCrop: z.string().optional().nullable(),
  communicationPreference: z.enum(['PHONE', 'WHATSAPP', 'SMS', 'IN_PERSON']).optional(),
  notes: z.string().optional().nullable(),
});

router.post('/farmers', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const parsed = farmerSchema.safeParse(req.body);
  if (!parsed.success) throw Errors.badRequest('Invalid farmer data', 'VALIDATION_ERROR', parsed.error.flatten());
  return sendSuccess(res, await createFarmer(parsed.data, req.user, req), 'Farmer registered', 201);
}));

router.patch('/farmers/:id', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await updateFarmer(req.params.id, req.body), 'Farmer updated');
}));

// ─── Fields, Conversions & Geospatial Polygons ───────────────────────────
router.get('/fields', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await listFields(req.query), 'Fields loaded');
}));

const fieldSchema = z.object({
  name: z.string().min(2),
  farmerId: z.string().uuid(),
  villageId: z.string().uuid(),
  originalArea: z.coerce.number().positive(),
  originalUnit: z.enum(['ACRE', 'BIGHA', 'HECTARE', 'SQUARE_METER']).default('ACRE'),
  cropType: z.string().optional().nullable(),
  latitude: z.coerce.number().min(-90).max(90).optional().nullable(),
  longitude: z.coerce.number().min(-180).max(180).optional().nullable(),
  entranceLat: z.coerce.number().min(-90).max(90).optional().nullable(),
  entranceLng: z.coerce.number().min(-180).max(180).optional().nullable(),
  accessInstructions: z.string().optional().nullable(),
  soilType: z.string().optional().nullable(),
  irrigationStatus: z.string().optional().nullable(),
  terrainType: z.string().optional().nullable(),
  roadAccessibility: z.string().optional().nullable(),
  geojsonPolygon: z.any().optional().nullable(),
});

router.post('/fields', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const parsed = fieldSchema.safeParse(req.body);
  if (!parsed.success) throw Errors.badRequest('Invalid field data', 'VALIDATION_ERROR', parsed.error.flatten());
  return sendSuccess(res, await createField(parsed.data, req.user, req), 'Field registered', 201);
}));

router.patch('/fields/:id/polygon', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await updateFieldPolygon(req.params.id, req.body), 'Field polygon saved');
}));

router.post('/fields/calculate-polygon', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, computeGeoJsonPolygonArea(req.body.geojsonPolygon), 'Polygon area estimated');
}));

router.get('/unit-conversions', requireRoles(...BOOKING_READ_ROLES), ah(async (_req, res) => {
  return sendSuccess(res, await listUnitConversions(), 'Unit conversions loaded');
}));

router.post('/unit-conversions/convert', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  const data = await convertAreaToAcres(req.body);
  return sendSuccess(res, data, 'Area converted');
}));

router.post('/unit-conversions', requireRoles(ROLES.SUPER_ADMIN, ROLES.BOOKING_MANAGER), ah(async (req, res) => {
  const schema = z.object({
    district: z.string().min(2),
    unit: z.enum(['ACRE', 'BIGHA', 'HECTARE', 'SQUARE_METER']),
    toAcreFactor: z.coerce.number().positive(),
    label: z.string().optional(),
    notes: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) throw Errors.badRequest('Invalid conversion rule', 'VALIDATION_ERROR', parsed.error.flatten());
  return sendSuccess(res, await upsertUnitConversion(parsed.data), 'Unit conversion saved');
}));

// ─── Farmer Groups & Bulk Bookings ───────────────────────────────────────
router.get('/groups', requireRoles(...BOOKING_READ_ROLES), ah(async (_req, res) => {
  return sendSuccess(res, await listFarmerGroups(), 'Farmer groups loaded');
}));

router.get('/groups/:id', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await getFarmerGroupDetail(req.params.id), 'Farmer group loaded');
}));

router.post('/groups', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const schema = z.object({
    name: z.string().min(2),
    villageId: z.string().uuid(),
    representativeId: z.string().uuid().optional().nullable(),
    representativeName: z.string().optional().nullable(),
    representativePhone: z.string().optional().nullable(),
    sarpanchContact: z.string().optional().nullable(),
    notes: z.string().optional().nullable(),
    serviceId: z.string().uuid().optional().nullable(),
    agreedRate: z.coerce.number().positive().optional().nullable(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) throw Errors.badRequest('Invalid group data', 'VALIDATION_ERROR', parsed.error.flatten());
  return sendSuccess(res, await createFarmerGroup(parsed.data, req.user), 'Farmer group created', 201);
}));

router.post('/groups/:id/members', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const { farmerId } = req.body;
  if (!farmerId) throw Errors.badRequest('farmerId is required');
  return sendSuccess(res, await addGroupMember(req.params.id, farmerId), 'Group member added');
}));

router.post('/groups/:id/rates', requireRoles(ROLES.SUPER_ADMIN, ROLES.BOOKING_MANAGER), ah(async (req, res) => {
  return sendSuccess(res, await upsertGroupRate(req.params.id, req.body), 'Group rate saved');
}));

router.get('/bulk-bookings', requireRoles(...BOOKING_READ_ROLES), ah(async (_req, res) => {
  return sendSuccess(res, await listBulkBookings(), 'Bulk bookings loaded');
}));

router.get('/bulk-bookings/:id', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await getBulkBookingDetail(req.params.id), 'Bulk booking detail loaded');
}));

router.post('/bulk-bookings', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const schema = z.object({
    farmerGroupId: z.string().uuid(),
    serviceId: z.string().uuid(),
    requestedWindowStart: z.string().optional(),
    requestedWindowEnd: z.string().optional(),
    agreedRateOverride: z.coerce.number().positive().optional().nullable(),
    confirmationPolicy: z.enum(['PARTIAL', 'ALL_OR_NOTHING']).optional(),
    urgency: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
    inquiryId: z.string().uuid().optional().nullable(),
    notes: z.string().optional().nullable(),
    items: z.array(z.object({
      farmerId: z.string().uuid(),
      fieldId: z.string().uuid(),
      estimatedQuantity: z.coerce.number().positive().optional().nullable(),
      cropType: z.string().optional().nullable(),
      requestedStart: z.string().optional().nullable(),
      notes: z.string().optional().nullable(),
    })).min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) throw Errors.badRequest('Invalid bulk booking data', 'VALIDATION_ERROR', parsed.error.flatten());
  return sendSuccess(res, await createBulkGroupBooking(parsed.data, req.user, req), 'Bulk group booking created', 201);
}));

// ─── Travel, Weather, Fuel & Inventory Readiness ─────────────────────────
router.post('/travel/estimate', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await estimateTravel(req.body), 'Travel estimate computed');
}));

router.get('/weather', requireRoles(...BOOKING_READ_ROLES), ah(async (_req, res) => {
  return sendSuccess(res, await listWeatherOverview(), 'Weather overview loaded');
}));

router.post('/weather/evaluate', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await evaluateWeatherEligibility(req.body), 'Weather eligibility evaluated');
}));

router.post('/weather/observations', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await recordWeatherObservation(req.body, req.user), 'Weather observation recorded', 201);
}));

router.post('/weather/rules', requireRoles(ROLES.SUPER_ADMIN, ROLES.BOOKING_MANAGER, ROLES.FLEET_MANAGER), ah(async (req, res) => {
  return sendSuccess(res, await upsertWeatherRule(req.body), 'Weather rule saved');
}));

router.get('/readiness', requireRoles(...BOOKING_READ_ROLES), ah(async (_req, res) => {
  return sendSuccess(res, await getFuelAndInventoryReadinessOverview(), 'Fuel & inventory readiness loaded');
}));

router.post('/fuel/estimate', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await estimateFuelReadiness(req.body), 'Fuel readiness estimated');
}));

router.patch('/fuel/configs/:equipmentId', requireRoles(ROLES.SUPER_ADMIN, ROLES.INVENTORY_MANAGER, ROLES.FLEET_MANAGER, ROLES.BOOKING_MANAGER), ah(async (req, res) => {
  return sendSuccess(res, await updateEquipmentFuelConfig(req.params.equipmentId, req.body), 'Fuel config updated');
}));

router.post('/fuel/depots/:id/adjust', requireRoles(ROLES.SUPER_ADMIN, ROLES.INVENTORY_MANAGER), ah(async (req, res) => {
  return sendSuccess(res, await adjustDepotStock(req.params.id, req.body), 'Depot diesel stock updated');
}));

router.post('/fulfillment-requests', requireRoles(...BOOKING_WRITE_ROLES, ROLES.INVENTORY_MANAGER), ah(async (req, res) => {
  return sendSuccess(res, await createFulfillmentRequest(req.body, req.user), 'Fulfillment request created', 201);
}));

router.patch('/fulfillment-requests/:id', requireRoles(...BOOKING_WRITE_ROLES, ROLES.INVENTORY_MANAGER), ah(async (req, res) => {
  const pool = getBookingPool();
  const { status, notes } = req.body;
  const { rows } = await pool.query(
    `UPDATE fulfillment_requests
     SET status = COALESCE($2, status), notes = COALESCE($3, notes),
         resolved_at = CASE WHEN $2 = 'FULFILLED' THEN NOW() ELSE resolved_at END,
         resolved_by_id = CASE WHEN $2 = 'FULFILLED' THEN $4 ELSE resolved_by_id END,
         updated_at = NOW()
     WHERE id = $1::uuid RETURNING *`,
    [req.params.id, status || null, notes ?? null, req.user?.id || null]
  );
  if (!rows.length) throw Errors.notFound('Fulfillment request not found');
  return sendSuccess(res, rows[0], 'Fulfillment request updated');
}));

// ─── Intelligent Multi-Resource Scheduling & Bookings ────────────────────
router.post('/scheduling/recommend', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  const schema = z.object({
    serviceId: z.string().uuid(),
    fieldId: z.string().uuid().optional().nullable(),
    villageId: z.string().uuid().optional().nullable(),
    cropType: z.string().optional().nullable(),
    estimatedQuantity: z.coerce.number().positive().optional(),
    requestedStart: z.string(),
    requestedEnd: z.string().optional().nullable(),
    includeLiveWeather: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) throw Errors.badRequest('Invalid scheduling query', 'VALIDATION_ERROR', parsed.error.flatten());
  return sendSuccess(res, await recommendAllocations(parsed.data), 'Scheduling recommendations computed');
}));

router.get('/scheduling/timeline', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await getSchedulingTimeline(req.query), 'Scheduling timeline loaded');
}));

router.get('/queue', requireRoles(...BOOKING_READ_ROLES), ah(async (_req, res) => {
  return sendSuccess(res, await getFairQueue(), 'Fair queue loaded');
}));

router.post('/queue/:id/override', requireRoles(...ADMIN_OR_FLEET), ah(async (req, res) => {
  return sendSuccess(res, await overrideQueuePriority(req.params.id, req.body, req.user, req), 'Queue priority overridden with audit log');
}));

router.get('/bookings', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await listBookings(req.query), 'Bookings loaded');
}));

router.get('/bookings/:id', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await getBookingDetail(req.params.id), 'Booking detail loaded');
}));

router.get('/bookings/:id/hindi-message', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await getBookingHindiMessage(req.params.id), 'Hindi confirmation message generated');
}));

router.post('/bookings', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const schema = z.object({
    action: z.enum(['DRAFT', 'WAITLIST', 'CONFIRM']).default('CONFIRM'),
    farmerId: z.string().uuid(),
    fieldId: z.string().uuid(),
    serviceId: z.string().uuid(),
    groupId: z.string().uuid().optional().nullable(),
    groupBookingId: z.string().uuid().optional().nullable(),
    inquiryId: z.string().uuid().optional().nullable(),
    estimatedQuantity: z.coerce.number().positive().optional(),
    requestedStart: z.string(),
    requestedEnd: z.string().optional().nullable(),
    deadlineAt: z.string().optional().nullable(),
    cropType: z.string().optional().nullable(),
    urgency: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).optional(),
    primaryEquipmentId: z.string().uuid().optional().nullable(),
    attachmentEquipmentId: z.string().uuid().optional().nullable(),
    operatorId: z.string().uuid().optional().nullable(),
    agreedRateOverride: z.coerce.number().positive().optional().nullable(),
    discountAmount: z.coerce.number().min(0).optional(),
    paymentAgreement: z.string().optional(),
    acknowledgeWeatherReview: z.boolean().optional(),
    waitlistReason: z.string().optional().nullable(),
    notes: z.string().optional().nullable(),
    idempotencyKey: z.string().optional().nullable(),
    reserveParts: z.array(z.object({ sparePartId: z.string().uuid(), quantity: z.coerce.number().positive() })).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) throw Errors.badRequest('Invalid booking payload', 'VALIDATION_ERROR', parsed.error.flatten());
  const data = await createOrConfirmBooking(parsed.data, req.user, req);
  return sendSuccess(res, data, `Booking ${data.status?.toLowerCase() || 'saved'}`, 201);
}));

router.post('/bookings/:id/cancel', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await cancelBooking(req.params.id, req.body, req.user, req), 'Booking cancelled and reservations released');
}));

router.post('/bookings/:id/complete', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await completeBooking(req.params.id, req.body, req.user), 'Booking completed');
}));

router.post('/bookings/:id/reschedule', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  return sendSuccess(res, await rescheduleBooking(req.params.id, req.body, req.user, req), 'Booking rescheduled');
}));

// Promote a waitlisted/pending booking into confirmed allocation using transactional engine!
router.post('/bookings/:id/promote', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const detail = await getBookingDetail(req.params.id);
  const pool = getBookingPool();
  const { primaryEquipmentId, attachmentEquipmentId, operatorId, requestedStart, requestedEnd } = req.body;
  // Cancel/release waitlisted slot first? Better: reuse transactional confirm checks by updating in-place via recommend + insert
  const recs = await recommendAllocations({
    serviceId: detail.service_id,
    fieldId: detail.field_id,
    cropType: detail.crop_type,
    estimatedQuantity: Number(detail.estimated_quantity || 1),
    requestedStart: requestedStart || detail.requested_start,
    requestedEnd: requestedEnd || detail.requested_end,
  });
  const match = recs.recommendations.find((r) =>
    (!primaryEquipmentId || r.primaryEquipment.id === primaryEquipmentId) &&
    (!attachmentEquipmentId || r.attachmentEquipment?.id === attachmentEquipmentId) &&
    (!operatorId || r.operator?.id === operatorId)
  ) || recs.recommendations[0];
  if (!match) {
    throw Errors.conflict(`Cannot promote booking: ${recs.blockingReasons.join(' ') || 'No feasible resources available.'}`, 'PROMOTION_BLOCKED', { recs });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const items = [
      { type: 'EQUIPMENT', id: match.primaryEquipment.id, label: `${match.primaryEquipment.code} - ${match.primaryEquipment.name}` },
      ...(match.attachmentEquipment ? [{ type: 'EQUIPMENT', id: match.attachmentEquipment.id, label: `${match.attachmentEquipment.code} - ${match.attachmentEquipment.name}` }] : []),
      ...(match.operator ? [{ type: 'OPERATOR', id: match.operator.id, label: `${match.operator.code} - ${match.operator.name}` }] : []),
    ];
    for (const it of items) {
      await client.query(
        `INSERT INTO resource_allocations (id, resource_type, resource_id, resource_label, allocation_type, booking_id, reference_id, start_time, end_time, status, notes)
         VALUES (gen_random_uuid(), $1::"AllocationResourceType", $2::uuid, $3, 'BOOKING'::"AllocationType", $4::uuid, $5, $6::timestamptz, $7::timestamptz, 'ACTIVE'::resource_allocation_status, 'Promoted from waitlist')`,
        [it.type, it.id, it.label, detail.id, detail.code, match.requestedStart, match.requestedEnd]
      );
    }
    await client.query(
      `UPDATE bookings SET status = 'CONFIRMED'::"BookingStatus", booking_stage = 'CONFIRMED',
         primary_equipment_id = $2::uuid, attachment_equipment_id = $3::uuid, operator_id = $4::uuid,
         requested_start = $5::timestamptz, requested_end = $6::timestamptz,
         weather_decision = $7, fuel_readiness = $8, updated_at = NOW()
       WHERE id = $1::uuid`,
      [detail.id, match.primaryEquipment.id, match.attachmentEquipment?.id || null, match.operator?.id || null, match.requestedStart, match.requestedEnd, match.weatherDecision, match.fuel.status]
    );
    await client.query(`UPDATE booking_queue SET status = 'CONFIRMED'::"QueueStatus", updated_at = NOW() WHERE booking_id = $1::uuid`, [detail.id]);
    await client.query('COMMIT');

    // Non-blocking booking confirmation SMS hook (disabled by default via TWILIO_SMS_AUTO_SEND=false).
    // SMS failures MUST NEVER cancel or roll back the committed confirmed booking.
    let smsResult = { skipped: true, reason: 'AUTO_SEND_DISABLED' };
    try {
      const confirmedDetail = await getBookingDetail(detail.id);
      smsResult = await sendBookingConfirmationSms({
        booking: confirmedDetail,
        consentConfirmed: Boolean(req.body?.smsConsentConfirmed),
        language: req.body?.language === 'en' ? 'en' : 'hi',
        user: req.user,
        isAutoTrigger: true,
      });
    } catch (smsErr) {
      console.warn('[booking-confirm-sms] Non-blocking SMS hook warning:', smsErr.message);
      smsResult = { skipped: true, error: smsErr.message };
    }

    return sendSuccess(res, { promoted: true, bookingCode: detail.code, allocated: match, smsResult }, 'Booking promoted and confirmed');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23P01') throw Errors.conflict('Concurrent conflict while promoting booking.', 'CONCURRENT_DOUBLE_BOOKING');
    throw err;
  } finally {
    client.release();
  }
}));

// GET /api/v1/booking/weather/hourly-forecast — real cached Open-Meteo hourly forecast + booking-window evaluation
router.get('/weather/hourly-forecast', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  const latitude = Number(req.query.latitude);
  const longitude = Number(req.query.longitude);
  const forecast = await fetchHourlyOpenMeteoForecast({ latitude, longitude, forecastDays: req.query.days || 7 });
  const evaluation =
    req.query.start && req.query.end
      ? evaluateHourlyBookingWindow({
          forecast,
          start: req.query.start,
          end: req.query.end,
          serviceCode: req.query.serviceCode || null,
        })
      : null;
  return sendSuccess(res, { forecast, evaluation }, 'Hourly weather forecast loaded');
}));

// POST /api/v1/booking/routing/calculate — road-network routing abstraction (ORS free tier or conservative Haversine fallback)
router.post('/routing/calculate', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  const { origin, destination, profile, effectiveTravelKmph } = req.body || {};
  const result = await calculateRoadRoute({ origin, destination, profile, effectiveTravelKmph });
  return sendSuccess(res, result, 'Route calculation completed');
}));

// POST /api/v1/booking/compatibility/check — deterministic HP/PTO/hitch/hydraulic/type compatibility check
router.post('/compatibility/check', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  const { primary, attachment, compatRule, requireTypeRule } = req.body || {};
  const result = evaluateEquipmentCompatibility({ primary, attachment, compatRule, requireTypeRule });
  return sendSuccess(res, result, 'Compatibility evaluated');
}));

// GET /api/v1/booking/scoring-config — transparent deterministic recommendation weights
router.get('/scoring-config', requireRoles(...BOOKING_READ_ROLES), ah(async (_req, res) => {
  return sendSuccess(
    res,
    {
      weights: SCORING_WEIGHTS,
      note: 'Soft preferences rank feasible candidates only; hard constraints (compatibility, maintenance, overlaps, travel buffers, fuel shortage, weather blocks) are never bypassed by score.',
    },
    'Scoring configuration loaded'
  );
}));

// POST /api/v1/booking/bookings/:id/stage — validated operational lifecycle transition with safety gates
router.post('/bookings/:id/stage', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const updated = await transitionBookingStage(req.params.id, req.body || {}, req.user, req);
  return sendSuccess(res, updated, `Booking stage moved to ${updated.booking_stage}`);
}));

// POST /api/v1/booking/bookings/:id/complete-and-invoice — actual completion + instant decimal-safe Prisma Invoice
router.post('/bookings/:id/complete-and-invoice', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const result = await completeBookingWithInstantInvoice(req.params.id, req.body || {}, req.user, req);
  return sendSuccess(
    res,
    result,
    result.deduplicated
      ? 'Existing invoice returned (duplicate completion prevented)'
      : result.invoicePending
      ? 'Work completed; invoice pending rate configuration'
      : `Work completed and invoice ${result.invoice.invoiceNumber} generated`,
    result.deduplicated ? 200 : 201
  );
}));

// GET /api/v1/booking/bookings/:id/invoice — booking-scoped read-only Prisma Invoice + booking context
router.get('/bookings/:id/invoice', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  const data = await getBookingInvoiceWithContext(req.params.id);
  return sendSuccess(res, data, data ? 'Booking invoice loaded' : 'No invoice generated yet');
}));

// GET /api/v1/booking/bookings/:id/invoice/pdf — real downloadable A4 PDF from persisted invoice snapshot
router.get('/bookings/:id/invoice/pdf', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  const { buffer, invoiceNumber } = await generateBookingInvoicePdfBuffer(req.params.id);
  const safeName = `${String(invoiceNumber || 'invoice').replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).send(buffer);
}));

// GET /api/v1/booking/bookings/:id/sms-preview — exact 7-field Hindi/English booking confirmation preview
router.get('/bookings/:id/sms-preview', requireRoles(...BOOKING_READ_ROLES), ah(async (req, res) => {
  const detail = await getBookingDetail(req.params.id);
  const lang = req.query.lang === 'en' ? 'en' : 'hi';
  return sendSuccess(res, buildBookingConfirmationSmsMessages(detail, lang), 'Booking confirmation SMS preview loaded');
}));

// POST /api/v1/booking/bookings/:id/send-confirmation-sms — manager-authorized confirmation SMS (deduplicated per booking)
router.post('/bookings/:id/send-confirmation-sms', requireRoles(...BOOKING_WRITE_ROLES), ah(async (req, res) => {
  const detail = await getBookingDetail(req.params.id);
  const result = await sendBookingConfirmationSms({
    booking: detail,
    consentConfirmed: Boolean(req.body?.consentConfirmed),
    language: req.body?.language === 'en' ? 'en' : 'hi',
    user: req.user,
    isAutoTrigger: false,
  });
  const code = result.accepted || result.deduplicated ? 200 : 502;
  return sendSuccess(
    res,
    result,
    result.deduplicated
      ? 'Duplicate booking confirmation SMS prevented'
      : result.accepted
      ? 'Booking confirmation SMS submitted to Twilio (not yet marked delivered)'
      : 'Twilio rejected booking confirmation SMS',
    code
  );
}));

export default router;
