import bcrypt from 'bcryptjs';
import { prisma } from '../../config/db.js';
import { Errors } from '../../shared/AppError.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { parsePagination, buildPaginationMeta } from '../../shared/apiResponse.js';
import { recordAuditLog } from '../../middleware/audit.js';
import { ROLES } from '../../config/constants.js';
import { isValidDateString } from '../../shared/validators.js';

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
  const existing = await prisma.user.findUnique({ where: { id }, include: { role: true } });
  if (!existing) {
    throw Errors.notFound('User not found');
  }

  if (existing.id === req.user.id && data.isActive === false) {
    throw Errors.badRequest('You cannot deactivate your own active account', 'SELF_DEACTIVATION_BLOCKED');
  }

  const updateData = {};
  if (data.name !== undefined) updateData.name = data.name;
  if (data.phone !== undefined) updateData.phone = data.phone;
  if (data.isActive !== undefined) updateData.isActive = data.isActive;
  if (data.roleCode !== undefined) {
    const role = await prisma.role.findUnique({ where: { code: data.roleCode } });
    if (!role) throw Errors.badRequest(`Role ${data.roleCode} not found`);
    if (existing.id === req.user.id && existing.role.code === ROLES.SUPER_ADMIN && data.roleCode !== ROLES.SUPER_ADMIN) {
      throw Errors.badRequest('You cannot remove your own SUPER_ADMIN role', 'SELF_DEMOTION_BLOCKED');
    }
    updateData.roleId = role.id;
  }

  const updated = await prisma.user.update({
    where: { id },
    data: updateData,
    include: { role: true },
  });

  if (data.isActive === false) {
    await prisma.refreshToken.updateMany({
      where: { userId: id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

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
  const role = await prisma.role.findUnique({
    where: { id: roleId },
    include: { permissions: { include: { permission: true } } },
  });
  if (!role) {
    throw Errors.notFound('Role not found');
  }

  const uniqueCodes = [...new Set(permissionCodes)];
  const perms = await prisma.permission.findMany({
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

  const beforeCodes = role.permissions.map((rp) => rp.permission.code);

  await prisma.$transaction(async (tx) => {
    await tx.rolePermission.deleteMany({ where: { roleId } });
    if (perms.length > 0) {
      await tx.rolePermission.createMany({
        data: perms.map((p) => ({ roleId, permissionId: p.id })),
      });
    }
  });

  await recordAuditLog({
    req,
    action: 'ROLE_PERMISSIONS_UPDATED',
    entityType: 'Role',
    entityId: roleId,
    beforeData: { roleCode: role.code, permissions: beforeCodes },
    afterData: { roleCode: role.code, permissions: uniqueCodes },
  });

  return { id: roleId, code: role.code, permissions: uniqueCodes };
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

  // Validate revenue allocation policy sums strictly to 100%
  if (key === 'revenue_allocation_policy' && typeof value === 'object' && value !== null) {
    if (value.mode === 'WEIGHTED') {
      const total = Number(value.primarySharePercent) + Number(value.attachmentSharePercent);
      if (Math.abs(total - 100) > 0.0001 || Number(value.primarySharePercent) < 0 || Number(value.attachmentSharePercent) < 0) {
        throw Errors.unprocessable(
          'Primary and attachment share percentages must be non-negative and sum strictly to 100%',
          'INVALID_ALLOCATION_POLICY'
        );
      }
    }
  }

  // Validate tax rates are bounded
  if (key === 'tax_config' && typeof value === 'object' && value !== null) {
    for (const field of ['agriculturalHireGstRate', 'smallToolsGstRate', 'additionalChargesGstRate']) {
      if (value[field] !== undefined) {
        const n = Number(value[field]);
        if (Number.isNaN(n) || n < 0 || n > 100) {
          throw Errors.unprocessable(`${field} must be between 0 and 100`, 'INVALID_TAX_RATE');
        }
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
      where.createdAt.gte = new Date(query.startDate);
    }
    if (query.endDate) {
      if (!isValidDateString(query.endDate)) throw Errors.badRequest('Invalid endDate filter', 'INVALID_DATE_FILTER');
      where.createdAt.lte = new Date(query.endDate);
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
