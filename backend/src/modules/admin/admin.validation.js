import { z } from 'zod';
import { ALL_ROLE_CODES } from '../../config/constants.js';
import { isValidDateString } from '../../shared/validators.js';

export const createUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  phone: z.string().trim().max(20).optional().nullable(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Password needs an uppercase letter')
    .regex(/[a-z]/, 'Password needs a lowercase letter')
    .regex(/[0-9]/, 'Password needs a digit'),
  roleCode: z.enum(ALL_ROLE_CODES),
  employeeCode: z.string().trim().min(3).max(40).optional(),
  isActive: z.boolean().optional().default(true),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(20).optional().nullable(),
  roleCode: z.enum(ALL_ROLE_CODES).optional(),
  isActive: z.boolean().optional(),
});

export const toggleStatusSchema = z.object({
  isActive: z.boolean(),
});

export const resetPasswordSchema = z.object({
  newPassword: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .regex(/[A-Z]/, 'Password needs an uppercase letter')
    .regex(/[a-z]/, 'Password needs a lowercase letter')
    .regex(/[0-9]/, 'Password needs a digit'),
  mustChangePassword: z.boolean().optional().default(true),
});

export const updateRolePermissionsSchema = z.object({
  permissionCodes: z.array(z.string().min(1)).max(200),
});

export const updateSettingSchema = z.object({
  value: z.record(z.any()).or(z.array(z.any())).or(z.string()).or(z.number()).or(z.boolean()),
  description: z.string().trim().max(500).optional(),
});

export const listAuditLogsQuerySchema = z.object({
  page: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().positive().max(100).optional(),
  action: z.string().trim().max(120).optional(),
  entityType: z.string().trim().max(120).optional(),
  actorEmail: z.string().trim().max(150).optional(),
  actorRole: z.string().trim().max(60).optional(),
  module: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(120).optional(),
  search: z.string().trim().max(150).optional(),
  startDate: z
    .string()
    .trim()
    .refine(isValidDateString, { message: 'Invalid startDate filter' })
    .optional(),
  endDate: z
    .string()
    .trim()
    .refine(isValidDateString, { message: 'Invalid endDate filter' })
    .optional(),
});
