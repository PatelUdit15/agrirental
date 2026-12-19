import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import { sendSuccess } from '../../../shared/apiResponse.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import * as svc from './expenses.service.js';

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
  validate({ body: svc.voidExpenseSchema }),
  asyncHandler(async (req, res) => {
    const updated = await svc.voidExpense({ id: req.params.id, reason: req.body.reason, req });
    return sendSuccess(res, updated, 'Expense voided');
  })
);

export default router;
