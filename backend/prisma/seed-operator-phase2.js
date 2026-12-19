import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

dotenv.config();
const prisma = new PrismaClient();

async function main() {
  console.log('Seeding deterministic Phase 2 operator demo scenarios...');

  const op1 = await prisma.user.findUnique({ where: { email: 'operator@dhartierp.local' } });
  const fleet = await prisma.user.findUnique({ where: { email: 'fleet@dhartierp.local' } });
  if (!op1 || !fleet) {
    throw new Error('Run base seed first (npm run prisma:seed) so operator@dhartierp.local and fleet@dhartierp.local exist.');
  }

  const tr1 = await prisma.equipment.findFirst({ where: { equipmentCode: 'EQ-TR-001' } });
  const ch2 = await prisma.equipment.findFirst({ where: { equipmentCode: 'EQ-CH-002' } });

  const now = new Date();

  // Scenario A — Tractor Stuck in Black Soil (ready to execute/pause/verify)
  const existsA = await prisma.job.findUnique({ where: { jobNumber: 'DEMO-BLACK-SOIL-A' } });
  if (!existsA) {
    await prisma.job.create({
      data: {
        jobNumber: 'DEMO-BLACK-SOIL-A',
        bookingId: 'DEMO-BK-BLACK-SOIL',
        bookingRef: 'BK-DEMO-A',
        farmerId: 'DEMO-FRM-RAMESH',
        farmerNameSnapshot: 'Ramesh Patel (Demo A)',
        farmerPhoneSnapshot: '9826099001',
        villageNameSnapshot: 'Village A (Sanwer Road)',
        fieldId: 'DEMO-FLD-A',
        fieldNameSnapshot: 'Black Soil Plot (12 Bigha)',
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
        estimatedDurationMins: 240,
        specialInstructions: 'Demo Scenario A: Start at 1250 hrs, pause 1 hr stuck in soil (engine running), end at 1255 hrs -> 4 billable hrs (₹4,000).',
        operatorId: op1.employeeCode,
        operatorUserId: op1.id,
        operatorCodeSnapshot: op1.employeeCode,
        operatorNameSnapshot: op1.name,
        status: 'ARRIVED',
        scheduledStartAt: new Date(now.getTime() - 30 * 60 * 1000),
        scheduledEndAt: new Date(now.getTime() + 4 * 60 * 60 * 1000),
        dispatchedAt: new Date(now.getTime() - 60 * 60 * 1000),
        arrivedAt: new Date(now.getTime() - 30 * 60 * 1000),
        travelDurationMins: 30,
        assignmentIdempotencyKey: 'demo-seed-scenario-a',
        isSeededAssignment: true,
        resources: {
          create: [
            {
              resourceRole: 'PRIMARY_MACHINE',
              equipmentId: tr1?.id || 'DEMO-EQ-TR001',
              equipmentCodeSnapshot: tr1?.equipmentCode || 'EQ-TR-001',
              equipmentNameSnapshot: tr1?.name || 'Tractor 01',
              isPrimary: true,
            },
            {
              resourceRole: 'OPERATOR',
              operatorId: op1.employeeCode,
              operatorUserId: op1.id,
              operatorNameSnapshot: op1.name,
              isPrimary: true,
            },
          ],
        },
        statusHistories: {
          create: [
            { jobNumber: 'DEMO-BLACK-SOIL-A', fromStatus: null, toStatus: 'ASSIGNED', performedBy: fleet.id, actorName: fleet.name, actorRole: 'FLEET_MANAGER', notes: 'Scenario A seeded' },
            { jobNumber: 'DEMO-BLACK-SOIL-A', fromStatus: 'ASSIGNED', toStatus: 'DISPATCHED', performedBy: op1.id, actorName: op1.name, actorRole: 'OPERATOR', notes: 'Dispatched from yard' },
            { jobNumber: 'DEMO-BLACK-SOIL-A', fromStatus: 'DISPATCHED', toStatus: 'ARRIVED', performedBy: op1.id, actorName: op1.name, actorRole: 'OPERATOR', notes: 'Arrived at wet black soil field' },
          ],
        },
      },
    });
  }

  // Scenario D — Harvester 5-acre job mapped to real Rohit EQ-CH-002 (ACTIVE)
  const existsD = await prisma.job.findUnique({ where: { jobNumber: 'DEMO-HARVEST-D' } });
  if (!existsD) {
    await prisma.job.create({
      data: {
        jobNumber: 'DEMO-HARVEST-D',
        bookingId: 'DEMO-BK-HARVEST-D',
        bookingRef: 'BK-DEMO-D',
        farmerId: 'DEMO-FRM-SURESH',
        farmerNameSnapshot: 'Suresh Patidar (Demo D)',
        farmerPhoneSnapshot: '9826099004',
        villageNameSnapshot: 'Village C (Manglia)',
        fieldId: 'DEMO-FLD-D',
        fieldNameSnapshot: 'Wheat Harvest 5 Acre Plot',
        cropType: 'Wheat',
        rentalServiceId: 'SRV-HARVESTER',
        rentalServiceCode: 'COMBINE_HARVESTER',
        rentalServiceName: 'Combine Harvester',
        billingUnit: 'ACRE',
        appliedRateSnapshot: '2000.00',
        registeredAreaOriginal: '10 Bigha',
        originalAreaValue: '10.000',
        originalAreaUnit: 'BIGHA',
        conversionFactorUsed: '0.500000',
        registeredAreaAcres: '5.000',
        estimatedAcres: '5.000',
        estimatedDurationMins: 300,
        specialInstructions: 'Demo Scenario C & D: Record fuel (25L @ ₹95 = ₹2,375) or report breakdown after 2.0 acres.',
        operatorId: op1.employeeCode,
        operatorUserId: op1.id,
        operatorCodeSnapshot: op1.employeeCode,
        operatorNameSnapshot: op1.name,
        status: 'IN_PROGRESS',
        scheduledStartAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
        scheduledEndAt: new Date(now.getTime() + 3 * 60 * 60 * 1000),
        dispatchedAt: new Date(now.getTime() - 2.5 * 60 * 60 * 1000),
        arrivedAt: new Date(now.getTime() - 2.2 * 60 * 60 * 1000),
        startedAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
        assignmentIdempotencyKey: 'demo-seed-scenario-d',
        isSeededAssignment: true,
        resources: {
          create: [
            {
              resourceRole: 'PRIMARY_MACHINE',
              equipmentId: ch2?.id || 'DEMO-EQ-CH002',
              equipmentCodeSnapshot: ch2?.equipmentCode || 'EQ-CH-002',
              equipmentNameSnapshot: ch2?.name || 'Combine Harvester 02',
              isPrimary: true,
            },
            {
              resourceRole: 'OPERATOR',
              operatorId: op1.employeeCode,
              operatorUserId: op1.id,
              operatorNameSnapshot: op1.name,
              isPrimary: true,
            },
          ],
        },
      },
    });
  }

  console.log('Phase 2 demo scenarios seeded cleanly (DEMO-BLACK-SOIL-A, DEMO-HARVEST-D).');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
