import fs from 'node:fs';
import path from 'node:path';
import { prisma } from '../src/config/db.js';

const migPath = path.resolve('prisma/migrations/20261219223000_merge_inventory_into_fleet/migration.sql');
const sql = fs.readFileSync(migPath, 'utf8');

// Check if INVENTORY_MANAGER still exists before running swap
const enumRows = await prisma.$queryRaw`
  SELECT e.enumlabel FROM pg_type t JOIN pg_enum e ON t.oid = e.enumtypid
  WHERE t.typname = 'RoleCode' ORDER BY e.enumsortorder
`;
console.log('Current RoleCode enum:', enumRows.map((r) => r.enumlabel));

if (enumRows.some((r) => r.enumlabel === 'INVENTORY_MANAGER')) {
  const statements = sql
    .replace(/^--.*$/gm, '')
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s && !['BEGIN', 'COMMIT'].includes(s.toUpperCase()));

  await prisma.$transaction(async (tx) => {
    for (const stmt of statements) {
      await tx.$executeRawUnsafe(stmt);
    }
  });
  console.log(`Executed ${statements.length} migration statements atomically.`);
} else {
  console.log('INVENTORY_MANAGER already removed from RoleCode enum — skipping.');
}

const afterRoles = await prisma.$queryRaw`SELECT code::text AS code, name FROM "roles" ORDER BY code`;
const afterEnum = await prisma.$queryRaw`
  SELECT e.enumlabel FROM pg_type t JOIN pg_enum e ON t.oid = e.enumtypid
  WHERE t.typname = 'RoleCode' ORDER BY e.enumsortorder
`;
const fmPerms = await prisma.$queryRaw`
  SELECT p.code FROM "role_permissions" rp
  JOIN "roles" r ON r.id = rp."roleId"
  JOIN "permissions" p ON p.id = rp."permissionId"
  WHERE r.code::text = 'FLEET_MANAGER'
  ORDER BY p.code
`;
const reassigned = await prisma.$queryRaw`
  SELECT u.email, r.code::text AS role FROM "users" u JOIN "roles" r ON r.id = u."roleId"
  WHERE u.email = 'rohit@gmail.com'
`;

console.log('Roles now:', afterRoles.map((r) => r.code));
console.log('RoleCode enum now:', afterEnum.map((r) => r.enumlabel));
console.log('FLEET_MANAGER permissions:', fmPerms.map((p) => p.code));
console.log('Reassigned user:', reassigned);

await prisma.$disconnect();
