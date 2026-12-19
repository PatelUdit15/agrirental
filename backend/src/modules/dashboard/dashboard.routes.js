import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions } from '../../middleware/rbac.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import { getOwnerDashboard } from './dashboard.service.js';

const router = Router();
router.use(authenticate);

router.get(
  '/owner',
  requirePermissions('admin:dashboard:read'),
  asyncHandler(async (req, res) => {
    const data = await getOwnerDashboard(req.query);
    return sendSuccess(res, data, 'Owner dashboard loaded');
  })
);

router.get(
  '/finance',
  requirePermissions('finance:dashboard:read'),
  asyncHandler(async (req, res) => {
    const data = await getOwnerDashboard(req.query);
    return sendSuccess(res, data, 'Finance dashboard loaded');
  })
);

export default router;
