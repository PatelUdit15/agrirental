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

  console.log('Seed complete:');
  console.log(`  - Roles: ${ALL_ROLE_CODES.length}`);
  console.log(`  - Permissions: ${PERMISSIONS.length}`);
  console.log(`  - System Settings: ${SYSTEM_SETTING_DEFAULTS.length}`);
  console.log(`  - Notification Templates: ${DEFAULT_TEMPLATES.length}`);
  console.log(`  - Super Admin login: ${adminEmail} (use SEED_DEFAULT_ADMIN_PASSWORD from .env)`);
  console.log(`  - Accountant login: ${acctEmail} (same initial password; change after first login)`);
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
