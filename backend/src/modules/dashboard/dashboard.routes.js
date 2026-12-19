import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions } from '../../middleware/rbac.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import { getOwnerDashboard } from './dashboard.service.js';
import {
  getAccountantDashboard,
  getSeasonalComparison,
  getEquipmentPerformance,
  getOwnerSummary,
} from './analytics.service.js';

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

router.get(
  '/accountant',
  requirePermissions('finance:dashboard:read'),
  asyncHandler(async (_req, res) => {
    const data = await getAccountantDashboard();
    return sendSuccess(res, data, 'Accountant dashboard loaded');
  })
);

router.get(
  '/seasonal-comparison',
  requirePermissions('reports:read'),
  asyncHandler(async (_req, res) => {
    const data = await getSeasonalComparison();
    return sendSuccess(res, data, 'Soybean vs Wheat seasonal comparison loaded');
  })
);

router.get(
  '/equipment-performance',
  requirePermissions('reports:read'),
  asyncHandler(async (req, res) => {
    const data = await getEquipmentPerformance(req.query);
    return sendSuccess(res, data, 'Equipment performance report loaded');
  })
);

router.get(
  '/owner-summary',
  requirePermissions('admin:dashboard:read'),
  asyncHandler(async (req, res) => {
    const data = await getOwnerSummary(req.query);
    return sendSuccess(res, data, 'Owner business summary loaded');
  })
);

export default router;
