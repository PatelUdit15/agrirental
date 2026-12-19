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
  Layers,
  GitMerge,
  Package,
  Clock,
  Shield,
  Fuel,
  Wrench,
  AlertTriangle,
  Boxes,
  ArrowLeftRight,
  Truck,
  ShoppingCart,
  FileSpreadsheet,
  PhoneIncoming,
  CalendarCheck,
  ListOrdered,
  CloudRain,
  PlusCircle,
  TrendingUp,
  CalendarRange,
  RotateCcw,
  CalendarClock,
  Scale,
  UserCircle,
  MapPin,
  Ruler,
  Sprout,
  Handshake,
} from 'lucide-react';

/**
 * Role-driven navigation config for Dharti ERP.
 * Teammates (Udit, Ritesh, Rohit) can add their route sections here without modifying the Sidebar.
 */
export const NAV_GROUPS = [
  {
    label: 'Overview',
    items: [
      {
        label: 'Owner Dashboard',
        to: '/admin/dashboard',
        icon: LayoutDashboard,
        permissions: ['admin:dashboard:read'],
      },
      {
        label: 'Owner Analytics',
        to: '/admin/analytics',
        icon: TrendingUp,
        permissions: ['admin:dashboard:read'],
      },
      {
        label: 'Machine Performance',
        to: '/admin/equipment-performance',
        icon: Tractor,
        permissions: ['reports:read'],
      },
      {
        label: 'Seasonal Comparison',
        to: '/admin/seasonal-reports',
        icon: CalendarRange,
        permissions: ['reports:read'],
      },
    ],
  },
  {
    label: 'Master Data',
    items: [
      {
        label: 'Villages',
        to: '/admin/villages',
        icon: MapPin,
        permissions: ['admin:settings:read'],
      },
      {
        label: 'Area Conversions',
        to: '/admin/area-conversions',
        icon: Ruler,
        permissions: ['admin:settings:read'],
      },
      {
        label: 'Crops & Seasons',
        to: '/admin/crops-seasons',
        icon: Sprout,
        permissions: ['admin:settings:read'],
      },
      {
        label: 'Equipment Categories',
        to: '/admin/equipment-categories',
        icon: Layers,
        permissions: ['admin:settings:read'],
      },
    ],
  },
  {
    label: 'Pricing & Contracts',
    items: [
      {
        label: 'Rental Pricing',
        to: '/admin/rental-pricing',
        icon: IndianRupee,
        permissions: ['admin:settings:read'],
      },
      {
        label: 'Group Pricing',
        to: '/admin/group-pricing',
        icon: Handshake,
        permissions: ['admin:settings:read'],
      },
    ],
  },
  {
    label: 'Access & Governance',
    items: [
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
    label: 'Finance & Khata',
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
        label: 'Payments & Advances',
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
        label: 'Tool Deposits',
        to: '/finance/deposits',
        icon: Wallet,
        permissions: ['finance:deposits:read'],
      },
      {
        label: 'Deposit Refunds',
        to: '/finance/refunds',
        icon: RotateCcw,
        permissions: ['finance:deposits:read'],
      },
      {
        label: 'Reconciliation',
        to: '/finance/reconciliation',
        icon: Scale,
        permissions: ['finance:dashboard:read'],
      },
    ],
  },
  {
    label: 'Operations Finance',
    items: [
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
        label: 'EMI Schedule',
        to: '/finance/emi',
        icon: CalendarClock,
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
        label: 'Working Hours',
        to: '/operator/work-hours',
        icon: ClipboardList,
        permissions: ['operator:jobs:read'],
      },
      {
        label: 'Operator Alerts',
        to: '/operator/notifications',
        icon: Bell,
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
    label: 'Booking Operations',
    items: [
      { label: 'Command Center', to: '/booking/dashboard', icon: LayoutDashboard, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'] },
      { label: 'Incoming Inquiries', to: '/booking/inquiries', icon: PhoneIncoming, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'] },
      { label: 'New Booking', to: '/booking/new', icon: PlusCircle, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'] },
      { label: 'Bulk / Sarpanch', to: '/booking/bulk', icon: Users, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'] },
      { label: 'Farmers', to: '/booking/farmers', icon: UserCheck, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'] },
      { label: 'Fields & Mapping', to: '/booking/fields', icon: MapPin, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'] },
      { label: 'Schedule & Map', to: '/booking/calendar', icon: CalendarCheck, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'] },
      { label: 'Weather & 100mm', to: '/booking/weather', icon: CloudRain, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'] },
      { label: 'Fuel & Readiness', to: '/booking/readiness', icon: Fuel, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER', 'INVENTORY_MANAGER'] },
      { label: 'Fair Waiting Queue', to: '/booking/queue', icon: ListOrdered, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'] },
      { label: 'Bookings & History', to: '/booking/list', icon: ClipboardList, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'] },
      { label: 'Booking Reports', to: '/booking/reports', icon: FileSpreadsheet, roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'] },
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
      {
        label: 'Communication Inbox',
        to: '/booking/communications',
        icon: PhoneIncoming,
        roles: ['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER'],
      },
      {
        label: 'My Profile',
        to: '/profile',
        icon: UserCircle,
      },
    ],
  },
  {
    label: 'Inventory',
    items: [
      { label: 'Inventory Dashboard', to: '/inventory/dashboard', icon: LayoutDashboard, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER'] },
      { label: 'Equipment Master', to: '/equipment', icon: Tractor, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER'] },
      { label: 'Equipment Types', to: '/equipment-types', icon: Layers, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER'] },
      { label: 'Compatibility', to: '/equipment-compatibility', icon: GitMerge, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER'] },
    ],
  },
  {
    label: 'Portable Tools',
    items: [
      { label: 'Tool Inventory', to: '/tools', icon: Package, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER'] },
      { label: 'Tool Rentals', to: '/tool-rentals', icon: ClipboardList, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER'] },
      { label: 'Overdue Tools', to: '/tool-rentals/overdue', icon: Clock, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER'] },
      { label: 'Deposit Liabilities', to: '/tool-deposits', icon: Shield, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER', 'ACCOUNTANT'] },
    ],
  },
  {
    label: 'Fuel & Maintenance',
    items: [
      { label: 'Fuel Logs', to: '/fuel-logs', icon: Fuel, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER', 'MECHANIC'] },
      { label: 'Maintenance Due', to: '/maintenance', icon: Wrench, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER', 'MECHANIC'] },
      { label: 'Service History', to: '/maintenance/history', icon: History, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER', 'MECHANIC'] },
      { label: 'Breakdowns', to: '/breakdowns', icon: AlertTriangle, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER', 'MECHANIC'] },
    ],
  },
  {
    label: 'Spares & Purchasing',
    items: [
      { label: 'Spare Parts', to: '/spare-parts', icon: Boxes, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER', 'MECHANIC'] },
      { label: 'Stock Movements', to: '/stock-movements', icon: ArrowLeftRight, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER'] },
      { label: 'Suppliers', to: '/suppliers', icon: Truck, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER'] },
      { label: 'Purchase Orders', to: '/purchase-orders', icon: ShoppingCart, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER'] },
      { label: 'Seasonal Readiness', to: '/seasonal-readiness', icon: ShieldCheck, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER', 'MECHANIC'] },
      { label: 'Inventory Reports', to: '/inventory/reports', icon: FileSpreadsheet, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER', 'MECHANIC'] },
    ],
  },
  {
    label: 'Mechanic Workspace',
    items: [
      { label: 'Mechanic Dashboard', to: '/mechanic/dashboard', icon: Wrench, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER', 'MECHANIC'] },
      { label: 'Repair Tasks', to: '/mechanic/repairs', icon: ClipboardList, roles: ['SUPER_ADMIN', 'INVENTORY_MANAGER', 'MECHANIC'] },
    ],
  },
];

export function hasRole(user, allowedRoles = []) {
  if (!user) return false;
  if (user.role === 'SUPER_ADMIN') return true;
  if (!allowedRoles || allowedRoles.length === 0) return true;
  return allowedRoles.includes(user.role);
}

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
  if (user.role === 'BOOKING_MANAGER') return '/booking/dashboard';
  if (user.role === 'FLEET_MANAGER') return '/booking/calendar';
  if (user.role === 'OPERATOR') return '/operator/dashboard';
  if (user.role === 'INVENTORY_MANAGER') return '/inventory/dashboard';
  if (user.role === 'MECHANIC') return '/mechanic/dashboard';
  return '/notifications';
}
