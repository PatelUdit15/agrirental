import { Router } from 'express';
import { prisma } from '../../../config/db.js';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import { uploadSingleDocument } from '../../../middleware/upload.js';
import { uuidParamSchema } from '../../../shared/validators.js';
import { ZERO, roundMoney, roundQty } from '../../../shared/decimal.js';
import { Errors } from '../../../shared/AppError.js';
import { sendSuccess } from '../../../shared/apiResponse.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import { isUuid } from '../finance.validation.js';
import * as svc from './expenses.service.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermissions('finance:expenses:read'),
  validate({ query: svc.listExpensesQuerySchema }),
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
  '/:id/approve',
  requirePermissions('finance:expenses:write'),
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    const updated = await svc.approveExpense({ id: req.params.id, req });
    return sendSuccess(res, updated, 'Expense approved');
  })
);

router.post(
  '/:id/reject',
  requirePermissions('finance:expenses:write'),
  validate({ params: uuidParamSchema, body: svc.voidExpenseSchema }),
  asyncHandler(async (req, res) => {
    const updated = await svc.rejectExpense({ id: req.params.id, reason: req.body.reason, req });
    return sendSuccess(res, updated, 'Expense rejected');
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
    const key = String(req.params.fuelLogId).trim();
    const hit = await prisma.fuelLog.findFirst({
      where: {
        OR: [...(isUuid(key) ? [{ id: key }] : []), { fuelLogCode: key }],
      },
      include: { equipment: { select: { equipmentCode: true, name: true } } },
    });
    if (!hit) throw Errors.notFound('Fuel log not found in Rohit module');

    if (hit.status === 'VOIDED' || hit.status === 'CORRECTED') {
      throw Errors.unprocessable(
        `Fuel log ${hit.fuelLogCode} has status ${hit.status} and cannot be synced as an expense`,
        'INVALID_FUEL_LOG_STATUS'
      );
    }
    if (String(hit.approvalStatus || '').toUpperCase() !== 'APPROVED') {
      throw Errors.unprocessable(
        `Fuel log ${hit.fuelLogCode} approval status is ${hit.approvalStatus || 'PENDING'}, not APPROVED`,
        'FUEL_LOG_NOT_APPROVED'
      );
    }

    const litres = roundQty(hit.litres || 0);
    const unitPrice = roundMoney(hit.unitPrice || 0);
    const rawTotal = hit.totalCost !== null && hit.totalCost !== undefined ? roundMoney(hit.totalCost) : ZERO;
    const totalCost = rawTotal.gt(ZERO) ? rawTotal : roundMoney(litres.mul(unitPrice));
    if (totalCost.lte(ZERO)) {
      throw Errors.unprocessable(`Fuel log ${hit.fuelLogCode} has zero total cost`, 'INVALID_EXPENSE_AMOUNT');
    }

    const expense = await svc.createExpense({
      data: {
        category: 'DIESEL',
        expenseClass: 'OPERATING',
        amount: totalCost,
        quantity: litres.gt(ZERO) ? litres : null,
        unitLabel: 'L',
        unitCost: unitPrice.gte(ZERO) ? unitPrice : null,
        equipmentId: hit.equipmentId || null,
        equipmentCodeSnapshot: hit.equipment?.equipmentCode || null,
        equipmentNameSnapshot: hit.equipment?.name || null,
        jobId: hit.jobId || null,
        billNumber: hit.receiptReference || hit.fuelLogCode,
        expenseDate: new Date(hit.filledAt).toISOString(),
        sourceModule: 'ROHIT_FUEL',
        sourceRecordId: hit.id,
        description: `Diesel fill ${hit.fuelLogCode} (${litres.toFixed(3)}L × ₹${unitPrice.toFixed(2)})`,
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
    const key = String(req.params.maintenanceId).trim();
    const hit = await prisma.maintenanceRecord.findFirst({
      where: {
        OR: [...(isUuid(key) ? [{ id: key }] : []), { maintenanceCode: key }],
      },
      include: { equipment: { select: { equipmentCode: true, name: true } } },
    });
    if (!hit) throw Errors.notFound('Maintenance record not found in Rohit module');

    if (hit.status !== 'COMPLETED') {
      throw Errors.unprocessable(
        `Maintenance record ${hit.maintenanceCode} is in status ${hit.status}, not COMPLETED`,
        'MAINTENANCE_NOT_COMPLETED'
      );
    }

    const totalCost = roundMoney(hit.totalCost || 0);
    if (totalCost.lte(ZERO)) {
      throw Errors.unprocessable(
        `Maintenance record ${hit.maintenanceCode} has zero total cost and cannot be synced`,
        'INVALID_EXPENSE_AMOUNT'
      );
    }

    const category =
      hit.maintenanceType === 'CORRECTIVE' || hit.maintenanceType === 'REPAIR' ? 'REPAIRS' : 'MAINTENANCE';

    const expense = await svc.createExpense({
      data: {
        category,
        expenseClass: 'OPERATING',
        amount: totalCost,
        equipmentId: hit.equipmentId || null,
        equipmentCodeSnapshot: hit.equipment?.equipmentCode || null,
        equipmentNameSnapshot: hit.equipment?.name || null,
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
