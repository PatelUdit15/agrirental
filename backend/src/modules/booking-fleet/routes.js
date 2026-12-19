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
import { fleetAdapter } from '../../adapters/rohit.fleet.adapter.js';
import { notificationAdapter } from '../../adapters/daksh.notification.adapter.js';
import { masterRouter } from './master.routes.js';
import { bookingService } from './services/booking.service.js';
import { schedulingService } from './services/scheduling.service.js';
import { queueService } from './services/queue.service.js';
import { weatherService } from './services/weather.service.js';
import { breakdownService } from './services/breakdown.service.js';
import { followupService } from './services/followup.service.js';
import { travelService } from './services/travel.service.js';
import {
  createBookingSchema,
  groupBookingSchema,
  rescheduleSchema,
  queueOverrideSchema,
  operatorSchema,
  operatorLeaveSchema,
  travelTimeSchema,
  weatherRecordSchema,
  breakdownBlockSchema,
  jobCompletedEventSchema,
} from './validators.js';

export const bookingFleetRouter = Router();
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const BM_OR_FM = [ROLES.BOOKING_MANAGER, ROLES.FLEET_MANAGER];

bookingFleetRouter.use(masterRouter);

// ---------- DASHBOARDS ----------
bookingFleetRouter.get(
  '/dashboards/booking-manager',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (_req, res) => {
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000);
    const now = new Date();

    const [
      newInquiries,
      missedCalls,
      pendingFollowUps,
      todaysBookings,
      confirmedBookings,
      waitlistedBookings,
      activeJobs,
      delayedJobs,
      upcomingBookings,
      pendingRescheduling,
      pendingStrawReaper,
      villageBookings,
    ] = await Promise.all([
      prisma.inquiry.count({ where: { status: 'NEW' } }),
      prisma.inquiry.count({ where: { source: 'MISSED_CALL', status: { in: ['NEW', 'FOLLOW_UP'] } } }),
      prisma.inquiry.count({ where: { status: 'FOLLOW_UP' } }),
      prisma.booking.count({ where: { requestedStart: { gte: startOfDay, lt: endOfDay }, status: { not: 'CANCELLED' } } }),
      prisma.booking.count({ where: { status: 'CONFIRMED' } }),
      prisma.booking.count({ where: { status: 'WAITLISTED' } }),
      prisma.booking.count({ where: { status: 'IN_PROGRESS' } }),
      prisma.booking.count({ where: { status: { in: ['CONFIRMED', 'IN_PROGRESS'] }, requestedEnd: { lt: now } } }),
      prisma.booking.findMany({
        where: { status: { in: ['CONFIRMED', 'PENDING'] }, requestedStart: { gte: now } },
        include: { farmer: { select: { fullName: true } }, field: { include: { village: { select: { name: true } } } }, service: { select: { name: true } } },
        orderBy: { requestedStart: 'asc' },
        take: 6,
      }),
      prisma.booking.count({ where: { status: 'RESCHEDULE_REQUIRED' } }),
      prisma.linkedBooking.count({ where: { status: { in: ['PENDING', 'PENDING_RATE', 'WAITLISTED'] } } }),
      prisma.booking.findMany({
        where: { status: { not: 'CANCELLED' } },
        select: { field: { select: { village: { select: { name: true } } } } },
      }),
    ]);

    const demandMap = new Map();
    for (const row of villageBookings) {
      const name = row.field?.village?.name || 'Unknown';
      demandMap.set(name, (demandMap.get(name) || 0) + 1);
    }
    const villageDemand = [...demandMap.entries()]
      .map(([village, bookings]) => ({ village, bookings }))
      .sort((a, b) => b.bookings - a.bookings)
      .slice(0, 8);

    return sendSuccess(res, 'Booking Manager dashboard loaded', {
      kpis: {
        newInquiries,
        missedCalls,
        pendingFollowUps,
        todaysBookings,
        confirmedBookings,
        waitlistedBookings,
        activeJobs,
        delayedJobs,
        pendingRescheduling,
        pendingStrawReaper,
      },
      upcomingBookings,
      villageDemand,
    });
  })
);

bookingFleetRouter.get(
  '/dashboards/fleet-manager',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (_req, res) => {
    const now = new Date();
    const [equipment, activeBreakdowns, activeOperators, activeLeaves, activeAllocations, rescheduleRequired, waitlisted] =
      await Promise.all([
        fleetAdapter.listEquipment(),
        fleetAdapter.listBreakdowns({ includeResolved: false }),
        prisma.operator.count({ where: { isActive: true } }),
        prisma.operatorLeave.count({ where: { status: 'APPROVED', endTime: { gt: now } } }),
        prisma.resourceAllocation.count({ where: { status: 'ACTIVE', endTime: { gt: now } } }),
        prisma.booking.count({ where: { status: 'RESCHEDULE_REQUIRED' } }),
        prisma.bookingQueue.count({ where: { status: 'WAITLISTED' } }),
      ]);

    const statusCounts = equipment.reduce((acc, eq) => {
      acc[eq.status] = (acc[eq.status] || 0) + 1;
      return acc;
    }, {});

    return sendSuccess(res, 'Fleet Manager dashboard loaded', {
      kpis: {
        totalEquipment: equipment.length,
        availableEquipment: statusCounts.AVAILABLE || 0,
        maintenanceCount: statusCounts.MAINTENANCE || 0,
        breakdownCount: statusCounts.BREAKDOWN || 0,
        activeOperators,
        activeLeaves,
        activeAllocations,
        rescheduleRequired,
        waitlisted,
      },
      equipment,
      activeBreakdowns,
    });
  })
);

// ---------- EQUIPMENT (read-only Rohit adapter) ----------
bookingFleetRouter.get(
  '/equipment',
  authenticate,
  authorize(...BM_OR_FM, ROLES.MECHANIC, ROLES.INVENTORY_MANAGER),
  asyncHandler(async (req, res) => {
    const items = await fleetAdapter.listEquipment({
      resourceKind: req.query.resourceKind ? String(req.query.resourceKind) : undefined,
      status: req.query.status ? String(req.query.status) : undefined,
    });
    return sendSuccess(res, 'Equipment references loaded (Rohit dev adapter)', { items });
  })
);

// ---------- BOOKINGS ----------
bookingFleetRouter.get(
  '/bookings',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const pg = parsePagination(req.query, ['requestedStart', 'createdAt', 'originalRequestAt']);
    const where = {};
    if (req.query.status) where.status = String(req.query.status);
    if (req.query.serviceId) where.serviceId = String(req.query.serviceId);
    if (req.query.farmerId) where.farmerId = String(req.query.farmerId);
    if (req.query.villageId) where.field = { villageId: String(req.query.villageId) };
    if (pg.search) {
      where.OR = [
        { code: { contains: pg.search, mode: 'insensitive' } },
        { farmer: { fullName: { contains: pg.search, mode: 'insensitive' } } },
        { farmer: { phone: { contains: pg.search } } },
      ];
    }

    const [items, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        include: {
          farmer: { select: { id: true, code: true, fullName: true, phone: true } },
          field: { include: { village: { select: { id: true, name: true } } } },
          service: { select: { id: true, code: true, name: true, billingUnit: true } },
          rateSnapshot: true,
          allocations: { where: { status: 'ACTIVE' } },
          queueEntry: true,
          groupBooking: { select: { id: true, code: true } },
        },
        skip: pg.skip,
        take: pg.limit,
        orderBy: { [pg.sortBy]: pg.sortOrder },
      }),
      prisma.booking.count({ where }),
    ]);

    return sendSuccess(res, 'Bookings loaded', buildPaginatedResponse(items, total, pg));
  })
);

bookingFleetRouter.post(
  '/bookings',
  authenticate,
  authorize(...BM_OR_FM),
  validate(createBookingSchema),
  asyncHandler(async (req, res) => {
    const result = await bookingService.createBooking(req.body, req.user, {
      fallbackToWaitlist: req.body.fallbackToWaitlist,
    });
    return sendSuccess(res, 'Booking processed', result, result.idempotentHit ? 200 : 201);
  })
);

bookingFleetRouter.get(
  '/bookings/:id',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const item = await prisma.booking.findUnique({
      where: { id: req.params.id },
      include: {
        farmer: { include: { village: true } },
        field: { include: { village: true } },
        service: { include: { requiredResources: true } },
        rateSnapshot: true,
        allocations: { orderBy: { startTime: 'asc' } },
        queueEntry: true,
        rescheduleHistory: { orderBy: { createdAt: 'desc' } },
        jobHandoff: true,
        groupBooking: { include: { farmerGroup: true } },
        linkedFrom: { include: { childBooking: true } },
        linkedAsChild: { include: { sourceBooking: true } },
      },
    });
    if (!item) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    return sendSuccess(res, 'Booking details loaded', item);
  })
);

bookingFleetRouter.post(
  '/bookings/:id/confirm',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const result = await bookingService.confirmBooking(
      req.params.id,
      {
        preferredEquipmentIds: req.body?.preferredEquipmentIds || null,
        preferredOperatorId: req.body?.preferredOperatorId || null,
      },
      req.user
    );
    return sendSuccess(res, 'Booking confirmed atomically (no invoice generated)', result);
  })
);

bookingFleetRouter.post(
  '/bookings/:id/waitlist',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const result = await bookingService.waitlistBooking(
      req.params.id,
      req.body?.reason || 'Waitlisted by manager',
      req.user
    );
    return sendSuccess(res, 'Booking placed on waitlist', result);
  })
);

bookingFleetRouter.post(
  '/bookings/:id/cancel',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const updated = await bookingService.cancelBooking(
      req.params.id,
      req.body?.reason || 'Cancelled by manager',
      req.user
    );
    return sendSuccess(res, 'Booking cancelled and resources released', updated);
  })
);

bookingFleetRouter.post(
  '/bookings/:id/reschedule',
  authenticate,
  authorize(...BM_OR_FM),
  validate(rescheduleSchema),
  asyncHandler(async (req, res) => {
    const result = await bookingService.rescheduleBooking(req.params.id, req.body, req.user);
    return sendSuccess(res, 'Booking rescheduled with preserved queue priority & pricing', result);
  })
);

// Event consumer for Ritesh's verified job completion
bookingFleetRouter.post(
  '/bookings/events/job-completed',
  authenticate,
  authorize(...BM_OR_FM, ROLES.OPERATOR),
  validate(jobCompletedEventSchema),
  asyncHandler(async (req, res) => {
    const result = await bookingService.handleJobCompletedEvent(req.body, req.user);
    return sendSuccess(
      res,
      result.idempotentHit ? 'Duplicate completion event ignored idempotently' : 'Job completion processed',
      result
    );
  })
);

// ---------- GROUP BOOKINGS ----------
bookingFleetRouter.get(
  '/group-bookings',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (_req, res) => {
    const items = await prisma.groupBooking.findMany({
      include: {
        farmerGroup: { include: { village: true } },
        service: true,
        childBookings: { include: { farmer: true, field: true, rateSnapshot: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return sendSuccess(res, 'Group bookings loaded', { items });
  })
);

bookingFleetRouter.post(
  '/group-bookings',
  authenticate,
  authorize(...BM_OR_FM),
  validate(groupBookingSchema),
  asyncHandler(async (req, res) => {
    const { farmerGroupId, serviceId, requestedWindowStart, requestedWindowEnd, notes, members } = req.body;
    const totalAcres = members.reduce((sum, m) => sum.add(new Prisma.Decimal(m.estimatedQuantity)), new Prisma.Decimal(0));

    const parent = await prisma.groupBooking.create({
      data: {
        code: generateRefCode('GBK'),
        farmerGroupId,
        serviceId,
        status: 'PENDING',
        requestedWindowStart: new Date(requestedWindowStart),
        requestedWindowEnd: new Date(requestedWindowEnd),
        totalEstimatedAcres: totalAcres,
        notes: notes || null,
        createdByUserId: req.user?.id || null,
      },
    });

    const childResults = [];
    for (const m of members) {
      const child = await bookingService.createBooking(
        {
          farmerId: m.farmerId,
          fieldId: m.fieldId,
          serviceId,
          groupBookingId: parent.id,
          bookingType: 'GROUP_CHILD',
          estimatedQuantity: m.estimatedQuantity,
          requestedStart: m.requestedStart,
          autoConfirm: false,
          notes: `Group request ${parent.code}`,
        },
        req.user
      );
      childResults.push(child.booking);
    }

    const full = await prisma.groupBooking.findUnique({
      where: { id: parent.id },
      include: { farmerGroup: true, service: true, childBookings: { include: { farmer: true, field: true } } },
    });
    return sendSuccess(res, 'Group booking request created with individual farmer bookings (fair queue preserved)', full, 201);
  })
);

// ---------- SCHEDULING & CALENDAR ----------
bookingFleetRouter.post(
  '/scheduling/check-availability',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const { serviceId, fieldId, requestedStart, requestedEnd } = req.body;
    if (!serviceId || !fieldId || !requestedStart || !requestedEnd) {
      throw new AppError(422, 'MISSING_FIELDS', 'serviceId, fieldId, requestedStart, and requestedEnd are required.');
    }
    const [service, field] = await Promise.all([
      prisma.rentalService.findUnique({ where: { id: serviceId }, include: { requiredResources: true } }),
      prisma.field.findUnique({ where: { id: fieldId }, include: { village: true } }),
    ]);
    if (!service || !field) throw new AppError(404, 'NOT_FOUND', 'Service or field not found.');

    const plan = await schedulingService.findFeasibleResources({ service, field, requestedStart, requestedEnd });
    const durationMins = Math.max(30, Math.round((new Date(requestedEnd) - new Date(requestedStart)) / 60000));
    const alternatives = plan.available
      ? []
      : await schedulingService.suggestAlternativeSlots({ service, field, requestedStart, durationMinutes: durationMins });

    return sendSuccess(res, 'Availability preview (non-reserving)', {
      available: plan.available,
      conflicts: plan.conflicts,
      equipment: plan.chosenEquipment.map((e) => ({ id: e.equipment.id, code: e.equipment.code, name: e.equipment.name, kind: e.equipment.resourceKind })),
      operator: plan.chosenOperator ? { id: plan.chosenOperator.operator.id, code: plan.chosenOperator.operator.code, name: plan.chosenOperator.operator.fullName } : null,
      travelBeforeMinutes: plan.travelBeforeMinutes,
      travelAfterMinutes: plan.travelAfterMinutes,
      travelUsedFallback: plan.travelUsedFallback,
      setupMinutes: plan.setupMinutes,
      alternatives,
    });
  })
);

bookingFleetRouter.get(
  '/scheduling/calendar',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const from = req.query.from ? new Date(String(req.query.from)) : new Date(Date.now() - 24 * 3600 * 1000);
    const to = req.query.to ? new Date(String(req.query.to)) : new Date(Date.now() + 7 * 24 * 3600 * 1000);
    const where = {
      status: 'ACTIVE',
      startTime: { lt: to },
      endTime: { gt: from },
    };
    if (req.query.resourceType) where.resourceType = String(req.query.resourceType);

    const [allocations, equipment, operators, waitlist] = await Promise.all([
      prisma.resourceAllocation.findMany({
        where,
        include: {
          booking: {
            include: {
              farmer: { select: { fullName: true } },
              field: { include: { village: { select: { id: true, name: true } } } },
              service: { select: { name: true, code: true } },
            },
          },
        },
        orderBy: { startTime: 'asc' },
      }),
      fleetAdapter.listEquipment(),
      prisma.operator.findMany({ where: { isActive: true }, include: { skills: true, shifts: true }, orderBy: { code: 'asc' } }),
      queueService.listQueue({ status: 'WAITLISTED' }),
    ]);

    return sendSuccess(res, 'Scheduling calendar loaded', { allocations, equipment, operators, waitlist, from, to });
  })
);

// ---------- FAIR BOOKING QUEUE ----------
bookingFleetRouter.get(
  '/queue',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const items = await queueService.listQueue({ status: req.query.status ? String(req.query.status) : undefined });
    return sendSuccess(res, 'Fair booking queue loaded', { items });
  })
);

bookingFleetRouter.post(
  '/queue/:id/override-priority',
  authenticate,
  authorize(...BM_OR_FM),
  validate(queueOverrideSchema),
  asyncHandler(async (req, res) => {
    const updated = await queueService.overridePriority(req.params.id, req.body, req.user);
    return sendSuccess(res, 'Priority override recorded with audit history', updated);
  })
);

bookingFleetRouter.post(
  '/queue/:id/promote',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const updated = await queueService.promoteQueueEntry(req.params.id, req.user);
    return sendSuccess(res, 'Queue entry promoted', updated);
  })
);

// ---------- OPERATORS & LEAVES ----------
bookingFleetRouter.get(
  '/operators',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (_req, res) => {
    const items = await prisma.operator.findMany({
      include: {
        skills: true,
        shifts: true,
        leaves: { where: { status: { in: ['PENDING', 'APPROVED'] } }, orderBy: { startTime: 'asc' } },
      },
      orderBy: { code: 'asc' },
    });
    return sendSuccess(res, 'Operators loaded', { items });
  })
);

bookingFleetRouter.post(
  '/operators',
  authenticate,
  authorize(...BM_OR_FM),
  validate(operatorSchema),
  asyncHandler(async (req, res) => {
    const { skills = ['TRACTOR', 'ROTAVATOR'], shiftStart, shiftEnd, ...rest } = req.body;
    const created = await prisma.operator.create({
      data: {
        ...rest,
        code: generateRefCode('OPR'),
        skills: { create: skills.map((k) => ({ resourceKind: k })) },
        shifts: { create: { shiftName: 'Primary Shift', startTime: shiftStart, endTime: shiftEnd } },
      },
      include: { skills: true, shifts: true },
    });
    return sendSuccess(res, 'Operator profile created (linked to Daksh staff ID)', created, 201);
  })
);

bookingFleetRouter.get(
  '/operator-leaves',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (_req, res) => {
    const items = await prisma.operatorLeave.findMany({
      include: { operator: { select: { id: true, code: true, fullName: true, phone: true } } },
      orderBy: { startTime: 'desc' },
    });
    return sendSuccess(res, 'Operator leaves loaded', { items });
  })
);

bookingFleetRouter.post(
  '/operator-leaves',
  authenticate,
  authorize(...BM_OR_FM),
  validate(operatorLeaveSchema),
  asyncHandler(async (req, res) => {
    const start = new Date(req.body.startTime);
    const end = new Date(req.body.endTime);
    if (end <= start) throw new AppError(422, 'INVALID_TIME_WINDOW', 'Leave end time must be after start time.');

    const created = await prisma.operatorLeave.create({
      data: {
        operatorId: req.body.operatorId,
        startTime: start,
        endTime: end,
        reason: req.body.reason,
        status: req.body.approveImmediately ? 'APPROVED' : 'PENDING',
        approvedByUserId: req.body.approveImmediately ? req.user?.id : null,
        approvedAt: req.body.approveImmediately ? new Date() : null,
      },
      include: { operator: true },
    });

    if (req.body.approveImmediately) {
      await approveLeaveEffect(created, req.user);
    }

    return sendSuccess(res, 'Operator leave recorded', created, 201);
  })
);

async function approveLeaveEffect(leave, user) {
  await prisma.$transaction(async (tx) => {
    // Identify confirmed bookings overlapping this approved leave
    const overlapping = await tx.resourceAllocation.findMany({
      where: {
        resourceType: 'OPERATOR',
        resourceId: leave.operatorId,
        allocationType: 'BOOKING',
        status: 'ACTIVE',
        startTime: { lt: leave.endTime },
        endTime: { gt: leave.startTime },
      },
      include: { booking: true },
    });

    for (const a of overlapping) {
      await tx.resourceAllocation.update({
        where: { id: a.id },
        data: { status: 'RELEASED', notes: `${a.notes || ''} [Released due to operator leave]`.trim() },
      });
      if (a.booking && !['COMPLETED', 'CANCELLED'].includes(a.booking.status)) {
        await tx.booking.update({
          where: { id: a.booking.id },
          data: { status: 'RESCHEDULE_REQUIRED' },
        });
        await tx.rescheduleHistory.create({
          data: {
            bookingId: a.booking.id,
            trigger: 'OPERATOR_LEAVE',
            previousStart: a.booking.requestedStart,
            previousEnd: a.booking.requestedEnd,
            preservedPriority: true,
            preservedRate: true,
            referenceId: leave.id,
            reason: `Assigned operator approved leave: ${leave.reason}`,
            performedByUserId: user?.id || null,
          },
        });
      }
    }

    // Create authoritative LEAVE block inside resource_allocations
    await tx.resourceAllocation.create({
      data: {
        resourceType: 'OPERATOR',
        resourceId: leave.operatorId,
        resourceLabel: `Leave - ${leave.operatorId.slice(0, 8)}`,
        resourceKind: 'OPERATOR',
        allocationType: 'LEAVE',
        referenceId: leave.id,
        startTime: leave.startTime,
        endTime: leave.endTime,
        status: 'ACTIVE',
        notes: leave.reason,
      },
    });
  });
}

bookingFleetRouter.post(
  '/operator-leaves/:id/approve',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const leave = await prisma.operatorLeave.findUnique({ where: { id: req.params.id } });
    if (!leave) throw new AppError(404, 'LEAVE_NOT_FOUND', 'Operator leave not found.');
    if (leave.status === 'APPROVED') return sendSuccess(res, 'Leave already approved', leave);

    const updated = await prisma.operatorLeave.update({
      where: { id: req.params.id },
      data: { status: 'APPROVED', approvedByUserId: req.user?.id || null, approvedAt: new Date() },
      include: { operator: true },
    });
    await approveLeaveEffect(updated, req.user);
    await recordAuditLog(prisma, {
      user: req.user,
      action: 'OPERATOR_LEAVE_APPROVED',
      entityType: 'OperatorLeave',
      entityId: updated.id,
      after: { operatorId: updated.operatorId, startTime: updated.startTime, endTime: updated.endTime },
    });
    return sendSuccess(res, 'Operator leave approved and overlapping jobs flagged for reassignment', updated);
  })
);

// ---------- TRAVEL TIMES ----------
bookingFleetRouter.get(
  '/travel-times',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (_req, res) => {
    const items = await prisma.villageTravelTime.findMany({
      include: { originVillage: true, destinationVillage: true },
      orderBy: [{ originVillage: { name: 'asc' } }, { destinationVillage: { name: 'asc' } }],
    });
    return sendSuccess(res, 'Travel times loaded', { items });
  })
);

bookingFleetRouter.get(
  '/travel-times/lookup',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const result = await travelService.getTravelDuration(
      String(req.query.originVillageId || ''),
      String(req.query.destinationVillageId || '')
    );
    return sendSuccess(res, 'Travel duration lookup completed', result);
  })
);

bookingFleetRouter.post(
  '/travel-times',
  authenticate,
  authorize(...BM_OR_FM),
  validate(travelTimeSchema),
  asyncHandler(async (req, res) => {
    const { originVillageId, destinationVillageId, durationMinutes, distanceKm, isConfirmed, notes, bidirectional } = req.body;
    const saved = await prisma.villageTravelTime.upsert({
      where: { originVillageId_destinationVillageId: { originVillageId, destinationVillageId } },
      update: { durationMinutes, distanceKm: distanceKm !== undefined && distanceKm !== null ? new Prisma.Decimal(distanceKm) : null, isConfirmed, notes: notes || null },
      create: { originVillageId, destinationVillageId, durationMinutes, distanceKm: distanceKm !== undefined && distanceKm !== null ? new Prisma.Decimal(distanceKm) : null, isConfirmed, notes: notes || null },
      include: { originVillage: true, destinationVillage: true },
    });
    if (bidirectional && originVillageId !== destinationVillageId) {
      await prisma.villageTravelTime.upsert({
        where: { originVillageId_destinationVillageId: { originVillageId: destinationVillageId, destinationVillageId: originVillageId } },
        update: { durationMinutes, distanceKm: distanceKm !== undefined && distanceKm !== null ? new Prisma.Decimal(distanceKm) : null, isConfirmed, notes: notes || null },
        create: { originVillageId: destinationVillageId, destinationVillageId: originVillageId, durationMinutes, distanceKm: distanceKm !== undefined && distanceKm !== null ? new Prisma.Decimal(distanceKm) : null, isConfirmed, notes: notes || null },
      });
    }
    return sendSuccess(res, 'Travel time saved', saved, 201);
  })
);

// ---------- WEATHER & RESCHEDULING ----------
bookingFleetRouter.get(
  '/weather-records',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (_req, res) => {
    const items = await prisma.weatherRecord.findMany({
      include: { village: true },
      orderBy: { recordedDate: 'desc' },
      take: 50,
    });
    return sendSuccess(res, 'Weather records loaded', { items });
  })
);

bookingFleetRouter.post(
  '/weather-records',
  authenticate,
  authorize(...BM_OR_FM),
  validate(weatherRecordSchema),
  asyncHandler(async (req, res) => {
    const result = await weatherService.recordWeather(req.body, req.user);
    let flagged = null;
    if (req.body.autoFlagBookings && (result.record.impactLevel === 'SEVERE' || result.record.impactLevel === 'MODERATE')) {
      flagged = await weatherService.flagBookingsForWeatherReschedule(result.record.id, req.user);
    }
    return sendSuccess(res, 'Weather record logged', { ...result, flagged }, 201);
  })
);

bookingFleetRouter.post(
  '/weather-records/:id/flag-bookings',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const flagged = await weatherService.flagBookingsForWeatherReschedule(req.params.id, req.user);
    return sendSuccess(res, 'Affected bookings flagged for weather rescheduling with preserved priority & rate', flagged);
  })
);

bookingFleetRouter.get(
  '/reschedule-history',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (_req, res) => {
    const items = await prisma.rescheduleHistory.findMany({
      include: { booking: { include: { farmer: true, field: { include: { village: true } }, service: true } } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return sendSuccess(res, 'Reschedule history loaded', { items });
  })
);

// ---------- BREAKDOWNS (Rohit coordination) ----------
bookingFleetRouter.get(
  '/breakdowns',
  authenticate,
  authorize(...BM_OR_FM, ROLES.MECHANIC),
  asyncHandler(async (req, res) => {
    const items = await fleetAdapter.listBreakdowns({ includeResolved: req.query.includeResolved === 'true' });
    return sendSuccess(res, 'Breakdown & maintenance events loaded', { items });
  })
);

bookingFleetRouter.post(
  '/breakdowns/report',
  authenticate,
  authorize(...BM_OR_FM, ROLES.MECHANIC),
  validate(breakdownBlockSchema),
  asyncHandler(async (req, res) => {
    const result = await breakdownService.reportEquipmentBlock(req.body, req.user);
    return sendSuccess(res, 'Equipment blocked and affected bookings coordinated', result, 201);
  })
);

bookingFleetRouter.post(
  '/breakdowns/:eventId/resolve',
  authenticate,
  authorize(...BM_OR_FM, ROLES.MECHANIC),
  asyncHandler(async (req, res) => {
    const updated = await breakdownService.resolveEquipmentBlock(req.params.eventId, req.user);
    return sendSuccess(res, 'Equipment block resolved and machine returned to available status', updated);
  })
);

// ---------- FOLLOW-UP / LINKED STRAW REAPER BOOKINGS ----------
bookingFleetRouter.get(
  '/follow-up-bookings',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (_req, res) => {
    const items = await prisma.linkedBooking.findMany({
      include: {
        sourceBooking: { include: { farmer: true, field: { include: { village: true } }, service: true } },
        childBooking: { include: { service: true, rateSnapshot: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return sendSuccess(res, 'Linked follow-up bookings loaded', { items });
  })
);

bookingFleetRouter.post(
  '/follow-up-bookings/straw-reaper',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (req, res) => {
    const { sourceBookingId, actualHarvestedAcres } = req.body;
    if (!sourceBookingId || !actualHarvestedAcres) {
      throw new AppError(422, 'MISSING_FIELDS', 'sourceBookingId and actualHarvestedAcres are required.');
    }
    const result = await followupService.createStrawReaperFollowUp({ sourceBookingId, actualHarvestedAcres }, req.user);
    return sendSuccess(
      res,
      result.alreadyExists ? 'Follow-up booking already exists (duplicate prevented)' : 'Linked straw reaper booking created',
      result,
      result.alreadyExists ? 200 : 201
    );
  })
);

// ---------- NOTIFICATIONS PREVIEW (Daksh live table) ----------
bookingFleetRouter.get(
  '/notifications/recent',
  authenticate,
  authorize(...BM_OR_FM),
  asyncHandler(async (_req, res) => {
    const items = await notificationAdapter.listRecent(50);
    return sendSuccess(res, 'Recent simulated notifications loaded', { items, deliveryMode: 'SIMULATED' });
  })
);

