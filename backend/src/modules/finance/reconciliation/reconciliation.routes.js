import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { sendSuccess } from '../../../shared/apiResponse.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import { getReconciliationReport } from './reconciliation.service.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermissions('finance:dashboard:read'),
  asyncHandler(async (_req, res) => {
    const data = await getReconciliationReport();
    return sendSuccess(res, data, 'Financial reconciliation report generated');
  })
);

export default router;
