import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requirePermissions } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { uuidParamSchema } from '../../shared/validators.js';
import * as ctrl from './admin.controller.js';
import {
  createUserSchema,
  updateUserSchema,
  toggleStatusSchema,
  resetPasswordSchema,
  updateRolePermissionsSchema,
  updateSettingSchema,
  listAuditLogsQuerySchema,
} from './admin.validation.js';

const router = Router();
router.use(authenticate);

// Staff user management
router.get('/users', requirePermissions('admin:users:read'), ctrl.getUsers);
router.post('/users', requirePermissions('admin:users:write'), validate({ body: createUserSchema }), ctrl.createUser);
router.patch('/users/:id', requirePermissions('admin:users:write'), validate({ params: uuidParamSchema, body: updateUserSchema }), ctrl.updateUser);
router.patch('/users/:id/status', requirePermissions('admin:users:write'), validate({ params: uuidParamSchema, body: toggleStatusSchema }), ctrl.toggleUserStatus);
router.post('/users/:id/reset-password', requirePermissions('admin:users:write'), validate({ params: uuidParamSchema, body: resetPasswordSchema }), ctrl.resetUserPassword);
router.post('/users/:id/revoke-sessions', requirePermissions('admin:users:write'), validate({ params: uuidParamSchema }), ctrl.revokeSessions);
router.get('/users/:id/activity', requirePermissions('admin:users:read'), validate({ params: uuidParamSchema }), ctrl.getUserActivity);

// Roles & Permissions
router.get('/roles', requirePermissions('admin:roles:read'), ctrl.getRoles);
router.put('/roles/:id/permissions', requirePermissions('admin:roles:write'), validate({ params: uuidParamSchema, body: updateRolePermissionsSchema }), ctrl.updateRolePermissions);

// System Settings
router.get('/settings', requirePermissions('admin:settings:read'), ctrl.getSettings);
router.put('/settings/:key', requirePermissions('admin:settings:write'), validate({ body: updateSettingSchema }), ctrl.updateSetting);

// Audit Logs
router.get('/audit-logs', requirePermissions('admin:audit:read'), validate({ query: listAuditLogsQuerySchema }), ctrl.getAuditLogs);

export default router;
