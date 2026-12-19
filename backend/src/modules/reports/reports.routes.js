import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions } from '../../middleware/rbac.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import { REPORT_TYPES, generateReport, exportReportCsv } from './reports.service.js';

const router = Router();
router.use(authenticate);

router.get(
  '/types',
  requirePermissions('reports:read'),
  asyncHandler(async (_req, res) => {
    return sendSuccess(res, { types: REPORT_TYPES }, 'Available report types');
  })
);

router.get(
  '/:type/export',
  requirePermissions('reports:export'),
  asyncHandler(async (req, res) => {
    const { filename, csv } = await exportReportCsv(req.params.type, req.query);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(`\uFEFF${csv}`);
  })
);

router.get(
  '/:type',
  requirePermissions('reports:read'),
  asyncHandler(async (req, res) => {
    const report = await generateReport(req.params.type, req.query);
    return sendSuccess(res, report, 'Report generated');
  })
);

export default router;
