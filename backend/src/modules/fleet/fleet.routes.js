import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { authenticate } from '../../middleware/auth.js';
import { requireRoles } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { uuidParamSchema } from '../../shared/validators.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import { prisma } from '../../config/db.js';
import * as svc from './fleet.service.js';
import * as v from './fleet.validation.js';

const router = Router();
router.use(authenticate);

const FLEET_READ = requireRoles(ROLES.FLEET_MANAGER, ROLES.BOOKING_MANAGER, ROLES.SUPER_ADMIN);
const FLEET_WRITE = requireRoles(ROLES.FLEET_MANAGER, ROLES.SUPER_ADMIN);

// Dashboard & Analytics
router.get('/dashboard', FLEET_READ, asyncHandler(async (_req, res) => {
  sendSuccess(res, await svc.getFleetDashboard(), 'Fleet dashboard loaded');
}));
router.get('/analytics', FLEET_READ, asyncHandler(async (_req, res) => {
  sendSuccess(res, await svc.getFleetAnalytics(), 'Fleet analytics loaded');
}));

// Villages reference (for travel times & weather advisories)
router.get('/villages', FLEET_READ, asyncHandler(async (_req, res) => {
  const items = await prisma.$queryRaw`
    SELECT id, code, name, district, state FROM "villages" WHERE is_active = true ORDER BY name ASC
  `;
  sendSuccess(res, { items }, 'Villages loaded');
}));

// Machines & FSM Status History
router.get('/machines', FLEET_READ, asyncHandler(async (_req, res) => {
  sendSuccess(res, await svc.listFleetMachines(), 'Fleet machines loaded');
}));
router.get('/machines/:id/history', FLEET_READ, validate({ params: uuidParamSchema }), asyncHandler(async (req, res) => {
  sendSuccess(res, await svc.getMachineHistory({ equipmentId: req.params.id }), 'Machine history loaded');
}));
router.patch(
  '/machines/:id/status',
  FLEET_WRITE,
  validate({ params: uuidParamSchema, body: v.machineStatusTransitionSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.transitionMachineStatus({ equipmentId: req.params.id, data: req.body, user: req.user, req }),
      'Machine status updated'
    );
  })
);

// Operators & Leaves
router.get('/operators', FLEET_READ, asyncHandler(async (_req, res) => {
  sendSuccess(res, await svc.listFleetOperators(), 'Operators loaded');
}));
router.post(
  '/operators/leaves',
  FLEET_WRITE,
  validate({ body: v.operatorLeaveCreateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await svc.createOperatorLeave({ data: req.body, user: req.user, req }), 'Operator leave recorded', 201);
  })
);
router.patch(
  '/operators/leaves/:id/approve',
  FLEET_WRITE,
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await svc.approveOperatorLeave({ leaveId: req.params.id, user: req.user, req }), 'Operator leave approved');
  })
);

// Calendar (Daily / Weekly / Monthly)
router.get('/calendar', FLEET_READ, asyncHandler(async (req, res) => {
  sendSuccess(
    res,
    await svc.getFleetCalendar({
      view: req.query.view || 'week',
      from: req.query.from || null,
      to: req.query.to || null,
    }),
    'Fleet calendar loaded'
  );
}));

// Village-to-Village Travel Times
router.get('/travel-times', FLEET_READ, asyncHandler(async (_req, res) => {
  sendSuccess(res, await svc.listTravelTimes(), 'Travel times loaded');
}));
router.post(
  '/travel-times',
  FLEET_WRITE,
  validate({ body: v.travelTimeUpsertSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await svc.upsertTravelTime({ data: req.body }), 'Travel time saved', 201);
  })
);

// Bookings, Intelligent Suggestions, Atomic Allocation & Completion Sync
router.get('/bookings', FLEET_READ, asyncHandler(async (_req, res) => {
  sendSuccess(res, await svc.listFleetBookings(), 'Bookings loaded');
}));
router.post(
  '/bookings/:id/suggest',
  FLEET_READ,
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await svc.suggestAllocationsForBooking({ bookingId: req.params.id }), 'Allocation suggestion generated');
  })
);
router.post(
  '/bookings/:id/allocate',
  FLEET_WRITE,
  validate({ params: uuidParamSchema, body: v.allocateBookingSchema }),
  asyncHandler(async (req, res) => {
    const out = await svc.allocateBookingAtomic({ bookingId: req.params.id, data: req.body, user: req.user, req });
    sendSuccess(res, out, out.waitlisted ? 'Booking waitlisted with alternative slots' : 'Resources allocated and operator job created');
  })
);
router.post(
  '/bookings/:id/reschedule',
  FLEET_WRITE,
  validate({ params: uuidParamSchema, body: v.rescheduleBookingSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.rescheduleBookingAtomic({ bookingId: req.params.id, data: req.body, user: req.user, req }),
      'Booking rescheduled with preserved priority & rate'
    );
  })
);
router.post(
  '/bookings/:id/complete-sync',
  FLEET_WRITE,
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.completeBookingAndReleaseResources({
        bookingId: req.params.id,
        actualHarvestedAcres: req.body?.actualHarvestedAcres ?? null,
        user: req.user,
        req,
      }),
      'Booking completed, resources released, and Straw Reaper follow-up checked'
    );
  })
);

// FCFS Queue & Audited Priority Override
router.get('/queue', FLEET_READ, asyncHandler(async (req, res) => {
  sendSuccess(res, await svc.listQueue({ status: req.query.status || null }), 'Fair booking queue loaded');
}));
router.post(
  '/queue/run-fcfs',
  FLEET_WRITE,
  validate({ body: v.runFcfsSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await svc.runFcfsQueueScheduler({ data: req.body, user: req.user, req }), 'FCFS scheduler run completed');
  })
);
router.post(
  '/queue/:id/override-priority',
  FLEET_WRITE,
  validate({ params: uuidParamSchema, body: v.queueOverrideSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.overrideQueuePriority({ queueId: req.params.id, data: req.body, user: req.user, req }),
      'Priority override recorded with audit log'
    );
  })
);

// Rain-Based Dynamic Rescheduling
router.get('/weather', FLEET_READ, asyncHandler(async (_req, res) => {
  sendSuccess(res, await svc.getFleetWeatherRecords(), 'Weather advisories loaded');
}));
router.post(
  '/weather/advisory',
  FLEET_WRITE,
  validate({ body: v.weatherAdvisorySchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.recordWeatherAdvisory({ data: req.body, user: req.user, req }),
      'Weather advisory recorded and affected bookings processed',
      201
    );
  })
);
router.post(
  '/weather/:id/flag',
  FLEET_WRITE,
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.flagBookingsForWeatherAdvisory({ weatherRecordId: req.params.id, user: req.user, req }),
      'Affected bookings flagged for weather rescheduling'
    );
  })
);

// Breakdown Blocking & Maintenance Clearance
router.get('/breakdowns', FLEET_READ, asyncHandler(async (_req, res) => {
  const items = await prisma.breakdownReport.findMany({
    include: { equipment: { select: { id: true, equipmentCode: true, name: true, condition: true } } },
    orderBy: { reportedAt: 'desc' },
    take: 50,
  });
  sendSuccess(res, { items }, 'Breakdowns loaded');
}));
router.post(
  '/breakdowns/report',
  FLEET_WRITE,
  validate({ body: v.breakdownReportSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.reportBreakdownAndBlock({ data: req.body, user: req.user, req }),
      'Machine blocked, affected bookings identified, and replacement suggestions generated',
      201
    );
  })
);
router.post(
  '/breakdowns/:id/resolve',
  FLEET_WRITE,
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await svc.resolveBreakdownClearance({ breakdownId: req.params.id, user: req.user, req }),
      'Breakdown cleared and machine restored to AVAILABLE'
    );
  })
);

// Automatic Straw Reaper Follow-Up
router.get('/straw-reaper-followups', FLEET_READ, asyncHandler(async (_req, res) => {
  sendSuccess(res, await svc.listFleetStrawReaperFollowUps(), 'Straw Reaper follow-ups loaded');
}));
router.post(
  '/straw-reaper-followups/generate/:id',
  FLEET_WRITE,
  validate({ params: uuidParamSchema, body: v.strawReaperGenerateSchema }),
  asyncHandler(async (req, res) => {
    const out = await svc.generateStrawReaperFollowUp({
      sourceBookingId: req.params.id,
      actualHarvestedAcres: req.body?.actualHarvestedAcres ?? null,
      user: req.user,
      req,
    });
    sendSuccess(
      res,
      out,
      out.alreadyExists ? 'Follow-up already exists (duplicate prevented)' : 'Linked Straw Reaper booking generated',
      out.alreadyExists ? 200 : 201
    );
  })
);

export default router;
