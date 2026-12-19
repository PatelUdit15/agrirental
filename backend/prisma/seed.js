import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding Dharti Agri Rentals (Udit Booking & Fleet module)...');

  // 1. Villages near Indore, MP
  const villageSeeds = [
    { code: 'VIL-IND-01', name: 'Sanwer', district: 'Indore', tehsil: 'Sanwer', pincode: '453551' },
    { code: 'VIL-IND-02', name: 'Depalpur', district: 'Indore', tehsil: 'Depalpur', pincode: '453115' },
    { code: 'VIL-IND-03', name: 'Hatod', district: 'Indore', tehsil: 'Hatod', pincode: '453111' },
    { code: 'VIL-IND-04', name: 'Kampel', district: 'Indore', tehsil: 'Indore', pincode: '452020' },
    { code: 'VIL-IND-05', name: 'Rau', district: 'Indore', tehsil: 'Rau', pincode: '453331' },
    { code: 'VIL-IND-06', name: 'Baroli', district: 'Indore', tehsil: 'Sanwer', pincode: '453555' },
    { code: 'VIL-DEW-01', name: 'Kshipra', district: 'Dewas', tehsil: 'Dewas', pincode: '455001' },
    { code: 'VIL-UJJ-01', name: 'Ujjain Rural', district: 'Ujjain', tehsil: 'Ujjain', pincode: '456001' },
  ];

  const villages = {};
  for (const v of villageSeeds) {
    villages[v.name] = await prisma.village.upsert({
      where: { code: v.code },
      update: { name: v.name, district: v.district, tehsil: v.tehsil, pincode: v.pincode },
      create: v,
    });
  }

  // 2. District-specific configurable Unit Conversions (NO universal bigha assumption!)
  const conversionSeeds = [
    { district: 'Indore', unit: 'ACRE', toAcreFactor: '1.000000', label: 'Standard Acre' },
    { district: 'Indore', unit: 'BIGHA', toAcreFactor: '0.625000', label: 'Indore Local Bigha (Configurable)' },
    { district: 'Indore', unit: 'HECTARE', toAcreFactor: '2.471054', label: 'Standard Hectare' },
    { district: 'Indore', unit: 'SQUARE_METER', toAcreFactor: '0.000247', label: 'Square Meter' },
    { district: 'Dewas', unit: 'ACRE', toAcreFactor: '1.000000', label: 'Standard Acre' },
    { district: 'Dewas', unit: 'BIGHA', toAcreFactor: '0.562500', label: 'Dewas Local Bigha (Configurable)' },
    { district: 'Ujjain', unit: 'ACRE', toAcreFactor: '1.000000', label: 'Standard Acre' },
    { district: 'Ujjain', unit: 'BIGHA', toAcreFactor: '0.500000', label: 'Ujjain Local Bigha (Configurable)' },
  ];

  for (const c of conversionSeeds) {
    const existing = await prisma.unitConversion.findFirst({
      where: { district: c.district, unit: c.unit, isActive: true },
    });
    if (!existing) {
      await prisma.unitConversion.create({ data: c });
    }
  }

  // 3. Rental Services (exact standard rates from common-rules.md; Straw Reaper unconfigured!)
  const serviceDefs = [
    {
      code: 'SVC-ROTAVATOR',
      name: 'Tractor + Rotavator',
      description: 'Tillage service including tractor, rotavator, operator, and diesel.',
      billingUnit: 'PER_HOUR',
      standardRate: '1000.00',
      includesOperator: true,
      includesFuel: true,
      defaultDepositAmount: null,
      productivityPerHour: '1.00',
      defaultSetupMinutes: 15,
      isRateConfigured: true,
      resources: [
        { resourceKind: 'TRACTOR', quantity: 1, compatibilityTag: 'STD_HP' },
        { resourceKind: 'ROTAVATOR', quantity: 1, compatibilityTag: 'STD_HP' },
        { resourceKind: 'OPERATOR', quantity: 1 },
      ],
    },
    {
      code: 'SVC-SEED-DRILL',
      name: 'Seed Drill',
      description: 'Precision sowing service including tractor and operator.',
      billingUnit: 'PER_ACRE',
      standardRate: '900.00',
      includesOperator: true,
      includesFuel: false,
      defaultDepositAmount: null,
      productivityPerHour: '1.25',
      defaultSetupMinutes: 15,
      isRateConfigured: true,
      resources: [
        { resourceKind: 'TRACTOR', quantity: 1, compatibilityTag: 'STD_HP' },
        { resourceKind: 'SEED_DRILL', quantity: 1, compatibilityTag: 'STD_HP' },
        { resourceKind: 'OPERATOR', quantity: 1 },
      ],
    },
    {
      code: 'SVC-HARVESTER',
      name: 'Combine Harvester',
      description: 'Harvesting service including combine harvester and qualified operator.',
      billingUnit: 'PER_ACRE',
      standardRate: '2000.00',
      includesOperator: true,
      includesFuel: false,
      defaultDepositAmount: null,
      productivityPerHour: '2.00',
      defaultSetupMinutes: 20,
      isRateConfigured: true,
      resources: [
        { resourceKind: 'COMBINE_HARVESTER', quantity: 1 },
        { resourceKind: 'OPERATOR', quantity: 1 },
      ],
    },
    {
      code: 'SVC-SMALL-TOOL',
      name: 'Small Tools',
      description: 'Portable farm tools rental with INR 1,000 refundable security deposit.',
      billingUnit: 'PER_DAY',
      standardRate: '300.00',
      includesOperator: false,
      includesFuel: false,
      defaultDepositAmount: '1000.00',
      productivityPerHour: null,
      defaultSetupMinutes: 10,
      isRateConfigured: true,
      resources: [{ resourceKind: 'SMALL_TOOL', quantity: 1 }],
    },
    {
      code: 'SVC-STRAW-REAPER',
      name: 'Straw Reaper',
      description: 'Post-harvest straw reaping. Rate must be explicitly configured before booking confirmation.',
      billingUnit: 'PER_ACRE',
      standardRate: null, // NEVER invent an unconfigured price!
      includesOperator: true,
      includesFuel: false,
      defaultDepositAmount: null,
      productivityPerHour: '1.50',
      defaultSetupMinutes: 20,
      isRateConfigured: false,
      resources: [
        { resourceKind: 'TRACTOR', quantity: 1, compatibilityTag: 'HIGH_HP' },
        { resourceKind: 'STRAW_REAPER', quantity: 1, compatibilityTag: 'HIGH_HP' },
        { resourceKind: 'OPERATOR', quantity: 1 },
      ],
    },
  ];

  const services = {};
  for (const def of serviceDefs) {
    const { resources, ...svcData } = def;
    const svc = await prisma.rentalService.upsert({
      where: { code: svcData.code },
      update: {},
      create: svcData,
    });
    services[def.code] = svc;
    for (const r of resources) {
      await prisma.serviceResource.upsert({
        where: { serviceId_resourceKind: { serviceId: svc.id, resourceKind: r.resourceKind } },
        update: {},
        create: { serviceId: svc.id, ...r },
      });
    }
  }

  // 4. Equipment references (Rohit dev adapter read model: 8 tractors, 5 seed drills, 2 harvesters, 2 straw reapers + sample rotavators)
  const equipmentSeeds = [
    ...Array.from({ length: 8 }, (_, i) => ({
      code: `TR-0${i + 1}`,
      name: `Tractor #${i + 1} (${i < 3 ? 'High HP' : 'Standard'})`,
      resourceKind: 'TRACTOR',
      compatibilityTag: i < 3 ? 'HIGH_HP' : 'STD_HP',
      homeVillageId: i % 2 === 0 ? villages.Sanwer.id : villages.Depalpur.id,
      engineHours: String(450 + i * 75),
    })),
    ...Array.from({ length: 5 }, (_, i) => ({
      code: `SD-0${i + 1}`,
      name: `Seed Drill #${i + 1}`,
      resourceKind: 'SEED_DRILL',
      compatibilityTag: 'STD_HP',
      homeVillageId: villages.Sanwer.id,
      engineHours: String(120 + i * 25),
    })),
    {
      code: 'CH-01',
      name: 'Combine Harvester #1',
      resourceKind: 'COMBINE_HARVESTER',
      compatibilityTag: null,
      homeVillageId: villages.Hatod.id,
      engineHours: '810',
    },
    {
      code: 'CH-02',
      name: 'Combine Harvester #2',
      resourceKind: 'COMBINE_HARVESTER',
      compatibilityTag: null,
      homeVillageId: villages.Depalpur.id,
      engineHours: '640',
    },
    {
      code: 'SR-01',
      name: 'Straw Reaper #1',
      resourceKind: 'STRAW_REAPER',
      compatibilityTag: 'HIGH_HP',
      homeVillageId: villages.Sanwer.id,
      engineHours: '210',
    },
    {
      code: 'SR-02',
      name: 'Straw Reaper #2',
      resourceKind: 'STRAW_REAPER',
      compatibilityTag: 'HIGH_HP',
      homeVillageId: villages.Depalpur.id,
      engineHours: '180',
    },
    ...Array.from({ length: 4 }, (_, i) => ({
      code: `RT-0${i + 1}`,
      name: `Rotavator #${i + 1}`,
      resourceKind: 'ROTAVATOR',
      compatibilityTag: 'STD_HP',
      homeVillageId: villages.Sanwer.id,
      engineHours: String(190 + i * 30),
    })),
  ];

  const equipmentMap = {};
  for (const eq of equipmentSeeds) {
    equipmentMap[eq.code] = await prisma.extEquipmentRef.upsert({
      where: { code: eq.code },
      update: {},
      create: eq,
    });
  }

  // 5. 10 Operators with skills & shifts
  const operatorNames = [
    'Ramesh Yadav', 'Suresh Chouhan', 'Mahesh Patidar', 'Dinesh Verma', 'Kamlesh Thakur',
    'Rajesh Parmar', 'Vikram Solanki', 'Anil Sharma', 'Pankaj Malviya', 'Gopal Rathore',
  ];
  const operators = [];
  for (let i = 0; i < 10; i++) {
    const code = `OPR-${String(i + 1).padStart(2, '0')}`;
    const extStaffId = `staff-opr-${String(i + 1).padStart(2, '0')}`;
    const op = await prisma.operator.upsert({
      where: { code },
      update: {},
      create: {
        code,
        externalStaffId: extStaffId,
        fullName: operatorNames[i],
        phone: `98260010${String(i + 10)}`,
        homeVillageId: i < 5 ? villages.Sanwer.id : villages.Depalpur.id,
        workingDays: [1, 2, 3, 4, 5, 6],
      },
    });
    operators.push(op);

    // Skills: first 4 can operate harvesters too, all can drive tractors
    const kinds = ['TRACTOR', 'ROTAVATOR', 'SEED_DRILL'];
    if (i < 4) kinds.push('COMBINE_HARVESTER');
    if (i < 6) kinds.push('STRAW_REAPER');
    for (const resourceKind of kinds) {
      await prisma.operatorSkill.upsert({
        where: { operatorId_resourceKind: { operatorId: op.id, resourceKind } },
        update: {},
        create: { operatorId: op.id, resourceKind, proficiencyLevel: i < 3 ? 'SENIOR' : 'QUALIFIED' },
      });
    }

    const existingShift = await prisma.operatorShift.findFirst({ where: { operatorId: op.id } });
    if (!existingShift) {
      await prisma.operatorShift.create({
        data: { operatorId: op.id, shiftName: 'Day Shift', startTime: '06:00', endTime: '20:00' },
      });
    }
  }

  // 6. Village-to-Village Travel Times (bidirectional; leave Ujjain Rural unconfigured to exercise fallback!)
  const travelPairs = [
    ['Sanwer', 'Depalpur', 45, '24.5'],
    ['Sanwer', 'Hatod', 35, '18.2'],
    ['Sanwer', 'Baroli', 20, '9.8'],
    ['Sanwer', 'Kampel', 50, '28.0'],
    ['Sanwer', 'Rau', 55, '31.4'],
    ['Depalpur', 'Hatod', 30, '16.5'],
    ['Hatod', 'Rau', 40, '22.0'],
    ['Kampel', 'Rau', 35, '19.0'],
    ['Sanwer', 'Kshipra', 40, '21.5'],
  ];

  for (const [a, b, mins, km] of travelPairs) {
    await prisma.villageTravelTime.upsert({
      where: {
        originVillageId_destinationVillageId: {
          originVillageId: villages[a].id,
          destinationVillageId: villages[b].id,
        },
      },
      update: {},
      create: {
        originVillageId: villages[a].id,
        destinationVillageId: villages[b].id,
        durationMinutes: mins,
        distanceKm: km,
      },
    });
    await prisma.villageTravelTime.upsert({
      where: {
        originVillageId_destinationVillageId: {
          originVillageId: villages[b].id,
          destinationVillageId: villages[a].id,
        },
      },
      update: {},
      create: {
        originVillageId: villages[b].id,
        destinationVillageId: villages[a].id,
        durationMinutes: mins,
        distanceKm: km,
      },
    });
  }

  // 7. Farmers & Reusable Fields
  const farmerSeeds = [
    {
      code: 'FRM-0001', fullName: 'Harishankar Patidar', phone: '9826111001',
      village: 'Sanwer', address: 'Near Hanuman Mandir, Sanwer', primaryCrop: 'Wheat',
      communicationPreference: 'WHATSAPP',
      fields: [
        { code: 'FLD-0001', name: 'North Canal Plot', originalArea: '8.0000', originalUnit: 'BIGHA', factor: '0.625000', acres: '5.0000', cropType: 'Wheat', accessInstructions: 'Enter via eastern culvert road' },
        { code: 'FLD-0002', name: 'Tubewell East Plot', originalArea: '3.5000', originalUnit: 'ACRE', factor: '1.000000', acres: '3.5000', cropType: 'Soybean', accessInstructions: 'Wide gate near transformer' },
      ],
    },
    {
      code: 'FRM-0002', fullName: 'Babulal Choudhary', phone: '9826111002',
      village: 'Depalpur', address: 'Main Road, Depalpur', primaryCrop: 'Soybean',
      communicationPreference: 'PHONE',
      fields: [
        { code: 'FLD-0003', name: 'West Highway Field', originalArea: '6.0000', originalUnit: 'ACRE', factor: '1.000000', acres: '6.0000', cropType: 'Wheat', accessInstructions: 'Direct approach from SH-27' },
      ],
    },
    {
      code: 'FRM-0003', fullName: 'Devendra Singh', phone: '9826111003',
      village: 'Hatod', address: 'Ward 4, Hatod', primaryCrop: 'Gram',
      communicationPreference: 'WHATSAPP',
      fields: [
        { code: 'FLD-0004', name: 'Riverbed Plot', originalArea: '4.0000', originalUnit: 'BIGHA', factor: '0.625000', acres: '2.5000', cropType: 'Gram', accessInstructions: 'Avoid slope after rain' },
      ],
    },
    {
      code: 'FRM-0004', fullName: 'Kailash Sharma', phone: '9826111004',
      village: 'Kshipra', address: 'Station Road, Kshipra', primaryCrop: 'Wheat',
      communicationPreference: 'SMS',
      fields: [
        { code: 'FLD-0005', name: 'Dewas Border Farm', originalArea: '8.0000', originalUnit: 'BIGHA', factor: '0.562500', acres: '4.5000', cropType: 'Wheat', accessInstructions: 'Turn left after railway crossing' },
      ],
    },
  ];

  const farmers = {};
  const fields = {};
  for (const f of farmerSeeds) {
    const farmer = await prisma.farmer.upsert({
      where: { code: f.code },
      update: {},
      create: {
        code: f.code,
        fullName: f.fullName,
        phone: f.phone,
        villageId: villages[f.village].id,
        address: f.address,
        primaryCrop: f.primaryCrop,
        communicationPreference: f.communicationPreference,
      },
    });
    farmers[f.code] = farmer;
    for (const fl of f.fields) {
      fields[fl.code] = await prisma.field.upsert({
        where: { code: fl.code },
        update: {},
        create: {
          code: fl.code,
          name: fl.name,
          farmerId: farmer.id,
          villageId: villages[f.village].id,
          originalArea: fl.originalArea,
          originalUnit: fl.originalUnit,
          conversionFactor: fl.factor,
          standardizedAcres: fl.acres,
          cropType: fl.cropType,
          accessInstructions: fl.accessInstructions,
        },
      });
    }
  }

  // 8. Farmer Group + Negotiated Rate
  const group = await prisma.farmerGroup.upsert({
    where: { code: 'GRP-SANWER-01' },
    update: {},
    create: {
      code: 'GRP-SANWER-01',
      name: 'Sanwer Krishi Sahakari Samuh',
      villageId: villages.Sanwer.id,
      representativeId: farmers['FRM-0001'].id,
      representativeName: 'Harishankar Patidar',
      representativePhone: '9826111001',
      sarpanchContact: 'Sarpanch Omprakash Patel (9826999001)',
      notes: 'Village group agreement for Rabi harvest season.',
    },
  });

  await prisma.farmerGroupMember.upsert({
    where: { groupId_farmerId: { groupId: group.id, farmerId: farmers['FRM-0001'].id } },
    update: {},
    create: { groupId: group.id, farmerId: farmers['FRM-0001'].id },
  });

  const existingRate = await prisma.groupRate.findFirst({
    where: { groupId: group.id, serviceId: services['SVC-HARVESTER'].id },
  });
  if (!existingRate) {
    await prisma.groupRate.create({
      data: {
        groupId: group.id,
        serviceId: services['SVC-HARVESTER'].id,
        agreedRate: '1850.00',
        billingUnit: 'PER_ACRE',
        effectiveFrom: new Date('2026-10-01T00:00:00Z'),
        effectiveTo: new Date('2027-05-31T23:59:59Z'),
        notes: 'Negotiated group discount of INR 150/acre for Rabi season.',
      },
    });
  }

  // 9. Sample Inquiries (including missed call with ONLY phone + timestamp)
  await prisma.inquiry.upsert({
    where: { code: 'INQ-SEED-001' },
    update: {},
    create: {
      code: 'INQ-SEED-001',
      source: 'MISSED_CALL',
      status: 'NEW',
      phone: '9826555123',
      receivedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      notes: 'Auto-logged missed call awaiting callback.',
    },
  });

  await prisma.inquiry.upsert({
    where: { code: 'INQ-SEED-002' },
    update: {},
    create: {
      code: 'INQ-SEED-002',
      source: 'WHATSAPP_VOICE',
      status: 'FOLLOW_UP',
      phone: '9826111002',
      callerName: 'Babulal Choudhary',
      farmerId: farmers['FRM-0002'].id,
      villageId: villages.Depalpur.id,
      fieldId: fields['FLD-0003'].id,
      requestedServiceId: services['SVC-SEED-DRILL'].id,
      cropType: 'Wheat',
      estimatedQuantity: '6.0000',
      voiceNoteReference: 'voice-note-2026-12-19-depalpur.ogg (SIMULATED)',
      notes: 'Requested sowing next morning before 9 AM.',
      nextFollowUpAt: new Date(Date.now() + 3 * 60 * 60 * 1000),
    },
  });

  // 10. Sample Weather Record (100mm rainfall scenario reference)
  await prisma.weatherRecord.upsert({
    where: { code: 'WTH-SEED-001' },
    update: {},
    create: {
      code: 'WTH-SEED-001',
      villageId: villages.Hatod.id,
      recordedDate: new Date(),
      rainfallMm: '112.50',
      thresholdMm: '100.00',
      cropType: 'Gram',
      condition: 'HEAVY_RAIN',
      impactLevel: 'SEVERE',
      affectedFrom: new Date(Date.now() - 2 * 3600 * 1000),
      affectedTo: new Date(Date.now() + 10 * 3600 * 1000),
      notes: 'Manual weather entry exceeding 100 mm scenario threshold.',
    },
  });

  console.log('Seed completed cleanly!');
  console.log({
    villages: Object.keys(villages).length,
    services: Object.keys(services).length,
    equipment: Object.keys(equipmentMap).length,
    operators: operators.length,
    farmers: Object.keys(farmers).length,
    fields: Object.keys(fields).length,
  });
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

