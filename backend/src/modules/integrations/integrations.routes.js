import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions } from '../../middleware/rbac.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import { prisma } from '../../config/db.js';
import {
  getUpstreamIntegrationStatus,
  listUpstreamBillableJobs,
  listUpstreamApprovedHours,
  listUpstreamFuelLogs,
  listUpstreamMaintenanceRecords,
  listUpstreamToolRentals,
  listUpstreamEquipmentCatalog,
} from './upstreamAdapter.js';
import { validate } from '../../middleware/validate.js';
import { uuidParamSchema } from '../../shared/validators.js';
import {
  integrationEventSchema,
  listEventsQuerySchema,
  ingestIntegrationEvent,
  retryProcessedEvent,
  listProcessedEvents,
} from './events.service.js';

const router = Router();
router.use(authenticate);

router.get(
  '/status',
  asyncHandler(async (_req, res) => {
    const status = await getUpstreamIntegrationStatus();
    return sendSuccess(res, { integrations: status }, 'Upstream integration status loaded');
  })
);

router.get(
  '/billable-jobs',
  requirePermissions('finance:invoices:read'),
  asyncHandler(async (_req, res) => {
    const [jobs, billedItems] = await Promise.all([
      listUpstreamBillableJobs(),
      prisma.invoiceItem.findMany({
        where: { sourceType: 'JOB', isActiveBilling: true, sourceId: { not: null } },
        select: { sourceId: true, invoice: { select: { invoiceNumber: true } } },
      }),
    ]);
    const billedMap = new Map(billedItems.map((b) => [b.sourceId, b.invoice.invoiceNumber]));
    const items = jobs.map((j) => {
      const billedInv = billedMap.get(j.jobId) || billedMap.get(j.jobNumber) || null;
      const isVerified = String(j.verificationStatus || '').toUpperCase() === 'VERIFIED';
      const approvedQty =
        j.billingUnit === 'ACRE'
          ? Number(j.actualAreaAcres || 0)
          : Number(j.verifiedBillableHours || j.awhBillableHours || 0);
      return {
        ...j,
        approvedQty,
        isVerified,
        eligibleForBilling: isVerified && approvedQty > 0 && !billedInv,
        alreadyBilledInvoiceNumber: billedInv,
      };
    });
    return sendSuccess(res, { items }, 'Billable jobs from Ritesh module loaded');
  })
);

router.get(
  '/approved-hours',
  requirePermissions('finance:payroll:read'),
  asyncHandler(async (_req, res) => {
    const items = await listUpstreamApprovedHours();
    return sendSuccess(res, { items }, 'Approved operator payable hours loaded');
  })
);

router.get(
  '/unposted-expenses',
  requirePermissions('finance:expenses:read'),
  asyncHandler(async (_req, res) => {
    const [fuelLogs, maintRecords, existingExpenses] = await Promise.all([
      listUpstreamFuelLogs(),
      listUpstreamMaintenanceRecords(),
      prisma.expense.findMany({
        where: { sourceModule: { in: ['ROHIT_FUEL', 'ROHIT_MAINTENANCE'] }, sourceRecordId: { not: null } },
        select: { sourceModule: true, sourceRecordId: true, expenseNumber: true },
      }),
    ]);
    const postedSet = new Map(
      existingExpenses.map((e) => [`${e.sourceModule}:${e.sourceRecordId}`, e.expenseNumber])
    );

    const fuel = fuelLogs.map((f) => ({
      ...f,
      postedExpenseNumber:
        postedSet.get(`ROHIT_FUEL:${f.id}`) || postedSet.get(`ROHIT_FUEL:${f.fuelLogCode}`) || null,
    }));
    const maintenance = maintRecords.map((m) => ({
      ...m,
      postedExpenseNumber:
        postedSet.get(`ROHIT_MAINTENANCE:${m.id}`) ||
        postedSet.get(`ROHIT_MAINTENANCE:${m.maintenanceCode}`) ||
        null,
    }));

    return sendSuccess(res, { fuel, maintenance }, 'Upstream fuel and maintenance records loaded');
  })
);

router.get(
  '/tool-rentals',
  requirePermissions('finance:deposits:read'),
  asyncHandler(async (_req, res) => {
    const items = await listUpstreamToolRentals();
    return sendSuccess(res, { items }, 'Upstream portable tool rentals loaded');
  })
);

router.get(
  '/equipment',
  requirePermissions('reports:read'),
  asyncHandler(async (_req, res) => {
    const items = await listUpstreamEquipmentCatalog();
    return sendSuccess(res, { items }, 'Upstream equipment catalog loaded');
  })
);

// Durable integration events (idempotent ingestion + failed event retry)
router.get(
  '/events',
  requirePermissions('finance:dashboard:read'),
  validate({ query: listEventsQuerySchema }),
  asyncHandler(async (req, res) => {
    const result = await listProcessedEvents(req.query);
    return sendSuccess(res, result, 'Processed integration events loaded');
  })
);

router.post(
  '/events',
  validate({ body: integrationEventSchema }),
  asyncHandler(async (req, res) => {
    const event = await ingestIntegrationEvent({ data: req.body, req });
    const statusCode = event.status === 'FAILED' ? 202 : 201;
    return sendSuccess(res, event, `Integration event ${event.status.toLowerCase()}`, statusCode);
  })
);

router.post(
  '/events/:id/retry',
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    const event = await retryProcessedEvent({ id: req.params.id, req });
    const statusCode = event.status === 'FAILED' ? 202 : 200;
    return sendSuccess(res, event, `Integration event retry status: ${event.status}`, statusCode);
  })
);

export default router;
