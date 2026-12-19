import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';

dotenv.config();

import { createApp } from '../src/app.js';
import { prisma } from '../src/config/db.js';
import { createJobFromAssignment } from '../src/modules/operator/operator.publicService.js';

const RUN_TAG = `OPTEST-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
let server;
let baseUrl;
let op1User;
let op2User;
let fleetUser;
let op1Token;
let op2Token;
let fleetToken;

const createdJobIds = [];
const createdUserIds = [];

async function api(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

before(async () => {
  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}/api/v1`;

  const opRole = await prisma.role.findUnique({ where: { code: 'OPERATOR' } });
  const fleetRole = await prisma.role.findUnique({ where: { code: 'FLEET_MANAGER' } });
  assert.ok(opRole && fleetRole, 'Seed roles OPERATOR and FLEET_MANAGER must exist');

  const pwd = 'TestOpPassword@123';
  const passwordHash = await bcrypt.hash(pwd, 10);

  op1User = await prisma.user.create({
    data: {
      employeeCode: `${RUN_TAG}-OP1`,
      name: 'Test Operator One',
      email: `${RUN_TAG.toLowerCase()}-op1@dhartierp.local`,
      passwordHash,
      roleId: opRole.id,
      isActive: true,
    },
  });
  op2User = await prisma.user.create({
    data: {
      employeeCode: `${RUN_TAG}-OP2`,
      name: 'Test Operator Two',
      email: `${RUN_TAG.toLowerCase()}-op2@dhartierp.local`,
      passwordHash,
      roleId: opRole.id,
      isActive: true,
    },
  });
  fleetUser = await prisma.user.create({
    data: {
      employeeCode: `${RUN_TAG}-FLT`,
      name: 'Test Fleet Manager',
      email: `${RUN_TAG.toLowerCase()}-flt@dhartierp.local`,
      passwordHash,
      roleId: fleetRole.id,
      isActive: true,
    },
  });
  createdUserIds.push(op1User.id, op2User.id, fleetUser.id);

  const login1 = await api('/auth/login', { method: 'POST', body: { email: op1User.email, password: pwd } });
  const login2 = await api('/auth/login', { method: 'POST', body: { email: op2User.email, password: pwd } });
  const loginFlt = await api('/auth/login', { method: 'POST', body: { email: fleetUser.email, password: pwd } });

  op1Token = login1.body.data.accessToken;
  op2Token = login2.body.data.accessToken;
  fleetToken = loginFlt.body.data.accessToken;
});

after(async () => {
  if (createdJobIds.length > 0) {
    await prisma.job.deleteMany({ where: { id: { in: createdJobIds } } });
  }
  if (createdUserIds.length > 0) {
    await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await prisma.$disconnect();
});

describe('Machine Operator & Field Operations Acceptance Tests', () => {
  let job1;
  let job2;

  it('creates assigned jobs via public service and enforces record-level authorization', async () => {
    job1 = await createJobFromAssignment({
      jobNumber: `${RUN_TAG}-JOB-1`,
      bookingId: `${RUN_TAG}-BK-1`,
      bookingRef: `${RUN_TAG}-BK-1`,
      farmerId: `${RUN_TAG}-FRM-1`,
      farmerNameSnapshot: 'Ramesh Patel',
      villageNameSnapshot: 'Village A',
      fieldId: `${RUN_TAG}-FLD-1`,
      fieldNameSnapshot: 'Main Plot',
      cropType: 'Soybean',
      rentalServiceId: 'SRV-ROTAVATOR',
      rentalServiceCode: 'TRACTOR_ROTAVATOR',
      rentalServiceName: 'Tractor + Rotavator',
      billingUnit: 'HOUR',
      appliedRateSnapshot: '1000.00',
      registeredAreaOriginal: '12 Bigha',
      registeredAreaAcres: '3.000',
      estimatedAcres: '3.000',
      operatorId: op1User.employeeCode,
      operatorUserId: op1User.id,
      operatorNameSnapshot: op1User.name,
      scheduledStartAt: new Date().toISOString(),
      scheduledEndAt: new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
      resources: [
        {
          resourceRole: 'PRIMARY_MACHINE',
          equipmentId: `${RUN_TAG}-TR-001`,
          equipmentCodeSnapshot: 'TR-001',
          equipmentNameSnapshot: 'Mahindra 555',
          isPrimary: true,
        },
        {
          resourceRole: 'OPERATOR',
          operatorId: op1User.employeeCode,
          operatorUserId: op1User.id,
          operatorNameSnapshot: op1User.name,
          isPrimary: true,
        },
      ],
    });
    createdJobIds.push(job1.id);

    const okRes = await api(`/operator/jobs/${job1.id}`, { token: op1Token });
    assert.equal(okRes.status, 200);

    const forbiddenRes = await api(`/operator/jobs/${job1.id}`, { token: op2Token });
    assert.equal(forbiddenRes.status, 403);
  });

  it('enforces valid lifecycle transitions and rejects invalid jumps', async () => {
    const bad = await api(`/operator/jobs/${job1.id}/transition`, {
      method: 'POST',
      token: op1Token,
      body: { toStatus: 'COMPLETED' },
    });
    assert.equal(bad.status, 422);

    for (const toStatus of ['DISPATCHED', 'ARRIVED', 'IN_PROGRESS']) {
      const res = await api(`/operator/jobs/${job1.id}/transition`, {
        method: 'POST',
        token: op1Token,
        body: { toStatus, arrivalNotes: toStatus === 'ARRIVED' ? 'Reached gate' : undefined },
      });
      assert.equal(res.status, 200);
    }
  });

  it('validates meter readings, prevents decreases, and calculates 5 - 1 = 4 billable hours', async () => {
    const badMeter = await api(`/operator/jobs/${job1.id}/meters`, {
      method: 'POST',
      token: op1Token,
      body: { equipmentId: `${RUN_TAG}-TR-001`, startReading: 1255, endReading: 1250 },
    });
    assert.equal(badMeter.status, 422);

    const okMeter = await api(`/operator/jobs/${job1.id}/meters`, {
      method: 'POST',
      token: op1Token,
      body: {
        equipmentId: `${RUN_TAG}-TR-001`,
        equipmentCodeSnapshot: 'TR-001',
        startReading: 1250,
        endReading: 1255,
      },
    });
    assert.equal(okMeter.status, 200);
    assert.equal(okMeter.body.data.reading.engineUsageHours, '5');

    // Area measurement preserving 12 Bigha and recording 3.0 acres
    const areaRes = await api(`/operator/jobs/${job1.id}/area`, {
      method: 'POST',
      token: op1Token,
      body: { actualAreaAcres: 3.0 },
    });
    assert.equal(areaRes.status, 200);
    assert.equal(areaRes.body.data.registeredAreaOriginal, '12 Bigha');

    // Record 1 hr engine-running downtime & reject overlapping downtime
    const startDt = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
    const endDt = new Date(Date.now() - 1 * 3600 * 1000).toISOString();
    const dtRes = await api(`/operator/jobs/${job1.id}/downtimes`, {
      method: 'POST',
      token: op1Token,
      body: {
        startTime: startDt,
        endTime: endDt,
        reason: 'STUCK_IN_SOIL',
        proposedTreatment: 'NON_BILLABLE',
        engineRunning: true,
        notes: 'Stuck in black soil',
      },
    });
    assert.equal(dtRes.status, 201);

    const overlapRes = await api(`/operator/jobs/${job1.id}/downtimes`, {
      method: 'POST',
      token: op1Token,
      body: {
        startTime: startDt,
        endTime: endDt,
        reason: 'RAIN',
      },
    });
    assert.equal(overlapRes.status, 409);

    // Operator cannot self-approve downtime
    const selfApprove = await api(`/operator/jobs/${job1.id}/downtimes/${dtRes.body.data.id}/approve`, {
      method: 'POST',
      token: op1Token,
      body: { approvalStatus: 'APPROVED' },
    });
    assert.equal(selfApprove.status, 403);

    // Fleet Manager approves downtime -> 5 - 1 = 4.000 billable hrs = ₹4,000.00
    const fltApprove = await api(`/operator/jobs/${job1.id}/downtimes/${dtRes.body.data.id}/approve`, {
      method: 'POST',
      token: fleetToken,
      body: { approvalStatus: 'APPROVED', approvedTreatment: 'NON_BILLABLE' },
    });
    assert.equal(fltApprove.status, 200);

    const detail = await api(`/operator/jobs/${job1.id}`, { token: op1Token });
    assert.equal(detail.body.data.approvedWorkHours[0].approvedBillableHours, '4');
    assert.equal(detail.body.data.approvedWorkHours[0].expectedChargeAmount, '4000');
  });

  it('handles farmer dispute, blocks self-approval/completion, resolves via manager, and completes idempotently', async () => {
    const toVerify = await api(`/operator/jobs/${job1.id}/transition`, {
      method: 'POST',
      token: op1Token,
      body: { toStatus: 'PENDING_VERIFICATION' },
    });
    assert.equal(toVerify.status, 200);

    // Dispute blocks completion
    const disputeRes = await api(`/operator/jobs/${job1.id}/verification`, {
      method: 'POST',
      token: op1Token,
      body: { status: 'DISPUTED', disputeReason: 'Farmer requests recheck' },
    });
    assert.equal(disputeRes.status, 200);

    const blockedComplete = await api(`/operator/jobs/${job1.id}/complete`, {
      method: 'POST',
      token: op1Token,
      body: {},
    });
    assert.equal(blockedComplete.status, 422);

    // Operator cannot resolve own dispute
    const selfResolve = await api(`/operator/jobs/${job1.id}/dispute/resolve`, {
      method: 'POST',
      token: op1Token,
      body: { correctionNotes: 'Self check' },
    });
    assert.equal(selfResolve.status, 403);

    // Fleet Manager resolves and allows renewed confirmation
    const mgrResolve = await api(`/operator/jobs/${job1.id}/dispute/resolve`, {
      method: 'POST',
      token: fleetToken,
      body: { approvedBillableHours: 4, correctionNotes: 'Verified 1 hr stuck time', requireRenewedConfirmation: true },
    });
    assert.equal(mgrResolve.status, 200);

    // Renewed farmer confirmation
    const verifyRes = await api(`/operator/jobs/${job1.id}/verification`, {
      method: 'POST',
      token: op1Token,
      body: { status: 'VERIFIED', verificationMethod: 'ONSCREEN_CONFIRMATION' },
    });
    assert.equal(verifyRes.status, 200);

    // Complete job & test idempotency
    const complete1 = await api(`/operator/jobs/${job1.id}/complete`, {
      method: 'POST',
      token: op1Token,
      body: {},
    });
    assert.equal(complete1.status, 200);
    assert.equal(complete1.body.data.contract.approvedBillableHours, '4.000');

    const completeDup = await api(`/operator/jobs/${job1.id}/complete`, {
      method: 'POST',
      token: op1Token,
      body: {},
    });
    assert.equal(completeDup.status, 409);
  });

  it('supports fuel entry, breakdown interruption, and resuming new segment without losing work', async () => {
    job2 = await createJobFromAssignment({
      jobNumber: `${RUN_TAG}-JOB-2`,
      bookingId: `${RUN_TAG}-BK-2`,
      bookingRef: `${RUN_TAG}-BK-2`,
      farmerId: `${RUN_TAG}-FRM-2`,
      farmerNameSnapshot: 'Suresh Patidar',
      villageNameSnapshot: 'Village B',
      fieldId: `${RUN_TAG}-FLD-2`,
      fieldNameSnapshot: 'East Plot',
      cropType: 'Wheat',
      rentalServiceId: 'SRV-HARVESTER',
      rentalServiceCode: 'COMBINE_HARVESTER',
      rentalServiceName: 'Combine Harvester',
      billingUnit: 'ACRE',
      appliedRateSnapshot: '2000.00',
      estimatedAcres: '4.000',
      operatorId: op1User.employeeCode,
      operatorUserId: op1User.id,
      operatorNameSnapshot: op1User.name,
      scheduledStartAt: new Date().toISOString(),
      scheduledEndAt: new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
      resources: [
        {
          resourceRole: 'PRIMARY_MACHINE',
          equipmentId: `${RUN_TAG}-CH-001`,
          equipmentCodeSnapshot: 'CH-001',
          equipmentNameSnapshot: 'Combine Harvester',
          isPrimary: true,
        },
      ],
    });
    createdJobIds.push(job2.id);

    for (const toStatus of ['DISPATCHED', 'ARRIVED', 'IN_PROGRESS']) {
      await api(`/operator/jobs/${job2.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus } });
    }

    const fuelRes = await api(`/operator/jobs/${job2.id}/fuel`, {
      method: 'POST',
      token: op1Token,
      body: { equipmentId: `${RUN_TAG}-CH-001`, liters: 20, pricePerLiter: 90 },
    });
    assert.equal(fuelRes.status, 201);
    assert.equal(fuelRes.body.data.totalCost, '1800.00');

    const brkRes = await api(`/operator/jobs/${job2.id}/breakdown`, {
      method: 'POST',
      token: op1Token,
      body: {
        equipmentId: `${RUN_TAG}-CH-001`,
        category: 'BELT_OR_DRIVE',
        description: 'Main belt snapped',
        remainingWorkNotes: '2 acres left',
      },
    });
    assert.equal(brkRes.status, 201);
    assert.equal(brkRes.body.data.job.status, 'INTERRUPTED');

    const resumeRes = await api(`/operator/jobs/${job2.id}/resume`, {
      method: 'POST',
      token: op1Token,
      body: { notes: 'Resuming with replacement belt' },
    });
    assert.equal(resumeRes.status, 200);
    assert.equal(resumeRes.body.data.job.status, 'IN_PROGRESS');
    assert.equal(resumeRes.body.data.job.segments.length, 2);
  });
});
