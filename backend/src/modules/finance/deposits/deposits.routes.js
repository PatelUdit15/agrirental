import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import { uuidParamSchema } from '../../../shared/validators.js';
import { sendSuccess } from '../../../shared/apiResponse.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import * as svc from './deposits.service.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermissions('finance:deposits:read'),
  validate({ query: svc.listDepositsQuerySchema }),
  asyncHandler(async (req, res) => {
    const data = await svc.listDeposits(req.query);
    return sendSuccess(res, data, 'Portable tool deposit ledger loaded');
  })
);

router.post(
  '/collect',
  requirePermissions('finance:deposits:write'),
  validate({ body: svc.collectDepositSchema }),
  asyncHandler(async (req, res) => {
    const entry = await svc.collectDeposit({ data: req.body, req });
    return sendSuccess(res, entry, 'Security deposit liability recorded (excluded from rental revenue)', 201);
  })
);

router.post(
  '/settle',
  requirePermissions('finance:deposits:write'),
  validate({ body: svc.settleDepositSchema }),
  asyncHandler(async (req, res) => {
    const result = await svc.settleDeposit({ data: req.body, req });
    return sendSuccess(res, result, 'Tool deposit settled atomically');
  })
);

router.post(
  '/:id/confirm-refund',
  requirePermissions('finance:deposits:write'),
  validate({ params: uuidParamSchema, body: svc.confirmRefundSchema }),
  asyncHandler(async (req, res) => {
    const entry = await svc.confirmDepositRefund({ id: req.params.id, data: req.body, req });
    return sendSuccess(res, entry, 'Deposit refund confirmed');
  })
);

export default router;
