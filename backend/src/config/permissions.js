import { ROLES } from './constants.js';

export const PERMISSIONS = [
  // Admin & RBAC
  { code: 'admin:dashboard:read', module: 'admin', description: 'View Owner Dashboard and business overview' },
  { code: 'admin:users:read', module: 'admin', description: 'View staff user accounts' },
  { code: 'admin:users:write', module: 'admin', description: 'Create, update, activate/deactivate staff users and reset passwords' },
  { code: 'admin:roles:read', module: 'admin', description: 'View roles and permissions matrix' },
  { code: 'admin:roles:write', module: 'admin', description: 'Update role permission assignments' },
  { code: 'admin:settings:read', module: 'admin', description: 'View system settings and policies' },
  { code: 'admin:settings:write', module: 'admin', description: 'Modify tax, pricing, season, payroll, and allocation policies' },
  { code: 'admin:audit:read', module: 'admin', description: 'View immutable audit logs' },

  // Finance
  { code: 'finance:dashboard:read', module: 'finance', description: 'View Finance Dashboard' },
  { code: 'finance:invoices:read', module: 'finance', description: 'View invoices and printable bills' },
  { code: 'finance:invoices:write', module: 'finance', description: 'Generate invoices, apply adjustments, and issue bills' },
  { code: 'finance:payments:read', module: 'finance', description: 'View payments and receipts' },
  { code: 'finance:payments:write', module: 'finance', description: 'Record payments and allocate across invoices' },
  { code: 'finance:payments:reverse', module: 'finance', description: 'Reverse confirmed payments with audit reason' },
  { code: 'finance:khata:read', module: 'finance', description: 'View farmer Digital Khata and village-wise receivables' },
  { code: 'finance:expenses:read', module: 'finance', description: 'View operating and capital expenses' },
  { code: 'finance:expenses:write', module: 'finance', description: 'Record, approve, and ingest source expenses' },
  { code: 'finance:payroll:read', module: 'finance', description: 'View operator payroll records' },
  { code: 'finance:payroll:write', module: 'finance', description: 'Generate, approve, and pay operator payroll' },
  { code: 'finance:loans:read', module: 'finance', description: 'View tractor loans and EMI schedules' },
  { code: 'finance:loans:write', module: 'finance', description: 'Create loans and record EMI repayments' },
  { code: 'finance:subsidies:read', module: 'finance', description: 'View subsidy claims' },
  { code: 'finance:subsidies:write', module: 'finance', description: 'Create, update, approve, and record subsidy receipts' },
  { code: 'finance:deposits:read', module: 'finance', description: 'View portable tool security deposit liabilities and settlements' },
  { code: 'finance:deposits:write', module: 'finance', description: 'Collect, settle, deduct damage, and confirm refundable deposits' },

  // Reports
  { code: 'reports:read', module: 'reports', description: 'View financial and operational reports' },
  { code: 'reports:export', module: 'reports', description: 'Export reports as CSV' },

  // Notifications
  { code: 'notifications:read', module: 'notifications', description: 'View notification history and templates' },
  { code: 'notifications:send', module: 'notifications', description: 'Trigger notifications via shared adapters' },
  { code: 'notifications:templates:write', module: 'notifications', description: 'Create or update notification templates' },

  // Operator Portal (Ritesh)
  { code: 'operator:jobs:read', module: 'operator', description: 'View assigned field jobs, job history, and operator profile' },
  { code: 'operator:jobs:execute', module: 'operator', description: 'Execute assigned field jobs, record measurements, downtime, photos, verification, fuel, and breakdowns' },
  { code: 'operator:jobs:review', module: 'operator', description: 'Approve downtime, meter corrections, and resolve disputed field measurements' },

  // Farmer Portal
  { code: 'farmer:portal:read', module: 'farmer', description: 'View own farmer dashboard, fields, bookings, work verifications, tool rentals, invoices, Digital Khata, and notifications' },
  { code: 'farmer:portal:write', module: 'farmer', description: 'Manage own fields, request bookings, verify/dispute completed work, request tools, and request cancellations/reschedules' },
];

export const ALL_PERMISSION_CODES = PERMISSIONS.map((p) => p.code);

export const DEFAULT_ROLE_PERMISSIONS = {
  [ROLES.SUPER_ADMIN]: ALL_PERMISSION_CODES,
  [ROLES.ACCOUNTANT]: [
    'admin:settings:read',
    'finance:dashboard:read',
    'finance:invoices:read',
    'finance:invoices:write',
    'finance:payments:read',
    'finance:payments:write',
    'finance:payments:reverse',
    'finance:khata:read',
    'finance:expenses:read',
    'finance:expenses:write',
    'finance:payroll:read',
    'finance:payroll:write',
    'finance:loans:read',
    'finance:loans:write',
    'finance:subsidies:read',
    'finance:subsidies:write',
    'finance:deposits:read',
    'finance:deposits:write',
    'reports:read',
    'reports:export',
    'notifications:read',
    'notifications:send',
  ],
  [ROLES.BOOKING_MANAGER]: [
    'finance:khata:read',
    'notifications:read',
    'notifications:send',
  ],
  [ROLES.FLEET_MANAGER]: [
    'finance:expenses:read',
    'finance:expenses:write',
    'reports:read',
    'notifications:read',
    'notifications:send',
    'operator:jobs:read',
    'operator:jobs:review',
  ],
  [ROLES.OPERATOR]: [
    'notifications:read',
    'operator:jobs:read',
    'operator:jobs:execute',
  ],
  [ROLES.INVENTORY_MANAGER]: [
    'finance:expenses:read',
    'finance:expenses:write',
    'notifications:read',
    'notifications:send',
  ],
  [ROLES.MECHANIC]: [
    'finance:expenses:read',
    'notifications:read',
    'notifications:send',
  ],
  [ROLES.FARMER]: [
    'farmer:portal:read',
    'farmer:portal:write',
  ],
};
