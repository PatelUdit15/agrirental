import { PrismaClient, Prisma } from '@prisma/client';
const prisma = new PrismaClient();

const dec = (v) => new Prisma.Decimal(String(v));

async function main() {
  console.log('Seeding Dharti ERP — Inventory & Maintenance baseline data...');

  // 1. Equipment Types
  const typeDefs = [
    { code: 'TRACTOR', name: 'Tractor', category: 'HEAVY_MACHINE', defaultIntervalHrs: dec(250), requiresOperator: true },
    { code: 'ROTAVATOR', name: 'Rotavator', category: 'ATTACHMENT', defaultIntervalHrs: dec(200), requiresOperator: false },
    { code: 'SEED_DRILL', name: 'Seed Drill', category: 'ATTACHMENT', defaultIntervalHrs: dec(150), requiresOperator: false },
    { code: 'COMBINE_HARVESTER', name: 'Combine Harvester', category: 'HEAVY_MACHINE', defaultIntervalHrs: dec(250), requiresOperator: true },
    { code: 'STRAW_REAPER', name: 'Straw Reaper', category: 'ATTACHMENT', defaultIntervalHrs: dec(200), requiresOperator: false },
    { code: 'BATTERY_SPRAYER', name: 'Battery Sprayer', category: 'PORTABLE_TOOL', defaultDailyRate: dec(300), defaultDeposit: dec(1000) },
    { code: 'WATER_PUMP', name: 'Water Pump', category: 'PORTABLE_TOOL', defaultDailyRate: dec(300), defaultDeposit: dec(1000) },
  ];

  const types = {};
  for (const t of typeDefs) {
    types[t.code] = await prisma.equipmentType.upsert({
      where: { code: t.code },
      update: {},
      create: t,
    });
  }

  // 2. Equipment Compatibility (Tractor -> Rotavator, Seed Drill, Straw Reaper)
  const compatPairs = [
    ['TRACTOR', 'ROTAVATOR', 'Standard PTO rotavator hitch'],
    ['TRACTOR', 'SEED_DRILL', '3-point hitch soybean/wheat seed drill'],
    ['TRACTOR', 'STRAW_REAPER', 'High-HP tractor compatible with straw reaper'],
  ];
  for (const [pCode, aCode, notes] of compatPairs) {
    await prisma.equipmentCompatibility.upsert({
      where: {
        primaryTypeId_attachmentTypeId: {
          primaryTypeId: types[pCode].id,
          attachmentTypeId: types[aCode].id,
        },
      },
      update: {},
      create: {
        primaryTypeId: types[pCode].id,
        attachmentTypeId: types[aCode].id,
        notes,
      },
    });
  }

  // 3. Exact baseline fleet from problem statement:
  //    8 Tractors, 5 Seed Drills, 2 Combine Harvesters, 2 Straw Reapers
  //    + Configurable sample Rotavators & Portable Tools (not invented business totals)
  const equipDefs = [];
  for (let i = 1; i <= 8; i++) {
    const code = `EQ-TR-${String(i).padStart(3, '0')}`;
    equipDefs.push({
      equipmentCode: code,
      name: `Tractor ${String(i).padStart(2, '0')}`,
      category: 'HEAVY_MACHINE',
      equipmentTypeId: types.TRACTOR.id,
      manufacturer: i % 2 === 0 ? 'John Deere' : 'Mahindra',
      model: i % 2 === 0 ? '5050D' : '575 DI',
      serialOrRegistrationNo: `MP09-TR-${1000 + i}`,
      initialEngineHours: dec(800 + i * 40),
      currentEngineHours: dec(1200 + i * 35),
      lastServiceEngineHours: dec(1000 + i * 35),
      maintenanceIntervalHours: dec(250),
      condition: 'ACTIVE',
      notes: 'Baseline fleet tractor (1 of 8)',
    });
  }
  for (let i = 1; i <= 5; i++) {
    equipDefs.push({
      equipmentCode: `EQ-SD-${String(i).padStart(3, '0')}`,
      name: `Seed Drill ${String(i).padStart(2, '0')}`,
      category: 'ATTACHMENT',
      equipmentTypeId: types.SEED_DRILL.id,
      manufacturer: 'Landforce',
      model: 'Standard 9-Tyne',
      maintenanceIntervalHours: dec(150),
      currentEngineHours: dec(0),
      lastServiceEngineHours: dec(0),
      condition: 'ACTIVE',
      notes: 'Baseline fleet seed drill (1 of 5)',
    });
  }
  equipDefs.push(
    {
      equipmentCode: 'EQ-CH-001',
      name: 'Combine Harvester 01',
      category: 'HEAVY_MACHINE',
      equipmentTypeId: types.COMBINE_HARVESTER.id,
      manufacturer: 'Preet',
      model: '987',
      serialOrRegistrationNo: 'MP09-CH-2001',
      initialEngineHours: dec(1000),
      currentEngineHours: dec(1580),
      lastServiceEngineHours: dec(1250),
      maintenanceIntervalHours: dec(250),
      condition: 'BREAKDOWN',
      notes: 'Scenario 5 sample: 80 engine hours overdue + broken belt',
    },
    {
      equipmentCode: 'EQ-CH-002',
      name: 'Combine Harvester 02',
      category: 'HEAVY_MACHINE',
      equipmentTypeId: types.COMBINE_HARVESTER.id,
      manufacturer: 'Kartar',
      model: '4000',
      serialOrRegistrationNo: 'MP09-CH-2002',
      initialEngineHours: dec(900),
      currentEngineHours: dec(1380),
      lastServiceEngineHours: dec(1200),
      maintenanceIntervalHours: dec(250),
      condition: 'ACTIVE',
      notes: 'Baseline fleet combine harvester (2 of 2)',
    },
    {
      equipmentCode: 'EQ-SR-001',
      name: 'Straw Reaper 01',
      category: 'ATTACHMENT',
      equipmentTypeId: types.STRAW_REAPER.id,
      manufacturer: 'Landforce',
      model: 'Samrat',
      maintenanceIntervalHours: dec(200),
      condition: 'ACTIVE',
      notes: 'Baseline fleet straw reaper (1 of 2)',
    },
    {
      equipmentCode: 'EQ-SR-002',
      name: 'Straw Reaper 02',
      category: 'ATTACHMENT',
      equipmentTypeId: types.STRAW_REAPER.id,
      manufacturer: 'Fieldking',
      model: 'FKSR-57',
      maintenanceIntervalHours: dec(200),
      condition: 'ACTIVE',
      notes: 'Baseline fleet straw reaper (2 of 2)',
    },
    // Configurable sample Rotavators
    {
      equipmentCode: 'EQ-RT-001',
      name: 'Rotavator 01',
      category: 'ATTACHMENT',
      equipmentTypeId: types.ROTAVATOR.id,
      manufacturer: 'Shaktiman',
      model: 'Regular Light 6ft',
      maintenanceIntervalHours: dec(200),
      condition: 'ACTIVE',
      notes: 'Configurable sample seed rotavator',
    },
    {
      equipmentCode: 'EQ-RT-002',
      name: 'Rotavator 02',
      category: 'ATTACHMENT',
      equipmentTypeId: types.ROTAVATOR.id,
      manufacturer: 'Fieldking',
      model: 'RT-7ft',
      maintenanceIntervalHours: dec(200),
      condition: 'ACTIVE',
      notes: 'Configurable sample seed rotavator',
    },
    // Configurable sample Portable Tools (INR 300/day, INR 1,000 refundable deposit)
    {
      equipmentCode: 'TL-SPR-001',
      name: 'Battery Sprayer 01',
      category: 'PORTABLE_TOOL',
      equipmentTypeId: types.BATTERY_SPRAYER.id,
      manufacturer: 'Realish Agritech',
      model: '12V 16A',
      dailyRate: dec(300),
      securityDeposit: dec(1000),
      condition: 'ACTIVE',
      notes: 'Configurable sample portable tool',
    },
    {
      equipmentCode: 'TL-SPR-002',
      name: 'Battery Sprayer 02',
      category: 'PORTABLE_TOOL',
      equipmentTypeId: types.BATTERY_SPRAYER.id,
      manufacturer: 'Realish Agritech',
      model: '12V 16A',
      dailyRate: dec(300),
      securityDeposit: dec(1000),
      condition: 'ACTIVE',
      notes: 'Configurable sample portable tool',
    },
    {
      equipmentCode: 'TL-SPR-003',
      name: 'Battery Sprayer 03',
      category: 'PORTABLE_TOOL',
      equipmentTypeId: types.BATTERY_SPRAYER.id,
      manufacturer: 'KisanKraft',
      model: 'KK-BBS-199',
      dailyRate: dec(300),
      securityDeposit: dec(1000),
      condition: 'ACTIVE',
      notes: 'Configurable sample portable tool',
    },
    {
      equipmentCode: 'TL-PMP-001',
      name: 'Water Pump 01',
      category: 'PORTABLE_TOOL',
      equipmentTypeId: types.WATER_PUMP.id,
      manufacturer: 'Kirloskar',
      model: 'Chhotu 1HP',
      dailyRate: dec(300),
      securityDeposit: dec(1000),
      condition: 'ACTIVE',
      notes: 'Configurable sample portable tool',
    },
    {
      equipmentCode: 'TL-PMP-002',
      name: 'Water Pump 02',
      category: 'PORTABLE_TOOL',
      equipmentTypeId: types.WATER_PUMP.id,
      manufacturer: 'Kirloskar',
      model: 'Chhotu 1HP',
      dailyRate: dec(300),
      securityDeposit: dec(1000),
      condition: 'ACTIVE',
      notes: 'Configurable sample portable tool',
    }
  );

  const equipmentMap = {};
  for (const eq of equipDefs) {
    equipmentMap[eq.equipmentCode] = await prisma.equipment.upsert({
      where: { equipmentCode: eq.equipmentCode },
      update: {},
      create: eq,
    });
  }

  // 4. Maintenance Schedules (incl. Scenario 5 overdue CH-001: 1250 last, 250 interval, 1580 current -> 80 hrs overdue)
  const scheduleDefs = [
    {
      scheduleCode: 'MS-CH-001',
      equipmentId: equipmentMap['EQ-CH-001'].id,
      maintenanceType: 'PREVENTIVE',
      title: 'Combine Harvester 250-Hr Full Service',
      lastServiceHours: dec(1250),
      intervalHours: dec(250),
      nextDueHours: dec(1500),
      upcomingThreshold: dec(30),
      status: 'OVERDUE',
      assignedMechanic: 'Vikram Singh (Lead Mechanic)',
    },
    {
      scheduleCode: 'MS-CH-002',
      equipmentId: equipmentMap['EQ-CH-002'].id,
      maintenanceType: 'PREVENTIVE',
      title: 'Combine Harvester 250-Hr Full Service',
      lastServiceHours: dec(1200),
      intervalHours: dec(250),
      nextDueHours: dec(1450),
      upcomingThreshold: dec(80),
      status: 'UPCOMING',
      assignedMechanic: 'Mohan Lal (Field Mechanic)',
    },
    {
      scheduleCode: 'MS-TR-001',
      equipmentId: equipmentMap['EQ-TR-001'].id,
      maintenanceType: 'ROUTINE_SERVICE',
      title: 'Tractor Oil & Filter Service',
      lastServiceHours: dec(1035),
      intervalHours: dec(250),
      nextDueHours: dec(1285),
      upcomingThreshold: dec(55),
      status: 'UPCOMING',
      assignedMechanic: 'Vikram Singh (Lead Mechanic)',
    },
  ];
  for (const s of scheduleDefs) {
    await prisma.maintenanceSchedule.upsert({
      where: { scheduleCode: s.scheduleCode },
      update: {},
      create: s,
    });
  }

  // 5. Suppliers
  const sup1 = await prisma.supplier.upsert({
    where: { supplierCode: 'SUP-IND-001' },
    update: {},
    create: {
      supplierCode: 'SUP-IND-001',
      name: 'Malwa Agri Spares Indore',
      contactPerson: 'Ashok Gupta',
      phone: '9826044001',
      address: 'Transport Nagar, Indore, MP',
    },
  });
  const sup2 = await prisma.supplier.upsert({
    where: { supplierCode: 'SUP-IND-002' },
    update: {},
    create: {
      supplierCode: 'SUP-IND-002',
      name: 'Narmada Lubricants & Filters',
      contactPerson: 'Sanjay Jain',
      phone: '9826044002',
      address: 'Dewas Naka, Indore, MP',
    },
  });

  // 6. Spare Parts (exact Scenario 5 stock matrix)
  const partDefs = [
    { partCode: 'SP-BLT-001', name: 'Harvester Belt', category: 'Belts', unit: 'PCS', currentStock: dec(0), minStock: dec(3), reorderQuantity: dec(5), unitCost: dec(1850), supplierId: sup1.id, storageLocation: 'Rack A-1' },
    { partCode: 'SP-OIL-001', name: 'Engine Oil (15W40)', category: 'Lubricants', unit: 'LTR', currentStock: dec(15), minStock: dec(10), reorderQuantity: dec(20), unitCost: dec(320), supplierId: sup2.id, storageLocation: 'Bay B-2' },
    { partCode: 'SP-FLT-001', name: 'Oil Filter', category: 'Filters', unit: 'PCS', currentStock: dec(3), minStock: dec(5), reorderQuantity: dec(10), unitCost: dec(450), supplierId: sup2.id, storageLocation: 'Rack C-1' },
    { partCode: 'SP-FLT-002', name: 'Air Filter', category: 'Filters', unit: 'PCS', currentStock: dec(12), minStock: dec(5), reorderQuantity: dec(8), unitCost: dec(550), supplierId: sup2.id, storageLocation: 'Rack C-2' },
    { partCode: 'SP-HYD-001', name: 'Hydraulic Hose', category: 'Hydraulics', unit: 'PCS', currentStock: dec(2), minStock: dec(4), reorderQuantity: dec(6), unitCost: dec(1200), supplierId: sup1.id, storageLocation: 'Rack D-3' },
  ];
  const parts = {};
  for (const p of partDefs) {
    parts[p.partCode] = await prisma.sparePart.upsert({
      where: { partCode: p.partCode },
      update: {},
      create: p,
    });
  }

  // Link spare part compatibility
  await prisma.sparePartCompatibility.upsert({
    where: {
      sparePartId_equipmentTypeId: {
        sparePartId: parts['SP-BLT-001'].id,
        equipmentTypeId: types.COMBINE_HARVESTER.id,
      },
    },
    update: {},
    create: { sparePartId: parts['SP-BLT-001'].id, equipmentTypeId: types.COMBINE_HARVESTER.id },
  });

  // 7. Scenario 5 sample Breakdown + Repair Task waiting for Harvester Belt
  const brk = await prisma.breakdownReport.upsert({
    where: { breakdownCode: 'BRK-2026-CH01' },
    update: {},
    create: {
      breakdownCode: 'BRK-2026-CH01',
      idempotencyKey: 'seed-brk-ch01',
      equipmentId: equipmentMap['EQ-CH-001'].id,
      reportedByOperatorId: 'OP-001',
      reportedByName: 'Harish Kumar',
      description: 'Main drive belt snapped mid-field during wheat harvesting.',
      severity: 'CRITICAL',
      meterReadingAtBreak: dec(1580),
      locationText: 'Sanwer Village — Main Wheat Field',
      assignedMechanicId: 'MECH-001',
      assignedMechanicName: 'Vikram Singh (Lead Mechanic)',
      estimatedRepairHours: dec(4),
      affectedBookingCount: 3,
    },
  });

  await prisma.repairTask.upsert({
    where: { repairCode: 'REP-2026-CH01' },
    update: {},
    create: {
      repairCode: 'REP-2026-CH01',
      breakdownReportId: brk.id,
      equipmentId: equipmentMap['EQ-CH-001'].id,
      status: 'WAITING_FOR_PARTS',
      assignedMechanicId: 'MECH-001',
      assignedMechanicName: 'Vikram Singh (Lead Mechanic)',
      diagnosis: 'Main drive belt torn; tensioner pulley checked OK.',
      requiredPartsNote: 'Requires 1x Harvester Belt (SP-BLT-001) — currently out of stock.',
      estimatedRepairHours: dec(4),
      labourCost: dec(1200),
      totalCost: dec(1200),
    },
  });

  // 8. Sample Overdue Tool Rental (Scenario 4) with Deposit Liability
  const threeDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
  const twoDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
  const existingOverdue = await prisma.toolRental.findUnique({ where: { rentalCode: 'TRN-2026-SPR1' } });
  if (!existingOverdue) {
    const trn = await prisma.toolRental.create({
      data: {
        rentalCode: 'TRN-2026-SPR1',
        equipmentId: equipmentMap['TL-SPR-001'].id,
        farmerId: 'FRM-1001',
        farmerNameSnapshot: 'Ramesh Patel',
        farmerPhoneSnapshot: '9826011001',
        farmerVillageSnapshot: 'Sanwer',
        checkedOutAt: threeDaysAgo,
        expectedReturnAt: twoDaysAgo,
        plannedDays: 2,
        dailyRateSnapshot: dec(300),
        lateDailyRateSnapshot: dec(300),
        securityDepositAmount: dec(1000),
        plannedRentalCharge: dec(600),
        totalPayableCharge: dec(600),
        status: 'OVERDUE',
        followUpStatus: 'PENDING_CALL',
        followUpNotes: 'Farmer requested extra day during whitefly spray window.',
      },
    });
    await prisma.toolInspection.create({
      data: {
        toolRentalId: trn.id,
        stage: 'CHECKOUT',
        conditionGrade: 'GOOD',
        conditionNotes: 'Tank intact, battery charged 100%',
      },
    });
    await prisma.deposit.create({
      data: {
        depositCode: 'DEP-2026-SPR1',
        toolRentalId: trn.id,
        farmerId: 'FRM-1001',
        amountCollected: dec(1000),
        balanceHeld: dec(1000),
        status: 'HELD',
        notes: 'Refundable security deposit liability (not rental revenue).',
      },
    });
  }

  // 9. Sample Fuel Logs (filling != consumption)
  await prisma.fuelLog.upsert({
    where: { idempotencyKey: 'seed-fuel-tr001-1' },
    update: {},
    create: {
      fuelLogCode: 'FL-2026-0001',
      idempotencyKey: 'seed-fuel-tr001-1',
      equipmentId: equipmentMap['EQ-TR-001'].id,
      jobId: 'JOB-1001',
      operatorId: 'OP-001',
      operatorName: 'Harish Kumar',
      litres: dec(20),
      unitPrice: dec(90),
      totalCost: dec(1800),
      meterReadingAtFill: dec(1235),
      receiptReference: 'DIESEL-IND-881',
      status: 'RECORDED',
      source: 'OPERATOR_PORTAL',
      notes: 'Seeded diesel fill record (filling distinct from consumption).',
    },
  });

  // 10. Sample Purchase Order for Harvester Belt
  const existingPo = await prisma.purchaseOrder.findUnique({ where: { poCode: 'PO-2026-BELT1' } });
  if (!existingPo) {
    await prisma.purchaseOrder.create({
      data: {
        poCode: 'PO-2026-BELT1',
        supplierId: sup1.id,
        status: 'ORDERED',
        orderedAt: new Date(),
        expectedDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
        totalAmount: dec(9250),
        notes: 'Urgent replenishment for Combine Harvester CH-001 breakdown',
        items: {
          create: [
            {
              sparePartId: parts['SP-BLT-001'].id,
              orderedQuantity: dec(5),
              receivedQuantity: dec(0),
              unitCost: dec(1850),
              lineTotal: dec(9250),
            },
          ],
        },
      },
    });
  }

  console.log('Seed completed successfully.');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
