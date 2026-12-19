import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import * as adminService from './admin.service.js';

export const getUsers = asyncHandler(async (req, res) => {
  const result = await adminService.listUsers(req.query);
  return sendSuccess(res, result, 'Staff users fetched');
});

export const createUser = asyncHandler(async (req, res) => {
  const user = await adminService.createUser({ data: req.body, req });
  return sendSuccess(res, user, 'Staff account created successfully', 201);
});

export const updateUser = asyncHandler(async (req, res) => {
  const user = await adminService.updateUser({ id: req.params.id, data: req.body, req });
  return sendSuccess(res, user, 'Staff account updated successfully');
});

export const toggleUserStatus = asyncHandler(async (req, res) => {
  const user = await adminService.updateUser({
    id: req.params.id,
    data: { isActive: req.body.isActive },
    req,
  });
  return sendSuccess(res, user, req.body.isActive ? 'User activated' : 'User deactivated');
});

export const resetUserPassword = asyncHandler(async (req, res) => {
  const result = await adminService.resetUserPassword({
    id: req.params.id,
    newPassword: req.body.newPassword,
    mustChangePassword: req.body.mustChangePassword,
    req,
  });
  return sendSuccess(res, result, 'Password reset successfully');
});

export const getRoles = asyncHandler(async (_req, res) => {
  const result = await adminService.listRolesWithPermissions();
  return sendSuccess(res, result, 'Roles and permissions fetched');
});

export const updateRolePermissions = asyncHandler(async (req, res) => {
  const result = await adminService.updateRolePermissions({
    roleId: req.params.id,
    permissionCodes: req.body.permissionCodes,
    req,
  });
  return sendSuccess(res, result, 'Role permissions updated');
});

export const getSettings = asyncHandler(async (_req, res) => {
  const items = await adminService.listSettings();
  return sendSuccess(res, { items }, 'System settings fetched');
});

export const updateSetting = asyncHandler(async (req, res) => {
  const updated = await adminService.updateSetting({
    key: req.params.key,
    value: req.body.value,
    description: req.body.description,
    req,
  });
  return sendSuccess(res, updated, 'Setting updated successfully');
});

export const getAuditLogs = asyncHandler(async (req, res) => {
  const result = await adminService.listAuditLogs(req.query);
  return sendSuccess(res, result, 'Audit logs fetched');
});

export const revokeSessions = asyncHandler(async (req, res) => {
  const result = await adminService.revokeUserSessions({ id: req.params.id, req });
  return sendSuccess(res, result, 'Active user sessions revoked');
});

export const getUserActivity = asyncHandler(async (req, res) => {
  const result = await adminService.getUserActivity(req.params.id);
  return sendSuccess(res, result, 'User activity history loaded');
});
