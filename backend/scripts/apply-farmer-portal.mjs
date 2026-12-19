import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { prisma } from '../src/config/db.js';
import { ROLES, ROLE_DESCRIPTIONS } from '../src/config/constants.js';
import { PERMISSIONS, DEFAULT_ROLE_PERMISSIONS } from '../src/config/permissions.js';

const migPath = path.resolve('prisma/migrations/20261219200000_farmer_portal/migration.sql');
const sql = fs.readFileSync(migPath, 'utf8');

// Execute statements individually so PostgreSQL handles ALTER TYPE cleanly
const statements = sql
  .split(/;\s*\n/)
  .map((s) => s.replace(/^--.*$/gm, '').trim())
  .filter(Boolean);

for (const stmt of statements) {
  await prisma.$executeRawUnsafe(stmt);
}
console.log(`Applied ${statements.length} DDL statement(s) from 20261219200000_farmer_portal.`);

// Seed FARMER role & farmer permissions idempotently
const farmerDesc = ROLE_DESCRIPTIONS[ROLES.FARMER];
const farmerRole = await prisma.role.upsert({
  where: { code: ROLES.FARMER },
  update: { name: farmerDesc.name, description: farmerDesc.description },
  create: { code: ROLES.FARMER, name: farmerDesc.name, description: farmerDesc.description, isSystem: true },
});

for (const p of PERMISSIONS.filter((x) => x.module === 'farmer')) {
  const perm = await prisma.permission.upsert({
    where: { code: p.code },
    update: { module: p.module, description: p.description },
    create: { code: p.code, module: p.module, description: p.description },
  });
  await prisma.rolePermission.upsert({
    where: { roleId_permissionId: { roleId: farmerRole.id, permissionId: perm.id } },
    update: {},
    create: { roleId: farmerRole.id, permissionId: perm.id },
  });
  // Also grant to SUPER_ADMIN
  const saRole = await prisma.role.findUnique({ where: { code: ROLES.SUPER_ADMIN } });
  if (saRole) {
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: saRole.id, permissionId: perm.id } },
      update: {},
      create: { roleId: saRole.id, permissionId: perm.id },
    });
  }
}
console.log('Seeded FARMER role and permissions:', DEFAULT_ROLE_PERMISSIONS[ROLES.FARMER]);

// Check existing farmers and create a non-destructive demo farmer user linked to the first farmer
const farmers = await prisma.$queryRaw`
  SELECT f.id, f.code, f.full_name AS "fullName", f.phone, v.name AS "villageName", v.district
  FROM "farmers" f
  LEFT JOIN "villages" v ON v.id = f.village_id
  WHERE f.is_active = true
  ORDER BY f.created_at ASC
  LIMIT 3
`;
console.log('Sample farmers:', farmers);

if (farmers.length > 0) {
  const primary = farmers[0];
  const demoEmail = 'farmer@dhartierp.local';
  const existingUser = await prisma.user.findUnique({ where: { email: demoEmail } });
  if (!existingUser) {
    const hash = await bcrypt.hash('Farmer@123', 10);
    await prisma.user.create({
      data: {
        employeeCode: `FRM-USR-${String(crypto.randomInt(1000, 9999))}`,
        name: primary.fullName,
        email: demoEmail,
        phone: primary.phone,
        passwordHash: hash,
        roleId: farmerRole.id,
        farmerId: primary.id,
        preferredLanguage: 'hi',
        isActive: true,
      },
    });
    console.log(`Created demo Farmer user (${demoEmail}) linked to farmer ${primary.code} (${primary.fullName}).`);
  } else {
    if (!existingUser.farmerId) {
      await prisma.user.update({
        where: { id: existingUser.id },
        data: { farmerId: primary.id },
      });
    }
    console.log(`Demo Farmer user (${demoEmail}) already exists, linked to ${existingUser.farmerId || primary.id}.`);
  }
}

await prisma.$disconnect();
