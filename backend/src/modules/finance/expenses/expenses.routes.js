import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import { uploadSingleDocument } from '../../../middleware/upload.js';
import { uuidParamSchema } from '../../../shared/validators.js';
import { Errors } from '../../../shared/AppError.js';
import { sendSuccess } from '../../../shared/apiResponse.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import * as svc from './expenses.service.js';
import { listUpstreamFuelLogs, listUpstreamMaintenanceRecords } from '../../integrations/upstreamAdapter.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermissions('finance:expenses:read'),
  asyncHandler(async (req, res) => {
    const result = await svc.listExpenses(req.query);
    return sendSuccess(res, result, 'Expenses loaded');
  })
);

router.post(
  '/',
  requirePermissions('finance:expenses:write'),
  validate({ body: svc.createExpenseSchema }),
  asyncHandler(async (req, res) => {
    const expense = await svc.createExpense({ data: req.body, req });
    return sendSuccess(res, expense, 'Expense recorded successfully', 201);
  })
);

// Dedicated idempotent ingestion endpoint for Rohit's fuel, maintenance, and spare-part modules
router.post(
  '/ingest-source',
  requirePermissions('finance:expenses:write'),
  validate({ body: svc.createExpenseSchema }),
  asyncHandler(async (req, res) => {
    const expense = await svc.createExpense({ data: req.body, req });
    return sendSuccess(res, expense, 'Source expense ingested successfully', 201);
  })
);

router.post(
  '/:id/void',
  requirePermissions('finance:expenses:write'),
  validate({ params: uuidParamSchema, body: svc.voidExpenseSchema }),
  asyncHandler(async (req, res) => {
    const updated = await svc.voidExpense({ id: req.params.id, reason: req.body.reason, req });
    return sendSuccess(res, updated, 'Expense voided');
  })
);

router.post(
  '/:id/documents',
  requirePermissions('finance:expenses:write'),
  validate({ params: uuidParamSchema }),
  (req, res, next) => uploadSingleDocument(req, res, (err) => (err ? next(err) : next())),
  asyncHandler(async (req, res) => {
    if (!req.file) throw Errors.badRequest('Supporting document file is required', 'FILE_REQUIRED');
    const updated = await svc.attachExpenseDocument({ id: req.params.id, file: req.file, req });
    return sendSuccess(res, updated, 'Supporting document attached');
  })
);

// One-click idempotent sync from Rohit's live fuel_logs table
router.post(
  '/sync-fuel/:fuelLogId',
  requirePermissions('finance:expenses:write'),
  asyncHandler(async (req, res) => {
    const logs = await listUpstreamFuelLogs();
    const hit = logs.find((f) => f.id === req.params.fuelLogId || f.fuelLogCode === req.params.fuelLogId);
    if (!hit) throw Errors.notFound('Fuel log not found in Rohit module');
    const litres = Number(hit.litres || 0);
    const unitPrice = Number(hit.unitPrice || 0);
    const totalCost = Number(hit.totalCost || litres * unitPrice);
    const expense = await svc.createExpense({
      data: {
        category: 'DIESEL',
        expenseClass: 'OPERATING',
        amount: totalCost,
        quantity: litres || null,
        unitLabel: 'L',
        unitCost: unitPrice || null,
        equipmentId: hit.equipmentId || null,
        equipmentCodeSnapshot: hit.equipmentCode || null,
        equipmentNameSnapshot: hit.equipmentName || null,
        jobId: hit.jobId || null,
        billNumber: hit.receiptReference || hit.fuelLogCode,
        expenseDate: new Date(hit.filledAt).toISOString(),
        sourceModule: 'ROHIT_FUEL',
        sourceRecordId: hit.id,
        description: `Diesel fill ${hit.fuelLogCode} (${litres}L × ₹${unitPrice})`,
        notes: hit.notes || null,
      },
      req,
    });
    return sendSuccess(res, expense, 'Fuel log synced into operating expenses', 201);
  })
);

// One-click idempotent sync from Rohit's live maintenance_records table
router.post(
  '/sync-maintenance/:maintenanceId',
  requirePermissions('finance:expenses:write'),
  asyncHandler(async (req, res) => {
    const recs = await listUpstreamMaintenanceRecords();
    const hit = recs.find((m) => m.id === req.params.maintenanceId || m.maintenanceCode === req.params.maintenanceId);
    if (!hit) throw Errors.notFound('Maintenance record not found in Rohit module');
    const expense = await svc.createExpense({
      data: {
        category: hit.maintenanceType === 'REPAIR' ? 'REPAIRS' : 'MAINTENANCE',
        expenseClass: 'OPERATING',
        amount: Number(hit.totalCost || 0),
        equipmentId: hit.equipmentId || null,
        equipmentCodeSnapshot: hit.equipmentCode || null,
        equipmentNameSnapshot: hit.equipmentName || null,
        billNumber: hit.maintenanceCode,
        expenseDate: new Date(hit.completedAt || hit.scheduledStart || Date.now()).toISOString(),
        sourceModule: 'ROHIT_MAINTENANCE',
        sourceRecordId: hit.id,
        description: `Maintenance ${hit.maintenanceCode}: ${hit.workPerformed || hit.maintenanceType}`,
      },
      req,
    });
    return sendSuccess(res, expense, 'Maintenance record synced into operating expenses', 201);
  })
);

export default router;
