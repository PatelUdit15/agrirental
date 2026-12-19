import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { uuidParamSchema } from '../../shared/validators.js';
import * as ctrl from './pricing.controller.js';
import {
  createRentalServiceSchema,
  updateRentalServiceRateSchema,
  createGroupRateSchema,
  updateGroupRateSchema,
} from './pricing.validation.js';

const router = Router();
router.use(authenticate);

// Rental services & effective-dated history (reuses live `rental_services` + `rental_rate_history`)
router.get('/services', requirePermissions('admin:settings:read'), ctrl.getRentalServices);
router.post('/services', requirePermissions('admin:settings:write'), validate({ body: createRentalServiceSchema }), ctrl.createRentalService);
router.put('/services/:id', requirePermissions('admin:settings:write'), validate({ params: uuidParamSchema, body: updateRentalServiceRateSchema }), ctrl.updateRentalServiceRate);

// Farmer group negotiated pricing (reuses live `group_rates` + `farmer_groups`)
router.get('/groups', requirePermissions('admin:settings:read'), ctrl.getGroupPricing);
router.post('/groups', requirePermissions('admin:settings:write'), validate({ body: createGroupRateSchema }), ctrl.createGroupRate);
router.patch('/groups/:id', requirePermissions('admin:settings:write'), validate({ params: uuidParamSchema, body: updateGroupRateSchema }), ctrl.updateGroupRate);

// Stable integration contract documentation endpoint
router.get('/contracts', requirePermissions('admin:settings:read'), ctrl.getContracts);

export default router;
