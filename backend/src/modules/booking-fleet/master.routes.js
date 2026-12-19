import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { AppError, sendSuccess } from '../../shared/apiResponse.js';
import { generateRefCode } from '../../shared/refCode.js';
import { parsePagination, buildPaginatedResponse } from '../../shared/pagination.js';
import { recordAuditLog } from '../../shared/audit.js';
import { authenticate, authorize } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { ROLES } from '../../adapters/daksh.auth.adapter.js';
import { financeAdapter } from '../../adapters/daksh.finance.adapter.js';
import { pricingService } from './services/pricing.service.js';
import {
  villageSchema,
  unitConversionSchema,
  farmerSchema,
  fieldSchema,
  farmerGroupSchema,
  groupMemberSchema,
  groupRateSchema,
  inquirySchema,
  inquiryFollowUpSchema,
  serviceRateUpdateSchema,
} from './validators.js';
import { bookingService } from './services/booking.service.js';

export const masterRouter = Router();
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const BM_OR_FM = [ROLES.BOOKING_MANAGER, ROLES.FLEET_MANAGER];

// ---------- VILLAGES ----------
masterRouter.get(
  '/villages',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const { search, district } = req.query;
    const where = {};
    if (district) where.district = String(district);
    if (search) {
      where.OR = [
        { name: { contains: String(search), mode: 'insensitive' } },
        { district: { contains: String(search), mode: 'insensitive' } },
        { code: { contains: String(search), mode: 'insensitive' } },
      ];
    }
    const items = await prisma.village.findMany({
      where,
      include: { _count: { select: { farmers: true, fields: true } } },
      orderBy: [{ district: 'asc' }, { name: 'asc' }],
    });
    return sendSuccess(res, 'Villages loaded', { items });
  })
);

masterRouter.post(
  '/villages',
  authenticate,
  authorize(...BM_OR_FM),
  validate(villageSchema),
  asyncHandler(async (req, res) => {
    const created = await prisma.village.create({
      data: { ...req.body, code: generateRefCode('VIL') },
    });
    await recordAuditLog(prisma, {
      user: req.user,
      action: 'VILLAGE_CREATED',
      entityType: 'Village',
      entityId: created.id,
      after: created,
    });
    return sendSuccess(res, 'Village created', created, 201);
  })
);

// ---------- UNIT CONVERSIONS (District-specific!) ----------
masterRouter.get(
  '/unit-conversions',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const items = await prisma.unitConversion.findMany({
      where: req.query.district ? { district: String(req.query.district) } : {},
      orderBy: [{ district: 'asc' }, { unit: 'asc' }],
    });
    return sendSuccess(res, 'Unit conversions loaded', { items });
  })
);

masterRouter.post(
  '/unit-conversions',
  authenticate,
  authorize(...BM_OR_FM),
  validate(unitConversionSchema),
  asyncHandler(async (req, res) => {
    const factor = new Prisma.Decimal(req.body.toAcreFactor);
    const created = await prisma.$transaction(async (tx) => {
      await tx.unitConversion.updateMany({
        where: { district: req.body.district, unit: req.body.unit, isActive: true },
        data: { isActive: false, effectiveTo: new Date() },
      });
      return tx.unitConversion.create({
        data: {
          district: req.body.district,
          unit: req.body.unit,
          toAcreFactor: factor,
          label: req.body.label || null,
          notes: req.body.notes || null,
          isActive: true,
        },
      });
    });
    await recordAuditLog(prisma, {
      user: req.user,
      action: 'UNIT_CONVERSION_UPDATED',
      entityType: 'UnitConversion',
      entityId: created.id,
      after: { district: created.district, unit: created.unit, toAcreFactor: factor.toString() },
    });
    return sendSuccess(res, 'District unit conversion saved', created, 201);
  })
);

// ---------- FARMERS ----------
masterRouter.get(
  '/farmers',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, ['createdAt', 'fullName', 'code']);
    const where = {};
    if (req.query.villageId) where.villageId = String(req.query.villageId);
    if (pg.search) {
      where.OR = [
        { fullName: { contains: pg.search, mode: 'insensitive' } },
        { phone: { contains: pg.search } },
        { code: { contains: pg.search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.farmer.findMany({
        where,
        include: {
          village: { select: { id: true, name: true, district: true } },
          groupMemberships: { where: { isActive: true }, include: { group: { select: { id: true, name: true, code: true } } } },
          _count: { select: { fields: true, bookings: true } },
        },
        skip: pg.skip,
        take: pg.limit,
        orderBy: { [pg.sortBy]: pg.sortOrder },
      }),
      prisma.farmer.count({ where }),
    ]);

    const balances = await financeAdapter.getFarmersOutstandingMap(items.map((f) => f.id));
    const enriched = items.map((f) => ({
      ...f,
      outstandingBalance: balances.get(f.id)?.outstandingBalance || '0.00',
      balanceSource: balances.get(f.id)?.source || 'DAKSH_INVOICES_LIVE',
    }));

    return sendSuccess(res, 'Farmers loaded', buildPaginatedResponse(enriched, total, pg));
  })
);

masterRouter.post(
  '/farmers',
  authenticate,
  authorize(...BM_OR_FM),
  validate(farmerSchema),
  asyncHandler(async (req, res) => {
    const created = await prisma.farmer.create({
      data: { ...req.body, code: generateRefCode('FRM') },
      include: { village: true },
    });
    await recordAuditLog(prisma, {
      user: req.user,
      action: 'FARMER_CREATED',
      entityType: 'Farmer',
      entityId: created.id,
      after: { code: created.code, fullName: created.fullName, villageId: created.villageId },
    });
    return sendSuccess(res, 'Farmer registered successfully', created, 201);
  })
);

masterRouter.get(
  '/farmers/:id',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const farmer = await prisma.farmer.findUnique({
      where: { id: req.params.id },
      include: {
        village: true,
        fields: { include: { village: true }, orderBy: { createdAt: 'desc' } },
        groupMemberships: { include: { group: { include: { rates: { include: { service: true } } } } } },
        bookings: {
          include: { service: true, field: true, rateSnapshot: true },
          orderBy: { createdAt: 'desc' },
          take: 25,
        },
        inquiries: { orderBy: { receivedAt: 'desc' }, take: 15 },
      },
    });
    if (!farmer) throw new AppError(404, 'FARMER_NOT_FOUND', 'Farmer not found.');
    const finance = await financeAdapter.getFarmerOutstanding(farmer.id);
    return sendSuccess(res, 'Farmer profile loaded', { ...farmer, finance });
  })
);

masterRouter.put(
  '/farmers/:id',
  authenticate,
  authorize(...BM_OR_FM),
  validate(farmerSchema.partial()),
  asyncHandler(async (req, res) => {
    const updated = await prisma.farmer.update({
      where: { id: req.params.id },
      data: req.body,
      include: { village: true },
    });
    await recordAuditLog(prisma, {
      user: req.user,
      action: 'FARMER_UPDATED',
      entityType: 'Farmer',
      entityId: updated.id,
      after: req.body,
    });
    return sendSuccess(res, 'Farmer updated', updated);
  })
);

// ---------- FIELDS (district-specific bigha-to-acre conversion!) ----------
masterRouter.get(
  '/fields',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const where = {};
    if (req.query.farmerId) where.farmerId = String(req.query.farmerId);
    if (req.query.villageId) where.villageId = String(req.query.villageId);
    if (req.query.search) {
      where.OR = [
        { name: { contains: String(req.query.search), mode: 'insensitive' } },
        { code: { contains: String(req.query.search), mode: 'insensitive' } },
        { cropType: { contains: String(req.query.search), mode: 'insensitive' } },
      ];
    }
    const items = await prisma.field.findMany({
      where,
      include: {
        farmer: { select: { id: true, code: true, fullName: true, phone: true } },
        village: { select: { id: true, name: true, district: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return sendSuccess(res, 'Fields loaded', { items });
  })
);

masterRouter.post(
  '/fields',
  authenticate,
  authorize(...BM_OR_FM),
  validate(fieldSchema),
  asyncHandler(async (req, res) => {
    const village = await prisma.village.findUnique({ where: { id: req.body.villageId } });
    if (!village) throw new AppError(404, 'VILLAGE_NOT_FOUND', 'Village not found.');

    const conversion = await prisma.unitConversion.findFirst({
      where: { district: village.district, unit: req.body.originalUnit, isActive: true },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (!conversion) {
      throw new AppError(
        422,
        'UNIT_CONVERSION_NOT_CONFIGURED',
        `No active ${req.body.originalUnit} to Acre conversion factor configured for district "${village.district}". Configure it before adding this field.`
      );
    }

    const origArea = new Prisma.Decimal(req.body.originalArea);
    const factor = conversion.toAcreFactor;
    const standardizedAcres = origArea.mul(factor).toDecimalPlaces(4);

    const created = await prisma.field.create({
      data: {
        code: generateRefCode('FLD'),
        name: req.body.name,
        farmerId: req.body.farmerId,
        villageId: req.body.villageId,
        originalArea: origArea,
        originalUnit: req.body.originalUnit,
        conversionFactor: factor,
        standardizedAcres,
        cropType: req.body.cropType || null,
        latitude: req.body.latitude ?? null,
        longitude: req.body.longitude ?? null,
        accessInstructions: req.body.accessInstructions || null,
      },
      include: { farmer: true, village: true },
    });

    return sendSuccess(res, 'Field registered with district-specific conversion', created, 201);
  })
);

// ---------- FARMER GROUPS ----------
masterRouter.get(
  '/farmer-groups',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (_req, res) => {
    const items = await prisma.farmerGroup.findMany({
      include: {
        village: true,
        members: { where: { isActive: true }, include: { farmer: { select: { id: true, code: true, fullName: true, phone: true } } } },
        rates: { where: { isActive: true }, include: { service: true } },
        _count: { select: { groupBookings: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return sendSuccess(res, 'Farmer groups loaded', { items });
  })
);

masterRouter.post(
  '/farmer-groups',
  authenticate,
  authorize(...BM_OR_FM),
  validate(farmerGroupSchema),
  asyncHandler(async (req, res) => {
    const created = await prisma.farmerGroup.create({
      data: { ...req.body, code: generateRefCode('GRP') },
      include: { village: true },
    });
    return sendSuccess(res, 'Farmer group created', created, 201);
  })
);

masterRouter.post(
  '/farmer-groups/:id/members',
  authenticate,
  authorize(...BM_OR_FM),
  validate(groupMemberSchema),
  asyncHandler(async (req, res) => {
    const member = await prisma.farmerGroupMember.upsert({
      where: { groupId_farmerId: { groupId: req.params.id, farmerId: req.body.farmerId } },
      update: { isActive: true },
      create: { groupId: req.params.id, farmerId: req.body.farmerId },
      include: { farmer: true },
    });
    return sendSuccess(res, 'Member added to farmer group', member, 201);
  })
);

masterRouter.post(
  '/farmer-groups/:id/rates',
  authenticate,
  authorize(...BM_OR_FM),
  validate(groupRateSchema),
  asyncHandler(async (req, res) => {
    const created = await prisma.groupRate.create({
      data: {
        groupId: req.params.id,
        serviceId: req.body.serviceId,
        agreedRate: new Prisma.Decimal(req.body.agreedRate),
        billingUnit: req.body.billingUnit,
        effectiveFrom: new Date(req.body.effectiveFrom),
        effectiveTo: req.body.effectiveTo ? new Date(req.body.effectiveTo) : null,
        notes: req.body.notes || null,
      },
      include: { service: true },
    });
    await recordAuditLog(prisma, {
      user: req.user,
      action: 'GROUP_RATE_CREATED',
      entityType: 'GroupRate',
      entityId: created.id,
      after: { groupId: req.params.id, service: created.service.code, agreedRate: created.agreedRate.toString() },
    });
    return sendSuccess(res, 'Negotiated group rate added', created, 201);
  })
);

// ---------- RENTAL SERVICES & PRICING ----------
masterRouter.get(
  '/rental-services',
  authenticate,
  authorize(...BM_OR_FM, ROLES.ACCOUNTANT, ROLES.INVENTORY_MANAGER, ROLES.MECHANIC),
  asyncHandler(async (_req, res) => {
    const items = await prisma.rentalService.findMany({
      include: { requiredResources: true, groupRates: { where: { isActive: true }, include: { group: true } } },
      orderBy: { code: 'asc' },
    });
    return sendSuccess(res, 'Rental services loaded', { items });
  })
);

masterRouter.put(
  '/rental-services/:id/rate',
  authenticate,
  authorize(...BM_OR_FM),
  validate(serviceRateUpdateSchema),
  asyncHandler(async (req, res) => {
    const before = await prisma.rentalService.findUnique({ where: { id: req.params.id } });
    if (!before) throw new AppError(404, 'SERVICE_NOT_FOUND', 'Rental service not found.');
    const updated = await prisma.rentalService.update({
      where: { id: req.params.id },
      data: {
        standardRate: new Prisma.Decimal(req.body.standardRate),
        isRateConfigured: true,
        ...(req.body.defaultDepositAmount !== undefined
          ? { defaultDepositAmount: req.body.defaultDepositAmount === null ? null : new Prisma.Decimal(req.body.defaultDepositAmount) }
          : {}),
        ...(req.body.productivityPerHour !== undefined
          ? { productivityPerHour: req.body.productivityPerHour === null ? null : new Prisma.Decimal(req.body.productivityPerHour) }
          : {}),
        ...(req.body.defaultSetupMinutes !== undefined ? { defaultSetupMinutes: req.body.defaultSetupMinutes } : {}),
        ...(req.body.description !== undefined ? { description: req.body.description } : {}),
      },
      include: { requiredResources: true },
    });
    await recordAuditLog(prisma, {
      user: req.user,
      action: 'SERVICE_RATE_CONFIGURED',
      entityType: 'RentalService',
      entityId: updated.id,
      before: { standardRate: before.standardRate?.toString() || null, isRateConfigured: before.isRateConfigured },
      after: { standardRate: updated.standardRate?.toString(), isRateConfigured: true },
    });
    return sendSuccess(res, 'Rental service rate configured', updated);
  })
);

// Public pricing resolution contract exposed to Daksh & Rohit
masterRouter.get(
  '/pricing/resolve',
  authenticate,
  authorize(...BM_OR_FM, ROLES.ACCOUNTANT, ROLES.INVENTORY_MANAGER),
  asyncHandler(async (req, res) => {
    const { serviceId, groupId, farmerId, effectiveDate } = req.query;
    if (!serviceId) throw new AppError(422, 'MISSING_SERVICE_ID', 'serviceId query parameter is required.');
    const rate = await pricingService.resolveRate({
      serviceId: String(serviceId),
      groupId: groupId ? String(groupId) : null,
      farmerId: farmerId ? String(farmerId) : null,
      effectiveDate: effectiveDate ? new Date(String(effectiveDate)) : new Date(),
    });
    return sendSuccess(res, 'Rate resolved', rate);
  })
);

// ---------- INQUIRIES ----------
masterRouter.get(
  '/inquiries',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, ['receivedAt', 'createdAt', 'nextFollowUpAt']);
    const where = {};
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.source) where.source = String(req.query.source);
    if (pg.search) {
      where.OR = [
        { phone: { contains: pg.search } },
        { callerName: { contains: pg.search, mode: 'insensitive' } },
        { code: { contains: pg.search, mode: 'insensitive' } },
        { notes: { contains: pg.search, mode: 'insensitive' } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.inquiry.findMany({
        where,
        include: {
          farmer: { select: { id: true, code: true, fullName: true } },
          village: { select: { id: true, name: true } },
          field: { select: { id: true, name: true, standardizedAcres: true } },
          requestedService: { select: { id: true, code: true, name: true } },
          _count: { select: { followUps: true } },
        },
        skip: pg.skip,
        take: pg.limit,
        orderBy: { [pg.sortBy]: pg.sortOrder },
      }),
      prisma.inquiry.count({ where }),
    ]);

    return sendSuccess(res, 'Inquiries loaded', buildPaginatedResponse(items, total, pg));
  })
);

masterRouter.post(
  '/inquiries',
  authenticate,
  authorize(...BM_OR_FM),
  validate(inquirySchema),
  asyncHandler(async (req, res) => {
    const d = req.body;
    // Try auto-linking existing farmer by phone if not supplied
    let farmerId = d.farmerId || null;
    if (!farmerId && d.phone) {
      const matched = await prisma.farmer.findFirst({ where: { phone: d.phone } });
      if (matched) farmerId = matched.id;
    }

    const created = await prisma.inquiry.create({
      data: {
        code: generateRefCode('INQ'),
        source: d.source,
        status: 'NEW',
        phone: d.phone,
        callerName: d.callerName || null,
        receivedAt: d.receivedAt ? new Date(d.receivedAt) : new Date(),
        farmerId,
        villageId: d.villageId || null,
        fieldId: d.fieldId || null,
        farmerGroupId: d.farmerGroupId || null,
        requestedServiceId: d.requestedServiceId || null,
        cropType: d.cropType || null,
        preferredDateStart: d.preferredDateStart ? new Date(d.preferredDateStart) : null,
        preferredDateEnd: d.preferredDateEnd ? new Date(d.preferredDateEnd) : null,
        estimatedQuantity: d.estimatedQuantity !== undefined && d.estimatedQuantity !== null ? new Prisma.Decimal(d.estimatedQuantity) : null,
        voiceNoteReference: d.voiceNoteReference || null,
        notes: d.notes || null,
        nextFollowUpAt: d.nextFollowUpAt ? new Date(d.nextFollowUpAt) : null,
        assignedToUserId: req.user?.id || null,
      },
      include: { farmer: true, village: true, field: true, requestedService: true },
    });
    return sendSuccess(res, 'Inquiry recorded', created, 201);
  })
);

masterRouter.get(
  '/inquiries/:id',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const item = await prisma.inquiry.findUnique({
      where: { id: req.params.id },
      include: {
        farmer: { include: { fields: true, village: true } },
        village: true,
        field: true,
        farmerGroup: true,
        requestedService: true,
        followUps: { orderBy: { contactedAt: 'desc' } },
        convertedBooking: true,
        convertedGroupBooking: true,
      },
    });
    if (!item) throw new AppError(404, 'INQUIRY_NOT_FOUND', 'Inquiry not found.');
    return sendSuccess(res, 'Inquiry loaded', item);
  })
);

masterRouter.post(
  '/inquiries/:id/follow-ups',
  authenticate,
  authorize(...BM_OR_FM),
  validate(inquiryFollowUpSchema),
  asyncHandler(async (req, res) => {
    const inquiry = await prisma.inquiry.findUnique({ where: { id: req.params.id } });
    if (!inquiry) throw new AppError(404, 'INQUIRY_NOT_FOUND', 'Inquiry not found.');

    const followUp = await prisma.$transaction(async (tx) => {
      const fu = await tx.inquiryFollowUp.create({
        data: {
          inquiryId: inquiry.id,
          note: req.body.note,
          outcome: req.body.outcome || null,
          nextFollowUpAt: req.body.nextFollowUpAt ? new Date(req.body.nextFollowUpAt) : null,
          createdByUserId: req.user?.id || 'UNKNOWN',
        },
      });
      await tx.inquiry.update({
        where: { id: inquiry.id },
        data: {
          status: req.body.status || 'FOLLOW_UP',
          nextFollowUpAt: req.body.nextFollowUpAt ? new Date(req.body.nextFollowUpAt) : inquiry.nextFollowUpAt,
        },
      });
      return fu;
    });

    return sendSuccess(res, 'Follow-up recorded', followUp, 201);
  })
);

// Idempotent conversion from Inquiry -> Individual Booking
masterRouter.post(
  '/inquiries/:id/convert',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const inquiry = await prisma.inquiry.findUnique({ where: { id: req.params.id } });
    if (!inquiry) throw new AppError(404, 'INQUIRY_NOT_FOUND', 'Inquiry not found.');
    if (inquiry.convertedBookingId || inquiry.convertedGroupBookingId || inquiry.status === 'CONVERTED') {
      throw new AppError(409, 'DUPLICATE_CONVERSION', 'This inquiry has already been converted into a booking.');
    }

    const farmerId = req.body.farmerId || inquiry.farmerId;
    const fieldId = req.body.fieldId || inquiry.fieldId;
    const serviceId = req.body.serviceId || inquiry.requestedServiceId;
    const estimatedQuantity = req.body.estimatedQuantity || inquiry.estimatedQuantity?.toString();
    const requestedStart = req.body.requestedStart || inquiry.preferredDateStart?.toISOString();

    if (!farmerId || !fieldId || !serviceId || !estimatedQuantity || !requestedStart) {
      throw new AppError(
        422,
        'INQUIRY_INCOMPLETE',
        'farmerId, fieldId, serviceId, estimatedQuantity, and requestedStart are required to convert an inquiry.'
      );
    }

    const result = await bookingService.createBooking(
      {
        farmerId,
        fieldId,
        serviceId,
        bookingType: 'INQUIRY',
        estimatedQuantity,
        requestedStart,
        autoConfirm: Boolean(req.body.autoConfirm),
        fallbackToWaitlist: true,
        notes: req.body.notes || inquiry.notes,
        idempotencyKey: `inquiry-convert:${inquiry.id}`,
        originalRequestAt: inquiry.receivedAt, // Preserve fair queue timestamp!
      },
      req.user
    );

    await prisma.inquiry.update({
      where: { id: inquiry.id },
      data: {
        status: 'CONVERTED',
        farmerId,
        fieldId,
        requestedServiceId: serviceId,
        convertedBookingId: result.booking.id,
      },
    });

    return sendSuccess(res, 'Inquiry converted into booking', result, 201);
  })
);

