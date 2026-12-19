-- Safe migration: Remove INVENTORY_MANAGER role and merge all permissions & users into FLEET_MANAGER.
-- Preserves all historical audit_logs (immutable), reassigns users, merges role_permissions,
-- removes INVENTORY_MANAGER row from roles, and recreates RoleCode enum without INVENTORY_MANAGER.

BEGIN;

-- 1. Merge INVENTORY_MANAGER permissions into FLEET_MANAGER
INSERT INTO "role_permissions" ("roleId", "permissionId")
SELECT fm.id, rp."permissionId"
FROM "role_permissions" rp
JOIN "roles" im ON im.id = rp."roleId" AND im.code::text = 'INVENTORY_MANAGER'
JOIN "roles" fm ON fm.code::text = 'FLEET_MANAGER'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- 2. Reassign all INVENTORY_MANAGER users to FLEET_MANAGER
UPDATE "users" u
SET "roleId" = fm.id,
    "updatedAt" = NOW()
FROM "roles" im, "roles" fm
WHERE u."roleId" = im.id
  AND im.code::text = 'INVENTORY_MANAGER'
  AND fm.code::text = 'FLEET_MANAGER';

-- 3. Update Fleet Manager role description to reflect merged Inventory & Maintenance scope
UPDATE "roles"
SET "description" = 'Equipment scheduling, allocation, weather rescheduling, inventory, portable tools, security deposits, fuel, maintenance, and spare parts.'
WHERE code::text = 'FLEET_MANAGER';

-- 4. Update any pending/historical notification recipientType pointing to INVENTORY_MANAGER
UPDATE "notifications"
SET "recipientType" = 'FLEET_MANAGER'
WHERE "recipientType" = 'INVENTORY_MANAGER';

-- 5. Remove INVENTORY_MANAGER role permissions and role record
DELETE FROM "role_permissions"
WHERE "roleId" IN (SELECT id FROM "roles" WHERE code::text = 'INVENTORY_MANAGER');

DELETE FROM "roles" WHERE code::text = 'INVENTORY_MANAGER';

-- 6. Recreate RoleCode enum cleanly without INVENTORY_MANAGER
CREATE TYPE "RoleCode_new" AS ENUM (
  'SUPER_ADMIN',
  'ACCOUNTANT',
  'BOOKING_MANAGER',
  'FLEET_MANAGER',
  'OPERATOR',
  'MECHANIC',
  'FARMER'
);

ALTER TABLE "roles"
  ALTER COLUMN "code" TYPE "RoleCode_new"
  USING ("code"::text::"RoleCode_new");

DROP TYPE "RoleCode";
ALTER TYPE "RoleCode_new" RENAME TO "RoleCode";

COMMIT;
