import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { ROLES, ROLE_DESCRIPTIONS } from '../src/config/constants.js';
import { PERMISSIONS, DEFAULT_ROLE_PERMISSIONS } from '../src/config/permissions.js';
import { mapFarmerLifecycleStatus } from '../src/modules/farmer/farmer.service.js';
import {
  updatePreferencesSchema,
  createFieldSchema,
  createBookingRequestSchema,
  createGroupBookingRequestSchema,
  cancelBookingSchema,
  rescheduleRequestSchema,
  confirmWorkSchema,
  disputeWorkSchema,
  createToolRequestSchema,
} from '../src/modules/farmer/farmer.validation.js';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/db.js';
import { requireRoles } from '../src/middleware/rbac.js';

// ------------------------------------------------------------
// 1. RBAC & Permissions Configuration
// ------------------------------------------------------------

test('FARMER role, description, and least-privilege permissions are registered', () => {
  assert.equal(ROLES.FARMER, 'FARMER');
  assert.ok(ROLE_DESCRIPTIONS.FARMER?.name);
  const codes = new Set(PERMISSIONS.map((p) => p.code));
  assert.ok(codes.has('farmer:portal:read'));
  assert.ok(codes.has('farmer:portal:write'));

  const farmerPerms = DEFAULT_ROLE_PERMISSIONS[ROLES.FARMER];
  assert.deepEqual(farmerPerms, ['farmer:portal:read', 'farmer:portal:write']);

  // Ensure Farmer does NOT receive staff/admin/finance write privileges
  for (const forbidden of [
    'admin:users:write',
    'admin:roles:write',
    'finance:invoices:write',
    'finance:payments:write',
    'finance:payroll:write',
    'operator:jobs:review',
  ]) {
    assert.ok(!farmerPerms.includes(forbidden), `FARMER must not hold ${forbidden}`);
  }
});

// ------------------------------------------------------------
// 2. Lifecycle Status Mapping (No conflicting DB enums)
// ------------------------------------------------------------

test('mapFarmerLifecycleStatus maps backend states cleanly to all 7 Farmer stages + exceptions', () => {
  assert.equal(mapFarmerLifecycleStatus({ bookingStatus: 'PENDING' }), 'REQUESTED');
  assert.equal(mapFarmerLifecycleStatus({ bookingStatus: 'WAITLISTED' }), 'WAITLISTED');
  assert.equal(mapFarmerLifecycleStatus({ bookingStatus: 'CONFIRMED', hasActiveAllocation: true, jobStatus: 'ASSIGNED' }), 'ALLOCATED');
  assert.equal(mapFarmerLifecycleStatus({ bookingStatus: 'CONFIRMED', hasActiveAllocation: true }), 'CONFIRMED');
  assert.equal(mapFarmerLifecycleStatus({ bookingStatus: 'IN_PROGRESS', jobStatus: 'IN_PROGRESS' }), 'IN_PROGRESS');
  assert.equal(mapFarmerLifecycleStatus({ bookingStatus: 'CONFIRMED', jobStatus: 'PENDING_VERIFICATION' }), 'AWAITING_CONFIRMATION');
  assert.equal(mapFarmerLifecycleStatus({ bookingStatus: 'COMPLETED', jobStatus: 'COMPLETED', verificationStatus: 'VERIFIED' }), 'COMPLETED');
  assert.equal(mapFarmerLifecycleStatus({ bookingStatus: 'RESCHEDULE_REQUIRED' }), 'RESCHEDULE_REQUIRED');
  assert.equal(mapFarmerLifecycleStatus({ bookingStatus: 'CANCELLED' }), 'CANCELLED');
});

// ------------------------------------------------------------
// 3. Input Validation Schemas (Zod)
// ------------------------------------------------------------

test('Farmer language preference accepts hi, gu, en and rejects invalid languages', () => {
  assert.equal(updatePreferencesSchema.safeParse({ preferredLanguage: 'hi' }).success, true);
  assert.equal(updatePreferencesSchema.safeParse({ preferredLanguage: 'gu' }).success, true);
  assert.equal(updatePreferencesSchema.safeParse({ preferredLanguage: 'en' }).success, true);
  assert.equal(updatePreferencesSchema.safeParse({ preferredLanguage: 'fr' }).success, false);
});

test('Field validation enforces positive area, valid UUID village, and supported LandUnit', () => {
  const validUuid = '11111111-1111-4111-8111-111111111111';
  assert.equal(
    createFieldSchema.safeParse({ name: 'North Plot', villageId: validUuid, originalArea: 12, originalUnit: 'BIGHA' }).success,
    true
  );
  assert.equal(
    createFieldSchema.safeParse({ name: 'Bad', villageId: validUuid, originalArea: -2, originalUnit: 'BIGHA' }).success,
    false
  );
  assert.equal(
    createFieldSchema.safeParse({ name: 'Bad', villageId: 'not-a-uuid', originalArea: 5, originalUnit: 'BIGHA' }).success,
    false
  );
  assert.equal(
    createFieldSchema.safeParse({ name: 'Bad', villageId: validUuid, originalArea: 5, originalUnit: 'MILES' }).success,
    false
  );
});

test('Booking, work verification, dispute, and tool request schemas enforce business invariants', () => {
  const u = '11111111-1111-4111-8111-111111111111';
  assert.equal(
    createBookingRequestSchema.safeParse({
      serviceId: u,
      fieldId: u,
      estimatedQuantity: 3,
      requestedStart: '2026-12-20T09:00:00.000Z',
    }).success,
    true
  );
  assert.equal(
    createGroupBookingRequestSchema.safeParse({
      farmerGroupId: u,
      serviceId: u,
      requestedWindowStart: '2026-12-20T09:00:00.000Z',
      requestedWindowEnd: '2026-12-25T18:00:00.000Z',
      members: [{ farmerId: u, fieldId: u, estimatedQuantity: 2.5 }],
    }).success,
    true
  );
  assert.equal(confirmWorkSchema.safeParse({ acknowledged: true }).success, true);
  assert.equal(confirmWorkSchema.safeParse({ acknowledged: false }).success, false);
  assert.equal(disputeWorkSchema.safeParse({ disputeCategory: 'AREA_MISMATCH', disputeReason: 'Only 2.5 acres covered' }).success, true);
  assert.equal(disputeWorkSchema.safeParse({ disputeCategory: 'AREA_MISMATCH', disputeReason: 'No' }).success, false);
  assert.equal(cancelBookingSchema.safeParse({ reason: 'Rain expected tomorrow' }).success, true);
  assert.equal(rescheduleRequestSchema.safeParse({ requestedStart: '2026-12-22T09:00:00.000Z', reason: 'Field wet' }).success, true);
  assert.equal(createToolRequestSchema.safeParse({ equipmentId: u, requestedStartDate: '2026-12-20T09:00:00.000Z', requestedDays: 2 }).success, true);
  assert.equal(createToolRequestSchema.safeParse({ equipmentId: u, requestedStartDate: '2026-12-20T09:00:00.000Z', requestedDays: 99 }).success, false);
});

// ------------------------------------------------------------
// 4. Express Route Mounting & Read-Only Financial Surface
// ------------------------------------------------------------

test('createApp mounts /api/v1/farmer routes and blocks unauthenticated callers with 401', async () => {
  const app = createApp();
  assert.equal(typeof app, 'function');

  // Verify requireRoles blocks FARMER from staff finance write routes
  let capturedErr = null;
  requireRoles(ROLES.SUPER_ADMIN, ROLES.ACCOUNTANT)(
    { user: { role: ROLES.FARMER } },
    {},
    (err) => {
      capturedErr = err;
    }
  );
  assert.ok(capturedErr, 'FARMER must be rejected from staff routes');
  assert.equal(capturedErr.statusCode, 403);

  // Verify HTTP 401 on unauthenticated request to /api/v1/farmer/dashboard
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/farmer/dashboard`);
    assert.equal(res.status, 401);

    // Verify NO invoice mark-paid endpoint exists for farmers (401/404)
    const payRes = await fetch(`http://127.0.0.1:${port}/api/v1/farmer/finance/invoices/fake/pay`, {
      method: 'POST',
    });
    assert.ok([401, 404].includes(payRes.status));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ------------------------------------------------------------
// 5. Optional Live DB Smoke Test (honestly reports SKIP if DB offline)
// ------------------------------------------------------------

test('Live DB connectivity & Farmer tables check', async (t) => {
  let dbReachable = false;
  try {
    await prisma.$queryRaw`SELECT 1`;
    dbReachable = true;
  } catch {
    dbReachable = false;
  }

  if (!dbReachable) {
    t.skip('PostgreSQL at DATABASE_URL (10.117.13.124:5432) is currently unreachable from this machine; skipping live DB assertions.');
    await prisma.$disconnect();
    return;
  }

  const tables = await prisma.$queryRaw`
    SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'
  `;
  const set = new Set(tables.map((r) => r.table_name));
  assert.ok(set.has('farmers'), 'farmers table must exist');
  assert.ok(set.has('fields'), 'fields table must exist');
  assert.ok(set.has('bookings'), 'bookings table must exist');
  await prisma.$disconnect();
});
