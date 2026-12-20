import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { prisma } from './config/db.js';
import { ROLES } from './config/constants.js';
import { sendSuccess } from './shared/apiResponse.js';
import { Errors } from './shared/AppError.js';
import { authenticate } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { getUpstreamIntegrationStatus } from './modules/integrations/upstreamAdapter.js';

import authRoutes from './modules/auth/auth.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';
import masterDataRoutes from './modules/master-data/masterData.routes.js';
import pricingRoutes from './modules/pricing/pricing.routes.js';
import notificationsRoutes from './modules/notifications/notifications.routes.js';
import invoicesRoutes from './modules/finance/invoices/invoices.routes.js';
import paymentsRoutes from './modules/finance/payments/payments.routes.js';
import khataRoutes from './modules/finance/khata/khata.routes.js';
import expensesRoutes from './modules/finance/expenses/expenses.routes.js';
import payrollRoutes from './modules/finance/payroll/payroll.routes.js';
import loansRoutes from './modules/finance/loans/loans.routes.js';
import subsidiesRoutes from './modules/finance/subsidies/subsidies.routes.js';
import depositsRoutes from './modules/finance/deposits/deposits.routes.js';
import reconciliationRoutes from './modules/finance/reconciliation/reconciliation.routes.js';
import integrationsRoutes from './modules/integrations/integrations.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import reportsRoutes from './modules/reports/reports.routes.js';
import operatorRoutes from './modules/operator/operator.routes.js';
import inventoryMaintenanceRoutes from './modules/inventory-maintenance/routes.js';
import whatsappRoutes from './modules/whatsapp-bot/whatsapp.routes.js';
import whatsappInboxRoutes from './modules/whatsapp-bot/whatsapp.inbox.routes.js';
import { exotelWebhookRouter, telephonyApiRouter } from './modules/telephony/exotel.routes.js';
import { twilioWhatsappRouter } from './modules/telephony/twilioWhatsapp.routes.js';
import { twilioVoiceRouter } from './modules/telephony/twilioVoice.routes.js';
import { twilioVoiceIvrRouter } from './modules/telephony/twilioVoiceIvr.routes.js';
import { twilioSmsWebhookRouter } from './modules/telephony/twilioSms.routes.js';
import bookingRoutes from './modules/booking/booking.routes.js';
import omnichannelBookingRoutes from './modules/omnichannel-booking/omnichannel.routes.js';
import farmerRoutes from './modules/farmer/farmer.routes.js';
import fleetRoutes from './modules/fleet/fleet.routes.js';

const REQUEST_ID_RE = /^[\x21-\x7E]{1,120}$/;
const UPLOAD_ROOT = path.resolve(env.UPLOAD_DIR);

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || env.corsOrigins.includes(origin) || !env.isProd) {
          return callback(null, true);
        }
        return callback(Errors.forbidden('Origin not allowed by CORS', 'CORS_ORIGIN_FORBIDDEN'));
      },
      credentials: true,
    })
  );
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        if (req.originalUrl?.startsWith('/api/v1/webhooks/whatsapp')) {
          req.rawBody = buf;
        }
      },
    })
  );
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());
  // Attach sanitized unique request reference for audit trail traceability
  app.use((req, res, next) => {
    const rawHeader = req.headers['x-request-id'];
    const candidate = typeof rawHeader === 'string' ? rawHeader.trim() : '';
    req.requestId = REQUEST_ID_RE.test(candidate) ? candidate : crypto.randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    next();
  });

  // Health & integration status (hides internal table lists from unauthenticated callers)
  app.get('/api/v1/health', async (_req, res) => {
    let dbOk = false;
    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch {
      dbOk = false;
    }
    const rawIntegrations = dbOk ? await getUpstreamIntegrationStatus() : {};
    const integrations = Object.fromEntries(
      Object.entries(rawIntegrations).map(([group, info]) => [group, Boolean(info?.connected)])
    );
    return sendSuccess(
      res,
      {
        status: dbOk ? 'ok' : 'degraded',
        service: 'dharti-erp-admin-finance',
        database: dbOk ? 'connected' : 'disconnected',
        timezone: env.TIMEZONE,
        timestampUtc: new Date().toISOString(),
        integrations,
      },
      'Health check completed',
      dbOk ? 200 : 503
    );
  });

  // Authenticated download route for uploaded expense/inventory/subsidy documents
  app.get('/uploads/:filename', authenticate, (req, res, next) => {
    const allowedRoles = new Set([ROLES.SUPER_ADMIN, ROLES.FLEET_MANAGER, ROLES.MECHANIC]);
    const hasAccess =
      allowedRoles.has(req.user.role) ||
      req.user.permissions.includes('finance:expenses:read') ||
      req.user.permissions.includes('finance:subsidies:read');

    const rawName = String(req.params.filename || '');
    const safeName = path.basename(rawName);
    if (!safeName || safeName !== rawName || safeName.includes('\0') || safeName.startsWith('.')) {
      return next(Errors.badRequest('Invalid file name', 'INVALID_FILE_NAME'));
    }

    if (!hasAccess && req.user.role === ROLES.FARMER && req.user.farmerId) {
      prisma.jobPhoto
        .findFirst({
          where: {
            fileUrl: `/uploads/${safeName}`,
            job: { farmerId: req.user.farmerId },
          },
          select: { id: true },
        })
        .then((photo) => {
          if (!photo) {
            return next(Errors.forbidden('Insufficient permissions to access uploaded files', 'PERMISSION_DENIED'));
          }
          const resolvedPath = path.resolve(UPLOAD_ROOT, safeName);
          if (!resolvedPath.startsWith(UPLOAD_ROOT + path.sep) || !fs.existsSync(resolvedPath)) {
            return next(Errors.notFound('Uploaded file not found', 'FILE_NOT_FOUND'));
          }
          res.setHeader('X-Content-Type-Options', 'nosniff');
          return res.sendFile(resolvedPath);
        })
        .catch(next);
      return;
    }

    if (!hasAccess) {
      return next(Errors.forbidden('Insufficient permissions to access uploaded files', 'PERMISSION_DENIED'));
    }

    const resolvedPath = path.resolve(UPLOAD_ROOT, safeName);
    if (!resolvedPath.startsWith(UPLOAD_ROOT + path.sep)) {
      return next(Errors.badRequest('Invalid file path', 'INVALID_FILE_PATH'));
    }
    if (!fs.existsSync(resolvedPath)) {
      return next(Errors.notFound('Uploaded file not found', 'FILE_NOT_FOUND'));
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName.replace(/"/g, '')}"`);
    return res.sendFile(resolvedPath);
  });

  // Module routes (Daksh scope)
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/admin', adminRoutes);
  app.use('/api/v1/admin/master-data', masterDataRoutes);
  app.use('/api/v1/admin/pricing', pricingRoutes);
  app.use('/api/v1/notifications', notificationsRoutes);
  app.use('/api/v1/dashboard', dashboardRoutes);
  app.use('/api/v1/reports', reportsRoutes);
  app.use('/api/v1/finance/invoices', invoicesRoutes);
  app.use('/api/v1/finance/payments', paymentsRoutes);
  app.use('/api/v1/finance', khataRoutes);
  app.use('/api/v1/finance/expenses', expensesRoutes);
  app.use('/api/v1/finance/payroll', payrollRoutes);
  app.use('/api/v1/finance/loans', loansRoutes);
  app.use('/api/v1/finance/subsidies', subsidiesRoutes);
  app.use('/api/v1/finance/deposits', depositsRoutes);
  app.use('/api/v1/finance/reconciliation', reconciliationRoutes);
  app.use('/api/v1/integrations', integrationsRoutes);

  // Omnichannel Farmer Onboarding & Booking System
  app.use('/api/v1/omnichannel', omnichannelBookingRoutes);

  // Fleet Manager intelligent scheduling routes
  app.use('/api/v1/fleet', fleetRoutes);

  // Farmer self-service portal routes
  app.use('/api/v1/farmer', farmerRoutes);

  // Operator portal routes (Ritesh scope)
  app.use('/api/v1/operator', operatorRoutes);

  // Public Exotel telephony webhooks (Passthru GET/POST + webhook auth)
  app.use('/api/webhooks/exotel', exotelWebhookRouter);

  // Public Twilio WhatsApp Phase 0, Voice Phase 0, Voice IVR & SMS status webhooks
  app.use('/api/webhooks/twilio', twilioWhatsappRouter);
  app.use('/api/webhooks/twilio', twilioVoiceRouter);
  app.use('/api/webhooks/twilio', twilioVoiceIvrRouter);
  app.use('/api/webhooks/twilio', twilioSmsWebhookRouter);

  // Protected Booking Manager telephony inbox & callback APIs
  app.use('/api/v1/telephony', telephonyApiRouter);

  // WhatsApp Booking Inbox API (lists PENDING WhatsApp bookings + manual confirm/reject)
  app.use('/api/v1/booking/whatsapp-inbox', whatsappInboxRoutes);

  // Booking Manager & Agricultural Operations Command Center
  app.use('/api/v1/booking', bookingRoutes);

  // WhatsApp Cloud API / Baileys booking chatbot webhook (public + HMAC-verified, MUST be before Rohit's global-auth '/api/v1' router!)
  app.use('/api/v1/webhooks/whatsapp', whatsappRoutes);

  // Inventory & Maintenance routes (Rohit scope)
  app.use('/api/v1', inventoryMaintenanceRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
