import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import { uuidParamSchema } from '../../../shared/validators.js';
import * as ctrl from './invoices.controller.js';
import {
  createInvoiceSchema,
  createAdjustmentSchema,
  cancelInvoiceSchema,
  listInvoicesQuerySchema,
} from './invoices.validation.js';

const router = Router();
router.use(authenticate);

router.get('/', requirePermissions('finance:invoices:read'), validate({ query: listInvoicesQuerySchema }), ctrl.listInvoices);
router.get('/:id', requirePermissions('finance:invoices:read'), validate({ params: uuidParamSchema }), ctrl.getInvoiceById);
router.post('/', requirePermissions('finance:invoices:write'), validate({ body: createInvoiceSchema }), ctrl.createInvoice);
router.post('/from-job', requirePermissions('finance:invoices:write'), validate({ body: createInvoiceSchema }), ctrl.createInvoice);
router.post('/:id/adjustments', requirePermissions('finance:invoices:write'), validate({ params: uuidParamSchema, body: createAdjustmentSchema }), ctrl.adjustInvoice);
router.post('/:id/cancel', requirePermissions('finance:invoices:write'), validate({ params: uuidParamSchema, body: cancelInvoiceSchema }), ctrl.cancelInvoice);

export default router;
