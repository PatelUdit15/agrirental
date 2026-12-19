import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../../middleware/auth.js';
import { requirePermissions } from '../../../middleware/rbac.js';
import { validate } from '../../../middleware/validate.js';
import { sendSuccess } from '../../../shared/apiResponse.js';
import { asyncHandler } from '../../../shared/codeGen.js';
import * as svc from './khata.service.js';

const router = Router();
router.use(authenticate);

const reminderSchema = z.object({
  phone: z.string().trim().max(25).optional().nullable(),
  channel: z.enum(['WHATSAPP', 'SMS']).optional().default('WHATSAPP'),
  language: z.enum(['hi', 'en']).optional().default('hi'),
});

const listKhataQuerySchema = z
  .object({
    onlyOutstanding: z.enum(['true', 'false']).optional(),
    onlyOverdue: z.enum(['true', 'false']).optional(),
  })
  .passthrough();

router.get(
  '/khata',
  requirePermissions('finance:khata:read'),
  validate({ query: listKhataQuerySchema }),
  asyncHandler(async (req, res) => {
    const data = await svc.listFarmerKhata(req.query);
    return sendSuccess(res, data, 'Digital Khata summary loaded');
  })
);

router.get(
  '/khata/:farmerId',
  requirePermissions('finance:khata:read'),
  asyncHandler(async (req, res) => {
    const data = await svc.getFarmerLedger(req.params.farmerId);
    return sendSuccess(res, data, 'Farmer ledger loaded');
  })
);

router.post(
  '/khata/:farmerId/remind',
  requirePermissions('finance:khata:read', 'notifications:send'),
  validate({ body: reminderSchema }),
  asyncHandler(async (req, res) => {
    const ntf = await svc.sendPaymentReminder({
      farmerId: req.params.farmerId,
      phone: req.body.phone,
      channel: req.body.channel,
      language: req.body.language,
      req,
    });
    return sendSuccess(
      res,
      ntf,
      ntf.status === 'SIMULATED'
        ? 'Hindi payment reminder queued via SIMULATED adapter'
        : 'Payment reminder sent',
      201
    );
  })
);

router.get(
  '/receivables',
  requirePermissions('finance:khata:read'),
  asyncHandler(async (_req, res) => {
    const data = await svc.getReceivablesByVillage();
    return sendSuccess(res, data, 'Village-wise receivables loaded');
  })
);

router.post(
  '/khata/reminders/run-scheduled',
  requirePermissions('finance:khata:read', 'notifications:send'),
  asyncHandler(async (req, res) => {
    const result = await svc.runScheduledPaymentReminders({ req });
    return sendSuccess(res, result, `Scheduled payment reminders processed (${result.sentCount} sent, ${result.skippedCount} skipped)`);
  })
);

export default router;
