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
  channel: z.enum(['SMS', 'WHATSAPP', 'EMAIL', 'IN_APP']).default('WHATSAPP'),
  language: z.enum(['hi', 'en']).default('hi'),
  recipientType: z.enum(['FARMER', 'OPERATOR', 'MECHANIC', 'STAFF', 'GROUP']).default('FARMER'),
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
