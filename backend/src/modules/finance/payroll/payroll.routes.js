import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import { uuidParamSchema } from '../../../shared/validators.js';
import { sendSuccess } from '../../../shared/apiResponse.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import * as svc from './payroll.service.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermissions('finance:payroll:read'),
  validate({ query: svc.listPayrollsQuerySchema }),
  asyncHandler(async (req, res) => {
    const result = await svc.listPayrolls(req.query);
    return sendSuccess(res, result, 'Payroll records loaded');
  })
);

router.get(
  '/:id',
  requirePermissions('finance:payroll:read'),
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    const payroll = await svc.getPayrollById(req.params.id);
    return sendSuccess(res, payroll, 'Payroll record loaded');
  })
);

router.post(
  '/',
  requirePermissions('finance:payroll:write'),
  validate({ body: svc.createPayrollSchema }),
  asyncHandler(async (req, res) => {
    const payroll = await svc.createPayroll({ data: req.body, req });
    return sendSuccess(res, payroll, 'Payroll draft created', 201);
  })
);

router.post(
  '/:id/approve',
  requirePermissions('finance:payroll:write'),
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    const payroll = await svc.approvePayroll({ id: req.params.id, req });
    return sendSuccess(res, payroll, 'Payroll approved');
  })
);

router.post(
  '/:id/pay',
  requirePermissions('finance:payroll:write'),
  validate({ params: uuidParamSchema, body: svc.markPayrollPaidSchema }),
  asyncHandler(async (req, res) => {
    const payroll = await svc.markPayrollPaid({ id: req.params.id, data: req.body, req });
    return sendSuccess(res, payroll, 'Payroll marked as paid and recorded in operating expenses');
  })
);

router.post(
  '/:id/cancel',
  requirePermissions('finance:payroll:write'),
  validate({ params: uuidParamSchema, body: svc.cancelPayrollSchema }),
  asyncHandler(async (req, res) => {
    const payroll = await svc.cancelPayroll({ id: req.params.id, reason: req.body.reason, req });
    return sendSuccess(res, payroll, 'Payroll cancelled');
  })
);

export default router;
