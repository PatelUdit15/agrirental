import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { ALL_ROLE_CODES, ROLE_DESCRIPTIONS, SYSTEM_SETTING_DEFAULTS } from '../src/config/constants.js';
import { PERMISSIONS, DEFAULT_ROLE_PERMISSIONS } from '../src/config/permissions.js';

dotenv.config();

const prisma = new PrismaClient();

const DEFAULT_TEMPLATES = [
  {
    code: 'BOOKING_CONFIRMED_HI',
    eventType: 'BOOKING_CONFIRMED',
    channel: 'WHATSAPP',
    language: 'hi',
    subject: 'बुकिंग की पुष्टि',
    bodyTemplate:
      'नमस्ते {{farmerName}} जी,\nआपकी {{serviceName}} की बुकिंग सफलतापूर्वक हो गई है।\nबुकिंग नंबर: {{bookingRef}}\nदिनांक: {{date}}\nसमय: {{time}}\nकिराया: {{rateText}}\nधन्यवाद, धरती एग्री रेंटल्स।',
  },
  {
    code: 'WEATHER_RESCHEDULE_HI',
    eventType: 'WEATHER_RESCHEDULE',
    channel: 'WHATSAPP',
    language: 'hi',
    subject: 'मौसम के कारण समय परिवर्तन',
    bodyTemplate:
      'नमस्ते {{farmerName}} जी,\nखेत में नमी/बारिश के कारण आपकी बुकिंग {{bookingRef}} को नई तारीख {{newDate}} के लिए पुनर्निर्धारित किया गया है। आपका कतार क्रम ({{queuePosition}}) सुरक्षित रखा गया है।\nधन्यवाद, धरती एग्री रेंटल्स।',
  },
  {
    code: 'BREAKDOWN_ALERT_HI',
    eventType: 'BREAKDOWN_ALERT',
    channel: 'SMS',
    language: 'hi',
    subject: 'मशीन खराबी सूचना',
    bodyTemplate:
      'सूचना: मशीन {{equipmentCode}} में खराबी आई है ({{reason}})। बुकिंग {{bookingRef}} प्रभावित हो सकती है। हमारी टीम शीघ्र संपर्क करेगी। - धरती एग्री रेंटल्स।',
  },
  {
    code: 'TOOL_RETURN_REMINDER_HI',
    eventType: 'TOOL_RETURN_REMINDER',
    channel: 'WHATSAPP',
    language: 'hi',
    subject: 'उपकरण वापसी अनुस्मारक',
    bodyTemplate:
      'नमस्ते {{farmerName}} जी,\nकृपया किराए पर लिया गया उपकरण {{toolName}} ({{toolRef}}) दिनांक {{dueDate}} तक वापस जमा करें, ताकि विलंब शुल्क न लगे।\nधन्यवाद, धरती एग्री रेंटल्स।',
  },
  {
    code: 'PAYMENT_REMINDER_HI',
    eventType: 'PAYMENT_REMINDER',
    channel: 'WHATSAPP',
    language: 'hi',
    subject: 'भुगतान अनुस्मारक',
    bodyTemplate:
      'नमस्ते {{farmerName}} जी,\nधरती एग्री रेंटल्स में आपका बकाया ₹{{outstandingAmount}} है।{{invoiceText}}\nकृपया अपनी सुविधा अनुसार नकद या UPI से भुगतान करें। धन्यवाद।',
  },
  {
    code: 'PAYMENT_RECEIPT_HI',
    eventType: 'PAYMENT_RECEIPT',
    channel: 'WHATSAPP',
    language: 'hi',
    subject: 'भुगतान रसीद',
    bodyTemplate:
      'नमस्ते {{farmerName}} जी,\nहमें आपका ₹{{amount}} का भुगतान ({{method}}) रसीद संख्या {{paymentNumber}} द्वारा प्राप्त हुआ। शेष बकाया: ₹{{outstandingAmount}}।\nधन्यवाद, धरती एग्री रेंटल्स।',
  },
  {
    code: 'BOOKING_CANCELLED_HI',
    eventType: 'BOOKING_CANCELLED',
    channel: 'WHATSAPP',
    language: 'hi',
    subject: 'बुकिंग रद्द सूचना',
    bodyTemplate:
      'नमस्ते {{farmerName}} जी,\nआपकी बुकिंग {{bookingRef}} रद्द कर दी गई है। कारण: {{reason}}। नई बुकिंग के लिए हमसे संपर्क करें। - धरती एग्री रेंटल्स।',
  },
  {
    code: 'OPERATOR_ASSIGNED_HI',
    eventType: 'OPERATOR_ASSIGNED',
    channel: 'IN_APP',
    language: 'hi',
    subject: 'नया कार्य आवंटन',
    bodyTemplate:
      'ऑपरेटर {{operatorName}}, आपको जॉब {{jobNumber}} ({{serviceName}}, गांव: {{villageName}}) आवंटित किया गया है। समय: {{date}}।',
  },
  {
    code: 'OVERDUE_TOOL_ALERT_HI',
    eventType: 'OVERDUE_TOOL_ALERT',
    channel: 'WHATSAPP',
    language: 'hi',
    subject: 'उपकरण विलंब सूचना',
    bodyTemplate:
      'नमस्ते {{farmerName}} जी,\nआपका किराए पर लिया उपकरण {{toolName}} ({{toolRef}}) {{lateDays}} दिन से लंबित है। कृपया शीघ्र जमा करें। - धरती एग्री रेंटल्स।',
  },
  {
    code: 'MAINTENANCE_REMINDER_EN',
    eventType: 'MAINTENANCE_REMINDER',
    channel: 'IN_APP',
    language: 'en',
    subject: 'Preventive Maintenance Due',
    bodyTemplate:
      'Equipment {{equipmentCode}} ({{equipmentName}}) requires scheduled maintenance at {{engineHours}} engine hours.',
  },
  {
    code: 'MECHANIC_ASSIGNED_EN',
    eventType: 'MECHANIC_ASSIGNED',
    channel: 'IN_APP',
    language: 'en',
    subject: 'Repair Task Assigned',
    bodyTemplate:
      'Mechanic {{mechanicName}}, repair task for {{equipmentCode}} ({{reason}}) has been assigned to you.',
  },
  {
    code: 'SPARE_LOW_STOCK_EN',
    eventType: 'SPARE_LOW_STOCK_ALERT',
    channel: 'IN_APP',
    language: 'en',
    subject: 'Spare Parts Low Stock Alert',
    bodyTemplate:
      'Spare part {{partName}} ({{partCode}}) is low on stock: {{currentStock}} left (minimum: {{minStock}}).',
  },
  {
    code: 'SUBSIDY_STATUS_UPDATE_EN',
    eventType: 'SUBSIDY_STATUS_UPDATE',
    channel: 'IN_APP',
    language: 'en',
    subject: 'Subsidy Claim Status Updated',
    bodyTemplate:
      'Subsidy claim {{claimNumber}} ({{equipmentName}}) status changed to {{status}}. Expected: INR {{expectedAmount}}, Received: INR {{receivedAmount}}.',
  },
  {
    code: 'EMI_DUE_ALERT_EN',
    eventType: 'EMI_DUE_ALERT',
    channel: 'IN_APP',
    language: 'en',
    subject: 'Upcoming Tractor EMI Due',
    bodyTemplate:
      'EMI installment #{{installmentNumber}} for loan {{loanNumber}} ({{equipmentName}}) of INR {{amount}} is due on {{dueDate}}.',
  },
  {
    code: 'PAYMENT_REMINDER_EN',
    eventType: 'PAYMENT_REMINDER',
    channel: 'SMS',
    language: 'en',
    subject: 'Payment Reminder',
    bodyTemplate:
      'Dear {{farmerName}}, your outstanding balance with Dharti Agri Rentals is INR {{outstandingAmount}}.{{invoiceText}} Please pay via Cash or UPI.',
  },
  {
    code: 'JOB_ASSIGNED_HI',
    eventType: 'JOB_ASSIGNED',
    channel: 'IN_APP',
    language: 'hi',
    subject: 'नया फील्ड कार्य आवंटित',
    bodyTemplate:
      'नमस्ते {{operatorName}}, आपको कार्य {{jobNumber}} ({{serviceName}} - {{farmerName}}, {{villageName}}) आवंटित किया गया है। समय: {{scheduleWindow}}।',
  },
  {
    code: 'DISPUTE_ALERT_HI',
    eventType: 'JOB_DISPUTED',
    channel: 'IN_APP',
    language: 'hi',
    subject: 'फील्ड माप पर किसान आपत्ति',
    bodyTemplate:
      'चेतावनी: कार्य {{jobNumber}} ({{farmerName}}) के माप पर किसान द्वारा आपत्ति दर्ज की गई है: {{disputeReason}}। कृपया समीक्षा करें।',
  },
];

async function seed() {
  console.log('Seeding Dharti ERP (Admin & Finance foundation)...');

  // 1. Seed Roles
  const roleMap = new Map();
  for (const code of ALL_ROLE_CODES) {
    const meta = ROLE_DESCRIPTIONS[code];
    const role = await prisma.role.upsert({
      where: { code },
      update: { name: meta.name, description: meta.description, isSystem: true },
      create: { code, name: meta.name, description: meta.description, isSystem: true },
    });
    roleMap.set(code, role);
  }

  // 2. Seed Permissions
  const permMap = new Map();
  for (const perm of PERMISSIONS) {
    const row = await prisma.permission.upsert({
      where: { code: perm.code },
      update: { module: perm.module, description: perm.description },
      create: perm,
    });
    permMap.set(perm.code, row);
  }

  // 3. Seed RolePermissions (only ensure defaults exist without wiping custom overrides if already populated)
  for (const [roleCode, permCodes] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
    const role = roleMap.get(roleCode);
    for (const permCode of permCodes) {
      const perm = permMap.get(permCode);
      if (!role || !perm) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId: perm.id } },
        update: {},
        create: { roleId: role.id, permissionId: perm.id },
      });
    }
  }

  // 4. Seed System Settings (idempotent — preserves customized values)
  for (const setting of SYSTEM_SETTING_DEFAULTS) {
    await prisma.systemSetting.upsert({
      where: { key: setting.key },
      update: { category: setting.category, description: setting.description },
      create: setting,
    });
  }

  // 5. Seed Notification Templates
  for (const tpl of DEFAULT_TEMPLATES) {
    await prisma.notificationTemplate.upsert({
      where: { code: tpl.code },
      update: {
        eventType: tpl.eventType,
        channel: tpl.channel,
        language: tpl.language,
        subject: tpl.subject,
        bodyTemplate: tpl.bodyTemplate,
      },
      create: tpl,
    });
  }

  // 6. Seed Default Super Admin & Staff placeholder accounts (credentials from env or documented dev defaults)
  const adminEmail = process.env.SEED_DEFAULT_ADMIN_EMAIL || 'admin@dhartierp.local';
  const adminPassword = process.env.SEED_DEFAULT_ADMIN_PASSWORD || 'ChangeMe@12345';
  const passwordHash = await bcrypt.hash(adminPassword, 12);

  await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      employeeCode: 'EMP-ADMIN-001',
      name: 'Dharti Owner / Admin',
      email: adminEmail,
      phone: null,
      passwordHash,
      roleId: roleMap.get('SUPER_ADMIN').id,
      isActive: true,
      mustChangePassword: true,
    },
  });

  // Accountant account for role testing
  const acctEmail = 'accountant@dhartierp.local';
  const acctExists = await prisma.user.findUnique({ where: { email: acctEmail } });
  if (!acctExists) {
    await prisma.user.create({
      data: {
        employeeCode: 'EMP-ACCT-001',
        name: 'Dharti Accountant',
        email: acctEmail,
        phone: null,
        passwordHash,
        roleId: roleMap.get('ACCOUNTANT').id,
        isActive: true,
        mustChangePassword: true,
      },
    });
  }

  // Fleet Manager account (for downtime/dispute/meter review testing)
  const fleetEmail = 'fleet@dhartierp.local';
  const fleetUser = await prisma.user.upsert({
    where: { email: fleetEmail },
    update: {},
    create: {
      employeeCode: 'EMP-FLT-001',
      name: 'Rajendra Patel (Fleet Manager)',
      email: fleetEmail,
      phone: '9826000010',
      passwordHash,
      roleId: roleMap.get('FLEET_MANAGER').id,
      isActive: true,
      mustChangePassword: true,
    },
  });

  // Machine Operator accounts (Ritesh module)
  const op1Email = 'operator@dhartierp.local';
  const op1User = await prisma.user.upsert({
    where: { email: op1Email },
    update: {},
    create: {
      employeeCode: 'EMP-OP-001',
      name: 'Mahesh Yadav',
      email: op1Email,
      phone: '9826000101',
      passwordHash,
      roleId: roleMap.get('OPERATOR').id,
      isActive: true,
      mustChangePassword: true,
    },
  });

  const op2Email = 'operator2@dhartierp.local';
  const op2User = await prisma.user.upsert({
    where: { email: op2Email },
    update: {},
    create: {
      employeeCode: 'EMP-OP-002',
      name: 'Suresh Verma',
      email: op2Email,
      phone: '9826000102',
      passwordHash,
      roleId: roleMap.get('OPERATOR').id,
      isActive: true,
      mustChangePassword: true,
    },
  });

  // 7. Seed agreed booking assignments -> Operator Jobs (development seed adapter until Udit's booking UI merges)
  const existingSeedJob = await prisma.job.findUnique({ where: { jobNumber: 'JOB-2026-1001' } });
  if (!existingSeedJob) {
    const now = new Date();
    const todayStart = new Date(now.getTime() + 60 * 60 * 1000);
    const todayEnd = new Date(now.getTime() + 5 * 60 * 60 * 1000);
    const tomorrowStart = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const tomorrowEnd = new Date(now.getTime() + 28 * 60 * 60 * 1000);
    const yesterdayStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const yesterdayEnd = new Date(now.getTime() - 20 * 60 * 60 * 1000);

    // Job 1: Today Assigned (Tractor + Rotavator — Black soil scenario)
    await prisma.job.create({
      data: {
        jobNumber: 'JOB-2026-1001',
        bookingId: 'SEED-BK-1001',
        bookingRef: 'BK-2026-1001',
        farmerId: 'SEED-FRM-1001',
        farmerNameSnapshot: 'Ramesh Patel',
        farmerPhoneSnapshot: '9826011001',
        villageId: 'SEED-VIL-A',
        villageNameSnapshot: 'Village A (Sanwer Road)',
        fieldId: 'SEED-FLD-001',
        fieldNameSnapshot: 'Main Black Soil Plot',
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
        operatorCodeSnapshot: op1User.employeeCode,
        operatorNameSnapshot: op1User.name,
        fieldAccessNotes: 'Enter via east canal bund; avoid south ditch after rain.',
        status: 'ASSIGNED',
        scheduledStartAt: todayStart,
        scheduledEndAt: todayEnd,
        isSeededAssignment: true,
        resources: {
          create: [
            {
              resourceRole: 'PRIMARY_MACHINE',
              equipmentId: 'SEED-EQ-TR001',
              equipmentCodeSnapshot: 'TR-001',
              equipmentNameSnapshot: 'Mahindra Arjun 555 DI',
              isPrimary: true,
            },
            {
              resourceRole: 'ATTACHMENT',
              equipmentId: 'SEED-EQ-RT001',
              equipmentCodeSnapshot: 'RT-001',
              equipmentNameSnapshot: 'Shaktiman Rotavator 6ft',
              isPrimary: false,
            },
            {
              resourceRole: 'OPERATOR',
              operatorId: op1User.employeeCode,
              operatorUserId: op1User.id,
              operatorNameSnapshot: op1User.name,
              isPrimary: true,
            },
          ],
        },
        logs: {
          create: {
            fromStatus: null,
            toStatus: 'ASSIGNED',
            actorId: fleetUser.id,
            actorName: fleetUser.name,
            actorRole: 'FLEET_MANAGER',
            notes: 'Seeded assignment from confirmed booking BK-2026-1001',
          },
        },
      },
    });

    // Job 2: Active IN_PROGRESS (Seed Drill)
    const job2 = await prisma.job.create({
      data: {
        jobNumber: 'JOB-2026-1002',
        bookingId: 'SEED-BK-1002',
        bookingRef: 'BK-2026-1002',
        farmerId: 'SEED-FRM-1002',
        farmerNameSnapshot: 'Kamlesh Choudhary',
        farmerPhoneSnapshot: '9826011002',
        villageId: 'SEED-VIL-B',
        villageNameSnapshot: 'Village B (Depalpur)',
        fieldId: 'SEED-FLD-002',
        fieldNameSnapshot: 'West Highway Plot',
        cropType: 'Soybean',
        rentalServiceId: 'SRV-SEED-DRILL',
        rentalServiceCode: 'SEED_DRILL',
        rentalServiceName: 'Seed Drill',
        billingUnit: 'ACRE',
        appliedRateSnapshot: '900.00',
        registeredAreaOriginal: '10 Bigha',
        registeredAreaAcres: '5.000',
        estimatedAcres: '5.000',
        operatorId: op1User.employeeCode,
        operatorUserId: op1User.id,
        operatorCodeSnapshot: op1User.employeeCode,
        operatorNameSnapshot: op1User.name,
        fieldAccessNotes: 'Farmer waiting near village Hanuman temple.',
        status: 'IN_PROGRESS',
        scheduledStartAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
        scheduledEndAt: new Date(now.getTime() + 2 * 60 * 60 * 1000),
        dispatchedAt: new Date(now.getTime() - 2.5 * 60 * 60 * 1000),
        arrivedAt: new Date(now.getTime() - 2.2 * 60 * 60 * 1000),
        startedAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
        isSeededAssignment: true,
        resources: {
          create: [
            {
              resourceRole: 'PRIMARY_MACHINE',
              equipmentId: 'SEED-EQ-TR002',
              equipmentCodeSnapshot: 'TR-002',
              equipmentNameSnapshot: 'Swaraj 855 FE',
              isPrimary: true,
            },
            {
              resourceRole: 'ATTACHMENT',
              equipmentId: 'SEED-EQ-SD001',
              equipmentCodeSnapshot: 'SD-001',
              equipmentNameSnapshot: 'Landforce 9-Tyne Seed Drill',
              isPrimary: false,
            },
            {
              resourceRole: 'OPERATOR',
              operatorId: op1User.employeeCode,
              operatorUserId: op1User.id,
              operatorNameSnapshot: op1User.name,
              isPrimary: true,
            },
          ],
        },
        segments: {
          create: {
            segmentNumber: 1,
            operatorId: op1User.employeeCode,
            operatorUserId: op1User.id,
            operatorNameSnapshot: op1User.name,
            primaryEquipmentId: 'SEED-EQ-TR002',
            primaryEquipmentCode: 'TR-002',
            attachmentEquipmentId: 'SEED-EQ-SD001',
            status: 'ACTIVE',
            startedAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
          },
        },
        meterReadings: {
          create: {
            equipmentId: 'SEED-EQ-TR002',
            equipmentCodeSnapshot: 'TR-002',
            equipmentNameSnapshot: 'Swaraj 855 FE',
            operatorId: op1User.employeeCode,
            operatorUserId: op1User.id,
            startReading: '1420.000',
            startRecordedAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
          },
        },
      },
    });
    await prisma.jobLog.createMany({
      data: [
        { jobId: job2.id, fromStatus: null, toStatus: 'ASSIGNED', actorId: fleetUser.id, actorName: fleetUser.name, actorRole: 'FLEET_MANAGER', notes: 'Assigned from booking BK-2026-1002' },
        { jobId: job2.id, fromStatus: 'ASSIGNED', toStatus: 'DISPATCHED', actorId: op1User.id, actorName: op1User.name, actorRole: 'OPERATOR', notes: 'Departed yard' },
        { jobId: job2.id, fromStatus: 'DISPATCHED', toStatus: 'ARRIVED', actorId: op1User.id, actorName: op1User.name, actorRole: 'OPERATOR', notes: 'Reached West Highway Plot' },
        { jobId: job2.id, fromStatus: 'ARRIVED', toStatus: 'IN_PROGRESS', actorId: op1User.id, actorName: op1User.name, actorRole: 'OPERATOR', notes: 'Sowing started' },
      ],
    });

    // Job 3: PENDING_VERIFICATION (ready for Hindi farmer confirmation demo)
    await prisma.job.create({
      data: {
        jobNumber: 'JOB-2026-1003',
        bookingId: 'SEED-BK-1003',
        bookingRef: 'BK-2026-1003',
        farmerId: 'SEED-FRM-1003',
        farmerNameSnapshot: 'Harishankar Patidar',
        farmerPhoneSnapshot: '9826011003',
        villageId: 'SEED-VIL-C',
        villageNameSnapshot: 'Village C (Manglia)',
        fieldId: 'SEED-FLD-003',
        fieldNameSnapshot: 'Riverbank Wheat Plot',
        cropType: 'Wheat',
        rentalServiceId: 'SRV-HARVESTER',
        rentalServiceCode: 'COMBINE_HARVESTER',
        rentalServiceName: 'Combine Harvester',
        billingUnit: 'ACRE',
        appliedRateSnapshot: '2000.00',
        registeredAreaOriginal: '8 Bigha',
        registeredAreaAcres: '4.000',
        estimatedAcres: '4.000',
        operatorId: op1User.employeeCode,
        operatorUserId: op1User.id,
        operatorCodeSnapshot: op1User.employeeCode,
        operatorNameSnapshot: op1User.name,
        status: 'PENDING_VERIFICATION',
        scheduledStartAt: yesterdayStart,
        scheduledEndAt: yesterdayEnd,
        dispatchedAt: yesterdayStart,
        arrivedAt: yesterdayStart,
        startedAt: yesterdayStart,
        isSeededAssignment: true,
        resources: {
          create: [
            {
              resourceRole: 'PRIMARY_MACHINE',
              equipmentId: 'SEED-EQ-CH001',
              equipmentCodeSnapshot: 'CH-001',
              equipmentNameSnapshot: 'Kartar 4000 Combine Harvester',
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
        },
        meterReadings: {
          create: {
            equipmentId: 'SEED-EQ-CH001',
            equipmentCodeSnapshot: 'CH-001',
            equipmentNameSnapshot: 'Kartar 4000 Combine Harvester',
            operatorId: op1User.employeeCode,
            operatorUserId: op1User.id,
            startReading: '1580.000',
            endReading: '1584.500',
            engineUsageHours: '4.500',
            startRecordedAt: yesterdayStart,
            endRecordedAt: yesterdayEnd,
          },
        },
        areaMeasurements: {
          create: {
            registeredAreaOriginal: '8 Bigha',
            registeredAreaAcres: '4.000',
            estimatedBookingAcres: '4.000',
            actualAreaAcres: '4.000',
            discrepancyPercent: '0.00',
            requiresReview: false,
            reviewStatus: 'APPROVED',
            recordedById: op1User.id,
          },
        },
        approvedWorkHours: {
          create: {
            operatorId: op1User.employeeCode,
            operatorUserId: op1User.id,
            operatorNameSnapshot: op1User.name,
            engineHours: '4.500',
            elapsedWorkingHours: '4.500',
            totalDowntimeHours: '0.000',
            approvedNonBillableDowntimeHrs: '0.000',
            approvedBillableHours: '4.500',
            approvedPayableHours: '4.500',
            expectedChargeAmount: '8000.00',
            approvalStatus: 'APPROVED',
          },
        },
        verification: {
          create: {
            status: 'PENDING',
            farmerNameSnapshot: 'Harishankar Patidar',
            actualAreaAcres: '4.000',
            approvedBillableHours: '4.500',
            approvedDowntimeHours: '0.000',
            appliedRateSnapshot: '2000.00',
            expectedChargeAmount: '8000.00',
          },
        },
      },
    });

    // Job 4: Upcoming ASSIGNED tomorrow (for Upcoming tab)
    await prisma.job.create({
      data: {
        jobNumber: 'JOB-2026-1004',
        bookingId: 'SEED-BK-1004',
        bookingRef: 'BK-2026-1004',
        farmerId: 'SEED-FRM-1004',
        farmerNameSnapshot: 'Babulal Jat',
        farmerPhoneSnapshot: '9826011004',
        villageId: 'SEED-VIL-D',
        villageNameSnapshot: 'Village D (Hatod)',
        fieldId: 'SEED-FLD-004',
        fieldNameSnapshot: 'North Tubewell Field',
        cropType: 'Wheat',
        rentalServiceId: 'SRV-STRAW-REAPER',
        rentalServiceCode: 'STRAW_REAPER',
        rentalServiceName: 'Straw Reaper',
        billingUnit: 'ACRE',
        appliedRateSnapshot: '1200.00',
        registeredAreaOriginal: '6 Bigha',
        registeredAreaAcres: '3.000',
        estimatedAcres: '3.000',
        operatorId: op1User.employeeCode,
        operatorUserId: op1User.id,
        operatorCodeSnapshot: op1User.employeeCode,
        operatorNameSnapshot: op1User.name,
        status: 'ASSIGNED',
        scheduledStartAt: tomorrowStart,
        scheduledEndAt: tomorrowEnd,
        isSeededAssignment: true,
        resources: {
          create: [
            {
              resourceRole: 'PRIMARY_MACHINE',
              equipmentId: 'SEED-EQ-TR001',
              equipmentCodeSnapshot: 'TR-001',
              equipmentNameSnapshot: 'Mahindra Arjun 555 DI',
              isPrimary: true,
            },
            {
              resourceRole: 'ATTACHMENT',
              equipmentId: 'SEED-EQ-SR001',
              equipmentCodeSnapshot: 'SR-001',
              equipmentNameSnapshot: 'Landforce Straw Reaper',
              isPrimary: false,
            },
            {
              resourceRole: 'OPERATOR',
              operatorId: op1User.employeeCode,
              operatorUserId: op1User.id,
              operatorNameSnapshot: op1User.name,
              isPrimary: true,
            },
          ],
        },
      },
    });

    // Job 5: Operator 2's job (for strict cross-operator record authorization testing)
    await prisma.job.create({
      data: {
        jobNumber: 'JOB-2026-1005',
        bookingId: 'SEED-BK-1005',
        bookingRef: 'BK-2026-1005',
        farmerId: 'SEED-FRM-1005',
        farmerNameSnapshot: 'Mohanlal Sharma',
        farmerPhoneSnapshot: '9826011005',
        villageId: 'SEED-VIL-A',
        villageNameSnapshot: 'Village A (Sanwer Road)',
        fieldId: 'SEED-FLD-005',
        fieldNameSnapshot: 'East Orchard Edge',
        cropType: 'Soybean',
        rentalServiceId: 'SRV-ROTAVATOR',
        rentalServiceCode: 'TRACTOR_ROTAVATOR',
        rentalServiceName: 'Tractor + Rotavator',
        billingUnit: 'HOUR',
        appliedRateSnapshot: '1000.00',
        registeredAreaOriginal: '4 Bigha',
        registeredAreaAcres: '2.000',
        estimatedAcres: '2.000',
        operatorId: op2User.employeeCode,
        operatorUserId: op2User.id,
        operatorCodeSnapshot: op2User.employeeCode,
        operatorNameSnapshot: op2User.name,
        status: 'ASSIGNED',
        scheduledStartAt: todayStart,
        scheduledEndAt: todayEnd,
        isSeededAssignment: true,
        resources: {
          create: [
            {
              resourceRole: 'PRIMARY_MACHINE',
              equipmentId: 'SEED-EQ-TR003',
              equipmentCodeSnapshot: 'TR-003',
              equipmentNameSnapshot: 'John Deere 5310',
              isPrimary: true,
            },
            {
              resourceRole: 'OPERATOR',
              operatorId: op2User.employeeCode,
              operatorUserId: op2User.id,
              operatorNameSnapshot: op2User.name,
              isPrimary: true,
            },
          ],
        },
      },
    });
  }

  console.log('Seed complete:');
  console.log(`  - Roles: ${ALL_ROLE_CODES.length}`);
  console.log(`  - Permissions: ${PERMISSIONS.length}`);
  console.log(`  - System Settings: ${SYSTEM_SETTING_DEFAULTS.length}`);
  console.log(`  - Notification Templates: ${DEFAULT_TEMPLATES.length}`);
  console.log(`  - Super Admin login: ${adminEmail} (use SEED_DEFAULT_ADMIN_PASSWORD from .env)`);
  console.log(`  - Accountant login: ${acctEmail} (same initial password; change after first login)`);
  console.log(`  - Fleet Manager login: ${fleetEmail} (same initial password; change after first login)`);
  console.log(`  - Operator 1 login: ${op1Email} (same initial password; change after first login)`);
  console.log(`  - Operator 2 login: ${op2Email} (same initial password; change after first login)`);
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
