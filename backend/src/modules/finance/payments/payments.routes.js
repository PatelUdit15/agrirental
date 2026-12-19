import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import { uuidParamSchema } from '../../../shared/validators.js';
import * as ctrl from './payments.controller.js';
import {
  createPaymentSchema,
  confirmPaymentSchema,
  allocatePaymentSchema,
  reversePaymentSchema,
  listPaymentsQuerySchema,
} from './payments.validation.js';

const router = Router();
router.use(authenticate);

router.get('/', requirePermissions('finance:payments:read'), validate({ query: listPaymentsQuerySchema }), ctrl.listPayments);
router.get('/:id', requirePermissions('finance:payments:read'), validate({ params: uuidParamSchema }), ctrl.getPaymentById);
router.post('/', requirePermissions('finance:payments:write'), validate({ body: createPaymentSchema }), ctrl.recordPayment);
router.post('/:id/confirm', requirePermissions('finance:payments:write'), validate({ params: uuidParamSchema, body: confirmPaymentSchema }), ctrl.confirmPayment);
router.post('/:id/allocate', requirePermissions('finance:payments:write'), validate({ params: uuidParamSchema, body: allocatePaymentSchema }), ctrl.allocatePayment);
router.post('/:id/reverse', requirePermissions('finance:payments:reverse'), validate({ params: uuidParamSchema, body: reversePaymentSchema }), ctrl.reversePayment);

export default router;
