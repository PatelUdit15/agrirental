import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { dateRangeQuerySchema } from '../../shared/validators.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import { REPORT_TYPES, generateReport, exportReportCsv } from './reports.service.js';

const router = Router();
const reportsLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'TOO_MANY_REQUESTS',
    message: 'Too many report requests. Please try again shortly.',
  },
});

router.use(authenticate);
router.use(reportsLimiter);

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
  validate({ query: dateRangeQuerySchema }),
  asyncHandler(async (req, res) => {
    const { filename, csv } = await exportReportCsv(req.params.type, req.query);
    await recordAuditLog({
      req,
      module: 'reports',
      action: 'REPORT_EXPORTED',
      entityType: 'Report',
      entityId: req.params.type,
      afterData: { filename, period: req.query.period || 'season', startDate: req.query.startDate || null, endDate: req.query.endDate || null },
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.status(200).send(`\uFEFF${csv}`);
  })
);

router.get(
  '/:type',
  requirePermissions('reports:read'),
  validate({ query: dateRangeQuerySchema }),
  asyncHandler(async (req, res) => {
    const report = await generateReport(req.params.type, req.query);
    return sendSuccess(res, report, 'Report generated');
  })
);

export default router;
