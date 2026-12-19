import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import { uuidParamSchema } from '../../../shared/validators.js';
import { uploadSingleDocument } from '../../../middleware/upload.js';
import { sendSuccess } from '../../../shared/apiResponse.js';
import { Errors } from '../../../shared/AppError.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import * as svc from './subsidies.service.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermissions('finance:subsidies:read'),
  validate({ query: svc.listSubsidiesQuerySchema }),
  asyncHandler(async (req, res) => {
    const result = await svc.listSubsidyClaims(req.query);
    return sendSuccess(res, result, 'Subsidy claims loaded');
  })
);

router.post(
  '/',
  requirePermissions('finance:subsidies:write'),
  validate({ body: svc.createSubsidySchema }),
  asyncHandler(async (req, res) => {
    const claim = await svc.createSubsidyClaim({ data: req.body, req });
    return sendSuccess(res, claim, 'Subsidy claim created (expected subsidy excluded from collected funds)', 201);
  })
);

router.patch(
  '/:id/status',
  requirePermissions('finance:subsidies:write'),
  validate({ params: uuidParamSchema, body: svc.updateSubsidyStatusSchema }),
  asyncHandler(async (req, res) => {
    const claim = await svc.updateSubsidyStatus({ id: req.params.id, data: req.body, req });
    return sendSuccess(res, claim, 'Subsidy claim status updated');
  })
);

router.post(
  '/:id/documents',
  requirePermissions('finance:subsidies:write'),
  validate({ params: uuidParamSchema }),
  (req, res, next) =>
    uploadSingleDocument(req, res, (err) => (err ? next(err) : next())),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw Errors.badRequest('Supporting document file is required', 'FILE_REQUIRED');
    }
    const updated = await svc.attachSupportingDocument({ id: req.params.id, file: req.file, req });
    return sendSuccess(res, updated, 'Supporting document attached');
  })
);

export default router;
