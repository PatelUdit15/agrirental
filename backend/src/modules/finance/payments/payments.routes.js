import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import * as ctrl from './payments.controller.js';
import { createPaymentSchema, allocatePaymentSchema, reversePaymentSchema } from './payments.validation.js';

const router = Router();
router.use(authenticate);

router.get('/', requirePermissions('finance:payments:read'), ctrl.listPayments);
router.get('/:id', requirePermissions('finance:payments:read'), ctrl.getPaymentById);
router.post('/', requirePermissions('finance:payments:write'), validate({ body: createPaymentSchema }), ctrl.recordPayment);
router.post('/:id/allocate', requirePermissions('finance:payments:write'), validate({ body: allocatePaymentSchema }), ctrl.allocatePayment);
router.post('/:id/reverse', requirePermissions('finance:payments:reverse'), validate({ body: reversePaymentSchema }), ctrl.reversePayment);

export default router;
