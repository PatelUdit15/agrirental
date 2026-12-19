import { Router } from 'express';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import { loanInstallmentParamsSchema, uuidParamSchema } from '../../../shared/validators.js';
import { sendSuccess } from '../../../shared/apiResponse.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import * as svc from './loans.service.js';

const router = Router();
router.use(authenticate);

router.get(
  '/',
  requirePermissions('finance:loans:read'),
  validate({ query: svc.listLoansQuerySchema }),
  asyncHandler(async (req, res) => {
    const items = await svc.listLoans(req.query);
    return sendSuccess(res, { items }, 'Loans loaded');
  })
);

router.get(
  '/emis/schedule',
  requirePermissions('finance:loans:read'),
  asyncHandler(async (_req, res) => {
    const loans = await svc.listLoans();
    const emis = loans.flatMap((loan) =>
      (loan.installments || []).map((inst) => ({
        ...inst,
        loanNumber: loan.loanNumber,
        lenderName: loan.lenderName,
        equipmentNameSnapshot: loan.equipmentNameSnapshot,
        equipmentCodeSnapshot: loan.equipmentCodeSnapshot,
      }))
    );
    emis.sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
    return sendSuccess(res, { items: emis }, 'All EMI installments loaded');
  })
);

router.get(
  '/:id',
  requirePermissions('finance:loans:read'),
  validate({ params: uuidParamSchema }),
  asyncHandler(async (req, res) => {
    const found = await svc.getLoanById(req.params.id);
    return sendSuccess(res, found, 'Loan loaded');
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
