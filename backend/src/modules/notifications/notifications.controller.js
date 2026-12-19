import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import * as svc from './notifications.service.js';

export const getNotifications = asyncHandler(async (req, res) => {
  const result = await svc.listNotifications(req.query);
  return sendSuccess(res, result, 'Notifications fetched');
});

export const getTemplates = asyncHandler(async (req, res) => {
  const items = await svc.listTemplates(req.query);
  return sendSuccess(res, { items }, 'Notification templates fetched');
});

export const saveTemplate = asyncHandler(async (req, res) => {
  const tpl = await svc.upsertTemplate({ data: req.body, req });
  return sendSuccess(res, tpl, 'Notification template saved', 201);
});

export const triggerNotification = asyncHandler(async (req, res) => {
  const ntf = await svc.sendNotification({ data: req.body, req });
  const note =
    ntf.status === 'FAILED'
      ? 'Notification dispatch failed (recorded as FAILED for retry)'
      : ntf.status === 'SIMULATED'
      ? 'Notification recorded via SIMULATED adapter (no live SMS/WhatsApp provider configured)'
      : 'Notification sent successfully';
  return sendSuccess(res, ntf, note, 201);
});

export const markRead = asyncHandler(async (req, res) => {
  const ntf = await svc.markNotificationRead(req.params.id);
  return sendSuccess(res, ntf, 'Notification marked as read');
});

export const markAllRead = asyncHandler(async (_req, res) => {
  const result = await svc.markAllNotificationsRead();
  return sendSuccess(res, result, 'All notifications marked as read');
});

export const retry = asyncHandler(async (req, res) => {
  const ntf = await svc.retryNotification(req.params.id);
  return sendSuccess(res, ntf, `Notification retried (status: ${ntf.status})`);
});
