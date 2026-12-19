export const ROLES = Object.freeze({
  SUPER_ADMIN: 'SUPER_ADMIN',
  ACCOUNTANT: 'ACCOUNTANT',
  BOOKING_MANAGER: 'BOOKING_MANAGER',
  FLEET_MANAGER: 'FLEET_MANAGER',
  OPERATOR: 'OPERATOR',
  MECHANIC: 'MECHANIC',
  FARMER: 'FARMER',
});

export const ALL_ROLE_CODES = Object.values(ROLES);

export const ROLE_DESCRIPTIONS = Object.freeze({
  SUPER_ADMIN: {
    name: 'Super Admin / Owner',
    description: 'Complete business administration, owner analytics, staff management, RBAC, settings, and finance oversight.',
  },
  ACCOUNTANT: {
    name: 'Accountant',
    description: 'Billing, invoices, payments, digital khata, expenses, payroll, loans/EMI, subsidies, and financial reports.',
  },
  BOOKING_MANAGER: {
    name: 'Booking Manager',
    description: 'Farmer inquiries, bookings, group rates, queue management, and Hindi booking confirmations (Udit module).',
  },
  FLEET_MANAGER: {
    name: 'Fleet Manager',
    description: 'Equipment scheduling, multi-resource allocation, travel buffers, weather rescheduling, inventory, portable tools, security deposits, fuel, maintenance, and spare parts.',
  },
  OPERATOR: {
    name: 'Machine Operator',
    description: 'Assigned field jobs, meter readings, area covered, downtime reporting, and verification (Ritesh module).',
  },
  MECHANIC: {
    name: 'Mechanic',
    description: 'Preventive maintenance, breakdown repairs, inspection sign-off, and spare part consumption (Rohit module).',
  },
  FARMER: {
    name: 'Farmer',
    description: 'Self-service farmer portal for fields, bookings, queue tracking, work verification, tool rentals, invoices, and Digital Khata.',
  },
});

export const STANDARD_SERVICE_RATES = Object.freeze({
  TRACTOR_ROTAVATOR: { code: 'TRACTOR_ROTAVATOR', name: 'Tractor + Rotavator', unit: 'HOUR', rate: '1000.00', includes: 'Operator and diesel included' },
  SEED_DRILL: { code: 'SEED_DRILL', name: 'Seed Drill', unit: 'ACRE', rate: '900.00', includes: 'Tractor and operator included' },
  COMBINE_HARVESTER: { code: 'COMBINE_HARVESTER', name: 'Combine Harvester', unit: 'ACRE', rate: '2000.00', includes: 'Operator included' },
  SMALL_TOOLS: { code: 'SMALL_TOOLS', name: 'Small Tools', unit: 'DAY', rate: '300.00', securityDeposit: '1000.00' },
  STRAW_REAPER: { code: 'STRAW_REAPER', name: 'Straw Reaper', unit: 'ACRE', rate: null, note: 'Configurable rate' },
});

export const OPERATING_EXPENSE_CATEGORIES = [
  'DIESEL',
  'LUBRICANTS',
  'MAINTENANCE',
  'REPAIRS',
  'SPARE_PARTS',
  'OPERATOR_WAGES',
  'TRANSPORTATION',
  'INSURANCE',
  'LOAN_INTEREST',
  'ADMINISTRATIVE',
  'OTHER_OPERATIONAL',
];

export const ALL_EXPENSE_CATEGORIES = [...OPERATING_EXPENSE_CATEGORIES, 'EQUIPMENT_PURCHASE'];

export const SYSTEM_SETTING_DEFAULTS = [
  {
    key: 'business_profile',
    category: 'GENERAL',
    description: 'Organization details printed on invoices, receipts, and reports.',
    value: {
      companyName: 'Dharti Agri Rentals',
      appName: 'Dharti ERP',
      tagline: 'From the first farmer inquiry to the final payment after harvest.',
      city: 'Indore',
      state: 'Madhya Pradesh',
      country: 'India',
      address: 'Indore Region, Madhya Pradesh, India',
      phone: '',
      email: '',
      gstin: '',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    },
  },
  {
    key: 'tax_config',
    category: 'FINANCE',
    description: 'Configurable tax treatment for agricultural equipment hire and ancillary services. Verify applicable GST rules before production.',
    value: {
      agriculturalHireGstRate: 0,
      smallToolsGstRate: 0,
      additionalChargesGstRate: 0,
      defaultExemptEligibleAgriHire: true,
      note: 'Problem statement indicates agricultural machine hire is GST-free; keep configurable and verify applicable tax laws before production.',
    },
  },
  {
    key: 'rental_service_rates',
    category: 'PRICING',
    description: 'Configurable baseline service rates; confirmed booking rate snapshots always override defaults.',
    value: {
      TRACTOR_ROTAVATOR: { label: 'Tractor + Rotavator', unit: 'HOUR', rate: 1000, includesOperator: true, includesDiesel: true },
      SEED_DRILL: { label: 'Seed Drill', unit: 'ACRE', rate: 900, includesOperator: true, includesTractor: true },
      COMBINE_HARVESTER: { label: 'Combine Harvester', unit: 'ACRE', rate: 2000, includesOperator: true },
      STRAW_REAPER: { label: 'Straw Reaper', unit: 'ACRE', rate: null, configurableNote: 'Set agreed rate before confirming bookings.' },
      SMALL_TOOLS: { label: 'Small Tools', unit: 'DAY', rate: 300, refundableDeposit: 1000 },
    },
  },
  {
    key: 'revenue_allocation_policy',
    category: 'FINANCE',
    description: 'Prevents double-counting full rental revenue across tractor and attachment in machine-wise reports.',
    value: {
      mode: 'WEIGHTED',
      primarySharePercent: 60,
      attachmentSharePercent: 40,
      description: 'When a job uses both a primary machine (e.g., tractor) and an attachment (e.g., seed drill/rotavator), line revenue splits 60% / 40%. Total always equals 100%.',
    },
  },
  {
    key: 'payroll_config',
    category: 'HR',
    description: 'Default configurable wage and overtime multiplier for operator payroll calculations.',
    value: {
      defaultHourlyWage: null,
      overtimeMultiplier: 1.5,
      defaultPayPeriodDays: 30,
      note: 'Problem statement does not specify operator wages. Configure an approved hourly rate before generating payroll.',
    },
  },
  {
    key: 'subsidy_config',
    category: 'FINANCE',
    description: 'Configurable defaults for government subsidy claim tracking. Verify scheme rules before production.',
    value: {
      defaultSubsidyPercentage: 40,
      schemeName: 'Harvester Capital Subsidy Claim',
      note: 'Expected subsidies are tracked separately and never counted as cash received until approved and received.',
    },
  },
  {
    key: 'season_config',
    category: 'REPORTING',
    description: 'Defines active reporting season boundaries for Today, This Week, and This Season filters.',
    value: {
      activeSeasonName: 'Rabi 2026-27 (Wheat)',
      kharifStartMonthDay: '06-01',
      kharifEndMonthDay: '10-31',
      rabiStartMonthDay: '11-01',
      rabiEndMonthDay: '04-30',
      defaultCreditDueDays: 30,
    },
  },
  {
    key: 'notification_config',
    category: 'NOTIFICATIONS',
    description: 'Notification delivery adapter settings. Simulated mode never marks messages as delivered to an external carrier.',
    value: {
      smsProvider: 'SIMULATED',
      whatsappProvider: 'SIMULATED',
      emailProvider: 'SIMULATED',
      defaultLanguage: 'hi',
    },
  },
  {
    key: 'spare_parts_accounting_policy',
    category: 'FINANCE',
    description: 'Explicit accounting policy preventing double-counting of spare parts purchases and repair consumption.',
    value: {
      recognitionMethod: 'EXPENSE_ON_CONSUMPTION',
      inventoryPurchaseTreatment: 'ASSET_INVENTORY',
      note: 'Purchase orders increase spare parts inventory asset; operating expense (SPARE_PARTS) is recognized once when parts are issued/consumed on maintenance or repair jobs. Do not ingest both PO purchase and consumption as operating expenses.',
    },
  },
  {
    key: 'utilization_policy',
    category: 'REPORTING',
    description: 'Policy governing scheduled available hours for machine utilization calculations.',
    value: {
      standardDailyAvailableHours: 8,
      excludeMaintenanceHours: true,
      note: 'Utilization (%) = Utilized Hours / (Active Days × Standard Daily Available Hours − Maintenance Downtime Hours). Always labeled clearly in reports.',
    },
  },
  {
    key: 'payment_reminder_policy',
    category: 'NOTIFICATIONS',
    description: 'Configurable payment reminder timing and minimum interval between duplicate reminders.',
    value: {
      daysBeforeDue: 3,
      remindOnDueDate: true,
      followUpIntervalDays: 7,
      daysBeforeMandiDate: 2,
      defaultChannel: 'WHATSAPP',
      defaultLanguage: 'hi',
    },
  },
  {
    key: 'numbering_and_fy_config',
    category: 'FINANCE',
    description: 'Document numbering prefixes and financial year configuration.',
    value: {
      invoicePrefix: 'INV',
      receiptPrefix: 'PAY',
      expensePrefix: 'EXP',
      financialYearStartMonth: 4,
      financialYearLabel: 'FY 2026-27',
    },
  },
];
