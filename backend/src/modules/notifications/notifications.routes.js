import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { uuidParamSchema } from '../../shared/validators.js';
import * as ctrl from './notifications.controller.js';
import {
  createTemplateSchema,
  sendNotificationSchema,
  listNotificationsQuerySchema,
  listTemplatesQuerySchema,
} from './notifications.validation.js';

const router = Router();
router.use(authenticate);

router.get('/', requirePermissions('notifications:read'), validate({ query: listNotificationsQuerySchema }), ctrl.getNotifications);
router.get('/templates', requirePermissions('notifications:read'), validate({ query: listTemplatesQuerySchema }), ctrl.getTemplates);
router.post('/templates', requirePermissions('notifications:templates:write'), validate({ body: createTemplateSchema }), ctrl.saveTemplate);
router.post('/send', requirePermissions('notifications:send'), validate({ body: sendNotificationSchema }), ctrl.triggerNotification);
router.post('/read-all', requirePermissions('notifications:read'), ctrl.markAllRead);
router.patch('/:id/read', requirePermissions('notifications:read'), validate({ params: uuidParamSchema }), ctrl.markRead);
router.post('/:id/retry', requirePermissions('notifications:send'), validate({ params: uuidParamSchema }), ctrl.retry);

export default router;
