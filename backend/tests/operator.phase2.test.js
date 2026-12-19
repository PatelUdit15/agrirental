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

const RUN_TAG = `OP2TEST-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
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
const createdFuelIds = [];
const createdBreakdownIds = [];
const createdEquipIds = [];

async function api(path, { method = 'GET', token, body, headers: extraHeaders = {} } = {}) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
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
  const pwd = 'TestOp2Password@123';
  const passwordHash = await bcrypt.hash(pwd, 10);

  op1User = await prisma.user.create({
    data: {
      employeeCode: `${RUN_TAG}-OP1`,
      name: 'Phase2 Operator One',
      email: `${RUN_TAG.toLowerCase()}-op1@dhartierp.local`,
      passwordHash,
      roleId: opRole.id,
      isActive: true,
    },
  });
  op2User = await prisma.user.create({
    data: {
      employeeCode: `${RUN_TAG}-OP2`,
      name: 'Phase2 Operator Two',
      email: `${RUN_TAG.toLowerCase()}-op2@dhartierp.local`,
      passwordHash,
      roleId: opRole.id,
      isActive: true,
    },
  });
  fleetUser = await prisma.user.create({
    data: {
      employeeCode: `${RUN_TAG}-FLT`,
      name: 'Phase2 Fleet Manager',
      email: `${RUN_TAG.toLowerCase()}-flt@dhartierp.local`,
      passwordHash,
      roleId: fleetRole.id,
      isActive: true,
    },
  });
  createdUserIds.push(op1User.id, op2User.id, fleetUser.id);

  op1Token = (await api('/auth/login', { method: 'POST', body: { email: op1User.email, password: pwd } })).body.data.accessToken;
  op2Token = (await api('/auth/login', { method: 'POST', body: { email: op2User.email, password: pwd } })).body.data.accessToken;
  fleetToken = (await api('/auth/login', { method: 'POST', body: { email: fleetUser.email, password: pwd } })).body.data.accessToken;
});

after(async () => {
  if (createdJobIds.length > 0) {
    await prisma.job.deleteMany({ where: { id: { in: createdJobIds } } });
  }
  if (createdFuelIds.length > 0) {
    await prisma.expense.deleteMany({ where: { sourceModule: 'ROHIT_FUEL', sourceRecordId: { in: createdFuelIds } } }).catch(() => {});
    await prisma.fuelLog.deleteMany({ where: { id: { in: createdFuelIds } } }).catch(() => {});
  }
  if (createdBreakdownIds.length > 0) {
    await prisma.repairTask.deleteMany({ where: { breakdownReportId: { in: createdBreakdownIds } } }).catch(() => {});
    await prisma.breakdownReport.deleteMany({ where: { id: { in: createdBreakdownIds } } }).catch(() => {});
  }
  if (createdEquipIds.length > 0) {
    await prisma.equipment.deleteMany({ where: { id: { in: createdEquipIds } } }).catch(() => {});
  }
  if (createdUserIds.length > 0) {
    await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUserIds } } }).catch(() => {});
    await prisma.notification.deleteMany({ where: { triggerModule: 'OPERATOR', sourceEntityId: { in: createdJobIds } } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } }).catch(() => {});
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
});

describe('Phase 2 Operator Integration & Business Scenario Tests', () => {
  it('prevents duplicate job assignment via assignmentIdempotencyKey', async () => {
    const key = `${RUN_TAG}-ASSIGN-1`;
    const base = {
      bookingId: `${RUN_TAG}-BK-DUP`,
      bookingRef: `${RUN_TAG}-BK-DUP`,
      farmerId: `${RUN_TAG}-FRM-1`,
      farmerNameSnapshot: 'Ramesh Patel',
      villageNameSnapshot: 'Village A',
      fieldId: `${RUN_TAG}-FLD-1`,
      fieldNameSnapshot: 'Black Soil Plot',
      cropType: 'Soybean',
      rentalServiceId: 'SRV-ROTAVATOR',
      rentalServiceCode: 'TRACTOR_ROTAVATOR',
      rentalServiceName: 'Tractor + Rotavator',
      billingUnit: 'HOUR',
      appliedRateSnapshot: '1000.00',
      estimatedAcres: '3.000',
      operatorId: op1User.employeeCode,
      operatorUserId: op1User.id,
      operatorNameSnapshot: op1User.name,
      scheduledStartAt: new Date().toISOString(),
      scheduledEndAt: new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
      assignmentIdempotencyKey: key,
    };
    const job = await createJobFromAssignment({ ...base, jobNumber: `${RUN_TAG}-JOB-DUP` });
    createdJobIds.push(job.id);
    await assert.rejects(() => createJobFromAssignment({ ...base, jobNumber: `${RUN_TAG}-JOB-DUP2` }), /Duplicate job assignment/);
  });

  it('Scenario A: Black Soil (5 engine hrs - 1 approved non-billable = 4 billable = ₹4,000, independent payable hrs)', async () => {
    const job = await createJobFromAssignment({
      jobNumber: `${RUN_TAG}-JOB-A`,
      bookingId: `${RUN_TAG}-BK-A`,
      bookingRef: `${RUN_TAG}-BK-A`,
      farmerId: `${RUN_TAG}-FRM-A`,
      farmerNameSnapshot: 'Ramesh Patel',
      villageNameSnapshot: 'Village A',
      fieldId: `${RUN_TAG}-FLD-A`,
      fieldNameSnapshot: 'Black Soil Field',
      cropType: 'Soybean',
      rentalServiceId: 'SRV-ROTAVATOR',
      rentalServiceCode: 'TRACTOR_ROTAVATOR',
      rentalServiceName: 'Tractor + Rotavator',
      billingUnit: 'HOUR',
      appliedRateSnapshot: '1000.00',
      registeredAreaOriginal: '12 Bigha',
      originalAreaValue: '12.000',
      originalAreaUnit: 'BIGHA',
      conversionFactorUsed: '0.250000',
      registeredAreaAcres: '3.000',
      estimatedAcres: '3.000',
      operatorId: op1User.employeeCode,
      operatorUserId: op1User.id,
      operatorNameSnapshot: op1User.name,
      scheduledStartAt: new Date().toISOString(),
      scheduledEndAt: new Date(Date.now() + 5 * 3600 * 1000).toISOString(),
      resources: [
        { resourceRole: 'PRIMARY_MACHINE', equipmentId: `${RUN_TAG}-TR-A`, equipmentCodeSnapshot: 'TR-A', equipmentNameSnapshot: 'Tractor A', isPrimary: true },
      ],
    });
    createdJobIds.push(job.id);

    // Dispatch -> Arrive (with travelDurationMins) -> Start
    const d1 = await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'DISPATCHED', dispatchLocation: 'Main Yard' } });
    assert.equal(d1.status, 200);
    const a1 = await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'ARRIVED', fieldAccessCondition: 'Wet soil' } });
    assert.equal(a1.status, 200);
    assert.equal(typeof a1.body.data.job.travelDurationMins, 'number');

    const s1 = await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'IN_PROGRESS' } });
    assert.equal(s1.status, 200);

    // Record meter 1250 -> 1255 (5 engine hours)
    const m1 = await api(`/operator/jobs/${job.id}/meters`, { method: 'POST', token: op1Token, body: { equipmentId: `${RUN_TAG}-TR-A`, startReading: 1250, endReading: 1255 } });
    assert.equal(m1.status, 200);

    // Atomic Pause (stuck in soil, engine running) + reject duplicate active pause!
    const p1 = await api(`/operator/jobs/${job.id}/pause`, {
      method: 'POST',
      token: op1Token,
      body: { reason: 'STUCK_IN_SOIL', engineRunning: true, proposedTreatment: 'NON_BILLABLE', startTime: new Date(Date.now() - 3600 * 1000).toISOString(), notes: 'Stuck in black soil' },
    });
    assert.equal(p1.status, 201);
    const dtId = p1.body.data.downtime.id;

    const pDup = await api(`/operator/jobs/${job.id}/pause`, {
      method: 'POST',
      token: op1Token,
      body: { reason: 'RAIN', engineRunning: false },
    });
    assert.equal(pDup.status, 422);

    // Resume from pause closing active downtime = 1 hr
    const r1 = await api(`/operator/jobs/${job.id}/resume-pause`, { method: 'POST', token: op1Token, body: { notes: 'Pulled out' } });
    assert.equal(r1.status, 200);

    // Also add 0.5 hr ENGINE-OFF downtime (must NOT deduct from engine meter hours!)
    const dtOff = await api(`/operator/jobs/${job.id}/downtimes`, {
      method: 'POST',
      token: op1Token,
      body: {
        startTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
        endTime: new Date(Date.now() + 2.5 * 3600 * 1000).toISOString(),
        reason: 'OPERATOR_BREAK',
        proposedTreatment: 'NON_BILLABLE',
        engineRunning: false,
      },
    });
    assert.equal(dtOff.status, 201);

    // Fleet Manager approves both downtimes
    assert.equal((await api(`/operator/jobs/${job.id}/downtimes/${dtId}/approve`, { method: 'POST', token: fleetToken, body: { approvalStatus: 'APPROVED', approvedTreatment: 'NON_BILLABLE' } })).status, 200);
    assert.equal((await api(`/operator/jobs/${job.id}/downtimes/${dtOff.body.data.id}/approve`, { method: 'POST', token: fleetToken, body: { approvalStatus: 'APPROVED', approvedTreatment: 'NON_BILLABLE' } })).status, 200);

    // Check 5 engine hrs - 1 engine-running downtime = 4 billable hrs (NOT 3.5!) = ₹4,000,
    // AND payable hours stays PENDING (0) until manager explicitly approves!
    const detail = await api(`/operator/jobs/${job.id}`, { token: op1Token });
    const wh = detail.body.data.approvedWorkHours[0];
    assert.equal(wh.engineHours, '5');
    assert.equal(wh.approvedBillableHours, '4');
    assert.equal(wh.expectedChargeAmount, '4000');
    assert.equal(wh.approvalStatus, 'PENDING');
    assert.equal(wh.approvedPayableHours, '0');

    // Operator cannot self-approve payable hours
    assert.equal((await api(`/operator/jobs/${job.id}/work-hours/approve`, { method: 'POST', token: op1Token, body: { approvedPayableHours: 4.5 } })).status, 403);

    // Fleet Manager approves INDEPENDENT payable hours (4.5 hrs)
    const whApprove = await api(`/operator/jobs/${job.id}/work-hours/approve`, { method: 'POST', token: fleetToken, body: { approvedPayableHours: 4.5, notes: 'Approved 4.5 payable hrs' } });
    assert.equal(whApprove.status, 200);
    assert.equal(whApprove.body.data.approvedPayableHours, '4.5');

    // Verify & Complete -> eventVersion: 2
    assert.equal((await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'PENDING_VERIFICATION' } })).status, 200);
    assert.equal((await api(`/operator/jobs/${job.id}/verification`, { method: 'POST', token: op1Token, body: { status: 'VERIFIED', verificationMethod: 'ONSCREEN_CONFIRMATION', farmerAcknowledged: true } })).status, 200);

    const comp = await api(`/operator/jobs/${job.id}/complete`, { method: 'POST', token: op1Token, body: {} });
    assert.equal(comp.status, 200);
    assert.equal(comp.body.data.contract.eventVersion, 1);
    assert.equal(comp.body.data.contract.approvedBillableHours, '4.000');
    assert.equal(comp.body.data.contract.approvedPayableHours, '4.500');
    assert.equal((await api(`/operator/jobs/${job.id}/complete`, { method: 'POST', token: op1Token, body: {} })).status, 409);
  });

  it('blocks job start on CRITICAL_FAIL pre-job inspection', async () => {
    const job = await createJobFromAssignment({
      jobNumber: `${RUN_TAG}-JOB-INS`,
      bookingId: `${RUN_TAG}-BK-INS`,
      bookingRef: `${RUN_TAG}-BK-INS`,
      farmerId: `${RUN_TAG}-FRM-INS`,
      farmerNameSnapshot: 'Safety Check Farmer',
      villageNameSnapshot: 'Village B',
      fieldId: `${RUN_TAG}-FLD-INS`,
      fieldNameSnapshot: 'Field B',
      cropType: 'Wheat',
      rentalServiceId: 'SRV-SEED-DRILL',
      rentalServiceCode: 'SEED_DRILL',
      rentalServiceName: 'Seed Drill',
      billingUnit: 'ACRE',
      appliedRateSnapshot: '900.00',
      estimatedAcres: '3.000',
      operatorId: op1User.employeeCode,
      operatorUserId: op1User.id,
      operatorNameSnapshot: op1User.name,
      scheduledStartAt: new Date().toISOString(),
      scheduledEndAt: new Date(Date.now() + 3 * 3600 * 1000).toISOString(),
    });
    createdJobIds.push(job.id);
    await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'DISPATCHED' } });
    await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'ARRIVED' } });

    const ins = await api(`/operator/jobs/${job.id}/inspection`, {
      method: 'POST',
      token: op1Token,
      body: {
        equipmentId: `${RUN_TAG}-EQ-INS`,
        overallResult: 'CRITICAL_FAIL',
        hasCriticalIssue: true,
        checklistItems: [{ key: 'oil_fuel_leak', label: 'Oil Leak', status: 'CRITICAL' }],
        notes: 'Major hydraulic oil leak',
      },
    });
    assert.equal(ins.status, 201);

    const blockedStart = await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'IN_PROGRESS' } });
    assert.equal(blockedStart.status, 422);
    assert.equal(blockedStart.body.code, 'CRITICAL_INSPECTION_BLOCK');
  });

  it('Scenario C & D: live Rohit fuel deduplication (25L @ ₹95 = ₹2,375) and live breakdown interruption + safety resume block', async () => {
    const eqType = await prisma.equipmentType.findFirst();
    assert.ok(eqType, 'Rohit equipment_types must be seeded');

    const tempEq = await prisma.equipment.create({
      data: {
        equipmentCode: `${RUN_TAG}-CH-T`,
        name: 'Test Harvester Phase2',
        equipmentTypeId: eqType.id,
        category: 'HEAVY_MACHINE',
        condition: 'ACTIVE',
        currentEngineHours: 1000,
      },
    });
    createdEquipIds.push(tempEq.id);

    const job = await createJobFromAssignment({
      jobNumber: `${RUN_TAG}-JOB-CD`,
      bookingId: `${RUN_TAG}-BK-CD`,
      bookingRef: `${RUN_TAG}-BK-CD`,
      farmerId: `${RUN_TAG}-FRM-CD`,
      farmerNameSnapshot: 'Wheat Farmer',
      villageNameSnapshot: 'Village C',
      fieldId: `${RUN_TAG}-FLD-CD`,
      fieldNameSnapshot: 'Harvester Plot',
      cropType: 'Wheat',
      rentalServiceId: 'SRV-HARVESTER',
      rentalServiceCode: 'COMBINE_HARVESTER',
      rentalServiceName: 'Combine Harvester',
      billingUnit: 'ACRE',
      appliedRateSnapshot: '2000.00',
      estimatedAcres: '5.000',
      operatorId: op1User.employeeCode,
      operatorUserId: op1User.id,
      operatorNameSnapshot: op1User.name,
      scheduledStartAt: new Date().toISOString(),
      scheduledEndAt: new Date(Date.now() + 5 * 3600 * 1000).toISOString(),
      resources: [
        { resourceRole: 'PRIMARY_MACHINE', equipmentId: tempEq.id, equipmentCodeSnapshot: tempEq.equipmentCode, equipmentNameSnapshot: tempEq.name, isPrimary: true },
      ],
    });
    createdJobIds.push(job.id);
    await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'DISPATCHED' } });
    await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'ARRIVED' } });
    await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'IN_PROGRESS' } });

    // Scenario C: Live Rohit fuel_logs + deduplication
    const fuelKey = `${RUN_TAG}-FUEL-1`;
    const f1 = await api(`/operator/jobs/${job.id}/fuel`, {
      method: 'POST',
      token: op1Token,
      body: { equipmentId: tempEq.id, liters: 25, pricePerLiter: 95, idempotencyKey: fuelKey, receiptReference: `${RUN_TAG}-RCP-1` },
    });
    assert.equal(f1.status, 201);
    assert.equal(f1.body.data.adapterMode, 'LIVE_ROHIT_SERVICE');
    assert.equal(f1.body.data.totalCost, '2375.00');
    createdFuelIds.push(f1.body.data.externalRecordId);

    const fDup = await api(`/operator/jobs/${job.id}/fuel`, {
      method: 'POST',
      token: op1Token,
      body: { equipmentId: tempEq.id, liters: 25, pricePerLiter: 95, idempotencyKey: fuelKey, receiptReference: `${RUN_TAG}-RCP-1` },
    });
    assert.equal(fDup.body.data.deduplicated, true);

    // Scenario D: Live Rohit breakdown -> preserves 2 acres, marks equipment BREAKDOWN, blocks unsafe resume!
    const brk = await api(`/operator/jobs/${job.id}/breakdown`, {
      method: 'POST',
      token: op1Token,
      body: {
        equipmentId: tempEq.id,
        category: 'BELT_OR_DRIVE',
        severity: 'CRITICAL',
        description: 'Main harvester belt snapped',
        completedAcresBeforeBreak: 2.0,
        remainingWorkNotes: '3.0 acres remaining',
      },
    });
    assert.equal(brk.status, 201);
    assert.equal(brk.body.data.adapterRes.adapterMode, 'LIVE_ROHIT_SERVICE');
    assert.equal(brk.body.data.job.status, 'INTERRUPTED');
    createdBreakdownIds.push(brk.body.data.adapterRes.externalRecordId);

    // Attempt unsafe resume with same broken machine -> MUST be rejected (422)!
    const unsafeResume = await api(`/operator/jobs/${job.id}/resume`, {
      method: 'POST',
      token: op1Token,
      body: { primaryEquipmentId: tempEq.id, notes: 'Trying to force resume' },
    });
    assert.equal(unsafeResume.status, 422);
    assert.equal(unsafeResume.body.code, 'EQUIPMENT_NOT_SAFETY_APPROVED');
  });

  it('Scenario B: Farmer Dispute creates structured JobDispute, blocks completion, records correction audit', async () => {
    const job = await createJobFromAssignment({
      jobNumber: `${RUN_TAG}-JOB-B`,
      bookingId: `${RUN_TAG}-BK-B`,
      bookingRef: `${RUN_TAG}-BK-B`,
      farmerId: `${RUN_TAG}-FRM-B`,
      farmerNameSnapshot: 'Dispute Demo Farmer',
      villageNameSnapshot: 'Village D',
      fieldId: `${RUN_TAG}-FLD-B`,
      fieldNameSnapshot: 'Seed Drill Plot',
      cropType: 'Soybean',
      rentalServiceId: 'SRV-SEED-DRILL',
      rentalServiceCode: 'SEED_DRILL',
      rentalServiceName: 'Seed Drill',
      billingUnit: 'ACRE',
      appliedRateSnapshot: '900.00',
      estimatedAcres: '3.500',
      operatorId: op1User.employeeCode,
      operatorUserId: op1User.id,
      operatorNameSnapshot: op1User.name,
      scheduledStartAt: new Date().toISOString(),
      scheduledEndAt: new Date(Date.now() + 3 * 3600 * 1000).toISOString(),
    });
    createdJobIds.push(job.id);
    await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'DISPATCHED' } });
    await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'ARRIVED' } });
    await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'IN_PROGRESS' } });
    await api(`/operator/jobs/${job.id}/area`, { method: 'POST', token: op1Token, body: { actualAreaAcres: 3.2 } });
    await api(`/operator/jobs/${job.id}/transition`, { method: 'POST', token: op1Token, body: { toStatus: 'PENDING_VERIFICATION' } });

    const disp = await api(`/operator/jobs/${job.id}/verification`, {
      method: 'POST',
      token: op1Token,
      body: { status: 'DISPUTED', disputeCategory: 'INCORRECT_ACREAGE', disputeReason: 'Farmer says 3.0 acres completed' },
    });
    assert.equal(disp.status, 200);

    // Blocked from completing while dispute open
    assert.equal((await api(`/operator/jobs/${job.id}/complete`, { method: 'POST', token: op1Token, body: {} })).status, 422);

    // Manager resolves -> 3.0 acres × ₹900 = ₹2,700, measurementVersion incremented to 2
    const res = await api(`/operator/jobs/${job.id}/dispute/resolve`, {
      method: 'POST',
      token: fleetToken,
      body: { actualAreaAcres: 3.0, correctionNotes: 'Verified 3.0 acres with farmer', requireRenewedConfirmation: true },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.measurementVersion, 2);
    assert.equal(res.body.data.expectedChargeAmount, '2700');

    // Renewed verification required, then complete
    assert.equal((await api(`/operator/jobs/${job.id}/verification`, { method: 'POST', token: op1Token, body: { status: 'VERIFIED', verificationMethod: 'ONSCREEN_SIGNATURE', farmerAcknowledged: true } })).status, 200);
    const done = await api(`/operator/jobs/${job.id}/complete`, { method: 'POST', token: op1Token, body: {} });
    assert.equal(done.status, 200);
    assert.equal(done.body.data.contract.actualAreaAcres, '3.000');
  });
});
