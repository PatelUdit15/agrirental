import bcrypt from 'bcryptjs';
import { prisma } from '../../config/db.js';
import { Errors } from '../../shared/AppError.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { parsePagination, buildPaginationMeta } from '../../shared/apiResponse.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { ROLES } from '../../config/constants.js';
import { isValidDateString } from '../../shared/validators.js';
import { istDayBoundsUtc } from '../../shared/dates.js';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function parseStrictFiniteNumber(v, fieldName) {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) {
      throw Errors.unprocessable(`${fieldName} must be a finite number`, 'INVALID_SETTING_VALUE');
    }
    return v;
  }
  if (typeof v === 'string' && v.trim() !== '' && /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(v.trim())) {
    const n = Number(v.trim());
    if (Number.isFinite(n)) return n;
  }
  throw Errors.unprocessable(`${fieldName} must be a valid finite number`, 'INVALID_SETTING_VALUE');
}

function sanitizeUser(u) {
  return {
    id: u.id,
    employeeCode: u.employeeCode,
    name: u.name,
    email: u.email,
    phone: u.phone,
    isActive: u.isActive,
    mustChangePassword: u.mustChangePassword,
    lastLoginAt: u.lastLoginAt,
    roleId: u.roleId,
    role: u.role?.code,
    roleName: u.role?.name,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

export async function listUsers(query) {
  const { page, limit, skip } = parsePagination(query);
  const where = {};

  if (query.search) {
    where.OR = [
      { name: { contains: query.search, mode: 'insensitive' } },
      { email: { contains: query.search, mode: 'insensitive' } },
      { employeeCode: { contains: query.search, mode: 'insensitive' } },
      { phone: { contains: query.search, mode: 'insensitive' } },
    ];
  }
  if (query.role) {
    where.role = { code: query.role };
  }
  if (query.isActive === 'true') where.isActive = true;
  if (query.isActive === 'false') where.isActive = false;

  const sortField = ['createdAt', 'name', 'email', 'lastLoginAt'].includes(query.sortBy)
    ? query.sortBy
    : 'createdAt';
  const sortOrder = query.sortOrder === 'asc' ? 'asc' : 'desc';

  const [items, total] = await Promise.all([
    prisma.user.findMany({
      where,
      include: { role: true },
      orderBy: { [sortField]: sortOrder },
      skip,
      take: limit,
    }),
    prisma.user.count({ where }),
  ]);

  return {
    items: items.map(sanitizeUser),
    pagination: buildPaginationMeta(page, limit, total),
  };
}

export async function createUser({ data, req }) {
  if (data.roleCode === ROLES.SUPER_ADMIN && req.user.role !== ROLES.SUPER_ADMIN) {
    throw Errors.forbidden('Only SUPER_ADMIN can create another SUPER_ADMIN account', 'PRIVILEGE_ESCALATION_BLOCKED');
  }

  const email = data.email.toLowerCase().trim();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw Errors.conflict('A staff account with this email already exists', 'EMAIL_EXISTS');
  }

  const role = await prisma.role.findUnique({ where: { code: data.roleCode } });
  if (!role) {
    throw Errors.badRequest(`Role ${data.roleCode} not found`, 'ROLE_NOT_FOUND');
  }

  const passwordHash = await bcrypt.hash(data.password, 12);
  const employeeCode = data.employeeCode || generateBusinessCode('EMP');

  const user = await prisma.user.create({
    data: {
      employeeCode,
      name: data.name,
      email,
      phone: data.phone || null,
      passwordHash,
      roleId: role.id,
      isActive: data.isActive ?? true,
      mustChangePassword: true,
    },
    include: { role: true },
  });

  await recordAuditLog({
    req,
    action: 'USER_CREATED',
    entityType: 'User',
    entityId: user.id,
    afterData: sanitizeUser(user),
  });

  return sanitizeUser(user);
}

export async function updateUser({ id, data, req }) {
  const { existing, updated } = await prisma.$transaction(async (tx) => {
    const superAdminRole = await tx.role.findUnique({ where: { code: ROLES.SUPER_ADMIN } });
    // Serialize concurrent updates affecting active SUPER_ADMIN count
    if (superAdminRole) {
      await tx.$queryRaw`
        SELECT id FROM "users"
        WHERE "isActive" = true AND "roleId" = ${superAdminRole.id}::uuid
        FOR UPDATE
      `;
    }

    const current = await tx.user.findUnique({ where: { id }, include: { role: true } });
    if (!current) {
      throw Errors.notFound('User not found');
    }

    // Prevent non-SUPER_ADMIN holders of admin:users:write from touching or promoting to SUPER_ADMIN
    if (
      req.user.role !== ROLES.SUPER_ADMIN &&
      (current.role.code === ROLES.SUPER_ADMIN || data.roleCode === ROLES.SUPER_ADMIN)
    ) {
      throw Errors.forbidden(
        'Only SUPER_ADMIN can modify a SUPER_ADMIN account or assign the SUPER_ADMIN role',
        'PRIVILEGE_ESCALATION_BLOCKED'
      );
    }

    if (current.id === req.user.id && data.isActive === false) {
      throw Errors.badRequest('You cannot deactivate your own active account', 'SELF_DEACTIVATION_BLOCKED');
    }

    // Prevent accidental removal or deactivation of the final active SUPER_ADMIN (§7)
    if (
      current.role.code === ROLES.SUPER_ADMIN &&
      current.isActive &&
      (data.isActive === false || (data.roleCode && data.roleCode !== ROLES.SUPER_ADMIN))
    ) {
      const otherActiveAdmins = await tx.user.count({
        where: {
          id: { not: current.id },
          isActive: true,
          role: { code: ROLES.SUPER_ADMIN },
        },
      });
      if (otherActiveAdmins === 0) {
        throw Errors.conflict(
          'Cannot deactivate or demote the final active SUPER_ADMIN account',
          'LAST_SUPER_ADMIN_PROTECTED'
        );
      }
    }

    const updateData = {};
    if (data.name !== undefined) updateData.name = data.name;
    if (data.phone !== undefined) updateData.phone = data.phone;
    if (data.isActive !== undefined) updateData.isActive = data.isActive;
    if (data.roleCode !== undefined) {
      const role = await tx.role.findUnique({ where: { code: data.roleCode } });
      if (!role) throw Errors.badRequest(`Role ${data.roleCode} not found`);
      if (current.id === req.user.id && current.role.code === ROLES.SUPER_ADMIN && data.roleCode !== ROLES.SUPER_ADMIN) {
        throw Errors.badRequest('You cannot remove your own SUPER_ADMIN role', 'SELF_DEMOTION_BLOCKED');
      }
      updateData.roleId = role.id;
    }

    const next = await tx.user.update({
      where: { id },
      data: updateData,
      include: { role: true },
    });

    if (data.isActive === false) {
      await tx.refreshToken.updateMany({
        where: { userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    return { existing: current, updated: next };
  });

  await recordAuditLog({
    req,
    action: 'USER_UPDATED',
    entityType: 'User',
    entityId: id,
    beforeData: sanitizeUser(existing),
    afterData: sanitizeUser(updated),
  });

  return sanitizeUser(updated);
}

export async function resetUserPassword({ id, newPassword, mustChangePassword, req }) {
  const existing = await prisma.user.findUnique({ where: { id }, include: { role: true } });
  if (!existing) {
    throw Errors.notFound('User not found');
  }
  if (existing.role.code === ROLES.SUPER_ADMIN && req.user.role !== ROLES.SUPER_ADMIN) {
    throw Errors.forbidden('Only SUPER_ADMIN can reset a SUPER_ADMIN password', 'PRIVILEGE_ESCALATION_BLOCKED');
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  await prisma.$transaction([
    prisma.user.update({
      where: { id },
      data: { passwordHash, mustChangePassword: mustChangePassword ?? true },
    }),
    prisma.refreshToken.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);

  await recordAuditLog({
    req,
    action: 'USER_PASSWORD_RESET',
    entityType: 'User',
    entityId: id,
    afterData: { mustChangePassword: mustChangePassword ?? true },
  });

  return { id, passwordReset: true };
}

export async function listRolesWithPermissions() {
  const [roles, allPermissions] = await Promise.all([
    prisma.role.findMany({
      include: {
        permissions: { include: { permission: true } },
        _count: { select: { users: true } },
      },
      orderBy: { code: 'asc' },
    }),
    prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { code: 'asc' }] }),
  ]);

  return {
    roles: roles.map((r) => ({
      id: r.id,
      code: r.code,
      name: r.name,
      description: r.description,
      isSystem: r.isSystem,
      userCount: r._count.users,
      permissions: r.permissions.map((rp) => rp.permission.code),
    })),
    permissions: allPermissions,
  };
}

export async function updateRolePermissions({ roleId, permissionCodes, req }) {
  const uniqueCodes = [...new Set(permissionCodes)];

  const { roleCode, beforeCodes } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "roles" WHERE id = ${roleId}::uuid FOR UPDATE`;
    const role = await tx.role.findUnique({
      where: { id: roleId },
      include: { permissions: { include: { permission: true } } },
    });
    if (!role) {
      throw Errors.notFound('Role not found');
    }

    if (req.user.role !== ROLES.SUPER_ADMIN) {
      if (role.code === ROLES.SUPER_ADMIN) {
        throw Errors.forbidden('Only SUPER_ADMIN can modify SUPER_ADMIN permissions', 'PRIVILEGE_ESCALATION_BLOCKED');
      }
      const actorPerms = new Set(req.user.permissions || []);
      const escalated = uniqueCodes.filter((c) => !actorPerms.has(c));
      if (escalated.length > 0) {
        throw Errors.forbidden(
          `Cannot grant permissions you do not hold: ${escalated.join(', ')}`,
          'PRIVILEGE_ESCALATION_BLOCKED'
        );
      }
    }

    const perms = await tx.permission.findMany({
      where: { code: { in: uniqueCodes } },
    });

    if (perms.length !== uniqueCodes.length) {
      const found = new Set(perms.map((p) => p.code));
      const missing = uniqueCodes.filter((c) => !found.has(c));
      throw Errors.badRequest(`Unknown permissions: ${missing.join(', ')}`, 'INVALID_PERMISSIONS');
    }

    // Prevent locking SUPER_ADMIN out of role/user management
    if (role.code === ROLES.SUPER_ADMIN) {
      const mandatory = ['admin:roles:read', 'admin:roles:write', 'admin:users:read', 'admin:users:write'];
      for (const m of mandatory) {
        if (!uniqueCodes.includes(m)) {
          throw Errors.badRequest(`SUPER_ADMIN must retain ${m} permission`, 'LOCKOUT_PREVENTED');
        }
      }
    }

    const prevCodes = role.permissions.map((rp) => rp.permission.code);

    await tx.rolePermission.deleteMany({ where: { roleId } });
    if (perms.length > 0) {
      await tx.rolePermission.createMany({
        data: perms.map((p) => ({ roleId, permissionId: p.id })),
      });
    }

    return { roleCode: role.code, beforeCodes: prevCodes };
  });

  await recordAuditLog({
    req,
    action: 'ROLE_PERMISSIONS_UPDATED',
    entityType: 'Role',
    entityId: roleId,
    beforeData: { roleCode, permissions: beforeCodes },
    afterData: { roleCode, permissions: uniqueCodes },
  });

  return { id: roleId, code: roleCode, permissions: uniqueCodes };
}

export async function listSettings() {
  return prisma.systemSetting.findMany({ orderBy: [{ category: 'asc' }, { key: 'asc' }] });
}

export async function getSettingValue(key, fallback = null) {
  const row = await prisma.systemSetting.findUnique({ where: { key } });
  return row ? row.value : fallback;
}

export async function updateSetting({ key, value, description, req }) {
  const existing = await prisma.systemSetting.findUnique({ where: { key } });
  if (!existing) {
    throw Errors.notFound(`Setting "${key}" not found`);
  }

  // Validate revenue allocation policy strictly (sums to 100%, finite non-negative numbers)
  if (key === 'revenue_allocation_policy') {
    if (!isPlainObject(value)) {
      throw Errors.unprocessable('revenue_allocation_policy must be an object', 'INVALID_ALLOCATION_POLICY');
    }
    if (!['WEIGHTED', 'PRIMARY_ONLY'].includes(value.mode)) {
      throw Errors.unprocessable('revenue_allocation_policy.mode must be WEIGHTED or PRIMARY_ONLY', 'INVALID_ALLOCATION_POLICY');
    }
    if (value.mode === 'WEIGHTED') {
      const pShare = parseStrictFiniteNumber(value.primarySharePercent, 'primarySharePercent');
      const aShare = parseStrictFiniteNumber(value.attachmentSharePercent, 'attachmentSharePercent');
      const total = pShare + aShare;
      if (Math.abs(total - 100) > 0.0001 || pShare < 0 || aShare < 0) {
        throw Errors.unprocessable(
          'Primary and attachment share percentages must be non-negative and sum strictly to 100%',
          'INVALID_ALLOCATION_POLICY'
        );
      }
    }
  }

  // Validate tax rates are strict finite numbers in [0, 100]
  if (key === 'tax_config') {
    if (!isPlainObject(value)) {
      throw Errors.unprocessable('tax_config must be an object', 'INVALID_TAX_RATE');
    }
    for (const field of ['agriculturalHireGstRate', 'smallToolsGstRate', 'additionalChargesGstRate']) {
      if (value[field] !== undefined) {
        const n = parseStrictFiniteNumber(value[field], field);
        if (n < 0 || n > 100) {
          throw Errors.unprocessable(`${field} must be between 0 and 100`, 'INVALID_TAX_RATE');
        }
      }
    }
    if (value.defaultExemptEligibleAgriHire !== undefined && typeof value.defaultExemptEligibleAgriHire !== 'boolean') {
      throw Errors.unprocessable('defaultExemptEligibleAgriHire must be a boolean', 'INVALID_TAX_RATE');
    }
  }

  if (key === 'utilization_policy') {
    if (!isPlainObject(value)) {
      throw Errors.unprocessable('utilization_policy must be an object', 'INVALID_SETTING_VALUE');
    }
    if (value.standardDailyAvailableHours !== undefined) {
      const hrs = parseStrictFiniteNumber(value.standardDailyAvailableHours, 'standardDailyAvailableHours');
      if (hrs <= 0 || hrs > 24) {
        throw Errors.unprocessable('standardDailyAvailableHours must be greater than 0 and at most 24', 'INVALID_SETTING_VALUE');
      }
    }
    if (value.excludeMaintenanceHours !== undefined && typeof value.excludeMaintenanceHours !== 'boolean') {
      throw Errors.unprocessable('excludeMaintenanceHours must be a boolean', 'INVALID_SETTING_VALUE');
    }
  }

  if (key === 'season_config') {
    if (!isPlainObject(value)) {
      throw Errors.unprocessable('season_config must be an object', 'INVALID_SETTING_VALUE');
    }
    const mdRe = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
    for (const field of ['kharifStartMonthDay', 'kharifEndMonthDay', 'rabiStartMonthDay', 'rabiEndMonthDay']) {
      if (value[field] !== undefined && (typeof value[field] !== 'string' || !mdRe.test(value[field]))) {
        throw Errors.unprocessable(`${field} must use MM-DD format`, 'INVALID_SETTING_VALUE');
      }
    }
    if (value.defaultCreditDueDays !== undefined) {
      const days = parseStrictFiniteNumber(value.defaultCreditDueDays, 'defaultCreditDueDays');
      if (!Number.isInteger(days) || days < 1 || days > 365) {
        throw Errors.unprocessable('defaultCreditDueDays must be an integer between 1 and 365', 'INVALID_SETTING_VALUE');
      }
    }
  }

  const updated = await prisma.systemSetting.update({
    where: { key },
    data: {
      value,
      ...(description !== undefined ? { description } : {}),
      updatedById: req.user.id,
    },
  });

  await recordAuditLog({
    req,
    action: 'SETTING_UPDATED',
    entityType: 'SystemSetting',
    entityId: key,
    beforeData: { value: existing.value },
    afterData: { value: updated.value },
  });

  return updated;
}

export async function listAuditLogs(query) {
  const { page, limit, skip } = parsePagination(query, 25, 100);
  const where = {};

  if (query.action) {
    where.action = { contains: query.action, mode: 'insensitive' };
  }
  if (query.entityType) {
    where.entityType = query.entityType;
  }
  if (query.actorEmail) {
    where.actorEmail = { contains: query.actorEmail, mode: 'insensitive' };
  }
  if (query.actorRole) {
    where.actorRole = query.actorRole;
  }
  if (query.module) {
    where.module = query.module;
  }
  if (query.entityId) {
    where.entityId = query.entityId;
  }
  if (query.search) {
    where.OR = [
      { action: { contains: query.search, mode: 'insensitive' } },
      { entityType: { contains: query.search, mode: 'insensitive' } },
      { entityId: { contains: query.search, mode: 'insensitive' } },
      { actorEmail: { contains: query.search, mode: 'insensitive' } },
    ];
  }
  if (query.startDate || query.endDate) {
    where.createdAt = {};
    if (query.startDate) {
      if (!isValidDateString(query.startDate)) throw Errors.badRequest('Invalid startDate filter', 'INVALID_DATE_FILTER');
      where.createdAt.gte = /^\d{4}-\d{2}-\d{2}$/.test(query.startDate)
        ? istDayBoundsUtc(query.startDate).startUtc
        : new Date(query.startDate);
    }
    if (query.endDate) {
      if (!isValidDateString(query.endDate)) throw Errors.badRequest('Invalid endDate filter', 'INVALID_DATE_FILTER');
      if (/^\d{4}-\d{2}-\d{2}$/.test(query.endDate)) {
        where.createdAt.lt = istDayBoundsUtc(query.endDate).endUtcExclusive;
      } else {
        where.createdAt.lte = new Date(query.endDate);
      }
    }
  }

  const [items, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.auditLog.count({ where }),
  ]);

  return {
    items,
    pagination: buildPaginationMeta(page, limit, total),
  };
}

export async function revokeUserSessions({ id, req }) {
  const existing = await prisma.user.findUnique({ where: { id } });
  if (!existing) throw Errors.notFound('User not found');
  const res = await prisma.refreshToken.updateMany({
    where: { userId: id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await recordAuditLog({
    req,
    module: 'admin',
    action: 'USER_SESSIONS_REVOKED',
    entityType: 'User',
    entityId: id,
    afterData: { revokedCount: res.count },
  });
  return { userId: id, revokedSessions: res.count };
}

export async function getUserActivity(id) {
  const existing = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, email: true } });
  if (!existing) throw Errors.notFound('User not found');
  const logs = await prisma.auditLog.findMany({
    where: { actorId: id },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return { user: existing, activity: logs };
}
