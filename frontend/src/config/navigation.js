import {
  LayoutDashboard,
  Users,
  ShieldCheck,
  Settings,
  ScrollText,
  IndianRupee,
  FileText,
  CreditCard,
  BookOpen,
  Wallet,
  Receipt,
  UserCog,
  Landmark,
  BadgePercent,
  BarChart3,
  Bell,
  Tractor,
  ClipboardList,
  History,
  UserCheck,
} from 'lucide-react';

/**
 * Role-driven navigation config for Dharti ERP.
 * Teammates (Udit, Ritesh, Rohit) can add their route sections here without modifying the Sidebar.
 */
export const NAV_GROUPS = [
  {
    label: 'Owner & Admin',
    items: [
      {
        label: 'Owner Dashboard',
        to: '/admin/dashboard',
        icon: LayoutDashboard,
        permissions: ['admin:dashboard:read'],
      },
      {
        label: 'Staff Users',
        to: '/admin/users',
        icon: Users,
        permissions: ['admin:users:read'],
      },
      {
        label: 'Roles & Permissions',
        to: '/admin/roles',
        icon: ShieldCheck,
        permissions: ['admin:roles:read'],
      },
      {
        label: 'System Settings',
        to: '/admin/settings',
        icon: Settings,
        permissions: ['admin:settings:read'],
      },
      {
        label: 'Audit Logs',
        to: '/admin/audit-logs',
        icon: ScrollText,
        permissions: ['admin:audit:read'],
      },
    ],
  },
  {
    label: 'Finance & Accounting',
    items: [
      {
        label: 'Finance Dashboard',
        to: '/finance/dashboard',
        icon: IndianRupee,
        permissions: ['finance:dashboard:read'],
      },
      {
        label: 'Invoices',
        to: '/finance/invoices',
        icon: FileText,
        permissions: ['finance:invoices:read'],
      },
      {
        label: 'Payments',
        to: '/finance/payments',
        icon: CreditCard,
        permissions: ['finance:payments:read'],
      },
      {
        label: 'Digital Khata',
        to: '/finance/khata',
        icon: BookOpen,
        permissions: ['finance:khata:read'],
      },
      {
        label: 'Receivables',
        to: '/finance/receivables',
        icon: Wallet,
        permissions: ['finance:khata:read'],
      },
      {
        label: 'Expenses',
        to: '/finance/expenses',
        icon: Receipt,
        permissions: ['finance:expenses:read'],
      },
      {
        label: 'Operator Payroll',
        to: '/finance/payroll',
        icon: UserCog,
        permissions: ['finance:payroll:read'],
      },
      {
        label: 'Loans & EMI',
        to: '/finance/loans',
        icon: Landmark,
        permissions: ['finance:loans:read'],
      },
      {
        label: 'Subsidies',
        to: '/finance/subsidies',
        icon: BadgePercent,
        permissions: ['finance:subsidies:read'],
      },
    ],
  },
  {
    label: 'Operator Portal',
    items: [
      {
        label: 'Operator Dashboard',
        to: '/operator/dashboard',
        icon: Tractor,
        permissions: ['operator:jobs:read'],
      },
      {
        label: 'My Assigned Jobs',
        to: '/operator/jobs',
        icon: ClipboardList,
        permissions: ['operator:jobs:read'],
      },
      {
        label: 'Job History',
        to: '/operator/history',
        icon: History,
        permissions: ['operator:jobs:read'],
      },
      {
        label: 'My Profile',
        to: '/operator/profile',
        icon: UserCheck,
        permissions: ['operator:jobs:read'],
      },
    ],
  },
  {
    label: 'Insights & Comms',
    items: [
      {
        label: 'Reports & Analytics',
        to: '/reports',
        icon: BarChart3,
        permissions: ['reports:read'],
      },
      {
        label: 'Notifications',
        to: '/notifications',
        icon: Bell,
        permissions: ['notifications:read'],
      },
    ],
  },
];

export function hasPermission(user, required = []) {
  if (!user) return false;
  if (user.role === 'SUPER_ADMIN') return true;
  if (!required || required.length === 0) return true;
  const set = new Set(user.permissions || []);
  return required.every((p) => set.has(p));
}

export function getDefaultHomeForUser(user) {
  if (!user) return '/login';
  if (user.role === 'SUPER_ADMIN') return '/admin/dashboard';
  if (user.role === 'ACCOUNTANT') return '/finance/dashboard';
  if (user.role === 'OPERATOR') return '/operator/dashboard';
  return '/notifications';
}
