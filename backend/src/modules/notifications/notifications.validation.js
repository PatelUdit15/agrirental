import { z } from 'zod';

export const createTemplateSchema = z.object({
  code: z.string().trim().min(3).max(80).regex(/^[A-Z0-9_]+$/),
  eventType: z.string().trim().min(2).max(80),
  channel: z.enum(['SMS', 'WHATSAPP', 'EMAIL', 'IN_APP']),
  language: z.enum(['hi', 'en']).default('hi'),
  subject: z.string().trim().max(150).optional().nullable(),
  bodyTemplate: z.string().trim().min(5).max(2000),
  isActive: z.boolean().optional().default(true),
});

export const sendNotificationSchema = z.object({
  templateCode: z.string().trim().optional(),
  eventType: z.string().trim().min(2).max(80),
  channel: z.enum(['SMS', 'WHATSAPP', 'EMAIL', 'IN_APP']).optional(),
  language: z.enum(['hi', 'en']).default('hi'),
  recipientType: z.enum(['FARMER', 'OPERATOR', 'MECHANIC', 'STAFF', 'GROUP', 'SUPER_ADMIN', 'ACCOUNTANT', 'BOOKING_MANAGER', 'FLEET_MANAGER', 'INVENTORY_MANAGER']).default('FARMER'),
  recipientId: z.string().trim().optional().nullable(),
  recipientName: z.string().trim().min(1).max(120),
  recipientAddress: z.string().trim().max(150).optional().nullable(),
  subject: z.string().trim().max(150).optional().nullable(),
  message: z.string().trim().max(2000).optional(),
  variables: z.record(z.any()).optional().default({}),
  triggerModule: z.string().trim().max(60).optional().default('MANUAL'),
  sourceEntityType: z.string().trim().max(60).optional().nullable(),
  sourceEntityId: z.string().trim().max(100).optional().nullable(),
  dedupeKey: z.string().trim().max(160).optional().nullable(),
  simulateFailure: z.boolean().optional().default(false),
});

export const listNotificationsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  status: z.enum(['QUEUED', 'SIMULATED', 'SENT', 'DELIVERED', 'FAILED']).optional(),
  channel: z.enum(['SMS', 'WHATSAPP', 'EMAIL', 'IN_APP']).optional(),
  eventType: z.string().trim().max(80).optional(),
  recipientType: z.string().trim().max(60).optional(),
  language: z.enum(['hi', 'en']).optional(),
  search: z.string().trim().max(150).optional(),
});

export const listTemplatesQuerySchema = z.object({
  eventType: z.string().trim().max(80).optional(),
  channel: z.enum(['SMS', 'WHATSAPP', 'EMAIL', 'IN_APP']).optional(),
  language: z.enum(['hi', 'en']).optional(),
});
