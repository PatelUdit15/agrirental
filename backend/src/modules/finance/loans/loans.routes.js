import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import { loanInstallmentParamsSchema } from '../../../shared/validators.js';
import { sendSuccess } from '../../../shared/apiResponse.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import * as svc from './loans.service.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermissions('finance:loans:read'),
  asyncHandler(async (_req, res) => {
    const items = await svc.listLoans();
    return sendSuccess(res, { items }, 'Loans loaded');
  })
);

router.post(
  '/',
  requirePermissions('finance:loans:write'),
  validate({ body: svc.createLoanSchema }),
  asyncHandler(async (req, res) => {
    const loan = await svc.createLoan({ data: req.body, req });
    return sendSuccess(res, loan, 'Loan created with EMI amortization schedule', 201);
  })
);

router.post(
  '/:loanId/installments/:installmentId/pay',
  requirePermissions('finance:loans:write'),
  validate({ params: loanInstallmentParamsSchema, body: svc.payEmiSchema }),
  asyncHandler(async (req, res) => {
    const result = await svc.payEmiInstallment({
      loanId: req.params.loanId,
      installmentId: req.params.installmentId,
      data: req.body,
      req,
    });
    return sendSuccess(res, result, 'EMI paid (interest expensed, principal reduced loan liability)');
  })
);

export default router;
